import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import type { ProfitTransactionRecord } from '../../types/reports'
import { assertValidDateRange, parseDateStart, parseDateEnd, normalizeStatusFilters } from '../../utils/report-helpers'
import { enforceReportAccess } from '../../utils/license'
import { calculateCashFlowFromTransactions, buildCashFlowTransactionsEvolutionData, resolveComparison, buildVariations, toPublicPeriodData } from '../../utils/profit-report-helpers'

// Modo "Fluxo de Caixa": dinheiro que efetivamente circulou no financeiro (receitas e despesas
// registradas em financial_transactions), conforme o filtro de status de pagamento (Pago/Pendente).
// Ver docs/reports/profit-report.md seção 5.
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.profit', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'costs')

  const query = getQuery(event)

  assertValidDateRange(query.dateFrom, query.dateTo)
  const dateFrom = parseDateStart(query.dateFrom as string)
  const dateTo = parseDateEnd(query.dateTo as string)
  const statusFilters = normalizeStatusFilters(query.status)
  const compareWithPreviousPeriod = query.compareWithPreviousPeriod === 'true'
  const compareMode = ['same_period_last_year', 'previous_month', 'previous_quarter'].includes(query.compareMode as string) ? String(query.compareMode) : 'previous_period'

  if (!dateFrom || !dateTo) {
    return { data: { profitReport: { currentData: null, previousData: null, variations: null, comparisonMeta: null, evolutionData: [] } } }
  }

  const transactions = await fetchAllOrganizationRows<ProfitTransactionRecord>(supabase, {
    table: 'financial_transactions',
    organizationId,
    nullColumns: ['deleted_at'],
    order: { column: 'due_date' }
  })

  const currentData = calculateCashFlowFromTransactions(transactions, dateFrom, dateTo, statusFilters)
  const { previousData, comparisonMeta } = resolveComparison(
    dateFrom,
    dateTo,
    compareMode,
    compareWithPreviousPeriod,
    (start, end) => calculateCashFlowFromTransactions(transactions, start, end, statusFilters)
  )
  const variations = buildVariations(currentData, previousData)
  const evolutionData = buildCashFlowTransactionsEvolutionData(currentData, dateFrom, dateTo)

  return {
    data: {
      profitReport: {
        currentData: toPublicPeriodData(currentData),
        previousData: toPublicPeriodData(previousData),
        variations,
        comparisonMeta,
        evolutionData
      }
    }
  }
})
