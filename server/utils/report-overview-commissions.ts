// Comissões (sem bônus) calculadas de forma única para a Visão Geral e o relatório de Comissões.
//   - pagas      : employee_financial_records paid com payment_date no período (já entram em "Custo bruto"
//                  como despesa paga; aqui só para detalhar, NÃO somam de novo).
//   - pendentes  : registros pending de OS do período.
//   - a lançar   : direito de comissão da OS (motor de planos) menos o que já foi lançado (pago + pendente).
// Data das OS = dia de competência (commissionOrderDay): conclusão (fallback entrada) nas finalizadas, entrada nas
// demais, a mesma base da Receita bruta. OS cancelada, orçamento e excluída ficam de fora.
// Pendentes + a lançar compõem "Custo estimado". Valores de OS em andamento são estimativa (itens podem mudar).
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  toCommissionMonthStart,
  resolveEffectiveCommissionRules,
  getActiveOverridePlanIds,
  type ResolvedCommissionRule,
  type CommissionManualAdjustmentLogEntry
} from '../../lib/utils/employee-commission-engine'
import { resolveEmployeeCommissionRulesForEmployees, resolveCommissionPlanRules } from './employee-commission-plans'
import { computeEmployeeEntitlements } from './service-order-commissions'
import { fetchAllOrganizationRows } from './supabase-pagination'
import { roundMoney, toNumber } from './report-helpers'
import type { CommissionDueRule } from '../../lib/utils/commission-due-date'

export interface OverviewCommissions {
  paid: number
  paidCount: number
  pending: number
  pendingCount: number
  unlaunched: number
  unlaunchedOrders: number
  // "A lançar" separado: OS concluídas (liberável agora x aguardando recebimento) e OS em andamento.
  unlaunchedCompleted: number
  unlaunchedCompletedReleasable: number
  unlaunchedCompletedAwaiting: number
  unlaunchedCompletedOrders: number
  unlaunchedInProgress: number
  unlaunchedInProgressOrders: number
}

export interface CommissionOrderRow {
  id: string
  entry_date: string | null
  completion_date?: string | null
  status: string | null
  items?: unknown
  responsible_employees?: unknown
  discount?: unknown
  total_taxes_amount?: unknown
  commission_manual_adjustments_log?: unknown
  number?: string | null
  payment_status?: string | null
  payment_method?: string | null
}

/** Estado de liberação da OS (report_commission_base): modo da OS, total, recebido (parcelas pagas) e se há plano de parcelas. */
export interface CommissionOrderState {
  mode: string | null
  total: number
  received: number
  hasPlan: boolean
}

export interface UnlaunchedBreakdown {
  unlaunched: number
  unlaunchedOrders: number
  completed: {
    total: number
    /** Já devida pelo modo da OS e ainda não lançada. */
    releasableNow: number
    /** Depende de recebimentos futuros do cliente (modo proporcional) ou do plano de parcelas (modo integral). */
    awaitingReceipt: number
    orders: number
    ordersByMode: { full: number, proportional: number }
  }
  inProgress: { total: number, orders: number }
}

const FINISHED_STATUSES = ['completed', 'invoiced', 'delivered']

/**
 * Razão de liberação da OS (espelha loadCommissionRecalcState em service-order-commissions.ts):
 *  - 'full': 1 quando existe plano de parcelas (linha `installment`) ou o pago cobre o total da OS; senão 0.
 *  - 'proportional' (padrão): recebido / total, entre 0 e 1.
 */
export function commissionReleaseRatio(state: CommissionOrderState | undefined): number {
  if (!state) return 0
  const total = Number(state.total) || 0
  const received = Number(state.received) || 0
  if (state.mode === 'full') {
    const coveredByPaid = total > 0 && received >= total - 0.01
    return state.hasPlan || coveredByPaid ? 1 : 0
  }
  return total > 0 ? Math.min(1, Math.max(0, received / total)) : 0
}

function responsibleIds(order: CommissionOrderRow): string[] {
  return Array.isArray(order.responsible_employees)
    ? (order.responsible_employees as { employee_id?: string | null }[])
        .map(r => String(r?.employee_id || ''))
        .filter(Boolean)
    : []
}

