import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import type { SupabaseClientLike } from '../../utils/supabase-pagination'
import { roundMoney, todayKeyBRT, parseDateStart, parseDateEnd } from '../../utils/report-helpers'
import { enforceReportAccess } from '../../utils/license'
import { parseAnnualYear } from '../../utils/report-annual'
import { loadSalesItemsData, buildSalesItemRows, mergeSalesItemsFilterLists, type SalesItemsRowFilters } from '../../utils/sales-items-rows'
import { buildSalesItemsAnnual } from '../../utils/sales-items-annual'

interface Option { value: string, label: string }

const byLabel = (a: Option, b: Option) => a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' })

/**
 * GET /api/reports/sales-items-annual?year=&responsibleIds=&categoryIds= — Itens vendidos mês a mês.
 * Mesmo cálculo e mesma cadeia de proteção da lista na visão "Por OS concluída".
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.sales', event)
  const supabase = getSupabaseAdminClient() as unknown as SupabaseClientLike
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'sales-items')

  const query = getQuery(event)
  const todayKey = todayKeyBRT()
  const year = parseAnnualYear(query.year, Number(todayKey.slice(0, 4)))
  const responsibleIds = mergeSalesItemsFilterLists(query.responsibleIds)
  const categoryIds = mergeSalesItemsFilterLists(query.categoryIds)

  const [data, allEmployees] = await Promise.all([
    loadSalesItemsData(supabase, organizationId),
    // Inclui excluídos só para as opções do filtro; o cálculo segue igual ao da lista.
    fetchAllOrganizationRows<{ id: string, name?: string | null, deleted_at?: string | null }>(supabase, {
      table: 'employees',
      organizationId,
      columns: 'id, name, deleted_at'
    })
  ])

  const noFilters: SalesItemsRowFilters = {
    scope: 'completed',
    dateFrom: parseDateStart(`${year}-01-01`),
    dateTo: parseDateEnd(`${year}-12-31`),
    clientIds: [],
    orderIds: [],
    responsibleIds: [],
    statusFilters: [],
    paymentStatusFilters: [],
    paymentMethodFilters: [],
    categoryIds: [],
    costFilters: [],
    costSources: []
  }

  const { rows } = buildSalesItemRows(data, { ...noFilters, responsibleIds, categoryIds })

  // Com filtro de categoria, itens sem categoria ficam de fora: informa quanto de venda isso representa.
  const uncategorizedRevenue = categoryIds.length > 0
    ? roundMoney(buildSalesItemRows(data, { ...noFilters, responsibleIds }).rows
        .reduce((sum, row) => sum + (row.categoryId ? 0 : row.totalValue), 0))
    : null

  const inactive = allEmployees.filter(employee => employee.deleted_at)
  const participantIds = inactive.length > 0 ? buildSalesItemRows(data, noFilters).participantIds : new Set<string>()

  const availableResponsibles: Option[] = [
    ...data.employees.map(employee => ({ value: String(employee.id), label: employee.name || 'Sem nome' })),
    ...inactive
      .filter(employee => participantIds.has(String(employee.id)))
      .map(employee => ({ value: String(employee.id), label: `${employee.name || 'Sem nome'} (inativo)` }))
  ].sort(byLabel)

  const availableCategories: Option[] = data.categories
    .map(category => ({ value: String(category.id), label: category.name || 'Sem categoria' }))
    .sort(byLabel)

  return {
    data: {
      salesItemsAnnual: {
        year,
        asOf: todayKey,
        ...buildSalesItemsAnnual(year, rows, todayKey),
        uncategorizedRevenue,
        filters: { availableResponsibles, availableCategories }
      }
    }
  }
})
