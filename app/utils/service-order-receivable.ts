// D1: condição única do botão "Receber" (cabeçalho do detalhe e card da lista).
// Regra: OS concluída, sem plano de parcelas e com saldo a receber (> 0), mesmo com
// payment_status 'partial' (ex.: só adiantamento recebido). Puro, sem dependências.

export type ReceivableInstallment = {
  kind: string
  status: string | null
  amount: number | string | null
}

export type CanReceiveRemainingInput = {
  canUpdate?: boolean
  canReceive?: boolean
  status: string
  paymentStatus: string | null
  totalAmount: number | string | null
  /** Parcelas completas (detalhe). Quando presentes, são a fonte de verdade. */
  installments?: ReceivableInstallment[] | null
  /** Sinais agregados (lista, que não traz kind nem valores das parcelas). */
  isInstallment?: boolean | null
  installmentCount?: number | null
  installmentsProgress?: { paid: number, total: number } | null
}

const EPSILON = 0.01

/**
 * Existe plano quando há parcela kind==='installment' (extra e down_payment não são plano),
 * igual ao bloqueio 409 de process-payment. Com `installments` (detalhe) só as linhas decidem;
 * no card (lista sem linhas) vale só o progresso: existe parcela pendente (total > paid).
 */
export function hasInstallmentPlan(input: Pick<CanReceiveRemainingInput, 'installments' | 'isInstallment' | 'installmentCount' | 'installmentsProgress'>): boolean {
  if (input.installments) return input.installments.some(i => i.kind === 'installment')
  // Lista: sem kind. As flags is_installment/installment_count sozinhas NÃO provam plano (D7 as seta com só o
  // adiantamento pago, e reabrir não as zera). Um plano tem parcela pendente; adiantamento/avulso recebido vem pago.
  const progress = input.installmentsProgress
  return !!progress && progress.total > progress.paid
}

/**
 * Saldo igual ao balanceDue de process-payment: total - soma(down_payment + extra),
 * sem filtrar por status (linha pendente após estorno também conta).
 */
export function getReceivableBalance(totalAmount: number | string | null, installments: ReceivableInstallment[]): number {
  const total = Number(totalAmount || 0)
  const prior = installments
    .filter(i => i.kind === 'down_payment' || i.kind === 'extra')
    .reduce((sum, i) => sum + (Number(i.amount || 0) || 0), 0)
  return Number((total - prior).toFixed(2))
}

export function canReceiveRemaining(input: CanReceiveRemainingInput): boolean {
  if (!input.canUpdate || !input.canReceive) return false
  if (input.status !== 'completed') return false
  if (input.paymentStatus !== 'pending' && input.paymentStatus !== 'partial') return false
  if (hasInstallmentPlan(input)) return false

  // Sem linhas (card): pending/partial sem plano implica saldo > 0 se houver total.
  const balance = input.installments
    ? getReceivableBalance(input.totalAmount, input.installments)
    : Number(input.totalAmount || 0)
  return balance > EPSILON
}
