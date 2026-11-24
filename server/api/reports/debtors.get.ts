import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import { assertValidDateRange, toNumber, qArr, paginate, sortFactor, normalizeReportStatus, roundMoney, todayKeyBRT, diffDayKeys } from '../../utils/report-helpers'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { enforceReportAccess } from '../../utils/license'
import type { ClientContactRecord, DebtorOrderRecord } from '../../types/reports'

interface InstallmentRecord {
  id?: string | null
  service_order_id?: string | null
  status?: string | null
  amount?: number | string | null
  due_date?: string | null
  payment_method?: string | null
  installment_number?: number | null
  kind?: string | null
}

interface ReceivedTransactionRecord {
  service_order_id?: string | null
  service_order_installment_id?: string | null
  amount?: number | string | null
}

interface PendingItem {
  type: 'order' | 'installment'
  id: string | null | undefined
  orderId: string | null | undefined
  orderNumber: string
  number: string
  amount: number
  dueDate: string | null
  paymentMethod: string | null
  orderStatus: string | null
  daysOverdue: number
  status: 'overdue' | 'current'
  // Só para parcelas: "Parcela 2/5", "Entrada" ou "Avulso" (aditivo; `number` segue igual).
  installmentLabel?: string | null
  // Só para item de OS: true quando a OS tem parcelas e este é o saldo além delas (não é "OS sem parcela").
  planResidual?: boolean
}

interface DebtorAggregate {
  clientId: string
  totalOwed: number
  pendingItems: PendingItem[]
  daysOverdue: number
  earliestDue: string | null
}

interface DebtorClientRow extends DebtorAggregate {
  client?: ClientContactRecord | null
  clientName: string
  phone: string | null
  email: string | null
  status: 'overdue' | 'current'
  overdueAmount: number
  currentAmount: number
  cancelledAmount: number
}

interface DebtorOrderRow {
  rowId: string
  orderId: string | null
  orderNumber: string | null
  clientId: string
  clientName: string
  phone: string | null
  email: string | null
  totalOwed: number
  pendingItems: PendingItem[]
  daysOverdue: number
  earliestDue: string | null
  status: 'overdue' | 'current'
  overdueAmount?: number
  currentAmount?: number
  cancelledAmount?: number
}

