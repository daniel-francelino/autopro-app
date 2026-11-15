import type { SupabaseClient } from '@supabase/supabase-js'
import { applyBalanceDelta, statementBalanceDelta } from './bank-balance'
import { softDeleteFinancialTransaction, FINANCIAL_TRANSACTION_DELETION_SOURCES } from './financial-transaction-deletion'

/**
 * Estorno da exclusão de UM registro financeiro de funcionário já pago (E2..E8 do desenho
 * docs/financial/audits/comissoes/desenho-estorno-pagamento.md, 2.3). Compartilhado entre
 * DELETE /api/reports/commissions/:id e POST /api/reports/commissions/bulk-delete.
 * Sem transação/RPC: reivindicação condicional + desfazer em ordem inversa pelo valor movido.
 */

export const COMMISSION_REVERSAL_SOURCE = FINANCIAL_TRANSACTION_DELETION_SOURCES.EMPLOYEE_FINANCIAL_RECORD_PAID_REVERSAL
const SOURCE_IN_PROGRESS = `${COMMISSION_REVERSAL_SOURCE}.in_progress`
const SOURCE_NO_EXPENSE = 'employee_financial_records.paid_delete_no_expense'
export const COMMISSION_REVERSAL_CONFLICT_MESSAGE = 'Este registro já foi excluído ou alterado por outra operação.'
const REVERSAL_PREFIX = 'Estorno'
/** Limite do motivo da exclusão (após trim) e da descrição do extrato (varchar 300). */
export const COMMISSION_REASON_MAX_LENGTH = 500
export const COMMISSION_REASON_TOO_LONG_MESSAGE = `O motivo deve ter no máximo ${COMMISSION_REASON_MAX_LENGTH} caracteres.`
const STATEMENT_DESCRIPTION_MAX_LENGTH = 300

type Row = Record<string, unknown>

/** conflict = perdeu a corrida (409); step = falha de etapa já desfeita (500); critical = desfazer/finalização falhou (500). */
export class CommissionReversalError extends Error {
  constructor(public kind: 'conflict' | 'step' | 'critical', public statusCode: number, message: string) {
    super(message)
  }
}

export interface PaidCommissionReversalResult {
  deletion_reason: string
  deletion_source: string
  reversal: 'reversed' | 'no_expense'
  financial_transaction_id: string | null
  bank_account_id: string | null
  reversed_amount: number
}

