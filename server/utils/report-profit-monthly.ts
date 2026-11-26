// Relatório de Lucro, aba Mensal (docs/product/profit-report-spec.md, seção 4): cálculo puro + carregador.
// Não cria regra financeira: é a Visão Geral (report_overview, mig. 117 + computeOverviewCommissions) com período = um mês.
// ATENÇÃO: diferente da Visão Geral, a comissão do Realizado é a paga das OS concluídas no mês (competência da OS).
//   L = netProfit, L + L_p = projectedProfit, C_o + K + E = totalCosts, K_p + E_p + C_op = estimatedCosts.
import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney, toNumber } from './report-helpers'
import { computeCommissionCompetence } from './report-commission-competence'
import { computeCommissionsForecastByOrderKind, type ForecastCommissionsByKind } from './report-overview-commissions'
import { EXPENSE_GROUPS, expenseGroupLabel } from '../../lib/utils/expense-groups'

export const PROFIT_MIN_YEAR = 2000
export const PROFIT_MAX_YEAR = 2100
export const DEFAULT_PROFIT_TARGET = 35
/** Grupos fora do Resultado (mesma lista da Visão Geral e do Anual; fonte única em lib/utils/expense-groups.ts). */
export const PROFIT_EXCLUDED_GROUPS: string[] = EXPENSE_GROUPS.filter(g => !g.inResult).map(g => g.key)

export type ProfitMonthStatus = 'realized' | 'partial' | 'future'

export interface OverviewMonthAggregates {
  grossRevenue?: unknown
  estimatedRevenue?: unknown
  itemsCost?: unknown
  estimatedItemsCost?: unknown
  paidExpenses?: unknown
  pendingExpenses?: unknown
  completedWithoutCompletionDate?: unknown
  paidWithoutPaymentDate?: unknown
  totalOrders?: unknown
  paidExpensesCount?: unknown
  pendingExpensesCount?: unknown
  expensesByGroup?: Array<{ status?: string, group?: string, count?: unknown, amount?: unknown, inResult?: boolean }> | null
  daily?: Record<string, { revenue?: unknown, cost?: unknown }> | null
}

export interface ProfitMonthlyExtrasRaw {
  orderTaxes?: unknown
  previousPendingExpenses?: { count?: unknown, amount?: unknown } | null
  previousOpenOrders?: { count?: unknown, amount?: unknown } | null
  /** Comissões pagas das OS concluídas no mês (competência da OS), qualquer que seja a data do pagamento. */
  commissionsByOrder?: unknown
  /** Despesas de comissão pagas no mês fora de 'personnel' (saem das Despesas): grupo -> {count, amount}. */
  commissionExpensesOtherGroups?: Record<string, { count?: unknown, amount?: unknown }> | null
  /** Ajuste do custo diário: -despesas de comissão (dia do pagamento) + comissões por OS (dia da competência). */
  dailyCommission?: Record<string, unknown> | null
  /** Despesas do período por status x comportamento da categoria x grupo (migration 134). */
  expensesByBehaviorGroup?: Array<{ status?: string, behavior?: string, group?: string, count?: unknown, amount?: unknown }> | null
}

export type ProfitBehaviorKey = 'fixed' | 'variable' | 'unclassified'
export type ProfitGroupsByBehavior = Record<ProfitBehaviorKey, { paid: ProfitGroupRow[], pending: ProfitGroupRow[] }>

export interface ProfitGroupRow { group: string, label: string, count: number, amount: number }

/** Período arbitrário (ex.: o ano do relatório Anual). `key` é o rótulo devolvido em `month`. */
export interface ProfitPeriod { key: string, from: string, to: string, status: ProfitMonthStatus }

