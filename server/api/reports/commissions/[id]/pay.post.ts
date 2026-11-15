import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../../utils/supabase'
import { requireAuthUser } from '../../../../utils/require-auth'
import { requireOrgPermission } from '../../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../../utils/organization'
import { recordAudit } from '../../../../utils/audit/record'
import { revertStatementOnAccount } from '../../../../utils/bank-balance'
import { resolveDefaultCategoryId } from '../../../../utils/financial-category-defaults'
import { softDeleteFinancialTransaction, FINANCIAL_TRANSACTION_DELETION_SOURCES } from '../../../../utils/financial-transaction-deletion'
import { dayKeyBRT, noonBRTIso, nowInstantIso } from '../../../../../lib/utils/brazil-time'
import { OS_SOURCE_POLICIES, buildCommissionPaidEvent, historyContext, recordWithContext } from '../../../../utils/os-history/events'

const ALREADY_PAID_MESSAGE = 'Esta comissão já está paga.'

function normalizeNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

// payment_date = instante ISO; datas derivadas (despesa, extrato, histórico) = dia BRT (PR-15a).
function resolvePaymentMoment(value: unknown): { instant: string, day: string } {
  const raw = String(value ?? '').trim()
  if (raw) {
    const day = dayKeyBRT(raw)
    if (!day) throw createError({ statusCode: 400, statusMessage: 'Data de pagamento inválida' })
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { instant: noonBRTIso(day), day }
    return { instant: new Date(raw).toISOString(), day }
  }
  const instant = nowInstantIso()
  return { instant, day: dayKeyBRT(instant)! }
}

