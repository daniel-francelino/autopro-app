import { defineEventHandler, getRouterParam, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../../utils/supabase'
import { requireAuthUser } from '../../../../utils/require-auth'
import { requireOrgPermission } from '../../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../../utils/organization'
import { recordAudit } from '../../../../utils/audit/record'
import { OS_EVENT_KEYS, OS_SOURCE_POLICIES, historyContext, loadEmployeeNames, osEvent, recordWithContext, snapshotDate } from '../../../../utils/os-history/events'

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MIN_YEAR = 2000
const MAX_YEAR = 2100
const INVALID_DATE_MESSAGE = `Data de vigência inválida. Informe uma data real no formato AAAA-MM-DD, entre ${MIN_YEAR} e ${MAX_YEAR}.`
const UNAVAILABLE_MESSAGE = 'Vigência indisponível: migration pendente.'

/** Valida estritamente 'YYYY-MM-DD' (dia civil real, ano 2000 a 2100). Retorna a própria chave ou null. */
function parseDueDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const m = DAY_RE.exec(value)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < MIN_YEAR || y > MAX_YEAR) return null
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null
  return value
}

function isMissingDueDateColumn(error: { message?: string, code?: string } | null | undefined) {
  const message = String(error?.message || '')
  return /due_date/.test(message) && (String(error?.code) === '42703' || String(error?.code) === 'PGRST204' || /column|coluna|schema cache/i.test(message))
}

/**
 * PATCH /api/reports/commissions/:id/due-date  { dueDate: 'YYYY-MM-DD' }
 * Edita só a vigência (prazo previsto) de uma comissão, pendente ou paga. Não altera status, amount,
 * payment_date nem reference_date. Compartilhado pelo detalhe da OS e pelo relatório de Comissões.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  const history = historyContext(event, OS_SOURCE_POLICIES.commissionDueDate)

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Id da comissão é obrigatório' })

  const body = (await readBody(event).catch(() => null)) as Record<string, unknown> | null
  const dueDate = parseDueDate(body?.dueDate)
  if (!dueDate) throw createError({ statusCode: 400, statusMessage: INVALID_DATE_MESSAGE })

  const { data: existing, error: readError } = await supabase
    .from('employee_financial_records')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle()

  if (readError) throw createError({ statusCode: 500, statusMessage: readError.message })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Comissão não encontrada' })
  if (existing.deleted_at) throw createError({ statusCode: 409, statusMessage: 'Esta comissão foi excluída e não pode ser alterada.' })
  if (existing.record_type !== 'commission') throw createError({ statusCode: 409, statusMessage: 'Somente comissões têm vigência editável (bônus e outros lançamentos não).' })
  if (existing.status === 'cancelled') throw createError({ statusCode: 409, statusMessage: 'Esta comissão foi cancelada e não pode ser alterada.' })

  const previous = typeof existing.due_date === 'string' ? existing.due_date.slice(0, 10) : null
  // Idempotente: mesma data = sucesso sem escrita.
  if (previous === dueDate) {
    return { data: { id: String(existing.id), due_date: dueDate, updated_at: existing.updated_at ?? null } }
  }

  const { data: rows, error } = await supabase
    .from('employee_financial_records')
    .update({ due_date: dueDate, updated_by: authUser.email, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', organizationId)
    .eq('record_type', 'commission')
    .neq('status', 'cancelled')
    .is('deleted_at', null)
    .select('id, due_date, updated_at')

  if (error) {
    if (isMissingDueDateColumn(error)) throw createError({ statusCode: 409, statusMessage: UNAVAILABLE_MESSAGE })
    throw createError({ statusCode: 500, statusMessage: error.message })
  }
  // Corrida (cancelada/excluída entre a leitura e a escrita): nenhuma linha afetada.
  const updated = rows?.[0]
  if (!updated) throw createError({ statusCode: 409, statusMessage: 'Esta comissão não pode mais ser alterada (cancelada ou excluída).' })

  const orderId = existing.service_order_id ? String(existing.service_order_id) : null
  if (orderId) {
    await recordWithContext(history, supabase, async () => {
      const names = await loadEmployeeNames(supabase, organizationId, [existing.employee_id])
      const entryId = String(id)
      return [osEvent('commission.entry_edited', {
        organizationId,
        serviceOrderId: orderId,
        entityType: 'employee_financial_record',
        entityId: entryId,
        idempotencyKey: OS_EVENT_KEYS.commissionEntryEdited(entryId, history.scope!)
      }, {
        employee_name: names.get(String(existing.employee_id)) ?? null,
        changes: [{ field: 'due_date', from: snapshotDate(previous), to: dueDate }]
      })]
    })
  }

  recordAudit(event, { before: existing, after: { ...existing, due_date: dueDate }, ignore: ['updated_at', 'updated_by', 'created_at', 'created_by'] })

  return { data: { id: String(updated.id), due_date: updated.due_date, updated_at: updated.updated_at ?? null } }
})
