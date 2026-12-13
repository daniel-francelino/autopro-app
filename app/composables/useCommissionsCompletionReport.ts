import { buildCompletionQuery } from '../../lib/utils/commission-completion-filters'
import { EMPTY_COMMISSION_ESTIMATE, type CommissionEstimateData } from '../../lib/utils/commission-estimate'

export interface CompletionReportItem {
  orderId: string
  orderNumber: string | null
  orderStatus: string
  orderPaymentStatus: string | null
  paymentMethod: string | null
  completionDate: string | null
  employeeId: string
  employeeName: string
  entitled: number
  launched: number
  remaining: number
  releasableNow: number
  releaseMode: 'full' | 'proportional' | null
  state: 'launched' | 'partial' | 'unlaunched'
  noEntitlement: boolean
}

export interface CompletionReportSummary {
  orders: number
  ordersLaunched: number
  ordersUnlaunched: number
  launchedTotal: number
  launchedPaid: number
  launchedPending: number
  unlaunched: { total: number, orders: number, releasableNow: number, awaitingReceipt: number }
  estimate: CommissionEstimateData
}

export interface CompletionReportData {
  summary: CompletionReportSummary
  items: CompletionReportItem[]
  truncated: boolean
  employees: Array<{ value: string, label: string }>
}

type Source<T> = Ref<T> | ComputedRef<T>

export interface CompletionReportFilters {
  dateFrom: Source<string>
  dateTo: Source<string>
  selectedEmployees: Source<string[]>
  paymentStatus: Source<string[]>
  paymentMethods: Source<string[]>
  launchState: Source<string>
  searchTerm: Source<string>
  sortBy: Source<string>
  sortOrder: Source<string>
}

export const EMPTY_COMPLETION_SUMMARY: CompletionReportSummary = {
  orders: 0,
  ordersLaunched: 0,
  ordersUnlaunched: 0,
  launchedTotal: 0,
  launchedPaid: 0,
  launchedPending: 0,
  unlaunched: { total: 0, orders: 0, releasableNow: 0, awaitingReceipt: 0 },
  estimate: EMPTY_COMMISSION_ESTIMATE
}

/**
 * Visão 2 do relatório de Comissões: carrega o payload único (resumo + todas as linhas até o teto do servidor).
 * Sem paginação no servidor; a tabela pagina no cliente. Recarrega quando qualquer filtro muda.
 * Respostas fora de ordem são descartadas (só a última requisição vale).
 */
export function useCommissionsCompletionReport(filters: CompletionReportFilters) {
  const requestFetch = useRequestFetch()

  const summary = ref<CompletionReportSummary>({ ...EMPTY_COMPLETION_SUMMARY, unlaunched: { ...EMPTY_COMPLETION_SUMMARY.unlaunched } })
  const items = ref<CompletionReportItem[]>([])
  const employees = ref<Array<{ value: string, label: string }>>([])
  const truncated = ref(false)
  const isLoading = ref(true)
  const error = ref<string | null>(null)

  let requestId = 0
  let controller: AbortController | null = null

  async function load() {
    const current = ++requestId
    controller?.abort()
    controller = new AbortController()
    isLoading.value = true
    error.value = null
    try {
      const res = await requestFetch<{ data?: CompletionReportData }>('/api/reports/commissions-by-completion', {
        signal: controller.signal,
        query: buildCompletionQuery({
          dateFrom: filters.dateFrom.value,
          dateTo: filters.dateTo.value,
          employeeIds: filters.selectedEmployees.value,
          paymentStatus: filters.paymentStatus.value,
          paymentMethods: filters.paymentMethods.value,
          launchState: filters.launchState.value,
          searchTerm: filters.searchTerm.value,
          sortBy: filters.sortBy.value,
          sortOrder: filters.sortOrder.value
        })
      })
      if (current !== requestId) return
      const data = res.data
      summary.value = data?.summary ?? { ...EMPTY_COMPLETION_SUMMARY }
      items.value = data?.items ?? []
      employees.value = data?.employees ?? []
      truncated.value = Boolean(data?.truncated)
    } catch (err) {
      if (current !== requestId) return
      const e = err as { name?: string, data?: { statusMessage?: string } } | null
      if (e?.name === 'AbortError') return
      // Não mantém dados antigos na tela quando a consulta nova falhou.
      items.value = []
      summary.value = { ...EMPTY_COMPLETION_SUMMARY }
      truncated.value = false
      error.value = e?.data?.statusMessage || 'Não foi possível carregar o relatório. Tente novamente.'
    } finally {
      if (current === requestId) isLoading.value = false
    }
  }

  watch(
    [
      filters.dateFrom, filters.dateTo, filters.selectedEmployees, filters.paymentStatus,
      filters.paymentMethods, filters.launchState, filters.searchTerm, filters.sortBy, filters.sortOrder
    ],
    () => { void load() },
    { deep: true }
  )

  onBeforeUnmount(() => {
    requestId++
    controller?.abort()
  })

  return { summary, items, employees, truncated, isLoading, error, load }
}