export async function reversePaidCommissionRecord(params: {
  supabase: SupabaseClient
  organizationId: string
  userEmail: string | null | undefined
  id: string
  existing: Row
  reason: string
}): Promise<PaidCommissionReversalResult> {
  const { supabase, organizationId, userEmail, id, existing, reason } = params
  const recordScope = <T extends { eq: (col: string, val: string) => T }>(q: T) => q.eq('id', id).eq('organization_id', organizationId)

  // E2: reivindicação (porta de concorrência). Já tira o registro das telas e do pagamento.
  const { data: claimed, error: claimError } = await recordScope(
    supabase.from('employee_financial_records').update({
      deleted_at: new Date().toISOString(),
      deleted_by: userEmail || null,
      deletion_reason: reason,
      deletion_source: SOURCE_IN_PROGRESS
    })
  ).eq('status', 'paid').is('deleted_at', null).select('id')

  if (claimError) throw new CommissionReversalError('step', 500, claimError.message)
  if (!claimed || claimed.length !== 1) throw new CommissionReversalError('conflict', 409, COMMISSION_REVERSAL_CONFLICT_MESSAGE)

  // Desfazer em ordem inversa, pelo valor movido. Para na 1ª falha, sem nova tentativa.
  const undoStack: Array<{ step: string, fn: () => Promise<boolean> }> = [{
    step: 'restauração do registro',
    fn: async () => {
      const { error } = await recordScope(
        supabase.from('employee_financial_records').update({ deleted_at: null, deleted_by: null, deletion_reason: null, deletion_source: null })
      ).eq('deletion_source', SOURCE_IN_PROGRESS)
      return !error
    }
  }]
  let transactionId: string | null = null
  let accountId: string | null = null
  let reversedAmount = 0

  const critical = (step: string, original: string) => {
    console.error('[commission-delete] falha crítica no estorno; possível inconsistência', {
      record_id: id,
      financial_transaction_id: transactionId ?? existing.financial_transaction_id ?? null,
      bank_account_id: accountId,
      amount: reversedAmount || Number(existing.amount) || 0,
      failed_step: step,
      original_error: original
    })
    return new CommissionReversalError(
      'critical',
      500,
      `Falha ao estornar a exclusão (${step}). Possível inconsistência financeira no registro ${id}; verifique o saldo e o extrato.`
    )
  }

  let source = SOURCE_NO_EXPENSE
  try {
    // E3: localizar a despesa ativa. Ausente (vínculo nulo, inexistente ou já excluída) => sem despesa, sem mexer no saldo.
    let expense: Row | null = null
    if (existing.financial_transaction_id) {
      const { data, error } = await supabase
        .from('financial_transactions')
        .select('*')
        .eq('id', existing.financial_transaction_id as string)
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .maybeSingle()
      if (error) throw new Error(error.message)
      expense = data
    }

    if (expense) {
      source = COMMISSION_REVERSAL_SOURCE
      transactionId = String(expense.id)
      accountId = expense.bank_account_id ? String(expense.bank_account_id) : null

      // E4: extrato da despesa. Já existe estorno dela => não credita de novo (idempotência).
      const { data: statementRows, error: statementsError } = await supabase
        .from('bank_account_statements')
        .select('*')
        .eq('financial_transaction_id', transactionId)
        .eq('organization_id', organizationId)
      if (statementsError) throw new Error(statementsError.message)

      const rows = (statementRows || []) as Row[]
      const isReversal = (s: Row) => s.transaction_type === 'income' && String(s.description || '').startsWith(REVERSAL_PREFIX)
      const originals = rows.some(isReversal) ? [] : rows.filter(s => s.bank_account_id && statementBalanceDelta(s) !== 0)

      // E5: crédito pelo delta (inverso do efeito de cada original), por conta.
      const creditByAccount = new Map<string, number>()
      for (const s of originals) {
        const key = String(s.bank_account_id)
        creditByAccount.set(key, (creditByAccount.get(key) ?? 0) - statementBalanceDelta(s))
      }
      const running = new Map<string, number>()
      for (const [bankAccountId, credit] of creditByAccount) {
        const applied = await applyBalanceDelta({ supabase, organizationId, bankAccountId, delta: credit, userEmail })
        if (!applied) throw new Error('Falha ao creditar o saldo da conta')
        accountId = bankAccountId
        reversedAmount += credit
        running.set(bankAccountId, applied.previous)
        undoStack.push({
          step: 'saldo',
          fn: async () => !!(await applyBalanceDelta({ supabase, organizationId, bankAccountId, delta: -credit, userEmail }))
        })
      }

      // E6: linha(s) de estorno (nova linha por original; a original permanece).
      if (originals.length > 0) {
        const today = new Date().toISOString().split('T')[0]
        const reversalRows = originals.map((s) => {
          const credit = -statementBalanceDelta(s)
          const previous = running.get(String(s.bank_account_id))!
          const next = Math.round((previous + credit) * 100) / 100
          running.set(String(s.bank_account_id), next)
          return {
            bank_account_id: s.bank_account_id,
            financial_transaction_id: transactionId,
            transaction_date: today,
            description: `${REVERSAL_PREFIX}: ${s.description || expense!.description || `registro ${id}`}`.slice(0, STATEMENT_DESCRIPTION_MAX_LENGTH),
            transaction_type: credit > 0 ? 'income' : 'expense',
            amount: Math.abs(credit),
            previous_balance: previous,
            balance_after: next,
            notes: `Estorno da exclusão do registro ${id}. Motivo: ${reason}`,
            organization_id: organizationId,
            created_by: userEmail
          }
        })
        for (const row of reversalRows) {
          const { data: inserted, error: insertError } = await supabase
            .from('bank_account_statements')
            .insert(row)
            .select('id')
            .single()
          if (insertError || !inserted) throw new Error(insertError?.message || 'Erro ao criar a linha de estorno no extrato')
          const statementId = String(inserted.id)
          undoStack.push({
            step: 'extrato de estorno',
            fn: async () => {
              const { error } = await supabase.from('bank_account_statements').delete().eq('id', statementId).eq('organization_id', organizationId)
              return !error
            }
          })
        }
      }

      // E7: soft delete da despesa, conferindo o erro.
      const { error: expenseError } = await softDeleteFinancialTransaction({
        supabase,
        id: transactionId,
        organizationId,
        reason: `Estorno da exclusão do registro ${id}: ${reason}`,
        source: COMMISSION_REVERSAL_SOURCE,
        userEmail
      })
      if (expenseError) throw new Error(expenseError.message)
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    for (const { step, fn } of [...undoStack].reverse()) {
      let ok = false
      try {
        ok = await fn()
      } catch {
        ok = false
      }
      if (!ok) throw critical(`desfazer ${step}`, message)
    }
    throw new CommissionReversalError('step', 500, message)
  }

  // E8: finalização. Dinheiro já estornado: não desfaz; falha = crítica com marcador in_progress pesquisável.
  const { data: finalized, error: finalizeError } = await recordScope(
    supabase.from('employee_financial_records').update({ deletion_source: source })
  ).eq('deletion_source', SOURCE_IN_PROGRESS).select('id')
  if (finalizeError || !finalized || finalized.length !== 1) {
    throw critical('finalização', finalizeError?.message || 'nenhuma linha atualizada')
  }

  return {
    deletion_reason: reason,
    deletion_source: source,
    reversal: transactionId ? 'reversed' : 'no_expense',
    financial_transaction_id: transactionId,
    bank_account_id: accountId,
    reversed_amount: reversedAmount
  }
}
