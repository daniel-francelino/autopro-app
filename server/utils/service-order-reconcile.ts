import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { releaseServiceOrderCommissions, type CommissionRecordChange } from './service-order-commissions'
import { recalculateServiceOrderPaymentStatus } from './service-order-payment-status'
import { OS_EVENT_KEYS, osEvent, recordWithContext, snapshotMoney, type OsHistoryContext } from './os-history/events'

/**
 * Reconciliação "só reconciliar" de uma OS concluída cujo recebido já cobre o total
 * (usada por process-payment e, ao concluir a OS, por POST /api/service-orders; D7).
 */

const amountOf = (value: unknown) => {
  const parsed = Number(value || 0)
  return Number.isFinite(parsed) ? parsed : 0
}

const isDownOrExtra = (row: { kind?: unknown }) => row.kind === 'down_payment' || row.kind === 'extra'

/**
 * Soma ALOCADA de adiantamento (`down_payment`) e avulso (`extra`), de qualquer status, em centavos.
 * Base do plano em process-payment (plano = total - alocado) e do botão Receber: a soma das linhas ativas
 * (pagas + pendentes + plano) nunca excede o total. A linha estornada permanece como valor a pagar.
 */
export function sumPriorDownPayments(rows: Array<{ kind?: unknown, amount?: unknown, status?: unknown }>): number {
  const cents = rows
    .filter(isDownOrExtra)
    .reduce((sum, row) => sum + Math.round(amountOf(row.amount) * 100), 0)
  return cents / 100
}

/** Soma efetivamente PAGA (status 'paid') de adiantamento/avulso; só ela autoriza reconciliar sem plano. */
export function sumPaidDownPayments(rows: Array<{ kind?: unknown, amount?: unknown, status?: unknown }>): number {
  const cents = rows
    .filter(row => isDownOrExtra(row) && row.status === 'paid')
    .reduce((sum, row) => sum + Math.round(amountOf(row.amount) * 100), 0)
  return cents / 100
}

/**
 * Aligns the order's commission release mode with the organization's setting,
 * only while the order has no released commission (any employee_financial_records
 * commission row counts, the same key the release engine uses). Once commission
 * was released the order keeps its own mode. Must run after all request
 * validations and before the first release call. No history event by design.
 */
export async function syncOrderReleaseModeFromOrg(params: {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
  currentMode: string | null
  userEmail: string | null
}) {
  const { supabase, organizationId, orderId, currentMode, userEmail } = params

  const { data: org, error: orgError } = await supabase
    .from('organizations')
    .select('commission_release_mode')
    .eq('id', organizationId)
    .single()

  if (orgError || !org?.commission_release_mode) {
    throw createError({ statusCode: 500, statusMessage: 'Não foi possível ler o modo de liberação de comissão da organização' })
  }

  const orgMode = org.commission_release_mode as string
  if (orgMode === currentMode) return

  const { count, error: countError } = await supabase
    .from('employee_financial_records')
    .select('id', { count: 'exact', head: true })
    .eq('organization_id', organizationId)
    .eq('service_order_id', orderId)
    .eq('record_type', 'commission')
    .is('deleted_at', null)

  if (countError) {
    throw createError({ statusCode: 500, statusMessage: countError.message })
  }
  if ((count ?? 0) > 0) return

  const { error: updateError } = await supabase
    .from('service_orders')
    .update({ commission_release_mode: orgMode, updated_by: userEmail })
    .eq('id', orderId)
    .eq('organization_id', organizationId)
    .neq('commission_release_mode', orgMode)

  if (updateError) {
    throw createError({ statusCode: 500, statusMessage: updateError.message })
  }
}

/** Passos comuns do "só reconciliar": modo da org, payment_status e liberação de comissão. */
export async function reconcilePaidOrder(params: {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
  currentMode: string | null
  userEmail: string | null
  history?: OsHistoryContext | null
}) {
  const { supabase, organizationId, orderId, currentMode, userEmail, history } = params
  await syncOrderReleaseModeFromOrg({ supabase, organizationId, orderId, currentMode, userEmail })
  await recalculateServiceOrderPaymentStatus({ supabase, organizationId, orderId, userEmail, history })
  // fullRelease: criação do plano / conclusão com saldo zero é o único momento em que o modo 'full' libera 100%.
  return releaseServiceOrderCommissions({ supabase, organizationId, orderId, userEmail, history, fullRelease: true })
}

