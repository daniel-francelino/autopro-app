import { createError, defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { parseDateRange, toNumber, roundMoney, formatDateKey, formatDayLabel, todayKeyBRT } from '../../utils/report-helpers'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { EXPENSE_GROUPS, expenseGroupLabel } from '../../../lib/utils/expense-groups'
import { computeOverviewCommissions, type OverviewCommissions } from '../../utils/report-overview-commissions'
import { computeCommissionCompetence, loadCommissionCompetenceRaw, type CommissionCompetenceRaw } from '../../utils/report-commission-competence'

const COMPLETED_STATUSES = ['completed', 'invoiced', 'delivered']
const ESTIMATED_STATUSES = ['open', 'in_progress', 'waiting_for_part']
// Grupos de despesa fora do Resultado (BL-58): vêm de lib/utils/expense-groups.ts (fonte única).
const EXCLUDED_EXPENSE_GROUPS: string[] = EXPENSE_GROUPS.filter(g => !g.inResult).map(g => g.key)

interface ExpenseGroupAggregate { status: 'paid' | 'pending', group: string, count: number, amount: number, inResult: boolean }
interface OverviewPayments {
  receivedCompleted: number
  pendingCompleted: number
  ordersPaid: number
  ordersPartial: number
  ordersUnpaid: number
  advancesInProgress: number
  advanceOrders: number
}
interface StatusAggregate { count: number, revenue: number, cost: number }
interface ChartPoint { name: string, revenue: number, cost: number }
interface OverviewAggregates {
  grossRevenue: number
  estimatedRevenue: number
  itemsCost: number
  estimatedItemsCost: number
  totalOrders: number
  completedWithoutCompletionDate: number
  activeClients: number
  paidExpenses: number
  pendingExpenses: number
  paidExpensesCount: number
  pendingExpensesCount: number
  newClients: number
  expensesByGroup: ExpenseGroupAggregate[]
  byStatus: Record<string, StatusAggregate>
  daily: Record<string, { revenue: number, cost: number }>
  topItems: Array<{ name: string, count: number }>
}
const EMPTY_AGGREGATES: OverviewAggregates = {
  grossRevenue: 0, estimatedRevenue: 0, itemsCost: 0, estimatedItemsCost: 0, totalOrders: 0, completedWithoutCompletionDate: 0,
  activeClients: 0, paidExpenses: 0, pendingExpenses: 0, paidExpensesCount: 0, pendingExpensesCount: 0, newClients: 0, expensesByGroup: [], byStatus: {}, daily: {}, topItems: []
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.view', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const query = getQuery(event)

  // Default to current month
  // Mês corrente em Brasília (não no fuso do processo).
  const todayKey = todayKeyBRT()
  const [curYear, curMonth] = [Number(todayKey.slice(0, 4)), Number(todayKey.slice(5, 7))]
  const lastDay = new Date(Date.UTC(curYear, curMonth, 0)).getUTCDate()
  const defaultFrom = `${todayKey.slice(0, 7)}-01`
  const defaultTo = `${todayKey.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`

  // Só dateTo anterior ao 1o dia do mês corrente: 'from' padrão = min(defaultFrom, dateTo) (evita 400 enganoso).
  const toQuery = query.dateTo ? String(query.dateTo) : ''
  const fallbackFrom = toQuery && /^\d{4}-\d{2}-\d{2}/.test(toQuery) && toQuery.slice(0, 10) < defaultFrom ? toQuery.slice(0, 10) : defaultFrom
  const fromStr = String(query.dateFrom || fallbackFrom)
  const toStr = String(query.dateTo || (query.dateFrom ? query.dateFrom : defaultTo))
  const { dateFrom, dateTo } = parseDateRange(fromStr, toStr) as { dateFrom: Date, dateTo: Date }
  // Comparações por dia civil 'YYYY-MM-DD'.
  const fromKey = dayKeyBRT(fromStr)
  const toKey = dayKeyBRT(toStr)

  // Agregação no banco (RPC report_overview, migration 117). Devolve só somas/contagens base;
  // as métricas derivadas ficam aqui para a regra de negócio não ser duplicada em SQL.
  const rangeOk = !!fromKey && !!toKey
  let agg: OverviewAggregates = EMPTY_AGGREGATES
  // Comissão por competência da OS (mesma regra do Lucro Mensal): paga das OS concluídas no período; fora das Despesas.
  let commissionRaw: CommissionCompetenceRaw = {}
  if (rangeOk) {
    const { data: rpcData, error } = await supabase.rpc('report_overview', {
      p_organization_id: organizationId,
      p_from: fromKey,
      p_to: toKey,
      p_excluded_groups: EXCLUDED_EXPENSE_GROUPS
    })
    if (error) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular a visão geral' })
    agg = { ...EMPTY_AGGREGATES, ...(rpcData as Partial<OverviewAggregates> | null) }
    commissionRaw = await loadCommissionCompetenceRaw(supabase, organizationId, fromKey, toKey, EXCLUDED_EXPENSE_GROUPS)
  }

  // Pagamentos das OS (RPC report_overview_payments, migration 120). Complementar: se falhar, os cards de
  // pagamento ficam vazios ("-") e o restante da Visão Geral continua funcionando.
  let payments: OverviewPayments | null = null
  if (rangeOk) {
    const { data: payData, error: payError } = await supabase.rpc('report_overview_payments', {
      p_organization_id: organizationId,
      p_from: fromKey,
      p_to: toKey
    })
    if (payError) {
      console.error('[overview] report_overview_payments falhou:', payError.message)
    } else {
      const p = (payData ?? {}) as Record<string, unknown>
      payments = {
        receivedCompleted: roundMoney(toNumber(p.receivedCompleted, 0)),
        pendingCompleted: roundMoney(toNumber(p.pendingCompleted, 0)),
        ordersPaid: toNumber(p.ordersPaid, 0),
        ordersPartial: toNumber(p.ordersPartial, 0),
        ordersUnpaid: toNumber(p.ordersUnpaid, 0),
        advancesInProgress: roundMoney(toNumber(p.advancesInProgress, 0)),
        advanceOrders: toNumber(p.advanceOrders, 0)
      }
    }
  }

  // Comissões (sem bônus): pagas já estão em paidExpenses; pendentes e "a lançar" (OS sem comissão lançada)
  // entram no Custo estimado. Complementar: se falhar, segue sem elas (commissions = null, o app avisa).
  let commissions: OverviewCommissions | null = null
  if (rangeOk) {
    try {
      commissions = await computeOverviewCommissions(supabase, organizationId, fromKey, toKey)
    } catch (err) {
      console.error('[overview] comissões falharam:', err instanceof Error ? err.message : err)
    }
  }
  const estimatedCommissions = commissions ? roundMoney(commissions.pending + commissions.unlaunched) : 0

  // Gráfico "Faturamento vs Custo": últimos 12 meses (incluindo o corrente, em Brasília), independente do período dos
  // filtros. RPC report_overview_monthly (migration 122). Complementar: se falhar, o gráfico vem vazio.
  const MONTH_LABELS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  const monthKeys: { key: string, name: string }[] = []
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(curYear, curMonth - 1 - i, 1))
    const yyyy = d.getUTCFullYear()
    const mm = d.getUTCMonth()
    monthKeys.push({ key: `${yyyy}-${String(mm + 1).padStart(2, '0')}-01`, name: `${MONTH_LABELS[mm]}/${String(yyyy).slice(2)}` })
  }
  let monthlyChart: ChartPoint[] = []
  {
    const { data: monthlyData, error: monthlyError } = await supabase.rpc('report_overview_monthly', {
      p_organization_id: organizationId,
      p_from: monthKeys[0]!.key,
      p_to: defaultTo,
      p_excluded_groups: EXCLUDED_EXPENSE_GROUPS
    })
    if (monthlyError) {
      console.error('[overview] report_overview_monthly falhou:', monthlyError.message)
    } else {
      const byMonth = (monthlyData ?? {}) as Record<string, { revenue?: number, cost?: number }>
      // Custo do gráfico segue a mesma regra da Visão Geral: comissão no mês da conclusão da OS (ajuste diário somado por mês).
      // Complementar como o gráfico: se o ajuste falhar, o gráfico fica vazio (nunca com critério misto).
      let adjustByMonth: Record<string, number> | null = null
      try {
        const raw = await loadCommissionCompetenceRaw(supabase, organizationId, monthKeys[0]!.key, defaultTo, EXCLUDED_EXPENSE_GROUPS)
        adjustByMonth = {}
        for (const [day, delta] of Object.entries(computeCommissionCompetence([], raw).dailyAdjust)) {
          const k = `${day.slice(0, 7)}-01`
          adjustByMonth[k] = (adjustByMonth[k] ?? 0) + delta
        }
      } catch (err) {
        console.error('[overview] ajuste de comissão do gráfico mensal falhou:', err instanceof Error ? err.message : err)
      }
      if (adjustByMonth) {
        monthlyChart = monthKeys.map(({ key, name }) => ({
          name,
          revenue: roundMoney(toNumber(byMonth[key]?.revenue, 0)),
          cost: roundMoney(toNumber(byMonth[key]?.cost, 0) + (adjustByMonth![key] ?? 0))
        }))
      }
    }
  }

  const grossRevenue = toNumber(agg.grossRevenue, 0)
  const estimatedRevenue = toNumber(agg.estimatedRevenue, 0)
  const itemsCost = toNumber(agg.itemsCost, 0)
  const estimatedItemsCost = toNumber(agg.estimatedItemsCost, 0)
  const comp = computeCommissionCompetence(
    (agg.expensesByGroup ?? []).filter(r => r.status === 'paid' && r.inResult !== false).map(r => ({ group: String(r.group ?? 'unclassified'), count: toNumber(r.count, 0), amount: toNumber(r.amount, 0) })),
    commissionRaw
  )
  // Despesas pagas SEM comissões; a comissão entra à parte (paga das OS concluídas no período).
  const paidExpenses = roundMoney(toNumber(agg.paidExpenses, 0) - comp.commissionExpensesPaid)
  const pendingExpenses = toNumber(agg.pendingExpenses, 0)
  const totalOrders = toNumber(agg.totalOrders, 0)

  // Custos totais = despesas pagas (sem comissões) + comissões pagas das OS concluídas + custo (peças) das OS finalizadas.
  const totalCosts = paidExpenses + comp.commissionsPaid + itemsCost
  // Custo estimado = despesas a pagar + custo (peças) das OS em andamento + comissões pendentes e a lançar.
  const estimatedCosts = pendingExpenses + estimatedItemsCost + estimatedCommissions
  const projectedCosts = totalCosts + estimatedCosts
  const netProfit = grossRevenue - totalCosts
  const estimatedProfit = estimatedRevenue - estimatedCosts
  const projectedProfit = netProfit + estimatedProfit
  const profitMargin = grossRevenue > 0 ? (netProfit / grossRevenue) * 100 : 0
  const projectedRevenue = grossRevenue + estimatedRevenue
  const projectedProfitMargin = projectedRevenue > 0 ? (projectedProfit / projectedRevenue) * 100 : 0
  const averageTicket = totalOrders > 0 ? grossRevenue / totalOrders : 0

  // Detalhe por status das OS (popover dos cards de receita) e por origem do custo.
  const byStatus = agg.byStatus ?? {}
  const statusRows = (statuses: string[]) => statuses
    .map(status => ({
      status,
      count: toNumber(byStatus[status]?.count, 0),
      revenue: toNumber(byStatus[status]?.revenue, 0),
      cost: toNumber(byStatus[status]?.cost, 0)
    }))
    .filter(r => r.count > 0)
  const estimatedOrdersCount = statusRows(ESTIMATED_STATUSES).reduce((a, r) => a + r.count, 0)
  // Despesas por grupo, ordenadas por valor. Inclui os grupos fora do Resultado (inResult=false).
  const groupRows = (status: 'paid' | 'pending') => (agg.expensesByGroup ?? [])
    .filter(r => r.status === status)
    .map(r => ({
      group: String(r.group ?? 'unclassified'),
      label: r.group === 'commissions' ? 'Comissões' : expenseGroupLabel(r.group),
      inResult: r.inResult !== false,
      count: toNumber(r.count, 0),
      amount: toNumber(r.amount, 0)
    }))
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
  // Pagas: sem o grupo sintético de comissões (a comissão tem linha própria) e sem despesas de comissão de outros grupos.
  const paidGroups = [
    ...groupRows('paid').filter(g => g.inResult && g.group !== 'commissions').flatMap((g) => {
      const adj = comp.paidGroups.find(x => x.group === g.group)
      return adj ? [{ ...g, count: adj.count, amount: adj.amount }] : []
    }),
    ...groupRows('paid').filter(g => !g.inResult)
  ].sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
  const pendingGroups = groupRows('pending')
  const outside = (groups: typeof paidGroups) => groups.filter(g => !g.inResult)
  const sumOf = (groups: typeof paidGroups, key: 'amount' | 'count') => groups.reduce((a, g) => a + g[key], 0)
  const breakdown = {
    completedByStatus: statusRows(COMPLETED_STATUSES),
    estimatedByStatus: statusRows(ESTIMATED_STATUSES),
    costs: {
      paidExpenses,
      paidExpensesCount: toNumber(agg.paidExpensesCount, 0) - comp.commissionExpensesCount,
      commissionsPaid: comp.commissionsPaid,
      commissionsPaidCount: comp.commissionsPaidCount,
      itemsCost,
      itemsCostOrders: totalOrders,
      completedWithoutCompletionDate: toNumber(agg.completedWithoutCompletionDate, 0),
      pendingExpenses,
      pendingExpensesCount: toNumber(agg.pendingExpensesCount, 0),
      estimatedItemsCost,
      estimatedItemsCostOrders: estimatedOrdersCount,
      // Pagas = das OS concluídas no período (mesma regra do Lucro Mensal), não pela data do pagamento.
      commissions: commissions ? { ...commissions, paid: comp.commissionsPaid, paidCount: comp.commissionsPaidCount } : commissions,
      paidGroups,
      pendingGroups,
      // Fora do Resultado: só informativo (não soma em custos/lucros).
      paidOutsideResult: sumOf(outside(paidGroups), 'amount'),
      paidOutsideResultCount: sumOf(outside(paidGroups), 'count'),
      pendingOutsideResult: sumOf(outside(pendingGroups), 'amount'),
      pendingOutsideResultCount: sumOf(outside(pendingGroups), 'count')
    }
  }

  // Daily chart: um ponto por dia do período (dias sem movimento = 0).
  const daily = agg.daily ?? {}
  const chartData: ChartPoint[] = []
  const cursor = new Date(dateFrom)
  while (cursor <= dateTo) {
    const key = formatDateKey(cursor)
    chartData.push({
      name: formatDayLabel(key),
      revenue: toNumber(daily[key]?.revenue, 0),
      cost: toNumber(daily[key]?.cost, 0) + (comp.dailyAdjust[key] ?? 0)
    })
    cursor.setDate(cursor.getDate() + 1)
  }
  const topItems = (agg.topItems ?? []).map(i => ({ name: String(i.name), count: toNumber(i.count, 0) }))

  return {
    data: {
      overview: {
        grossRevenue,
        estimatedRevenue,
        projectedRevenue,
        totalCosts,
        estimatedCosts,
        itemsCost,
        projectedCosts,
        netProfit,
        estimatedProfit,
        projectedProfit,
        profitMargin,
        projectedProfitMargin,
        averageTicket,
        activeClients: toNumber(agg.activeClients, 0),
        totalOrders,
        newClients: toNumber(agg.newClients, 0),
        breakdown,
        payments,
        chartData,
        monthlyChart,
        topItems
      }
    }
  }
})
