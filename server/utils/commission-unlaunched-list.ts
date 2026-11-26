// Visão 2 do relatório de Comissões ("Por conclusão da OS"): linhas OS x funcionário com direito, lançado e restante.
// Mesmo motor e mesma base da Visão Geral (computeUnlaunchedRows/foldUnlaunchedRows), então os totais fecham com ela.
// Só OS concluídas/faturadas/entregues. Sem cache entre requisições; todas as consultas filtram organization_id.
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  computeUnlaunchedRows,
  fetchCommissionOrdersByIds,
  foldUnlaunchedRows,
  loadCommissionBase,
  type UnlaunchedRow
} from './report-overview-commissions'
import { fetchAllOrganizationRows } from './supabase-pagination'
import { matchesPaymentMethodFilter, roundMoney } from './report-helpers'
import type { EmployeeNameRecord } from '../types/reports'

export const COMPLETION_ORDER_STATUSES = ['completed', 'invoiced', 'delivered'] as const
/** [D9] Teto de linhas da resposta (DEFAULT do plano: 1000, com truncated=true). O summary é sempre do conjunto completo. */
export const COMPLETION_ROWS_LIMIT = 1000
export const COMPLETION_SORT_FIELDS = ['order', 'employee', 'remaining', 'entitled', 'completion'] as const
export type CompletionSortBy = typeof COMPLETION_SORT_FIELDS[number]
export type CompletionLaunchState = 'launched' | 'unlaunched' | 'all'
export type CompletionRowState = 'launched' | 'partial' | 'unlaunched'

export interface CompletionFilters {
  employeeIds: string[]
  /** Subconjunto de COMPLETION_ORDER_STATUSES; vazio = os três. */
  orderStatuses: string[]
  paymentStatusFilters: string[]
  paymentMethods: string[]
  launchState: CompletionLaunchState
  /** Já em minúsculas. */
  searchTerm: string
}

export interface CompletionItem {
  orderId: string
  orderNumber: string | null
  orderStatus: string
  orderPaymentStatus: string | null
  paymentMethod: string | null
  completionDate: string | null
  employeeId: string
  employeeName: string
  entitled: number
  launched: number
  remaining: number
  releasableNow: number
  releaseMode: 'full' | 'proportional' | null
  state: CompletionRowState
  /** true = funcionário com lançamento mas sem direito calculado ("sem direito calculado" na tela). */
  noEntitlement: boolean
}

/**
 * Conferência "estimado x lançado": o estimado é o direito calculado pelo motor (itens da OS + regras vigentes)
 * e o lançado vem dos registros de comissão (pago + pendente, sem cancelados). Identidade:
 * difference = launched - entitled = overLaunched + noEntitlement - underLaunched.
 */
export interface CommissionEstimate {
  /** Soma do direito calculado (OS x funcionário). */
  entitled: number
  /** Soma do lançado nas mesmas linhas. */
  launched: number
  /** launched - entitled (positivo = lançado acima do estimado). */
  difference: number
  /** Estimado ainda não lançado: total, parte liberável agora (deveria estar lançada) e parte aguardando recebimento (normal). */
  underLaunched: { total: number, releasableNow: number, awaitingReceipt: number, rows: number }
  /** Lançado acima do estimado em linhas com direito calculado. */
  overLaunched: { total: number, rows: number }
  /** Lançado em linhas sem direito calculado (regra removida, funcionário inativo...). */
  noEntitlement: { total: number, rows: number }
}

export interface CompletionSummary {
  orders: number
  ordersLaunched: number
  ordersUnlaunched: number
  launchedTotal: number
  /** Do lançado nas OS do período: já pago e ainda pendente de pagamento (paid + pending = launchedTotal). */
  launchedPaid: number
  launchedPending: number
  unlaunched: { total: number, orders: number, releasableNow: number, awaitingReceipt: number }
  estimate: CommissionEstimate
}

/** Mantém só status de OS permitidos nesta visão; valores fora do conjunto são descartados. Vazio = todos. */
export function normalizeCompletionOrderStatuses(values: string[]): string[] {
  const allowed = new Set<string>(COMPLETION_ORDER_STATUSES)
  const picked = [...new Set(values.flatMap(v => String(v).split(',')).map(v => v.trim()).filter(v => allowed.has(v)))]
  return picked
}

export function normalizeCompletionSortBy(value: unknown): CompletionSortBy {
  return (COMPLETION_SORT_FIELDS as readonly string[]).includes(String(value)) ? String(value) as CompletionSortBy : 'completion'
}

export function normalizeLaunchState(value: unknown): CompletionLaunchState {
  return value === 'launched' || value === 'unlaunched' ? value : 'all'
}

