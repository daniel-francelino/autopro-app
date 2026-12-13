import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'

/** PR-5 (US-11): mensagem única do 409 ao cancelar/excluir OS com comissão paga ativa. */
export const OS_PAID_COMMISSION_BLOCK_MESSAGE = 'Esta OS possui comissão paga. Estorne a comissão antes de cancelar ou excluir a OS (o estorno exige informar o motivo).'

/**
 * Recusa (409) cancelar/excluir a OS quando entre as comissões ATIVAS (já lidas com deleted_at nulo, record_type commission)
 * há alguma paga. Deve rodar antes de qualquer escrita. Bônus/adiantamento e registro estornado não bloqueiam.
 */
export function assertNoPaidCommission(commissions: Array<{ status?: unknown }> | null | undefined): void {
  if ((commissions || []).some(c => c.status === 'paid')) {
    throw createError({ statusCode: 409, statusMessage: OS_PAID_COMMISSION_BLOCK_MESSAGE })
  }
}

/**
 * P5-F1: delete físico da comissão lida como não paga, condicional ao status. Se um pagamento concluir entre a leitura e
 * o delete, 0 linhas são afetadas e devolvemos o mesmo 409 do bloqueio (nunca apaga comissão paga). Rodar ANTES de mexer no dinheiro.
 */
export async function deleteUnpaidCommissionOrBlock(
  supabase: SupabaseClient,
  organizationId: string,
  commissionId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from('employee_financial_records')
    .delete()
    .eq('id', commissionId)
    .eq('organization_id', organizationId)
    .neq('status', 'paid')
    .is('deleted_at', null)
    .select('id')
  // Erro de banco mantém o comportamento anterior (segue, sem confirmar a remoção); 0 linhas = virou paga => 409.
  if (error) return false
  if (!data || data.length !== 1) throw createError({ statusCode: 409, statusMessage: OS_PAID_COMMISSION_BLOCK_MESSAGE })
  return true
}
