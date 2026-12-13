// D3: histórico de OS (cliente/veículo) só é exibido com orders.read e sem 403 do servidor.
// Sem permissão nunca mostrar totais zerados nem "nenhuma OS".
export function isForbiddenError(err: unknown): boolean {
  const e = err as { statusCode?: number, status?: number, response?: { status?: number } } | null | undefined
  return (e?.statusCode ?? e?.status ?? e?.response?.status) === 403
}

export function canShowOrderHistory(canReadOrders: boolean, errorStatus?: unknown): boolean {
  if (!canReadOrders) return false
  return !isForbiddenError(errorStatus)
}
