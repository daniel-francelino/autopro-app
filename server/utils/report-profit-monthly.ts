// Relatório de Lucro, aba Mensal (docs/product/profit-report-spec.md, seção 4): cálculo puro + carregador.
// Não cria regra financeira: é a Visão Geral (report_overview, mig. 117 + computeOverviewCommissions) com período = um mês.
//   L = netProfit, L + L_p = projectedProfit, C_o + K + E = totalCosts, K_p + E_p + C_op = estimatedCosts.
import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney, toNumber } from './report-helpers'
import { computeOverviewCommissions, computeCommissionsForecastByDue } from './report-overview-commissions'
import { loadCommissionDueRule } from './service-order-commissions'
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
}

export interface ProfitGroupRow { group: string, label: string, count: number, amount: number }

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
  }
  forecastAvailable: boolean
  projected: null | { revenue: number, totalCosts: number, profit: number, margin: number | null }
  groups: { paid: ProfitGroupRow[], pending: ProfitGroupRow[] }
  outsideResult: { paid: number, paidCount: number, pending: number, pendingCount: number, groups: Array<ProfitGroupRow & { status: 'paid' | 'pending' }> }
  daily: Array<{ day: string, revenue: number, cost: number, accRevenue: number, accCost: number }>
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
 * `estimatedCommissions` = pendentes + a lançar (computeOverviewCommissions); null = não calculadas (previsto indisponível).
 */
export function buildProfitMonthly(input: {
  month: string
  todayKey: string
  agg: OverviewMonthAggregates
  estimatedCommissions: number | null
  extras: ProfitMonthlyExtrasRaw | null
  target?: number
}): ProfitMonthly {
  const { month, todayKey, agg, estimatedCommissions, extras } = input
  const { from, to } = monthBounds(month)
  const status = profitMonthStatus(month, todayKey)

  const grossRevenue = toNumber(agg.grossRevenue, 0)
  const estimatedRevenue = toNumber(agg.estimatedRevenue, 0)
  const itemsCost = toNumber(agg.itemsCost, 0)
  const estimatedItemsCost = toNumber(agg.estimatedItemsCost, 0)
  const paidExpensesInResult = toNumber(agg.paidExpenses, 0)
  const pendingExpenses = toNumber(agg.pendingExpenses, 0)

  const paidAll = groupRows(agg, 'paid', true)
  // K: comissões pagas = grupo sintético 'commissions' (mesmo critério da RPC 128). E = pagas − K (sem dupla contagem).
  const commissionsPaid = roundMoney(paidAll.filter(g => g.group === 'commissions').reduce((a, g) => a + g.amount, 0))
  const expensesPaid = roundMoney(paidExpensesInResult - commissionsPaid)
  const paidGroups = paidAll.filter(g => g.group !== 'commissions')
  const pendingGroups = groupRows(agg, 'pending', true)

  const totalCosts = roundMoney(paidExpensesInResult + itemsCost)
  const netProfit = roundMoney(grossRevenue - totalCosts)

  const realized = status === 'future'
    ? null
    : {
        revenue: roundMoney(grossRevenue),
        itemsCost: roundMoney(itemsCost),
        commissions: commissionsPaid,
        expenses: expensesPaid,
        totalCosts,
        netProfit,
        margin: profitMarginPct(netProfit, grossRevenue),
        orderCount: toNumber(agg.totalOrders, 0)
      }

  const forecastAvailable = estimatedCommissions !== null
  const estimatedCosts = roundMoney(pendingExpenses + estimatedItemsCost + (estimatedCommissions ?? 0))
  const forecast = forecastAvailable
    ? {
        revenue: roundMoney(estimatedRevenue),
        itemsCost: roundMoney(estimatedItemsCost),
        commissions: roundMoney(estimatedCommissions ?? 0),
        expenses: roundMoney(pendingExpenses),
        totalCosts: estimatedCosts,
        profit: roundMoney(estimatedRevenue - estimatedCosts)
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
  if (status !== 'future') {
    const lastDay = status === 'partial' ? todayKey : to
    const src = agg.daily ?? {}
    let accRevenue = 0
    let accCost = 0
    // Acumula todos os dias do mês (pagamentos datados após hoje contam no total) e plota só até `lastDay`.
    for (let d = Number(from.slice(8, 10)); d <= Number(to.slice(8, 10)); d++) {
      const key = `${month}-${String(d).padStart(2, '0')}`
      const revenue = toNumber(src[key]?.revenue, 0)
      const cost = toNumber(src[key]?.cost, 0)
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
    || estimatedRevenue !== 0 || pendingExpenses !== 0 || estimatedItemsCost !== 0 || (estimatedCommissions ?? 0) !== 0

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
    outsideResult: {
      paid: roundMoney(sumOutside('paid', 'amount')),
      paidCount: sumOutside('paid', 'count'),
      pending: roundMoney(sumOutside('pending', 'amount')),
      pendingCount: sumOutside('pending', 'count'),
      groups: outsideRows
    },
    daily,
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
  const { from, to } = monthBounds(month)
  const { data: aggData, error } = await supabase.rpc('report_overview', {
    p_organization_id: organizationId,
    p_from: from,
    p_to: to,
    p_excluded_groups: PROFIT_EXCLUDED_GROUPS
  })
  if (error) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o lucro mensal' })

  let estimatedCommissions: number | null = null
  try {
    // Previsto por VIGÊNCIA (regra da empresa); sem regra legível, mantém o critério por mês da OS (Visão Geral).
    const rule = await loadCommissionDueRule(supabase, organizationId)
    if (rule) {
      const c = await computeCommissionsForecastByDue(supabase, organizationId, from, to, rule)
      estimatedCommissions = roundMoney(c.pending + c.unlaunched)
    } else {
      const c = await computeOverviewCommissions(supabase, organizationId, from, to)
      estimatedCommissions = roundMoney(c.pending + c.unlaunched)
    }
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
  if (extrasError) console.error('[profit-monthly] report_profit_monthly_extras falhou:', extrasError.message)
  else extras = (extrasData ?? {}) as ProfitMonthlyExtrasRaw

  return buildProfitMonthly({ month, todayKey, agg: (aggData ?? {}) as OverviewMonthAggregates, estimatedCommissions, extras })
}
