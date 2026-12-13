// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_annual_monthly` (migration 128).
// Serve ao Supabase falso dos testes: mesma semântica do SQL (e de report_overview 117 / report_overview_monthly 122).
// Esta referência NÃO foi conferida contra um Postgres real (a migration não foi aplicada em nenhum banco).
import { categoryCountsInResult } from '../../lib/utils/expense-groups'

type Row = Record<string, any>

const COMPLETED = ['completed', 'invoiced', 'delivered']
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const monthOf = (day: string) => `${day.slice(0, 7)}-01`

interface Bucket { revenue: number, items_cost: number, commissions_paid: number, paid_expenses_in_result: number, order_count: number, orders_without_completion_date: number }

export function reportAnnualMonthlyReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_year: number, p_excluded_groups?: string[] }) {
  const org = args.p_organization_id
  const from = `${args.p_year}-01-01`
  const to = `${args.p_year}-12-31`
  const inRange = (day: string | null) => !!day && day >= from && day <= to
  const out: Record<string, Bucket> = {}
  const bucket = (month: string) => (out[month] ??= { revenue: 0, items_cost: 0, commissions_paid: 0, paid_expenses_in_result: 0, order_count: 0, orders_without_completion_date: 0 })

  for (const o of tables.service_orders ?? []) {
    if (o.organization_id !== org || o.deleted_at != null || !COMPLETED.includes(o.status)) continue
    const raw = o.completion_date ?? o.entry_date
    const day = raw ? String(raw).slice(0, 10) : null
    if (!inRange(day)) continue
    const b = bucket(monthOf(day!))
    b.revenue += num(o.total_amount)
    b.items_cost += num(o.total_cost_amount)
    b.order_count += 1
    if (o.completion_date == null) b.orders_without_completion_date += 1
  }
  for (const t of tables.financial_transactions ?? []) {
    if (t.organization_id !== org || t.deleted_at != null || t.type !== 'expense') continue
    if (String(t.status ?? '').trim().toLowerCase() !== 'paid') continue
    const raw = t.payment_date ?? t.due_date
    const day = raw ? String(raw).slice(0, 10) : null
    if (!inRange(day)) continue
    if (!categoryCountsInResult((tables.financial_categories ?? []).find(c => c.id === t.category_id))) continue
    const group = (tables.financial_categories ?? []).find(c => c.id === t.category_id)?.expense_group ?? 'unclassified'
    const b = bucket(monthOf(day!))
    b.paid_expenses_in_result += num(t.amount)
    const isCommission = group === 'personnel' && (tables.employee_financial_records ?? []).some(r =>
      r.financial_transaction_id === t.id && r.organization_id === org && r.deleted_at == null && r.record_type === 'commission')
    if (isCommission) b.commissions_paid += num(t.amount)
  }
  return out
}
