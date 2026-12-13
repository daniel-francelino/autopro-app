// Implementação de REFERÊNCIA (em memória) das RPCs SQL `report_commissions` e `report_commission_base` (migration 121).
// Serve ao Supabase falso dos testes L2; o banco real executa o SQL (validado contra o Postgres local).
// Migration 127: vigência efetiva = COALESCE(due_date, reference_date); item.due_date = vigência efetiva (+ due_date_is_stored);
// 'due'/'generation' filtram e ordenam por ela; "+45 dias" (pendingOverdue / pendingCompletedOverdue) mede a vigência.
// A lógica é o algoritmo original do endpoint /api/reports/commissions (antes de ir para o banco).
import { dayKeyBRT } from '../../lib/utils/brazil-time'
import { isOldCommissionReference } from '../../lib/utils/commission-aging'
import { commissionEffectiveDue, commissionOrderDay, commissionSortDate, matchesCommissionDateField, type CommissionDateField } from '../../server/utils/commission-date-filter'
import { matchesPaymentMethodFilter, normalizeReportStatus, paginate, roundMoney, sortFactor } from '../../server/utils/report-helpers'

type Row = Record<string, any>

const CALCULABLE = ['completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part']
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const toLocalDate = (key: string | null | undefined, endOfDay = false): Date | null => {
  if (!key) return null
  const [y, m, d] = key.split('-').map(Number)
  return endOfDay ? new Date(y!, m! - 1, d!, 23, 59, 59, 999) : new Date(y!, m! - 1, d!)
}

