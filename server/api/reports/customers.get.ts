import { createError, defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import { assertValidDateRange, toNumber, qArr, paginate, sortFactor, roundMoney } from '../../utils/report-helpers'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { enforceReportAccess } from '../../utils/license'

// Receita total = OS concluídas; receita estimada = OS em aberto/andamento; orçamento e canceladas ficam
// fora (regra no SQL da RPC report_customers, migration 118, mesma semântica da visão geral).
// A RPC devolve uma linha por cliente; busca, ordenação, paginação e resumo ficam aqui.

interface CustomerClientRow { id: string | number, name?: string | null }
interface CustomerAggregateRow {
  id: string
  name?: string | null
  totalSpent?: unknown
  estimatedRevenue?: unknown
  totalPaid?: unknown
  totalOrders?: unknown
  estimatedOrders?: unknown
  lastVisit?: string | null
}
interface CustomerOrderDetailRow { status?: string | null, total_amount?: unknown, amount_paid?: unknown }
interface CustomersRpcResult { clients?: CustomerAggregateRow[] | null, orders?: CustomerOrderDetailRow[] | null }

const COMPLETED_STATUSES = ['completed', 'invoiced', 'delivered']

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.customers', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'customers')

  const query = getQuery(event)

  const sortBy = ['name', 'totalSpent', 'estimatedRevenue', 'totalPaid', 'totalPending', 'totalOrders', 'lastVisit', 'averageTicket'].includes(query.sortBy as string) ? String(query.sortBy) : 'totalSpent'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))
  const searchTerm = String(query.searchTerm || '').trim().toLowerCase()
  const selectedClientId = query.selectedClientId ? String(query.selectedClientId) : null
  const skipList = query.skipList === 'true'
  assertValidDateRange(query.dateFrom, query.dateTo)
  const orderStatusFilters = qArr(query.orderStatusFilters as string | string[] | undefined)
  const paymentStatusFilters = qArr(query.paymentStatusFilters as string | string[] | undefined)

  async function callReport(clientId: string | null): Promise<CustomersRpcResult> {
    const { data, error } = await supabase.rpc('report_customers', {
      p_organization_id: organizationId,
      p_from: dayKeyBRT(query.dateFrom as string),
      p_to: dayKeyBRT(query.dateTo as string),
      p_order_statuses: orderStatusFilters,
      p_payment_statuses: paymentStatusFilters,
      p_client_id: clientId
    })
    if (error) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o relatório de clientes' })
    return (data ?? {}) as CustomersRpcResult
  }

  // O detalhe de um cliente (skipList) não precisa da lista nem do resumo: evita a agregação de todos os clientes.
  const needsList = !(skipList && selectedClientId)
  let items = needsList
    ? ((await callReport(null)).clients ?? []).map((c) => {
        const totalSpent = toNumber(c.totalSpent, 0)
        const totalPaid = toNumber(c.totalPaid, 0)
        const totalOrders = toNumber(c.totalOrders, 0)
        return {
          id: String(c.id),
          name: c.name || 'Cliente removido',
          totalSpent,
          estimatedRevenue: toNumber(c.estimatedRevenue, 0),
          totalPaid,
          totalPending: roundMoney(totalSpent - totalPaid),
          totalOrders,
          estimatedOrders: toNumber(c.estimatedOrders, 0),
          lastVisit: c.lastVisit ?? null,
          averageTicket: totalOrders > 0 ? totalSpent / totalOrders : 0
        }
      })
    : []

  // Resumo reflete período e filtros, não o texto da busca.
  const summary = {
    totalRevenue: items.reduce((s, i) => s + i.totalSpent, 0),
    estimatedRevenue: items.reduce((s, i) => s + i.estimatedRevenue, 0),
    totalActiveClients: items.length,
    totalOrders: items.reduce((s, i) => s + i.totalOrders, 0),
    estimatedOrders: items.reduce((s, i) => s + i.estimatedOrders, 0)
  }

  if (searchTerm) items = items.filter(i => i.name.toLowerCase().includes(searchTerm))

  const factor = sortFactor(sortOrder)
  items.sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'estimatedRevenue') return (a.estimatedRevenue - b.estimatedRevenue) * factor
    if (sortBy === 'totalOrders') return (a.totalOrders - b.totalOrders) * factor
    if (sortBy === 'totalPending') return (a.totalPending - b.totalPending) * factor
    if (sortBy === 'totalPaid') return (a.totalPaid - b.totalPaid) * factor
    if (sortBy === 'lastVisit') return String(a.lastVisit || '').localeCompare(String(b.lastVisit || '')) * factor
    if (sortBy === 'averageTicket') return (a.averageTicket - b.averageTicket) * factor
    return (a.totalSpent - b.totalSpent) * factor
  })

  const { data: paginatedItems, pagination } = paginate(items, page, pageSize)

  const result: { data: {
    items: typeof paginatedItems
    pagination: typeof pagination
    sort: { sortBy: string, sortOrder: 'asc' | 'desc' }
    summary: typeof summary
    selectedCustomerDetail?: unknown
  } } = {
    data: {
      items: skipList ? [] : paginatedItems,
      pagination,
      sort: { sortBy, sortOrder },
      summary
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
      callReport(selectedClientId)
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