export interface UnlaunchedInput {
  orders: CommissionOrderRow[]
  /** Já lançado (pago + pendente) por `${orderId}|${employeeId}`; vem de report_commission_base. */
  launched: Map<string, number>
  /** Parte do lançado que está PENDENTE de pagamento (mesma chave). Ausente = 0. */
  launchedPending?: Map<string, number>
  /** Estado de liberação por OS (modo/recebido/plano), de report_commission_base. */
  orderStates?: Map<string, CommissionOrderState>
  activeEmployeeIds: Set<string>
  employeeFilter?: Set<string> | null
}

/** Linha OS x funcionário do cálculo de "a lançar" (valores brutos, sem arredondar). */
export interface UnlaunchedRow {
  order: CommissionOrderRow
  orderId: string
  employeeId: string
  /** Direito de comissão calculado pelo motor de planos (0 = funcionário só com lançamento, sem direito calculado). */
  entitled: number
  /** Já lançado (pago + pendente). */
  launched: number
  /** Parte do lançado ainda pendente de pagamento (launched - launchedPending = já pago). */
  launchedPending: number
  /** max(0, direito - lançado). */
  remaining: number
  /** Parte do restante que o modo da OS já permite lançar agora. */
  releasable: number
  /** OS concluída/faturada/entregue. */
  finished: boolean
  /** Modo de liberação da OS (só OS finalizadas; null nas demais). */
  releaseMode: 'full' | 'proportional' | null
  /** true = há direito calculado; false = linha só com lançamento. */
  hasEntitlement: boolean
}

/**
 * Miolo do "a lançar": uma linha por OS x funcionário. Cobre a UNIÃO de direitos (motor de planos) e lançamentos
 * (`launched`): quem tem lançamento mas não tem direito calculado (regra removida, inativo) vira linha com entitled=0.
 * `employeeFilter` restringe aos funcionários informados. Não faz fold por OS: ver foldUnlaunchedRows.
 */
