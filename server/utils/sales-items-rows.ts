// Cálculo das linhas de Itens vendidos (rateio, custo, comissão, responsáveis e filtros), compartilhado pela lista
// (sales-items.get.ts) e pela visão anual (sales-items-annual.get.ts). A exportação tem cópia própria (ver pending.md).
import { fetchAllOrganizationRows } from './supabase-pagination'
import type { SupabaseClientLike } from './supabase-pagination'
import { toNumber, roundMoney, normalizeReportStatus, normalizeId } from './report-helpers'
import { salesItemsBaseDay, isSalesItemsCompletedStatus, isSalesItemsExcludedStatus, allocateOrderTotalAcrossItems } from './sales-items-scope'
import type { SalesItemsScope } from './sales-items-scope'
import type { ClientNameRecord, EmployeeNameRecord, SalesItemsOrderRecord } from '../types/reports'
import {
  normalizeNumber,
  isActiveCommissionRecord,
  buildCommissionRecordTotalsByOrder,
  reconcileItemCommissionsToRecords,
  buildCommissionTotalsByOrderEmployeeMap,
  buildOrdersWithPersistedCommissionSet,
  getResponsibles,
  getItemResponsiblesFromCommissions,
  computeOrderItemCommissionMap
} from './sales-item-commissions'

interface ProductRecord {
  id: string
  name?: string | null
  unit_cost_price?: number | string | null
  category_id?: string | null
}

interface CategoryRecord {
  id: string
  name?: string | null
}

interface EmployeeFinancialRecord {
  id: string
  employee_id?: string | null
  service_order_id?: string | null
  record_type?: string | null
  amount?: number | string | null
  status?: string | null
}

export interface ExpandedItemRow {
  id: string
  orderId: string
  clientId: string | null
  client: string
  orderNumber: string
  itemDescription: string
  quantity: number
  unitCost: number
  totalCost: number
  commissionCost: number
  totalCostWithCommission: number
  totalValue: number
  profit: number
  responsible: string
  status: string
  paymentStatus: string
  paymentMethod: string
  date: string
  categoryId: string | null
  categoryName: string
  costSource: 'item' | 'product' | 'none'
}

export function parseSalesItemsFilterList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return Array.from(new Set(value
      .map(item => String(item || '').trim())
      .filter(item => item && !['all', 'todos', 'null', 'undefined'].includes(item))))
  }

  if (typeof value === 'string') {
    const normalized = value.trim()
    if (!normalized || ['all', 'todos', '[]', '[ ]', 'null', 'undefined'].includes(normalized)) return []

    if (normalized.startsWith('[') && normalized.endsWith(']')) {
      try {
        return parseSalesItemsFilterList(JSON.parse(normalized))
      } catch {
        return []
      }
    }

    if (normalized.includes(',')) {
      return Array.from(new Set(normalized
        .split(',')
        .map(item => item.trim())
        .filter(item => item && !['all', 'todos', 'null', 'undefined'].includes(item))))
    }

    return [normalized].filter(item => !['all', 'todos', 'null', 'undefined'].includes(item))
  }

  return []
}

export function mergeSalesItemsFilterLists(...values: unknown[]): string[] {
  return Array.from(new Set(values.flatMap(value => parseSalesItemsFilterList(value))))
}

export interface SalesItemsRowFilters {
  scope: SalesItemsScope
  dateFrom: Date | null
  dateTo: Date | null
  clientIds: string[]
  orderIds: string[]
  responsibleIds: string[]
  statusFilters: string[]
  paymentStatusFilters: string[]
  paymentMethodFilters: string[]
  categoryIds: string[]
  costFilters: string[]
  costSources: string[]
}

