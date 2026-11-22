import { defineEventHandler, getQuery, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { assertValidDateRange, qArr } from '../../utils/report-helpers'
import {
  buildCommissionCompletionReport,
  normalizeCompletionOrderStatuses,
  normalizeCompletionSortBy,
  normalizeLaunchState
} from '../../utils/commission-unlaunched-list'

// Visão 2 do relatório de Comissões ("Por conclusão da OS"): o que falta lançar. Ver docs/architecture/comissoes-duas-visoes-plano.md.
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.commissions', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const query = getQuery(event)
  const fromKey = String(query.dateFrom ?? '').trim()
  const toKey = String(query.dateTo ?? '').trim()
  // Período obrigatório: sem ele a consulta varreria a organização inteira.
  if (!fromKey || !toKey) throw createError({ statusCode: 400, statusMessage: 'Informe o período (dateFrom e dateTo).' })
  assertValidDateRange(fromKey, toKey)

  const list = (v: unknown) => qArr(v as string | string[] | undefined).flatMap(x => String(x).split(',')).map(x => x.trim()).filter(Boolean)

  try {
    const data = await buildCommissionCompletionReport(supabase, organizationId, {
      fromKey,
      toKey,
      sortBy: normalizeCompletionSortBy(query.sortBy),
      sortOrder: query.sortOrder === 'asc' ? 'asc' : 'desc',
      filters: {
        employeeIds: list(query.employeeIds),
        orderStatuses: normalizeCompletionOrderStatuses(list(query.orderStatus)),
        paymentStatusFilters: list(query.paymentStatusFilters),
        paymentMethods: list(query.paymentMethods),
        launchState: normalizeLaunchState(query.launchState),
        searchTerm: String(query.searchTerm || '').trim().toLowerCase()
      }
    })
    return { data }
  } catch (err) {
    console.error('[commissions-by-completion] falhou:', err instanceof Error ? err.message : err)
    throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular as comissões por conclusão da OS' })
  }
})
