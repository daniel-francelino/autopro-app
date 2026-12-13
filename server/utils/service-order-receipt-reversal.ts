import { createError } from 'h3'
import { revertStatementOnAccount } from './bank-balance'
import type { SupabaseClient } from '@supabase/supabase-js'
import { softDeleteFinancialTransaction, type FinancialTransactionDeletionSource } from './financial-transaction-deletion'
import { recalculateServiceOrderPaymentStatus } from './service-order-payment-status'
import { releaseServiceOrderCommissions } from './service-order-commissions'
import { OS_EVENT_KEYS, loadBankAccountName, osEvent, recordWithContext, snapshotDate, snapshotMethod, snapshotMoney, type OsHistoryContext } from './os-history/events'

type ReceiptTransaction = {
  id: string
  type?: string | null
  service_order_id?: string | null
  service_order_installment_id?: string | null
  amount?: number | string | null
  payment_method?: string | null
  bank_account_id?: string | null
  due_date?: string | null
}

type ReverseServiceOrderReceiptParams = {
  supabase: SupabaseClient
  organizationId: string
  transaction: ReceiptTransaction
  reason: string
  source: FinancialTransactionDeletionSource
  userEmail?: string | null
  /** Histórico da OS (opcional): grava `receipt.reversed` e repassa a origem aos efeitos em cascata. */
  history?: OsHistoryContext | null
}

function roundMoney(value: number) {
  return Number(value.toFixed(2))
}

/**
 * Reverses everything a paid income receipt against a service order did —
 * bank balance, the installment it was settling, the order's
 * payment_status, and released commission — then soft-deletes the
 * transaction itself.
 *
 * Shared by the two places a user can delete one of these transactions: the
 * OS detail page's "cancelar recebimento" (server/api/service-orders/[id]/
 * financial-transactions/[transactionId].delete.ts) and the generic
 * Financeiro "excluir lançamento" (server/api/financial/[id].delete.ts). A
 * receipt created by a service order payment must undo the same way no
 * matter which screen the user deletes it from — before this was shared,
 * deleting it from Financeiro left the bank balance, the installment status
 * and the order's payment_status all stale (see the OS installment-delete
 * bug this mirrors).
 */
export async function reverseServiceOrderReceipt({
  supabase,
  organizationId,
  transaction,
  reason,
  source,
  userEmail,
  history
}: ReverseServiceOrderReceiptParams) {
  const orderId = transaction.service_order_id

  if (!orderId) {
    throw createError({ statusCode: 500, statusMessage: 'Este lançamento não está vinculado a uma ordem de serviço' })
  }

  if (transaction.type !== 'income') {
    throw createError({ statusCode: 409, statusMessage: 'Este lançamento não é um recebimento' })
  }

  // Same guard everywhere money tied to an order gets undone: never
  // silently revert cash that's already left the bank to pay an employee's
  // commission.
  const { data: paidCommissions } = await supabase
    .from('employee_financial_records')
    .select('id')
    .eq('service_order_id', orderId)
    .eq('record_type', 'commission')
    .eq('organization_id', organizationId)
    .eq('status', 'paid')
    .is('deleted_at', null)
    .limit(1)

  if (paidCommissions && paidCommissions.length > 0) {
    throw createError({
      statusCode: 409,
      statusMessage: 'Não é possível cancelar este recebimento: existe comissão já paga a funcionário(s) nesta OS. Resolva isso manualmente antes de continuar.'
    })
  }

  // Revert the bank balance using each statement's own recorded previous
  // balance, then remove the statement and the transaction. A no-op if the
  // transaction was never `paid` (no statement was ever created for it).
  const { data: statements } = await supabase
    .from('bank_account_statements')
    .select('*')
    .eq('financial_transaction_id', transaction.id)
    .eq('organization_id', organizationId)

  for (const statement of statements || []) {
    await revertStatementOnAccount({ supabase, organizationId, statement, userEmail })
    await supabase.from('bank_account_statements').delete().eq('id', statement.id)
  }

  await softDeleteFinancialTransaction({
    supabase,
    id: transaction.id,
    organizationId,
    reason,
    source,
    userEmail
  })

  // Re-derive the installment this receipt was settling, if any.
  const installmentId = transaction.service_order_installment_id
  let reversedInstallmentNumber: number | null = null
  if (installmentId) {
    const { data: installment } = await supabase
      .from('service_order_installments')
      .select('*')
      .eq('id', installmentId)
      .eq('organization_id', organizationId)
      .maybeSingle()

    if (installment) {
      reversedInstallmentNumber = installment.installment_number ?? null
      const { data: remainingTransactions } = await supabase
        .from('financial_transactions')
        .select('amount')
        .eq('service_order_installment_id', installmentId)
        .eq('organization_id', organizationId)
        .eq('status', 'paid')
        .is('deleted_at', null)

      const stillReceived = roundMoney((remainingTransactions || []).reduce((sum, row) => sum + Number(row.amount || 0), 0))
      const installmentAmount = roundMoney(Number(installment.amount || 0))
      const nextStatus = stillReceived <= 0.01 ? 'pending' : stillReceived >= installmentAmount - 0.01 ? 'paid' : 'partial'

      const installmentUpdate: Record<string, unknown> = {
        status: nextStatus,
        updated_by: userEmail || null
      }
      if (nextStatus !== 'paid') installmentUpdate.payment_date = null
      if (installment.financial_transaction_id === transaction.id) installmentUpdate.financial_transaction_id = null

      await supabase
        .from('service_order_installments')
        .update(installmentUpdate)
        .eq('id', installmentId)
    }
  }

  // Histórico da OS: causa antes dos efeitos em cascata (status, comissões); falha aqui nunca derruba o estorno.
  await recordWithContext(history, supabase, async () => [osEvent('receipt.reversed', {
    organizationId,
    serviceOrderId: orderId,
    entityType: 'financial_transaction',
    entityId: transaction.id,
    idempotencyKey: OS_EVENT_KEYS.receiptReversed(transaction.id)
  }, {
    amount: snapshotMoney(transaction.amount),
    payment_method: snapshotMethod(transaction.payment_method),
    payment_date: snapshotDate(transaction.due_date),
    bank_account_name: await loadBankAccountName(supabase, organizationId, transaction.bank_account_id),
    installment_number: reversedInstallmentNumber,
    // Motivos automáticos do sistema não são informação útil ao cliente; só o motivo digitado pelo usuário.
    reason: /^Estorno autom/i.test(reason) ? null : reason
  })])

  await recalculateServiceOrderPaymentStatus({
    supabase,
    organizationId,
    orderId,
    userEmail,
    history
  })

  const commissionResult = await releaseServiceOrderCommissions({
    allowReduction: true,
    supabase,
    organizationId,
    orderId,
    userEmail,
    history
  })

  return { orderId, warnings: commissionResult.warnings, commissionChanges: commissionResult.commissionChanges }
}
