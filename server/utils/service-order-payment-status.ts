import type { SupabaseClient } from '@supabase/supabase-js'
import { OS_EVENT_KEYS, osEvent, recordWithContext, requestScope, type OsHistoryContext } from './os-history/events'

type RecalculateServiceOrderPaymentStatusParams = {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
  userEmail?: string | null
  /** Histórico da OS (opcional): grava `payment.status_changed` só quando a situação muda. */
  history?: OsHistoryContext | null
}

/**
 * Single source of truth for service_orders.payment_status. Recomputes it
 * from what was really received instead of trusting whatever the caller
 * submitted, and writes the result.
 *
 * received = sum of paid, non-deleted financial_transactions linked to the
 * order's non-deleted installments (down payment counts). Compared with the
 * gross total_amount: nothing received => `pending` (including total 0);
 * received >= total (1 cent tolerance) => `paid`; otherwise `partial`.
 */
export async function recalculateServiceOrderPaymentStatus({
  supabase,
  organizationId,
  orderId,
  userEmail,
  history
}: RecalculateServiceOrderPaymentStatusParams): Promise<'pending' | 'partial' | 'paid'> {
  const { data: installments } = await supabase
    .from('service_order_installments')
    .select('id')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  const installmentIds = (installments || []).map(row => String(row.id))

  // "Recebido" (COM-4, D2): soma das transações pagas e não excluídas ligadas às parcelas da OS
  // (o sinal conta; estorno = soft delete da transação). Em centavos inteiros.
  let receivedCents = 0
  if (installmentIds.length > 0) {
    const { data: transactions } = await supabase
      .from('financial_transactions')
      .select('amount')
      .eq('organization_id', organizationId)
      .eq('type', 'income')
      .eq('status', 'paid')
      .is('deleted_at', null)
      .in('service_order_installment_id', installmentIds)
    receivedCents = (transactions || []).reduce((sum, row) => sum + Math.round(Number(row.amount || 0) * 100), 0)
  }

  const { data: orderRow } = await supabase
    .from('service_orders')
    .select('total_amount, payment_status')
    .eq('id', orderId)
    .eq('organization_id', organizationId)
    .maybeSingle()
  const totalCents = Math.round(Number(orderRow?.total_amount || 0) * 100)

  // Compara com o total bruto (taxa de maquininha não entra). Tolerância de 1 centavo.
  // total 0 sem recebimento => pending.
  const paymentStatus: 'pending' | 'partial' | 'paid' = receivedCents <= 0
    ? 'pending'
    : receivedCents >= totalCents - 1 ? 'paid' : 'partial'

  const previousStatus: string | null = history && typeof orderRow?.payment_status === 'string' ? orderRow.payment_status : null

  await supabase
    .from('service_orders')
    .update({ payment_status: paymentStatus, updated_by: userEmail || null })
    .eq('id', orderId)
    .eq('organization_id', organizationId)

  if (history && previousStatus && previousStatus !== paymentStatus) {
    const from = previousStatus
    await recordWithContext(history, supabase, () => [osEvent('payment.status_changed', {
      organizationId,
      serviceOrderId: orderId,
      entityType: 'service_order',
      entityId: orderId,
      idempotencyKey: OS_EVENT_KEYS.paymentStatus(orderId, history.scope ?? requestScope(history.event), from, paymentStatus)
    }, { from, to: paymentStatus })])
  }

  return paymentStatus
}