export interface ProfitMonthly {
  month: string
  from: string
  to: string
  asOf: string
  status: ProfitMonthStatus
  target: number
  hasData: boolean
  /** null em mês futuro (a UI mostra "—", nunca R$ 0,00). */
  realized: null | {
    revenue: number
    itemsCost: number
    commissions: number
    expenses: number
    /** Despesas pagas (as mesmas de `expenses`) por comportamento da categoria; null se a RPC complementar não trouxe a quebra. */
    expensesByBehavior: Record<ProfitBehaviorKey, { count: number, amount: number }> | null
    totalCosts: number
    netProfit: number
    margin: number | null
    orderCount: number
  }
  /** null quando indisponível (ex.: comissões previstas falharam): nunca zeros falsos. */
  forecast: null | {
    revenue: number
    itemsCost: number
    commissions: number
    expenses: number
    totalCosts: number
    profit: number
    /** Custos previstos separados por tipo de OS (competência da OS). Despesas a pagar não pertencem a OS. */
    completedOrders: { pendingCommissions: number, unlaunchedCommissions: number, total: number }
    inProgressOrders: { itemsCost: number, pendingCommissions: number, unlaunchedCommissions: number, total: number }
  }
  forecastAvailable: boolean
  projected: null | { revenue: number, totalCosts: number, profit: number, margin: number | null }
  groups: { paid: ProfitGroupRow[], pending: ProfitGroupRow[] }
  /** Os mesmos grupos de despesa separados em fixas e variáveis (e sem classificação). null se a quebra não está disponível. */
  groupsByBehavior: ProfitGroupsByBehavior | null
  outsideResult: { paid: number, paidCount: number, pending: number, pendingCount: number, groups: Array<ProfitGroupRow & { status: 'paid' | 'pending' }> }
  daily: Array<{ day: string, revenue: number, cost: number, accRevenue: number, accCost: number }>
  /** Recebimentos das OS concluídas no mês (report_overview_payments). Informativo; null em mês futuro ou se a RPC falhou. */
  payments: null | { received: number, pending: number, ordersPaid: number, ordersPartial: number, ordersUnpaid: number }
  /** null quando a RPC complementar falhou. */
  info: null | {
    orderTaxes: number
    previousPendingExpenses: { count: number, amount: number }
    previousOpenOrders: { count: number, amount: number }
  }
  legacy: { ordersWithoutCompletionDate: number, paidWithoutPaymentDate: number }
}

/** Valida `month` (YYYY-MM, ano 2000-2100). Ausente = mês corrente (BRT). Inválido = 400. */
export function parseProfitMonth(raw: unknown, currentMonth: string): string {
  if (raw === undefined || raw === null || raw === '') return currentMonth
  const text = typeof raw === 'string' ? raw.trim() : ''
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text)
  const year = m ? Number(m[1]) : 0
  if (!m || year < PROFIT_MIN_YEAR || year > PROFIT_MAX_YEAR) {
    throw createError({ statusCode: 400, statusMessage: `Mês inválido. Use o formato AAAA-MM (ano entre ${PROFIT_MIN_YEAR} e ${PROFIT_MAX_YEAR}).` })
  }
  return text
}

