// Escopo (view) do relatório de Itens Vendidos, compartilhado por sales-items.get.ts e export-sales-items.post.ts.
// 'completed' = só OS finalizadas, data-base = conclusão (fallback entrada), status fixo no servidor (padrão);
// 'custom' = data de entrada, status livre (sem seleção = todos), comportamento anterior a 2026-11-24.
import { dayKeyBRT } from '../../lib/utils/brazil-time'

export type SalesItemsScope = 'completed' | 'custom'

export const SALES_ITEMS_COMPLETED_STATUSES = ['completed', 'invoiced', 'delivered'] as const

/**
 * Status de OS selecionáveis em "Personalizado", em ordem de ciclo de vida. Orçamento (`estimate`) fica de fora:
 * ainda não é venda e nunca entra nos itens vendidos, nem sem filtro de status.
 */
export const SALES_ITEMS_CUSTOM_STATUSES = [
  'open',
  'in_progress',
  'waiting_for_part',
  'completed',
  'invoiced',
  'delivered',
  'cancelled'
] as const

export function isSalesItemsExcludedStatus(status: unknown): boolean {
  return String(status || '') === 'estimate'
}

export function normalizeSalesItemsScope(value: unknown): SalesItemsScope {
  return value === 'custom' ? 'custom' : 'completed'
}

/** Dia-base (YYYY-MM-DD) da OS no escopo, ou null quando não há data utilizável. */
export function salesItemsBaseDay(
  order: { entry_date?: string | null, completion_date?: string | null } | null | undefined,
  scope: SalesItemsScope
): string | null {
  if (scope === 'custom') return order?.entry_date ? String(order.entry_date) : null
  return dayKeyBRT(order?.completion_date) ?? dayKeyBRT(order?.entry_date)
}

export function isSalesItemsCompletedStatus(status: unknown): boolean {
  return (SALES_ITEMS_COMPLETED_STATUSES as readonly string[]).includes(String(status || ''))
}

/**
 * Rateia o total líquido da OS (`service_orders.total_amount`, o mesmo valor da Visão Geral) entre os itens,
 * proporcionalmente ao valor bruto de cada um. Trabalha em centavos e distribui as sobras para que a soma dos
 * itens seja EXATAMENTE o total da OS (desconto e ajustes entram no valor dos itens).
 * Sem total válido ou sem valor bruto para ratear, devolve os valores brutos sem alteração.
 */
export function allocateOrderTotalAcrossItems(grossValues: number[], orderTotal: unknown): number[] {
  const total = Number(orderTotal)
  const grossCents = grossValues.map(value => Math.round((Number.isFinite(value) ? value : 0) * 100))
  const grossSum = grossCents.reduce((acc, cents) => acc + cents, 0)
  if (orderTotal == null || String(orderTotal) === '' || !Number.isFinite(total) || total < 0 || grossSum <= 0) return grossValues

  const targetCents = Math.round(total * 100)
  if (targetCents === grossSum) return grossValues

  const exact = grossCents.map(cents => (cents * targetCents) / grossSum)
  const floors = exact.map(value => Math.floor(value))
  let remainder = targetCents - floors.reduce((acc, cents) => acc + cents, 0)
  const order = exact
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index)
  for (const { index } of order) {
    if (remainder <= 0) break
    if ((grossCents[index] ?? 0) <= 0) continue
    floors[index] = (floors[index] ?? 0) + 1
    remainder -= 1
  }
  return floors.map(cents => cents / 100)
}
