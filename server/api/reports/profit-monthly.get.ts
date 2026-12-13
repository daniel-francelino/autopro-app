import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { todayKeyBRT } from '../../utils/report-helpers'
import { loadProfitMonthly, parseProfitMonth } from '../../utils/report-profit-monthly'

/**
 * GET /api/reports/profit-monthly?month=YYYY-MM — Lucro mensal: Realizado, Previsto e Projetado (Visão Geral com período = mês).
 * Cadeia: requireAuthUser, reports.profit, resolveOrganizationId (nunca vem do cliente). Sem enforceReportAccess (decisão J: padrão do Anual).
 * Somente leitura e só totais da organização (sem valores por funcionário).
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.profit', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const todayKey = todayKeyBRT()
  const month = parseProfitMonth(getQuery(event).month, todayKey.slice(0, 7))

  return { data: { monthly: await loadProfitMonthly(supabase, organizationId, month, todayKey) } }
})
