import { createError, defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { enforceReportAccess } from '../../utils/license'
import { roundMoney, todayKeyBRT } from '../../utils/report-helpers'
import { EXPENSE_GROUPS } from '../../../lib/utils/expense-groups'
import { computeOverviewCommissions } from '../../utils/report-overview-commissions'
import {
  buildAnnualProjection,
  buildAnnualReport,
  parseAnnualYear,
  type AnnualProjection,
  type AnnualRpcMonth,
  type OverviewYearAggregates
} from '../../utils/report-annual'

// Mesma lista da Visão Geral (BL-58): grupos fora do Resultado vêm de lib/utils/expense-groups.ts (fonte única).
const EXCLUDED_EXPENSE_GROUPS: string[] = EXPENSE_GROUPS.filter(g => !g.inResult).map(g => g.key)

/**
 * GET /api/reports/annual?year=YYYY — "Acompanhamento anual": espelho mês a mês da Visão Geral.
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

  // Projeção do ano = Visão Geral de 01/01 a 31/12 (mesma RPC e mesmas contas). Complementar: se falhar, vem null.
  let projection: AnnualProjection | null = null
  const from = `${year}-01-01`
  const to = `${year}-12-31`
  const { data: aggData, error: aggError } = await supabase.rpc('report_overview', {
    p_organization_id: organizationId,
    p_from: from,
    p_to: to,
    p_excluded_groups: EXCLUDED_EXPENSE_GROUPS
  })
  if (aggError) {
    console.error('[annual] report_overview falhou:', aggError.message)
  } else {
    let estimatedCommissions: number | null = null
    try {
      const c = await computeOverviewCommissions(supabase, organizationId, from, to)
      estimatedCommissions = roundMoney(c.pending + c.unlaunched)
    } catch (err) {
      console.error('[annual] comissões falharam:', err instanceof Error ? err.message : err)
    }
    projection = buildAnnualProjection((aggData ?? {}) as OverviewYearAggregates, estimatedCommissions)
  }

  return {
    data: {
      annual: buildAnnualReport({
        year,
        todayKey,
        monthly: (monthlyData ?? {}) as Record<string, AnnualRpcMonth>,
        projection
      })
    }
  }
})
