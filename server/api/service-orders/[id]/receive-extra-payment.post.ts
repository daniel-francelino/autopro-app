import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../utils/supabase'
import { requireAuthUser } from '../../../utils/require-auth'
import { requireOrgPermission } from '../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../utils/organization'
import { recordAudit } from '../../../utils/audit/record'
import { createIncomeTransaction } from '../../../utils/financial-income'
import { dayKeyBRT, strictDayKeyBRT } from '../../../../lib/utils/brazil-time'
import { recalculateServiceOrderPaymentStatus } from '../../../utils/service-order-payment-status'
import { releaseServiceOrderCommissions } from '../../../utils/service-order-commissions'
import { assertOrderUnchanged, assertWithinOpenBalance, getNextInstallmentNumber } from '../../../utils/service-order-installments'
import { OS_SOURCE_POLICIES, OS_EVENT_KEYS, historyContext, loadBankAccountName, osEvent, recordWithContext, snapshotDate, snapshotMethod, snapshotMoney } from '../../../utils/os-history/events'

/**
 * POST /api/service-orders/:id/receive-extra-payment
 * Registers an ad-hoc receipt against a completed order that doesn't need
 * to match any installment of the existing plan — e.g. the customer pays an
 * arbitrary amount on account. Always creates a matching `kind='extra'`
 * installment row in the same amount (already settled), so the plan and
 * what's actually been received stay reconcilable for reporting.
 *
 * Restricted to `completed` orders (before that, use /down-payment) and capped
 * at the open balance (total - received). An `extra` row received before the
 * plan is reconciled by `process-payment.post.ts` like a down payment.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'orders.pay', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const history = historyContext(event, OS_SOURCE_POLICIES.osDetail)
  const orderId = getRouterParam(event, 'id')

  if (!orderId) {
    throw createError({ statusCode: 400, statusMessage: 'orderId is required' })
  }

  const body = await readBody(event)
  const { amount, paymentDate, paymentMethod, bankAccountId, paymentTerminalId } = body || {}

  const parsedAmount = Number(amount)
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw createError({ statusCode: 400, statusMessage: 'Informe um valor maior que zero' })
  }

  if (!bankAccountId) {
    throw createError({ statusCode: 400, statusMessage: 'Selecione a conta bancária' })
  }

  const { data: order, error: orderError } = await supabase
    .from('service_orders')
    .select('*')
    .eq('id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (orderError || !order) {
    throw createError({ statusCode: 404, statusMessage: 'Service order not found' })
  }

  if (order.status !== 'completed') {
    throw createError({ statusCode: 409, statusMessage: 'Só é possível registrar um recebimento fora do plano em uma OS concluída' })
  }

  await assertWithinOpenBalance({ supabase, organizationId, orderId, totalAmount: order.total_amount, amount: parsedAmount })
  await assertOrderUnchanged({ supabase, organizationId, orderId, readUpdatedAt: order.updated_at, userEmail: authUser.email })

  const installmentNumber = await getNextInstallmentNumber({ supabase, organizationId, orderId })
  const effectiveDate = strictDayKeyBRT(paymentDate) ?? dayKeyBRT(new Date())!

  const { data: installmentRow, error: installmentError } = await supabase
    .from('service_order_installments')
    .insert({
      organization_id: organizationId,
      service_order_id: orderId,
      installment_number: installmentNumber,
      kind: 'extra',
      amount: parsedAmount,
      due_date: effectiveDate,
      payment_date: effectiveDate,
      status: 'paid',
      payment_method: paymentMethod || null,
      bank_account_id: bankAccountId,
      payment_terminal_id: paymentTerminalId || null,
      created_by: authUser.email,
      updated_by: authUser.email
    })
    .select()
    .single()

  if (installmentError || !installmentRow) {
    throw createError({ statusCode: 500, statusMessage: installmentError?.message || 'Failed to create extra payment' })
  }

  const transaction = await createIncomeTransaction({
    supabase,
    organizationId,
    orderId,
    description: `Recebimento fora do plano - #${order.number}`,
    amount: parsedAmount,
    dueDate: effectiveDate,
    paymentDate: effectiveDate,
    status: 'paid',
    bankAccountId,
    paymentMethod: paymentMethod || null,
    paymentTerminalId: paymentTerminalId || null,
    serviceOrderInstallmentId: installmentRow.id,
    notes: `Recebimento fora do plano da ordem de serviço #${order.number}`,
    userEmail: authUser.email
  })

  await supabase
    .from('service_order_installments')
    .update({ financial_transaction_id: transaction.id })
    .eq('id', installmentRow.id)

  // Histórico da OS: depois do último passo de negócio; falha aqui nunca derruba o recebimento.
  await recordWithContext(history, supabase, async () => [osEvent('payment.extra_received', {
    organizationId,
    serviceOrderId: orderId,
    entityType: 'financial_transaction',
    entityId: transaction.id,
    idempotencyKey: OS_EVENT_KEYS.extraPayment(transaction.id)
  }, {
    amount: snapshotMoney(parsedAmount),
    payment_method: snapshotMethod(paymentMethod),
    payment_date: snapshotDate(effectiveDate),
    bank_account_name: await loadBankAccountName(supabase, organizationId, bankAccountId)
  })])
  await recalculateServiceOrderPaymentStatus({
    supabase,
    organizationId,
    orderId,
    userEmail: authUser.email,
    history
  })

  const commissionResult = await releaseServiceOrderCommissions({
    supabase,
    organizationId,
    orderId,
    userEmail: authUser.email,
    triggeringInstallmentId: installmentRow.id,
    history
  })

  const { data: updatedOrder } = await supabase
    .from('service_orders')
    .select('*')
    .eq('id', orderId)
    .single()

  recordAudit(event, { before: order as Record<string, unknown>, after: updatedOrder as Record<string, unknown> | null, extra: { installment_id: installmentRow.id, amount: installmentRow.amount, financial_transaction_id: transaction.id } })

  return {
    data: {
      order: updatedOrder,
      installment: { ...installmentRow, financial_transaction_id: transaction.id },
      warnings: commissionResult.warnings
    }
  }
})