// [D6] "Valor estimado" = restante total (max(0, direito - lançado)). Troca fácil: alterar só esta função
// (p.ex. para row.releasable se o usuário preferir "só o liberável agora"). Liberável/aguardando seguem como detalhe.
export function estimatedValueOf(row: Pick<UnlaunchedRow, 'remaining' | 'releasable'>): number {
  return row.remaining
}

function rowState(row: UnlaunchedRow): CompletionRowState {
  if (row.launched <= 0) return 'unlaunched'
  return roundMoney(row.remaining) > 0 ? 'partial' : 'launched'
}

function completionDateOf(row: UnlaunchedRow): string | null {
  const raw = row.order.completion_date || row.order.entry_date
  return raw ? String(raw).slice(0, 10) : null
}

/** Situação de pagamento da OS como a página de Ordens de Serviço mostra: pending, partial ou paid (nulo/legado = pending). */
export function orderPaymentStatus(value: unknown): 'paid' | 'partial' | 'pending' | 'cancelled' {
  const s = String(value ?? '').trim().toLowerCase()
  return s === 'paid' || s === 'partial' || s === 'cancelled' ? s : 'pending'
}

/**
 * Filtros em memória, depois do cálculo. launchState: 'launched' = com algo lançado (lançada ou parcial);
 * 'unlaunched' = com restante a lançar (parcial ou não lançada). Parcial entra nos dois (decisão pendente de confirmação).
 */
export function filterCompletionRows(rows: UnlaunchedRow[], filters: CompletionFilters, nameOf: (id: string) => string): UnlaunchedRow[] {
  const employees = filters.employeeIds.length > 0 ? new Set(filters.employeeIds) : null
  const statuses = filters.orderStatuses.length > 0 ? new Set(filters.orderStatuses) : null
  return rows.filter((row) => {
    if (employees && !employees.has(row.employeeId)) return false
    if (statuses && !statuses.has(String(row.order.status))) return false
    if (filters.paymentStatusFilters.length > 0 && !filters.paymentStatusFilters.includes(orderPaymentStatus(row.order.payment_status))) return false
    if (!matchesPaymentMethodFilter(filters.paymentMethods, row.order.payment_method)) return false
    if (filters.launchState === 'launched' && row.launched <= 0) return false
    if (filters.launchState === 'unlaunched' && roundMoney(row.remaining) <= 0) return false
    if (filters.searchTerm) {
      const hay = `${row.order.number ?? ''} ${nameOf(row.employeeId)}`.toLowerCase()
      if (!hay.includes(filters.searchTerm)) return false
    }
    return true
  })
}

/** Estimado (motor) x lançado, por OS x funcionário, sobre as linhas dadas. */
export function summarizeCommissionEstimate(rows: UnlaunchedRow[]): CommissionEstimate {
  let entitled = 0
  let launched = 0
  const under = { total: 0, releasableNow: 0, rows: 0 }
  const over = { total: 0, rows: 0 }
  const none = { total: 0, rows: 0 }
  for (const r of rows) {
    entitled += r.entitled
    launched += r.launched
    if (!r.hasEntitlement) {
      if (r.launched > 0) {
        none.total += r.launched
        none.rows += 1
      }
      continue
    }
    const gap = roundMoney(r.entitled - r.launched)
    if (gap > 0) {
      under.total += gap
      under.releasableNow += Math.min(gap, r.releasable)
      under.rows += 1
    } else if (gap < 0) {
      over.total += -gap
      over.rows += 1
    }
  }
  const underTotal = roundMoney(under.total)
  const releasableNow = roundMoney(under.releasableNow)
  return {
    entitled: roundMoney(entitled),
    launched: roundMoney(launched),
    difference: roundMoney(launched - entitled),
    underLaunched: { total: underTotal, releasableNow, awaitingReceipt: roundMoney(underTotal - releasableNow), rows: under.rows },
    overLaunched: { total: roundMoney(over.total), rows: over.rows },
    noEntitlement: { total: roundMoney(none.total), rows: none.rows }
  }
}

/** Totais sobre as linhas dadas (conjunto completo filtrado, nunca o truncado). */
export function summarizeCompletionRows(rows: UnlaunchedRow[]): CompletionSummary {
  const fold = foldUnlaunchedRows(rows)
  const orderIds = new Set(rows.map(r => r.orderId))
  let launchedTotal = 0
  let launchedPending = 0
  let ordersLaunched = 0
  for (const r of rows) {
    launchedTotal += r.launched
    launchedPending += r.launchedPending
    if (r.launched > 0) ordersLaunched += 1
  }
  return {
    orders: orderIds.size,
    ordersLaunched,
    ordersUnlaunched: fold.completed.orders,
    launchedTotal: roundMoney(launchedTotal),
    launchedPaid: roundMoney(launchedTotal - launchedPending),
    launchedPending: roundMoney(launchedPending),
    unlaunched: {
      total: fold.completed.total,
      orders: fold.completed.orders,
      releasableNow: fold.completed.releasableNow,
      awaitingReceipt: fold.completed.awaitingReceipt
    },
    estimate: summarizeCommissionEstimate(rows)
  }
}

