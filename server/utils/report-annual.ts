// Relatório "Acompanhamento anual" (docs/product/annual-report-spec.md): cálculo puro, sem acesso a banco.
// Entrada: linhas mensais da RPC report_annual_monthly (migration 128) + quebra de comissão por competência (migration 132);
// os cards do ano vêm do mesmo cálculo do Mensal (loadProfitPeriod). Não cria regra financeira nova.
import { createError } from 'h3'
import { roundMoney, toNumber } from './report-helpers'
import type { ProfitMonthly } from './report-profit-monthly'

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
  /** Despesas pagas separadas pelo comportamento da categoria. null em mês futuro ou sem a quebra (migration 134). */
  fixedExpenses: number | null
  variableExpenses: number | null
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
  /** null quando a quebra por comportamento não está disponível. */
  fixedExpenses: number | null
  variableExpenses: number | null
  subtotal: number
  netProfit: number
  totalCosts: number
  /** Σ Líquido ÷ Σ Venda × 100 (nunca média das margens). null se Σ Venda = 0. */
  profitMargin: number | null
  ordersWithoutCompletionDate: number
}

/** Comissão por competência da OS, por mês ('YYYY-MM-01'): vem de report_profit_monthly_extras (migration 132). */
export type AnnualCommissionMonthly = Record<string, { commissionsByOrder?: unknown, commissionExpenses?: unknown }>

/** Despesas pagas por mês ('YYYY-MM-01') e comportamento da categoria: vem de report_profit_monthly_extras (migration 134). */
export type AnnualBehaviorMonthly = Record<string, { fixed?: unknown, variable?: unknown, unclassified?: unknown }>

export interface AnnualReport {
  year: number
  asOf: string
  currentMonth: number | null
  target: number
  hasData: boolean
  months: AnnualMonth[]
  totals: AnnualTotals
  /** Mesmos números do Mensal para o ano inteiro (cards). null = indisponível. */
  period: ProfitMonthly | null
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
export function buildAnnualMonths(
  year: number,
  monthly: Record<string, AnnualRpcMonth> | null | undefined,
  todayKey: string,
  commissionMonthly?: AnnualCommissionMonthly | null,
  behaviorMonthly?: AnnualBehaviorMonthly | null
): AnnualMonth[] {
  const months: AnnualMonth[] = []
  let accRevenue = 0
  let accProfit = 0
  for (let m = 1; m <= 12; m++) {
    const status = monthStatus(year, m, todayKey)
    if (status === 'future') {
      months.push({
        month: m, status, orderCount: null, revenue: null, itemsCost: null, commissions: null, paidExpenses: null, fixedExpenses: null, variableExpenses: null,
        subtotal: null, netProfit: null, totalCosts: null, profitMargin: null, ordersWithoutCompletionDate: null, accumulated: null
      })
      continue
    }
    const raw = monthly?.[monthKey(year, m)] ?? {}
    const revenue = roundMoney(toNumber(raw.revenue, 0))
    const itemsCost = roundMoney(toNumber(raw.items_cost, 0))
    // Mesma regra do Mensal e da Visão Geral: comissão = paga das OS concluídas no mês (competência da OS) e as despesas pagas
    // excluem toda despesa de comissão. Sem a quebra de competência (cálculo puro), cai no critério antigo (mês do pagamento).
    const comp = commissionMonthly?.[monthKey(year, m)]
    const hasComp = commissionMonthly !== undefined && commissionMonthly !== null
    const commissions = hasComp ? roundMoney(toNumber(comp?.commissionsByOrder, 0)) : roundMoney(toNumber(raw.commissions_paid, 0))
    // A RPC devolve as despesas pagas em Resultado INCLUINDO comissões; aqui separamos (sem dupla contagem).
    const paidExpenses = roundMoney(toNumber(raw.paid_expenses_in_result, 0) - (hasComp ? toNumber(comp?.commissionExpenses, 0) : toNumber(raw.commissions_paid, 0)))
    const hasBehavior = behaviorMonthly !== undefined && behaviorMonthly !== null
    const behavior = behaviorMonthly?.[monthKey(year, m)]
    const fixedExpenses = hasBehavior ? roundMoney(toNumber(behavior?.fixed, 0)) : null
    const variableExpenses = hasBehavior ? roundMoney(toNumber(behavior?.variable, 0)) : null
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
      fixedExpenses,
      variableExpenses,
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
    fixedExpenses: months.every(m => m.status === 'future' || m.fixedExpenses !== null) ? sum(m => m.fixedExpenses) : null,
    variableExpenses: months.every(m => m.status === 'future' || m.variableExpenses !== null) ? sum(m => m.variableExpenses) : null,
    subtotal: sum(m => m.subtotal),
    netProfit,
    totalCosts: sum(m => m.totalCosts),
    profitMargin: marginPct(netProfit, revenue),
    ordersWithoutCompletionDate: sum(m => m.ordersWithoutCompletionDate)
  }
}

export function buildAnnualReport(input: {
  year: number
  todayKey: string
  monthly: Record<string, AnnualRpcMonth> | null | undefined
  commissionMonthly?: AnnualCommissionMonthly | null
  behaviorMonthly?: AnnualBehaviorMonthly | null
  period: ProfitMonthly | null
}): AnnualReport {
  const { year, todayKey, monthly, period } = input
  const months = buildAnnualMonths(year, monthly, todayKey, input.commissionMonthly, input.behaviorMonthly)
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
    period,
    excludedGroupsNote: EXCLUDED_GROUPS_NOTE
  }
}
