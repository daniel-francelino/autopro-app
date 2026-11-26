// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_overview` (migration 117).
// Serve ao Supabase falso dos testes L2: o banco real executa o SQL; aqui replicamos a mesma
// semântica sobre as tabelas em memória para os testes do handler continuarem verificando as regras.
// A equivalência com o SQL real é conferida contra o banco local (ver docs/testing).
import { categoryCountsInResult } from '../../lib/utils/expense-groups'
import { dayKeyBRT } from '../../lib/utils/brazil-time'

type Row = Record<string, any>

const COMPLETED = ['completed', 'invoiced', 'delivered']
const ESTIMATED = ['open', 'in_progress', 'waiting_for_part']
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function normStatus(value: unknown): 'paid' | 'cancelled' | 'pending' {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'paid') return 'paid'
  if (s === 'cancelled') return 'cancelled'
  return 'pending'
}

export function reportOverviewReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string, p_excluded_groups?: string[] }) {
  const { p_organization_id: org, p_from: from, p_to: to } = args
  const inRange = (day: string | null) => !!day && day >= from && day <= to

  // Data de competência: conclusão (fallback entry_date no legado) nas finalizadas; entrada nas em andamento.
  const refDate = (o: Row): string | null => {
    const raw = COMPLETED.includes(o.status) ? (o.completion_date ?? o.entry_date) : o.entry_date
    return raw ? String(raw).slice(0, 10) : null
  }
  const orders = (tables.service_orders ?? []).filter(o =>
    o.organization_id === org && o.deleted_at == null
    && inRange(refDate(o))
    && [...COMPLETED, ...ESTIMATED].includes(o.status))
  const completed = orders.filter(o => COMPLETED.includes(o.status))
  const estimated = orders.filter(o => ESTIMATED.includes(o.status))
  // Paga: data de pagamento (legado sem ela cai no vencimento); pendente: vencimento.
  const refDay = (t: Row): string | null => {
    const raw = normStatus(t.status) === 'paid' ? (t.payment_date ?? t.due_date) : t.due_date
    return raw ? String(raw).slice(0, 10) : null
  }
  const expenses = (tables.financial_transactions ?? []).filter(t =>
    t.organization_id === org && t.deleted_at == null && t.type === 'expense'
    && inRange(refDay(t)))
  const rawGroupOf = (t: Row): string => {
    const fc = (tables.financial_categories ?? []).find(c => c.id === t.category_id)
    return fc?.expense_group ?? 'unclassified'
  }
  // Despesa de comissão paga em Pessoal sai no grupo sintético 'commissions' (só exibição; inResult usa o grupo original).
  const isCommissionExpense = (t: Row) => (tables.employee_financial_records ?? []).some(r =>
    r.financial_transaction_id === t.id && r.organization_id === org && r.deleted_at == null && r.record_type === 'commission')
  const groupOf = (t: Row): string => {
    const raw = rawGroupOf(t)
    return raw === 'personnel' && isCommissionExpense(t) ? 'commissions' : raw
  }
  const inResult = (t: Row) => categoryCountsInResult((tables.financial_categories ?? []).find(c => c.id === t.category_id))
  const allPaid = expenses.filter(t => normStatus(t.status) === 'paid')
  const allPending = expenses.filter(t => normStatus(t.status) === 'pending')
  const paid = allPaid.filter(inResult)
  const pending = allPending.filter(inResult)
  const sum = (rows: Row[], col: string) => rows.reduce((a, r) => a + num(r[col]), 0)

  const catMap = new Map<string, { status: string, group: string, count: number, amount: number, inResult: boolean }>()
  for (const [status, t] of [...allPaid.map(t => ['paid', t] as const), ...allPending.map(t => ['pending', t] as const)]) {
    const group = groupOf(t)
    const key = `${status}|${group}`
    const e = catMap.get(key) ?? { status, group, count: 0, amount: 0, inResult: inResult(t) }
    e.count += 1
    e.amount += num(t.amount)
    catMap.set(key, e)
  }
  const expensesByGroup = [...catMap.values()].sort((a, b) => b.amount - a.amount || a.group.localeCompare(b.group))

  const daily: Record<string, { revenue: number, cost: number }> = {}
  const bucket = (day: string) => (daily[day] ??= { revenue: 0, cost: 0 })
  for (const o of completed) {
    const b = bucket(refDate(o)!)
    b.revenue += num(o.total_amount)
    b.cost += num(o.total_cost_amount)
  }
  for (const t of paid) bucket(refDay(t)!).cost += num(t.amount)

  const byStatus: Record<string, { count: number, revenue: number, cost: number }> = {}
  for (const o of orders) {
    const b = (byStatus[o.status] ??= { count: 0, revenue: 0, cost: 0 })
    b.count += 1
    b.revenue += num(o.total_amount)
    b.cost += num(o.total_cost_amount)
  }

  const itemCounts = new Map<string, number>()
  for (const o of completed) {
    for (const item of Array.isArray(o.items) ? o.items : []) {
      const name = String(item?.description || item?.name || 'Unknown')
      itemCounts.set(name, (itemCounts.get(name) ?? 0) + (Number(item?.quantity) || 1))
    }
  }
  const topItems = [...itemCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }))

  const newClients = (tables.clients ?? []).filter(c =>
    c.organization_id === org && c.deleted_at == null && inRange(dayKeyBRT(c.created_at))).length

  return {
    grossRevenue: sum(completed, 'total_amount'),
    estimatedRevenue: sum(estimated, 'total_amount'),
    itemsCost: sum(completed, 'total_cost_amount'),
    estimatedItemsCost: sum(estimated, 'total_cost_amount'),
    totalOrders: completed.length,
    completedWithoutCompletionDate: completed.filter(o => !o.completion_date).length,
    activeClients: new Set(completed.map(o => String(o.client_id ?? ''))).size,
    paidExpenses: sum(paid, 'amount'),
    pendingExpenses: sum(pending, 'amount'),
    paidExpensesCount: paid.length,
    paidWithoutPaymentDate: paid.filter(t => t.payment_date == null).length,
    pendingExpensesCount: pending.length,
    newClients,
    expensesByGroup,
    byStatus,
    daily,
    topItems
  }
}
