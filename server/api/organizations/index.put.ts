import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { recordAudit } from '../../utils/audit/record'

const COMMISSION_RELEASE_MODES = ['proportional', 'full']

// Configurações que alteram o comportamento do sistema e por isso são auditadas.
const AUDITED_FIELDS = ['commission_release_mode', 'auto_create_appointment'] as const

// Coluna booleana ausente/nula equivale a false.
function normalizeAudited(field: string, value: unknown) {
  return field === 'auto_create_appointment' ? value === true : value
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'settings.update', event)
  const supabase = getSupabaseAdminClient()

  const organizationId = await resolveOrganizationId(event, authUser.id)

  const body = await readBody(event)

  const allowedFields = [
    'name',
    'business_type',
    'person_type',
    'tax_id',
    'state_registration',
    'phone',
    'whatsapp',
    'email',
    'website',
    'logo_url',
    'zip_code',
    'street',
    'address_number',
    'address_complement',
    'neighborhood',
    'city',
    'state',
    'municipality_code',
    'initial_service_order_number',
    'notes',
    'commission_release_mode',
    'auto_create_appointment'
  ]

  const updates: Record<string, unknown> = {}
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      updates[field] = body[field]
    }
  }

  if (
    updates.commission_release_mode !== undefined
    && !COMMISSION_RELEASE_MODES.includes(updates.commission_release_mode as string)
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Modo de liberação de comissão inválido' })
  }

  if (
    updates.auto_create_appointment !== undefined
    && typeof updates.auto_create_appointment !== 'boolean'
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Valor inválido para agendamento automático' })
  }

  // Read current values only for audited fields being changed, to audit before/after.
  const touchedAudited = AUDITED_FIELDS.filter(f => updates[f] !== undefined)
  let previous: Record<string, unknown> | null = null
  if (touchedAudited.length) {
    const { data: current, error: currentError } = await supabase
      .from('organizations')
      .select(touchedAudited.join(','))
      .eq('id', organizationId)
      .single()

    if (currentError || !current)
      throw createError({ statusCode: 500, statusMessage: currentError?.message || 'Não foi possível ler a organização' })
    previous = current as unknown as Record<string, unknown>
  }

  updates.updated_by = authUser.email

  const { data: organization, error } = await supabase
    .from('organizations')
    .update(updates)
    .eq('id', organizationId)
    .select()
    .single()

  if (error)
    throw createError({ statusCode: 500, statusMessage: error.message })

  if (previous) {
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    for (const field of touchedAudited) {
      const was = normalizeAudited(field, previous[field])
      const now = normalizeAudited(field, organization[field])
      if (was !== now) {
        before[field] = was
        after[field] = now
      }
    }
    if (Object.keys(after).length) {
      recordAudit(event, {
        resourceType: 'organization',
        resourceId: organizationId,
        before,
        after
      })
    }
  }

  return organization
})
