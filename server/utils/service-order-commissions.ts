import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  computeEmployeeOrderCommission,
  toCommissionOrderItemInput,
  toCommissionMonthStart,
  resolveEffectiveCommissionRules,
  getActiveCommissionOverride,
  getActiveOverridePlanIds,
  type ResolvedCommissionRule,
  type CommissionManualAdjustmentLogEntry,
  type CommissionOverrideAction
} from '../../lib/utils/employee-commission-engine'
import { dayKeyBRT } from '../../lib/utils/brazil-time'
import {
  computeCommissionDueDate,
  isCommissionDueMode,
  isValidCommissionDueDay,
  isValidCommissionDueDays,
  type CommissionDueRule
} from '../../lib/utils/commission-due-date'
import {
  resolveEmployeeCommissionRulesForEmployees,
  resolveCommissionPlanRules,
  fetchCommissionPlan
} from './employee-commission-plans'
import { computeServiceOrderItemsWithCommissionSnapshots } from './service-order-item-commissions'
import { OS_EVENT_KEYS, commissionRemovedPayload, osEvent, recordWithContext, requestScope, snapshotMoney, type OsHistoryContext } from './os-history/events'
import type { OsEventInput } from './os-history/record'
import type { CommissionRecordChange } from './audit/commission-changes'

export type { CommissionManualAdjustmentLogEntry }
export type { CommissionRecordChange }

type ReleaseServiceOrderCommissionsParams = {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
  userEmail?: string | null
  // Display name of the user performing the call, recorded on the manual
  // recalculation audit log entry (see employeeId below). Not needed for
  // the automatic release paths that don't pass employeeId.
  userName?: string | null
  // The specific installment/receipt that triggered this call, when known
  // (e.g. paying one installment). Recorded on any commission row created
  // by this call so it's traceable which receipt justified it. Left out
  // when a single call could release commission off more than one receipt
  // at once (e.g. creating a plan with several lines already paid) — there
  // isn't one right answer to link to in that case.
  triggeringInstallmentId?: string | null
  // When set, only this employee's entitlement is created/topped-up/clawed
  // back — used for the manual "recalculate" action scoped to one employee.
  // Everyone else's records are left untouched. Throws if the employee
  // already has a paid commission on this order, since a paid record can
  // never be adjusted. Requires `reason`, and appends an entry to the
  // order's commission_manual_adjustments_log audit trail on success.
  employeeId?: string | null
  // Required alongside employeeId — why the user is recalculating (or
  // applying/removing an override, see below). Stored verbatim in the audit
  // log entry.
  reason?: string | null
  // Applies or removes a manual commission-plan override for `employeeId`
  // on this order only (docs/finance/commissions-manual-override.md) —
  // requires `employeeId` and `reason`. 'apply' also requires
  // overrideCommissionPlanId (any active plan in the org — doesn't need to
  // be assigned to this employee); 'remove' throws if this employee has no
  // active override on this order. Either way, this same call both
  // recomputes the entitlement under the override plan's rules AND records
  // the change — there's no separate "just log it" step.
  overrideAction?: CommissionOverrideAction | null
  overrideCommissionPlanId?: string | null
  // Histórico da OS (opcional, só informativo): quando presente, grava commission.released/recalculated/removed
  // DEPOIS de todos os passos de negócio. Nunca altera o resultado da função.
  history?: OsHistoryContext | null
  // PR-8: recálculo manual de TODOS os responsáveis (sem employeeId). Exige `reason`, aplica só pendentes e
  // nunca altera pagos (o funcionário com pago é apenas listado como não recalculável no diff).
  recalculateAll?: boolean
  // PR-8: data de referência (YYYY-MM-DD) do novo registro; entre a data de entrada da OS (inclusivo) e +3 meses.
  referenceDate?: unknown
  // DI-11-02: em modo 'full' SEM plano, chamadas automáticas que só aumentam (avulso, pagar linha, editar a OS) não
  // reduzem comissão pendente já existente (OS legada que recebeu 100% pela regra antiga). Estorno de recebimento e
  // exclusão de linha passam true e podem reduzir. O recálculo manual (com motivo) sempre pode reduzir.
  allowReduction?: boolean
}

type EmployeeEntitlement = {
  employeeId: string
  totalAmount: number
  commissionType: string | null
  commissionPercentage: number | null
  commissionBase: string | null
  itemAmount: number
  itemCost: number
  /** Set only when every item contributing to totalAmount matched the SAME rule (see the doc comment on computeEmployeeEntitlements). Null otherwise — an aggregate across multiple rules/categories can't be attributed to one. */
  commissionPlanId: string | null
  commissionRuleId: string | null
  commissionRuleVersionId: string | null
  commissionRuleName: string | null
  commissionAmountSnapshot: number | null
}

