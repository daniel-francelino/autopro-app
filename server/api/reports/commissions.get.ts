import { defineEventHandler, getQuery, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import { parseDateRange, formatDateKey, toNumber, qArr, normalizeStatusFilters, roundMoney } from '../../utils/report-helpers'
import { normalizeCommissionDateField } from '../../utils/commission-date-filter'
import { computeUnlaunchedCommissions, fetchCommissionOrdersByIds, loadCommissionBase, type UnlaunchedBreakdown } from '../../utils/report-overview-commissions'
import { OLD_COMMISSION_THRESHOLD_DAYS } from '../../../lib/utils/commission-aging'
import type { EmployeeNameRecord } from '../../types/reports'

interface CommissionSummary {
  total: number
  paid: number
  pending: number
  count: number
  totalCommissions: number
  totalPaid: number
  totalPending: number
  employeeCount: number
  // Funcionários com total > 0 (base da média por funcionário).
  employeeCountWithCommission: number
  // Comissões (sem bônus) pendentes com VIGÊNCIA (COALESCE(due_date, reference_date)) há mais de OLD_COMMISSION_THRESHOLD_DAYS dias (BRT), mesmos filtros/totais do período.
  pendingOverdue: { count: number, total: number }
  // Contagens de comissões (sem bônus) pagas/pendentes do período, para os detalhes dos cards.
  paidCount: number
  pendingCount: number
  // Pendentes só de OS concluídas (Concluída, Faturada ou Entregue): base do card "Pendentes" (migration 123).
  // null = banco sem a migration 123 (a tela cai nos pendentes gerais).
  pendingCompleted: { total: number, count: number, overdue: { count: number, total: number } } | null
  // Estimativa: comissão das OS do período ainda não lançada (direito do plano menos o já lançado). null = não se aplica aos filtros.
  // Separado em OS concluídas (liberável agora x aguardando recebimento, conforme o modo de liberação da OS) e OS em andamento.
  unlaunched: { total: number, orders: number, completed: UnlaunchedBreakdown['completed'], inProgress: UnlaunchedBreakdown['inProgress'] } | null
  // true quando o "a lançar" se aplica aos filtros mas o cálculo falhou (a tela mostra o card como indisponível).
  unlaunchedUnavailable: boolean
}

interface CommissionsRpcResult {
  items?: unknown[]
  pagination?: { page: number, pageSize: number, totalItems: number, totalPages: number }
  summary?: {
    paid?: number
    pending?: number
    paidCount?: number
    pendingCount?: number
    pendingCompleted?: number
    pendingCompletedCount?: number
    pendingCompletedOverdue?: { count: number, total: number }
    count?: number
    pendingOverdue?: { count: number, total: number }
    employeeCount?: number
    employeeCountWithCommission?: number
  }
  byEmployee?: Array<{ name: string, total: number, paid: number, pending: number, pendingCompleted?: number }>
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.commissions', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const query = getQuery(event)

  const { dateFrom, dateTo } = parseDateRange(query.dateFrom as string, query.dateTo as string)
  // 'due' (vigência) é o valor canônico; 'generation' segue aceito como alias legado (mesma base na RPC).
  const dateField = normalizeCommissionDateField(query.dateField)
  const employeeIds = qArr(query.employeeIds as string | string[] | undefined)
  const employeeId = query.employeeId && query.employeeId !== 'all' ? String(query.employeeId) : null
  // BL-14: status/recordType aceitam multiplos valores (array ou lista separada por virgula).
  const statusFilters = normalizeStatusFilters(qArr(query.status as string | string[] | undefined).flatMap(value => String(value).split(',')).filter(value => value.trim() && value.trim() !== 'all'))
  const orderStatusFilters = qArr(query.orderStatusFilters as string | string[] | undefined)
  const paymentStatusFilters = qArr(query.paymentStatusFilters as string | string[] | undefined)
  const paymentMethods = qArr(query.paymentMethods as string | string[] | undefined)
  const recordTypes = qArr(query.recordType as string | string[] | undefined).flatMap(value => String(value).split(',')).map(value => value.trim()).filter(value => value && value !== 'all')
  const searchTerm = String(query.searchTerm || '').trim().toLowerCase()
  const sortBy = ['employee', 'order', 'date', 'amount', 'status'].includes(query.sortBy as string) ? String(query.sortBy) : 'date'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))

  const fromKey = dateFrom ? formatDateKey(dateFrom) : null
  const toKey = dateTo ? formatDateKey(dateTo) : null
  const employeeFilterIds = employeeIds.length > 0 ? employeeIds.map(String) : (employeeId ? [employeeId] : [])

  // Filtros, totais, gráfico e a página da lista são calculados no banco (RPC report_commissions, migration 121).
  const [{ data: rpcData, error: rpcError }, employees] = await Promise.all([
    supabase.rpc('report_commissions', {
      p_organization_id: organizationId,
      p_from: fromKey,
      p_to: toKey,
      p_date_field: dateField,
      p_employee_ids: employeeFilterIds,
      p_statuses: statusFilters,
      p_record_types: recordTypes,
      p_order_statuses: orderStatusFilters,
      p_payment_statuses: paymentStatusFilters,
      p_payment_methods: paymentMethods,
      p_search: searchTerm,
      p_sort_by: sortBy,
      p_sort_order: sortOrder,
      p_page: page,
      p_page_size: pageSize,
      p_old_days: OLD_COMMISSION_THRESHOLD_DAYS
    }),
    fetchAllOrganizationRows<EmployeeNameRecord>(supabase, {
      table: 'employees',
      organizationId,
      nullColumns: ['deleted_at']
    })
  ])
  if (rpcError) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o relatório de comissões' })
  const rpc = (rpcData ?? {}) as CommissionsRpcResult
  const rs = rpc.summary ?? {}

  const paidCommissions = roundMoney(toNumber(rs.paid, 0))
  const pendingCommissions = roundMoney(toNumber(rs.pending, 0))
  // COM-12 / D8: total = pago + pendente (canceladas fora).
  const totalCommissions = roundMoney(paidCommissions + pendingCommissions)

  const summary: CommissionSummary = {
    total: totalCommissions,
    paid: paidCommissions,
    pending: pendingCommissions,
    count: toNumber(rs.count, 0),
    totalCommissions,
    totalPaid: paidCommissions,
    totalPending: pendingCommissions,
    employeeCount: toNumber(rs.employeeCount, 0),
    employeeCountWithCommission: toNumber(rs.employeeCountWithCommission, 0),
    paidCount: toNumber(rs.paidCount, 0),
    pendingCount: toNumber(rs.pendingCount, 0),
    pendingOverdue: {
      count: toNumber(rs.pendingOverdue?.count, 0),
      total: roundMoney(toNumber(rs.pendingOverdue?.total, 0))
    },
    pendingCompleted: rs.pendingCompleted === undefined
      ? null
      : {
          total: roundMoney(toNumber(rs.pendingCompleted, 0)),
          count: toNumber(rs.pendingCompletedCount, 0),
          overdue: {
            count: toNumber(rs.pendingCompletedOverdue?.count, 0),
            total: roundMoney(toNumber(rs.pendingCompletedOverdue?.total, 0))
          }
        },
    unlaunched: null,
    unlaunchedUnavailable: false
  }

  // "A lançar": no período por Conclusão da OS e por Pagamento (híbrido: o não pago segue a conclusão da OS; a OS ainda não tem
  // registro de comissão, logo sem referência/pagamento). Fora disso (Entrada, Vigência) não se aplica
  // e quando os filtros não a descaracterizam (status que exclui pendente, tipo sem comissão, filtros de pagamento da OS). Mesma base e mesma função da Visão Geral. Complementar:
  // se falhar, o relatório segue sem o card.
  const unlaunchedApplies = (dateField === 'completion' || dateField === 'payment')
    && (recordTypes.length === 0 || recordTypes.includes('commission'))
    && (statusFilters.length === 0 || statusFilters.includes('pending'))
    && paymentStatusFilters.length === 0
    && paymentMethods.length === 0
  if (unlaunchedApplies && fromKey && toKey) {
    try {
      let employeeFilter: Set<string> | null = employeeFilterIds.length > 0 ? new Set(employeeFilterIds) : null
      if (searchTerm) {
        const byName = new Set(employees.filter(e => String(e.name || '').toLowerCase().includes(searchTerm)).map(e => String(e.id)))
        employeeFilter = employeeFilter ? new Set([...employeeFilter].filter(id => byName.has(id))) : byName
      }
      const base = await loadCommissionBase(supabase, organizationId, fromKey, toKey, orderStatusFilters)
      const u = await computeUnlaunchedCommissions(supabase, organizationId, {
        orders: await fetchCommissionOrdersByIds(supabase, organizationId, base.orderIds),
        launched: base.launched,
        orderStates: base.orderStates,
        activeEmployeeIds: new Set(employees.map(e => String(e.id))),
        employeeFilter
      })
      summary.unlaunched = { total: u.unlaunched, orders: u.unlaunchedOrders, completed: u.completed, inProgress: u.inProgress }
    } catch (err) {
      summary.unlaunchedUnavailable = true
      console.error('[commissions] a lançar falhou:', err instanceof Error ? err.message : err)
    }
  }

  const employeeChartData = (rpc.byEmployee ?? []).map(entry => ({
    name: entry.name,
    total: roundMoney(toNumber(entry.total, 0)),
    paid: roundMoney(toNumber(entry.paid, 0)),
    pending: roundMoney(toNumber(entry.pending, 0)),
    pendingCompleted: entry.pendingCompleted === undefined ? undefined : roundMoney(toNumber(entry.pendingCompleted, 0))
  }))

  const statusDistribution = [
    { name: 'Pagas', value: paidCommissions, color: '#22c55e' },
    { name: 'Pendentes', value: pendingCommissions, color: '#f59e0b' }
  ]

  const pagination = rpc.pagination ?? { page: 1, pageSize, totalItems: 0, totalPages: 1 }

  return {
    data: {
      items: rpc.items ?? [],
      pagination,
      sort: { sortBy, sortOrder },
      summary,
      charts: { byEmployee: employeeChartData, statusDistribution },
      employees: employees.map(employee => ({
        value: employee.id,
        label: employee.name || 'Unknown'
      }))
    }
  }
})
