import { createError } from 'h3'
import type { getSupabaseAdminClient } from './supabase'
import { toNumber, roundMoney, sortFactor, todayKeyBRT, diffDayKeys } from './report-helpers'

// Lógica compartilhada do relatório de Clientes (tela e exportação).
// Receita total = OS concluídas; receita estimada = OS em aberto/andamento; orçamento e canceladas ficam
// fora (regra no SQL da RPC report_customers, migrations 118/119, mesma semântica da visão geral).
// A RPC devolve uma linha por cliente; busca, ordenação, filtros de lista e resumo ficam aqui.

/** Cliente sem OS concluída há este número de dias (ou mais) é "em risco". Regra adotada, a confirmar com o PO (D7). */
export const INACTIVE_DAYS = 90
export const CUSTOMER_SORT_KEYS = ['name', 'totalSpent', 'estimatedRevenue', 'totalPaid', 'totalPending', 'totalOrders', 'lastVisit', 'averageTicket']

type SupabaseAdmin = ReturnType<typeof getSupabaseAdminClient>

interface CustomerAggregateRow {
  id: string
  name?: string | null
  totalSpent?: unknown
  estimatedRevenue?: unknown
  totalPaid?: unknown
  totalOrders?: unknown
  estimatedOrders?: unknown
  lastVisit?: string | null
  lastVisitAll?: string | null
  firstOrderDate?: string | null
}
export interface CustomerOrderDetailRow { status?: string | null, total_amount?: unknown, amount_paid?: unknown }
interface CustomersRpcResult { clients?: CustomerAggregateRow[] | null, orders?: CustomerOrderDetailRow[] | null }

export interface CustomerReportItem {
  id: string
  name: string
  totalSpent: number
  estimatedRevenue: number
  totalPaid: number
  totalPending: number
  totalOrders: number
  estimatedOrders: number
  lastVisit: string | null
  daysSinceLastVisit: number | null
  isInactive: boolean
  /** 'new' = primeira OS dentro do período; 'recurring' = já tinha OS antes; null = sem período inicial para comparar. */
  segment: 'new' | 'recurring' | null
  averageTicket: number
}

export interface CustomersFiltersInput {
  organizationId: string
  dateFrom: string | null
  dateTo: string | null
  orderStatuses: string[]
  paymentStatuses: string[]
}

export async function callCustomersRpc(
  supabase: SupabaseAdmin,
  input: CustomersFiltersInput,
  options: { clientId?: string | null, ignorePeriod?: boolean, ignoreFilters?: boolean } = {}
): Promise<CustomersRpcResult> {
  const { data, error } = await supabase.rpc('report_customers', {
    p_organization_id: input.organizationId,
    p_from: options.ignorePeriod ? null : input.dateFrom,
    p_to: options.ignorePeriod ? null : input.dateTo,
    p_order_statuses: options.ignoreFilters ? [] : input.orderStatuses,
    p_payment_statuses: options.ignoreFilters ? [] : input.paymentStatuses,
    p_client_id: options.clientId ?? null
  })
  if (error) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o relatório de clientes' })
  return (data ?? {}) as CustomersRpcResult
}

function toItems(rows: CustomerAggregateRow[], period: { from: string | null, to: string | null }, today: string): CustomerReportItem[] {
  return rows.map((c) => {
    const totalSpent = toNumber(c.totalSpent, 0)
    const totalPaid = toNumber(c.totalPaid, 0)
    const totalOrders = toNumber(c.totalOrders, 0)
    const lastVisitAll = c.lastVisitAll ?? null
    const daysSinceLastVisit = lastVisitAll ? Math.max(0, diffDayKeys(lastVisitAll, today)) : null
    const first = c.firstOrderDate ?? null
    const segment = period.from && first
      ? (first >= period.from && (!period.to || first <= period.to) ? 'new' : 'recurring')
      : null
    return {
      id: String(c.id),
      name: c.name || 'Cliente removido',
      totalSpent,
      estimatedRevenue: toNumber(c.estimatedRevenue, 0),
      totalPaid,
      totalPending: roundMoney(totalSpent - totalPaid),
      totalOrders,
      estimatedOrders: toNumber(c.estimatedOrders, 0),
      lastVisit: c.lastVisit ?? null,
      daysSinceLastVisit,
      isInactive: daysSinceLastVisit !== null && daysSinceLastVisit >= INACTIVE_DAYS,
      segment,
      averageTicket: totalOrders > 0 ? totalSpent / totalOrders : 0
    }
  })
}

const sumBy = (rows: CustomerReportItem[], pick: (i: CustomerReportItem) => number) => rows.reduce((s, i) => s + pick(i), 0)

function topTenOf(items: CustomerReportItem[]) {
  return [...items].sort((a, b) => b.totalSpent - a.totalSpent).slice(0, 10)
}

