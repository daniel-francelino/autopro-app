import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import type { SupabaseClientLike } from '../../utils/supabase-pagination'
import { assertValidDateRange, toNumber, roundMoney, paginate, sortFactor, formatStatusLabel, parseDateStart, parseDateEnd } from '../../utils/report-helpers'
import { enforceReportAccess } from '../../utils/license'
import { normalizeSalesItemsScope, SALES_ITEMS_CUSTOM_STATUSES } from '../../utils/sales-items-scope'
import { loadSalesItemsData, buildSalesItemRows, mergeSalesItemsFilterLists, type ExpandedItemRow } from '../../utils/sales-items-rows'

interface GroupedOrderRow {
  id: string
  orderId: string
  clientId: string | null
  client: string
  orderNumber: string
  quantity: number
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
  itemCount: number
}

interface SalesItemDetailData {
  mode: 'item' | 'os'
  id: string
  orderId: string
  currentItemId: string | null
  orderNumber: string
  client: string
  responsible: string
  status: string
  paymentStatus: string
  paymentMethod: string
  date: string
  categoryName: string
  costSource: string
  itemDescription: string
  quantity: number
  unitCost: number
  totalCost: number
  commissionCost: number
  totalCostWithCommission: number
  totalValue: number
  profit: number
  itemCount: number
  items: ExpandedItemRow[]
}

