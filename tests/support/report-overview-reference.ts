// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_overview` (migration 115).
// Serve ao Supabase falso dos testes L2: o banco real executa o SQL; aqui replicamos a mesma
// semântica sobre as tabelas em memória para os testes do handler continuarem verificando as regras.
// A equivalência com o SQL real é conferida contra o banco local (ver docs/testing).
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

export function reportOverviewReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string }) {
  const { p_organization_id: org, p_from: from, p_to: to } = args
  const inRange = (day: string | null) => !!day && day >= from && day <= to

  const orders = (tables.service_orders ?? []).filter(o =>
    o.organization_id === org && o.deleted_at == null
    && inRange(o.entry_date ? String(o.entry_date).slice(0, 10) : null)
    && [...COMPLETED, ...ESTIMATED].includes(o.status))
  const completed = orders.filter(o => COMPLETED.includes(o.status))
  const estimated = orders.filter(o => ESTIMATED.includes(o.status))
  const expenses = (tables.financial_transactions ?? []).filter(t =>
    t.organization_id === org && t.deleted_at == null && t.type === 'expense'
    && inRange(t.due_date ? String(t.due_date).slice(0, 10) : null))
  const paid = expenses.filter(t => normStatus(t.status) === 'paid')
  const pending = expenses.filter(t => normStatus(t.status) === 'pending')
  const sum = (rows: Row[], col: string) => rows.reduce((a, r) => a + num(r[col]), 0)

  const categoryName = (t: Row) => {
    const rec = (tables.employee_financial_records ?? []).find(r => r.id === t.employee_financial_record_id)
    if (rec?.record_type === 'commission') return 'Comissões'
    const fc = (tables.financial_categories ?? []).find(c => c.id === t.category_id)
    return String(fc?.name ?? '').trim() || String(t.category ?? '').trim() || 'Sem categoria'
  }
  const catMap = new Map<string, { status: string, category: string, count: number, amount: number }>()
  for (const [status, t] of [...paid.map(t => ['paid', t] as const), ...pending.map(t => ['pending', t] as const)]) {
    const category = categoryName(t)
    const key = `${status}|${category}`
    const e = catMap.get(key) ?? { status, category, count: 0, amount: 0 }
    e.count += 1
    e.amount += num(t.amount)
    catMap.set(key, e)
  }
  const expensesByCategory = [...catMap.values()].sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category))

  const daily: Record<string, { revenue: number, cost: number }> = {}
  const bucket = (day: string) => (daily[day] ??= { revenue: 0, cost: 0 })
  for (const o of completed) {
    const b = bucket(String(o.entry_date).slice(0, 10))
    b.revenue += num(o.total_amount)
    b.cost += num(o.total_cost_amount)
  }
  for (const t of paid) bucket(String(t.due_date).slice(0, 10)).cost += num(t.amount)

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
    activeClients: new Set(completed.map(o => String(o.client_id ?? ''))).size,
    paidExpenses: sum(paid, 'amount'),
    pendingExpenses: sum(pending, 'amount'),
    paidExpensesCount: paid.length,
    pendingExpensesCount: pending.length,
    newClients,
    expensesByCategory,
    byStatus,
    daily,
    topItems
  }
}
