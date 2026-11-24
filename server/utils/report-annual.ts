// Relatório "Acompanhamento anual" (docs/product/annual-report-spec.md): cálculo puro, sem acesso a banco.
// Entrada: linhas mensais da RPC report_annual_monthly (migration 128) + agregados do ano de report_overview (117).
// Não cria regra financeira nova: é o espelho mês a mês da Visão Geral (mesmos critérios, paridade exata).
import { createError } from 'h3'
import { roundMoney, toNumber } from './report-helpers'

export const ANNUAL_MIN_YEAR = 2000
export const ANNUAL_MAX_YEAR = 2100
/** Meta de margem inicial (D-10). Não é persistida: a UI edita só na sessão. */
export const DEFAULT_TARGET_MARGIN = 35
export const EXCLUDED_GROUPS_NOTE = 'Excluídas do resultado: peças/materiais, dívidas, investimentos e retirada do sócio.'

export type AnnualMonthStatus = 'realized' | 'partial' | 'future'

/** Linha crua mensal devolvida pela RPC report_annual_monthly (chave 'YYYY-MM-01'). */
export interface AnnualRpcMonth {
  revenue?: unknown
  items_cost?: unknown
  commissions_paid?: unknown
  paid_expenses_in_result?: unknown
  order_count?: unknown
  orders_without_completion_date?: unknown
}

export interface AnnualMonth {
  month: number
  status: AnnualMonthStatus
  /** Mês futuro: todos os valores são null (a UI mostra "—", nunca R$ 0,00). */
  orderCount: number | null
  revenue: number | null
  itemsCost: number | null
  commissions: number | null
  /** Despesas pagas em Resultado, exceto comissões. */
  paidExpenses: number | null
  /** Venda − Custo OS − Comissões. */
  subtotal: number | null
  /** Subtotal − Despesas pagas (= netProfit da Visão Geral). */
  netProfit: number | null
  /** Custo OS + Comissões + Despesas pagas (= totalCosts da Visão Geral). */
  totalCosts: number | null
  /** Líquido ÷ Venda × 100; null se venda 0 (ou mês futuro). */
  profitMargin: number | null
  ordersWithoutCompletionDate: number | null
  /** Acumulado de janeiro até o mês (razão das somas). null em mês futuro. */
  accumulated: { revenue: number, netProfit: number, profitMargin: number | null } | null
}

export interface AnnualTotals {
  orderCount: number
  revenue: number
  itemsCost: number
  commissions: number
  paidExpenses: number
  subtotal: number
  netProfit: number
  totalCosts: number
  /** Σ Líquido ÷ Σ Venda × 100 (nunca média das margens). null se Σ Venda = 0. */
  profitMargin: number | null
  ordersWithoutCompletionDate: number
}

export interface AnnualProjection {
  projectedRevenue: number
  projectedProfit: number
  projectedProfitMargin: number
  pendingExpenses: number
  /** Receita das OS em andamento (projectedRevenue = realizado + estimatedRevenue). */
  estimatedRevenue: number
  /** false quando as comissões pendentes/a lançar não puderam ser calculadas (projeção sem elas). */
  commissionsIncluded: boolean
}

/** Agregados do ano devolvidos por report_overview (subconjunto usado aqui). */
export interface OverviewYearAggregates {
  grossRevenue?: unknown
  estimatedRevenue?: unknown
  itemsCost?: unknown
  estimatedItemsCost?: unknown
  paidExpenses?: unknown
  pendingExpenses?: unknown
}

export interface AnnualReport {
  year: number
  asOf: string
  currentMonth: number | null
  target: number
  hasData: boolean
  months: AnnualMonth[]
  totals: AnnualTotals
  projection: AnnualProjection | null
  excludedGroupsNote: string
}

/** Valida o parâmetro `year` (inteiro 2000-2100). Ausente = ano corrente (D-11). Inválido = 400. */
export function parseAnnualYear(raw: unknown, currentYear: number): number {
  if (raw === undefined || raw === null || raw === '') return currentYear
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : ''
  if (!/^\d{4}$/.test(text)) {
    throw createError({ statusCode: 400, statusMessage: `Ano inválido. Informe um número inteiro entre ${ANNUAL_MIN_YEAR} e ${ANNUAL_MAX_YEAR}.` })
  }
  const year = Number(text)
  if (year < ANNUAL_MIN_YEAR || year > ANNUAL_MAX_YEAR) {
    throw createError({ statusCode: 400, statusMessage: `Ano inválido. Informe um número inteiro entre ${ANNUAL_MIN_YEAR} e ${ANNUAL_MAX_YEAR}.` })
  }
  return year
}

/** Margem em %: Líquido ÷ Venda × 100; null se venda não positiva (sem NaN, sem "0%" enganoso). */
export function marginPct(netProfit: number, revenue: number): number | null {
  return revenue > 0 ? (netProfit / revenue) * 100 : null
}

/** Δ meta em pontos percentuais (margem − meta); null se a margem for null. */
export function deltaVsTarget(margin: number | null, target: number): number | null {
  return margin === null ? null : margin - target
}

/** Situação do mês m (1-12) do ano em relação a hoje (dia civil BRT 'YYYY-MM-DD'). */
export function monthStatus(year: number, month: number, todayKey: string): AnnualMonthStatus {
  const curYear = Number(todayKey.slice(0, 4))
  const curMonth = Number(todayKey.slice(5, 7))
  if (year < curYear) return 'realized'
  if (year > curYear) return 'future'
  if (month < curMonth) return 'realized'
  return month === curMonth ? 'partial' : 'future'
}

