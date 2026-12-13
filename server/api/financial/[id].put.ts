import { defineEventHandler, readBody, getRouterParam, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { recordAudit } from '../../utils/audit/record'
import { resolveFinancialCategory } from '../../utils/resolve-financial-category'
import { assertNotInstallmentAndRecurring } from '../../utils/financial-mutual-exclusion'
import { OS_EVENT_KEYS, OS_SOURCE_POLICIES, entryChangeSet, historyContext, loadBankAccountName, osEvent, recordWithContext, resolveEntryOsLink } from '../../utils/os-history/events'

/**
 * PUT /api/financial/:id
 * Update a financial transaction.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const history = historyContext(event, OS_SOURCE_POLICIES.financialEntries)
  const id = getRouterParam(event, 'id')
  const body = await readBody(event)

  const { data: existing } = await supabase
    .from('financial_transactions')
    .select('*')
    .eq('id', id!)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Lançamento não encontrado' })

  // Bug 7 (docs/finance/financial-recurrence-flow.md): validate the RESULTING state
  // (existing row + whatever this request changes), not just what's in the
  // body — editing only `recurrence` on a row that's already an installment
  // must still be rejected.
  const resultingIsInstallment = 'is_installment' in body ? body.is_installment : existing.is_installment
  const resultingRecurrence = 'recurrence' in body ? body.recurrence : existing.recurrence
  assertNotInstallmentAndRecurring(resultingIsInstallment, resultingRecurrence)

  const updates: Record<string, unknown> = { updated_by: authUser.email }
  const allowed = ['description', 'amount', 'due_date', 'type', 'status', 'recurrence', 'recurrence_end_date', 'is_installment', 'installment_count', 'current_installment', 'bank_account_id', 'notes']
  for (const key of allowed) {
    if (key in body) updates[key] = body[key]
  }

  // BL-57: virar 'paid' grava o dia efetivo (BRT); virar qualquer outro status limpa. Sem mudar status, não toca.
  if ('status' in body && body.status !== existing.status) {
    updates.payment_date = body.status === 'paid' ? (dayKeyBRT(body.payment_date) ?? dayKeyBRT(new Date())) : null
    updates.payment_date_approx = false
  }

  if ('category_id' in body || 'category' in body) {
    const resolvedCategory = await resolveFinancialCategory(supabase, organizationId, body.type ?? existing.type, {
      category_id: body.category_id,
      category: body.category
    })
    updates.category_id = resolvedCategory.id
    updates.category = resolvedCategory.name
  }

  const { data: item, error } = await supabase
    .from('financial_transactions')
    .update(updates)
    .eq('id', id!)
    .eq('organization_id', organizationId)
    .select('*, category_ref:financial_categories(id, name, icon, color)')
    .single()

  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  // Histórico da OS: só quando o lançamento é de recebimento da OS ou de comissão e algo relevante mudou.
  await recordWithContext(history, supabase, async () => {
    const link = await resolveEntryOsLink(supabase, organizationId, existing)
    if (!link) return []
    const changes = await entryChangeSet(existing, item as Record<string, unknown>, id => loadBankAccountName(supabase, organizationId, id))
    if (!changes.length) return []
    const entryId = String(id)
    if (link.kind === 'commission') {
      return [osEvent('commission.entry_edited', {
        organizationId,
        serviceOrderId: link.serviceOrderId,
        entityType: 'financial_transaction',
        entityId: entryId,
        idempotencyKey: OS_EVENT_KEYS.commissionEntryEdited(entryId, history.scope!)
      }, { employee_name: link.employeeName, changes })]
    }
    return [osEvent('entry.edited', {
      organizationId,
      serviceOrderId: link.serviceOrderId,
      entityType: 'financial_transaction',
      entityId: entryId,
      idempotencyKey: OS_EVENT_KEYS.entryEdited(entryId, history.scope!)
    }, { changes })]
  })

  recordAudit(event, {
    before: existing,
    after: item,
    ignore: ['updated_at', 'updated_by', 'created_at', 'created_by', 'category_ref']
  })

  return item
})