export async function computeUnlaunchedRows(
  supabase: SupabaseClient,
  organizationId: string,
  input: UnlaunchedInput
): Promise<UnlaunchedRow[]> {
  const { orders, launched, activeEmployeeIds, employeeFilter } = input
  const orderStates = input.orderStates ?? new Map<string, CommissionOrderState>()
  if (orders.length === 0) return []

  const employeeIds = [...new Set(orders.flatMap(responsibleIds))].filter(id => activeEmployeeIds.has(id))
  const monthOf = (o: CommissionOrderRow) => toCommissionMonthStart(String(o.entry_date).slice(0, 10))
  const rulesByMonth = new Map<string, Map<string, ResolvedCommissionRule[]>>()
  await Promise.all([...new Set(orders.map(monthOf))].map(async (referenceDate) => {
    rulesByMonth.set(referenceDate, await resolveEmployeeCommissionRulesForEmployees(supabase, organizationId, employeeIds, referenceDate))
  }))

  // Lançado indexado por OS (evita varrer o mapa inteiro a cada OS).
  const launchedByOrder = new Map<string, string[]>()
  for (const key of launched.keys()) {
    const sep = key.indexOf('|')
    if (sep < 0) continue
    const oid = key.slice(0, sep)
    const list = launchedByOrder.get(oid)
    if (list) list.push(key.slice(sep + 1))
    else launchedByOrder.set(oid, [key.slice(sep + 1)])
  }

  const planRulesCache = new Map<string, ResolvedCommissionRule[]>()
  const rows: UnlaunchedRow[] = []
  for (const order of orders) {
    const referenceDate = monthOf(order)
    const log = Array.isArray(order.commission_manual_adjustments_log)
      ? order.commission_manual_adjustments_log as CommissionManualAdjustmentLogEntry[]
      : []
    const planRules = new Map<string, ResolvedCommissionRule[]>()
    for (const planId of getActiveOverridePlanIds(log)) {
      const cacheKey = `${planId}|${referenceDate}`
      if (!planRulesCache.has(cacheKey)) {
        planRulesCache.set(cacheKey, await resolveCommissionPlanRules(supabase, organizationId, planId, referenceDate))
      }
      planRules.set(planId, planRulesCache.get(cacheKey)!)
    }
    const rules = resolveEffectiveCommissionRules(rulesByMonth.get(referenceDate) ?? new Map(), log, planRules)
    const entitlements = computeEmployeeEntitlements({
      order: order as unknown as Record<string, unknown>,
      activeEmployeeIds,
      rulesByEmployeeId: rules
    })
    const finished = FINISHED_STATUSES.includes(String(order.status))
    const state = orderStates.get(String(order.id))
    const ratio = finished ? commissionReleaseRatio(state) : 0
    const releaseMode = finished ? (state?.mode === 'full' ? 'full' : 'proportional') : null
    const seen = new Set<string>()
    for (const ent of entitlements) {
      if (employeeFilter && !employeeFilter.has(ent.employeeId)) continue
      seen.add(ent.employeeId)
      const already = launched.get(`${order.id}|${ent.employeeId}`) ?? 0
      const alreadyPending = input.launchedPending?.get(`${order.id}|${ent.employeeId}`) ?? 0
      const remaining = Math.max(0, ent.totalAmount - already)
      // Liberável agora = o que o modo da OS já permite (total x razão) menos o já lançado; o resto aguarda recebimento.
      const releasable = Math.min(remaining, Math.max(0, roundMoney(Math.min(ent.totalAmount, ent.totalAmount * ratio)) - already))
      rows.push({ order, orderId: String(order.id), employeeId: ent.employeeId, entitled: ent.totalAmount, launched: already, launchedPending: alreadyPending, remaining, releasable, finished, releaseMode, hasEntitlement: true })
    }
    for (const employeeId of launchedByOrder.get(String(order.id)) ?? []) {
      if (seen.has(employeeId)) continue
      if (employeeFilter && !employeeFilter.has(employeeId)) continue
      const already = launched.get(`${order.id}|${employeeId}`) ?? 0
      const alreadyPending = input.launchedPending?.get(`${order.id}|${employeeId}`) ?? 0
      if (already <= 0) continue
      rows.push({ order, orderId: String(order.id), employeeId, entitled: 0, launched: already, launchedPending: alreadyPending, remaining: 0, releasable: 0, finished, releaseMode, hasEntitlement: false })
    }
  }
  return rows
}

/** Fold das linhas por OS no total "a lançar" (mesma semântica histórica: OS só conta se o restante arredondado > 0). */
export function foldUnlaunchedRows(rows: UnlaunchedRow[]): UnlaunchedBreakdown {
  const byOrder = new Map<string, { finished: boolean, mode: 'full' | 'proportional' | null, remaining: number, releasable: number }>()
  for (const r of rows) {
    const cur = byOrder.get(r.orderId) ?? { finished: r.finished, mode: r.releaseMode, remaining: 0, releasable: 0 }
    cur.remaining += r.remaining
    cur.releasable += r.releasable
    byOrder.set(r.orderId, cur)
  }
  let completedTotal = 0
  let completedReleasable = 0
  let completedOrders = 0
  const ordersByMode = { full: 0, proportional: 0 }
  let inProgressTotal = 0
  let inProgressOrders = 0
  for (const o of byOrder.values()) {
    if (roundMoney(o.remaining) <= 0) continue
    if (o.finished) {
      completedTotal += o.remaining
      completedReleasable += o.releasable
      completedOrders += 1
      ordersByMode[o.mode === 'full' ? 'full' : 'proportional'] += 1
    } else {
      inProgressTotal += o.remaining
      inProgressOrders += 1
    }
  }
  const completed = roundMoney(completedTotal)
  const releasable = roundMoney(completedReleasable)
  return {
    unlaunched: roundMoney(completedTotal + inProgressTotal),
    unlaunchedOrders: completedOrders + inProgressOrders,
    completed: { total: completed, releasableNow: releasable, awaitingReceipt: roundMoney(completed - releasable), orders: completedOrders, ordersByMode },
    inProgress: { total: roundMoney(inProgressTotal), orders: inProgressOrders }
  }
}

