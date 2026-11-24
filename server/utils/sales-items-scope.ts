// Escopo (view) do relatório de Itens Vendidos, compartilhado por sales-items.get.ts e export-sales-items.post.ts.
// 'completed' = só OS finalizadas, data-base = conclusão (fallback entrada), status fixo no servidor (padrão);
// 'custom' = data de entrada, status livre (sem seleção = todos), comportamento anterior a 2026-11-24.
import { dayKeyBRT } from '../../lib/utils/brazil-time'

export type SalesItemsScope = 'completed' | 'custom'

export const SALES_ITEMS_COMPLETED_STATUSES = ['completed', 'invoiced', 'delivered'] as const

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
