import { defineEventHandler, getQuery, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import { toNumber, roundMoney } from '../../utils/report-helpers'
import { parseCommissionFilters, buildReportCommissionsArgs } from '../../utils/commission-report-filters'
import { computeUnlaunchedCommissions, fetchCommissionOrdersByIds, loadCommissionBase, type UnlaunchedBreakdown } from '../../utils/report-overview-commissions'
import { OVERDUE_COMMISSION_DAYS } from '../../../lib/utils/commission-aging'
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
  // Comissões (sem bônus) pendentes com VIGÊNCIA (COALESCE(due_date, reference_date)) há mais de OVERDUE_COMMISSION_DAYS dias (BRT), mesmos filtros/totais do período.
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

  const filters = parseCommissionFilters(query)
  const { fromKey, toKey, dateField, employeeFilterIds, statusFilters, recordTypes, orderStatusFilters, paymentStatusFilters, paymentMethods, searchTerm, sortBy, sortOrder } = filters
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))

  // Filtros, totais, gráfico e a página da lista são calculados no banco (RPC report_commissions, migration 121).
  const [{ data: rpcData, error: rpcError }, employees] = await Promise.all([
    supabase.rpc('report_commissions', buildReportCommissionsArgs(filters, organizationId, page, pageSize, OVERDUE_COMMISSION_DAYS)),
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
