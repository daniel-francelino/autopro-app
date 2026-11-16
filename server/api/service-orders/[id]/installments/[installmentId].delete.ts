import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../../utils/supabase'
import { revertStatementOnAccount } from '../../../../utils/bank-balance'
import { requireAuthUser } from '../../../../utils/require-auth'
import { resolveOrganizationId } from '../../../../utils/organization'
import { requireOrgPermission } from '../../../../utils/require-org-permission'
import { recordAudit } from '../../../../utils/audit/record'
import { recordCommissionRecordChanges } from '../../../../utils/audit/commission-changes'
import { recalculateServiceOrderPaymentStatus } from '../../../../utils/service-order-payment-status'
import { releaseServiceOrderCommissions } from '../../../../utils/service-order-commissions'
import { softDeleteFinancialTransaction, FINANCIAL_TRANSACTION_DELETION_SOURCES } from '../../../../utils/financial-transaction-deletion'
import { OS_EVENT_KEYS, OS_SOURCE_POLICIES, historyContext, osEvent, recordWithContext, snapshotMoney } from '../../../../utils/os-history/events'

/**
 * DELETE /api/service-orders/:id/installments/:installmentId
 * Removes a line from the payment plan — any status (pending, overdue,
 * partial, paid). A motive is always required, regardless of status: it's
 * the only thing distinguishing "delete" from a silent data-loss action.
 *
 * Every financial_transactions row still linked to this installment is
 * soft-deleted first, regardless of its status — same guard/mechanics as
 * financial-transactions/[transactionId].delete.ts, repeated per
 * transaction instead of a single one. A `paid` transaction also has its
 * bank balance/statement reversed; a `pending`/`cancelled` one never moved
 * the balance, so that part is a no-op and it's just soft-deleted. This
 * matters for migrated/imported data, where a `pending` installment can
 * already have a transaction linked to it (unlike installments created
 * through this app's own payment flow) — filtering to `status='paid'` here
 * used to leave that transaction orphaned (still live, no installment
 * pointing at it) once the installment was deleted.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  // V7: o front libera o botão com financial.delete (service-orders.vue), então o servidor exige o mesmo (R3).
  await requireOrgPermission(authUser.id, 'financial.delete', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const history = historyContext(event, OS_SOURCE_POLICIES.osDetail)
  const orderId = getRouterParam(event, 'id')
  const installmentId = getRouterParam(event, 'installmentId')

  if (!orderId || !installmentId) {
    throw createError({ statusCode: 400, statusMessage: 'Parâmetros obrigatórios ausentes' })
  }

  const body = (await readBody(event).catch(() => null)) || {}
  const reason = String(body?.reason || '').trim()
  if (!reason) {
    throw createError({ statusCode: 400, statusMessage: 'O motivo da exclusão é obrigatório' })
  }

  const { data: installment, error: installmentError } = await supabase
    .from('service_order_installments')
    .select('*')
    .eq('id', installmentId)
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (installmentError || !installment) {
    throw createError({ statusCode: 404, statusMessage: 'Parcela não encontrada' })
  }

  // Any transaction still linked to this installment — via the new
  // service_order_installment_id FK or the legacy financial_transaction_id
  // column (dedupe by id). Not filtered by status: a pending/cancelled
  // transaction never moved the bank balance (the reversal loop below is a
  // no-op for it), but it still needs to be soft-deleted along with the
  // installment, or it's left behind as an orphaned live row.
  const linkedIds = new Set<string>()
  const { data: linkedByFk } = await supabase
    .from('financial_transactions')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('service_order_installment_id', installmentId)
    .is('deleted_at', null)

  const linkedTransactions = [...(linkedByFk || [])]
  for (const tx of linkedTransactions) linkedIds.add(tx.id)

  if (installment.financial_transaction_id && !linkedIds.has(installment.financial_transaction_id)) {
    const { data: legacyTransaction } = await supabase
      .from('financial_transactions')
      .select('*')
      .eq('id', installment.financial_transaction_id)
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .maybeSingle()

    if (legacyTransaction) {
      linkedTransactions.push(legacyTransaction)
      linkedIds.add(legacyTransaction.id)
    }
  }

  if (linkedTransactions.length > 0) {
    // Same guard as cancelling the whole order's payment / undoing a single
    // receipt: never silently revert money that's already left the bank to
    // pay an employee's commission. Only relevant when a linked transaction
    // is actually `paid` — a pending/cancelled one never moved the balance,
    // so it can't be undoing money behind a paid commission, and shouldn't
    // block deleting an otherwise-ordinary pending installment just because
    // some other commission on the same OS happens to be paid already.
    const hasPaidLinkedTransaction = linkedTransactions.some(transaction => transaction.status === 'paid')

    if (hasPaidLinkedTransaction) {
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
          statusMessage: 'Não é possível excluir esta parcela: existe comissão já paga a funcionário(s) nesta OS. Resolva isso manualmente antes de continuar.'
        })
      }
    }

    for (const transaction of linkedTransactions) {
      const { data: statements } = await supabase
        .from('bank_account_statements')
        .select('*')
        .eq('financial_transaction_id', transaction.id)
        .eq('organization_id', organizationId)

      for (const statement of statements || []) {
        await revertStatementOnAccount({ supabase, organizationId, statement, userEmail: authUser.email })
        await supabase.from('bank_account_statements').delete().eq('id', statement.id)
      }

      await softDeleteFinancialTransaction({
        supabase,
        id: transaction.id,
        organizationId,
        reason,
        source: FINANCIAL_TRANSACTION_DELETION_SOURCES.SERVICE_ORDER_INSTALLMENT_DELETE,
        userEmail: authUser.email
      })
    }
  }

  const { error: deleteError } = await supabase
    .from('service_order_installments')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: authUser.email,
      deletion_reason: reason,
      deletion_source: FINANCIAL_TRANSACTION_DELETION_SOURCES.SERVICE_ORDER_INSTALLMENT_DELETE
    })
    .eq('id', installmentId)

  if (deleteError) {
    throw createError({ statusCode: 500, statusMessage: deleteError.message })
  }

  // Keep installment_count/is_installment in sync with what's actually left
  // in service_order_installments — otherwise they go stale after a delete
  // (e.g. a 1-line plan gets its only installment removed but the order
  // keeps reporting installment_count=1/is_installment=false forever,
  // which is exactly the mismatch that made the debtors report and the OS
  // detail page disagree about whether a payment plan exists).
  const { count: remainingCount } = await supabase
    .from('service_order_installments')
    .select('id', { count: 'exact', head: true })
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  await supabase
    .from('service_orders')
    .update({
      installment_count: remainingCount || 0,
      is_installment: Boolean(remainingCount && remainingCount > 0),
      updated_by: authUser.email
    })
    .eq('id', orderId)

  await recordWithContext(history, supabase, () => [osEvent('installment.removed', {
    organizationId,
    serviceOrderId: orderId,
    entityType: 'installment',
    entityId: installmentId,
    idempotencyKey: OS_EVENT_KEYS.installmentRemoved(installmentId)
  }, {
    installment_number: installment.installment_number ?? null,
    amount: snapshotMoney(installment.amount),
    reason
  })])

  await recalculateServiceOrderPaymentStatus({
    supabase,
    organizationId,
    orderId,
    userEmail: authUser.email,
    history
  })

  const commissionResult = await releaseServiceOrderCommissions({
    allowReduction: true,
    supabase,
    organizationId,
    orderId,
    userEmail: authUser.email,
    history
  })

  recordAudit(event, {
    resourceId: orderId,
    before: installment as Record<string, unknown>,
    extra: { installmentId, reason, warnings: commissionResult.warnings }
  })
  recordCommissionRecordChanges(event, commissionResult.commissionChanges)

  return { success: true, warnings: commissionResult.warnings }
})
