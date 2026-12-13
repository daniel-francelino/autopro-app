import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllOrganizationRows } from './supabase-pagination'
import { roundMoney, toNumber } from './report-helpers'

// D9/BL-34: devolucoes de compra que abatem o total comprado.
// CHECK da migration 20240101000024: status IN ('pending','completed'). Qualquer outro
// valor (ex.: 'cancelled') nunca abate.
export const PURCHASE_RETURN_COUNTED_STATUSES = ['pending', 'completed']

interface PurchaseReturnRecord {
  purchase_id?: string | null
  status?: string | null
  total_returned_amount?: number | string | null
}

/** Soma devolvida por purchase_id (somente da organizacao, nao excluidas, status valido). */
export async function fetchReturnedByPurchase(
  supabase: SupabaseClient,
  organizationId: string
): Promise<Map<string, number>> {
  const rows = await fetchAllOrganizationRows<PurchaseReturnRecord>(supabase, {
    table: 'purchase_returns',
    organizationId,
    nullColumns: ['deleted_at']
  })
  const byPurchase = new Map<string, number>()
  for (const row of rows) {
    if (!PURCHASE_RETURN_COUNTED_STATUSES.includes(String(row?.status || ''))) continue
    const purchaseId = String(row?.purchase_id || '')
    if (!purchaseId) continue
    byPurchase.set(purchaseId, (byPurchase.get(purchaseId) || 0) + toNumber(row?.total_returned_amount, 0))
  }
  return byPurchase
}

export function returnedForPurchase(map: Map<string, number>, purchaseId: unknown): number {
  return roundMoney(map.get(String(purchaseId || '')) || 0)
}