/** Primeiro e último dia civil do mês 'YYYY-MM'. */
export function monthBounds(month: string): { from: string, to: string } {
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

/** Situação do mês em relação a hoje (dia civil BRT 'YYYY-MM-DD'). */
export function profitMonthStatus(month: string, todayKey: string): ProfitMonthStatus {
  const cur = todayKey.slice(0, 7)
  if (month < cur) return 'realized'
  return month === cur ? 'partial' : 'future'
}

/** Margem em %: lucro ÷ receita × 100; null se receita não positiva ("—" na tela; a Visão Geral devolve 0, divergência conhecida). */
export function profitMarginPct(profit: number, revenue: number): number | null {
  return revenue > 0 ? (profit / revenue) * 100 : null
}

/** Despesas do período por comportamento e grupo. null quando a RPC não devolveu a chave (migration 134 ausente): a tela mostra os grupos sem separar. */
function behaviorGroups(extras: ProfitMonthlyExtrasRaw | null | undefined): ProfitGroupsByBehavior | null {
  const raw = extras?.expensesByBehaviorGroup
  if (!Array.isArray(raw)) return null
  const out: ProfitGroupsByBehavior = { fixed: { paid: [], pending: [] }, variable: { paid: [], pending: [] }, unclassified: { paid: [], pending: [] } }
  for (const r of raw) {
    const behavior: ProfitBehaviorKey = r.behavior === 'fixed' || r.behavior === 'variable' ? r.behavior : 'unclassified'
    const group = String(r.group ?? 'unclassified')
    const bucket = r.status === 'paid' ? out[behavior].paid : out[behavior].pending
    bucket.push({ group, label: expenseGroupLabel(group), count: toNumber(r.count, 0), amount: roundMoney(toNumber(r.amount, 0)) })
  }
  for (const b of Object.values(out)) {
    b.paid.sort((a, c) => c.amount - a.amount || a.label.localeCompare(c.label))
    b.pending.sort((a, c) => c.amount - a.amount || a.label.localeCompare(c.label))
  }
  return out
}

function behaviorTotals(g: ProfitGroupsByBehavior | null): Record<ProfitBehaviorKey, { count: number, amount: number }> | null {
  if (!g) return null
  const sum = (rows: ProfitGroupRow[]) => ({ count: rows.reduce((a, r) => a + r.count, 0), amount: roundMoney(rows.reduce((a, r) => a + r.amount, 0)) })
  return { fixed: sum(g.fixed.paid), variable: sum(g.variable.paid), unclassified: sum(g.unclassified.paid) }
}

function groupRows(agg: OverviewMonthAggregates, status: 'paid' | 'pending', inResult: boolean): ProfitGroupRow[] {
  return (agg.expensesByGroup ?? [])
    .filter(r => r.status === status && (r.inResult !== false) === inResult)
    .map((r) => {
      const group = String(r.group ?? 'unclassified')
      return {
        group,
        label: group === 'commissions' ? 'Comissões' : expenseGroupLabel(group),
        count: toNumber(r.count, 0),
        amount: roundMoney(toNumber(r.amount, 0))
      }
    })
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
}

/**
 * Monta o mês a partir dos agregados da Visão Geral (report_overview) e das comissões previstas.
 * `estimatedCommissions` = pendentes + a lançar, das OS concluídas e das em andamento do mês; null = não calculadas (previsto indisponível).
 */
export function buildProfitMonthly(input: {
  month: string
  todayKey: string
  agg: OverviewMonthAggregates
  estimatedCommissions: ForecastCommissionsByKind | null
  extras: ProfitMonthlyExtrasRaw | null
  payments?: ProfitMonthly['payments']
  /** Sobrepõe o mês de `month` (relatório Anual); sem série diária. */
  period?: ProfitPeriod
  target?: number
}): ProfitMonthly {
  const { month, todayKey, agg, estimatedCommissions, extras } = input
  const { from, to } = input.period ?? monthBounds(month)
  const status = input.period?.status ?? profitMonthStatus(month, todayKey)

  const grossRevenue = toNumber(agg.grossRevenue, 0)
  const estimatedRevenue = toNumber(agg.estimatedRevenue, 0)
  const itemsCost = toNumber(agg.itemsCost, 0)
  const estimatedItemsCost = toNumber(agg.estimatedItemsCost, 0)
  const paidExpensesInResult = toNumber(agg.paidExpenses, 0)
  const pendingExpenses = toNumber(agg.pendingExpenses, 0)

  const paidAll = groupRows(agg, 'paid', true)
  // Mesma regra da Visão Geral (report-commission-competence.ts): comissão = paga das OS concluídas no mês; Despesas sem comissões.
  // Sem extras (só no cálculo puro), mantém o critério antigo (comissão pelo mês do pagamento).
  const comp = computeCommissionCompetence(paidAll, extras ?? {})
  const commissionsPaid = extras && extras.commissionsByOrder !== undefined
    ? comp.commissionsPaid
    : comp.commissionExpensesPaid
  const expensesPaid = roundMoney(paidExpensesInResult - comp.commissionExpensesPaid)
  const paidGroups = comp.paidGroups
  const pendingGroups = groupRows(agg, 'pending', true)

  const groupsByBehavior = behaviorGroups(extras)
  const totalCosts = roundMoney(itemsCost + commissionsPaid + expensesPaid)
  const netProfit = roundMoney(grossRevenue - totalCosts)

  const realized = status === 'future'
    ? null
    : {
        revenue: roundMoney(grossRevenue),
        itemsCost: roundMoney(itemsCost),
        commissions: commissionsPaid,
        expenses: expensesPaid,
        expensesByBehavior: behaviorTotals(groupsByBehavior),
        totalCosts,
        netProfit,
        margin: profitMarginPct(netProfit, grossRevenue),
        orderCount: toNumber(agg.totalOrders, 0)
      }

  const forecastAvailable = estimatedCommissions !== null
  const ec = estimatedCommissions
  const completedPending = roundMoney(ec?.completed.pending ?? 0)
  const completedUnlaunched = roundMoney(ec?.completed.unlaunched ?? 0)
  const inProgressPending = roundMoney(ec?.inProgress.pending ?? 0)
  const inProgressUnlaunched = roundMoney(ec?.inProgress.unlaunched ?? 0)
  const inProgressCommissions = roundMoney(inProgressPending + inProgressUnlaunched)
  const completedTotal = roundMoney(completedPending + completedUnlaunched)
  const estimatedCommissionsTotal = roundMoney(completedTotal + inProgressCommissions)
  const estimatedCosts = roundMoney(pendingExpenses + estimatedItemsCost + estimatedCommissionsTotal)
  const forecast = forecastAvailable
    ? {
        revenue: roundMoney(estimatedRevenue),
        itemsCost: roundMoney(estimatedItemsCost),
        commissions: estimatedCommissionsTotal,
        expenses: roundMoney(pendingExpenses),
        totalCosts: estimatedCosts,
        profit: roundMoney(estimatedRevenue - estimatedCosts),
        completedOrders: { pendingCommissions: completedPending, unlaunchedCommissions: completedUnlaunched, total: completedTotal },
        inProgressOrders: { itemsCost: roundMoney(estimatedItemsCost), pendingCommissions: inProgressPending, unlaunchedCommissions: inProgressUnlaunched, total: roundMoney(estimatedItemsCost + inProgressCommissions) }
      }
    : null

  const projected = realized && forecast
    ? (() => {
        const revenue = roundMoney(realized.revenue + forecast.revenue)
        const profit = roundMoney(realized.netProfit + forecast.profit)
        return { revenue, totalCosts: roundMoney(realized.totalCosts + forecast.totalCosts), profit, margin: profitMarginPct(profit, revenue) }
      })()
    : null

  // Fora do Resultado: só informativo (não soma em custos/lucros).
  const outsideRows = [
    ...groupRows(agg, 'paid', false).map(g => ({ ...g, status: 'paid' as const })),
    ...groupRows(agg, 'pending', false).map(g => ({ ...g, status: 'pending' as const }))
  ]
  const sumOutside = (s: 'paid' | 'pending', key: 'amount' | 'count') => outsideRows.filter(g => g.status === s).reduce((a, g) => a + g[key], 0)

  // Série diária só do realizado, dos dias até hoje (dias futuros não são plotados).
  const daily: ProfitMonthly['daily'] = []
  if (status !== 'future' && !input.period) {
    const lastDay = status === 'partial' ? todayKey : to
    const src = agg.daily ?? {}
    let accRevenue = 0
    let accCost = 0
    // Acumula todos os dias do mês (pagamentos datados após hoje contam no total) e plota só até `lastDay`.
    for (let d = Number(from.slice(8, 10)); d <= Number(to.slice(8, 10)); d++) {
      const key = `${month}-${String(d).padStart(2, '0')}`
      const revenue = toNumber(src[key]?.revenue, 0)
      const cost = toNumber(src[key]?.cost, 0) + (comp.dailyAdjust[key] ?? 0)
      accRevenue = roundMoney(accRevenue + revenue)
      accCost = roundMoney(accCost + cost)
      if (key <= lastDay) daily.push({ day: key, revenue: roundMoney(revenue), cost: roundMoney(cost), accRevenue, accCost })
    }
  }

  const info = extras
    ? {
        orderTaxes: roundMoney(toNumber(extras.orderTaxes, 0)),
        previousPendingExpenses: {
          count: toNumber(extras.previousPendingExpenses?.count, 0),
          amount: roundMoney(toNumber(extras.previousPendingExpenses?.amount, 0))
        },
        previousOpenOrders: {
          count: toNumber(extras.previousOpenOrders?.count, 0),
          amount: roundMoney(toNumber(extras.previousOpenOrders?.amount, 0))
        }
      }
    : null

  const hasData = (realized !== null && (realized.orderCount > 0 || paidExpensesInResult !== 0))
    || estimatedRevenue !== 0 || pendingExpenses !== 0 || estimatedItemsCost !== 0 || (forecast?.commissions ?? 0) !== 0

  return {
    month,
    from,
    to,
    asOf: todayKey,
    status,
    target: input.target ?? DEFAULT_PROFIT_TARGET,
    hasData,
    realized,
    forecast,
    forecastAvailable,
    projected,
    groups: { paid: paidGroups, pending: pendingGroups },
    groupsByBehavior,
    outsideResult: {
      paid: roundMoney(sumOutside('paid', 'amount')),
      paidCount: sumOutside('paid', 'count'),
      pending: roundMoney(sumOutside('pending', 'amount')),
      pendingCount: sumOutside('pending', 'count'),
      groups: outsideRows
    },
    daily,
    payments: status === 'future' ? null : (input.payments ?? null),
    info,
    legacy: {
      ordersWithoutCompletionDate: toNumber(agg.completedWithoutCompletionDate, 0),
      paidWithoutPaymentDate: toNumber(agg.paidWithoutPaymentDate, 0)
    }
  }
}

/** Carrega o mês: report_overview (essencial: falha = erro 500, sem zeros falsos) + comissões e extras (complementares). */
export async function loadProfitMonthly(
  supabase: SupabaseClient,
  organizationId: string,
  month: string,
  todayKey: string
): Promise<ProfitMonthly> {
  return loadProfitPeriod(supabase, organizationId, { key: month, ...monthBounds(month), status: profitMonthStatus(month, todayKey) }, todayKey)
}

/** Mesmo cálculo do Mensal para qualquer período (o Anual usa 01/01-31/12). */
export async function loadProfitPeriod(
  supabase: SupabaseClient,
  organizationId: string,
  period: ProfitPeriod,
  todayKey: string,
  isMonth = /^\d{4}-\d{2}$/.test(period.key)
): Promise<ProfitMonthly> {
  const { from, to } = period
  const month = period.key
  const { data: aggData, error } = await supabase.rpc('report_overview', {
    p_organization_id: organizationId,
    p_from: from,
    p_to: to,
    p_excluded_groups: PROFIT_EXCLUDED_GROUPS
  })
  if (error) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o lucro mensal' })

  let estimatedCommissions: ForecastCommissionsByKind | null = null
  try {
    // Por competência da OS: concluídas (data de conclusão) e em andamento (data de entrada) no mês.
    estimatedCommissions = await computeCommissionsForecastByOrderKind(supabase, organizationId, from, to)
  } catch (err) {
    console.error('[profit-monthly] comissões falharam:', err instanceof Error ? err.message : err)
  }

  let extras: ProfitMonthlyExtrasRaw | null = null
  const { data: extrasData, error: extrasError } = await supabase.rpc('report_profit_monthly_extras', {
    p_organization_id: organizationId,
    p_from: from,
    p_to: to,
    p_excluded_groups: PROFIT_EXCLUDED_GROUPS
  })
  // Essencial: a comissão do Realizado vem daqui (por OS concluída); sem ela os custos ficariam num critério misto.
  if (extrasError) {
    console.error('[profit-monthly] report_profit_monthly_extras falhou:', extrasError.message)
    throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o lucro mensal' })
  }
  extras = (extrasData ?? {}) as ProfitMonthlyExtrasRaw

  // Recebimentos das OS concluídas (mesma RPC da Visão Geral). Complementar: falha = null, o lucro não muda.
  let payments: ProfitMonthly['payments'] = null
  const { data: payData, error: payError } = await supabase.rpc('report_overview_payments', { p_organization_id: organizationId, p_from: from, p_to: to })
  if (payError) console.error('[profit-monthly] report_overview_payments falhou:', payError.message)
  else {
    const p = (payData ?? {}) as Record<string, unknown>
    payments = {
      received: roundMoney(toNumber(p.receivedCompleted, 0)),
      pending: roundMoney(toNumber(p.pendingCompleted, 0)),
      ordersPaid: toNumber(p.ordersPaid, 0),
      ordersPartial: toNumber(p.ordersPartial, 0),
      ordersUnpaid: toNumber(p.ordersUnpaid, 0)
    }
  }

  return buildProfitMonthly({ month, todayKey, agg: (aggData ?? {}) as OverviewMonthAggregates, estimatedCommissions, extras, payments, period: isMonth ? undefined : period })
}