function asNumber(value: unknown) {
  const parsed = Number(value || 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function roundCurrency(value: number) {
  return Number(value.toFixed(2))
}

function getItemQuantity(item: Record<string, unknown>) {
  return asNumber(item.quantity || 1) || 1
}

function getItemTotal(item: Record<string, unknown>) {
  const quantity = getItemQuantity(item)
  const rawTotal = item.total_price ?? item.total_amount
  return rawTotal != null
    ? asNumber(rawTotal)
    : asNumber(item.unit_price) * quantity
}

function getItemCost(item: Record<string, unknown>) {
  return asNumber(item.cost_price ?? item.cost_amount) * getItemQuantity(item)
}

function isMissingCommissionSnapshotColumn(error: { message?: string } | null | undefined) {
  const message = String(error?.message || '')
  if (!message) return false

  return [
    'commission_type',
    'commission_percentage',
    'commission_base',
    'item_name',
    'item_amount',
    'item_cost',
    'commission_plan_id',
    'commission_rule_id',
    'commission_rule_version_id',
    'commission_rule_name',
    'commission_amount_snapshot'
  ].some(column => message.includes(`'${column}'`) || message.includes(`"${column}"`))
}

function isMissingDueDateColumn(error: { message?: string } | null | undefined) {
  const message = String(error?.message || '')
  return message.includes('\'due_date\'') || message.includes('"due_date"') || message.includes('employee_financial_records.due_date')
}

/**
 * Lê a regra de vigência da organização (1 leitura por geração). Tolerante: coluna ausente (migration 124 não aplicada),
 * erro de leitura ou valores inválidos => null (comissão nasce sem due_date, sem erro).
 */
async function loadCommissionDueRule(supabase: SupabaseClient, organizationId: string): Promise<CommissionDueRule | null> {
  try {
    const { data, error } = await supabase
      .from('organizations')
      .select('commission_due_mode, commission_due_day, commission_due_days')
      .eq('id', organizationId)
      .maybeSingle()
    if (error || !data) return null
    const row = data as { commission_due_mode?: unknown, commission_due_day?: unknown, commission_due_days?: unknown }
    if (!isCommissionDueMode(row.commission_due_mode)) return null
    const day = Number(row.commission_due_day)
    const days = Number(row.commission_due_days)
    if (!isValidCommissionDueDay(day) || !isValidCommissionDueDays(days)) return null
    return { mode: row.commission_due_mode, day, days }
  } catch {
    return null
  }
}

/**
 * Computes, per responsible employee, the *total* commission they're
 * entitled to for this order — independent of how much of the order has
 * actually been paid. Pure calculation, no DB writes.
 *
 * Step 10 (docs/finance/commissions-configuration-architecture.md): resolved
 * exclusively through the commission-plan model now — an employee with no
 * entry (or an empty one) in `rulesByEmployeeId` simply earns nothing on
 * this order. The legacy employees.has_commission/commission_type/
 * commission_amount/commission_base/commission_categories fallback this
 * function used during the Step 8 cutover was removed along with those
 * columns; see docs/finance/commissions-step8-engine-cutover.md §6 for the
 * fallback this replaces.
 *
 * The model can attribute different items to different rules (a
 * category-specific rule at one rate, a catch-all at another) — something
 * the legacy model never had to represent, since it only ever had one rate
 * per employee. employee_financial_records still holds one aggregate row
 * per employee per release event (that ledger's pending/paid/received-ratio
 * reconciliation logic, see releaseServiceOrderCommissions below, is
 * unrelated and untouched here). So the per-rule traceability columns
 * (commissionRuleId/RuleVersionId/RuleName/AmountSnapshot) are only filled
 * in when every item contributing to this employee's total matched the SAME
 * single rule; left null when more than one distinct rule contributed
 * (commissionPlanId is still filled in when every contributing rule shares
 * the same plan, even if the rules themselves differ).
 */
export function computeEmployeeEntitlements({
  order,
  activeEmployeeIds,
  rulesByEmployeeId
}: {
  order: Record<string, unknown>
  activeEmployeeIds: Set<string>
  rulesByEmployeeId: Map<string, ResolvedCommissionRule[]>
}): EmployeeEntitlement[] {
  const items = Array.isArray(order.items) ? order.items as Record<string, unknown>[] : []
  const responsibleEmployees = Array.isArray(order.responsible_employees)
    ? order.responsible_employees as { employee_id: string }[]
    : []

  if (responsibleEmployees.length === 0 || items.length === 0) return []

  const discountAmount = asNumber(order.discount)
  const taxesAmount = asNumber(order.total_taxes_amount)

  const entitlements: EmployeeEntitlement[] = []

  for (const responsible of responsibleEmployees) {
    const employeeId = responsible.employee_id
    if (!activeEmployeeIds.has(employeeId)) continue

    const rules = rulesByEmployeeId.get(employeeId) ?? []
    if (rules.length === 0) continue

    const commissionOrderItems = items.map(item => toCommissionOrderItemInput({
      category_id: item.category_id as string | null,
      quantity: item.quantity as number | string | null,
      total_price: item.total_price as number | string | null,
      total_amount: item.total_amount as number | string | null,
      unit_price: item.unit_price as number | string | null,
      cost_price: item.cost_price as number | string | null,
      cost_amount: item.cost_amount as number | string | null
    }))

    const result = computeEmployeeOrderCommission(rules, commissionOrderItems, {
      discount: discountAmount,
      totalTaxesAmount: taxesAmount
    })

    if (result.total <= 0) continue

    const matchedEntries = result.perItem.filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    const distinctRuleIds = new Set(matchedEntries.map(entry => entry.rule.id))
    const distinctPlanIds = new Set(matchedEntries.map(entry => entry.rule.plan_id))
    const singleRule = distinctRuleIds.size === 1 ? matchedEntries[0]!.rule : null

    let eligibleItemAmount = 0
    let eligibleItemCost = 0
    result.perItem.forEach((entry, index) => {
      if (!entry) return
      const item = items[index]!
      eligibleItemAmount += getItemTotal(item)
      eligibleItemCost += getItemCost(item)
    })

    entitlements.push({
      employeeId,
      totalAmount: result.total,
      commissionType: singleRule?.commission_type ?? null,
      commissionPercentage: singleRule?.commission_type === 'percentage' ? singleRule.commission_amount : null,
      commissionBase: singleRule?.commission_base ?? null,
      itemAmount: roundCurrency(eligibleItemAmount),
      itemCost: roundCurrency(eligibleItemCost),
      commissionPlanId: distinctPlanIds.size === 1 ? [...distinctPlanIds][0]! : null,
      commissionRuleId: singleRule?.id ?? null,
      commissionRuleVersionId: singleRule?.version_id ?? null,
      commissionRuleName: singleRule?.name ?? null,
      commissionAmountSnapshot: singleRule ? result.total : null
    })
  }

  return entitlements
}

/**
 * Cálculo SOMENTE LEITURA do direito à comissão da OS (PR-8): usado pelo preview e pelo recálculo.
 * Não grava nada (nem itens, nem commission_amount da OS).
 */
export async function calculateCommissionEntitlements({
  supabase,
  organizationId,
  orderId,
  employeeId,
  overrideAction,
  overridePlan
}: {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
  employeeId?: string | null
  overrideAction?: CommissionOverrideAction | null
  overridePlan?: { id: string, name: string } | null
}) {
  const { data: order } = await supabase
    .from('service_orders')
    .select('*')
    .eq('id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!order) {
    throw createError({ statusCode: 404, statusMessage: 'Service order not found' })
  }

  const responsibleEmployeeIds = Array.isArray(order.responsible_employees)
    ? (order.responsible_employees as { employee_id?: string | null }[]).map(entry => String(entry.employee_id || ''))
    : []

  const { data: activeEmployees } = await supabase
    .from('employees')
    .select('id, name')
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .in('id', responsibleEmployeeIds)

  const employeesById = new Map(
    (activeEmployees || []).map(employee => [String(employee.id), employee as { id: string, name: string | null }])
  )
  const activeEmployeeIds = new Set(employeesById.keys())

  const referenceDate = toCommissionMonthStart(String(order.entry_date || new Date().toISOString().split('T')[0]))
  const rulesByEmployeeId = await resolveEmployeeCommissionRulesForEmployees(
    supabase,
    organizationId,
    responsibleEmployeeIds,
    referenceDate
  )

  // Manual overrides (docs/finance/commissions-manual-override.md) live only
  // in this log — there's no separate "current override" column. Every
  // release call (not just a manual apply/remove) must resolve through it,
  // so a standing override keeps applying to ordinary payment-triggered
  // releases too, until it's explicitly removed.
  const existingLog = Array.isArray(order.commission_manual_adjustments_log)
    ? order.commission_manual_adjustments_log as CommissionManualAdjustmentLogEntry[]
    : []

  if (overrideAction === 'remove' && employeeId && !getActiveCommissionOverride(existingLog, employeeId)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Este funcionário não tem uma comissão manual ativa nesta OS para remover.'
    })
  }

  // Resolve the rules of every plan referenced by an override that will be
  // active once this call is applied — every OTHER employee's already-active
  // override (existingLog) plus the plan being applied right now, if any.
  const planIdsToResolve = new Set(getActiveOverridePlanIds(existingLog))
  if (overrideAction === 'apply' && overridePlan) planIdsToResolve.add(overridePlan.id)

  const planRulesByPlanId = new Map<string, ResolvedCommissionRule[]>()
  await Promise.all([...planIdsToResolve].map(async (planId) => {
    planRulesByPlanId.set(planId, await resolveCommissionPlanRules(supabase, organizationId, planId, referenceDate))
  }))

  let effectiveRulesByEmployeeId = resolveEffectiveCommissionRules(rulesByEmployeeId, existingLog, planRulesByPlanId)

  if (overrideAction && employeeId) {
    effectiveRulesByEmployeeId = new Map(effectiveRulesByEmployeeId)

    effectiveRulesByEmployeeId.set(
      employeeId,
      overrideAction === 'apply'
        ? (planRulesByPlanId.get(overridePlan!.id) ?? [])
        // 'remove' — revert to the standard plan, ignoring whatever override was active.
        : (rulesByEmployeeId.get(employeeId) ?? [])
    )
  }

  const entitlements = computeEmployeeEntitlements({ order, activeEmployeeIds, rulesByEmployeeId: effectiveRulesByEmployeeId })
  const totalCommission = roundCurrency(entitlements.reduce((sum, entitlement) => sum + entitlement.totalAmount, 0))

  // Items only ever hold a display snapshot of the per-item commission
  // breakdown (no financial/paid state lives on them), so it's always safe
  // to refresh it from the current rules here — keeps the "Itens" section in
  // sync with whatever triggered this recalculation.
  const itemsSnapshot = computeServiceOrderItemsWithCommissionSnapshots({
    items: Array.isArray(order.items) ? order.items as Record<string, unknown>[] : [],
    responsibleEmployees: Array.isArray(order.responsible_employees)
      ? order.responsible_employees as { employee_id: string }[]
      : [],
    discount: order.discount,
    totalTaxesAmount: order.total_taxes_amount,
    rulesByEmployeeId: effectiveRulesByEmployeeId
  })

  return { order, employeesById, responsibleEmployeeIds, existingLog, entitlements, totalCommission, itemsSnapshot }
}

