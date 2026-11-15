import { defineEventHandler } from 'h3'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { resolveOrganizationId } from '../../utils/organization'
import { resolveCommissionPayAccount } from '../../utils/commission-pay-account'

/**
 * GET /api/financial/commission-pay-account
 * SOMENTE LEITURA: devolve a conta que o pagamento de comissão usaria se nenhuma fosse informada
 * (preferencial da organização, senão a primeira ativa por nome — mesma regra de
 * resolveCommissionPayAccount). Serve para pré-selecionar a conta no modal de pagamento.
 * Mesma permissão de quem paga (financial.update); não expõe saldo.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const account = await resolveCommissionPayAccount(supabase, organizationId, null)

  return {
    data: {
      id: String(account.id),
      account_name: (account.account_name as string | null | undefined) ?? null,
      bank_name: (account.bank_name as string | null | undefined) ?? null
    }
  }
})
