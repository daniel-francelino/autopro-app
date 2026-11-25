// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_profit_monthly_extras` (migration 129).
// NÃO conferida contra um Postgres real (a migration não foi aplicada em nenhum banco).
type Row = Record<string, any>
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function reportProfitMonthlyExtrasReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string, p_excluded_groups?: string[] }) {
  const org = args.p_organization_id
  const excluded = args.p_excluded_groups ?? []
  const cats = new Map((tables.financial_categories ?? []).map(c => [c.id, c.expense_group]))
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
    if (excluded.includes(cats.get(t.category_id) ?? 'unclassified')) continue
    prevExpenses.count += 1
    prevExpenses.amount += num(t.amount)
  }
  return { orderTaxes, previousPendingExpenses: prevExpenses, previousOpenOrders: prevOrders }
}
