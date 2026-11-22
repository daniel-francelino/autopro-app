// Visões do relatório de comissões (docs/architecture/comissoes-duas-visoes-plano.md).
//  - payment: "Por pagamento" (padrão).
//  - completion: "Por conclusão da OS" (ainda não implementada; Fase 5).
export type CommissionView = 'payment' | 'completion'

export const COMMISSION_VIEWS: readonly CommissionView[] = ['payment', 'completion']

export const DEFAULT_COMMISSION_VIEW: CommissionView = 'payment'

/** Valor ausente, inválido, vazio ou array cai em 'payment' (sem erro). */
export function normalizeCommissionView(value: unknown): CommissionView {
  return typeof value === 'string' && (COMMISSION_VIEWS as readonly string[]).includes(value)
    ? value as CommissionView
    : DEFAULT_COMMISSION_VIEW
}
