// Filtros e ordenação da Visão 2 do relatório de Comissões ("Por conclusão da OS").
// Valores vindos da URL/localStorage não são confiáveis: tudo passa por estas funções antes de ir ao servidor.
export const COMPLETION_ORDER_STATUS_VALUES = ['completed', 'invoiced', 'delivered'] as const
// Mesmas três situações de pagamento da página de Ordens de Serviço (Pendente, Parcial, Pago).
export const COMPLETION_PAYMENT_STATUS_VALUES = ['pending', 'partial', 'paid'] as const
export const COMPLETION_PAYMENT_METHOD_VALUES = ['cash', 'pix', 'credit_card', 'debit_card', 'bank_transfer', 'no_payment_method'] as const
export const COMPLETION_SORT_VALUES = ['order', 'employee', 'remaining', 'entitled', 'completion'] as const
export const COMPLETION_LAUNCH_STATE_VALUES = ['all', 'launched', 'unlaunched'] as const

export type CompletionSortKey = typeof COMPLETION_SORT_VALUES[number]
export type CompletionLaunchStateValue = typeof COMPLETION_LAUNCH_STATE_VALUES[number]

/** Mantém só valores permitidos (sem repetição), preservando a ordem. Entrada que não é array vira []. */
export function pickAllowed(value: unknown, allowed: readonly string[]): string[] {
  const list = Array.isArray(value) ? value : []
  return [...new Set(list.map(v => String(v).trim()).filter(v => allowed.includes(v)))]
}

export function normalizeCompletionSort(value: unknown): CompletionSortKey {
  return (COMPLETION_SORT_VALUES as readonly string[]).includes(String(value)) ? String(value) as CompletionSortKey : 'completion'
}

export function normalizeCompletionSortOrder(value: unknown): 'asc' | 'desc' {
  return value === 'asc' ? 'asc' : 'desc'
}

export function normalizeCompletionLaunchState(value: unknown): CompletionLaunchStateValue {
  return value === 'launched' || value === 'unlaunched' ? value : 'all'
}

export interface CompletionQueryInput {
  dateFrom: string
  dateTo: string
  employeeIds: string[]
  /** Opcional: a tela não filtra mais por status da OS (vazio = Concluída, Faturada e Entregue, no servidor). */
  orderStatus?: string[]
  paymentStatus: string[]
  paymentMethods: string[]
  launchState: unknown
  searchTerm: string
  sortBy: unknown
  sortOrder: unknown
}

/** Query do GET /api/reports/commissions-by-completion (campos vazios são omitidos). */
export function buildCompletionQuery(input: CompletionQueryInput): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    sortBy: normalizeCompletionSort(input.sortBy),
    sortOrder: normalizeCompletionSortOrder(input.sortOrder)
  }
  const orderStatus = pickAllowed(input.orderStatus ?? [], COMPLETION_ORDER_STATUS_VALUES)
  const paymentStatus = pickAllowed(input.paymentStatus, COMPLETION_PAYMENT_STATUS_VALUES)
  const paymentMethods = pickAllowed(input.paymentMethods, COMPLETION_PAYMENT_METHOD_VALUES)
  const employeeIds = (input.employeeIds ?? []).map(String).filter(Boolean)
  const launchState = normalizeCompletionLaunchState(input.launchState)
  const searchTerm = String(input.searchTerm ?? '').trim()
  if (employeeIds.length) query.employeeIds = employeeIds
  if (orderStatus.length) query.orderStatus = orderStatus
  if (paymentStatus.length) query.paymentStatusFilters = paymentStatus
  if (paymentMethods.length) query.paymentMethods = paymentMethods
  if (launchState !== 'all') query.launchState = launchState
  if (searchTerm) query.searchTerm = searchTerm
  return query
}
