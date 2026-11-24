// Shared computation for the Employees report (server/api/reports/employees.get.ts
// and server/api/reports/export-employees.post.ts): orders worked, commissions and
// sold items for a single employee, over a date range. Reuses the same filter
// semantics as /api/reports/commissions (order status/payment status/payment method
// filter which orders count; commission status/record type filter only the
// commission records), scoped to exactly one employee at a time.

import { fetchAllOrganizationRows } from './supabase-pagination'
import type { SupabaseClientLike } from './supabase-pagination'
import { normalizeReportStatus, normalizeId, roundMoney, toNumber, matchesPaymentMethodFilter } from './report-helpers'
import { dayKeyBRT } from '../../lib/utils/brazil-time'
import type { ClientNameRecord, EmployeeNameRecord, EmployeeReportOrderRecord } from '../types/reports'
import {
  normalizeNumber,
  isCommissionRecord,
  buildCommissionTotalsByOrderEmployeeMap,
  buildOrdersWithPersistedCommissionSet,
  getResponsibles,
  getItemResponsiblesFromCommissions,
  computeOrderItemCommissionMap
} from './sales-item-commissions'

interface CategoryRecord {
  id: string
  name?: string | null
}

// Q1/Q2: o relatório conta só OS finalizadas, pela data de conclusão (fallback na entrada),
// igual à Visão geral e à Visão 2 de Comissões. Cancelada, orçamento e em andamento ficam fora.
export const EMPLOYEE_REPORT_STATUSES = ['completed', 'invoiced', 'delivered'] as const

// Views do relatório: 'completed' = base pela conclusão da OS, só finalizadas (padrão);
// 'custom' = base pela entrada da OS, status livre (sem filtro = todos), como antes de 2026-11-24.
export type EmployeeReportViewMode = 'completed' | 'custom'

export function normalizeEmployeeViewMode(value: unknown): EmployeeReportViewMode {
  return value === 'custom' ? 'custom' : 'completed'
}

type OrderPaymentStatus = 'paid' | 'pending' | 'partial' | 'cancelled'

// Q9: "Parcial" é status próprio (antes normalizeReportStatus o fundia em "pendente" e o filtro nunca casava).
function normalizeOrderPaymentStatus(value: unknown): OrderPaymentStatus {
  const status = String(value || '').trim().toLowerCase()
  if (status === 'paid') return 'paid'
  if (status === 'cancelled') return 'cancelled'
  if (status === 'partial') return 'partial'
  return 'pending'
}

interface EmployeeFinancialRecord {
  id: string
  employee_id?: string | null
  service_order_id?: string | null
  record_type?: string | null
  amount?: number | string | null
  status?: string | null
  reference_date?: string | null
  due_date?: string | null
  payment_date?: string | null
  description?: string | null
}

export interface EmployeeReportFilters {
  /** Inválido/ausente = 'completed'. */
  viewMode?: EmployeeReportViewMode | string
  dateFrom?: string
  dateTo?: string
  employeeId?: string
  orderStatusFilters: string[]
  paymentStatusFilters: string[]
  paymentMethods: string[]
  commissionStatus: string[]
  recordType: string[]
}

export interface EmployeeOrderRow {
  id: string
  number: string
  entryDate: string | null
  clientName: string
  status: string | null
  paymentStatus: OrderPaymentStatus | null
  /** Data-base do relatório: conclusão (fallback entrada) na view 'completed'; entrada na 'custom'. */
  baseDate: string | null
  /** Nº de responsáveis da OS (crédito integral a cada um, Q3). */
  responsibleCount: number
  /** Responsáveis da OS (id + nome), para exibir avatares com tooltip. */
  responsibles: Array<{ id: string, name: string }>
  totalAmount: number
  totalCostAmount: number
  employeeCommission: number
  otherEmployeesCommission: number
  netAmount: number
}

export interface EmployeeCommissionRow {
  id: string
  referenceDate: string | null
  /** Vigência efetiva (prazo de pagamento); sem vigência gravada cai na referência (dueDateIsStored=false). */
  dueDate?: string | null
  dueDateIsStored?: boolean
  paymentDate?: string | null
  description: string | null
  orderId: string | null
  orderNumber: string | null
  orderStatus: string | null
  orderPaymentStatus: OrderPaymentStatus | null
  amount: number
  status: 'paid' | 'pending' | 'cancelled'
  recordType: string | null
}

