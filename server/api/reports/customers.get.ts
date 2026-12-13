import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import { assertValidDateRange, toNumber, qArr, paginate, roundMoney } from '../../utils/report-helpers'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { enforceReportAccess } from '../../utils/license'
import { CUSTOMER_SORT_KEYS, callCustomersRpc, loadCustomersReport, parseCustomersFocus } from '../../utils/report-customers'
import type { CustomerOrderDetailRow } from '../../utils/report-customers'

interface CustomerClientRow { id: string | number, name?: string | null }

const COMPLETED_STATUSES = ['completed', 'invoiced', 'delivered']

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.customers', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'customers')

  const query = getQuery(event)

  const sortBy = CUSTOMER_SORT_KEYS.includes(query.sortBy as string) ? String(query.sortBy) : 'totalSpent'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))
  const selectedClientId = query.selectedClientId ? String(query.selectedClientId) : null
  const skipList = query.skipList === 'true'
  assertValidDateRange(query.dateFrom, query.dateTo)
  const filters = {
    organizationId,
    dateFrom: dayKeyBRT(query.dateFrom as string),
    dateTo: dayKeyBRT(query.dateTo as string),
    orderStatuses: qArr(query.orderStatusFilters as string | string[] | undefined),
    paymentStatuses: qArr(query.paymentStatusFilters as string | string[] | undefined)
  }

  // O detalhe de um cliente (skipList) não precisa da lista nem do resumo: evita agregar todos os clientes.
  const needsList = !(skipList && selectedClientId)
  const report = needsList
    ? await loadCustomersReport(supabase, {
        ...filters,
        searchTerm: String(query.searchTerm || '').trim().toLowerCase(),
        focus: parseCustomersFocus(query.focus),
        sortBy,
        sortOrder
      })
    : null
  const items = report?.items ?? []
  const summary = report?.summary ?? null

  const { data: paginatedItems, pagination } = paginate(items, page, pageSize)

  const result: { data: {
    items: typeof paginatedItems
    pagination: typeof pagination
    sort: { sortBy: string, sortOrder: 'asc' | 'desc' }
    summary: typeof summary
    previousSummary: NonNullable<typeof report>['previousSummary'] | null
    selectedCustomerDetail?: unknown
  } } = {
    data: {
      items: skipList ? [] : paginatedItems,
      pagination,
      sort: { sortBy, sortOrder },
      summary,
      previousSummary: report?.previousSummary ?? null
    }
  }

  if (selectedClientId) {
    const [clientRows, detail] = await Promise.all([
      fetchAllOrganizationRows<CustomerClientRow>(supabase, {
        table: 'clients',
        organizationId,
        eq: { id: selectedClientId },
        nullColumns: ['deleted_at']
      }),
      // detailScope=period: só as OS do período filtrado (mesmos números da linha da lista).
      // Padrão (history): histórico completo do cliente, ignora período. Os filtros da lista nunca se aplicam ao detalhe.
      callCustomersRpc(supabase, filters, { clientId: selectedClientId, ignorePeriod: query.detailScope !== 'period', ignoreFilters: true })
    ])
    const clientOrders = detail.orders ?? []
    const completed = clientOrders.filter(o => COMPLETED_STATUSES.includes(String(o?.status)))
    const estimated = clientOrders.filter(o => !COMPLETED_STATUSES.includes(String(o?.status)))
    const sum = (rows: CustomerOrderDetailRow[], field: 'total_amount' | 'amount_paid') => rows.reduce((s, o) => s + toNumber(o?.[field], 0), 0)
    const totalSpent = sum(completed, 'total_amount')
    const totalPaid = roundMoney(sum(completed, 'amount_paid'))
    result.data.selectedCustomerDetail = {
      client: clientRows[0],
      orders: clientOrders,
      stats: {
        totalSpent,
        totalPaid,
        totalPending: roundMoney(totalSpent - totalPaid),
        estimatedRevenue: sum(estimated, 'total_amount'),
        totalOrders: completed.length,
        estimatedOrders: estimated.length,
        averageTicket: completed.length > 0 ? totalSpent / completed.length : 0
      }
    }
  }

  return result
})