export async function loadSalesItemsData(supabase: SupabaseClientLike, organizationId: string) {
  const [orders, clients, employees, products, categories, employeeFinancialRecords] = await Promise.all([
    fetchAllOrganizationRows<SalesItemsOrderRecord>(supabase, {
      table: 'service_orders',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'entry_date' }
    }),
    fetchAllOrganizationRows<ClientNameRecord>(supabase, {
      table: 'clients',
      organizationId,
      columns: 'id, name',
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<EmployeeNameRecord>(supabase, {
      table: 'employees',
      organizationId,
      columns: 'id, name',
      nullColumns: ['deleted_at']
    }),
    fetchAllOrganizationRows<ProductRecord>(supabase, {
      table: 'products',
      organizationId,
      columns: 'id, name, unit_cost_price, category_id',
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
      columns: 'id, employee_id, service_order_id, record_type, amount, status',
      nullColumns: ['deleted_at'],
      order: { column: 'reference_date' }
    })
  ])

  return { orders, clients, employees, products, categories, employeeFinancialRecords }
}

export type SalesItemsData = Awaited<ReturnType<typeof loadSalesItemsData>>

/** Uma linha por item de OS, já filtrada. `participantIds`: funcionários aos quais as linhas são atribuídas. */
export function buildSalesItemRows(data: SalesItemsData, filters: SalesItemsRowFilters) {
  const { orders, clients, employees, products, categories, employeeFinancialRecords } = data
  const { scope, dateFrom, dateTo } = filters
  const isCustomScope = scope === 'custom'
  const clientIdsSet = new Set(filters.clientIds)
  const orderIdsSet = new Set(filters.orderIds)
  const responsibleIdsSet = new Set(filters.responsibleIds)
  const statusFiltersSet = new Set(filters.statusFilters)
  const paymentStatusFiltersSet = new Set(filters.paymentStatusFilters)
  const paymentMethodFiltersSet = new Set(filters.paymentMethodFilters)
  const categoryIdsSet = new Set(filters.categoryIds)
  const costFiltersSet = new Set(filters.costFilters.filter(value => value === 'withCost' || value === 'zeroCost'))
  const costSourcesSet = new Set(filters.costSources.filter(value => value === 'item' || value === 'product' || value === 'none'))
  const participantIds = new Set<string>()

  const clientsMap = new Map<string, ClientNameRecord>(clients.map(client => [String(client.id), client]))
  const employeesMap = new Map<string, EmployeeNameRecord>(employees.map(employee => [String(employee.id), employee]))
  const productsMap = new Map<string, ProductRecord>(products.map(product => [String(product.id), product]))
  const categoriesMap = new Map<string, CategoryRecord>(categories.map(category => [String(category.id), category]))
  const commissionRecords = employeeFinancialRecords.filter(record => isActiveCommissionRecord(record))
  const commissionRecordTotalsByOrder = buildCommissionRecordTotalsByOrder(commissionRecords)
  const commissionTotalsByOrderEmployee = buildCommissionTotalsByOrderEmployeeMap(commissionRecords)
  const ordersWithPersistedCommission = buildOrdersWithPersistedCommissionSet(commissionRecords)

  let filteredOrders = orders.filter((order) => {
    if (!isCustomScope && !isSalesItemsCompletedStatus(order?.status)) return false
    if (isSalesItemsExcludedStatus(order?.status)) return false
    if (statusFiltersSet.size > 0 && !statusFiltersSet.has(String(order?.status || ''))) return false
    if (paymentStatusFiltersSet.size > 0 && !paymentStatusFiltersSet.has(normalizeReportStatus(order?.payment_status))) return false
    if (paymentMethodFiltersSet.size > 0 && !paymentMethodFiltersSet.has(String(order?.payment_method || 'no_payment'))) return false

    const clientId = normalizeId(order?.client_id)
    const clientName = clientId ? clientsMap.get(clientId)?.name || 'Cliente sem nome' : 'Cliente sem nome'
    if (clientIdsSet.size > 0) {
      const clientCandidates = [clientId, `name:${clientName.toLowerCase()}`].filter(Boolean) as string[]
      if (!clientCandidates.some(candidate => clientIdsSet.has(candidate))) return false
    }

    const orderId = normalizeId(order?.id)
    const orderNumber = String(order?.number || '-')
    if (orderIdsSet.size > 0) {
      const orderCandidates = [orderId, `number:${orderNumber}`].filter(Boolean) as string[]
      if (!orderCandidates.some(candidate => orderIdsSet.has(candidate))) return false
    }

    const baseDay = salesItemsBaseDay(order, scope)
    const entryDate = baseDay ? new Date(`${baseDay}T00:00:00`) : null
    if ((dateFrom || dateTo) && (!entryDate || Number.isNaN(entryDate.getTime()))) return false
    if (dateFrom && entryDate && entryDate < dateFrom) return false
    if (dateTo && entryDate && entryDate > dateTo) return false

    return true
  })

  if (responsibleIdsSet.size > 0) {
    filteredOrders = filteredOrders.filter((order) => {
      const responsibles = getResponsibles(order, employeesMap)
      const items = Array.isArray(order?.items) ? order.items : []
      const storedItemResponsibleIds = new Set(items.flatMap(item => getItemResponsiblesFromCommissions(item, employeesMap).map(responsible => responsible.id)))
      const effectiveResponsibleIds = storedItemResponsibleIds.size > 0
        ? Array.from(storedItemResponsibleIds)
        : responsibles.map(responsible => responsible.id)

      return effectiveResponsibleIds.some(id => responsibleIdsSet.has(id))
    })
  }

  const expandedItems: ExpandedItemRow[] = []

  for (const order of filteredOrders) {
    const orderId = String(order?.id || '')
    if (!orderId) continue

    const items = Array.isArray(order?.items) ? order.items : []
    const clientId = order?.client_id ? String(order.client_id) : null
    const client = clientId ? clientsMap.get(clientId)?.name || 'Cliente sem nome' : 'Cliente sem nome'
    const orderNumber = String(order?.number || '-')
    const status = String(order?.status || '')
    const paymentStatus = normalizeReportStatus(order?.payment_status)
    const paymentMethod = String(order?.payment_method || 'no_payment')
    const date = String(salesItemsBaseDay(order, scope) || '')
    const responsibles = getResponsibles(order, employeesMap)

    const normalizedItems = items.map((item, index) => {
      const product = item?.product_id ? productsMap.get(String(item.product_id)) : null
      const categoryId = normalizeId(item?.category_id) ?? normalizeId(product?.category_id)
      const categoryName = categoryId ? categoriesMap.get(categoryId)?.name || 'Sem categoria' : 'Sem categoria'
      const quantity = toNumber(item?.quantity, 1)
      const hasItemCost = item?.cost_amount != null && String(item.cost_amount) !== ''
      const hasProductCost = product?.unit_cost_price != null && String(product.unit_cost_price) !== ''
      const costSource: 'item' | 'product' | 'none' = hasItemCost
        ? 'item'
        : hasProductCost
          ? 'product'
          : 'none'
      const unitCost = hasItemCost ? toNumber(item?.cost_amount, 0) : toNumber(product?.unit_cost_price, 0)
      const totalCost = roundMoney(unitCost * quantity)
      const totalCostForCommission = roundMoney(toNumber(item?.cost_amount, 0) * quantity)
      const totalValue = roundMoney(toNumber(item?.total_amount, 0) || (toNumber(item?.unit_price, 0) * quantity))

      return {
        key: `${orderId}_${index}`,
        rawItem: item,
        categoryId,
        categoryName,
        quantity,
        unitCost,
        totalCost,
        totalCostForCommission,
        totalValue,
        costSource
      }
    })

    // Valor líquido por item: rateia o total da OS (igual à Visão Geral) entre os itens. A comissão continua
    // calculada sobre o valor bruto do item (totalValue), sem mudança de regra.
    const netValues = allocateOrderTotalAcrossItems(normalizedItems.map(item => item.totalValue), order?.total_amount)
    const netValueByKey = new Map(normalizedItems.map((item, index) => [item.key, roundMoney(netValues[index] ?? item.totalValue)]))

    const hasPersistedCommissionRecords = ordersWithPersistedCommission.has(orderId)
    const hasStoredCommissions = normalizedItems.length > 0
      && normalizedItems.every(item => item.rawItem?.commission_total != null && Array.isArray(item.rawItem?.commissions))

    let commissionByItemKey = new Map<string, number>()
    if (!hasPersistedCommissionRecords) {
      commissionByItemKey = new Map(normalizedItems.map(item => [item.key, 0]))
    } else if (hasStoredCommissions) {
      for (const item of normalizedItems) {
        const commissions = Array.isArray(item.rawItem?.commissions) ? item.rawItem.commissions : []
        let total = 0

        if (responsibleIdsSet.size > 0) {
          for (const commission of commissions) {
            if (responsibleIdsSet.has(String(commission?.employee_id || ''))) {
              total += normalizeNumber(commission?.amount)
            }
          }
        } else {
          total = normalizeNumber(item.rawItem?.commission_total)
        }

        commissionByItemKey.set(item.key, roundMoney(total))
      }
    } else {
      commissionByItemKey = computeOrderItemCommissionMap({
        order,
        responsibles,
        responsibleIdsSet,
        employeesMap,
        commissionTotalsByOrderEmployee,
        normalizedItems: normalizedItems.map(item => ({
          key: item.key,
          categoryId: item.categoryId,
          totalValue: item.totalValue,
          totalCost: item.totalCostForCommission
        }))
      })
    }

    // A comissão de cada OS fecha com o que foi lançado (mesma base do relatório de Comissões).
    commissionByItemKey = reconcileItemCommissionsToRecords(commissionByItemKey, normalizedItems, commissionRecordTotalsByOrder.get(orderId), responsibleIdsSet)

    for (const item of normalizedItems) {
      if (categoryIdsSet.size > 0 && !item.categoryId) continue
      if (categoryIdsSet.size > 0 && item.categoryId && !categoryIdsSet.has(item.categoryId)) continue

      if (costFiltersSet.size === 1) {
        if (costFiltersSet.has('withCost') && !(item.totalCost > 0)) continue
        if (costFiltersSet.has('zeroCost') && !(item.totalCost <= 0)) continue
      }

      if (costSourcesSet.size > 0 && costSourcesSet.size < 3 && !costSourcesSet.has(item.costSource)) continue

      const itemResponsiblesFromCommissions = getItemResponsiblesFromCommissions(item.rawItem, employeesMap)
      const itemResponsibles = itemResponsiblesFromCommissions.length > 0 ? itemResponsiblesFromCommissions : responsibles
      if (responsibleIdsSet.size > 0 && !itemResponsibles.some(responsible => responsibleIdsSet.has(responsible.id))) continue

      const commissionCost = roundMoney(normalizeNumber(commissionByItemKey.get(item.key)))
      const totalCost = item.totalCost
      const totalValue = netValueByKey.get(item.key) ?? item.totalValue
      const totalCostWithCommission = roundMoney(totalCost + commissionCost)
      const profit = roundMoney(totalValue - totalCostWithCommission)
      const responsible = itemResponsibles.length > 0
        ? itemResponsibles.map(responsibleItem => responsibleItem.name).join(', ')
        : 'Sem responsável'

      for (const participant of itemResponsibles) participantIds.add(participant.id)

      expandedItems.push({
        id: item.key,
        orderId,
        clientId,
        client,
        orderNumber,
        itemDescription: String(item.rawItem?.description || item.rawItem?.name || 'Item sem descrição'),
        quantity: item.quantity,
        unitCost: item.unitCost,
        totalCost,
        commissionCost,
        totalCostWithCommission,
        totalValue,
        profit,
        responsible,
        status,
        paymentStatus,
        paymentMethod,
        date,
        categoryId: item.categoryId,
        categoryName: item.categoryName,
        costSource: item.costSource
      })
    }
  }

  return { rows: expandedItems, filteredOrders, clientsMap, participantIds }
}