/**
 * POST /api/reports/commissions/:id/pay
 * Marks a single employee_financial_record (commission) as paid, creating
 * the matching expense transaction and bank statement entry. Mirrors
 * /api/financial/pay-commissions-bulk for a single record — previously this
 * endpoint only flipped the status, never moving the bank balance.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const history = historyContext(event, OS_SOURCE_POLICIES.commissionPay)
  const id = getRouterParam(event, 'id')

  const { data: existing } = await supabase
    .from('employee_financial_records')
    .select('*')
    .eq('id', id!)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Comissão não encontrada' })
  if (existing.status === 'paid') throw createError({ statusCode: 409, statusMessage: ALREADY_PAID_MESSAGE })

  const body = (await readBody(event).catch(() => null)) || {}
  const requestedAccountId = body?.bankAccountId ? String(body.bankAccountId) : null
  const { instant: paymentInstant, day: paymentDate } = resolvePaymentMoment(body?.paymentDate)

  let bankAccount: { id: string, current_balance: number | string | null }

  if (requestedAccountId) {
    const { data: account } = await supabase
      .from('bank_accounts')
      .select('*')
      .eq('id', requestedAccountId)
      .eq('organization_id', organizationId)
      .maybeSingle()
    if (!account) throw createError({ statusCode: 400, statusMessage: 'Conta bancária inválida ou acesso negado' })
    bankAccount = account
  } else {
    const { data: activeAccounts } = await supabase
      .from('bank_accounts')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .limit(1)
    if (!activeAccounts || activeAccounts.length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Nenhuma conta bancária ativa encontrada. Configure uma conta bancária antes de pagar comissões.' })
    }
    bankAccount = activeAccounts[0]
  }

  const amount = normalizeNumber(existing.amount)
  const previousBalance = normalizeNumber(bankAccount.current_balance)
  const nextBalance = previousBalance - amount
  const description = existing.description || `Pagamento de comissão (${id})`
  const notes = `Pagamento de comissão - ${String(existing.employee_id || '')}`

  let transactionId: string | null = null
  let statementId: string | null = null
  let balanceUpdated = false
  let reserved = false

  // Reserva condicional pending -> paid: só uma chamada concorrente consegue 1 linha afetada.
  const { data: reservedRows, error: reserveError } = await supabase
    .from('employee_financial_records')
    .update({ status: 'paid', payment_date: paymentInstant, updated_by: authUser.email })
    .eq('id', id!)
    .eq('organization_id', organizationId)
    .eq('status', 'pending')
    .is('deleted_at', null)
    .select('id')

  if (reserveError) throw createError({ statusCode: 500, statusMessage: reserveError.message })
  if (!reservedRows || reservedRows.length !== 1) throw createError({ statusCode: 409, statusMessage: ALREADY_PAID_MESSAGE })
  reserved = true

  try {
    const salariesCategory = await resolveDefaultCategoryId(supabase, organizationId, 'Salários', 'expense')

    const { data: transaction, error: transactionError } = await supabase
      .from('financial_transactions')
      .insert({
        description,
        amount,
        due_date: paymentDate,
        type: 'expense',
        status: 'paid',
        category: salariesCategory.name,
        category_id: salariesCategory.id,
        recurrence: 'non_recurring',
        bank_account_id: bankAccount.id,
        employee_financial_record_id: id,
        notes,
        organization_id: organizationId,
        created_by: authUser.email
      })
      .select()
      .single()

    if (transactionError || !transaction) throw new Error(transactionError?.message || 'Erro ao criar transação financeira')
    transactionId = transaction.id

    const { error: balanceError } = await supabase
      .from('bank_accounts')
      .update({ current_balance: nextBalance, updated_by: authUser.email })
      .eq('id', bankAccount.id)
      .eq('organization_id', organizationId)

    if (balanceError) throw new Error(balanceError.message)
    balanceUpdated = true

    const { data: statement, error: statementError } = await supabase
      .from('bank_account_statements')
      .insert({
        bank_account_id: bankAccount.id,
        financial_transaction_id: transactionId,
        transaction_date: paymentDate,
        description,
        transaction_type: 'expense',
        amount,
        previous_balance: previousBalance,
        balance_after: nextBalance,
        notes,
        organization_id: organizationId,
        created_by: authUser.email
      })
      .select()
      .single()

    if (statementError || !statement) throw new Error(statementError?.message || 'Erro ao criar extrato bancário')
    statementId = statement.id

    const { data: item, error: updateError } = await supabase
      .from('employee_financial_records')
      .update({
        financial_transaction_id: transactionId,
        updated_by: authUser.email
      })
      .eq('id', id!)
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .select()
      .single()

    if (updateError || !item) throw new Error(updateError?.message || 'Erro ao confirmar pagamento da comissão')

    recordAudit(event, {
      resourceType: 'employee_financial_record',
      resourceId: id,
      before: { status: existing.status, amount, service_order_id: existing.service_order_id ?? null },
      after: { status: 'paid', amount, service_order_id: existing.service_order_id ?? null },
      extra: { financial_transaction_id: transactionId, bank_account_id: bankAccount.id, balance: { from: previousBalance, to: nextBalance } }
    })

    // Histórico da OS: só comissão de OS, depois do último passo confirmado; falha aqui nunca derruba o pagamento.
    if (existing.service_order_id && existing.record_type === 'commission') {
      await recordWithContext(history, supabase, async () => [await buildCommissionPaidEvent(supabase, {
        organizationId,
        serviceOrderId: String(existing.service_order_id),
        recordId: String(id),
        employeeId: existing.employee_id,
        amount,
        paymentDate,
        bankAccountId: bankAccount.id,
        transactionId: String(transactionId)
      })])
    }

    return { success: true, data: item }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)

    // Desfaz em ordem inversa, pelo valor movido (nunca regrava saldo absoluto). Para na 1ª falha do desfazer,
    // sem nova tentativa: continuar reabriria o registro com o saldo ainda debitado (risco de pagar em dobro).
    let failedStep: string | null = null
    const undo = async (step: string, fn: () => Promise<boolean>) => {
      if (failedStep) return
      let ok = false
      try {
        ok = await fn()
      } catch {
        ok = false
      }
      if (!ok) failedStep = step
    }

    if (statementId) {
      await undo('extrato', async () => {
        const { error: e } = await supabase.from('bank_account_statements').delete().eq('id', statementId!).eq('organization_id', organizationId)
        return !e
      })
    }
    if (balanceUpdated) {
      await undo('saldo', () => revertStatementOnAccount({
        supabase,
        organizationId,
        statement: { bank_account_id: bankAccount.id, amount, transaction_type: 'expense' },
        userEmail: authUser.email
      }))
    }
    if (transactionId) {
      await undo('despesa', async () => {
        const res = await softDeleteFinancialTransaction({
          supabase,
          id: transactionId!,
          organizationId,
          reason: `Rollback automático: falha ao pagar comissão (${message})`,
          source: FINANCIAL_TRANSACTION_DELETION_SOURCES.COMMISSION_PAY_ROLLBACK,
          userEmail: authUser.email
        })
        return !res?.error
      })
    }
    if (reserved) {
      await undo('reserva', async () => {
        const { error: e } = await supabase
          .from('employee_financial_records')
          .update({ status: 'pending', payment_date: null, financial_transaction_id: null, updated_by: authUser.email })
          .eq('id', id!)
          .eq('organization_id', organizationId)
          .is('deleted_at', null) // um DELETE durante o pagamento não pode deixar o registro pending e excluído
        return !e
      })
    }

    if (failedStep) {
      console.error('[commission-pay] falha ao desfazer pagamento; possível inconsistência', {
        record_id: id,
        financial_transaction_id: transactionId,
        bank_account_id: bankAccount.id,
        amount,
        failed_undo_step: failedStep,
        original_error: message
      })
      throw createError({
        statusCode: 500,
        statusMessage: `Falha ao pagar a comissão e ao desfazer (${failedStep}). Possível inconsistência financeira no registro ${id}; verifique o saldo e o extrato.`
      })
    }

    throw createError({ statusCode: 500, statusMessage: message })
  }
})