// "Hoje" do relatório: dia civil em Brasília ('YYYY-MM-DD'), independente do TZ do processo (BL-15).
function getReportToday(): string {
  return todayKeyBRT()
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.debtors', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'debtors')

  const query = getQuery(event)

  // 'custom' = visão por cliente ampla (vencidas e a vencer, OS sem parcela, status da OS livre); 'clients' = só parcelas vencidas.
  const viewMode: 'orders' | 'clients' | 'custom' = query.viewMode === 'orders' ? 'orders' : query.viewMode === 'custom' ? 'custom' : 'clients'
  const sortBy = ['client_name', 'total_owed', 'days_overdue', 'earliest_due', 'status', 'order_number', 'overdue_amount'].includes(query.sortBy as string) ? String(query.sortBy) : 'earliest_due'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))
  const searchTerm = String(query.searchTerm || '').trim().toLowerCase()
  const statusFilters = qArr(query.statusFilters as string | string[] | undefined)
  const paymentMethodFilters = qArr(query.paymentMethodFilters as string | string[] | undefined)
  const clientIds = qArr(query.clientIds as string | string[] | undefined)
  // Foco vindo dos cards de resumo (faixa de atraso ou "mais antigo"): só afeta a LISTA;
  // totais e resumo continuam sobre todas as parcelas em atraso.
  const focusRaw = String(query.focus || '')
  const focus = ['d1_30', 'd31_60', 'over60', 'oldest', 'current', 'overdue', 'launched', 'notLaunched'].includes(focusRaw) ? focusRaw : null
  const orderStatusFilters = qArr(query.orderStatusFilters as string | string[] | undefined)
  // Visão por OS = OS concluídas (concluída/faturada/entregue), como na Visão geral; o filtro de status só restringe dentro delas.
  const FINISHED_ORDER_STATUSES = ['completed', 'invoiced', 'delivered']
  const allowedOrderStatuses = viewMode === 'orders'
    ? (orderStatusFilters.length > 0 ? orderStatusFilters.filter(st => FINISHED_ORDER_STATUSES.includes(st)) : FINISHED_ORDER_STATUSES)
    : (orderStatusFilters.length > 0 ? orderStatusFilters : null)
  // BL-23: data invalida ou "de" > "ate" => 400.
  assertValidDateRange(query.dateFrom, query.dateTo)
  // Período como dias civis 'YYYY-MM-DD' (sem Date local); só `from` => dia único.
  const dateFromKey = dayKeyBRT(query.dateFrom as string)
  const dateToKey = dayKeyBRT((query.dateTo || query.dateFrom) as string)

  const [orders, installments, clients, receivedTransactions] = await Promise.all([
    fetchAllOrganizationRows<DebtorOrderRecord>(supabase, {
      table: 'service_orders',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'created_at' }
    }),
    fetchAllOrganizationRows<InstallmentRecord>(supabase, {
      table: 'service_order_installments',
      organizationId,
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<ClientContactRecord>(supabase, {
      table: 'clients',
      organizationId,
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<ReceivedTransactionRecord>(supabase, {
      table: 'financial_transactions',
      organizationId,
      eq: { type: 'income', status: 'paid' },
      nullColumns: ['deleted_at']
    })
  ])
  const clientsMap = new Map<string, ClientContactRecord>(clients.map(c => [String(c.id), c]))
  const ordersMap = new Map<string, DebtorOrderRecord>(orders.map(order => [String(order.id || ''), order]))

  // An installment can now be settled across more than one receipt
  // (partial payments) — what's still owed on it is its expected amount
  // minus everything already received against it, not the full amount.
  const receivedByInstallmentId = new Map<string, number>()
  for (const tx of receivedTransactions) {
    const installmentId = tx.service_order_installment_id ? String(tx.service_order_installment_id) : null
    if (!installmentId) continue
    receivedByInstallmentId.set(installmentId, (receivedByInstallmentId.get(installmentId) || 0) + toNumber(tx.amount, 0))
  }

  // Quantas parcelas regulares cada OS tem (para exibir "Parcela 2/5").
  const regularCountByOrderId = new Map<string, number>()
  for (const line of installments) {
    if (line.kind === 'down_payment' || line.kind === 'extra') continue
    const key = String(line.service_order_id || '')
    regularCountByOrderId.set(key, (regularCountByOrderId.get(key) || 0) + 1)
  }

  function installmentFullLabel(installment: InstallmentRecord) {
    if (installment.kind === 'down_payment') return 'Entrada'
    if (installment.kind === 'extra') return 'Avulso'
    const total = regularCountByOrderId.get(String(installment.service_order_id || '')) || 0
    const n = installment.installment_number || '?'
    return `Parcela ${n}/${Math.max(total, Number(n) || 0, 1)}`
  }

  function installmentLabel(installment: InstallmentRecord) {
    if (installment.kind === 'down_payment') return 'Entrada'
    if (installment.kind === 'extra') return 'Avulso'
    return `P${installment.installment_number || '?'}`
  }

  const today = getReportToday()

  const debtorsMap: Record<string, DebtorAggregate> = {}

  // Base do período: visão por cliente = vigência (vencimento da parcela/prazo da OS);
  // visão por OS = data de conclusão da OS (só OS concluídas; legado sem conclusão cai na entrada),
  // igual à Visão geral e ao relatório de Clientes. Atraso e Em atraso/Em dia seguem sempre o vencimento.
  function periodKeyForOrder(order: DebtorOrderRecord | undefined, dueKey: string) {
    if (viewMode !== 'orders') return dueKey
    return dayKeyBRT(order?.completion_date || order?.entry_date) || null
  }

  function getEligibleDueInfo(dueDate: string | null, order?: DebtorOrderRecord) {
    const dueKey = dayKeyBRT(dueDate)
    if (!dueKey) return null
    const periodKey = periodKeyForOrder(order, dueKey)
    if (!periodKey) return null
    if (dateFromKey && periodKey < dateFromKey) return null
    if (dateToKey && periodKey > dateToKey) return null

    const daysOverdue = Math.max(0, diffDayKeys(dueKey, today))
    const status = dueKey < today ? 'overdue' as const : 'current' as const
    return { daysOverdue, status }
  }

  function addPendingItem(clientId: string, rawItem: PendingItem) {
    const item: PendingItem = { ...rawItem, amount: roundMoney(rawItem.amount) }
    if (statusFilters.length > 0 && !statusFilters.includes(item.status)) return
    if (paymentMethodFilters.length > 0 && !paymentMethodFilters.includes(String(item.paymentMethod || 'no_payment'))) return

    if (!debtorsMap[clientId]) debtorsMap[clientId] = { clientId, totalOwed: 0, pendingItems: [], daysOverdue: 0, earliestDue: null }
    const debtor = debtorsMap[clientId]
    debtor.totalOwed = roundMoney(debtor.totalOwed + item.amount)
    if (item.daysOverdue > debtor.daysOverdue) debtor.daysOverdue = item.daysOverdue
    if (item.dueDate && (!debtor.earliestDue || item.dueDate < debtor.earliestDue)) debtor.earliestDue = item.dueDate
    debtor.pendingItems.push(item)
  }

  // BL-17 / D5 A: parcela cancelada nao e divida, mas aparece em total "cancelado" a parte
  // (por cliente, por OS e no resumo). Nao entra em totalOwed/totals.total.
  const cancelledByClient = new Map<string, number>()
  const cancelledByOrder = new Map<string, number>()
  let cancelledTotal = 0

  // Linhas ativas por OS (qualquer kind/status): descontadas do total, tenha ou não a flag is_installment.
  const installmentLinesByOrderId = new Map<string, number>()
  for (const line of installments) {
    const key = String(line?.service_order_id || '')
    installmentLinesByOrderId.set(key, (installmentLinesByOrderId.get(key) || 0) + toNumber(line?.amount, 0))
  }

  // Visão "Por pagamento" (clients): só parcelas lançadas e já vencidas. OS sem parcela (residual) e parcelas a vencer
  // não entram; elas ficam na visão "Por OS".
  const overdueInstallmentsOnly = viewMode === 'clients'

  // From service orders (unpaid; with a plan, only the residual not covered by its lines)
  for (const order of orders) {
    if (overdueInstallmentsOnly) break
    if (order?.status === 'cancelled' || order?.status === 'estimate') continue
    if (normalizeReportStatus(order?.payment_status) !== 'pending') continue
    if (allowedOrderStatuses && !allowedOrderStatuses.includes(String(order?.status || ''))) continue

    const clientId = String(order?.client_id || '')
    if (!clientId) continue

    const dueDate = order?.expected_payment_date || order?.entry_date || null
    const dueInfo = getEligibleDueInfo(dueDate, order)
    if (!dueInfo) continue

    // Linhas ativas (pagas ou pendentes) já são contadas: as pendentes entram abaixo, as pagas já foram recebidas.
    // Aqui entra só o residual não coberto por elas (total - soma das linhas); sem linhas, o total.
    let amount = toNumber(order?.total_amount, 0)
    if (installmentLinesByOrderId.has(String(order.id))) {
      amount = Number((amount - (installmentLinesByOrderId.get(String(order.id)) || 0)).toFixed(2))
      if (amount <= 0.01) continue
    }
    const hasPlan = installmentLinesByOrderId.has(String(order.id))
    addPendingItem(clientId, {
      type: 'order', planResidual: hasPlan, id: order.id, orderId: order.id, orderNumber: String(order?.number || '-'), number: String(order?.number || '-'), amount,
      dueDate, paymentMethod: order?.payment_method || null,
      orderStatus: order?.status || null, daysOverdue: dueInfo.daysOverdue,
      status: dueInfo.status
    })
  }

  // From installments — 'partial' is included now: an installment settled
  // across more than one receipt still owes the remainder.
  for (const installment of installments) {
    if (!['pending', 'overdue', 'partial'].includes(String(installment?.status || '').toLowerCase())) continue

    const order = ordersMap.get(String(installment?.service_order_id || ''))
    if (!order) continue
    if (order?.status === 'cancelled' || order?.status === 'estimate') continue
    if (allowedOrderStatuses && !allowedOrderStatuses.includes(String(order?.status || ''))) continue
    const clientId = String(order?.client_id || '')
    if (!clientId) continue

    const dueDate = installment?.due_date || null
    const dueInfo = getEligibleDueInfo(dueDate, order)
    if (!dueInfo) continue
    if (overdueInstallmentsOnly && dueInfo.status !== 'overdue') continue

    const received = installment.id ? (receivedByInstallmentId.get(String(installment.id)) || 0) : 0
    const amount = toNumber(installment?.amount, 0) - received
    if (amount <= 0.01) continue

    addPendingItem(clientId, {
      type: 'installment', id: installment.id, orderId: order.id, orderNumber: String(order?.number || '-'), number: `${order?.number || '-'} ${installmentLabel(installment)}`,
      amount, dueDate, paymentMethod: installment?.payment_method || null, installmentLabel: installmentFullLabel(installment),
      orderStatus: order?.status || null, daysOverdue: dueInfo.daysOverdue,
      status: dueInfo.status
    })
  }

  for (const installment of installments) {
    if (String(installment?.status || '').toLowerCase() !== 'cancelled') continue
    const order = ordersMap.get(String(installment?.service_order_id || ''))
    if (!order) continue
    if (order?.status === 'cancelled' || order?.status === 'estimate') continue
    if (allowedOrderStatuses && !allowedOrderStatuses.includes(String(order?.status || ''))) continue
    const clientId = String(order?.client_id || '')
    if (!clientId) continue
    if (clientIds.length > 0 && !clientIds.includes(clientId)) continue
    const dueInfo = getEligibleDueInfo(installment?.due_date || null, order)
    if (!dueInfo) continue
    if (statusFilters.length > 0 && !statusFilters.includes(dueInfo.status)) continue
    if (paymentMethodFilters.length > 0 && !paymentMethodFilters.includes(String(installment?.payment_method || 'no_payment'))) continue
    if (searchTerm) {
      const c = clientsMap.get(clientId)
      const hit = String(c?.name || 'Unknown').toLowerCase().includes(searchTerm)
        || (c?.phone && c.phone.toLowerCase().includes(searchTerm))
        || (c?.email && c.email.toLowerCase().includes(searchTerm))
      if (!hit) continue
    }
    const received = installment.id ? (receivedByInstallmentId.get(String(installment.id)) || 0) : 0
    const amount = roundMoney(toNumber(installment?.amount, 0) - received)
    if (amount <= 0.01) continue
    cancelledByClient.set(clientId, roundMoney((cancelledByClient.get(clientId) || 0) + amount))
    cancelledByOrder.set(String(order.id), roundMoney((cancelledByOrder.get(String(order.id)) || 0) + amount))
    cancelledTotal = roundMoney(cancelledTotal + amount)
  }

  let debtors: DebtorClientRow[] = Object.values(debtorsMap).map((debtor) => {
    const client = clientsMap.get(debtor.clientId)
    return {
      ...debtor,
      client,
      clientName: client?.name || 'Unknown',
      phone: client?.phone || null,
      email: client?.email || null,
      status: debtor.daysOverdue > 0 ? 'overdue' : 'current',
      overdueAmount: roundMoney(debtor.pendingItems.filter(i => i.status === 'overdue').reduce((s, i) => s + i.amount, 0)),
      currentAmount: roundMoney(debtor.pendingItems.filter(i => i.status === 'current').reduce((s, i) => s + i.amount, 0)),
      cancelledAmount: cancelledByClient.get(debtor.clientId) || 0
    }
  })

  const availableClients = debtors
    .map(d => ({ value: d.clientId, label: d.clientName }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))

  if (clientIds.length > 0) debtors = debtors.filter(d => clientIds.includes(d.clientId))
  if (searchTerm) {
    debtors = debtors.filter(d =>
      d.clientName.toLowerCase().includes(searchTerm)
      || (d.phone && d.phone.toLowerCase().includes(searchTerm))
      || (d.email && d.email.toLowerCase().includes(searchTerm))
    )
  }

  // Totais, faixas e resumo usam todos os devedores filtrados (antes do foco dos cards).
  const summaryDebtors = debtors
  const oldestDays = summaryDebtors.reduce((m, d) => Math.max(m, ...d.pendingItems.filter(i => i.status === 'overdue').map(i => i.daysOverdue), 0), 0)
  const ordersCountAll = new Set(summaryDebtors.flatMap(d => d.pendingItems.map(i => i.orderId || `${d.clientId}-${i.number}`))).size

  const inFocus = (item: PendingItem) => {
    if (!focus) return true
    if (focus === 'launched') return item.type === 'installment'
    if (focus === 'notLaunched') return item.type === 'order' && !item.planResidual
    if (focus === 'current') return item.status === 'current'
    if (item.status !== 'overdue') return false
    if (focus === 'overdue') return true
    const days = item.daysOverdue
    if (focus === 'd1_30') return days >= 1 && days <= 30
    if (focus === 'd31_60') return days >= 31 && days <= 60
    if (focus === 'over60') return days > 60
    return days === oldestDays
  }
  if (focus) {
    debtors = debtors.flatMap((d) => {
      const items = d.pendingItems.filter(inFocus)
      if (items.length === 0) return []
      const overdueAmount = roundMoney(items.filter(i => i.status === 'overdue').reduce((sum, i) => sum + i.amount, 0))
      const currentAmount = roundMoney(items.filter(i => i.status === 'current').reduce((sum, i) => sum + i.amount, 0))
      const daysOverdue = Math.max(...items.map(i => i.daysOverdue))
      const dues = items.map(i => i.dueDate).filter((x): x is string => Boolean(x)).sort()
      return [{ ...d, pendingItems: items, totalOwed: roundMoney(overdueAmount + currentAmount), overdueAmount, currentAmount, daysOverdue, earliestDue: dues[0] ?? null, status: daysOverdue > 0 ? 'overdue' as const : 'current' as const }]
    })
  }

  const factor = sortFactor(sortOrder)
  debtors.sort((a, b) => {
    if (sortBy === 'total_owed') return (a.totalOwed - b.totalOwed) * factor
    if (sortBy === 'days_overdue') return (a.daysOverdue - b.daysOverdue) * factor
    if (sortBy === 'overdue_amount') return (a.overdueAmount - b.overdueAmount) * factor
    if (sortBy === 'earliest_due') return String(a.earliestDue || '').localeCompare(String(b.earliestDue || '')) * factor
    if (sortBy === 'status') return String(a.status).localeCompare(String(b.status)) * factor
    return a.clientName.localeCompare(b.clientName, 'pt-BR', { sensitivity: 'base' }) * factor
  })

  const orderRowsMap = new Map<string, DebtorOrderRow>()

  for (const debtor of debtors) {
    for (const item of debtor.pendingItems) {
      const baseOrderId = item.orderId ? String(item.orderId) : `${debtor.clientId}-${item.number}`
      const orderNumber = item.orderNumber || null
      const existing = orderRowsMap.get(baseOrderId)

      if (!existing) {
        orderRowsMap.set(baseOrderId, {
          rowId: baseOrderId,
          orderId: item.orderId ? String(item.orderId) : null,
          orderNumber,
          clientId: debtor.clientId,
          clientName: debtor.clientName,
          phone: debtor.phone,
          email: debtor.email,
          totalOwed: item.amount,
          pendingItems: [item],
          daysOverdue: item.daysOverdue,
          earliestDue: item.dueDate,
          status: item.daysOverdue > 0 ? 'overdue' : 'current'
        })
        continue
      }

      existing.totalOwed = roundMoney(existing.totalOwed + item.amount)
      existing.pendingItems.push(item)
      if (item.daysOverdue > existing.daysOverdue) existing.daysOverdue = item.daysOverdue
      if (item.dueDate && (!existing.earliestDue || item.dueDate < existing.earliestDue)) existing.earliestDue = item.dueDate
      if (existing.status !== 'overdue' && item.daysOverdue > 0) existing.status = 'overdue'
    }
  }

  const orderRows = Array.from(orderRowsMap.values())
  const amountByStatus = (items: PendingItem[], status: 'overdue' | 'current') =>
    roundMoney(items.filter(item => item.status === status).reduce((s, item) => s + item.amount, 0))
  for (const row of orderRows) {
    row.overdueAmount = amountByStatus(row.pendingItems, 'overdue')
    row.currentAmount = amountByStatus(row.pendingItems, 'current')
    row.cancelledAmount = row.orderId ? (cancelledByOrder.get(row.orderId) || 0) : 0
  }

  orderRows.sort((a, b) => {
    if (sortBy === 'order_number') return String(a.orderNumber || '').localeCompare(String(b.orderNumber || ''), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'total_owed') return (a.totalOwed - b.totalOwed) * factor
    if (sortBy === 'days_overdue') return (a.daysOverdue - b.daysOverdue) * factor
    if (sortBy === 'overdue_amount') return ((a.overdueAmount ?? 0) - (b.overdueAmount ?? 0)) * factor
    if (sortBy === 'earliest_due') return String(a.earliestDue || '').localeCompare(String(b.earliestDue || '')) * factor
    if (sortBy === 'status') return String(a.status).localeCompare(String(b.status), 'pt-BR', { sensitivity: 'base' }) * factor
    return a.clientName.localeCompare(b.clientName, 'pt-BR', { sensitivity: 'base' }) * factor
  })

  // BL-12: vencido/em dia por PARCELA (item), não pelo pior item do cliente.
  const sumByStatus = (status: 'overdue' | 'current') => summaryDebtors
    .flatMap(d => d.pendingItems)
    .filter(item => item.status === status)
    .reduce((s, item) => s + item.amount, 0)
  const overdueTotal = roundMoney(sumByStatus('overdue'))
  const currentTotal = roundMoney(sumByStatus('current'))
  const totals = {
    total: roundMoney(overdueTotal + currentTotal),
    overdue: overdueTotal,
    current: currentTotal,
    // BL-17 / D5 A: informativo, fora de total/overdue/current.
    cancelled: cancelledTotal
  }

  // Resumo aditivo (não altera totals/counts). Mesmos itens de `totals`, então a soma das faixas
  // bate com totals.overdue; qualquer diferença de centavo é absorvida na faixa 91+.
  const allItems = summaryDebtors.flatMap(d => d.pendingItems)
  const ageBuckets = {
    d1_30: { amount: 0, count: 0 },
    d31_60: { amount: 0, count: 0 },
    d61_90: { amount: 0, count: 0 },
    d90plus: { amount: 0, count: 0 }
  }
  let oldestOverdueDays = 0
  for (const item of allItems) {
    if (item.status !== 'overdue') continue
    const days = item.daysOverdue
    const bucket = days <= 30 ? ageBuckets.d1_30 : days <= 60 ? ageBuckets.d31_60 : days <= 90 ? ageBuckets.d61_90 : ageBuckets.d90plus
    bucket.amount += item.amount
    bucket.count += 1
    if (days > oldestOverdueDays) oldestOverdueDays = days
  }
  for (const bucket of Object.values(ageBuckets)) bucket.amount = roundMoney(bucket.amount)
  const bucketsSum = roundMoney(ageBuckets.d1_30.amount + ageBuckets.d31_60.amount + ageBuckets.d61_90.amount + ageBuckets.d90plus.amount)
  if (bucketsSum !== overdueTotal) ageBuckets.d90plus.amount = roundMoney(ageBuckets.d90plus.amount + (overdueTotal - bucketsSum))

  // Maior devedor = cliente com o maior valor EM ATRASO (sem atraso => null). totalOwed segue no contrato.
  let topDebtor: { clientId: string, clientName: string, totalOwed: number, overdueAmount: number } | null = null
  for (const d of summaryDebtors) {
    if (d.overdueAmount <= 0) continue
    if (!topDebtor || d.overdueAmount > topDebtor.overdueAmount) topDebtor = { clientId: d.clientId, clientName: d.clientName, totalOwed: d.totalOwed, overdueAmount: d.overdueAmount }
  }
  // Lançado = parcelas já lançadas (service_order_installments); não lançado = OS concluída SEM parcela.
  const emptyKind = () => ({ amount: 0, count: 0, overdue: 0, current: 0 })
  const byKind = {
    launched: emptyKind(),
    notLaunched: emptyKind(),
    // Saldo de OS que tem parcelas mas não cobrem o total: segue nos totais, fora dos dois cards.
    planResidual: emptyKind()
  }
  for (const item of allItems) {
    const kind = item.type === 'installment' ? byKind.launched : item.planResidual ? byKind.planResidual : byKind.notLaunched
    kind.amount += item.amount
    kind.count += 1
    if (item.status === 'overdue') kind.overdue += item.amount
    else kind.current += item.amount
  }
  for (const kind of Object.values(byKind)) {
    kind.amount = roundMoney(kind.amount)
    kind.overdue = roundMoney(kind.overdue)
    kind.current = roundMoney(kind.current)
  }

  // Recebido das OS concluídas no período (visão por conclusão), com a MESMA regra do "Já recebido" da Visão geral
  // (RPC report_overview_payments): recebimentos ligados à OS direto ou pela parcela; OS com payment_status 'paid'
  // conta o total (legado sem transação); nunca acima do total da OS. Tenham ou não pendência hoje.
  // Respeita cliente, busca e status da OS; a forma de pagamento não se aplica. Sem filtro de cliente/busca, OS sem cliente entram (como na Visão geral).
  const received = { amount: 0, count: 0, orders: 0 }
  if (viewMode === 'orders') {
    const orderIdByInstallmentId = new Map<string, string>()
    for (const line of installments) {
      if (line.id && line.service_order_id) orderIdByInstallmentId.set(String(line.id), String(line.service_order_id))
    }
    const receivedByOrderId = new Map<string, number>()
    for (const tx of receivedTransactions) {
      const orderId = tx.service_order_id
        ? String(tx.service_order_id)
        : (tx.service_order_installment_id ? orderIdByInstallmentId.get(String(tx.service_order_installment_id)) : undefined)
      if (!orderId) continue
      receivedByOrderId.set(orderId, (receivedByOrderId.get(orderId) || 0) + toNumber(tx.amount, 0))
    }
    for (const order of orders) {
      if (order?.status === 'cancelled' || order?.status === 'estimate') continue
      if (allowedOrderStatuses && !allowedOrderStatuses.includes(String(order?.status || ''))) continue
      const clientId = String(order?.client_id || '')
      if (clientIds.length > 0 && !clientIds.includes(clientId)) continue
      const periodKey = dayKeyBRT(order?.completion_date || order?.entry_date)
      if (!periodKey) continue
      if (dateFromKey && periodKey < dateFromKey) continue
      if (dateToKey && periodKey > dateToKey) continue
      if (searchTerm) {
        const c = clientsMap.get(clientId)
        const hit = String(c?.name || 'Unknown').toLowerCase().includes(searchTerm)
          || (c?.phone && c.phone.toLowerCase().includes(searchTerm))
          || (c?.email && c.email.toLowerCase().includes(searchTerm))
        if (!hit) continue
      }
      received.orders += 1
      const orderTotal = toNumber(order?.total_amount, 0)
      const isPaidOrder = String(order?.payment_status || '').trim().toLowerCase() === 'paid'
      const value = isPaidOrder ? orderTotal : Math.min(orderTotal, receivedByOrderId.get(String(order.id)) || 0)
      if (value > 0) {
        received.amount += value
        received.count += 1
      }
    }
    received.amount = roundMoney(received.amount)
  }
  const summary = { overdueByAge: ageBuckets, topDebtor, oldestOverdueDays, byKind, received }

  const sourceItems = viewMode === 'orders' ? orderRows : debtors
  const { data: paginatedItems, pagination } = paginate(sourceItems, page, pageSize)

  return {
    data: {
      debtorsReport: {
        filters: { availableClients },
        items: viewMode !== 'orders' ? (paginatedItems as DebtorClientRow[]) : [],
        orderItems: viewMode === 'orders' ? (paginatedItems as DebtorOrderRow[]) : [],
        totals,
        summary,
        counts: { clients: summaryDebtors.length, orders: ordersCountAll },
        pagination,
        sort: { sortBy, sortOrder }
      }
    }
  }
})
