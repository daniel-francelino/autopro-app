import type { BadgeColor } from '~/types/ui'

// Rótulos/cores compartilhados pela tabela e pelo painel de detalhe de comissões.

export const commissionStatusColorMap: Record<string, BadgeColor> = { pending: 'warning', paid: 'success', cancelled: 'error' }
export const commissionStatusLabelMap: Record<string, string> = { pending: 'Pendente', paid: 'Pago', cancelled: 'Cancelado' }

export const orderStatusColorMap: Record<string, BadgeColor> = {
  open: 'info', in_progress: 'warning', waiting_for_part: 'warning',
  completed: 'success', invoiced: 'primary', delivered: 'success', estimate: 'neutral'
}
export const orderStatusLabelMap: Record<string, string> = {
  open: 'Aberta', in_progress: 'Em andamento', waiting_for_part: 'Aguard. peça',
  completed: 'Concluída', invoiced: 'Faturada', delivered: 'Entregue', estimate: 'Orçamento'
}

export const paymentStatusColorMap: Record<string, BadgeColor> = { pending: 'warning', paid: 'success', partial: 'info' }
export const paymentStatusLabelMap: Record<string, string> = { pending: 'Pendente', paid: 'Pago', partial: 'Parcial' }

export function commissionStatusColor(status: string | null | undefined): BadgeColor {
  return commissionStatusColorMap[status || ''] ?? 'neutral'
}
export function commissionStatusLabel(status: string | null | undefined): string {
  return commissionStatusLabelMap[status || ''] ?? (status || '—')
}
export function orderStatusBadgeColor(status: string | null | undefined): BadgeColor {
  return orderStatusColorMap[status || ''] ?? 'neutral'
}
export function orderStatusBadgeLabel(status: string | null | undefined): string {
  return orderStatusLabelMap[status || ''] ?? (status || '—')
}
export function paymentStatusBadgeColor(status: string | null | undefined): BadgeColor {
  return paymentStatusColorMap[status || ''] ?? 'neutral'
}
export function paymentStatusBadgeLabel(status: string | null | undefined): string {
  return paymentStatusLabelMap[status || ''] ?? (status || '—')
}

export function commissionTypeLabel(type: string | null | undefined): string {
  if (type === 'percentage') return 'Percentual'
  if (type === 'fixed') return 'Fixo'
  return '—'
}
export function commissionBaseLabel(base: string | null | undefined): string {
  if (base === 'profit') return 'Lucro'
  if (base === 'revenue') return 'Faturamento'
  return '—'
}

export interface CommissionFormulaInput {
  type: string | null
  base: string | null
  percentage: number | null
  baseAmount: number
  amount: number
  // Quantidade e comissão calculada do item atual (breakdown), quando conhecidos.
  quantity?: number | null
  itemCommissionAmount?: number | null
}

function brl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/**
 * Fórmula do item + linha opcional do valor registrado, quando o valor persistido
 * diverge do cálculo do item (liberação proporcional/parcial, fallback etc.).
 */
export function commissionFormula(input: CommissionFormulaInput): { formula: string, registeredLine: string | null } | null {
  const amount = Number(input.amount) || 0
  const diverges = (expected: number) => Math.abs(expected - amount) > 0.01
  const registered = `Valor liberado/registrado: ${brl(amount)}`

  if (input.type === 'percentage' && input.percentage !== null && input.percentage !== undefined) {
    const expected = round2((Number(input.baseAmount) || 0) * input.percentage / 100)
    const head = `${commissionBaseLabel(input.base)} ${brl(Number(input.baseAmount) || 0)} × ${input.percentage.toLocaleString('pt-BR')}% = ${brl(expected)}`
    return { formula: head, registeredLine: diverges(expected) ? registered : null }
  }
  if (input.type === 'fixed') {
    const qty = Number(input.quantity) || 1
    const item = input.itemCommissionAmount
    if (qty > 1) {
      const text = item !== null && item !== undefined ? `Valor fixo × ${qty} = ${brl(item)}` : `Valor fixo × ${qty}`
      return { formula: text, registeredLine: item !== null && item !== undefined && !diverges(item) ? null : registered }
    }
    if (item !== null && item !== undefined) {
      return { formula: `Valor fixo = ${brl(item)}`, registeredLine: diverges(item) ? registered : null }
    }
    return { formula: 'Valor fixo', registeredLine: registered }
  }
  return null
}
