import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../utils/supabase'
import { requireAuthUser } from '../../../utils/require-auth'
import { requireOrgPermission } from '../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../utils/organization'
import { recordAudit } from '../../../utils/audit/record'
import { CommissionReversalError, COMMISSION_REASON_MAX_LENGTH, COMMISSION_REASON_TOO_LONG_MESSAGE, COMMISSION_REVERSAL_CONFLICT_MESSAGE, reversePaidCommissionRecord } from '../../../utils/commission-paid-reversal'
import { OS_EVENT_KEYS, OS_SOURCE_POLICIES, commissionRemovedPayload, historyContext, loadEmployeeNames, osEvent, recordWithContext } from '../../../utils/os-history/events'

const CONFLICT_MESSAGE = COMMISSION_REVERSAL_CONFLICT_MESSAGE

/**
 * DELETE /api/reports/commissions/:id
 * Exclui UM registro financeiro de funcionário.
 * - Pendente: exclusão física condicional ao status (comportamento anterior).
 * - Pago: exige motivo (body.reason), faz soft delete e estorna o pagamento (US-01): crédito no saldo, NOVA linha
 *   de extrato (income) e soft delete da despesa. Sem transação/RPC: reivindicação condicional + desfazer em
 *   ordem inversa pelo valor movido. Desenho: docs/financial/audits/comissoes/desenho-estorno-pagamento.md (2.3).
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.delete', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const history = historyContext(event, OS_SOURCE_POLICIES.commissionDelete)
  const id = getRouterParam(event, 'id')

  const { data: existing } = await supabase
    .from('employee_financial_records')
    .select('*')
    .eq('id', id!)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Comissão não encontrada' })

  const isPaid = existing.status === 'paid'
  const body = (await readBody(event).catch(() => null)) || {}
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (reason.length > COMMISSION_REASON_MAX_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: COMMISSION_REASON_TOO_LONG_MESSAGE })
  }
  if (isPaid && !reason) {
    throw createError({ statusCode: 400, statusMessage: 'Informe o motivo da exclusão de uma comissão já paga.' })
  }

  let auditExtra: Record<string, unknown> | undefined

  if (!isPaid) {
    // Condicional ao status lido: se um pagamento concluir entre a leitura e o delete, 0 linhas (nunca apaga pago).
    const { data: removed, error } = await supabase
      .from('employee_financial_records')
      .delete()
      .eq('id', id!)
      .eq('organization_id', organizationId)
      .eq('status', existing.status)
      .is('deleted_at', null)
      .select('id')

    if (error) throw createError({ statusCode: 500, statusMessage: error.message })
    if (!removed || removed.length !== 1) throw createError({ statusCode: 409, statusMessage: CONFLICT_MESSAGE })
  } else {
    try {
      auditExtra = { ...await reversePaidCommissionRecord({ supabase, organizationId, userEmail: authUser.email, id: String(id), existing, reason }) }
    } catch (error) {
      if (error instanceof CommissionReversalError) throw createError({ statusCode: error.statusCode, statusMessage: error.message })
      throw error
    }
  }

  // Histórico da OS: o registro pendente some (físico) e o pago fica com deleted_at; o evento é o rastro na OS.
  if (existing.service_order_id && existing.record_type === 'commission') {
    await recordWithContext(history, supabase, async () => {
      const names = await loadEmployeeNames(supabase, organizationId, [existing.employee_id])
      return [osEvent('commission.removed', {
        organizationId,
        serviceOrderId: String(existing.service_order_id),
        entityType: 'employee_financial_record',
        entityId: String(id),
        idempotencyKey: OS_EVENT_KEYS.commissionRemoved(String(id))
      }, commissionRemovedPayload(
        existing,
        names.get(String(existing.employee_id)) ?? null,
        isPaid ? 'paid_reversal' : 'manual_delete',
        isPaid ? { deletion_reason: reason } : {}
      ))]
    })
  }

  recordAudit(event, { resourceType: 'employee_financial_record', resourceId: id, before: existing, extra: auditExtra })

  return { success: true }
})