type CommissionCalculation = Awaited<ReturnType<typeof calculateCommissionEntitlements>>
type ExistingCommissionRecord = { id: string, amount: number, status: string, created_at: string }

/** Lê (somente) o recebido da OS e os registros de comissão ativos, agrupados por funcionário. */
async function loadCommissionRecalcState(supabase: SupabaseClient, organizationId: string, orderId: string, order: Record<string, unknown>) {
  const { data: paidInstallments } = await supabase
    .from('service_order_installments')
    .select('amount')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .eq('status', 'paid')
    .is('deleted_at', null)

  const receivedTotal = (paidInstallments || []).reduce((sum, row) => sum + asNumber(row.amount), 0)
  const totalAmount = asNumber(order.total_amount)
  // Regra do dono ('full'): zero até o plano existir; 100% quando existe linha `installment` ativa OU as linhas PAGAS
  // cobrem o total (conclusão/saldo zero pago). Depende só do estado lido agora (sem parâmetro do chamador).
  // Adiantamento/avulso pagos antes do plano não geram comissão em 'full'. 'proportional' segue o recebido.
  const isFull = order.commission_release_mode === 'full'
  let hasPlan = false
  if (isFull) {
    const { data: planRows } = await supabase
      .from('service_order_installments')
      .select('id')
      .eq('service_order_id', orderId)
      .eq('organization_id', organizationId)
      .eq('kind', 'installment')
      .is('deleted_at', null)
      .limit(1)
    hasPlan = (planRows?.length ?? 0) > 0
  }
  const proportionalRatio = totalAmount > 0 ? Math.min(1, Math.max(0, receivedTotal / totalAmount)) : 0
  const coveredByPaid = totalAmount > 0 && receivedTotal >= totalAmount - 0.01
  const receivedRatio = isFull
    ? (hasPlan ? 1 : coveredByPaid ? 1 : 0)
    : proportionalRatio

  const { data: existingRecords } = await supabase
    .from('employee_financial_records')
    .select('id, employee_id, amount, status, created_at')
    .eq('service_order_id', orderId)
    .eq('record_type', 'commission')
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  const recordsByEmployee = new Map<string, ExistingCommissionRecord[]>()
  for (const record of existingRecords || []) {
    const key = String(record.employee_id)
    const list = recordsByEmployee.get(key) || []
    list.push({ id: record.id, amount: asNumber(record.amount), status: record.status, created_at: record.created_at })
    recordsByEmployee.set(key, list)
  }
  return { receivedRatio, recordsByEmployee, fullWithoutPlan: isFull && !hasPlan }
}