export function toCompletionItem(row: UnlaunchedRow, nameOf: (id: string) => string): CompletionItem {
  return {
    orderId: row.orderId,
    orderNumber: row.order.number ?? null,
    orderStatus: String(row.order.status),
    orderPaymentStatus: row.order.payment_status ?? null,
    paymentMethod: row.order.payment_method ?? null,
    completionDate: completionDateOf(row),
    employeeId: row.employeeId,
    employeeName: nameOf(row.employeeId),
    entitled: roundMoney(row.entitled),
    launched: roundMoney(row.launched),
    remaining: roundMoney(estimatedValueOf(row)),
    releasableNow: roundMoney(row.releasable),
    releaseMode: row.releaseMode,
    state: rowState(row),
    noEntitlement: !row.hasEntitlement
  }
}

export function sortCompletionItems(items: CompletionItem[], sortBy: CompletionSortBy, sortOrder: 'asc' | 'desc'): CompletionItem[] {
  const f = sortOrder === 'asc' ? 1 : -1
  const cmpStr = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' })
  const primary = (a: CompletionItem, b: CompletionItem): number => {
    switch (sortBy) {
      case 'order': return cmpStr(a.orderNumber ?? '', b.orderNumber ?? '')
      case 'employee': return cmpStr(a.employeeName, b.employeeName)
      case 'remaining': return a.remaining - b.remaining
      case 'entitled': return a.entitled - b.entitled
      default: return (a.completionDate ?? '').localeCompare(b.completionDate ?? '')
    }
  }
  // Desempate estável e independente do sentido (ordem, funcionário).
  return [...items].sort((a, b) => f * primary(a, b) || a.orderId.localeCompare(b.orderId) || a.employeeId.localeCompare(b.employeeId))
}

export interface CompletionReport {
  summary: CompletionSummary
  items: CompletionItem[]
  truncated: boolean
  employees: { value: string, label: string }[]
}

/**
 * Constrói a Visão 2. Custo O(OS do período): 1 RPC (base) + ceil(N/50) consultas de OS + regras por mês de entrada.
 * [D8] OS concluída sem responsável com direito não gera linha (comportamento do motor); só aparece se houver lançamento.
 */
export async function buildCommissionCompletionReport(
  supabase: SupabaseClient,
  organizationId: string,
  params: { fromKey: string, toKey: string, filters: CompletionFilters, sortBy: CompletionSortBy, sortOrder: 'asc' | 'desc', limit?: number }
): Promise<CompletionReport> {
  const { fromKey, toKey, filters, sortBy, sortOrder } = params
  const limit = params.limit ?? COMPLETION_ROWS_LIMIT
  // Sempre restringe aos status concluídos na base (vazio na RPC = todos os calculáveis, o que não serve aqui).
  const statuses = filters.orderStatuses.length > 0 ? filters.orderStatuses : [...COMPLETION_ORDER_STATUSES]
  const base = await loadCommissionBase(supabase, organizationId, fromKey, toKey, statuses)
  const [orders, employees] = await Promise.all([
    fetchCommissionOrdersByIds(supabase, organizationId, base.orderIds),
    fetchAllOrganizationRows<EmployeeNameRecord>(supabase, {
      table: 'employees',
      organizationId,
      nullColumns: ['deleted_at']
    })
  ])
  const names = new Map(employees.map(e => [String(e.id), e.name || 'Sem nome']))
  const nameOf = (id: string) => names.get(id) ?? 'Funcionário removido'

  const allRows = await computeUnlaunchedRows(supabase, organizationId, {
    orders,
    launched: base.launched,
    launchedPending: base.launchedPending,
    orderStates: base.orderStates,
    activeEmployeeIds: new Set(employees.map(e => String(e.id)))
  })
  const rows = filterCompletionRows(allRows, filters, nameOf)
  const sorted = sortCompletionItems(rows.map(r => toCompletionItem(r, nameOf)), sortBy, sortOrder)
  return {
    summary: summarizeCompletionRows(rows),
    items: sorted.slice(0, limit),
    truncated: sorted.length > limit,
    employees: employees.map(e => ({ value: String(e.id), label: e.name || 'Unknown' }))
  }
}
