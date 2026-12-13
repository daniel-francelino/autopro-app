// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_overview_payments` (migration 120).
// Serve ao Supabase falso dos testes L2; o banco real executa o SQL (validado contra o Postgres local).
import { dayKeyBRT } from '../../lib/utils/brazil-time'

type Row = Record<string, any>

const COMPLETED = ['completed', 'invoiced', 'delivered']
const ESTIMATED = ['open', 'in_progress', 'waiting_for_part']
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function reportOverviewPaymentsReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string }) {
  const org = args.p_organization_id
  const live = (r: Row) => r.organization_id === org && r.deleted_at == null

  const installmentOrder = new Map<string, string>()
  for (const i of (tables.service_order_installments ?? []).filter(live)) installmentOrder.set(String(i.id), String(i.service_order_id))
  const received = new Map<string, number>()
  for (const t of (tables.financial_transactions ?? []).filter(live)) {
    if (t.type !== 'income' || t.status !== 'paid') continue
    const orderId = t.service_order_id ?? installmentOrder.get(String(t.service_order_installment_id ?? ''))
    if (!orderId) continue
    received.set(String(orderId), (received.get(String(orderId)) ?? 0) + num(t.amount))
  }

  const rows = (tables.service_orders ?? [])
    .filter((o) => {
      const day = dayKeyBRT(COMPLETED.includes(o.status) ? (o.completion_date ?? o.entry_date) : o.entry_date)
      return live(o) && !!day && day >= args.p_from && day <= args.p_to && [...COMPLETED, ...ESTIMATED].includes(o.status)
    })
    .map((o) => {
      const total = num(o.total_amount)
      const isPaid = String(o.payment_status ?? '').trim().toLowerCase() === 'paid'
      const paid = isPaid ? total : Math.min(total, received.get(String(o.id)) ?? 0)
      return { total, paid, completed: COMPLETED.includes(o.status) }
    })
  const done = rows.filter(r => r.completed)
  const open = rows.filter(r => !r.completed)
  const sum = (list: typeof rows, f: (r: (typeof rows)[number]) => number) => list.reduce((s, r) => s + f(r), 0)
  return {
    receivedCompleted: sum(done, r => r.paid),
    pendingCompleted: sum(done, r => r.total - r.paid),
    ordersPaid: done.filter(r => r.paid >= r.total).length,
    ordersPartial: done.filter(r => r.paid > 0 && r.paid < r.total).length,
    ordersUnpaid: done.filter(r => r.paid === 0 && r.total > 0).length,
    advancesInProgress: sum(open, r => r.paid),
    advanceOrders: open.filter(r => r.paid > 0).length
  }
}
