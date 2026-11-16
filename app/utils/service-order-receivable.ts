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
  installmentsProgress?: { paid: number, total: number, plan_pending?: number, allocated?: number } | null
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
  if (!progress) return false
  // O servidor informa as parcelas de plano pendentes (kind 'installment'); linha estornada de adiantamento/avulso não é plano.
  if (typeof progress.plan_pending === 'number') return progress.plan_pending > 0
  return progress.total > progress.paid
}

/**
 * Saldo igual ao balanceDue de process-payment: total - soma(down_payment + extra) de QUALQUER status
 * (valor alocado, em centavos). Linha estornada (pendente) continua alocada: é paga pela própria linha.
 */
export function getReceivableBalance(totalAmount: number | string | null, installments: ReceivableInstallment[]): number {
  const totalCents = Math.round((Number(totalAmount || 0) || 0) * 100)
  const priorCents = installments
    .filter(i => i.kind === 'down_payment' || i.kind === 'extra')
    .reduce((sum, i) => sum + Math.round((Number(i.amount || 0) || 0) * 100), 0)
  return (totalCents - priorCents) / 100
}

export function canReceiveRemaining(input: CanReceiveRemainingInput): boolean {
  if (!input.canUpdate || !input.canReceive) return false
  if (input.status !== 'completed') return false
  if (input.paymentStatus !== 'pending' && input.paymentStatus !== 'partial') return false
  if (hasInstallmentPlan(input)) return false

  // Card (sem linhas): o servidor informa o alocado (down_payment + extra, qualquer status) em installmentsProgress.allocated;
  // com ele o saldo é idêntico ao do detalhe. Sem o campo (legado), assume-se saldo = total.
  const allocated = input.installmentsProgress?.allocated
  const balance = input.installments
    ? getReceivableBalance(input.totalAmount, input.installments)
    : Number((Number(input.totalAmount || 0) - (typeof allocated === 'number' ? allocated : 0)).toFixed(2))
  return balance > EPSILON
}
