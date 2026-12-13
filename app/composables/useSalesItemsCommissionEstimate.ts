import type { CommissionEstimateData, CommissionEstimateRow } from '../../lib/utils/commission-estimate'

interface EstimateResponse {
  data?: {
    estimate: CommissionEstimateData
    orders: number
    items: CommissionEstimateRow[]
    truncated: boolean
  }
}

type Source<T> = Ref<T> | ComputedRef<T>

/**
 * Comissão estimada (motor de regras sobre os itens) x lançada, por OS x funcionário, para a visão "Por OS concluída"
 * de Itens vendidos. Uma busca só alimenta o card, a lista de diferenças e o detalhe da OS.
 */
export function useSalesItemsCommissionEstimate(source: {
  dateFrom: Source<string | undefined>
  dateTo: Source<string | undefined>
  employeeIds: Source<string[]>
  enabled: Source<boolean>
}) {
  const requestFetch = useRequestFetch()
  const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined
  const active = computed(() => source.enabled.value && !!source.dateFrom.value && !!source.dateTo.value)

  const { data, status, error } = useAsyncData(
    () => `sales-items-commission-estimate-${source.dateFrom.value}-${source.dateTo.value}-${source.employeeIds.value.join(',')}-${active.value}`,
    async () => {
      if (!active.value) return null
      const res = await requestFetch<EstimateResponse>('/api/reports/sales-items-commission-estimate', {
        headers: requestHeaders,
        query: {
          dateFrom: source.dateFrom.value,
          dateTo: source.dateTo.value,
          employeeIds: source.employeeIds.value.length ? source.employeeIds.value : undefined
        }
      })
      return res.data ?? null
    },
    { watch: [source.dateFrom, source.dateTo, source.employeeIds, active], default: () => null }
  )

  const estimate = computed(() => data.value?.estimate ?? null)
  const rows = computed(() => data.value?.items ?? [])
  const truncated = computed(() => Boolean(data.value?.truncated))
  const loading = computed(() => status.value === 'pending')

  return { active, estimate, rows, truncated, loading, error }
}
