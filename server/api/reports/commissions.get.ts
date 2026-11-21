import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import { parseDateRange, toNumber, qArr, paginate, sortFactor, normalizeReportStatus, normalizeStatusFilters, roundMoney, matchesPaymentMethodFilter } from '../../utils/report-helpers'
import { matchesCommissionDateField, normalizeCommissionDateField, commissionSortDate } from '../../utils/commission-date-filter'
import { isOldCommissionReference } from '../../../lib/utils/commission-aging'
import type { EmployeeNameRecord, CommissionReportOrderRecord } from '../../types/reports'

interface EmployeeFinancialRecord {
  id: string
  employee_id?: string | null
  service_order_id?: string | null
  reference_date?: string | null
  payment_date?: string | null
  amount?: number | string | null
  status?: string | null
  record_type?: string | null
}

interface NormalizedCommissionRecord extends EmployeeFinancialRecord {
  status: 'paid' | 'pending' | 'cancelled'
}

interface EnrichedCommissionRecord extends NormalizedCommissionRecord {
  employee_name: string
  order_number: string | number
  order_status: string | null
  order_payment_status: 'paid' | 'pending' | 'cancelled' | null
  order_client_name: string | null
  order_entry_date: string | null
  order_completion_date: string | null
  order_total_amount: number
  undated_pending: boolean
}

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
  pendingWithoutDate: { count: number, total: number }
  // Comissões (sem bônus) pendentes com referência há mais de OLD_COMMISSION_THRESHOLD_DAYS dias (BRT), mesmos filtros/totais do período.
  pendingOverdue: { count: number, total: number }
  // Contagens de comissões (sem bônus) pagas/pendentes do período, para os detalhes dos cards.
  paidCount: number
  pendingCount: number
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.commissions', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const query = getQuery(event)

  const { dateFrom, dateTo } = parseDateRange(query.dateFrom as string, query.dateTo as string)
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

  const [records, orders, employees] = await Promise.all([
    fetchAllOrganizationRows<EmployeeFinancialRecord>(supabase, {
      table: 'employee_financial_records',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'reference_date' }
    }),
    fetchAllOrganizationRows<CommissionReportOrderRecord>(supabase, {
      table: 'service_orders',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'created_at' }
    }),
    fetchAllOrganizationRows<EmployeeNameRecord>(supabase, {
      table: 'employees',
      organizationId,
      nullColumns: ['deleted_at']
    })
  ])

  const employeesMap = new Map<string, EmployeeNameRecord>(employees.map(employee => [String(employee.id), employee]))
  const ordersMap = new Map<string, CommissionReportOrderRecord>(orders.map(order => [String(order.id || ''), order]))

  const filteredRecords = records.filter((record) => {
    const order = record?.service_order_id ? ordersMap.get(String(record.service_order_id)) : null

    // Single date-field filter (entry/generation/payment); bonus rows use reference_date for 'entry'.
    if (!matchesCommissionDateField(record, order, dateField, { dateFrom, dateTo })) return false

    if (employeeIds.length > 0) {
      if (!employeeIds.includes(String(record?.employee_id || ''))) return false
    } else if (employeeId && record?.employee_id !== employeeId) {
      return false
    }

    if (paymentStatusFilters.length > 0) {
      const orderPaymentStatus = normalizeReportStatus(order?.payment_status)
      if (!paymentStatusFilters.includes(orderPaymentStatus)) return false
    }

    const recordStatus = normalizeReportStatus(record?.status)
    if (statusFilters.length > 0 && !statusFilters.includes(recordStatus)) return false

    if (orderStatusFilters.length > 0) {
      const orderStatus = String(order?.status || '')
      if (!orderStatus || !orderStatusFilters.includes(orderStatus)) return false
    }

    if (paymentMethods.length > 0) {
      if (!matchesPaymentMethodFilter(paymentMethods, order?.payment_method)) return false
    }

    if (recordTypes.length > 0 && !recordTypes.includes(String(record?.record_type || ''))) return false

    if (searchTerm) {
      const employeeName = String(employeesMap.get(String(record?.employee_id || ''))?.name || '').toLowerCase()
      if (!employeeName.includes(searchTerm)) return false
    }

    return true
  })

  const normalizedRecords: NormalizedCommissionRecord[] = filteredRecords.map(record => ({
    ...record,
    status: normalizeReportStatus(record?.status)
  }))

  // Bonus rows can be part of normalizedRecords (e.g. no recordType filter,
  // "Todos") but the headline "Total de comissões" must never blend the two
  // — always sum commission-only here, independent of which record types
  // the active filter lets into the list/table.
  // BL-24 / D8 B: no modo "pagamento", pendentes sem payment_date formam o grupo
  // "Pendentes sem data", fora dos totais do periodo (continuam na lista, sinalizados).
  const isUndatedPending = (record: NormalizedCommissionRecord) =>
    dateField === 'payment' && !record?.payment_date && record.status === 'pending'
  const periodRecords = normalizedRecords.filter(record => !isUndatedPending(record))
  const undatedPendingCommissions = normalizedRecords
    .filter(record => isUndatedPending(record) && String(record?.record_type || '') === 'commission')
  const commissionOnlyRecords = periodRecords.filter(record => String(record?.record_type || '') === 'commission')
  const paidCommissions = roundMoney(commissionOnlyRecords
    .filter(record => record.status === 'paid')
    .reduce((sum, record) => sum + toNumber(record?.amount, 0), 0))
  const pendingCommissions = roundMoney(commissionOnlyRecords
    .filter(record => record.status === 'pending')
    .reduce((sum, record) => sum + toNumber(record?.amount, 0), 0))
  const overdueCommissions = commissionOnlyRecords
    .filter(record => record.status === 'pending' && isOldCommissionReference(record?.reference_date))
  // Modo "pagamento": pendentes sem payment_date ficam fora do periodo, mas continuam contando como atrasadas pela reference_date.
  const overdueUndated = undatedPendingCommissions.filter(record => isOldCommissionReference(record?.reference_date))
  const overdueAll = [...overdueCommissions, ...overdueUndated]
  // COM-12 / D8: total = pago + pendente (canceladas fora).
  const totalCommissions = roundMoney(paidCommissions + pendingCommissions)

  const summary: CommissionSummary = {
    total: totalCommissions,
    paid: paidCommissions,
    pending: pendingCommissions,
    count: periodRecords.length,
    totalCommissions,
    totalPaid: paidCommissions,
    totalPending: pendingCommissions,
    employeeCount: 0,
    employeeCountWithCommission: 0,
    paidCount: commissionOnlyRecords.filter(record => record.status === 'paid').length,
    pendingCount: commissionOnlyRecords.filter(record => record.status === 'pending').length,
    pendingOverdue: {
      count: overdueAll.length,
      total: roundMoney(overdueAll.reduce((sum, record) => sum + toNumber(record?.amount, 0), 0))
    },
    pendingWithoutDate: {
      count: undatedPendingCommissions.length,
      total: roundMoney(undatedPendingCommissions.reduce((sum, record) => sum + toNumber(record?.amount, 0), 0))
    }
  }

  const byEmployeeMap: Record<string, { name: string, total: number, paid: number, pending: number }> = {}
  // Same definition as the KPI: commission-only (bonus excluded), pending only when pending.
  for (const record of commissionOnlyRecords) {
    const employeeName = String(employeesMap.get(String(record?.employee_id || ''))?.name || 'Unknown')
    if (!byEmployeeMap[employeeName]) {
      byEmployeeMap[employeeName] = { name: employeeName, total: 0, paid: 0, pending: 0 }
    }
    const amount = toNumber(record?.amount, 0)
    // total = pago + pendente (canceladas fora, COM-12 / D8)
    if (record.status === 'paid') {
      byEmployeeMap[employeeName].paid += amount
      byEmployeeMap[employeeName].total += amount
    } else if (record.status === 'pending') {
      byEmployeeMap[employeeName].pending += amount
      byEmployeeMap[employeeName].total += amount
    }
  }

  const employeeChartData = Object.values(byEmployeeMap).map(entry => ({
    name: entry.name,
    total: roundMoney(entry.total),
    paid: roundMoney(entry.paid),
    pending: roundMoney(entry.pending)
  })).sort((employeeA, employeeB) => employeeB.total - employeeA.total)
  summary.employeeCount = employeeChartData.length
  summary.employeeCountWithCommission = employeeChartData.filter(entry => entry.total > 0).length

  const statusDistribution = [
    { name: 'Pagas', value: paidCommissions, color: '#22c55e' },
    { name: 'Pendentes', value: pendingCommissions, color: '#f59e0b' }
  ]

  const enrichedRecords: EnrichedCommissionRecord[] = normalizedRecords.map((record) => {
    const order = record?.service_order_id ? ordersMap.get(String(record.service_order_id)) : null
    return {
      ...record,
      undated_pending: isUndatedPending(record),
      employee_name: String(employeesMap.get(String(record?.employee_id || ''))?.name || 'Unknown'),
      order_number: order?.number || 'N/A',
      order_status: order?.status || null,
      order_payment_status: order?.payment_status ? normalizeReportStatus(order.payment_status) : null,
      order_client_name: order?.client_name || null,
      order_entry_date: order?.entry_date || null,
      order_completion_date: order?.completion_date || null,
      order_total_amount: toNumber(order?.total_amount, 0)
    }
  })

  const factor = sortFactor(sortOrder)
  enrichedRecords.sort((recordA, recordB) => {
    if (sortBy === 'employee') {
      return String(recordA.employee_name || '').localeCompare(String(recordB.employee_name || ''), 'pt-BR', { sensitivity: 'base' }) * factor
    }
    if (sortBy === 'order') {
      return String(recordA.order_number || '').localeCompare(String(recordB.order_number || ''), 'pt-BR', {
        sensitivity: 'base',
        numeric: true
      }) * factor
    }
    if (sortBy === 'amount') {
      return (toNumber(recordA?.amount, 0) - toNumber(recordB?.amount, 0)) * factor
    }
    if (sortBy === 'status') {
      return String(recordA?.status || '').localeCompare(String(recordB?.status || ''), 'pt-BR', { sensitivity: 'base' }) * factor
    }

    return commissionSortDate(recordA, dateField).localeCompare(commissionSortDate(recordB, dateField)) * factor
  })

  const { data: items, pagination } = paginate(enrichedRecords, page, pageSize)

  return {
    data: {
      items,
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
