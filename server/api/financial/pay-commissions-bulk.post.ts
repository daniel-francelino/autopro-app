import { defineEventHandler, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { recordAudit } from '../../utils/audit/record'
import { recordCommissionRecordChanges } from '../../utils/audit/commission-changes'
import { revertStatementOnAccount } from '../../utils/bank-balance'
import { resolveDefaultCategoryId } from '../../utils/financial-category-defaults'
import { softDeleteFinancialTransaction, FINANCIAL_TRANSACTION_DELETION_SOURCES } from '../../utils/financial-transaction-deletion'
import { dayKeyBRT, noonBRTIso, nowInstantIso } from '../../../lib/utils/brazil-time'
import { OS_SOURCE_POLICIES, buildCommissionPaidEvent, createHistoryCache, historyContext, loadEmployeeNames, prefetchReceivedTotals, recordWithContext } from '../../utils/os-history/events'

/**
 * POST /api/financial/pay-commissions-bulk
 * Pays multiple commission/bonus records, creates financial transactions & bank statements.
 * Migrated from: supabase/functions/payCommissionsBulk
 *
 * Per item: conditional reservation (pending -> paid) -> expense -> balance -> statement -> link.
 * A step failure isolates the item and is undone in reverse order by the amount moved.
 */

// Só comissão e bônus pagam em lote (advance/salary/discount e valores legados são não elegíveis).
const ELIGIBLE_RECORD_TYPES = new Set(['commission', 'bonus'])

type ItemStatus = 'paid' | 'failed' | 'critical' | 'ineligible'
type ItemResult = { registroId: string, status: ItemStatus, code?: string, message?: string, lancamentoId?: string }

function normalizeId(value: unknown) {
  const id = String(value ?? '').trim()
  return id.length > 0 ? id : null
}

function normalizeNumber(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Number.parseFloat(String(value ?? ''))
  return Number.isFinite(parsed) ? parsed : 0
}

// Só o dia BRT escolhido ('YYYY-MM-DD' ou instante ISO); inválido/vazio -> null.
function normalizeIsoDateOrNull(value: unknown) {
  return dayKeyBRT(String(value ?? ''))
}

function parseStringArray(value: unknown) {
  if (!Array.isArray(value)) return []
  return value.map((item: unknown) => normalizeId(item)).filter(Boolean) as string[]
}

function uniquePreserveOrder(ids: string[]) {
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const body = (await readBody(event)) || {}
  const registroIds = uniquePreserveOrder(parseStringArray(body.registroIds))

  if (registroIds.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'registroIds é obrigatório (array não vazio)' })
  }
  if (registroIds.length > 200) {
    throw createError({ statusCode: 400, statusMessage: 'Limite excedido: máximo 200 registros por operação' })
  }

  const requestedContaId = normalizeId(body.contaBancariaId)
  const nowInstant = nowInstantIso()
  const today = dayKeyBRT(nowInstant)!
  const chosenDay = normalizeIsoDateOrNull(body.dataPagamento)
  // Informada e inválida => 400 do lote antes de qualquer reserva (vazio/ausente = hoje).
  if (!chosenDay && String(body.dataPagamento ?? '').trim()) {
    throw createError({ statusCode: 400, statusMessage: 'Data de pagamento inválida' })
  }
  const dataPagamento = chosenDay || today
  const dateStrategy = body.dateStrategy === 'reference_date' ? 'reference_date' : 'today'

  let contaBancaria: { id?: string } | null = null

  // Conta validada ANTES de qualquer reserva.
  if (requestedContaId) {
    const { data: conta } = await supabase.from('bank_accounts').select('*').eq('id', requestedContaId).eq('organization_id', organizationId).single()
    if (!conta) throw createError({ statusCode: 400, statusMessage: 'Conta bancária inválida ou acesso negado' })
    contaBancaria = conta
  } else {
    const { data: contasAtivas } = await supabase.from('bank_accounts').select('*').eq('organization_id', organizationId).eq('is_active', true).limit(1)
    if (!contasAtivas || contasAtivas.length === 0) {
      throw createError({ statusCode: 400, statusMessage: 'Nenhuma conta bancária ativa encontrada. Configure uma conta bancária antes de pagar comissões.' })
    }
    contaBancaria = contasAtivas[0]
  }

  const history = historyContext(event, OS_SOURCE_POLICIES.commissionBulk)
  const paidForHistory: Array<{ registro: Record<string, unknown>, transactionId: string, paymentDate: string }> = []

  const salariesCategory = await resolveDefaultCategoryId(supabase, organizationId, 'Salários', 'expense')
  const contaId = String(contaBancaria?.id || '')

  const results: ItemResult[] = []
  const counts: Record<ItemStatus, number> = { paid: 0, failed: 0, critical: 0, ineligible: 0 }
  const push = (r: ItemResult) => {
    counts[r.status] += 1
    results.push(r)
  }

  for (const registroId of registroIds) {
    const { data: registro } = await supabase.from('employee_financial_records').select('*').eq('id', registroId).eq('organization_id', organizationId).is('deleted_at', null).single()

    // Outra organização e id inexistente retornam a mesma falha (não revela existência).
    if (!registro) {
      push({ registroId, status: 'failed', code: 'NOT_FOUND', message: 'Registro não encontrado ou acesso negado' })
      continue
    }

    if (!ELIGIBLE_RECORD_TYPES.has(String(registro.record_type || ''))) {
      push({ registroId, status: 'ineligible', code: 'INELIGIBLE_TYPE', message: 'Tipo de registro não suportado para pagamento em massa' })
      continue
    }

    if (String(registro.status || '') === 'paid') {
      push({ registroId, status: 'failed', code: 'ALREADY_PAID', message: 'Já estava pago' })
      continue
    }

    // Dia BRT (despesa, extrato, histórico) e instante gravado em payment_date.
    const registroDataPagamento = dateStrategy === 'reference_date'
      ? (dayKeyBRT(registro.reference_date as string | null) || today)
      : dataPagamento
    const registroInstante = dateStrategy === 'reference_date' || chosenDay
      ? noonBRTIso(registroDataPagamento)
      : nowInstant
    const valor = normalizeNumber(registro.amount)
    const description = registro.description || `Pagamento de comissão (${registroId})`
    const notes = `Pagamento de comissão - ${String(registro.employee_id || '')}`

    // Reserva condicional pending -> paid: só um chamador concorrente obtém 1 linha afetada.
    const { data: reservedRows, error: reserveError } = await supabase.from('employee_financial_records')
      .update({ status: 'paid', payment_date: registroInstante, updated_by: authUser.email })
      .eq('id', registroId)
      .eq('organization_id', organizationId)
      .eq('status', 'pending')
      .is('deleted_at', null)
      .select('id')

    if (reserveError) {
      push({ registroId, status: 'failed', code: 'STEP_FAILED', message: reserveError.message })
      continue
    }
    if (!reservedRows || reservedRows.length !== 1) {
      push({ registroId, status: 'failed', code: 'ALREADY_PAID', message: 'Já estava pago' })
      continue
    }

    let lancamentoId: string | null = null
    let extratoId: string | null = null
    let updatedConta = false

    try {
      const { data: contaAtual } = await supabase.from('bank_accounts').select('*').eq('id', contaId).eq('organization_id', organizationId).single()
      if (!contaAtual) throw new Error('Conta bancária não encontrada ou acesso negado')

      const saldoAnterior = normalizeNumber(contaAtual.current_balance)
      const saldoPosterior = saldoAnterior - valor

      const { data: lancamento, error: lancamentoError } = await supabase.from('financial_transactions').insert({
        description,
        amount: valor,
        due_date: registroDataPagamento,
        type: 'expense',
        status: 'paid',
        category: salariesCategory.name,
        category_id: salariesCategory.id,
        recurrence: 'non_recurring',
        bank_account_id: contaId,
        employee_financial_record_id: registroId,
        notes,
        organization_id: organizationId,
        created_by: authUser.email
      }).select().single()
      if (lancamentoError || !lancamento) throw new Error(lancamentoError?.message || 'Erro ao criar transação financeira')
      lancamentoId = lancamento.id

      const { error: saldoError } = await supabase.from('bank_accounts')
        .update({ current_balance: saldoPosterior, updated_by: authUser.email })
        .eq('id', contaId)
        .eq('organization_id', organizationId)
      if (saldoError) throw new Error(saldoError.message)
      updatedConta = true

      const { data: extrato, error: extratoError } = await supabase.from('bank_account_statements').insert({
        bank_account_id: contaId,
        financial_transaction_id: lancamentoId,
        transaction_date: registroDataPagamento,
        description,
        transaction_type: 'expense',
        amount: valor,
        previous_balance: saldoAnterior,
        balance_after: saldoPosterior,
        notes,
        organization_id: organizationId,
        created_by: authUser.email
      }).select().single()
      if (extratoError || !extrato) throw new Error(extratoError?.message || 'Erro ao criar extrato bancário')
      extratoId = extrato.id

      // Status must be 'paid' (DB check constraint only allows 'paid'/'pending'); already set by the reservation.
      const { data: registroUpdated, error: registroError } = await supabase.from('employee_financial_records')
        .update({ financial_transaction_id: lancamentoId, updated_by: authUser.email })
        .eq('id', registroId)
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .select('id')
      if (registroError) throw new Error(registroError.message)
      if (!registroUpdated || registroUpdated.length === 0) throw new Error('Registro foi excluído durante o pagamento')

      push({ registroId, status: 'paid', lancamentoId: String(lancamentoId) })
      // Só entra no histórico o que confirmou o último passo.
      paidForHistory.push({ registro, transactionId: String(lancamentoId), paymentDate: String(registroDataPagamento) })
    } catch (error: unknown) {
      const errorMessage = (error as { message?: string } | null)?.message || String(error)

      // Desfaz em ordem inversa, pelo valor movido (nunca saldo absoluto). Para na 1ª falha do desfazer, sem nova tentativa.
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

      if (extratoId) {
        await undo('extrato', async () => {
          const { error: e } = await supabase.from('bank_account_statements').delete().eq('id', extratoId!).eq('organization_id', organizationId)
          return !e
        })
      }
      if (updatedConta) {
        await undo('saldo', () => revertStatementOnAccount({
          supabase,
          organizationId,
          statement: { bank_account_id: contaId, amount: valor, transaction_type: 'expense' },
          userEmail: authUser.email
        }))
      }
      if (lancamentoId) {
        await undo('despesa', async () => {
          const res = await softDeleteFinancialTransaction({
            supabase,
            id: lancamentoId!,
            organizationId,
            reason: `Rollback automático: falha ao pagar comissão em lote (${errorMessage})`,
            source: FINANCIAL_TRANSACTION_DELETION_SOURCES.PAY_COMMISSIONS_BULK_ROLLBACK,
            userEmail: authUser.email
          })
          return !res?.error
        })
      }
      // Restaura os valores originais de payment_date e financial_transaction_id (pré-reserva).
      await undo('reserva', async () => {
        const { error: e } = await supabase.from('employee_financial_records')
          .update({
            status: 'pending',
            payment_date: registro.payment_date ?? null,
            financial_transaction_id: registro.financial_transaction_id ?? null,
            updated_by: authUser.email
          })
          .eq('id', registroId)
          .eq('organization_id', organizationId)
        return !e
      })

      if (failedStep) {
        console.error('[commission-pay-bulk] falha ao desfazer pagamento; possível inconsistência', {
          record_id: registroId,
          financial_transaction_id: lancamentoId,
          bank_account_id: contaId,
          amount: valor,
          failed_undo_step: failedStep,
          original_error: errorMessage
        })
        push({
          registroId,
          status: 'critical',
          code: 'UNDO_FAILED',
          message: `Falha ao pagar e ao desfazer (${failedStep}). Possível inconsistência financeira no registro ${registroId}; verifique o saldo e o extrato. Erro original: ${errorMessage}`
        })
      } else {
        push({ registroId, status: 'failed', code: 'STEP_FAILED', message: errorMessage })
      }
    }
  }

  const paidCount = counts.paid
  const failedCount = counts.failed
  const criticalCount = counts.critical
  const ineligibleCount = counts.ineligible
  const skippedCount = ineligibleCount // alias de compatibilidade

  // Histórico da OS: uma gravação por comissão de OS paga, depois do loop (nunca derruba o lote).
  const accountId = contaId
  await recordWithContext(history, supabase, async () => {
    const events = []
    // Cache por requisição: nomes em lote (1 consulta), conta e recebido por OS uma vez só.
    const cache = createHistoryCache()
    await loadEmployeeNames(supabase, organizationId, paidForHistory.map(p => p.registro.employee_id as string | null), cache)
    await prefetchReceivedTotals(supabase, organizationId, paidForHistory.map(p => p.registro.service_order_id as string | null), cache)
    for (const p of paidForHistory) {
      if (!p.registro.service_order_id || p.registro.record_type !== 'commission' || !p.transactionId) continue
      events.push(await buildCommissionPaidEvent(supabase, {
        organizationId,
        serviceOrderId: String(p.registro.service_order_id),
        recordId: String(p.registro.id),
        employeeId: p.registro.employee_id as string | null,
        amount: p.registro.amount,
        paymentDate: p.paymentDate,
        bankAccountId: accountId,
        transactionId: p.transactionId,
        cache
      }))
    }
    return events
  })

  recordCommissionRecordChanges(event, paidForHistory.filter(p => p.registro.record_type === 'commission').map(({ registro }) => ({
    id: String(registro.id),
    employee_id: String(registro.employee_id),
    service_order_id: registro.service_order_id ? String(registro.service_order_id) : null,
    op: 'update' as const,
    before: { status: String(registro.status ?? 'pending'), amount: registro.amount as number | string | null },
    after: { status: 'paid', amount: registro.amount as number | string | null }
  })))
  recordAudit(event, {
    extra: {
      paidCount,
      failedCount,
      criticalCount,
      ineligibleCount,
      skippedCount,
      results: results.map(r => ({ id: r.registroId ?? null, status: r.status, code: r.code ?? null, message: r.message ?? null }))
    }
  })

  return {
    organization_id: organizationId,
    data: { paidCount, failedCount, criticalCount, ineligibleCount, skippedCount, results }
  }
})