const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}-01`

/** Constrói os 12 meses com as fórmulas da seção 4 da spec. */
export function buildAnnualMonths(year: number, monthly: Record<string, AnnualRpcMonth> | null | undefined, todayKey: string): AnnualMonth[] {
  const months: AnnualMonth[] = []
  let accRevenue = 0
  let accProfit = 0
  for (let m = 1; m <= 12; m++) {
    const status = monthStatus(year, m, todayKey)
    if (status === 'future') {
      months.push({
        month: m, status, orderCount: null, revenue: null, itemsCost: null, commissions: null, paidExpenses: null,
        subtotal: null, netProfit: null, totalCosts: null, profitMargin: null, ordersWithoutCompletionDate: null, accumulated: null
      })
      continue
    }
    const raw = monthly?.[monthKey(year, m)] ?? {}
    const revenue = roundMoney(toNumber(raw.revenue, 0))
    const itemsCost = roundMoney(toNumber(raw.items_cost, 0))
    const commissions = roundMoney(toNumber(raw.commissions_paid, 0))
    // A RPC devolve as despesas pagas em Resultado INCLUINDO comissões; aqui separamos (sem dupla contagem).
    const paidExpenses = roundMoney(toNumber(raw.paid_expenses_in_result, 0) - toNumber(raw.commissions_paid, 0))
    const subtotal = roundMoney(revenue - itemsCost - commissions)
    const netProfit = roundMoney(subtotal - paidExpenses)
    accRevenue = roundMoney(accRevenue + revenue)
    accProfit = roundMoney(accProfit + netProfit)
    months.push({
      month: m,
      status,
      orderCount: toNumber(raw.order_count, 0),
      revenue,
      itemsCost,
      commissions,
      paidExpenses,
      subtotal,
      netProfit,
      totalCosts: roundMoney(itemsCost + commissions + paidExpenses),
      profitMargin: marginPct(netProfit, revenue),
      ordersWithoutCompletionDate: toNumber(raw.orders_without_completion_date, 0),
      accumulated: { revenue: accRevenue, netProfit: accProfit, profitMargin: marginPct(accProfit, accRevenue) }
    })
  }
  return months
}

/** Totais do ano: soma dos meses realizados + parcial (futuros não somam). Margem por razão das somas. */
export function buildAnnualTotals(months: AnnualMonth[]): AnnualTotals {
  const sum = (pick: (m: AnnualMonth) => number | null) =>
    roundMoney(months.reduce((acc, m) => acc + (m.status === 'future' ? 0 : (pick(m) ?? 0)), 0))
  const revenue = sum(m => m.revenue)
  const netProfit = sum(m => m.netProfit)
  return {
    orderCount: sum(m => m.orderCount),
    revenue,
    itemsCost: sum(m => m.itemsCost),
    commissions: sum(m => m.commissions),
    paidExpenses: sum(m => m.paidExpenses),
    subtotal: sum(m => m.subtotal),
    netProfit,
    totalCosts: sum(m => m.totalCosts),
    profitMargin: marginPct(netProfit, revenue),
    ordersWithoutCompletionDate: sum(m => m.ordersWithoutCompletionDate)
  }
}

/**
 * Projeção do ano = mesmas contas da Visão Geral para 01/01-31/12 (overview.get.ts):
 *   estimatedCosts = pendingExpenses + estimatedItemsCost + (comissões pendentes + a lançar)
 *   projectedRevenue = grossRevenue + estimatedRevenue; projectedProfit = netProfit + (estimatedRevenue − estimatedCosts)
 */
export function buildAnnualProjection(agg: OverviewYearAggregates, estimatedCommissions: number | null): AnnualProjection {
  const grossRevenue = toNumber(agg.grossRevenue, 0)
  const estimatedRevenue = toNumber(agg.estimatedRevenue, 0)
  const itemsCost = toNumber(agg.itemsCost, 0)
  const estimatedItemsCost = toNumber(agg.estimatedItemsCost, 0)
  const paidExpenses = toNumber(agg.paidExpenses, 0)
  const pendingExpenses = toNumber(agg.pendingExpenses, 0)
  const totalCosts = paidExpenses + itemsCost
  const estimatedCosts = pendingExpenses + estimatedItemsCost + (estimatedCommissions ?? 0)
  const netProfit = grossRevenue - totalCosts
  const projectedRevenue = grossRevenue + estimatedRevenue
  const projectedProfit = netProfit + (estimatedRevenue - estimatedCosts)
  return {
    projectedRevenue,
    projectedProfit,
    projectedProfitMargin: projectedRevenue > 0 ? (projectedProfit / projectedRevenue) * 100 : 0,
    pendingExpenses,
    estimatedRevenue,
    commissionsIncluded: estimatedCommissions !== null
  }
}

export function buildAnnualReport(input: {
  year: number
  todayKey: string
  monthly: Record<string, AnnualRpcMonth> | null | undefined
  projection: AnnualProjection | null
}): AnnualReport {
  const { year, todayKey, monthly, projection } = input
  const months = buildAnnualMonths(year, monthly, todayKey)
  const totals = buildAnnualTotals(months)
  const curYear = Number(todayKey.slice(0, 4))
  const hasData = months.some(m => m.status !== 'future' && ((m.orderCount ?? 0) > 0 || (m.commissions ?? 0) !== 0 || (m.paidExpenses ?? 0) !== 0))
  return {
    year,
    asOf: todayKey,
    currentMonth: year === curYear ? Number(todayKey.slice(5, 7)) : null,
    target: DEFAULT_TARGET_MARGIN,
    hasData,
    months,
    totals,
    projection,
    excludedGroupsNote: EXCLUDED_GROUPS_NOTE
  }
}
