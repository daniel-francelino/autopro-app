import type { SupabaseClient } from '@supabase/supabase-js'

type StatementLike = {
  bank_account_id?: string | null
  previous_balance?: number | string | null
  balance_after?: number | string | null
  amount?: number | string | null
  transaction_type?: string | null
}

/**
 * Efeito (com sinal) que o extrato teve no saldo da conta quando foi criado.
 * Receita: positivo; despesa/saída: negativo.
 */
export function statementBalanceDelta(statement: StatementLike): number {
  const after = statement.balance_after
  const before = statement.previous_balance
  if (after !== null && after !== undefined && before !== null && before !== undefined) {
    return Number(after) - Number(before)
  }
  const amount = Number(statement.amount || 0)
  return statement.transaction_type === 'income' ? amount : -amount
}

/**
 * Soma `delta` (com sinal) ao saldo ATUAL da conta (leitura imediatamente antes da escrita; nunca regrava
 * saldo absoluto antigo). Devolve os saldos efetivamente aplicados ou null se a leitura/escrita falhar
 * (conta inexistente na org inclusive). Sem nova tentativa.
 */
export async function applyBalanceDelta(params: {
  supabase: SupabaseClient
  organizationId: string
  bankAccountId: string
  delta: number
  userEmail?: string | null
}): Promise<{ previous: number, next: number } | null> {
  const { organizationId, bankAccountId } = params
  return withAccountLock(`${organizationId}:${bankAccountId}`, () => applyBalanceDeltaUnlocked(params))
}

// Serializa leitura+escrita do saldo por conta DENTRO do processo (evita perda de atualização entre requisições
// concorrentes na mesma instância). Não protege entre instâncias: isso exigiria RPC/atualização atômica no banco.
// LIMITE CONHECIDO: só `applyBalanceDelta` (estorno de comissão paga) passa por este lock. Pagamento individual e em
// lote e os recebimentos escrevem o saldo sem ele (risco R-1 aceito; ver PAY-05 e docs/engineering/comissoes-plano-implementacao.md).
const accountLocks = new Map<string, Promise<unknown>>()
function withAccountLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (accountLocks.get(key) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => undefined)
  accountLocks.set(key, tail)
  void tail.then(() => {
    if (accountLocks.get(key) === tail) accountLocks.delete(key)
  })
  return run
}

async function applyBalanceDeltaUnlocked(params: {
  supabase: SupabaseClient
  organizationId: string
  bankAccountId: string
  delta: number
  userEmail?: string | null
}): Promise<{ previous: number, next: number } | null> {
  const { supabase, organizationId, bankAccountId, delta, userEmail } = params
  const { data: account, error: readError } = await supabase
    .from('bank_accounts')
    .select('current_balance')
    .eq('id', bankAccountId)
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (readError || !account) return null

  const previous = Math.round(Number(account.current_balance || 0) * 100) / 100
  const next = Math.round((previous + delta) * 100) / 100
  const { error } = await supabase
    .from('bank_accounts')
    .update({ current_balance: next, updated_by: userEmail || null })
    .eq('id', bankAccountId)
    .eq('organization_id', organizationId)
  if (error) return null
  return { previous, next }
}

/**
 * Desfaz o efeito de UM extrato no saldo atual da conta (saldo - efeito), em vez de regravar o
 * "saldo anterior" do extrato — que sobrescreveria outros movimentos feitos depois (KF-02/KF-19).
 */
export async function revertStatementOnAccount(params: {
  supabase: SupabaseClient
  organizationId: string
  statement: StatementLike
  userEmail?: string | null
}): Promise<boolean> {
  const { supabase, organizationId, statement, userEmail } = params
  if (!statement.bank_account_id) return true

  const { data: account, error: readError } = await supabase
    .from('bank_accounts')
    .select('current_balance')
    .eq('id', statement.bank_account_id)
    .eq('organization_id', organizationId)
    .maybeSingle()
  if (readError || !account) return false

  const nextBalance = Math.round((Number(account.current_balance || 0) - statementBalanceDelta(statement)) * 100) / 100

  const { error } = await supabase
    .from('bank_accounts')
    .update({ current_balance: nextBalance, updated_by: userEmail || null })
    .eq('id', statement.bank_account_id)
    .eq('organization_id', organizationId)
  return !error
}