/**
 * Comissão ainda NÃO lançada das OS dadas: direito (motor de planos, regras vigentes no mês de entrada da OS)
 * menos o já lançado (pago + pendente; cancelado ignorado; vem de report_commission_base). Usada pela Visão Geral e pelo relatório de Comissões.
 * `employeeFilter`: restringe aos funcionários informados (filtro do relatório). Fold sobre computeUnlaunchedRows.
 */
export async function computeUnlaunchedCommissions(
  supabase: SupabaseClient,
  organizationId: string,
  input: UnlaunchedInput
): Promise<UnlaunchedBreakdown> {
  return foldUnlaunchedRows(await computeUnlaunchedRows(supabase, organizationId, input))
}

export interface OverviewCommissionBase {
  paid: number
  paidCount: number
  pending: number
  pendingCount: number
  orderIds: string[]
  launched: Map<string, number>
  launchedPending: Map<string, number>
  orderStates: Map<string, CommissionOrderState>
}

/** RPC report_commission_base (migration 121): pago/pendente do período, ids das OS e o já lançado por OS/funcionário. */
export async function loadCommissionBase(
  supabase: SupabaseClient,
  organizationId: string,
  fromKey: string,
  toKey: string,
  orderStatuses: string[] = []
): Promise<OverviewCommissionBase> {
  const { data, error } = await supabase.rpc('report_commission_base', {
    p_organization_id: organizationId,
    p_from: fromKey,
    p_to: toKey,
    p_order_statuses: orderStatuses
  })
  if (error) throw new Error(error.message)
  const d = (data ?? {}) as {
    paid?: number
    paidCount?: number
    pending?: number
    pendingCount?: number
    orderIds?: string[]
    orderStates?: { orderId: string, mode: string | null, total: number, received: number, hasPlan: boolean }[]
    launched?: { orderId: string, employeeId: string, amount: number, pending?: number }[]
  }
  const launched = new Map<string, number>()
  const launchedPending = new Map<string, number>()
  for (const l of d.launched ?? []) {
    launched.set(`${l.orderId}|${l.employeeId}`, toNumber(l.amount, 0))
    launchedPending.set(`${l.orderId}|${l.employeeId}`, toNumber(l.pending, 0))
  }
  const orderStates = new Map<string, CommissionOrderState>()
  for (const o of d.orderStates ?? []) {
    orderStates.set(String(o.orderId), { mode: o.mode, total: toNumber(o.total, 0), received: toNumber(o.received, 0), hasPlan: !!o.hasPlan })
  }
  return {
    paid: roundMoney(toNumber(d.paid, 0)),
    paidCount: toNumber(d.paidCount, 0),
    pending: roundMoney(toNumber(d.pending, 0)),
    pendingCount: toNumber(d.pendingCount, 0),
    orderIds: (d.orderIds ?? []).map(String),
    launched,
    launchedPending,
    orderStates
  }
}

const ORDER_COLUMNS = 'id, entry_date, completion_date, status, items, responsible_employees, discount, total_taxes_amount, commission_manual_adjustments_log, number, payment_status, payment_method'
// Lotes pequenos: o filtro `in` vai na URL e 200 UUIDs (~7,5 KB) chegam perto do limite de 8 KB do gateway.
const ID_CHUNK = 50

/** Só as OS necessárias (ids do período), em lotes; evita baixar todas as OS da organização. */
export async function fetchCommissionOrdersByIds(supabase: SupabaseClient, organizationId: string, ids: string[]): Promise<CommissionOrderRow[]> {
  const rows: CommissionOrderRow[] = []
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from('service_orders')
      .select(ORDER_COLUMNS)
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .in('id', ids.slice(i, i + ID_CHUNK))
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as unknown as CommissionOrderRow[]))
  }
  return rows
}

