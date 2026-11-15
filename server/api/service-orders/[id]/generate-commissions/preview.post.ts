import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../../utils/supabase'
import { requireAuthUser } from '../../../../utils/require-auth'
import { resolveOrganizationId } from '../../../../utils/organization'
import { requireOrgPermission } from '../../../../utils/require-org-permission'
import { previewCommissionRecalculation } from '../../../../utils/service-order-commissions'

/**
 * POST /api/service-orders/:id/generate-commissions/preview
 * Prévia (diff atual x novo) do recálculo de comissão. SOMENTE LEITURA: não grava nada,
 * não audita e não gera evento. Mesma permissão do recálculo (orders.update).
 * Body opcional: { employeeId } para restringir a um funcionário.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'orders.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const orderId = getRouterParam(event, 'id')
  if (!orderId) {
    throw createError({ statusCode: 400, statusMessage: 'orderId is required' })
  }
  const body = await readBody(event).catch(() => ({})) as { employeeId?: unknown } | null
  const employeeId = typeof body?.employeeId === 'string' && body.employeeId.trim() ? body.employeeId.trim() : null

  return { data: await previewCommissionRecalculation({ supabase, organizationId, orderId, employeeId }) }
})