export type CompletionReconcileResult = {
  /** true quando a reconciliação (flags, status, comissão, evento) rodou. */
  reconciled: boolean
  balanceDue: number
  warnings: string[]
  /** Sinal estruturado do release: há comissão paga divergente a conciliar manualmente. */
  reconciliationRequired?: boolean
  commissionChanges?: CommissionRecordChange[]
  totalCommission?: number
}

/**
 * D7: ao entrar em status liberável (concluída e posteriores), se o recebido REAL cobre o total, reconcilia como
 * o caminho manual de process-payment. Recebido = só linhas down_payment/extra/installment com status 'paid'
 * (adiantamento estornado fica pendente e não conta). Saldo > 0: nada (usuário usa "Receber").
 * Excesso (> total + 0,01): só aviso. A linha `down_payment` paga já representa o plano: apenas setam-se as
 * flags, nenhuma parcela é criada. O evento só é gravado depois da liberação bem-sucedida.
 * Erros sobem para quem chama, que os converte em warnings.
 */
export async function reconcileOrderOnCompletion(params: {
  supabase: SupabaseClient
  organizationId: string
  order: Record<string, unknown>
  userEmail: string | null
  history: OsHistoryContext
}): Promise<CompletionReconcileResult> {
  const { supabase, organizationId, order, userEmail, history } = params
  const orderId = String(order.id)

  const { data: rows, error } = await supabase
    .from('service_order_installments')
    .select('kind, amount, status')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
  if (error) throw new Error(`Não foi possível ler as parcelas da OS: ${error.message}`)

  const planRows = rows || []
  const countable = ['down_payment', 'extra', 'installment']
  const paidRows = planRows.filter(row => countable.includes(String(row.kind)) && row.status === 'paid')
  const receivedCents = paidRows.reduce((s, r) => s + Math.round(amountOf(r.amount) * 100), 0)
  const totalCents = Math.round(Number(order.total_amount || 0) * 100)
  const received = receivedCents / 100
  const totalAmount = totalCents / 100
  const balanceDue = (totalCents - receivedCents) / 100

  if (balanceDue < -0.01) {
    return {
      reconciled: false,
      balanceDue,
      warnings: [`O valor recebido (${received.toFixed(2)}) é maior que o valor final da OS (${totalAmount.toFixed(2)}). A comissão não foi liberada automaticamente; confira os recebimentos.`]
    }
  }
  if (balanceDue > 0.01 || receivedCents <= 0) return { reconciled: false, balanceDue, warnings: [] }

  const installmentCount = Number(order.installment_count || 0) > 0 ? Number(order.installment_count) : planRows.length
  const { error: flagError } = await supabase
    .from('service_orders')
    .update({ is_installment: true, installment_count: installmentCount, updated_by: userEmail })
    .eq('id', orderId)
    .eq('organization_id', organizationId)
  if (flagError) throw new Error(flagError.message)

  const commissionResult = await reconcilePaidOrder({
    supabase,
    organizationId,
    orderId,
    currentMode: (order.commission_release_mode as string | null | undefined) ?? null,
    userEmail,
    history
  })

  // Evento só depois da liberação bem-sucedida. A chave inclui total e recebido (centavos): repetição idêntica
  // deduplica; plano refeito com outros valores gera evento próprio.
  await recordWithContext(history, supabase, () => [osEvent('payment.plan_reconciled_on_completion', {
    organizationId,
    serviceOrderId: orderId,
    entityType: 'service_order',
    entityId: orderId,
    idempotencyKey: OS_EVENT_KEYS.planReconciledOnCompletion(orderId, totalCents, receivedCents)
  }, {
    total_amount: snapshotMoney(totalAmount),
    received_total: snapshotMoney(received),
    installment_count: installmentCount
  })])

  return {
    reconciled: true,
    balanceDue,
    warnings: [...commissionResult.warnings],
    reconciliationRequired: Boolean(commissionResult.reconciliationRequired),
    commissionChanges: commissionResult.commissionChanges,
    totalCommission: commissionResult.totalCommission
  }
}
