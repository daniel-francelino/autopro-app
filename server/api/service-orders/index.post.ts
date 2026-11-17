import { defineEventHandler, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { resolveOrganizationId } from '../../utils/organization'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { recordAudit } from '../../utils/audit/record'
import { createNotifications, getCommissionStaleRecipients } from '../../utils/notifications'
import { normalizeOsNumber } from '../../utils/service-order-number'
import { recalculateServiceOrderPaymentStatus } from '../../utils/service-order-payment-status'
import { releaseServiceOrderCommissions, isCommissionReleasableStatus } from '../../utils/service-order-commissions'
import { recordCommissionRecordChanges, type CommissionRecordChange } from '../../utils/audit/commission-changes'
import { reconcileOrderOnCompletion } from '../../utils/service-order-reconcile'
import { computeServiceOrderTotals } from '../../../lib/utils/service-order-totals'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { OS_SOURCE_POLICIES, historyContext, recordWithContext } from '../../utils/os-history/events'
import { buildAppointmentCreatedWithOrderEvent } from '../../utils/os-history/appointment-events'
import { buildOrderCreatedEvent, buildOrderUpdateEvents } from '../../utils/os-history/order-events'
import {
  computeServiceOrderItemsWithCommissionSnapshots,
  type ServiceOrderCommissionItem
} from '../../utils/service-order-item-commissions'
import { resolveEmployeeCommissionRulesForEmployees, resolveCommissionPlanRules } from '../../utils/employee-commission-plans'
import {
  toCommissionMonthStart,
  resolveEffectiveCommissionRules,
  getActiveOverridePlanIds,
  type ResolvedCommissionRule,
  type CommissionManualAdjustmentLogEntry
} from '../../../lib/utils/employee-commission-engine'

// COM-4 (B6): 7 status existentes editáveis; 'cancelled' só pelo fluxo próprio (cancel.post.ts).
const EDITABLE_STATUS_VALUES = ['estimate', 'open', 'in_progress', 'waiting_for_part', 'completed', 'invoiced', 'delivered']
// COM-4 (B4): campos do corpo que disparam o recálculo dos totais.
const TOTALS_INPUT_KEYS = ['items', 'discount', 'apply_taxes', 'selected_taxes']
// BL-56 (decisão do PO): recuo de status (final -> anterior) MANTÉM completion_date. true limparia a data ao sair de completed/invoiced/delivered.
const CLEAR_COMPLETION_ON_REOPEN = false

/**
 * POST /api/service-orders
 * Creates or updates a service order with items and related data.
 */

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)

  // V9: o mesmo POST cria e edita (com orderId = edição, inclusive avançar status e NFS-e).
  // O guard escolhe o código pelo mesmo critério do handler (isUpdate = !!orderId) e roda antes de qualquer leitura/escrita.
  const body = await readBody(event)
  await requireOrgPermission(authUser.id, body?.orderId ? 'orders.update' : 'orders.create', event)

  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const orderId = body?.orderId || null
  const orderData = body?.orderData || null
  const appointmentData = body?.appointmentData || null

  if (!orderData) {
    throw createError({ statusCode: 400, statusMessage: 'orderData is required' })
  }

  const history = historyContext(event, OS_SOURCE_POLICIES.osForm)
  const warnings: string[] = []
  const isUpdate = !!orderId
  let existingOrder: Record<string, unknown> | null = null
  type SavedOrderRecord = {
    id: string
    client_id: string | null
    vehicle_id: string | null
    entry_date: string | null
    reported_defect: string | null
    appointment_id?: string | null
  }

  if (isUpdate) {
    const { data, error } = await supabase
      .from('service_orders')
      .select('*')
      .eq('id', orderId)
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .maybeSingle()

    if (error || !data) {
      throw createError({ statusCode: 404, statusMessage: 'Service order not found' })
    }

    existingOrder = data

    // PR-10 (D-2): cancelar OS passa pelo fluxo próprio de cancelamento, nunca pela edição.
    if (orderData.status === 'cancelled' && data.status !== 'cancelled') {
      throw createError({ statusCode: 400, statusMessage: 'Para cancelar a OS use a ação de cancelamento.' })
    }
  }

  // COM-4 (B6): whitelist dos status existentes. Valor fora da lista é recusado; recuo de etapa é permitido.
  // Reenviar o status já gravado (inclusive legado/cancelled) não é mudança. `invoiced` não é restringido (D4).
  if (Object.prototype.hasOwnProperty.call(orderData, 'status') && orderData.status !== existingOrder?.status) {
    if (typeof orderData.status !== 'string' || !EDITABLE_STATUS_VALUES.includes(orderData.status)) {
      throw createError({ statusCode: 400, statusMessage: 'Status da OS inválido.' })
    }
  }

  const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(orderData, key)
  const pickValue = <T>(key: string, fallback: T) => (hasOwn(key) ? orderData[key] : fallback) as T
  const keepExisting = <T>(key: string, fallback: T) => pickValue(key, (existingOrder?.[key] as T | undefined) ?? fallback)

  // Normalize OS number
  const hasNumberInput = hasOwn('number')
  let osNumber = normalizeOsNumber(hasNumberInput ? orderData.number : existingOrder?.number)

  if (!isUpdate && !osNumber) {
    // Auto-generate number for new orders
    const { data: generatedNumber } = await supabase
      .rpc('next_service_order_number', { p_organization_id: organizationId })

    osNumber = generatedNumber ?? ''
  }

  // Check for duplicate number
  if (osNumber && (!isUpdate || hasNumberInput)) {
    const duplicateQuery = supabase
      .from('service_orders')
      .select('id, number')
      .eq('organization_id', organizationId)
      .eq('number', osNumber)
      .is('deleted_at', null)

    if (isUpdate) {
      duplicateQuery.neq('id', orderId)
    }

    const { data: duplicates } = await duplicateQuery

    if (duplicates && duplicates.length > 0) {
      const { data: suggested } = await supabase
        .rpc('next_service_order_number', { p_organization_id: organizationId })

      return {
        duplicateNumber: true,
        currentNumber: osNumber,
        suggestedNumber: suggested
      }
    }
  }

  // Prepare order payload
  const orderPayload: Record<string, unknown> = {
    organization_id: organizationId,
    number: osNumber || keepExisting('number', null),
    client_id: keepExisting('client_id', null),
    vehicle_id: keepExisting('vehicle_id', null),
    master_product_id: keepExisting('master_product_id', null),
    employee_responsible_id: keepExisting('employee_responsible_id', null),
    responsible_employees: keepExisting('responsible_employees', []),
    appointment_id: keepExisting('appointment_id', null),
    status: keepExisting('status', 'open'),
    entry_date: keepExisting('entry_date', new Date().toISOString().split('T')[0]),
    expected_date: keepExisting('expected_date', null),
    expected_payment_date: keepExisting('expected_payment_date', null),
    // BL-56: completion_date é decidida só pelo servidor (valor do cliente ignorado); ver bloco após o payload.
    reported_defect: keepExisting('reported_defect', null),
    diagnosis: keepExisting('diagnosis', null),
    // COM-4: itens, desconto, impostos e totais NUNCA vêm do cliente como valor final; ver bloco do motor abaixo.
    items: Array.isArray(existingOrder?.items) ? existingOrder!.items : [],
    commission_amount: keepExisting('commission_amount', 0),
    terminal_fee_amount: keepExisting('terminal_fee_amount', 0),
    payment_method: keepExisting('payment_method', null),
    is_installment: keepExisting('is_installment', false),
    installment_count: keepExisting('installment_count', 0),
    notes: keepExisting('notes', null),
    updated_by: authUser.email
  }

  // BL-56: completion_date = dia (BRT) da PRIMEIRA entrada em completed/invoiced/delivered; nunca regravada.
  // Vale na criação com status final e em edição. Vai no mesmo update/insert (e na mesma trava por updated_at do D7).
  const enteringFinalStatus = isCommissionReleasableStatus(orderPayload.status) && !(isUpdate && isCommissionReleasableStatus(existingOrder!.status))
  // Update parcial: a chave só entra no payload quando a regra grava; senão a coluna não é tocada
  // (evita apagar a data numa escrita concorrente com valor lido antes). Na criação, mantém null/valor da regra.
  const existingCompletionDate = existingOrder?.completion_date ?? null
  if (enteringFinalStatus && !existingCompletionDate) {
    orderPayload.completion_date = dayKeyBRT(new Date())
  } else if (CLEAR_COMPLETION_ON_REOPEN && isUpdate && !isCommissionReleasableStatus(orderPayload.status)) {
    orderPayload.completion_date = null
  } else if (!isUpdate) {
    orderPayload.completion_date = null
  }

  // COM-4 (B1/B4/B5): o servidor recalcula os totais quando a criação ou o corpo traz itens, desconto,
  // apply_taxes ou selected_taxes. Valores finais enviados pelo cliente (total_*, payment_status, calculated_amount) são ignorados.
  // Chamada só de status/outros campos não toca em itens, desconto, impostos nem total_*.
  const totalsRecalculated = !isUpdate || TOTALS_INPUT_KEYS.some(hasOwn)
  let discountForCommission: unknown = existingOrder?.discount ?? 0
  let taxesForCommission: unknown = existingOrder?.total_taxes_amount ?? 0

  if (totalsRecalculated) {
    const asArray = (value: unknown) => (Array.isArray(value) ? value : [])
    const totals = computeServiceOrderTotals({
      items: asArray(hasOwn('items') ? orderData.items : existingOrder?.items),
      discount: (hasOwn('discount') ? orderData.discount : existingOrder?.discount) as number | string | null,
      apply_taxes: Boolean(hasOwn('apply_taxes') ? orderData.apply_taxes : existingOrder?.apply_taxes),
      taxes: asArray(hasOwn('selected_taxes') ? orderData.selected_taxes : existingOrder?.selected_taxes)
    })
    orderPayload.items = totals.items
    orderPayload.discount = totals.discount
    orderPayload.apply_taxes = Boolean(hasOwn('apply_taxes') ? orderData.apply_taxes : existingOrder?.apply_taxes)
    orderPayload.selected_taxes = totals.selected_taxes
    orderPayload.total_taxes_amount = totals.total_taxes_amount
    orderPayload.total_amount = totals.total_amount
    orderPayload.total_cost_amount = totals.total_cost_amount
    discountForCommission = totals.discount
    taxesForCommission = totals.total_taxes_amount
  }

  const itemsForCommission = Array.isArray(orderPayload.items) ? orderPayload.items as ServiceOrderCommissionItem[] : []
  const responsiblesForCommission = Array.isArray(orderPayload.responsible_employees)
    ? orderPayload.responsible_employees as Array<{ employee_id?: string | null }>
    : []

  if (itemsForCommission.length > 0 && responsiblesForCommission.length > 0) {
    // Resolve the commission-plan model's rules for every responsible
    // employee, at the order's own entry_date (not "today") — a past-dated
    // OS must resolve the version that was vigente back then, same as the
    // frontend preview and the reports engine already do for their own
    // reads. See docs/finance/commissions-step8-engine-cutover.md.
    const referenceDate = toCommissionMonthStart(String(orderPayload.entry_date || new Date().toISOString().split('T')[0]))
    const rulesByEmployeeId = await resolveEmployeeCommissionRulesForEmployees(
      supabase,
      organizationId,
      responsiblesForCommission.map(responsible => String(responsible.employee_id || '')),
      referenceDate
    )

    // Editing an order (items, discount, taxes, responsibles...) must not
    // silently drop a standing manual commission override (docs/finance/
    // commissions-manual-override.md) — without this, saving any edit to an
    // order that has one active would recompute items[].commissions[] from
    // the employee's standard plan only, until the next "Recalcular" or
    // payment-triggered release papered back over it.
    const existingLog = Array.isArray(existingOrder?.commission_manual_adjustments_log)
      ? existingOrder!.commission_manual_adjustments_log as CommissionManualAdjustmentLogEntry[]
      : []
    const planRulesByPlanId = new Map<string, ResolvedCommissionRule[]>()
    await Promise.all(getActiveOverridePlanIds(existingLog).map(async (planId) => {
      planRulesByPlanId.set(planId, await resolveCommissionPlanRules(supabase, organizationId, planId, referenceDate))
    }))
    const effectiveRulesByEmployeeId = resolveEffectiveCommissionRules(rulesByEmployeeId, existingLog, planRulesByPlanId)

    const commissionSnapshot = computeServiceOrderItemsWithCommissionSnapshots({
      items: itemsForCommission,
      responsibleEmployees: responsiblesForCommission,
      discount: discountForCommission,
      totalTaxesAmount: taxesForCommission,
      rulesByEmployeeId: effectiveRulesByEmployeeId
    })

    orderPayload.items = commissionSnapshot.items
    orderPayload.commission_amount = commissionSnapshot.commissionAmount
  } else {
    orderPayload.items = itemsForCommission.map(item => ({
      ...item,
      commission_total: 0,
      total_commission: 0,
      commissions: []
    }))
    orderPayload.commission_amount = 0
  }

  let savedOrder: SavedOrderRecord

  if (isUpdate) {
    // Update existing order
    // D7 (DI-02): a transição para status liberável dispara a reconciliação/liberação de comissão; duas conclusões
    // concorrentes não podem liberar duas vezes. O update exige o updated_at lido; quem perde recebe 409.
    const enteringReleasable = !isCommissionReleasableStatus(existingOrder!.status) && isCommissionReleasableStatus(orderPayload.status)
    const baseUpdate = supabase
      .from('service_orders')
      .update(orderPayload)
      .eq('id', orderId)
      .eq('organization_id', organizationId)
    const guardedUpdate = enteringReleasable
      ? (existingOrder!.updated_at ? baseUpdate.eq('updated_at', existingOrder!.updated_at as string) : baseUpdate.is('updated_at', null))
      : baseUpdate
    const { data: updatedRows, error } = await guardedUpdate.select()

    if (error) {
      throw createError({ statusCode: 500, statusMessage: `Failed to update service order: ${error.message}` })
    }
    if (!updatedRows || updatedRows.length === 0) {
      if (enteringReleasable) {
        throw createError({ statusCode: 409, statusMessage: 'OS alterada por outra operação, recarregue e tente novamente.' })
      }
      throw createError({ statusCode: 500, statusMessage: 'Failed to update service order: no rows updated' })
    }
    const data = updatedRows[0]
    savedOrder = data as SavedOrderRecord
    // COM-4 (B5): total/itens/desconto/impostos mudaram => reclassifica payment_status pelo recebido real (sinal conta).
    // Não mexe no plano de parcelas (D3).
    if (totalsRecalculated) {
      const reclassified = await recalculateServiceOrderPaymentStatus({ supabase, organizationId, orderId: String(orderId), userEmail: authUser.email, history })
      ;(savedOrder as unknown as Record<string, unknown>).payment_status = reclassified
    }
    recordAudit(event, { resourceId: orderId, before: existingOrder, after: savedOrder as unknown as Record<string, unknown> })
    // Histórico da OS (F2): só depois do update confirmado; nunca derruba a operação.
    await recordWithContext(history, supabase, () => buildOrderUpdateEvents(supabase, {
      organizationId, orderId: String(orderId), before: existingOrder!, after: data as Record<string, unknown>, scope: history.scope!
    }))
  } else {
    // Create new order
    orderPayload.created_by = authUser.email
    // COM-4 (B5): payment_status nasce sempre `pending`; depois só o recebimento o altera.
    orderPayload.payment_status = 'pending'

    // The order is born with the organization's commission release mode (organizations.commission_release_mode).
    const { data: orgRow, error: orgModeError } = await supabase
      .from('organizations')
      .select('commission_release_mode')
      .eq('id', organizationId)
      .single()

    if (orgModeError || !orgRow?.commission_release_mode) {
      throw createError({ statusCode: 500, statusMessage: 'Não foi possível ler o modo de liberação de comissão da organização' })
    }
    orderPayload.commission_release_mode = orgRow.commission_release_mode

    const { data, error } = await supabase
      .from('service_orders')
      .insert(orderPayload)
      .select()
      .single()

    if (error) {
      throw createError({ statusCode: 500, statusMessage: `Failed to create service order: ${error.message}` })
    }
    savedOrder = data as SavedOrderRecord
    recordAudit(event, { resourceId: String(savedOrder.id), after: savedOrder as unknown as Record<string, unknown> })
    await recordWithContext(history, supabase, () => [buildOrderCreatedEvent(organizationId, { id: String(savedOrder.id), number: (data as Record<string, unknown>)?.number })])
  }

  // Handle appointment creation if provided
  if (appointmentData && !isUpdate) {
    try {
      const appointmentPayload = {
        organization_id: organizationId,
        client_id: savedOrder.client_id,
        vehicle_id: savedOrder.vehicle_id,
        appointment_date: appointmentData.appointment_date || savedOrder.entry_date,
        time: appointmentData.time || '08:00',
        service_type: appointmentData.service_type || savedOrder.reported_defect || 'Service',
        priority: appointmentData.priority || 'medium',
        status: 'scheduled',
        service_order_id: savedOrder.id,
        notes: appointmentData.notes || null,
        created_by: authUser.email
      }

      const { data: appointment } = await supabase
        .from('appointments')
        .insert(appointmentPayload)
        .select()
        .single()

      if (appointment) {
        // Link appointment to the order
        await supabase
          .from('service_orders')
          .update({ appointment_id: appointment.id })
          .eq('id', savedOrder.id)

        savedOrder.appointment_id = appointment.id

        // Histórico da OS: só depois do insert do agendamento confirmado (falha aqui vira `warnings`, sem evento).
        await recordWithContext(history, supabase, () => [buildAppointmentCreatedWithOrderEvent(organizationId, String(savedOrder.id), appointment)])
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown appointment creation error'
      warnings.push(`Failed to create appointment: ${message}`)
    }
  }

  // D7: transição para status liberável (completed/invoiced/delivered) com o recebido já cobrindo o total (ex.: sinal = total) reconcilia como o
  // "só reconciliar" de process-payment: flags do plano, payment_status, comissão e evento. Saldo > 0: nada
  // (usa-se "Receber"); saldo < 0: só aviso. Falha aqui nunca desfaz a mudança de status (vira warning).
  // Quando roda, ela já liberou a comissão: o bloco D5 abaixo não repete a liberação nesta requisição.
  let completionReleased = false
  let completionReconciliationRequired = false
  let completionChanges: CommissionRecordChange[] = []
  let completionTotalCommission: number | null = null
  if (isUpdate && !isCommissionReleasableStatus(existingOrder!.status) && isCommissionReleasableStatus((savedOrder as unknown as Record<string, unknown>).status)) {
    try {
      const result = await reconcileOrderOnCompletion({
        supabase,
        organizationId,
        order: savedOrder as unknown as Record<string, unknown>,
        userEmail: authUser.email,
        history
      })
      completionReleased = result.reconciled
      completionReconciliationRequired = Boolean(result.reconciliationRequired)
      completionChanges = result.commissionChanges ?? []
      completionTotalCommission = result.totalCommission ?? null
      warnings.push(...result.warnings)
      // F2: auditoria por registro de comissão criado/alterado pela reconciliação (única gravação; o D5 abaixo não repete).
      recordCommissionRecordChanges(event, completionChanges)
      if (completionTotalCommission !== null) (savedOrder as unknown as Record<string, unknown>).commission_amount = completionTotalCommission
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[service-orders] failed to reconcile payment on completion', err)
      warnings.push(`Failed to reconcile payment on completion: ${message}`)
    }
  }

  // PR-10 + D5 (KF-38): edição que muda entradas do cálculo (F-1: itens, desconto, impostos, responsáveis, data de entrada).
  // D5: com recebimento (parcela `paid`, o mesmo "recebido" que o release usa) e OS em status liberável, as comissões PENDENTES são recalculadas (pagas nunca mudam).
  // Modo 'full' sem parcela paga: a liberação na conclusão é do D7 (reconcileOrderOnCompletion); a edição não cria
  // comissão sem recebimento. `commissionsStale` fica true só quando resta divergência a conciliar (paga acima do novo direito) ou quando
  // o recálculo não pôde rodar/falhou e há comissão registrada. Falha ao recalcular/notificar nunca falha a edição.
  let commissionsStale = false
  let commissionsRecalculated = false
  if (isUpdate && commissionInputsChanged(existingOrder!, { ...existingOrder!, ...orderPayload })) {
    let recalculated = false
    try {
      if (completionReleased) {
        recalculated = true
        commissionsStale = completionReconciliationRequired
        commissionsRecalculated = completionChanges.length > 0
      } else if (isCommissionReleasableStatus((savedOrder as unknown as Record<string, unknown>).status)) {
        const { data: paidInstallments, error: paidError } = await supabase
          .from('service_order_installments')
          .select('id')
          .eq('organization_id', organizationId)
          .eq('service_order_id', orderId)
          .eq('status', 'paid')
          .is('deleted_at', null)
          .limit(1)
        if (paidError) throw new Error(paidError.message)
        if ((paidInstallments?.length ?? 0) > 0) {
          const result = await releaseServiceOrderCommissions({
            supabase,
            organizationId,
            orderId: String(orderId),
            userEmail: authUser.email,
            history
          })
          recalculated = true
          warnings.push(...((result?.warnings ?? []) as string[]))
          // F4: sinal estruturado do release (sem depender do texto dos avisos).
          commissionsStale = Boolean(result.reconciliationRequired)
          commissionsRecalculated = (result.commissionChanges?.length ?? 0) > 0
          // F3: auditoria por registro de comissão (PR-14), como os demais handlers.
          recordCommissionRecordChanges(event, result.commissionChanges)
          // F7: devolve o commission_amount atualizado (o release grava o mesmo valor em service_orders).
          ;(savedOrder as unknown as Record<string, unknown>).commission_amount = result.totalCommission
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[service-orders] failed to recalculate commissions after edit', err)
      warnings.push(`Falha ao recalcular as comissões: ${message}`)
    }

    if (!recalculated) {
      try {
        const { data: released, error: releasedError } = await supabase
          .from('employee_financial_records')
          .select('id')
          .eq('organization_id', organizationId)
          .eq('service_order_id', orderId)
          .eq('record_type', 'commission')
          .is('deleted_at', null)
          .limit(1)
        if (releasedError) throw new Error(releasedError.message)
        commissionsStale = (released?.length ?? 0) > 0
      } catch (err: unknown) {
        console.error('[service-orders] failed to check released commissions', err)
      }
    }

    if (commissionsStale) {
      try {
        await notifyCommissionsStale(supabase, {
          organizationId,
          orderId: String(orderId),
          orderNumber: String(osNumber || ''),
          authorUserId: authUser.id
        })
      } catch (err: unknown) {
        console.error('[service-orders] failed to notify stale commissions', err)
      }
    }
  }

  return {
    duplicateNumber: false,
    order: savedOrder,
    warnings,
    ...(isUpdate ? { commissionsStale, commissionsRecalculated } : {})
  }
})

// Campos de item lidos por computeServiceOrderItemsWithCommissionSnapshots (toCommissionOrderItemInput).
const COMMISSION_ITEM_FIELDS = ['category_id', 'quantity', 'total_price', 'total_amount', 'unit_price', 'cost_price', 'cost_amount'] as const

const num = (v: unknown) => {
  const n = Number(v || 0)
  return Number.isFinite(n) ? n : 0
}

function commissionItemsSignature(value: unknown): string {
  const list = Array.isArray(value) ? value as Array<Record<string, unknown>> : []
  // Espelhos ausentes (itens legados) valem o campo principal, como o motor de totais os normaliza (FA-04);
  // sem isso a primeira normalização marcaria comissões como desatualizadas sem mudança real.
  const mirrorOf: Record<string, string> = { total_amount: 'total_price', cost_amount: 'cost_price' }
  return JSON.stringify(list.map(it => COMMISSION_ITEM_FIELDS.map((f) => {
    if (f === 'category_id') return it?.[f] ?? null
    const main = mirrorOf[f]
    return num(it?.[f] ?? (main ? it?.[main] : undefined))
  })))
}

function commissionResponsiblesSignature(value: unknown): string {
  const list = Array.isArray(value) ? value as Array<{ employee_id?: string | null }> : []
  return JSON.stringify(list.map(r => String(r?.employee_id || '')).filter(Boolean).sort())
}

/** True se a edição altera algum insumo do cálculo de comissão (antes x depois). */
function commissionInputsChanged(before: Record<string, unknown>, after: Record<string, unknown>): boolean {
  return commissionItemsSignature(before.items) !== commissionItemsSignature(after.items)
    || num(before.discount) !== num(after.discount)
    || num(before.total_taxes_amount) !== num(after.total_taxes_amount)
    || commissionResponsiblesSignature(before.responsible_employees) !== commissionResponsiblesSignature(after.responsible_employees)
    || String(before.entry_date ?? '').slice(0, 10) !== String(after.entry_date ?? '').slice(0, 10)
}

/**
 * Uma notificação por destinatário e OS até o próximo `commission.recalculated`.
 * O autor da edição não é notificado.
 */
async function notifyCommissionsStale(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  ctx: { organizationId: string, orderId: string, orderNumber: string, authorUserId: string }
) {
  const linkPath = `/app/service-orders?id=${ctx.orderId}`
  const recipients = (await getCommissionStaleRecipients(supabase, ctx.organizationId)).filter(id => id !== ctx.authorUserId)
  if (recipients.length === 0) return

  const { data: lastEvents, error: eventError } = await supabase
    .from('service_order_events')
    .select('occurred_at')
    .eq('organization_id', ctx.organizationId)
    .eq('service_order_id', ctx.orderId)
    .eq('event_type', 'commission.recalculated')
    .order('occurred_at', { ascending: false })
    .limit(1)
  if (eventError) throw new Error(eventError.message)
  const lastRecalc = (lastEvents?.[0]?.occurred_at as string | undefined) ?? null

  const { data: existing, error: existingError } = await supabase
    .from('notifications')
    .select('user_id, created_at')
    .eq('organization_id', ctx.organizationId)
    .eq('source', 'service_order')
    .eq('category', 'commissions')
    .eq('link_path', linkPath)
    .in('user_id', recipients)
  if (existingError) throw new Error(existingError.message)

  const alreadyNotified = new Set(
    (existing || [])
      .filter(n => !lastRecalc || (n.created_at && new Date(n.created_at as string) >= new Date(lastRecalc)))
      .map(n => String(n.user_id))
  )
  const pending = recipients.filter(id => !alreadyNotified.has(id))

  await createNotifications(supabase, {
    organizationId: ctx.organizationId,
    userIds: pending,
    body: `A OS #${ctx.orderNumber} foi editada e as comissões já geradas podem estar desatualizadas. Abra a OS, revise os valores e recalcule as comissões.`,
    linkPath,
    category: 'commissions',
    source: 'service_order'
  })
}
