import { defineEventHandler, getQuery, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { enforceReportAccess } from '../../utils/license'
import { assertValidDateRange, qArr } from '../../utils/report-helpers'
import { buildCommissionCompletionReport } from '../../utils/commission-unlaunched-list'

// Card "Comissão estimada" do relatório de Itens vendidos (visão "Por OS concluída"): mesma base e mesmo motor
// da tela de Comissões "Por conclusão da OS" (OS finalizadas pela data de conclusão), então os números fecham entre as duas.
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.sales', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'sales-items')

  const query = getQuery(event)
  const fromKey = String(query.dateFrom ?? '').trim()
  const toKey = String(query.dateTo ?? '').trim()
  if (!fromKey || !toKey) throw createError({ statusCode: 400, statusMessage: 'Informe o período (dateFrom e dateTo).' })
  assertValidDateRange(fromKey, toKey)

  const employeeIds = qArr(query.employeeIds as string | string[] | undefined).flatMap(x => String(x).split(',')).map(x => x.trim()).filter(Boolean)

  try {
    const data = await buildCommissionCompletionReport(supabase, organizationId, {
      fromKey,
      toKey,
      sortBy: 'completion',
      sortOrder: 'desc',
      filters: { employeeIds, orderStatuses: [], paymentStatusFilters: [], paymentMethods: [], launchState: 'all', searchTerm: '' }
    })
    return { data: { estimate: data.summary.estimate, orders: data.summary.orders, items: data.items, truncated: data.truncated } }
  } catch (err) {
    console.error('[sales-items-commission-estimate] falhou:', err instanceof Error ? err.message : err)
    throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular a comissão estimada' })
  }
})