/** Diff (atual x novo) por funcionário. Puro: o preview e a aplicação devolvem exatamente isto. */
function buildCommissionRecalcDiff(calc: CommissionCalculation, state: Awaited<ReturnType<typeof loadCommissionRecalcState>>, employeeId?: string | null) {
  const entById = new Map(calc.entitlements.map(entitlement => [entitlement.employeeId, entitlement]))
  const ids = employeeId
    ? [employeeId]
    : [...new Set(calc.responsibleEmployeeIds)].filter(id => calc.employeesById.has(id))

  const employees = ids.map((id) => {
    const records = state.recordsByEmployee.get(id) || []
    const paid = records.filter(record => record.status === 'paid')
    const pending = records.filter(record => record.status === 'pending')
    const total = entById.get(id)?.totalAmount ?? 0
    const newAmount = roundCurrency(Math.min(total, total * state.receivedRatio))
    const zeroCommission = total <= 0
    return {
      employeeId: id,
      employeeName: calc.employeesById.get(id)?.name ?? null,
      currentAmount: roundCurrency(records.reduce((sum, record) => sum + record.amount, 0)),
      newAmount,
      paidAmount: roundCurrency(paid.reduce((sum, record) => sum + record.amount, 0)),
      hasPaid: paid.length > 0,
      recalculable: paid.length === 0,
      notRecalculableReason: paid.length > 0 ? 'paid' as const : null,
      recordsToRemove: paid.length > 0 ? [] : pending.map(record => ({ id: record.id, amount: record.amount, status: record.status })),
      newRecord: newAmount >= 0.01 ? { amount: newAmount } : null,
      zeroCommission,
      zeroReason: zeroCommission ? 'no_plan_on_date' as const : null
    }
  })

  const warnings: string[] = []
  if (employees.length === 0) warnings.push('No responsible employees with commission, or no items, on this service order')
  return {
    employees,
    totalCurrent: roundCurrency(employees.reduce((sum, e) => sum + e.currentAmount, 0)),
    totalNew: roundCurrency(employees.reduce((sum, e) => sum + (e.recalculable ? e.newAmount : e.currentAmount), 0)),
    warnings
  }
}

/** D4: status de OS em que a comissão pode ser liberada/recalculada (concluída e seus estados posteriores). Reutilizar em D5/D7. */
export const COMMISSION_RELEASABLE_STATUSES = ['completed', 'invoiced', 'delivered'] as const
export function isCommissionReleasableStatus(status: unknown): boolean {
  return (COMMISSION_RELEASABLE_STATUSES as readonly string[]).includes(String(status))
}

/** D4: recálculo/liberação manual de comissão só em OS concluída (completed/invoiced/delivered). 409 com o motivo. */
export function assertOrderCompletedForCommissionRelease(order: Record<string, unknown>) {
  if (!isCommissionReleasableStatus(order.status)) {
    throw createError({
      statusCode: 409,
      statusMessage: 'A comissão só pode ser calculada/liberada em OS concluída. Conclua a OS primeiro; o valor estimado continua visível na OS.'
    })
  }
}

/** Preview do recálculo (PR-8). SOMENTE LEITURA: nenhuma escrita, nenhum evento. */
export async function previewCommissionRecalculation({ supabase, organizationId, orderId, employeeId }: { supabase: SupabaseClient, organizationId: string, orderId: string, employeeId?: string | null }) {
  const calc = await calculateCommissionEntitlements({ supabase, organizationId, orderId, employeeId })
  assertEmployeeIsResponsible(calc, employeeId)
  assertOrderCompletedForCommissionRelease(calc.order)
  const state = await loadCommissionRecalcState(supabase, organizationId, orderId, calc.order)
  return buildCommissionRecalcDiff(calc, state, employeeId)
}

function assertEmployeeIsResponsible(calc: CommissionCalculation, employeeId?: string | null) {
  if (employeeId && !(calc.employeesById.has(employeeId) && calc.responsibleEmployeeIds.includes(employeeId))) {
    throw createError({ statusCode: 404, statusMessage: 'Funcionário não encontrado nesta OS' })
  }
}

/** referenceDate: YYYY-MM-DD real, entre a entrada da OS (inclusivo) e +3 meses de calendário (fim de mês ajustado). */
function resolveRecordReferenceDate(value: unknown, entryDate: unknown): string | null {
  if (value === undefined || value === null) return null
  const bad = () => createError({ statusCode: 400, statusMessage: 'Data de referência inválida.' })
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad()
  const [y, m, d] = value.split('-').map(Number) as [number, number, number]
  const parsed = new Date(Date.UTC(y, m - 1, d))
  if (parsed.getUTCFullYear() !== y || parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) throw bad()
  const entry = String(entryDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry)) return value
  const [ey, em, ed] = entry.split('-').map(Number) as [number, number, number]
  const limitMonth = new Date(Date.UTC(ey, em - 1 + 3, 1))
  const lastDay = new Date(Date.UTC(limitMonth.getUTCFullYear(), limitMonth.getUTCMonth() + 1, 0)).getUTCDate()
  const limit = `${limitMonth.getUTCFullYear()}-${String(limitMonth.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(ed, lastDay)).padStart(2, '0')}`
  if (value < entry || value > limit) {
    throw createError({ statusCode: 400, statusMessage: `A data de referência deve estar entre ${entry} e ${limit}.` })
  }
  return value
}

/**
 * Releases commission proportionally to how much of the order has actually
 * been received so far — never the calculated total upfront. Every call
 * (triggered whenever a receipt against the order is confirmed) recomputes
 * each employee's entitlement and how much of it is now justified, and tops
 * up with a brand new `pending` record for the difference. Existing records
 * — pending or already paid — are never edited or deleted, so a commission
 * that's already been paid out can't be silently erased or reduced; if a
 * later recalculation would imply paying back something already paid, that
 * is surfaced as a warning for manual reconciliation instead.
 *
 * When `order.commission_release_mode === 'full'` (copied from the
 * organization's setting when the order is created, and re-synced in
 * process-payment.post.ts only while no commission was released), the
 * received ratio is 0 until the plan exists, 1 when an `installment` line exists
 * or the PAID lines cover the total, and never proportional (down payments and
 * one-off receipts before the plan generate no commission in 'full').
 *
 * D4: nenhuma comissão nova é liberada (automático) enquanto a OS não estiver
 * 'completed', inclusive em modo 'full'. Estornos de pendentes continuam valendo.
 * O recálculo manual é barrado com 409 no handler generate-commissions.
 */