export interface EmployeeItemRow {
  id: string
  orderId: string
  orderNumber: string
  date: string | null
  itemDescription: string
  categoryName: string
  quantity: number
  totalValue: number
  totalCost: number
  commissionCost: number
  otherEmployeesCommissionCost: number
  profit: number
}

export interface EmployeeReportSummary {
  grossSales: number
  osExpenses: number
  totalCommissions: number
  otherEmployeesCommissions: number
  /** Venda bruta - despesas, antes da comissão (Q4). */
  netSales: number
  /** Venda bruta - despesas - comissão (Q4). */
  netAfterCommission: number
  paidCommissions: number
  pendingCommissions: number
  orderCount: number
  /** Venda bruta / nº de OS (0 sem OS). */
  averageTicket: number
  /** OS concluídas do período ainda sem comissão lançada (estimativa). null = não se aplica à view/filtros. */
  unlaunched?: { total: number, orders: number, releasableNow: number, awaitingReceipt: number, inProgress?: { total: number, orders: number } } | null
  /** true quando o cálculo se aplicava mas falhou (o card aparece como indisponível). */
  unlaunchedUnavailable?: boolean
}

export interface EmployeeReportResult {
  employee: { id: string, name: string } | null
  employees: Array<{ value: string, label: string }>
  summary: EmployeeReportSummary | null
  ordersView: EmployeeOrderRow[]
  commissionsView: EmployeeCommissionRow[]
  itemsView: EmployeeItemRow[]
}