export async function computeOverviewCommissions(
  supabase: SupabaseClient,
  organizationId: string,
  fromKey: string,
  toKey: string
): Promise<OverviewCommissions> {
  const base = await loadCommissionBase(supabase, organizationId, fromKey, toKey)
  const [orders, employees] = await Promise.all([
    fetchCommissionOrdersByIds(supabase, organizationId, base.orderIds),
    fetchAllOrganizationRows<{ id: string }>(supabase, {
      table: 'employees',
      organizationId,
      columns: 'id',
      nullColumns: ['deleted_at']
    })
  ])

  const u = await computeUnlaunchedCommissions(supabase, organizationId, {
    orders,
    launched: base.launched,
    orderStates: base.orderStates,
    activeEmployeeIds: new Set(employees.map(e => String(e.id)))
  })

  return {
    paid: base.paid,
    paidCount: base.paidCount,
    pending: base.pending,
    pendingCount: base.pendingCount,
    unlaunched: u.unlaunched,
    unlaunchedOrders: u.unlaunchedOrders,
    unlaunchedCompleted: u.completed.total,
    unlaunchedCompletedReleasable: u.completed.releasableNow,
    unlaunchedCompletedAwaiting: u.completed.awaitingReceipt,
    unlaunchedCompletedOrders: u.completed.orders,
    unlaunchedInProgress: u.inProgress.total,
    unlaunchedInProgressOrders: u.inProgress.orders
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Previsto de comissões por VIGÊNCIA (aba Mensal do Lucro): cada comissão cai no mês em que vence, não no mês da OS.
//   - pendentes : registros pending com vigência efetiva COALESCE(due_date, reference_date) dentro do período
//                 (OS não cancelada/orçamento/excluída; mesmas OS válidas da Visão Geral).
//   - a lançar  : direito ainda não lançado das OS cuja vigência ESTIMADA cai no período. Vigência estimada = regra da
//                 organização aplicada ao dia de competência da OS (conclusão nas finalizadas; entrada nas em andamento,
//                 como aproximação, pois a conclusão ainda não existe).
// A regra é uma translação monotônica do evento, então a janela de OS é exata (sem filtro por OS depois).
// ---------------------------------------------------------------------------------------------------------------

const VALID_ORDER_STATUSES = ['completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part']

/** Janela de dias do EVENTO (competência da OS) cuja vigência cai em [fromKey, toKey]. */
export function commissionEventWindowForDueRange(rule: CommissionDueRule, fromKey: string, toKey: string): { from: string, to: string } {
  if (rule.mode === 'days_after') {
    const shift = (key: string) => {
      const [y, m, d] = key.split('-').map(Number)
      return new Date(Date.UTC(y!, m! - 1, d! - rule.days)).toISOString().slice(0, 10)
    }
    return { from: shift(fromKey), to: shift(toKey) }
  }
  // next_month_day: a vigência está sempre no mês seguinte ao evento. Vale para períodos de um mês fechado.
  const [fy, fm] = fromKey.split('-').map(Number)
  const [ty, tm] = toKey.split('-').map(Number)
  const first = new Date(Date.UTC(fy!, fm! - 2, 1))
  const last = new Date(Date.UTC(ty!, tm! - 1, 0))
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) }
}

export interface DueCommissionsForecast {
  pending: number
  pendingCount: number
  unlaunched: number
  unlaunchedOrders: number
}