export async function releaseServiceOrderCommissions({
  supabase,
  organizationId,
  orderId,
  userEmail,
  userName,
  triggeringInstallmentId,
  employeeId,
  reason,
  overrideAction,
  overrideCommissionPlanId,
  history,
  recalculateAll,
  referenceDate,
  allowReduction
}: ReleaseServiceOrderCommissionsParams) {
  const warnings: string[] = []
  const trimmedReason = String(reason || '').trim()
  const manualMode = Boolean(employeeId) || Boolean(recalculateAll)

  if (manualMode && !trimmedReason) {
    throw createError({ statusCode: 400, statusMessage: 'Informe o motivo do recálculo.' })
  }
  if (trimmedReason.length > 500) {
    throw createError({ statusCode: 400, statusMessage: 'O motivo deve ter no máximo 500 caracteres.' })
  }

  if (overrideAction && !employeeId) {
    throw createError({ statusCode: 400, statusMessage: 'employeeId é obrigatório para aplicar ou remover uma comissão manual.' })
  }

  let overridePlan: { id: string, name: string } | null = null
  if (overrideAction === 'apply') {
    if (!overrideCommissionPlanId) {
      throw createError({ statusCode: 400, statusMessage: 'Selecione a configuração de comissão a aplicar.' })
    }
    const plan = await fetchCommissionPlan(supabase, organizationId, overrideCommissionPlanId)
    if (!plan || !plan.active) {
      throw createError({ statusCode: 400, statusMessage: 'Configuração de comissão inválida ou inativa.' })
    }
    overridePlan = { id: plan.id, name: plan.name }
  }

  const calc = await calculateCommissionEntitlements({ supabase, organizationId, orderId, employeeId, overrideAction, overridePlan })
  const { order, employeesById, existingLog, entitlements, totalCommission, itemsSnapshot } = calc
  assertEmployeeIsResponsible(calc, employeeId)
  // D4: manual (generate-commissions) exige OS concluída; falha antes de qualquer escrita.
  if (manualMode) assertOrderCompletedForCommissionRelease(order)
  const recordReferenceDate = resolveRecordReferenceDate(referenceDate, order.entry_date)

  // Manual (employeeId ou recalculateAll): diff calculado ANTES de qualquer escrita; pago => 409 sem tocar em nada.
  let state = manualMode ? await loadCommissionRecalcState(supabase, organizationId, orderId, order) : null
  const diff = state ? buildCommissionRecalcDiff(calc, state, employeeId) : null
  if (employeeId && diff?.employees.some(entry => entry.hasPaid)) {
    const employeeName = employeesById.get(employeeId)?.name || 'este funcionário'
    throw createError({
      statusCode: 409,
      statusMessage: `Não é possível recalcular: ${employeeName} já possui comissão paga nesta OS.`
    })
  }

  await supabase
    .from('service_orders')
    .update({ items: itemsSnapshot.items, commission_amount: totalCommission, updated_by: userEmail || null })
    .eq('id', orderId)

  const zeroEntitlement = (id: string): EmployeeEntitlement => ({
    employeeId: id,
    totalAmount: 0,
    commissionType: null,
    commissionPercentage: null,
    commissionBase: null,
    itemAmount: 0,
    itemCost: 0,
    commissionPlanId: null,
    commissionRuleId: null,
    commissionRuleVersionId: null,
    commissionRuleName: null,
    commissionAmountSnapshot: null
  })

  state = state ?? await loadCommissionRecalcState(supabase, organizationId, orderId, order)
  const receivedRatio = state.receivedRatio
  const protectFromReduction = state.fullWithoutPlan && !manualMode && !allowReduction
  const recordsByEmployee = state.recordsByEmployee

  // Recálculo manual: todo funcionário recalculável do escopo, mesmo sem regra (zero), para remover pendentes inválidos.
  // Automático (KF-26): responsável ativo que perdeu a regra (direito 0) mas ainda tem registros entra com direito zero,
  // para o pendente ser recolhido pelo fluxo normal de estorno (pagos nunca são tocados).
  let targetEntitlements: EmployeeEntitlement[]
  let zeroedEmployeeIds = new Set<string>()
  if (manualMode) {
    targetEntitlements = diff!.employees.filter(entry => entry.recalculable).map(entry => entitlements.find(e => e.employeeId === entry.employeeId) ?? zeroEntitlement(entry.employeeId))
  } else {
    const withEntitlement = new Set(entitlements.map(e => e.employeeId))
    const zeroed = [...state.recordsByEmployee.keys()]
      .filter(id => !withEntitlement.has(id) && calc.responsibleEmployeeIds.includes(id) && employeesById.has(id))
      .map(zeroEntitlement)
    zeroedEmployeeIds = new Set(zeroed.map(e => e.employeeId))
    targetEntitlements = [...entitlements, ...zeroed]
  }

  // PR-12: pendentes de quem NÃO é mais responsável da OS (removido). Pagos e bônus nunca entram
  // (loadCommissionRecalcState só lê record_type 'commission'; aqui só 'pending'). Não se aplica ao recálculo de um único funcionário.
  const stillResponsible = new Set(calc.responsibleEmployeeIds)
  const removedEmployeePending: Array<{ employeeId: string, record: ExistingCommissionRecord }> = []
  if (!employeeId) {
    for (const [removedId, records] of state.recordsByEmployee) {
      if (stillResponsible.has(removedId)) continue
      for (const record of records) if (record.status === 'pending') removedEmployeePending.push({ employeeId: removedId, record })
    }
  }

  const targetIdSet = new Set(targetEntitlements.map(e => e.employeeId))
  const hasOrphanPaid = !manualMode && [...state.recordsByEmployee.entries()].some(([id, records]) => !targetIdSet.has(id) && records.some(record => record.status === 'paid'))
  if (!manualMode && targetEntitlements.length === 0 && removedEmployeePending.length === 0 && !hasOrphanPaid) {
    return {
      orderId,
      commissions: [],
      totalCommission: 0,
      warnings: ['No responsible employees with commission, or no items, on this service order'],
      commissionChanges: [] as CommissionRecordChange[],
      reconciliationRequired: false,
      reconciliationEmployees: [] as Array<{ employeeId: string, name: string }>
    }
  }

  const createdCommissions: unknown[] = []
  // PR-14 (US-08): mudanças por registro (só o que o banco confirmou), para a trilha de auditoria do handler.
  const commissionChanges: CommissionRecordChange[] = []
  const historyEvents: OsEventInput[] = []
  const historyScope = history ? (history.scope ?? requestScope(history.event)) : ''
  const releaseMode = order.commission_release_mode === 'full' ? 'full' : 'proportional'
  // D4: guard defensivo das chamadas automáticas. Só bloqueia NOVA liberação quando a OS não está em status liberável (completed/invoiced/delivered);
  // chamadas legítimas pós-conclusão (pagar parcela, extra, excluir parcela, estorno) não são afetadas.
  const releaseBlockedByStatus = !manualMode && !isCommissionReleasableStatus(order.status)
  let blockedWarningAdded = false
  // F1/F4: sinal estruturado de conciliação manual (comissão paga divergente). id -> nome.
  const reconciliationEmployees = new Map<string, string>()
  const eventBase = (entityId: string, key: string) => ({ organizationId, serviceOrderId: orderId, entityType: 'employee_financial_record', entityId, idempotencyKey: key })
  const recalculationLogEntries: CommissionManualAdjustmentLogEntry[] = []
  const recalcSummaries: { employee_id: string, employee_name: string | null, before: { amount: number | null }, after: { amount: number | null }, removed: { id: string, amount: number | null }[] }[] = []

  // Recálculo manual herda a vigência dos pendentes que serão removidos (a MENOR). Leitura tolerante: coluna ausente/erro => null.
  async function loadInheritedDueDate(pendingIds: string[]): Promise<string | null> {
    if (!pendingIds.length) return null
    try {
      const { data, error } = await supabase
        .from('employee_financial_records')
        .select('id, due_date')
        .eq('organization_id', organizationId)
        .in('id', pendingIds)
      if (error || !data) return null
      const dates = (data as Array<{ due_date?: string | null }>)
        .map(row => (typeof row.due_date === 'string' ? row.due_date.slice(0, 10) : null))
        .filter((value): value is string => Boolean(value))
        .sort()
      return dates[0] ?? null
    } catch {
      return null
    }
  }

  // Vigência (due_date): regra da org lida uma única vez por geração (lazy: só se houver insert); evento = conclusão da OS
  // (BRT), ou o dia da geração (BRT) quando a OS ainda não tem completion_date. Passado é aceito.
  let dueRulePromise: Promise<CommissionDueRule | null> | null = null
  async function resolveGeneratedDueDate(): Promise<string | null> {
    dueRulePromise = dueRulePromise ?? loadCommissionDueRule(supabase, organizationId)
    const rule = await dueRulePromise
    if (!rule) return null
    try {
      const eventDay = dayKeyBRT(order.completion_date as string | null | undefined) ?? dayKeyBRT(new Date())
      return eventDay ? computeCommissionDueDate(rule, eventDay) : null
    } catch {
      return null
    }
  }

  // inheritedDueDate: menor due_date dos pendentes que o recálculo manual está substituindo (undefined/null = calcular pela regra).
  async function insertCommissionRecord(entitlement: EmployeeEntitlement, amount: number, inheritedDueDate?: string | null) {
    const dueDate = inheritedDueDate || await resolveGeneratedDueDate()
    const basePayload = {
      organization_id: organizationId,
      employee_id: entitlement.employeeId,
      service_order_id: orderId,
      service_order_installment_id: triggeringInstallmentId || null,
      record_type: 'commission',
      amount,
      status: 'pending',
      description: `Comissão - #${order.number}`,
      reference_date: recordReferenceDate || order.entry_date || new Date().toISOString().split('T')[0],
      created_by: userEmail || null,
      updated_by: userEmail || null
    }

    const snapshotPayload = {
      commission_type: entitlement.commissionType,
      commission_percentage: entitlement.commissionPercentage,
      commission_base: entitlement.commissionBase,
      item_name: `#${order.number}`,
      item_amount: entitlement.itemAmount,
      item_cost: entitlement.itemCost,
      // New-model traceability (20240101000085) — only set when the whole
      // entitlement came from one single rule (see computeEmployeeEntitlements'
      // doc comment); null for legacy-path entitlements and for
      // multi-rule entitlements that can't be attributed to one rule.
      commission_plan_id: entitlement.commissionPlanId,
      commission_rule_id: entitlement.commissionRuleId,
      commission_rule_version_id: entitlement.commissionRuleVersionId,
      commission_rule_name: entitlement.commissionRuleName,
      commission_amount_snapshot: entitlement.commissionAmountSnapshot
    }

    const duePayload = dueDate ? { due_date: dueDate } : {}

    let { data: commissionRecord, error: commissionError } = await supabase
      .from('employee_financial_records')
      .insert({ ...basePayload, ...duePayload, ...snapshotPayload })
      .select()
      .single()

    // Coluna due_date ausente (migration 125 não aplicada): reinsere sem a vigência.
    let withDue = Object.keys(duePayload).length > 0
    if (commissionError && withDue && isMissingDueDateColumn(commissionError)) {
      withDue = false
      ;({ data: commissionRecord, error: commissionError } = await supabase
        .from('employee_financial_records')
        .insert({ ...basePayload, ...snapshotPayload })
        .select()
        .single())
    }

    if (commissionError && isMissingCommissionSnapshotColumn(commissionError)) {
      ({ data: commissionRecord, error: commissionError } = await supabase
        .from('employee_financial_records')
        .insert(withDue ? { ...basePayload, ...duePayload } : basePayload)
        .select()
        .single())
    }

    if (commissionError) {
      throw createError({ statusCode: 500, statusMessage: commissionError.message })
    }

    if (commissionRecord) {
      createdCommissions.push(commissionRecord)
      commissionChanges.push({ id: String(commissionRecord.id), employee_id: entitlement.employeeId, service_order_id: orderId, op: 'create', after: { status: 'pending', amount } })
      // Pelo fluxo manual (employeeId) o evento é `commission.recalculated` (por funcionário), não `released`.
      if (history && !manualMode && commissionRecord.id) {
        historyEvents.push(osEvent('commission.released', eventBase(String(commissionRecord.id), OS_EVENT_KEYS.commissionReleased(String(commissionRecord.id))), {
          employee_name: employeesById.get(entitlement.employeeId)?.name ?? null,
          amount: snapshotMoney(amount),
          release_mode: releaseMode,
          rule_name: entitlement.commissionRuleName ?? null
        }))
      }
    }
  }

  // Falha parcial (recálculo geral): funcionários já concluídos precisam de log/evento antes do erro subir.
  let partialFailure: { employee_id: string, employee_name: string | null } | null = null
  let loopError: unknown = null
  try {
    for (const entitlement of targetEntitlements) {
      partialFailure = { employee_id: entitlement.employeeId, employee_name: employeesById.get(entitlement.employeeId)?.name ?? null }
      const existingForEmployee = recordsByEmployee.get(entitlement.employeeId) || []

      const released = roundCurrency(Math.min(entitlement.totalAmount, entitlement.totalAmount * receivedRatio))
      const existingSum = roundCurrency(existingForEmployee.reduce((sum, record) => sum + record.amount, 0))
      const delta = roundCurrency(released - existingSum)

      if (manualMode) {
      // Manual recalculation (Recalcular / apply-or-remove override):
      // consolidate this employee's PENDING records on this order into a
      // single row reflecting the fresh total, instead of layering another
      // delta record on top of stale ones every time it's run. Paid records
      // are never touched (blocked above already). Kept separate from the
      // automatic payment-triggered path below, which still tops up/claws
      // back incrementally — each installment paid legitimately justifies
      // another slice, unlike a manual recalculation correcting the same
      // total.
      //
      // Order matters (PR-9 / US-09): insert the new pending record FIRST and
      // remove the old ones only after the insert succeeded, so a failed
      // insert never leaves the OS without commission (insert errors throw
      // inside insertCommissionRecord, before any delete runs). If removing
      // an old record fails, the OS keeps TEMPORARILY DUPLICATED pending
      // records (new + leftover old) — accepted and documented risk, chosen
      // over losing the commission — and a 500 listing the leftover ids is
      // raised so it can be cleaned up manually.
        const pendingRecords = existingForEmployee.filter(record => record.status === 'pending')

        // Recálculo geral: quem não tem nada antes nem depois não gera ruído no log/evento.
        if (!employeeId && pendingRecords.length === 0 && released < 0.01 && existingSum < 0.01) continue

        if (released >= 0.01) {
          await insertCommissionRecord(entitlement, released, await loadInheritedDueDate(pendingRecords.map(record => record.id)))
        }

        const leftoverIds: string[] = []
        for (const record of pendingRecords) {
          const { error: removeError } = await supabase
            .from('employee_financial_records')
            .delete()
            .eq('id', record.id)
            .eq('organization_id', organizationId)
            .is('deleted_at', null)
          if (removeError) leftoverIds.push(record.id)
          else commissionChanges.push({ id: record.id, employee_id: entitlement.employeeId, service_order_id: orderId, op: 'delete', before: { status: 'pending', amount: record.amount } })
        }

        if (leftoverIds.length) {
          throw createError({
            statusCode: 500,
            statusMessage: `Falha ao remover comissões pendentes antigas (ids que sobraram: ${leftoverIds.join(', ')}). A nova comissão foi criada; remova os registros antigos para evitar duplicidade.`
          })
        }
      } else if (delta >= 0.01) {
        // D4: sem liberar comissão em OS que não está concluída (nem em modo 'full'). Estorno (delta < 0) segue permitido.
        if (releaseBlockedByStatus) {
          if (!blockedWarningAdded) {
            warnings.push('Comissão não liberada: a OS ainda não está concluída. O valor estimado segue na OS.')
            blockedWarningAdded = true
          }
        } else {
          await insertCommissionRecord(entitlement, delta)
        }
      } else if (delta <= -0.01 && !protectFromReduction) {
      // Receipts were reversed since the last release — claw back from
      // pending records first (most recent first), never from ones already
      // paid out.
        let remainingToRemove = Math.abs(delta)
        const pendingRecords = existingForEmployee
          .filter(record => record.status === 'pending')
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))

        for (const record of pendingRecords) {
          if (remainingToRemove <= 0.01) break

          if (record.amount <= remainingToRemove + 0.01) {
            const { error: removeError } = await supabase.from('employee_financial_records').delete().eq('id', record.id)
            remainingToRemove = roundCurrency(remainingToRemove - record.amount)
            if (!removeError) commissionChanges.push({ id: record.id, employee_id: entitlement.employeeId, service_order_id: orderId, op: 'delete', before: { status: 'pending', amount: record.amount } })
            // Só registra o que o banco confirmou (delete sem erro).
            // Funcionário sem regra (direito 0, KF-26): recolhido sem evento (contrato de f1-handlers-review-fixes: sem commission.* nesse cenário).
            if (history && !removeError && !zeroedEmployeeIds.has(entitlement.employeeId)) {
              historyEvents.push(osEvent('commission.removed', eventBase(record.id, OS_EVENT_KEYS.commissionRemoved(record.id)), commissionRemovedPayload(
                { id: record.id, amount: record.amount, status: record.status },
                employeesById.get(entitlement.employeeId)?.name ?? null,
                'recalculated'
              )))
            }
          } else {
            const { error: reduceError } = await supabase
              .from('employee_financial_records')
              .update({ amount: roundCurrency(record.amount - remainingToRemove), updated_by: userEmail || null })
              .eq('id', record.id)
            if (!reduceError) commissionChanges.push({ id: record.id, employee_id: entitlement.employeeId, service_order_id: orderId, op: 'update', before: { status: 'pending', amount: record.amount }, after: { status: 'pending', amount: roundCurrency(record.amount - remainingToRemove) } })
            if (history && !reduceError) {
              historyEvents.push(osEvent('commission.recalculated', eventBase(record.id, OS_EVENT_KEYS.commissionRecalculatedRecord(record.id, historyScope)), {
                employee_name: employeesById.get(entitlement.employeeId)?.name ?? null,
                previous_amount: snapshotMoney(record.amount),
                new_amount: snapshotMoney(record.amount - remainingToRemove)
              }))
            }
            remainingToRemove = 0
          }
        }

        if (remainingToRemove > 0.01) {
          const paidName = employeesById.get(entitlement.employeeId)?.name || entitlement.employeeId
          warnings.push(
            `Funcionário ${paidName}: comissão já paga (${remainingToRemove.toFixed(2)}) excede o valor agora liberado. Requer reconciliação manual.`
          )
          reconciliationEmployees.set(entitlement.employeeId, paidName)
        }
      }

      if (manualMode) {
        recalcSummaries.push({
          employee_id: entitlement.employeeId,
          employee_name: employeesById.get(entitlement.employeeId)?.name || null,
          before: { amount: snapshotMoney(existingSum) },
          after: { amount: snapshotMoney(released) },
          removed: existingForEmployee.filter(record => record.status === 'pending').map(record => ({ id: record.id, amount: snapshotMoney(record.amount) }))
        })
        recalculationLogEntries.push({
          employee_id: entitlement.employeeId,
          employee_name: employeesById.get(entitlement.employeeId)?.name || null,
          reason: trimmedReason,
          previous_amount: existingSum,
          new_amount: released,
          recalculated_by_email: userEmail || null,
          recalculated_by_name: userName || null,
          recalculated_at: new Date().toISOString(),
          ...(overrideAction
            ? {
                override_action: overrideAction,
                override_commission_plan_id: overrideAction === 'apply' ? overridePlan!.id : null,
                override_commission_plan_name: overrideAction === 'apply' ? overridePlan!.name : null
              }
            : {})
        })
      }
      partialFailure = null
    }

    // PR-12: só depois de todos os inserts dos responsáveis atuais (uma falha acima aborta antes de recolher).
    if (removedEmployeePending.length) {
      const removedIds = [...new Set(removedEmployeePending.map(entry => entry.employeeId))]
      const { data: removedEmployees } = await supabase
        .from('employees')
        .select('id, name')
        .eq('organization_id', organizationId)
        .in('id', removedIds)
      const removedNames = new Map((removedEmployees || []).map(employee => [String(employee.id), (employee as { name?: string | null }).name ?? null]))
      const leftoverRemovedIds: string[] = []
      for (const { employeeId: removedId, record } of removedEmployeePending) {
        const { error: removeError } = await supabase
          .from('employee_financial_records')
          .delete()
          .eq('id', record.id)
          .eq('organization_id', organizationId)
          .eq('service_order_id', orderId)
          .eq('status', 'pending')
          .is('deleted_at', null)
        if (removeError) {
          leftoverRemovedIds.push(record.id)
          continue
        }
        commissionChanges.push({ id: record.id, employee_id: removedId, service_order_id: orderId, op: 'delete', before: { status: 'pending', amount: record.amount } })
        if (history) {
          historyEvents.push(osEvent('commission.removed', eventBase(record.id, OS_EVENT_KEYS.commissionRemoved(record.id)), commissionRemovedPayload(
            { id: record.id, amount: record.amount, status: record.status },
            removedNames.get(removedId) ?? null,
            'employee_removed'
          )))
        }
      }
      if (leftoverRemovedIds.length) {
        warnings.push(`Não foi possível recolher comissões pendentes de funcionário removido da OS (ids: ${leftoverRemovedIds.join(', ')}).`)
      }
    }
  } catch (error) {
    loopError = error
  }

  // F1: automático — comissão PAGA de funcionário fora do alvo do cálculo (removido da OS, inativo ou ausente) não é
  // tocada nem recalculável aqui; sinaliza conciliação manual. Falha ao montar o aviso nunca derruba a liberação.
  if (!manualMode && !loopError) {
    try {
      const targetIds = new Set(targetEntitlements.map(e => e.employeeId))
      const orphanPaid = [...state.recordsByEmployee.entries()]
        .filter(([id, records]) => !targetIds.has(id) && records.some(record => record.status === 'paid'))
        .map(([id]) => id)
      if (orphanPaid.length) {
        const missing = orphanPaid.filter(id => !employeesById.get(id)?.name)
        const fetched = new Map<string, string>()
        if (missing.length) {
          const { data: rows } = await supabase.from('employees').select('id, name').eq('organization_id', organizationId).in('id', missing)
          for (const row of rows || []) fetched.set(String(row.id), String(row.name))
        }
        for (const id of orphanPaid) {
          if (reconciliationEmployees.has(id)) continue
          const name = employeesById.get(id)?.name || fetched.get(id) || 'Funcionário não identificado'
          reconciliationEmployees.set(id, name)
          warnings.push(`Funcionário ${name}: possui comissão já paga nesta OS, mas não é mais responsável ativo dela. Requer reconciliação manual.`)
        }
      }
    } catch (orphanError) {
      console.error('[commissions] falha ao verificar comissão paga de funcionário fora da OS', orphanError)
    }
  }

  if (recalculationLogEntries.length) {
    try {
      await flushRecalculation()
    } catch (flushError) {
      // Em falha parcial o erro original é o que importa; não o mascare.
      if (!loopError) throw flushError
      console.error('[commissions] falha ao gravar log/evento do recálculo parcial', flushError)
    }
  } else if (history && historyEvents.length) {
    try {
      await recordWithContext(history, supabase, () => historyEvents)
    } catch (flushError) {
      if (!loopError) throw flushError
    }
  }
  if (loopError) throw loopError

  async function flushRecalculation() {
    if (recalculationLogEntries.length) {
      const { error: logError } = await supabase
        .from('service_orders')
        .update({ commission_manual_adjustments_log: [...existingLog, ...recalculationLogEntries] })
        .eq('id', orderId)

      // UM único commission.recalculated por aplicação (PR-8). O topo mantém o formato anterior (funcionário único)
      // e `employees` traz o antes/depois/removidos por funcionário.
      if (history && !logError) {
        const first = recalculationLogEntries[0]!
        const sumOf = (key: 'previous_amount' | 'new_amount') => recalculationLogEntries.reduce((total, entry) => total + Number(entry[key] || 0), 0)
        historyEvents.push(osEvent('commission.recalculated', { organizationId, serviceOrderId: orderId, entityType: employeeId ? 'employee' : 'service_order', entityId: employeeId || orderId, idempotencyKey: OS_EVENT_KEYS.commissionRecalculatedEmployee(orderId, employeeId || 'all', historyScope) }, {
          employee_name: employeeId ? (first.employee_name ?? null) : null,
          previous_amount: snapshotMoney(employeeId ? first.previous_amount : sumOf('previous_amount')),
          new_amount: snapshotMoney(employeeId ? first.new_amount : sumOf('new_amount')),
          reason: first.reason || null,
          override_action: first.override_action ?? null,
          override_plan_name: first.override_commission_plan_name ?? null,
          reference_date: recordReferenceDate,
          employees: recalcSummaries,
          ...(loopError ? { partial_failure: partialFailure } : {})
        }))
      }
    }

    if (history && historyEvents.length) {
      await recordWithContext(history, supabase, () => historyEvents)
    }
  }

  return {
    orderId,
    commissions: createdCommissions,
    totalCommission,
    warnings,
    recalculationLogEntry: recalculationLogEntries[0] ?? null,
    diff,
    commissionChanges,
    // F4: sinal estruturado (não depende do texto dos avisos).
    reconciliationRequired: reconciliationEmployees.size > 0,
    reconciliationEmployees: [...reconciliationEmployees.entries()].map(([employeeId, name]) => ({ employeeId, name }))
  }
}
