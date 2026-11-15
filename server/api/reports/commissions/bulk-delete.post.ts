import { defineEventHandler, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../utils/supabase'
import { requireAuthUser } from '../../../utils/require-auth'
import { requireOrgPermission } from '../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../utils/organization'
import { recordAudit } from '../../../utils/audit/record'
import { recordCommissionRecordChanges } from '../../../utils/audit/commission-changes'
import { CommissionReversalError, COMMISSION_REASON_MAX_LENGTH, COMMISSION_REASON_TOO_LONG_MESSAGE, reversePaidCommissionRecord } from '../../../utils/commission-paid-reversal'
import { OS_EVENT_KEYS, OS_SOURCE_POLICIES, commissionRemovedPayload, createHistoryCache, historyContext, loadEmployeeNames, osEvent, recordWithContext } from '../../../utils/os-history/events'

/**
 * POST /api/reports/commissions/bulk-delete
 * Body: { registroIds: string[] (1..200, deduplicados), reason?: string }
 * Exclui vários registros financeiros de funcionário. Pendente: exclusão física condicional ao status.
 * Pago: soft delete + estorno (mesma lógica do DELETE individual, utils/commission-paid-reversal.ts).
 * Motivo obrigatório só se algum registro PAGO da própria organização estiver na seleção; validado antes de qualquer escrita.
 * HTTP 200 com resultado por item (deleted | failed | critical); a falha de um item não interrompe os demais.
 * Contrato: docs/testing/comissoes-cenarios-pr7-pr4-pr5.md (seção 4).
 */

type ItemStatus = 'deleted' | 'failed' | 'critical'
type ItemResult = { id: string, status: ItemStatus, code: string | null, message: string | null, reversal?: 'reversed' | 'no_expense' | 'pending' }
type Row = Record<string, unknown>

const NOT_FOUND_MESSAGE = 'Registro não encontrado ou acesso negado'
const CONFLICT_MESSAGE = 'Este registro já foi excluído ou alterado por outra operação.'

function parseIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of value) {
    const id = String(raw ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.delete', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const body = (await readBody(event).catch(() => null)) || {}
  const registroIds = parseIds(body.registroIds)
  if (registroIds.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'registroIds é obrigatório (array não vazio)' })
  }
  if (registroIds.length > 200) {
    throw createError({ statusCode: 400, statusMessage: 'Limite excedido: máximo 200 registros por operação' })
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (reason.length > COMMISSION_REASON_MAX_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: COMMISSION_REASON_TOO_LONG_MESSAGE })
  }

  // Leitura prévia (só da própria organização, não excluídos). Nenhuma escrita antes da validação do motivo.
  const { data: found, error: readError } = await supabase
    .from('employee_financial_records')
    .select('*')
    .in('id', registroIds)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
  if (readError) throw createError({ statusCode: 500, statusMessage: readError.message })

  const byId = new Map<string, Row>((found || []).map((r: Row) => [String(r.id), r]))
  if (!reason && [...byId.values()].some(r => r.status === 'paid')) {
    throw createError({ statusCode: 400, statusMessage: 'Informe o motivo da exclusão de uma comissão já paga.' })
  }

  const history = historyContext(event, OS_SOURCE_POLICIES.commissionDelete)
  const results: ItemResult[] = []
  const counts: Record<ItemStatus, number> = { deleted: 0, failed: 0, critical: 0 }
  const push = (r: ItemResult) => {
    counts[r.status] += 1
    results.push(r)
  }
  const deletedRecords: Array<{ record: Row, wasPaid: boolean }> = []

  for (const id of registroIds) {
    const existing = byId.get(id)
    if (!existing) {
      push({ id, status: 'failed', code: 'NOT_FOUND', message: NOT_FOUND_MESSAGE })
      continue
    }

    try {
      if (existing.status === 'paid') {
        const res = await reversePaidCommissionRecord({ supabase, organizationId, userEmail: authUser.email, id, existing, reason })
        push({ id, status: 'deleted', code: null, message: null, reversal: res.reversal })
        deletedRecords.push({ record: existing, wasPaid: true })
      } else {
        // Condicional ao status lido: se um pagamento concluir entre a leitura e o delete, 0 linhas (nunca apaga pago).
        const { data: removed, error } = await supabase
          .from('employee_financial_records')
          .delete()
          .eq('id', id)
          .eq('organization_id', organizationId)
          .eq('status', String(existing.status))
          .is('deleted_at', null)
          .select('id')
        if (error) {
          push({ id, status: 'failed', code: 'STEP_FAILED', message: error.message })
        } else if (!removed || removed.length !== 1) {
          push({ id, status: 'failed', code: 'ALREADY_DELETED', message: CONFLICT_MESSAGE })
        } else {
          push({ id, status: 'deleted', code: null, message: null, reversal: 'pending' })
          deletedRecords.push({ record: existing, wasPaid: false })
        }
      }
    } catch (error: unknown) {
      if (error instanceof CommissionReversalError) {
        if (error.kind === 'conflict') push({ id, status: 'failed', code: 'ALREADY_DELETED', message: error.message })
        else if (error.kind === 'critical') push({ id, status: 'critical', code: 'REVERSAL_FAILED', message: error.message })
        else push({ id, status: 'failed', code: 'STEP_FAILED', message: error.message })
      } else {
        push({ id, status: 'failed', code: 'STEP_FAILED', message: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  // Histórico da OS: um commission.removed por comissão de OS excluída, depois do loop (nunca derruba o lote).
  await recordWithContext(history, supabase, async () => {
    const withOrder = deletedRecords.filter(d => d.record.service_order_id && d.record.record_type === 'commission')
    const cache = createHistoryCache()
    const names = await loadEmployeeNames(supabase, organizationId, withOrder.map(d => d.record.employee_id as string | null), cache)
    return withOrder.map(({ record, wasPaid }) => osEvent('commission.removed', {
      organizationId,
      serviceOrderId: String(record.service_order_id),
      entityType: 'employee_financial_record',
      entityId: String(record.id),
      idempotencyKey: OS_EVENT_KEYS.commissionRemoved(String(record.id))
    }, commissionRemovedPayload(
      record,
      names.get(String(record.employee_id)) ?? null,
      wasPaid ? 'paid_reversal' : 'manual_delete',
      wasPaid ? { deletion_reason: reason } : {}
    )))
  })

  const { deleted: deletedCount, failed: failedCount, critical: criticalCount } = counts
  recordCommissionRecordChanges(event, deletedRecords.filter(d => d.record.record_type === 'commission').map(({ record, wasPaid }) => ({
    id: String(record.id),
    employee_id: String(record.employee_id),
    service_order_id: record.service_order_id ? String(record.service_order_id) : null,
    op: wasPaid ? 'reverse' as const : 'delete' as const,
    before: { status: String(record.status), amount: record.amount as number | string | null }
  })))
  recordAudit(event, {
    resourceType: 'employee_financial_record',
    extra: {
      deletedCount,
      failedCount,
      criticalCount,
      reason: reason || null,
      results: results.map(r => ({ id: r.id, status: r.status, code: r.code, reversal: r.reversal ?? null }))
    }
  })

  return {
    organization_id: organizationId,
    data: { deletedCount, failedCount, criticalCount, results }
  }
})
