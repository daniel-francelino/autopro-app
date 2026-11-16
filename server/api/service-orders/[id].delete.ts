import { defineEventHandler, getRouterParam, createError, readBody } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { revertStatementOnAccount } from '../../utils/bank-balance'
import { requireAuthUser } from '../../utils/require-auth'
import { resolveOrganizationId } from '../../utils/organization'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { assertNoPaidCommission, deleteUnpaidCommissionOrBlock } from '../../utils/service-order-paid-commission-guard'
import { assertServiceOrderDeletable, requireServiceOrderReason } from '../../utils/service-order-deletion-guard'
import { recordAudit } from '../../utils/audit/record'
import { softDeleteFinancialTransaction, FINANCIAL_TRANSACTION_DELETION_SOURCES } from '../../utils/financial-transaction-deletion'
import { OS_SOURCE_POLICIES, historyContext, recordWithContext } from '../../utils/os-history/events'
import { buildOrderDeletedEvent } from '../../utils/os-history/order-events'

/**
 * DELETE /api/service-orders/:id   body: { reason }
 * Exclui uma OS "limpa" (criada por engano): não concluída, sem pagamento, sem parcelas e sem comissão paga.
 * OS concluída/cancelada ou com pagamento NÃO é excluída (409): o caminho é cancelar (cancelando o pagamento antes).
 * Motivo obrigatório; vai para o histórico da OS e para a auditoria.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'orders.delete', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const history = historyContext(event, OS_SOURCE_POLICIES.orderDelete)
  const orderId = getRouterParam(event, 'id')

  if (!orderId) {
    throw createError({ statusCode: 400, statusMessage: 'orderId is required' })
  }

  const reason = requireServiceOrderReason(await readBody(event).catch(() => null), 'exclusão')

  const warnings: string[] = []

  // Fetch order and verify access
  const { data: order, error: orderError } = await supabase
    .from('service_orders')
    .select('*')
    .eq('id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (orderError || !order) {
    throw createError({ statusCode: 404, statusMessage: 'Service order not found or access denied' })
  }

  // Só OS "limpa" pode ser excluída — antes de qualquer escrita.
  await assertServiceOrderDeletable({ supabase, organizationId, order })

  let deletedStatements = 0
  let deletedTransactions = 0
  let deletedCommissions = 0
  let deletedInstallments = 0

  // Helper to delete bank statements and revert balances
  const deleteStatementsAndRevert = async (transactionId: string) => {
    const { data: statements } = await supabase
      .from('bank_account_statements')
      .select('*')
      .eq('financial_transaction_id', transactionId)
      .eq('organization_id', organizationId)

    for (const stmt of statements || []) {
      try {
        await revertStatementOnAccount({ supabase, organizationId, statement: stmt, userEmail: authUser.email })
        await supabase.from('bank_account_statements').delete().eq('id', stmt.id)
        deletedStatements++
      } catch (err: unknown) {
        warnings.push(`Failed to delete statement ${stmt.id}: ${(err as Error).message}`)
      }
    }
  }

  // 1. Delete commissions and linked financial entries
  const { data: commissions } = await supabase
    .from('employee_financial_records')
    .select('*')
    .eq('service_order_id', orderId)
    .eq('record_type', 'commission')
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  // PR-5 (US-11): comissão paga ativa bloqueia (409) antes de qualquer escrita.
  assertNoPaidCommission(commissions)

  // D5: ids/valores removidos, gravados na auditoria da requisição.
  const removedCommissions: Array<Record<string, unknown>> = []
  const removedInstallments: Array<Record<string, unknown>> = []
  const removedTransactions: Array<Record<string, unknown>> = []

  for (const commission of commissions || []) {
    removedCommissions.push({
      id: commission.id,
      employee_id: commission.employee_id ?? null,
      amount: commission.amount ?? null,
      status: commission.status ?? null,
      financial_transaction_id: commission.financial_transaction_id ?? null
    })
    // P5-F1: delete condicional primeiro; pagamento concorrente => 409 antes de tocar no dinheiro.
    await deleteUnpaidCommissionOrBlock(supabase, organizationId, String(commission.id))
    if (commission.financial_transaction_id) {
      await deleteStatementsAndRevert(commission.financial_transaction_id)
      const { error } = await softDeleteFinancialTransaction({
        supabase,
        id: commission.financial_transaction_id,
        organizationId,
        reason: `Estorno automático: OS #${order.number} excluída (comissão revertida)`,
        source: FINANCIAL_TRANSACTION_DELETION_SOURCES.SERVICE_ORDER_DELETE,
        userEmail: authUser.email
      })
      if (!error) {
        deletedTransactions++
        removedTransactions.push({ id: commission.financial_transaction_id, origin: 'commission' })
      }
    }
    deletedCommissions++
  }

  // 2. Delete installments and linked financial entries
  const { data: installments } = await supabase
    .from('service_order_installments')
    .select('*')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)

  for (const installment of installments || []) {
    removedInstallments.push({
      id: installment.id,
      amount: installment.amount ?? null,
      status: installment.status ?? null,
      financial_transaction_id: installment.financial_transaction_id ?? null
    })
    if (installment.financial_transaction_id) {
      await deleteStatementsAndRevert(installment.financial_transaction_id)
      const { error } = await softDeleteFinancialTransaction({
        supabase,
        id: installment.financial_transaction_id,
        organizationId,
        reason: `Estorno automático: OS #${order.number} excluída (parcela revertida)`,
        source: FINANCIAL_TRANSACTION_DELETION_SOURCES.SERVICE_ORDER_DELETE,
        userEmail: authUser.email
      })
      if (!error) {
        deletedTransactions++
        removedTransactions.push({ id: installment.financial_transaction_id, origin: 'installment' })
      }
    }
    await supabase.from('service_order_installments').delete().eq('id', installment.id)
    deletedInstallments++
  }

  // 3. Delete financial entries directly linked to the order
  const { data: directTransactions } = await supabase
    .from('financial_transactions')
    .select('id, amount, type')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  for (const tx of directTransactions || []) {
    await deleteStatementsAndRevert(tx.id)
    const { error } = await softDeleteFinancialTransaction({
      supabase,
      id: tx.id,
      organizationId,
      reason: `Estorno automático: OS #${order.number} excluída`,
      source: FINANCIAL_TRANSACTION_DELETION_SOURCES.SERVICE_ORDER_DELETE,
      userEmail: authUser.email
    })
    if (!error) {
      deletedTransactions++
      removedTransactions.push({ id: tx.id, amount: tx.amount ?? null, type: tx.type ?? null, origin: 'direct' })
    }
  }

  // 4. Soft-delete the order
  const { error: deleteError } = await supabase
    .from('service_orders')
    .update({
      deleted_at: new Date().toISOString(),
      deleted_by: authUser.email
    })
    .eq('id', orderId)

  if (deleteError) {
    throw createError({ statusCode: 500, statusMessage: `Failed to delete service order: ${deleteError.message}` })
  }

  // Histórico da OS: só depois do soft delete confirmado (o erro acima já interrompeu o fluxo).
  // Resumo (só contagens, sem valores) do que a exclusão limpou: recebimentos = parcelas e lançamentos de entrada estornados.
  await recordWithContext(history, supabase, () => [buildOrderDeletedEvent(organizationId, orderId, order.number, history.scope!, {
    installments: deletedInstallments,
    receipts: removedTransactions.filter(t => t.origin === 'installment' || (t.origin === 'direct' && t.type === 'income')).length,
    transactions: deletedTransactions,
    commissions: deletedCommissions
  }, reason)])

  recordAudit(event, { before: order as Record<string, unknown>, extra: {
    reason,
    deleted: { statements: deletedStatements, transactions: deletedTransactions, commissions: deletedCommissions, installments: deletedInstallments },
    removed: { commissions: removedCommissions, installments: removedInstallments, financial_transactions: removedTransactions }
  } })

  return {
    data: {
      orderId,
      orderNumber: order.number,
      deleted: {
        statements: deletedStatements,
        transactions: deletedTransactions,
        commissions: deletedCommissions,
        installments: deletedInstallments
      },
      warnings
    }
  }
})
