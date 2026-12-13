import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  SERVICE_ORDER_DELETION_BLOCK_MESSAGES,
  SERVICE_ORDER_REASON_MAX_LENGTH,
  getServiceOrderDeletionBlock
} from '../../lib/utils/service-order-deletion'

/**
 * Motivo obrigatório ao cancelar/excluir uma OS (texto livre, até 500 caracteres).
 * Valida ANTES de qualquer leitura/escrita; devolve o texto já sem espaços nas pontas.
 */
export function requireServiceOrderReason(body: unknown, action: 'cancelamento' | 'exclusão'): string {
  const raw = (body as { reason?: unknown } | null)?.reason
  const reason = typeof raw === 'string' ? raw.trim() : ''
  if (!reason) {
    throw createError({ statusCode: 400, statusMessage: `O motivo do ${action} é obrigatório` })
  }
  if (reason.length > SERVICE_ORDER_REASON_MAX_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: `O motivo do ${action} deve ter no máximo ${SERVICE_ORDER_REASON_MAX_LENGTH} caracteres` })
  }
  return reason
}

/**
 * Recusa (409) a exclusão de OS que não está "limpa". Roda antes de qualquer escrita.
 * Status/pagamento vêm da regra compartilhada; aqui se confere no banco o que a OS realmente tem:
 * parcelas e lançamentos de entrada ligados a ela. (Comissão paga continua no guard próprio; NFS-e fica fora por decisão do produto.)
 */
export async function assertServiceOrderDeletable(params: {
  supabase: SupabaseClient
  organizationId: string
  order: { id?: unknown, status?: unknown, payment_status?: unknown }
}): Promise<void> {
  const { supabase, organizationId, order } = params

  const block = getServiceOrderDeletionBlock({
    status: order.status as string | null | undefined,
    payment_status: order.payment_status as string | null | undefined
  })
  if (block) throw createError({ statusCode: 409, statusMessage: block.message })

  const orderId = String(order.id ?? '')

  const { data: installments } = await supabase
    .from('service_order_installments')
    .select('id')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .limit(1)
  if (installments && installments.length > 0) {
    throw createError({ statusCode: 409, statusMessage: SERVICE_ORDER_DELETION_BLOCK_MESSAGES.has_payment })
  }

  const { data: receipts } = await supabase
    .from('financial_transactions')
    .select('id')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .eq('type', 'income')
    .is('deleted_at', null)
    .limit(1)
  if (receipts && receipts.length > 0) {
    throw createError({ statusCode: 409, statusMessage: SERVICE_ORDER_DELETION_BLOCK_MESSAGES.has_payment })
  }
}