function summarize(items: CustomerReportItem[]) {
  const totalRevenue = items.reduce((s, i) => s + i.totalSpent, 0)
  const topTen = topTenOf(items).reduce((s, i) => s + i.totalSpent, 0)
  const withPending = items.filter(i => i.totalPending > 0)
  const news = items.filter(i => i.segment === 'new')
  const recurring = items.filter(i => i.segment === 'recurring')
  return {
    totalRevenue,
    estimatedRevenue: items.reduce((s, i) => s + i.estimatedRevenue, 0),
    totalPaid: roundMoney(items.reduce((s, i) => s + i.totalPaid, 0)),
    totalPending: roundMoney(items.reduce((s, i) => s + i.totalPending, 0)),
    totalActiveClients: items.length,
    totalOrders: items.reduce((s, i) => s + i.totalOrders, 0),
    estimatedOrders: items.reduce((s, i) => s + i.estimatedOrders, 0),
    newClients: items.filter(i => i.segment === 'new').length,
    recurringClients: recurring.length,
    newClientsRevenue: roundMoney(sumBy(news, i => i.totalSpent)),
    recurringClientsRevenue: roundMoney(sumBy(recurring, i => i.totalSpent)),
    /** Detalhe do card "Em aberto": quantos clientes devem e os 5 maiores saldos. */
    pendingClients: withPending.length,
    topPending: [...withPending].sort((a, b) => b.totalPending - a.totalPending).slice(0, 5).map(i => ({ name: i.name, value: i.totalPending })),
    topTenRevenue: roundMoney(topTen),
    /** Participação (%) dos 10 maiores clientes na receita total; null sem receita. */
    topTenShare: totalRevenue > 0 ? Math.round((topTen / totalRevenue) * 1000) / 10 : null
  }
}

export type CustomersSummary = ReturnType<typeof summarize> & {
  inactiveClients: number
  /** Detalhe do card de inativos: os 5 há mais tempo sem visita. */
  longestInactive: Array<{ name: string, days: number }>
}

function shiftDayKey(key: string, days: number): string {
  const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10))))
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Período anterior equivalente: mesmo número de dias, imediatamente antes (regra adotada, a confirmar com o PO: D9). */
export function previousPeriod(from: string | null, to: string | null): { from: string, to: string } | null {
  if (!from || !to) return null
  const days = diffDayKeys(from, to) + 1
  if (days < 1) return null
  const prevTo = shiftDayKey(from, -1)
  return { from: shiftDayKey(prevTo, -(days - 1)), to: prevTo }
}

/** Cada card selecionável da tela vira um destes recortes da lista (um por vez; não altera o resumo). */
export type CustomersFocus = 'pending' | 'inactive' | 'new' | 'top10' | ''
export const CUSTOMER_FOCUS_VALUES = ['pending', 'inactive', 'new', 'top10']

export function parseCustomersFocus(value: unknown): CustomersFocus {
  return CUSTOMER_FOCUS_VALUES.includes(String(value)) ? String(value) as CustomersFocus : ''
}

export interface CustomersReportQuery extends CustomersFiltersInput {
  searchTerm: string
  focus: CustomersFocus
  sortBy: string
  sortOrder: 'asc' | 'desc'
}

export async function loadCustomersReport(supabase: SupabaseAdmin, q: CustomersReportQuery) {
  const today = todayKeyBRT()
  const prev = previousPeriod(q.dateFrom, q.dateTo)
  const [current, previous, allTime] = await Promise.all([
    callCustomersRpc(supabase, q),
    prev ? callCustomersRpc(supabase, { ...q, dateFrom: prev.from, dateTo: prev.to }) : Promise.resolve(null),
    // Histórico completo (sem período/filtros): base de "clientes em risco", que por definição não têm OS recente.
    callCustomersRpc(supabase, q, { ignorePeriod: true, ignoreFilters: true })
  ])

  const period = { from: q.dateFrom, to: q.dateTo }
  const periodItems = toItems(current.clients ?? [], period, today)
  const allTimeItems = toItems(allTime.clients ?? [], { from: null, to: null }, today)
  const inactiveItems = allTimeItems.filter(i => i.isInactive)

  const summary: CustomersSummary = {
    ...summarize(periodItems),
    inactiveClients: inactiveItems.length,
    longestInactive: [...inactiveItems]
      .sort((a, b) => (b.daysSinceLastVisit ?? 0) - (a.daysSinceLastVisit ?? 0))
      .slice(0, 5)
      .map(i => ({ name: i.name, days: i.daysSinceLastVisit ?? 0 }))
  }
  const previousSummary = previous && prev
    ? { ...summarize(toItems(previous.clients ?? [], prev, today)), period: prev }
    : null

  // Recorte do card selecionado e busca por nome (não alteram o resumo).
  let items = q.focus === 'inactive' ? inactiveItems : periodItems
  if (q.focus === 'pending') items = items.filter(i => i.totalPending > 0)
  if (q.focus === 'new') items = items.filter(i => i.segment === 'new')
  if (q.focus === 'top10') items = topTenOf(periodItems)
  if (q.searchTerm) items = items.filter(i => i.name.toLowerCase().includes(q.searchTerm))

  const factor = sortFactor(q.sortOrder)
  items = [...items].sort((a, b) => {
    if (q.sortBy === 'name') return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) * factor
    if (q.sortBy === 'estimatedRevenue') return (a.estimatedRevenue - b.estimatedRevenue) * factor
    if (q.sortBy === 'totalOrders') return (a.totalOrders - b.totalOrders) * factor
    if (q.sortBy === 'totalPending') return (a.totalPending - b.totalPending) * factor
    if (q.sortBy === 'totalPaid') return (a.totalPaid - b.totalPaid) * factor
    if (q.sortBy === 'lastVisit') return String(a.lastVisit || '').localeCompare(String(b.lastVisit || '')) * factor
    if (q.sortBy === 'averageTicket') return (a.averageTicket - b.averageTicket) * factor
    return (a.totalSpent - b.totalSpent) * factor
  })

  return { items, summary, previousSummary }
}