export async function computeCommissionsForecastByDue(
  supabase: SupabaseClient,
  organizationId: string,
  fromKey: string,
  toKey: string,
  rule: CommissionDueRule
): Promise<DueCommissionsForecast> {
  // 1) Pendentes com vigência no período.
  type DueRec = { id: string, amount: unknown, status: string | null, service_order_id: string | null, due_date: string | null, reference_date: string | null }
  const recs: DueRec[] = []
  // Duas consultas simples: vigência gravada no período; sem vigência gravada, reference_date no período.
  for (const col of ['due_date', 'reference_date'] as const) {
    for (let offset = 0; ; offset += 1000) {
      let q = supabase
        .from('employee_financial_records')
        .select('id, amount, status, service_order_id, due_date, reference_date')
        .eq('organization_id', organizationId)
        .eq('record_type', 'commission')
        .is('deleted_at', null)
        .gte(col, fromKey)
        .lte(col, toKey)
      if (col === 'reference_date') q = q.is('due_date', null)
      const { data, error } = await q.order('id', { ascending: true }).range(offset, offset + 999)
      if (error) throw new Error(error.message)
      recs.push(...((data ?? []) as DueRec[]))
      if ((data ?? []).length < 1000) break
    }
  }
  const dueOf = (r: { due_date: string | null, reference_date: string | null }) => String(r.due_date || r.reference_date || '').slice(0, 10)
  const candidates = recs.filter((r) => {
    const st = String(r.status ?? '').trim().toLowerCase()
    if (st === 'paid' || st === 'cancelled' || !r.service_order_id) return false
    const due = dueOf(r)
    return due >= fromKey && due <= toKey
  })
  let pending = 0
  let pendingCount = 0
  if (candidates.length > 0) {
    const ids = [...new Set(candidates.map(r => String(r.service_order_id)))]
    const valid = new Set<string>()
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { data, error } = await supabase
        .from('service_orders')
        .select('id, status')
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .in('id', ids.slice(i, i + ID_CHUNK))
      if (error) throw new Error(error.message)
      for (const o of (data ?? []) as { id: string, status: string | null }[]) {
        if (VALID_ORDER_STATUSES.includes(String(o.status))) valid.add(String(o.id))
      }
    }
    for (const r of candidates) {
      if (!valid.has(String(r.service_order_id))) continue
      pending += toNumber(r.amount, 0)
      pendingCount += 1
    }
  }

  // 2) A lançar das OS cuja vigência estimada cai no período.
  const win = commissionEventWindowForDueRange(rule, fromKey, toKey)
  const base = await loadCommissionBase(supabase, organizationId, win.from, win.to)
  const [orders, employees] = await Promise.all([
    fetchCommissionOrdersByIds(supabase, organizationId, base.orderIds),
    fetchAllOrganizationRows<{ id: string }>(supabase, { table: 'employees', organizationId, columns: 'id', nullColumns: ['deleted_at'] })
  ])
  const u = await computeUnlaunchedCommissions(supabase, organizationId, {
    orders,
    launched: base.launched,
    orderStates: base.orderStates,
    activeEmployeeIds: new Set(employees.map(e => String(e.id)))
  })
  return { pending: roundMoney(pending), pendingCount, unlaunched: u.unlaunched, unlaunchedOrders: u.unlaunchedOrders }
}

// ---------------------------------------------------------------------------------------------------------------
// Previsto de comissões da aba Mensal do Lucro, por TIPO de OS (competência da OS, não vigência):
//   - OS concluídas no período (conclusão): pendentes (já lançadas) + a lançar (direito ainda não lançado).
//   - OS em andamento com entrada no período: pendentes + a lançar (estimativa).
// ---------------------------------------------------------------------------------------------------------------

const IN_PROGRESS_STATUSES = ['open', 'in_progress', 'waiting_for_part']

export interface ForecastCommissionsByKind {
  completed: { pending: number, unlaunched: number }
  inProgress: { pending: number, unlaunched: number }
}

export async function computeCommissionsForecastByOrderKind(
  supabase: SupabaseClient,
  organizationId: string,
  fromKey: string,
  toKey: string
): Promise<ForecastCommissionsByKind> {
  const employees = await fetchAllOrganizationRows<{ id: string }>(supabase, { table: 'employees', organizationId, columns: 'id', nullColumns: ['deleted_at'] })
  const activeEmployeeIds = new Set(employees.map(e => String(e.id)))
  const one = async (statuses: string[]) => {
    const base = await loadCommissionBase(supabase, organizationId, fromKey, toKey, statuses)
    const orders = await fetchCommissionOrdersByIds(supabase, organizationId, base.orderIds)
    const u = await computeUnlaunchedCommissions(supabase, organizationId, { orders, launched: base.launched, orderStates: base.orderStates, activeEmployeeIds })
    return { pending: base.pending, unlaunched: roundMoney(u.unlaunched) }
  }
  const [completed, inProgress] = await Promise.all([one(FINISHED_STATUSES), one(IN_PROGRESS_STATUSES)])
  return { completed, inProgress }
}