export function reportCommissionsReference(tables: Record<string, Row[]>, args: Record<string, any>) {
  const org = args.p_organization_id as string
  const dateField = (args.p_date_field ?? 'completion') as CommissionDateField
  const employeeIds: string[] = args.p_employee_ids ?? []
  const statuses: string[] = args.p_statuses ?? []
  const recordTypes: string[] = args.p_record_types ?? []
  const orderStatuses: string[] = args.p_order_statuses ?? []
  const paymentStatuses: string[] = args.p_payment_statuses ?? []
  const paymentMethods: string[] = args.p_payment_methods ?? []
  const search: string = args.p_search ?? ''
  const sortBy: string = args.p_sort_by ?? 'date'
  const sortOrder: 'asc' | 'desc' = args.p_sort_order === 'asc' ? 'asc' : 'desc'
  const live = (r: Row) => r.organization_id === org && r.deleted_at == null

  const employeesMap = new Map<string, Row>((tables.employees ?? []).filter(live).map(e => [String(e.id), e]))
  const ordersMap = new Map<string, Row>((tables.service_orders ?? []).filter(live).map(o => [String(o.id), o]))
  const records = (tables.employee_financial_records ?? []).filter(live)
  const range = { dateFrom: toLocalDate(args.p_from), dateTo: toLocalDate(args.p_to, true) }

  const filtered = records.filter((record) => {
    const order = record.service_order_id ? ordersMap.get(String(record.service_order_id)) : null
    if (!matchesCommissionDateField(record, order, dateField, range)) return false
    if (employeeIds.length > 0 && !employeeIds.includes(String(record.employee_id || ''))) return false
    if (paymentStatuses.length > 0 && !paymentStatuses.includes(normalizeReportStatus(order?.payment_status))) return false
    if (statuses.length > 0 && !statuses.includes(normalizeReportStatus(record.status))) return false
    if (orderStatuses.length > 0) {
      const orderStatus = String(order?.status || '')
      if (!orderStatus || !orderStatuses.includes(orderStatus)) return false
    }
    if (paymentMethods.length > 0 && !matchesPaymentMethodFilter(paymentMethods, order?.payment_method)) return false
    if (recordTypes.length > 0 && !recordTypes.includes(String(record.record_type || ''))) return false
    if (search) {
      const name = String(employeesMap.get(String(record.employee_id || ''))?.name || '').toLowerCase()
      if (!name.includes(search)) return false
    }
    return true
  }).map(record => ({ ...record, status: normalizeReportStatus(record.status) }))

  const period = filtered
  const commissionOnly = period.filter(r => String(r.record_type || '') === 'commission')
  const sumOf = (rows: Row[]) => rows.reduce((s, r) => s + num(r.amount), 0)
  const paid = commissionOnly.filter(r => r.status === 'paid')
  const pending = commissionOnly.filter(r => r.status === 'pending')
  const overdue = pending.filter(r => isOldCommissionReference(commissionEffectiveDue(r)))
  const isCompleted = (r: Row) => ['completed', 'invoiced', 'delivered'].includes(String(ordersMap.get(String(r.service_order_id || ''))?.status ?? ''))
  const pendingCompleted = pending.filter(isCompleted)
  const overdueCompleted = overdue.filter(isCompleted)

  const byName: Record<string, { name: string, total: number, paid: number, pending: number, pendingCompleted: number }> = {}
  for (const r of commissionOnly) {
    const name = String(employeesMap.get(String(r.employee_id || ''))?.name || 'Unknown')
    byName[name] ??= { name, total: 0, paid: 0, pending: 0, pendingCompleted: 0 }
    if (r.status === 'paid') { byName[name]!.paid += num(r.amount); byName[name]!.total += num(r.amount) } else if (r.status === 'pending') { byName[name]!.pending += num(r.amount); byName[name]!.total += num(r.amount); if (isCompleted(r)) byName[name]!.pendingCompleted += num(r.amount) }
  }
  const byEmployee = Object.values(byName)
    .map(e => ({ name: e.name, total: roundMoney(e.total), paid: roundMoney(e.paid), pending: roundMoney(e.pending), pendingCompleted: roundMoney(e.pendingCompleted) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))

  const enriched = filtered.map((record) => {
    const order = record.service_order_id ? ordersMap.get(String(record.service_order_id)) : null
    return {
      ...record,
      due_date: commissionEffectiveDue(record),
      due_date_is_stored: record.due_date != null,
      employee_name: String(employeesMap.get(String(record.employee_id || ''))?.name || 'Unknown'),
      order_number: order?.number || 'N/A',
      order_status: order?.status || null,
      order_payment_status: order?.payment_status ? normalizeReportStatus(order.payment_status) : null,
      order_client_name: order?.client_name || null,
      order_entry_date: order?.entry_date || null,
      order_completion_date: order?.completion_date || null,
      order_total_amount: num(order?.total_amount)
    }
  })

  const factor = sortFactor(sortOrder)
  enriched.sort((a, b) => {
    if (sortBy === 'employee') return String(a.employee_name).localeCompare(String(b.employee_name), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'order') return String(a.order_number).localeCompare(String(b.order_number), 'pt-BR', { sensitivity: 'base', numeric: true }) * factor
    if (sortBy === 'amount') return (num(a.amount) - num(b.amount)) * factor
    if (sortBy === 'status') return String(a.status).localeCompare(String(b.status), 'pt-BR', { sensitivity: 'base' }) * factor
    return commissionSortDate(a, dateField).localeCompare(commissionSortDate(b, dateField)) * factor
  })
  const { data: items, pagination } = paginate(enriched, Math.max(1, args.p_page ?? 1), Math.max(1, args.p_page_size ?? 10))

  return {
    items,
    pagination,
    summary: {
      paid: roundMoney(sumOf(paid)),
      pending: roundMoney(sumOf(pending)),
      paidCount: paid.length,
      pendingCount: pending.length,
      pendingCompleted: roundMoney(sumOf(pendingCompleted)),
      pendingCompletedCount: pendingCompleted.length,
      pendingCompletedOverdue: { count: overdueCompleted.length, total: roundMoney(sumOf(overdueCompleted)) },
      count: period.length,
      pendingOverdue: { count: overdue.length, total: roundMoney(sumOf(overdue)) },
      employeeCount: byEmployee.length,
      employeeCountWithCommission: byEmployee.filter(e => e.total > 0).length
    },
    byEmployee
  }
}

export function reportCommissionBaseReference(tables: Record<string, Row[]>, args: { p_organization_id: string, p_from: string, p_to: string, p_order_statuses?: string[] }) {
  const org = args.p_organization_id
  const orderStatuses = args.p_order_statuses ?? []
  const live = (r: Row) => r.organization_id === org && r.deleted_at == null

  const periodOrderIds = new Set(
    (tables.service_orders ?? []).filter((o) => {
      if (!live(o) || !CALCULABLE.includes(o.status)) return false
      if (orderStatuses.length > 0 && !orderStatuses.includes(o.status)) return false
      const day = commissionOrderDay(o)
      return !!day && day >= args.p_from && day <= args.p_to
    }).map(o => String(o.id))
  )
  const recs = (tables.employee_financial_records ?? []).filter(r => live(r) && r.record_type === 'commission')
    .map(r => ({ ...r, norm: normalizeReportStatus(r.status) }))

  const paidInPeriod = recs.filter((r) => {
    if (r.norm !== 'paid') return false
    const day = r.payment_date ? dayKeyBRT(String(r.payment_date)) : null
    return !!day && day >= args.p_from && day <= args.p_to
  })
  const pendingInPeriod = recs.filter(r => r.norm === 'pending' && periodOrderIds.has(String(r.service_order_id || '')))
  const launched = new Map<string, { orderId: string, employeeId: string, amount: number, pending: number }>()
  for (const r of recs) {
    if (r.norm === 'cancelled' || !periodOrderIds.has(String(r.service_order_id || ''))) continue
    const key = `${r.service_order_id}|${r.employee_id}`
    const cur = launched.get(key) ?? { orderId: String(r.service_order_id), employeeId: String(r.employee_id), amount: 0, pending: 0 }
    cur.amount += num(r.amount)
    if (r.norm === 'pending') cur.pending += num(r.amount)
    launched.set(key, cur)
  }
  const sum = (rows: Row[]) => rows.reduce((s, r) => s + num(r.amount), 0)
  const installments = (tables.service_order_installments ?? []).filter(i => live(i))
  const orderStates = [...periodOrderIds].map((id) => {
    const order = (tables.service_orders ?? []).find(o => String(o.id) === id)!
    const mine = installments.filter(i => String(i.service_order_id) === id)
    return {
      orderId: id,
      mode: order.commission_release_mode ?? 'proportional',
      total: num(order.total_amount),
      received: mine.filter(i => i.status === 'paid').reduce((s, i) => s + num(i.amount), 0),
      hasPlan: mine.some(i => i.kind === 'installment')
    }
  })
  return {
    orderStates,
    paid: sum(paidInPeriod),
    paidCount: paidInPeriod.length,
    pending: sum(pendingInPeriod),
    pendingCount: pendingInPeriod.length,
    orderIds: [...periodOrderIds],
    launched: [...launched.values()]
  }
}
