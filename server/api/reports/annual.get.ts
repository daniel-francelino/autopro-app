import { createError, defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { enforceReportAccess } from '../../utils/license'
import { todayKeyBRT } from '../../utils/report-helpers'
import { EXPENSE_GROUPS } from '../../../lib/utils/expense-groups'
import { loadProfitPeriod, type ProfitMonthly } from '../../utils/report-profit-monthly'
import { loadCommissionCompetenceRaw } from '../../utils/report-commission-competence'
import {
  buildAnnualReport,
  parseAnnualYear,
  type AnnualBehaviorMonthly,
  type AnnualCommissionMonthly,
  type AnnualRpcMonth
} from '../../utils/report-annual'

// Mesma lista da Visão Geral (BL-58): grupos fora do Resultado vêm de lib/utils/expense-groups.ts (fonte única).
const EXCLUDED_EXPENSE_GROUPS: string[] = EXPENSE_GROUPS.filter(g => !g.inResult).map(g => g.key)

/**
 * GET /api/reports/annual?year=YYYY — "Acompanhamento anual": tabela mês a mês + cards do ano (mesmo cálculo da aba Mensal).
 * Cadeia: requireAuthUser, reports.profit (aba "Anual" do Lucro), resolveOrganizationId, enforceReportAccess (spec D-12).
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.profit', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'annual')

  const todayKey = todayKeyBRT()
  const year = parseAnnualYear(getQuery(event).year, Number(todayKey.slice(0, 4)))

  // Linhas mensais (RPC report_annual_monthly, migration 128). Essencial: se falhar, o relatório falha (sem zeros falsos).
  const { data: monthlyData, error: monthlyError } = await supabase.rpc('report_annual_monthly', {
    p_organization_id: organizationId,
    p_year: year,
    p_excluded_groups: EXCLUDED_EXPENSE_GROUPS
  })
  if (monthlyError) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o acompanhamento anual' })

  // Comissão por competência da OS, por mês (mesma regra do Mensal e da Visão Geral). Essencial: falha = erro (sem critério misto).
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const competence = await loadCommissionCompetenceRaw(supabase, organizationId, from, to, EXCLUDED_EXPENSE_GROUPS)

  // Cards do ano = Aba Mensal com período 01/01-31/12 (Realizado, Previsto, Projetado e Pagamentos). Complementar: falha = null.
  const curYear = Number(todayKey.slice(0, 4))
  const status = year < curYear ? 'realized' : year === curYear ? 'partial' : 'future'
  let period: ProfitMonthly | null = null
  try {
    period = await loadProfitPeriod(supabase, organizationId, { key: String(year), from, to, status }, todayKey)
  } catch (err) {
    console.error('[annual] cards do ano falharam:', err instanceof Error ? err.message : err)
  }

  return {
    data: {
      annual: {
        ...buildAnnualReport({
          year,
          todayKey,
          monthly: (monthlyData ?? {}) as Record<string, AnnualRpcMonth>,
          commissionMonthly: (competence.monthlyCommission ?? {}) as AnnualCommissionMonthly,
          // Sem a chave (migration 134 ausente) as colunas Fixas e Variáveis ficam "—".
          behaviorMonthly: (competence.monthlyPaidByBehavior ?? null) as AnnualBehaviorMonthly | null,
          period
        })
      }
    }
  }
})