const sortableFields = new Set([
  'client',
  'orderNumber',
  'itemDescription',
  'categoryName',
  'quantity',
  'totalValue',
  'totalCost',
  'commissionCost',
  'profit',
  'responsible',
  'status',
  'paymentStatus',
  'date',
  'itemCount'
])

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.sales', event)
  const supabase = getSupabaseAdminClient()
  const reportSupabase = supabase as unknown as SupabaseClientLike
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'sales-items')

  const query = getQuery(event)

  assertValidDateRange(query.dateFrom, query.dateTo)
  const dateFrom = parseDateStart(query.dateFrom as string)
  const dateTo = parseDateEnd(query.dateTo as string)
  const clientIds = mergeSalesItemsFilterLists(query.clientIds, query.clientId)
  const orderIds = mergeSalesItemsFilterLists(query.orderIds, query.orderId)
  const responsibleIds = mergeSalesItemsFilterLists(query.responsibleIds, query.responsibleId)
  const scope = normalizeSalesItemsScope(query.scope)
  const isCustomScope = scope === 'custom'
  // completed: status fixo (finalizadas); statusFilters/status antigos são ignorados. custom: status livre.
  const statusFilters = isCustomScope ? mergeSalesItemsFilterLists(query.statusFilters, query.status) : []
  const paymentStatusFilters = mergeSalesItemsFilterLists(query.paymentStatusFilters)
  const paymentMethodFilters = mergeSalesItemsFilterLists(query.paymentMethodFilters, query.paymentMethods, query.formasPagamento)
  const categoryIds = mergeSalesItemsFilterLists(query.categoryIds, query.categoryId)
  const costFilters = mergeSalesItemsFilterLists(query.costFilters, query.costFilter)
  const costSources = mergeSalesItemsFilterLists(query.costSources, query.costSource)
  const searchTerm = String(query.searchTerm || '').trim().toLowerCase()
  const viewMode = query.viewMode === 'os' ? 'os' : 'item'
  const sortBy = sortableFields.has(String(query.sortBy || '')) ? String(query.sortBy) : 'date'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 20))))
  const includeDetails = query.includeDetails === 'true'
  const selectedItemId = String(query.selectedItemId || '').trim()
  const selectedOrderId = String(query.selectedOrderId || '').trim()

  const data = await loadSalesItemsData(reportSupabase, organizationId)
  const { clients, employees, categories } = data
  const built = buildSalesItemRows(data, {
    scope,
    dateFrom,
    dateTo,
    clientIds,
    orderIds,
    responsibleIds,
    statusFilters,
    paymentStatusFilters,
    paymentMethodFilters,
    categoryIds,
    costFilters,
    costSources
  })
  const { filteredOrders, clientsMap } = built
  let expandedItems = built.rows

  if (searchTerm) {
    expandedItems = expandedItems.filter(item =>
      item.client.toLowerCase().includes(searchTerm)
      || item.orderNumber.toLowerCase().includes(searchTerm)
      || item.itemDescription.toLowerCase().includes(searchTerm)
      || item.responsible.toLowerCase().includes(searchTerm)
      || item.categoryName.toLowerCase().includes(searchTerm)
    )
  }

  const groupedOrdersMap = new Map<string, GroupedOrderRow>()
  for (const item of expandedItems) {
    const existing = groupedOrdersMap.get(item.orderId)
    if (!existing) {
      groupedOrdersMap.set(item.orderId, {
        id: item.orderId,
        orderId: item.orderId,
        clientId: item.clientId,
        client: item.client,
        orderNumber: item.orderNumber,
        quantity: item.quantity,
        totalCost: item.totalCost,
        commissionCost: item.commissionCost,
        totalCostWithCommission: item.totalCostWithCommission,
        totalValue: item.totalValue,
        profit: item.profit,
        responsible: item.responsible,
        status: item.status,
        paymentStatus: item.paymentStatus,
        paymentMethod: item.paymentMethod,
        date: item.date,
        itemCount: 1
      })
      continue
    }

    existing.quantity += item.quantity
    existing.totalCost = roundMoney(existing.totalCost + item.totalCost)
    existing.commissionCost = roundMoney(existing.commissionCost + item.commissionCost)
    existing.totalCostWithCommission = roundMoney(existing.totalCostWithCommission + item.totalCostWithCommission)
    existing.totalValue = roundMoney(existing.totalValue + item.totalValue)
    existing.profit = roundMoney(existing.profit + item.profit)
    existing.itemCount += 1

    const currentResponsibles = new Set(existing.responsible.split(',').map(name => name.trim()).filter(Boolean))
    for (const responsible of item.responsible.split(',')) {
      const trimmed = responsible.trim()
      if (trimmed) currentResponsibles.add(trimmed)
    }
    existing.responsible = Array.from(currentResponsibles).join(', ')
  }

  const tableItems: Array<ExpandedItemRow | GroupedOrderRow> = viewMode === 'os'
    ? Array.from(groupedOrdersMap.values())
    : expandedItems

  const factor = sortFactor(sortOrder)
  tableItems.sort((itemA, itemB) => {
    if (sortBy === 'client') return String(itemA.client).localeCompare(String(itemB.client), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'orderNumber') return String(itemA.orderNumber).localeCompare(String(itemB.orderNumber), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'itemDescription') return String('itemDescription' in itemA ? itemA.itemDescription : '').localeCompare(String('itemDescription' in itemB ? itemB.itemDescription : ''), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'categoryName') return String('categoryName' in itemA ? itemA.categoryName : '').localeCompare(String('categoryName' in itemB ? itemB.categoryName : ''), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'quantity') return (toNumber(itemA.quantity, 0) - toNumber(itemB.quantity, 0)) * factor
    if (sortBy === 'totalValue') return (toNumber(itemA.totalValue, 0) - toNumber(itemB.totalValue, 0)) * factor
    if (sortBy === 'totalCost') return (toNumber(itemA.totalCost, 0) - toNumber(itemB.totalCost, 0)) * factor
    if (sortBy === 'commissionCost') return (toNumber(itemA.commissionCost, 0) - toNumber(itemB.commissionCost, 0)) * factor
    if (sortBy === 'profit') return (toNumber(itemA.profit, 0) - toNumber(itemB.profit, 0)) * factor
    if (sortBy === 'responsible') return String(itemA.responsible).localeCompare(String(itemB.responsible), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'status') return String(itemA.status).localeCompare(String(itemB.status), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'paymentStatus') return String(itemA.paymentStatus).localeCompare(String(itemB.paymentStatus), 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'itemCount' && 'itemCount' in itemA && 'itemCount' in itemB) return (itemA.itemCount - itemB.itemCount) * factor
    return String(itemA.date || '').localeCompare(String(itemB.date || ''), 'pt-BR', { sensitivity: 'base' }) * factor
  })

  const summary = {
    totalRevenue: roundMoney(expandedItems.reduce((sum, item) => sum + item.totalValue, 0)),
    totalCost: roundMoney(expandedItems.reduce((sum, item) => sum + item.totalCost, 0)),
    totalCommissionCost: roundMoney(expandedItems.reduce((sum, item) => sum + item.commissionCost, 0)),
    totalProfit: roundMoney(expandedItems.reduce((sum, item) => sum + item.profit, 0)),
    totalQuantity: roundMoney(expandedItems.reduce((sum, item) => sum + item.quantity, 0)),
    itemCount: expandedItems.length,
    orderCount: groupedOrdersMap.size
  }

  const { data: paginatedItems, pagination } = paginate(tableItems, page, pageSize)

  let details: SalesItemDetailData | null = null
  if (includeDetails && selectedItemId) {
    const selectedItem = expandedItems.find(item => item.id === selectedItemId)
    if (selectedItem) {
      const orderItems = expandedItems.filter(item => item.orderId === selectedItem.orderId)
      details = {
        mode: 'item',
        id: selectedItem.id,
        orderId: selectedItem.orderId,
        currentItemId: selectedItem.id,
        orderNumber: selectedItem.orderNumber,
        client: selectedItem.client,
        responsible: selectedItem.responsible,
        status: selectedItem.status,
        paymentStatus: selectedItem.paymentStatus,
        paymentMethod: selectedItem.paymentMethod,
        date: selectedItem.date,
        categoryName: selectedItem.categoryName,
        costSource: selectedItem.costSource,
        itemDescription: selectedItem.itemDescription,
        quantity: selectedItem.quantity,
        unitCost: selectedItem.unitCost,
        totalCost: selectedItem.totalCost,
        commissionCost: selectedItem.commissionCost,
        totalCostWithCommission: selectedItem.totalCostWithCommission,
        totalValue: selectedItem.totalValue,
        profit: selectedItem.profit,
        itemCount: orderItems.length,
        items: orderItems
      }
    }
  }
  if (includeDetails && selectedOrderId) {
    const orderRow = groupedOrdersMap.get(selectedOrderId)
    const orderItems = expandedItems.filter(item => item.orderId === selectedOrderId)
    if (orderRow) {
      details = {
        mode: 'os',
        id: orderRow.id,
        orderId: orderRow.orderId,
        currentItemId: null,
        orderNumber: orderRow.orderNumber,
        client: orderRow.client,
        responsible: orderRow.responsible,
        status: orderRow.status,
        paymentStatus: orderRow.paymentStatus,
        paymentMethod: orderRow.paymentMethod,
        date: orderRow.date,
        categoryName: orderItems.map(item => item.categoryName).filter(Boolean).join(', '),
        costSource: orderItems.map(item => item.costSource).filter(Boolean).join(', '),
        itemDescription: `${orderRow.itemCount} item(ns)`,
        quantity: orderRow.quantity,
        unitCost: orderRow.quantity > 0 ? roundMoney(orderRow.totalCost / orderRow.quantity) : 0,
        totalCost: orderRow.totalCost,
        commissionCost: orderRow.commissionCost,
        totalCostWithCommission: orderRow.totalCostWithCommission,
        totalValue: orderRow.totalValue,
        profit: orderRow.profit,
        itemCount: orderRow.itemCount,
        items: orderItems
      }
    }
  }

  return {
    data: {
      salesItemsReport: {
        filters: {
          availableClients: clients
            .map(client => ({ value: client.id, label: client.name || 'Cliente sem nome' }))
            .sort((clientA, clientB) => clientA.label.localeCompare(clientB.label, 'pt-BR', { sensitivity: 'base' })),
          // O número já pode vir com o prefixo ("OS4986"): não repetir. Ordem numérica ("OS99" antes de "OS100").
          availableOrders: filteredOrders
            .map((order) => {
              const number = String(order.number || '-')
              const clientId = order.client_id ? String(order.client_id) : ''
              return {
                value: String(order.id || ''),
                label: /^os/i.test(number) ? number : `OS ${number}`,
                description: clientId ? clientsMap.get(clientId)?.name || '' : ''
              }
            })
            .sort((orderA, orderB) => orderA.label.localeCompare(orderB.label, 'pt-BR', { sensitivity: 'base', numeric: true })),
          availableResponsibles: employees
            .map(employee => ({ value: employee.id, label: employee.name || 'Sem nome' }))
            .sort((employeeA, employeeB) => employeeA.label.localeCompare(employeeB.label, 'pt-BR', { sensitivity: 'base' })),
          // Lista fixa (todos os status de OS exceto orçamento), não só os que aparecem nos dados.
          availableStatuses: SALES_ITEMS_CUSTOM_STATUSES.map(status => ({ value: status, label: formatStatusLabel(status) })),
          availableCategories: categories
            .map(category => ({ value: category.id, label: category.name || 'Sem categoria' }))
            .sort((categoryA, categoryB) => categoryA.label.localeCompare(categoryB.label, 'pt-BR', { sensitivity: 'base' }))
        },
        summary,
        details,
        charts: {
          topItemsByQuantity: [...expandedItems]
            .sort((itemA, itemB) => itemB.quantity - itemA.quantity)
            .slice(0, 10)
            .map(item => ({ name: item.itemDescription, quantity: item.quantity, revenue: item.totalValue }))
        },
        table: {
          items: paginatedItems,
          pagination,
          sort: { sortBy, sortOrder },
          viewMode,
          scope
        }
      }
    }
  }
})
