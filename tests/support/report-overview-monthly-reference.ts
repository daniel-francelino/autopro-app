// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_overview_monthly` (migration 122).
// Serve ao Supabase falso dos testes L2; o banco real executa o SQL (validado contra o Postgres local).
type Row = Record<string, any>

const COMPLETED = ['completed', 'invoiced', 'delivered']
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const monthOf = (day: string) => `${day.slice(0, 7)}-01`

export function reportOverviewMonthlyReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string, p_excluded_groups?: string[] }) {
  const org = args.p_organization_id
  const excluded = args.p_excluded_groups ?? []
  const inRange = (day: string | null) => !!day && day >= args.p_from && day <= args.p_to
  const out: Record<string, { revenue: number, cost: number }> = {}
  const bucket = (month: string) => (out[month] ??= { revenue: 0, cost: 0 })

  for (const o of tables.service_orders ?? []) {
    if (o.organization_id !== org || o.deleted_at != null || !COMPLETED.includes(o.status)) continue
    const raw = o.completion_date ?? o.entry_date
    const day = raw ? String(raw).slice(0, 10) : null
    if (!inRange(day)) continue
    const b = bucket(monthOf(day!))
    b.revenue += num(o.total_amount)
    b.cost += num(o.total_cost_amount)
  }
  for (const t of tables.financial_transactions ?? []) {
    if (t.organization_id !== org || t.deleted_at != null || t.type !== 'expense') continue
    if (String(t.status ?? '').trim().toLowerCase() !== 'paid') continue
    const raw = t.payment_date ?? t.due_date
    const day = raw ? String(raw).slice(0, 10) : null
    if (!inRange(day)) continue
    const group = (tables.financial_categories ?? []).find(c => c.id === t.category_id)?.expense_group ?? 'unclassified'
    if (excluded.includes(group)) continue
    bucket(monthOf(day!)).cost += num(t.amount)
  }
  return out
}
