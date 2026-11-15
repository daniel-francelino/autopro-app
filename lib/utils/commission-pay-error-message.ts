export const COMMISSION_ALREADY_PAID_MESSAGE = 'Esta comissão já está paga.'
export const COMMISSION_PAY_GENERIC_ERROR_MESSAGE = 'Erro ao pagar comissão'

/** Mensagem do toast para falha no pagamento individual de comissão (409 = já paga). */
export function getCommissionPayErrorMessage(error: unknown): string {
  const e = error as {
    statusCode?: unknown
    status?: unknown
    response?: { status?: unknown }
    statusMessage?: unknown
    data?: { statusCode?: unknown, statusMessage?: unknown }
  } | null | undefined
  const codes = [e?.statusCode, e?.status, e?.response?.status, e?.data?.statusCode]
  if (codes.some(code => Number(code) === 409)) return COMMISSION_ALREADY_PAID_MESSAGE
  // Falha do desfazer: o aviso de possível inconsistência precisa chegar ao usuário.
  const message = [e?.statusMessage, e?.data?.statusMessage].find(m => typeof m === 'string' && /inconsist/i.test(m))
  return typeof message === 'string' ? message : COMMISSION_PAY_GENERIC_ERROR_MESSAGE
}
