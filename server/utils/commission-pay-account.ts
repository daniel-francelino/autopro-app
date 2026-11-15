import { createError } from 'h3'

/**
 * Conta bancária usada para pagar comissões (A5 / COM-3, COM-32, COM-37; decisão D6).
 * - Conta informada: precisa ser da organização, não excluída e ativa.
 * - Sem conta informada: preferencial da organização (organizations.default_bank_account_id) se válida;
 *   senão a primeira ativa por nome (account_name ASC).
 * Toda leitura filtra organization_id e deleted_at.
 */
export const INVALID_ACCOUNT_MESSAGE = 'Conta bancária inválida, inativa ou excluída.'
export const NO_ACTIVE_ACCOUNT_MESSAGE = 'Nenhuma conta bancária ativa encontrada. Configure uma conta bancária antes de pagar comissões.'

type SupabaseLike = { from: (table: string) => any }
export type PayAccount = { id: string, current_balance?: number | string | null } & Record<string, unknown>

export async function resolveCommissionPayAccount(
  supabase: SupabaseLike,
  organizationId: string,
  requestedAccountId: string | null
): Promise<PayAccount> {
  const activeAccounts = () => supabase
    .from('bank_accounts')
    .select('*')
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .eq('is_active', true)

  if (requestedAccountId) {
    const { data } = await activeAccounts().eq('id', requestedAccountId).limit(1)
    const account = Array.isArray(data) ? data[0] : null
    if (!account) throw createError({ statusCode: 400, statusMessage: INVALID_ACCOUNT_MESSAGE })
    return account as PayAccount
  }

  const { data: org } = await supabase
    .from('organizations')
    .select('default_bank_account_id')
    .eq('id', organizationId)
    .maybeSingle()
  const preferredId = org?.default_bank_account_id ? String(org.default_bank_account_id) : null
  if (preferredId) {
    const { data } = await activeAccounts().eq('id', preferredId).limit(1)
    if (Array.isArray(data) && data[0]) return data[0] as PayAccount
  }

  const { data: accounts } = await activeAccounts().order('account_name', { ascending: true }).limit(1)
  if (!Array.isArray(accounts) || !accounts[0]) throw createError({ statusCode: 400, statusMessage: NO_ACTIVE_ACCOUNT_MESSAGE })
  return accounts[0] as PayAccount
}
