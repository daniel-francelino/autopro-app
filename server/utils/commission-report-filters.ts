import { parseDateRange, formatDateKey, qArr, normalizeStatusFilters } from './report-helpers'
import { normalizeCommissionDateField, type CommissionDateField } from './commission-date-filter'

export interface ParsedCommissionFilters {
  fromKey: string | null
  toKey: string | null
  dateField: CommissionDateField
  employeeFilterIds: string[]
  statusFilters: string[]
  recordTypes: string[]
  orderStatusFilters: string[]
  paymentStatusFilters: string[]
  paymentMethods: string[]
  searchTerm: string
  sortBy: string
  sortOrder: 'asc' | 'desc'
}

/**
 * Parse único dos filtros do relatório de comissões (Visão 1), compartilhado entre a tela (GET, query) e a exportação
 * (POST, body) para que tela e arquivo não divirjam. `input` é a query ou o body, com os mesmos nomes de campo.
 */
export function parseCommissionFilters(input: Record<string, unknown>): ParsedCommissionFilters {
  const { dateFrom, dateTo } = parseDateRange(input.dateFrom as string, input.dateTo as string)
  const employeeIds = qArr(input.employeeIds as string | string[] | undefined)
  const employeeId = input.employeeId && input.employeeId !== 'all' ? String(input.employeeId) : null
  return {
    fromKey: dateFrom ? formatDateKey(dateFrom) : null,
    toKey: dateTo ? formatDateKey(dateTo) : null,
    // 'due' (vigência) é o valor canônico; 'generation' segue aceito como alias legado (mesma base na RPC).
    dateField: normalizeCommissionDateField(input.dateField),
    employeeFilterIds: employeeIds.length > 0 ? employeeIds.map(String) : (employeeId ? [employeeId] : []),
    // BL-14: status/recordType aceitam multiplos valores (array ou lista separada por virgula).
    statusFilters: normalizeStatusFilters(qArr(input.status as string | string[] | undefined).flatMap(value => String(value).split(',')).filter(value => value.trim() && value.trim() !== 'all')),
    recordTypes: qArr(input.recordType as string | string[] | undefined).flatMap(value => String(value).split(',')).map(value => value.trim()).filter(value => value && value !== 'all'),
    orderStatusFilters: qArr(input.orderStatusFilters as string | string[] | undefined),
    paymentStatusFilters: qArr(input.paymentStatusFilters as string | string[] | undefined),
    paymentMethods: qArr(input.paymentMethods as string | string[] | undefined),
    searchTerm: String(input.searchTerm || '').trim().toLowerCase(),
    sortBy: ['employee', 'order', 'date', 'amount', 'status'].includes(input.sortBy as string) ? String(input.sortBy) : 'date',
    sortOrder: input.sortOrder === 'asc' ? 'asc' : 'desc'
  }
}

/** Argumentos da RPC report_commissions (migration 127) para uma página. */
export function buildReportCommissionsArgs(
  filters: ParsedCommissionFilters,
  organizationId: string,
  page: number,
  pageSize: number,
  oldDays: number
) {
  return {
    p_organization_id: organizationId,
    p_from: filters.fromKey,
    p_to: filters.toKey,
    p_date_field: filters.dateField,
    p_employee_ids: filters.employeeFilterIds,
    p_statuses: filters.statusFilters,
    p_record_types: filters.recordTypes,
    p_order_statuses: filters.orderStatusFilters,
    p_payment_statuses: filters.paymentStatusFilters,
    p_payment_methods: filters.paymentMethods,
    p_search: filters.searchTerm,
    p_sort_by: filters.sortBy,
    p_sort_order: filters.sortOrder,
    p_page: page,
    p_page_size: pageSize,
    p_old_days: oldDays
  }
}
