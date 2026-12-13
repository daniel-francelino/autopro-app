// Apresentação do card "Comissão estimada" (compartilhado entre Comissões "Por conclusão da OS" e Itens vendidos).
// Sem regra nova: só formata o resumo calculado no servidor (summarizeCommissionEstimate).

export interface CommissionEstimateData {
  entitled: number
  launched: number
  difference: number
  underLaunched: { total: number, releasableNow: number, awaitingReceipt: number, rows: number }
  overLaunched: { total: number, rows: number }
  noEntitlement: { total: number, rows: number }
}

export interface CommissionEstimateDetail { label: string, value: string, sub?: boolean }

export interface CommissionEstimateCard {
  label: string
  value: string
  description: string
  /** 'ok' = estimado e lançado batem (ou só falta receber); 'warn' = há algo para conferir. */
  tone: 'ok' | 'warn'
  hint: string
  details: CommissionEstimateDetail[]
}

export const EMPTY_COMMISSION_ESTIMATE: CommissionEstimateData = {
  entitled: 0,
  launched: 0,
  difference: 0,
  underLaunched: { total: 0, releasableNow: 0, awaitingReceipt: 0, rows: 0 },
  overLaunched: { total: 0, rows: 0 },
  noEntitlement: { total: 0, rows: 0 }
}

const brl = (v: number) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${brl(Math.abs(v))}`
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function buildCommissionEstimateCard(e: CommissionEstimateData): CommissionEstimateCard {
  // Liberável agora sem lançar, lançado a mais ou lançado sem regra = conferir. "Aguardando recebimento" é esperado.
  const needsReview = e.underLaunched.releasableNow > 0 || e.overLaunched.total > 0 || e.noEntitlement.total > 0
  const details: CommissionEstimateDetail[] = [
    { label: 'Estimado (regras sobre os itens)', value: brl(e.entitled) },
    { label: 'Lançado (pago + pendente)', value: brl(e.launched) },
    { label: 'Diferença (lançado − estimado)', value: signed(e.difference) },
    { label: `Estimado e ainda não lançado (${plural(e.underLaunched.rows, 'linha', 'linhas')})`, value: brl(e.underLaunched.total) },
    { label: `Lançado acima do estimado (${plural(e.overLaunched.rows, 'linha', 'linhas')})`, value: brl(e.overLaunched.total) },
    { label: `Lançado sem regra calculada (${plural(e.noEntitlement.rows, 'linha', 'linhas')})`, value: brl(e.noEntitlement.total) }
  ]
  return {
    label: 'Comissão estimada',
    value: brl(e.entitled),
    description: e.difference === 0 ? 'bate com o lançado' : `diferença ${signed(e.difference)}`,
    tone: needsReview ? 'warn' : 'ok',
    hint: 'Cálculo de conferência: passa pelas OS concluídas do período, pelos itens e pelas regras de comissão vigentes, e compara com o que foi lançado. Diferença = lançado − estimado. O que ainda aguarda recebimento é esperado; lançado acima do estimado ou sem regra calculada merece conferência (regra alterada depois do lançamento, ajuste manual, funcionário inativo).',
    details
  }
}

// ─── Linhas (OS x funcionário) ────────────────────────────────────────────────

export interface CommissionEstimateRow {
  orderId: string
  orderNumber: string | null
  orderStatus: string
  completionDate: string | null
  employeeId: string
  employeeName: string
  entitled: number
  launched: number
  remaining: number
  releasableNow: number
  noEntitlement: boolean
}

export type CommissionEstimateRowKind = 'ok' | 'to_launch' | 'awaiting' | 'over' | 'no_rule'

export const COMMISSION_ESTIMATE_KIND_LABEL: Record<CommissionEstimateRowKind, string> = {
  ok: 'Conferido',
  to_launch: 'Falta lançar',
  awaiting: 'Aguardando recebimento',
  over: 'Lançado a mais',
  no_rule: 'Sem regra calculada'
}

export const COMMISSION_ESTIMATE_KIND_COLOR: Record<CommissionEstimateRowKind, 'success' | 'warning' | 'info' | 'error' | 'neutral'> = {
  ok: 'success',
  to_launch: 'warning',
  awaiting: 'info',
  over: 'error',
  no_rule: 'neutral'
}

export const COMMISSION_ESTIMATE_KIND_ICON: Record<CommissionEstimateRowKind, string> = {
  ok: 'i-lucide-circle-check',
  to_launch: 'i-lucide-alert-triangle',
  awaiting: 'i-lucide-clock',
  over: 'i-lucide-trending-up',
  no_rule: 'i-lucide-circle-help'
}

const cents = (v: number) => Math.round(Number(v || 0) * 100)

/** lançado − estimado, em reais, sem ruído de ponto flutuante. */
export function commissionEstimateDifference(row: Pick<CommissionEstimateRow, 'entitled' | 'launched'>): number {
  return (cents(row.launched) - cents(row.entitled)) / 100
}

/** Mesma regra do resumo do servidor (summarizeCommissionEstimate), aplicada a uma linha. */
export function classifyCommissionEstimateRow(row: CommissionEstimateRow): CommissionEstimateRowKind {
  if (row.noEntitlement) return row.launched > 0 ? 'no_rule' : 'ok'
  const diff = cents(row.launched) - cents(row.entitled)
  if (diff > 0) return 'over'
  if (diff < 0) return row.releasableNow > 0 ? 'to_launch' : 'awaiting'
  return 'ok'
}
