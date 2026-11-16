/**
 * Regra de exclusão de OS (única fonte: servidor e telas usam esta função).
 *
 * Excluir é só para OS "limpa" (criada por engano): ainda não concluída, sem pagamento e sem parcelas.
 * OS concluída/faturada/entregue, cancelada ou com qualquer pagamento NÃO é excluída: o histórico
 * financeiro não pode sumir. Para esses casos o caminho é cancelar (cancelando o pagamento antes, se houver).
 *
 * O que esta função NÃO enxerga (e o servidor confere no banco): parcelas/lançamentos reais e comissão paga.
 * Nota fiscal (NFS-e) fica fora desta regra por decisão do produto — a revisão fiscal é um passo à parte.
 */

export type ServiceOrderDeletionBlockCode = 'cancelled' | 'concluded' | 'has_payment'

export const SERVICE_ORDER_DELETION_BLOCK_MESSAGES: Record<ServiceOrderDeletionBlockCode, string> = {
  cancelled: 'OS cancelada não pode ser excluída: o registro do cancelamento é mantido.',
  concluded: 'OS concluída não pode ser excluída. Cancele a OS.',
  has_payment: 'OS com pagamento registrado não pode ser excluída. Cancele o pagamento e depois cancele a OS.'
}

/** Status em que a OS já foi concluída (inclui faturada e entregue). */
export const CONCLUDED_SERVICE_ORDER_STATUSES: readonly string[] = ['completed', 'invoiced', 'delivered']

export type ServiceOrderDeletionInput = {
  status?: string | null
  payment_status?: string | null
  /** Só as telas: a listagem já sabe se a OS tem plano de parcelas. */
  is_installment?: boolean | null
  installments_progress?: { paid: number, total: number } | null
}

/** Motivo pelo qual a OS não pode ser excluída (com a mensagem pronta), ou null se está limpa. */
export function getServiceOrderDeletionBlock(
  order: ServiceOrderDeletionInput
): { code: ServiceOrderDeletionBlockCode, message: string } | null {
  const status = String(order.status ?? '')
  const block = (code: ServiceOrderDeletionBlockCode) => ({ code, message: SERVICE_ORDER_DELETION_BLOCK_MESSAGES[code] })

  if (status === 'cancelled') return block('cancelled')
  if (CONCLUDED_SERVICE_ORDER_STATUSES.includes(status)) return block('concluded')

  const paymentStatus = String(order.payment_status ?? 'pending')
  if (paymentStatus !== 'pending') return block('has_payment')
  if (order.is_installment || order.installments_progress) return block('has_payment')

  return null
}

export function isServiceOrderDeletable(order: ServiceOrderDeletionInput): boolean {
  return getServiceOrderDeletionBlock(order) === null
}

/** Tamanho máximo do motivo aceito ao cancelar/excluir uma OS. */
export const SERVICE_ORDER_REASON_MAX_LENGTH = 500
