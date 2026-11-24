import type { WatchSource } from 'vue'

export interface CommissionReportItem {
  id: string
  employee_name: string
  order_number: string | null
  order_entry_date: string | null
  order_completion_date?: string | null
  order_status: string | null
  order_payment_status: string | null
  reference_date: string
  /** Vigência efetiva (due_date ?? reference_date). Pode faltar antes das migrations. */
  due_date?: string | null
  /** false = sem vigência gravada; due_date vem da data de referência. */
  due_date_is_stored?: boolean
  payment_date?: string | null
  amount: number
  status: string
}

export interface CommissionSummary {
  totalCommissions?: number
  totalPaid?: number
  totalPending?: number
  employeeCount?: number
  employeeCountWithCommission?: number
  count?: number
  pendingOverdue?: { count: number, total: number }
  unlaunched?: {
    total: number
    orders: number
    completed: { total: number, releasableNow: number, awaitingReceipt: number, orders: number, ordersByMode: { full: number, proportional: number } }
    inProgress: { total: number, orders: number }
  } | null
  unlaunchedUnavailable?: boolean
  paidCount?: number
  pendingCount?: number
}

export interface CommissionCharts {
  byEmployee: Array<{ name: string, total: number, paid: number, pending: number }>
  statusDistribution: Array<{ name: string, value: number, color: string }>
}

export interface CommissionEmployeeOption {
  value: string
  label: string
}

interface CommissionsReportResponse {
  data?: {
    items?: CommissionReportItem[]
    summary?: CommissionSummary
    pagination?: { totalItems?: number } | null
    charts?: CommissionCharts
    employees?: CommissionEmployeeOption[]
  }
}

export interface CommissionsListFilters {
  dateFrom: Ref<string>
  dateTo: Ref<string>
  selectedEmployees: Ref<string[]>
  commissionStatus: Ref<string[]>
  recordType: Ref<string[]>
  sortBy: Ref<string> | ComputedRef<string>
  sortOrder: Ref<string> | ComputedRef<string>
  // Visão "Personalizado" (pesquisa avançada). Ausentes = comportamento de "Por pagamento".
  dateField?: Ref<string> | ComputedRef<string>
  orderStatus?: Ref<string[]> | ComputedRef<string[]>
  orderPaymentStatus?: Ref<string[]> | ComputedRef<string[]>
  orderPaymentMethod?: Ref<string[]> | ComputedRef<string[]>
  searchTerm?: Ref<string> | ComputedRef<string>
}

/**
 * Owns the commissions report screen data: the paginated list (via
 * useInfiniteList, so paying/deleting a commission can softRefresh() in
 * place instead of resetting the whole table) plus the summary/charts/
 * employees aggregates that come bundled in the same API response.
 *
 * summary/charts/employees are computed server-side over the full filtered
 * dataset, not per-page (server/api/reports/commissions.get.ts) — so it's
 * safe to overwrite them from any fetcher call, including the parallel
 * page requests fired by softRefresh().
 */
export function useCommissionsReportList(filters: CommissionsListFilters, pageSize = 20) {
  const requestFetch = useRequestFetch()
  const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

  const summary = ref<CommissionSummary>({})
  const charts = ref<CommissionCharts>({ byEmployee: [], statusDistribution: [] })
  const employees = ref<CommissionEmployeeOption[]>([])

  const list = useInfiniteList<CommissionReportItem>(
    async ({ cursor, limit, signal }) => {
      const page = Math.floor(cursor / limit) + 1
      const res = await requestFetch<CommissionsReportResponse>('/api/reports/commissions', {
        headers: requestHeaders,
        signal,
        query: {
          dateFrom: filters.dateFrom.value,
          dateTo: filters.dateTo.value,
          // Base de data: "Por pagamento" usa a vigência; "Personalizado" deixa escolher (o servidor valida o valor).
          dateField: filters.dateField?.value || 'due',
          page,
          pageSize: limit,
          employeeIds: filters.selectedEmployees.value.length ? filters.selectedEmployees.value : undefined,
          status: filters.commissionStatus.value.length ? filters.commissionStatus.value : undefined,
          recordType: filters.recordType.value.length ? filters.recordType.value : undefined,
          orderStatusFilters: filters.orderStatus?.value.length ? filters.orderStatus.value : undefined,
          paymentStatusFilters: filters.orderPaymentStatus?.value.length ? filters.orderPaymentStatus.value : undefined,
          paymentMethods: filters.orderPaymentMethod?.value.length ? filters.orderPaymentMethod.value : undefined,
          searchTerm: filters.searchTerm?.value || undefined,
          sortBy: filters.sortBy.value,
          sortOrder: filters.sortOrder.value
        }
      })
      summary.value = res.data?.summary ?? {}
      charts.value = res.data?.charts ?? { byEmployee: [], statusDistribution: [] }
      employees.value = res.data?.employees ?? []
      return {
        items: res.data?.items ?? [],
        total: res.data?.pagination?.totalItems ?? 0
      }
    },
    { pageSize }
  )

  watch(
    [
      filters.dateFrom, filters.dateTo, filters.selectedEmployees, filters.commissionStatus,
      filters.recordType, filters.sortBy, filters.sortOrder,
      filters.dateField, filters.orderStatus, filters.orderPaymentStatus, filters.orderPaymentMethod, filters.searchTerm
    ].filter(Boolean) as WatchSource[],
    () => list.reset()
  )

  return { ...list, summary, charts, employees }
}
