// Implementação de REFERÊNCIA (em memória) da RPC SQL `report_customers` (migration 118).
// Serve ao Supabase falso dos testes L2; o banco real executa o SQL (validado contra o Postgres local).
import { dayKeyBRT } from '../../lib/utils/brazil-time'

type Row = Record<string, any>

const COMPLETED = ['completed', 'invoiced', 'delivered']
const ESTIMATED = ['open', 'in_progress', 'waiting_for_part']
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const normPayment = (v: unknown): 'paid' | 'cancelled' | 'pending' => {
  const s = String(v ?? '').trim().toLowerCase()
  return s === 'paid' ? 'paid' : s === 'cancelled' ? 'cancelled' : 'pending'
}

export function reportCustomersReference(tables: Record<string, Row[]>, args: {
  p_organization_id: string
  p_from?: string | null
  p_to?: string | null
  p_order_statuses?: string[]
  p_payment_statuses?: string[]
  p_client_id?: string | null
}) {
  const org = args.p_organization_id
  const statuses = args.p_order_statuses ?? []
  const payments = args.p_payment_statuses ?? []
  const from = args.p_from ?? null
  const to = args.p_to ?? null
  const clientId = args.p_client_id ?? null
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

  // Data de competência: conclusão (fallback entry_date no legado) nas finalizadas; entrada nas em andamento.
  const refDate = (o: Row): string | null => dayKeyBRT(COMPLETED.includes(o.status) ? (o.completion_date ?? o.entry_date) : o.entry_date)
  const orders = (tables.service_orders ?? []).filter(o =>
    live(o) && o.client_id != null
    && [...COMPLETED, ...ESTIMATED].includes(o.status)
    && (!clientId || o.client_id === clientId)
    && (statuses.length === 0 || statuses.includes(o.status))
    && (payments.length === 0 || payments.includes(normPayment(o.payment_status)))
    && (!from || (!!refDate(o) && refDate(o)! >= from))
    && (!to || (!!refDate(o) && refDate(o)! <= to)))
  const withPaid = orders.map((o) => {
    const total = num(o.total_amount)
    const paid = normPayment(o.payment_status) === 'paid' ? total : Math.min(total, received.get(String(o.id)) ?? 0)
    return { o, total, paid, completed: COMPLETED.includes(o.status) }
  })

  // Histórico do cliente (migration 119): ignora período e filtros; só respeita organização, base de status e p_client_id.
  const history = new Map<string, { lastVisitAll: string | null, firstOrderDate: string | null }>()
  for (const o of (tables.service_orders ?? [])) {
    if (!live(o) || o.client_id == null || ![...COMPLETED, ...ESTIMATED].includes(o.status)) continue
    if (clientId && o.client_id !== clientId) continue
    const day = refDate(o)
    if (!day) continue
    const h = history.get(String(o.client_id)) ?? { lastVisitAll: null, firstOrderDate: null }
    if (COMPLETED.includes(o.status) && (!h.lastVisitAll || day > h.lastVisitAll)) h.lastVisitAll = day
    if (!h.firstOrderDate || day < h.firstOrderDate) h.firstOrderDate = day
    history.set(String(o.client_id), h)
  }

  const byClient = new Map<string, typeof withPaid>()
  for (const r of withPaid) byClient.set(String(r.o.client_id), [...(byClient.get(String(r.o.client_id)) ?? []), r])
  const clients = [...byClient.entries()].map(([id, rows]) => {
    const done = rows.filter(r => r.completed)
    const est = rows.filter(r => !r.completed)
    const client = (tables.clients ?? []).find(c => live(c) && String(c.id) === id)
    return {
      id,
      name: client?.name ?? null,
      totalSpent: done.reduce((s, r) => s + r.total, 0),
      estimatedRevenue: est.reduce((s, r) => s + r.total, 0),
      totalPaid: done.reduce((s, r) => s + r.paid, 0),
      totalOrders: done.length,
      estimatedOrders: est.length,
      lastVisit: rows.map(r => refDate(r.o)!).sort().at(-1) ?? null,
      lastVisitAll: history.get(id)?.lastVisitAll ?? null,
      firstOrderDate: history.get(id)?.firstOrderDate ?? null
    }
  })

  const detail = clientId
    ? withPaid
        .map(r => ({ id: r.o.id, number: r.o.number, entry_date: r.o.entry_date, completion_date: r.o.completion_date ?? null, ref_date: refDate(r.o), status: r.o.status, payment_status: r.o.payment_status, total_amount: r.total, amount_paid: r.paid }))
        .sort((a, b) => String(b.ref_date).localeCompare(String(a.ref_date)) || String(b.number).localeCompare(String(a.number)))
    : []
  return { clients, orders: detail }
}