export async function getEmployeeReport(
  supabase: SupabaseClientLike,
  organizationId: string,
  filters: EmployeeReportFilters
): Promise<EmployeeReportResult> {
  // Período em dias civis 'YYYY-MM-DD' (BRT), comparados como texto: sem Date local do servidor (EMP-09).
  // Só dateFrom = dia único, não período aberto (EMP-10); só dateTo = sem início.
  const dateFrom = String(filters.dateFrom || '').trim() || null
  const dateTo = String(filters.dateTo || '').trim() || dateFrom
  const employeeId = String(filters.employeeId || '').trim()
  const { paymentStatusFilters, paymentMethods, commissionStatus, recordType } = filters
  const viewMode = normalizeEmployeeViewMode(filters.viewMode)
  const isCustomView = viewMode === 'custom'
  // completed: filtro de status só aceita os finalizados; valores antigos (URL salva) são ignorados.
  // custom: status livre; sem seleção = todos os status.
  const requestedStatuses = isCustomView
    ? filters.orderStatusFilters
    : filters.orderStatusFilters.filter(status => (EMPLOYEE_REPORT_STATUSES as readonly string[]).includes(status))
  const orderStatusFilters: string[] = requestedStatuses.length > 0
    ? requestedStatuses
    : (isCustomView ? [] : [...EMPLOYEE_REPORT_STATUSES])

  const [orders, employees, clients, categories, financialRecords] = await Promise.all([
    fetchAllOrganizationRows<EmployeeReportOrderRecord>(supabase, {
      table: 'service_orders',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'entry_date' }
    }),
    fetchAllOrganizationRows<EmployeeNameRecord>(supabase, {
      table: 'employees',
      organizationId,
      columns: 'id, name',
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<ClientNameRecord>(supabase, {
      table: 'clients',
      organizationId,
      columns: 'id, name',
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<CategoryRecord>(supabase, {
      table: 'product_categories',
      organizationId,
      columns: 'id, name',
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<EmployeeFinancialRecord>(supabase, {
      table: 'employee_financial_records',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'reference_date' }
    })
  ])

  const employeesMap = new Map<string, EmployeeNameRecord>(employees.map(employee => [String(employee.id), employee]))
  const clientsMap = new Map<string, ClientNameRecord>(clients.map(client => [String(client.id), client]))
  const categoriesMap = new Map<string, CategoryRecord>(categories.map(category => [String(category.id), category]))

  const employeesOptions = employees
    .map(employee => ({ value: employee.id, label: employee.name || 'Sem nome' }))
    .sort((employeeA, employeeB) => employeeA.label.localeCompare(employeeB.label, 'pt-BR', { sensitivity: 'base' }))

  if (!employeeId) {
    return {
      employee: null,
      employees: employeesOptions,
      summary: null,
      ordersView: [],
      commissionsView: [],
      itemsView: []
    }
  }

  const selectedEmployee = employeesMap.get(employeeId) ?? null

  function orderBaseDay(order: EmployeeReportOrderRecord): string | null {
    if (isCustomView) return dayKeyBRT(order?.entry_date)
    return dayKeyBRT(order?.completion_date) ?? dayKeyBRT(order?.entry_date)
  }

  function inPeriod(day: string | null): boolean {
    if (!day) return false
    if (dateFrom && day < dateFrom) return false
    if (dateTo && day > dateTo) return false
    return true
  }

  function orderPassesFilters(order: EmployeeReportOrderRecord): boolean {
    if (orderStatusFilters.length > 0 && !orderStatusFilters.includes(String(order?.status || ''))) return false
    if (!inPeriod(orderBaseDay(order))) return false
    if (paymentStatusFilters.length > 0 && !paymentStatusFilters.includes(normalizeOrderPaymentStatus(order?.payment_status))) return false
    if (paymentMethods.length > 0 && !matchesPaymentMethodFilter(paymentMethods, order?.payment_method)) return false
    return true
  }

  function isEmployeeResponsible(order: EmployeeReportOrderRecord): boolean {
    return getResponsibles(order, employeesMap).some(responsible => responsible.id === employeeId)
  }

  const matchingOrders = orders.filter(order => orderPassesFilters(order) && isEmployeeResponsible(order))
  const ordersMap = new Map<string, EmployeeReportOrderRecord>(
    orders
      .map(order => [normalizeId(order.id), order] as const)
      .filter((entry): entry is [string, EmployeeReportOrderRecord] => entry[0] !== null)
  )

  const matchingCommissionRecords = financialRecords.filter((record) => {
    if (String(record?.employee_id || '') !== employeeId) return false

    // Bonus records (server/utils/... generated by the bonus feature, see
    // docs/finance/bonuses-feature-design.md) aren't tied to a service order
    // — service_order_id is null — so they can't be filtered by order
    // status/payment like a commission. Filter those by their own
    // reference_date against the selected period instead of requiring an
    // order that passes orderPassesFilters().
    if (String(record?.record_type || '') === 'bonus') {
      if (!inPeriod(dayKeyBRT(record?.reference_date))) return false
    } else {
      const orderId = normalizeId(record?.service_order_id)
      const order = orderId ? ordersMap.get(orderId) : null
      if (!order || !orderPassesFilters(order)) return false
    }

    if (commissionStatus.length > 0 && !commissionStatus.includes(normalizeReportStatus(record?.status))) return false
    if (recordType.length > 0 && !recordType.includes(String(record?.record_type || ''))) return false
    return true
  })

  // ─── "Itens vendidos" view (reuses the sales-items commission-per-item logic) ──
  // Computed before the summary below so grossSales/osExpenses can be derived
  // from it — same convention as the sales-items report cards (sum of the
  // items actually attributed to this employee), not the full order totals,
  // since an order can have multiple responsibles splitting its items.

  // EMP-07/Q3: canceladas fora (mesma regra do card de comissão); sem isso o item caía no JSON `item.commissions`.
  const commissionRecordsForItems = financialRecords.filter(record => isCommissionRecord(record.record_type) && normalizeNumber(record.amount) > 0 && normalizeReportStatus(record.status) !== 'cancelled')
  const commissionTotalsByOrderEmployee = buildCommissionTotalsByOrderEmployeeMap(commissionRecordsForItems)
  const ordersWithPersistedCommission = buildOrdersWithPersistedCommissionSet(commissionRecordsForItems)
  const responsibleIdsSet = new Set([employeeId])

  const itemsView: EmployeeItemRow[] = []
  // Venda e custo atribuídos ao funcionário por OS: base única do card, das linhas da aba OS e do export (EMP-03).
  const orderSalesById = new Map<string, { sales: number, cost: number }>()

  for (const order of matchingOrders) {
    const orderId = normalizeId(order.id) || ''
    const items = Array.isArray(order.items) ? order.items : []
    const responsibles = getResponsibles(order, employeesMap)

    const normalizedItems = items.map((item, index) => {
      const categoryId = normalizeId(item?.category_id)
      const categoryName = categoryId ? categoriesMap.get(categoryId)?.name || 'Sem categoria' : 'Sem categoria'
      const quantity = toNumber(item?.quantity, 1)
      const totalCost = roundMoney(toNumber(item?.cost_amount, 0) * quantity)
      const totalValue = roundMoney(toNumber(item?.total_amount, 0) || (toNumber(item?.unit_price, 0) * quantity))
      return { key: `${orderId}_${index}`, rawItem: item, categoryId, categoryName, quantity, totalCost, totalValue }
    })

    const hasPersistedCommissionRecords = ordersWithPersistedCommission.has(orderId)
    const hasStoredCommissions = normalizedItems.length > 0
      && normalizedItems.every(item => item.rawItem?.commission_total != null && Array.isArray(item.rawItem?.commissions))

    // Same 3-tier priority as the selected employee's own commission, just
    // parameterized by which employee id(s) to attribute it to — reused here
    // both for the selected employee and for "everyone else responsible".
    function computeItemCommissionsFor(targetEmployeeIds: Set<string>): Map<string, number> {
      if (targetEmployeeIds.size === 0 || !hasPersistedCommissionRecords) {
        return new Map(normalizedItems.map(item => [item.key, 0]))
      }
      if (hasStoredCommissions) {
        const map = new Map<string, number>()
        for (const item of normalizedItems) {
          const commissions = Array.isArray(item.rawItem?.commissions) ? item.rawItem.commissions : []
          let total = 0
          for (const commission of commissions) {
            const commissionEmployeeId = String(commission?.employee_id || '')
            if (commissionEmployeeId && targetEmployeeIds.has(commissionEmployeeId)) total += normalizeNumber(commission?.amount)
          }
          map.set(item.key, roundMoney(total))
        }
        return map
      }
      return computeOrderItemCommissionMap({
        order,
        responsibles,
        responsibleIdsSet: targetEmployeeIds,
        employeesMap,
        commissionTotalsByOrderEmployee,
        normalizedItems: normalizedItems.map(item => ({
          key: item.key,
          categoryId: item.categoryId,
          totalValue: item.totalValue,
          totalCost: item.totalCost
        }))
      })
    }

    const otherResponsibleIdsSet = new Set(responsibles.map(responsible => responsible.id).filter(id => id !== employeeId))
    const commissionByItemKey = computeItemCommissionsFor(responsibleIdsSet)
    const otherCommissionByItemKey = computeItemCommissionsFor(otherResponsibleIdsSet)

    // OS legada sem itens: sem item para atribuir, vale o total da própria OS (mesma base da Visão geral).
    const orderTotals = normalizedItems.length === 0
      ? { sales: roundMoney(toNumber(order.total_amount, 0)), cost: roundMoney(toNumber(order.total_cost_amount, 0)) }
      : { sales: 0, cost: 0 }
    orderSalesById.set(orderId, orderTotals)

    for (const item of normalizedItems) {
      const itemResponsiblesFromCommissions = getItemResponsiblesFromCommissions(item.rawItem, employeesMap)
      const itemResponsibles = itemResponsiblesFromCommissions.length > 0 ? itemResponsiblesFromCommissions : responsibles
      if (!itemResponsibles.some(responsible => responsible.id === employeeId)) continue

      const commissionCost = roundMoney(normalizeNumber(commissionByItemKey.get(item.key)))
      const otherEmployeesCommissionCost = roundMoney(normalizeNumber(otherCommissionByItemKey.get(item.key)))
      const profit = roundMoney(item.totalValue - item.totalCost - commissionCost)
      orderTotals.sales = roundMoney(orderTotals.sales + item.totalValue)
      orderTotals.cost = roundMoney(orderTotals.cost + item.totalCost)

      itemsView.push({
        id: item.key,
        orderId,
        orderNumber: order.number != null ? String(order.number) : '-',
        date: orderBaseDay(order),
        itemDescription: String(item.rawItem?.description || item.rawItem?.name || 'Item sem descrição'),
        categoryName: item.categoryName,
        quantity: item.quantity,
        totalValue: item.totalValue,
        totalCost: item.totalCost,
        commissionCost,
        otherEmployeesCommissionCost,
        profit
      })
    }
  }

  itemsView.sort((itemA, itemB) => String(itemB.date || '').localeCompare(String(itemA.date || '')))

  // ─── Summary (4 totals, "Pelas OS" profit formula scoped to one employee) ──

  const matchingOrderIds = new Set(
    matchingOrders
      .map(order => normalizeId(order.id))
      .filter((id): id is string => id !== null)
  )

  // On items with more than one responsible employee, grossSales/osExpenses
  // (summed from itemsView) count each item in full for every responsible —
  // same convention as the sales-items report, no splitting. This means
  // netSales only discounts THIS employee's commission, not what the order
  // also paid out to co-responsible employees. Surfaced separately (not
  // folded into netSales) so it stays clear whose number is whose.
  const otherEmployeesCommissionRecords = financialRecords.filter((record) => {
    const recordEmployeeId = String(record?.employee_id || '')
    if (!recordEmployeeId || recordEmployeeId === employeeId) return false
    const orderId = normalizeId(record?.service_order_id)
    if (!orderId || !matchingOrderIds.has(orderId)) return false
    if (commissionStatus.length > 0 && !commissionStatus.includes(normalizeReportStatus(record?.status))) return false
    if (recordType.length > 0 && !recordType.includes(String(record?.record_type || ''))) return false
    // Mesmo predicado do funcionário selecionado (totalCommissions): só comissão, sem canceladas.
    if (String(record?.record_type || '') !== 'commission') return false
    if (normalizeReportStatus(record?.status) === 'cancelled') return false
    return true
  })

  const grossSales = roundMoney([...orderSalesById.values()].reduce((sum, entry) => sum + entry.sales, 0))
  const osExpenses = roundMoney([...orderSalesById.values()].reduce((sum, entry) => sum + entry.cost, 0))
  // Excludes bonus on purpose, even when the "Bônus" record-type filter is
  // selected (which lets bonus rows into matchingCommissionRecords for
  // display) — this summary total represents commission specifically, never
  // blended with bonus amounts.
  // BL-10: canceladas fora (mesma regra de Comissões, COM-12 / D8).
  const totalCommissions = roundMoney(
    matchingCommissionRecords
      .filter(record => String(record?.record_type || '') === 'commission' && normalizeReportStatus(record?.status) !== 'cancelled')
      .reduce((sum, record) => sum + toNumber(record?.amount, 0), 0)
  )
  const otherEmployeesCommissions = roundMoney(otherEmployeesCommissionRecords.reduce((sum, record) => sum + toNumber(record?.amount, 0), 0))
  // Deliberately not subtracting totalCommissions here: this summary mirrors
  // the Sales Items report convention (gross/expenses/net from the items
  // this employee is commissioned on), and the "Comissões" figure is shown
  // on its own tab/export instead of folded into the headline net number.
  const netSales = roundMoney(grossSales - osExpenses)
  const paidCommissions = roundMoney(
    matchingCommissionRecords
      .filter(record => String(record?.record_type || '') === 'commission' && normalizeReportStatus(record?.status) === 'paid')
      .reduce((sum, record) => sum + toNumber(record?.amount, 0), 0)
  )
  const pendingCommissions = roundMoney(totalCommissions - paidCommissions)
  const orderCount = matchingOrders.length

  const summary: EmployeeReportSummary = {
    grossSales,
    osExpenses,
    totalCommissions,
    otherEmployeesCommissions,
    netSales,
    netAfterCommission: roundMoney(netSales - totalCommissions),
    paidCommissions,
    pendingCommissions,
    orderCount,
    averageTicket: orderCount > 0 ? roundMoney(grossSales / orderCount) : 0
  }

  const commissionsByOrderId = new Map<string, number>()
  for (const record of matchingCommissionRecords) {
    if (normalizeReportStatus(record?.status) === 'cancelled') continue // BL-10
    // Só comissão (igual ao card): a soma das linhas da aba OS bate com totalCommissions.
    if (String(record?.record_type || '') !== 'commission') continue
    const orderId = normalizeId(record?.service_order_id)
    if (!orderId) continue
    commissionsByOrderId.set(orderId, roundMoney(normalizeNumber(commissionsByOrderId.get(orderId)) + toNumber(record?.amount, 0)))
  }

  const otherEmployeesCommissionsByOrderId = new Map<string, number>()
  for (const record of otherEmployeesCommissionRecords) {
    const orderId = normalizeId(record?.service_order_id)
    if (!orderId) continue
    otherEmployeesCommissionsByOrderId.set(orderId, roundMoney(normalizeNumber(otherEmployeesCommissionsByOrderId.get(orderId)) + toNumber(record?.amount, 0)))
  }

  // ─── "OS trabalhadas" view ──────────────────────────────────────────────────

  const ordersView: EmployeeOrderRow[] = matchingOrders
    .map((order) => {
      const orderId = normalizeId(order.id) || ''
      const clientId = normalizeId(order.client_id)
      const clientName = clientId ? clientsMap.get(clientId)?.name || 'Cliente sem nome' : 'Cliente sem nome'
      // Venda/despesa = o que está atribuído a este funcionário (itens), a mesma base do card.
      const totalAmount = orderSalesById.get(orderId)?.sales ?? 0
      const totalCostAmount = orderSalesById.get(orderId)?.cost ?? 0
      const employeeCommission = roundMoney(commissionsByOrderId.get(orderId) || 0)
      const otherEmployeesCommission = roundMoney(otherEmployeesCommissionsByOrderId.get(orderId) || 0)
      const netAmount = roundMoney(totalAmount - totalCostAmount - employeeCommission)
      const orderResponsibles = getResponsibles(order, employeesMap)

      return {
        id: orderId,
        number: order.number != null ? String(order.number) : '-',
        entryDate: order.entry_date || null,
        clientName,
        status: order.status || null,
        paymentStatus: order.payment_status ? normalizeOrderPaymentStatus(order.payment_status) : null,
        baseDate: orderBaseDay(order),
        responsibleCount: orderResponsibles.length,
        // O funcionário do relatório sempre vem primeiro; os demais mantêm a ordem original (sort estável).
        responsibles: orderResponsibles
          .map(responsible => ({ id: responsible.id, name: responsible.name }))
          .sort((a, b) => Number(b.id === employeeId) - Number(a.id === employeeId)),
        totalAmount,
        totalCostAmount,
        employeeCommission,
        otherEmployeesCommission,
        netAmount
      }
    })
    .sort((orderA, orderB) => String(orderB.baseDate || '').localeCompare(String(orderA.baseDate || '')))

  // ─── "Comissões" view ───────────────────────────────────────────────────────

  const commissionsView: EmployeeCommissionRow[] = matchingCommissionRecords
    .map((record) => {
      const orderId = normalizeId(record?.service_order_id)
      const order = orderId ? ordersMap.get(orderId) : null

      return {
        id: String(record.id),
        referenceDate: record.reference_date || null,
        // Vigência efetiva (prazo de pagamento); sem vigência gravada cai na referência.
        dueDate: record.due_date || record.reference_date || null,
        dueDateIsStored: Boolean(record.due_date),
        paymentDate: record.payment_date || null,
        description: record.description || null,
        orderId,
        orderNumber: order?.number != null ? String(order.number) : null,
        orderStatus: order?.status || null,
        orderPaymentStatus: order?.payment_status ? normalizeOrderPaymentStatus(order.payment_status) : null,
        amount: roundMoney(toNumber(record.amount, 0)),
        status: normalizeReportStatus(record.status),
        recordType: record.record_type || null
      }
    })
    .sort((recordA, recordB) => String(recordB.referenceDate || '').localeCompare(String(recordA.referenceDate || '')))

  return {
    employee: selectedEmployee ? { id: selectedEmployee.id, name: selectedEmployee.name || 'Funcionário' } : null,
    employees: employeesOptions,
    summary,
    ordersView,
    commissionsView,
    itemsView
  }
}
