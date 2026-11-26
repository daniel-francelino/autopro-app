// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_profit_monthly_extras` (migrations 129 e 130).
import { categoryCountsInResult } from '../../lib/utils/expense-groups'

type Row = Record<string, any>
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function reportProfitMonthlyExtrasReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string, p_excluded_groups?: string[] }) {
  const org = args.p_organization_id
  const cats = new Map((tables.financial_categories ?? []).map(c => [c.id, c.expense_group]))
  const outside = (categoryId: unknown) => !categoryCountsInResult((tables.financial_categories ?? []).find(c => c.id === categoryId))
  const behaviors = new Map((tables.financial_categories ?? []).map(c => [c.id, c.expense_behavior ?? 'unclassified']))
  let orderTaxes = 0
  const prevOrders = { count: 0, amount: 0 }
  for (const o of tables.service_orders ?? []) {
    if (o.organization_id !== org || o.deleted_at != null) continue
    if (['completed', 'invoiced', 'delivered'].includes(o.status)) {
      const day = String(o.completion_date ?? o.entry_date ?? '').slice(0, 10)
      if (day >= args.p_from && day <= args.p_to) orderTaxes += num(o.total_taxes_amount)
    } else if (['open', 'in_progress', 'waiting_for_part'].includes(o.status) && o.entry_date && String(o.entry_date).slice(0, 10) < args.p_from) {
      prevOrders.count += 1
      prevOrders.amount += num(o.total_amount)
    }
  }
  const prevExpenses = { count: 0, amount: 0 }
  for (const t of tables.financial_transactions ?? []) {
    if (t.organization_id !== org || t.deleted_at != null || t.type !== 'expense') continue
    const st = String(t.status ?? '').trim().toLowerCase()
    if (st === 'paid' || st === 'cancelled') continue
    if (!t.due_date || String(t.due_date).slice(0, 10) >= args.p_from) continue
    if (outside(t.category_id)) continue
    prevExpenses.count += 1
    prevExpenses.amount += num(t.amount)
  }

  // Migration 130: comissões pagas das OS concluídas no mês (sem OS: mês do pagamento) e despesas de comissão pagas no mês.
  const orders = new Map((tables.service_orders ?? []).filter(o => o.organization_id === org && o.deleted_at == null).map(o => [o.id, o]))
  const records = (tables.employee_financial_records ?? []).filter(r => r.organization_id === org && r.deleted_at == null && r.record_type === 'commission')
  const inRange = (d: unknown) => { const k = String(d ?? '').slice(0, 10); return k >= args.p_from && k <= args.p_to }
  const dailyCommission: Record<string, number> = {}
  const monthlyCommission: Record<string, { commissionsByOrder: number, commissionExpenses: number }> = {}
  const addMonthly = (day: unknown, key: 'commissionsByOrder' | 'commissionExpenses', v: number) => {
    const m = `${String(day).slice(0, 7)}-01`
    const cur = (monthlyCommission[m] ??= { commissionsByOrder: 0, commissionExpenses: 0 })
    cur[key] += v
  }
  const addDaily = (day: unknown, v: number) => { const k = String(day).slice(0, 10); dailyCommission[k] = (dailyCommission[k] ?? 0) + v }
  let commissionsByOrder = 0
  let commissionsByOrderCount = 0
  for (const r of records) {
    if (String(r.status ?? '').trim().toLowerCase() !== 'paid') continue
    const o = r.service_order_id ? orders.get(r.service_order_id) : undefined
    const day = o ? (['completed', 'invoiced', 'delivered'].includes(o.status) ? (o.completion_date ?? o.entry_date) : null) : (r.service_order_id ? null : (r.payment_date ?? r.reference_date))
    if (!day || !inRange(day)) continue
    commissionsByOrder += num(r.amount)
    commissionsByOrderCount += 1
    addDaily(day, num(r.amount))
    addMonthly(day, 'commissionsByOrder', num(r.amount))
  }
  const commissionTx = new Set(records.map(r => r.financial_transaction_id).filter(Boolean))
  const commissionExpensesOtherGroups: Record<string, { count: number, amount: number }> = {}
  for (const t of tables.financial_transactions ?? []) {
    if (t.organization_id !== org || t.deleted_at != null || t.type !== 'expense' || !commissionTx.has(t.id)) continue
    if (String(t.status ?? '').trim().toLowerCase() !== 'paid') continue
    const day = t.payment_date ?? t.due_date
    const grp = cats.get(t.category_id) ?? 'unclassified'
    if (!inRange(day) || outside(t.category_id)) continue
    addDaily(day, -num(t.amount))
    addMonthly(day, 'commissionExpenses', num(t.amount))
    if (grp === 'personnel') continue
    const g = (commissionExpensesOtherGroups[grp] ??= { count: 0, amount: 0 })
    g.count += 1
    g.amount += num(t.amount)
  }
  // Migration 134: despesas do período por status x comportamento x grupo (paga sem comissão; a pagar pelo vencimento; em Resultado).
  const acc = new Map<string, { status: string, behavior: string, group: string, count: number, amount: number }>()
  for (const t of tables.financial_transactions ?? []) {
    if (t.organization_id !== org || t.deleted_at != null || t.type !== 'expense') continue
    const st = String(t.status ?? '').trim().toLowerCase()
    if (st === 'cancelled') continue
    const paid = st === 'paid'
    if (paid && commissionTx.has(t.id)) continue
    const grp = cats.get(t.category_id) ?? 'unclassified'
    if (outside(t.category_id) || !inRange(paid ? (t.payment_date ?? t.due_date) : t.due_date)) continue
    const behavior = behaviors.get(t.category_id) ?? 'unclassified'
    const key = `${paid ? 'paid' : 'pending'}|${behavior}|${grp}`
    const row = acc.get(key) ?? { status: paid ? 'paid' : 'pending', behavior, group: grp, count: 0, amount: 0 }
    row.count += 1
    row.amount += num(t.amount)
    acc.set(key, row)
  }
  const expensesByBehaviorGroup = [...acc.values()]
  const monthlyPaidByBehavior: Record<string, Record<string, number>> = {}
  for (const t of tables.financial_transactions ?? []) {
    if (t.organization_id !== org || t.deleted_at != null || t.type !== 'expense' || commissionTx.has(t.id)) continue
    if (String(t.status ?? '').trim().toLowerCase() !== 'paid') continue
    const day = t.payment_date ?? t.due_date
    if (!inRange(day) || outside(t.category_id)) continue
    const m = `${String(day).slice(0, 7)}-01`
    const bh = behaviors.get(t.category_id) ?? 'unclassified'
    const cur = (monthlyPaidByBehavior[m] ??= {})
    cur[bh] = (cur[bh] ?? 0) + num(t.amount)
  }
  return { orderTaxes, previousPendingExpenses: prevExpenses, previousOpenOrders: prevOrders, commissionsByOrder, commissionsByOrderCount, commissionExpensesOtherGroups, dailyCommission, monthlyCommission, expensesByBehaviorGroup, monthlyPaidByBehavior }
}
