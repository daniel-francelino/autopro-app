import { defineEventHandler, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { recordAudit } from '../../utils/audit/record'
import { resolveFinancialCategory } from '../../utils/resolve-financial-category'
import { assertNotInstallmentAndRecurring } from '../../utils/financial-mutual-exclusion'

const MAX_RECURRENCE_COUNT = 60

// BL-57: série (recorrência/parcelamento) com status 'paid' grava o dia efetivo (BRT); caso contrário null.
// Não gera extrato/saldo (comportamento anterior preservado).
function seriesPaymentFields(status: string, paymentDate: unknown): { payment_date: string | null, payment_date_approx?: boolean } {
  if (status !== 'paid') return { payment_date: null }
  return {
    payment_date: dayKeyBRT(paymentDate as string | null | undefined) ?? dayKeyBRT(new Date()),
    payment_date_approx: false
  }
}

/**
 * POST /api/financial
 * Create a new financial transaction.
 * When body.installments is provided, creates all installments in a batch
 * linking them via parent_transaction_id.
 * When body.recurrence and body.occurrences (length > 1) are provided,
 * creates every occurrence of the recurring series upfront (no cron in this
 * infra — see docs/finance/financial-recurrence-flow.md), linking them via
 * parent_recurrence_id. The frontend computes and can edit each occurrence's
 * due_date/amount before saving (same UX as installments) — this endpoint
 * only validates and inserts exactly what it's given, it doesn't recalculate
 * dates itself.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.create', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const body = await readBody(event)

  if (!body.description) throw createError({ statusCode: 400, statusMessage: 'O campo "description" é obrigatório' })
  if (body.amount == null) throw createError({ statusCode: 400, statusMessage: 'O campo "amount" é obrigatório' })
  if (!body.due_date) throw createError({ statusCode: 400, statusMessage: 'O campo "due_date" é obrigatório' })
  if (!body.type) throw createError({ statusCode: 400, statusMessage: 'O campo "type" é obrigatório' })
  if (!body.category_id && !body.category) throw createError({ statusCode: 400, statusMessage: 'O campo "category_id" é obrigatório' })

  assertNotInstallmentAndRecurring(body.is_installment, body.recurrence)
  const hasRecurrence = Boolean(body.recurrence) && body.recurrence !== 'non_recurring'

  const resolvedCategory = await resolveFinancialCategory(supabase, organizationId, body.type, {
    category_id: body.category_id,
    category: body.category
  })

  const installmentList: Array<{ number: number, amount: number, due_date: string, status: string }>
    = Array.isArray(body.installments) ? body.installments : []

  const occurrenceList: Array<{ number: number, amount: number, due_date: string, status: string }>
    = Array.isArray(body.occurrences) ? body.occurrences : []

  // Batch recurrence creation — generates the whole series upfront, from the
  // (possibly hand-edited) list the frontend already built and validated.
  if (hasRecurrence && occurrenceList.length > 1) {
    const total = Math.min(occurrenceList.length, MAX_RECURRENCE_COUNT)
    const occurrences = occurrenceList.slice(0, total)
    const recurrenceEndDate = occurrences[total - 1]!.due_date

    const first = occurrences[0]!
    const rootStatus = first.status ?? body.status ?? 'pending'
    const { data: root, error: rootError } = await supabase
      .from('financial_transactions')
      .insert({
        organization_id: organizationId,
        description: body.description,
        amount: first.amount,
        due_date: first.due_date,
        type: body.type,
        status: rootStatus,
        ...seriesPaymentFields(rootStatus, (first as { payment_date?: string }).payment_date ?? body.payment_date),
        category: resolvedCategory.name,
        category_id: resolvedCategory.id,
        recurrence: body.recurrence,
        recurrence_end_date: recurrenceEndDate,
        parent_recurrence_id: null,
        bank_account_id: body.bank_account_id ?? null,
        notes: body.notes ?? null,
        created_by: authUser.email,
        updated_by: authUser.email
      })
      .select('*, category_ref:financial_categories(id, name, icon, color)')
      .single()

    if (rootError || !root) throw createError({ statusCode: 500, statusMessage: rootError?.message ?? 'Erro ao criar lançamento recorrente' })

    const children = occurrences.slice(1).map(occ => ({
      organization_id: organizationId,
      description: body.description,
      amount: occ.amount,
      due_date: occ.due_date,
      type: body.type,
      status: occ.status ?? 'pending',
      ...seriesPaymentFields(occ.status ?? 'pending', (occ as { payment_date?: string }).payment_date),
      category: resolvedCategory.name,
      category_id: resolvedCategory.id,
      recurrence: body.recurrence,
      recurrence_end_date: recurrenceEndDate,
      parent_recurrence_id: root.id,
      bank_account_id: body.bank_account_id ?? null,
      notes: body.notes ?? null,
      created_by: authUser.email,
      updated_by: authUser.email
    }))

    if (children.length > 0) {
      const { error: childError } = await supabase.from('financial_transactions').insert(children)
      if (childError) throw createError({ statusCode: 500, statusMessage: childError.message })
    }

    recordAudit(event, { resourceId: String(root.id), after: root, extra: { recurrence_count: total } })
    return { ...root, recurrence_count: total }
  }

  // Batch installment creation
  if (body.is_installment && installmentList.length > 1) {
    const total = installmentList.length

    // Create first installment (parent)
    const firstInst = installmentList[0]!
    const parentStatus = firstInst.status ?? body.status ?? 'pending'
    const { data: parent, error: parentError } = await supabase
      .from('financial_transactions')
      .insert({
        organization_id: organizationId,
        description: body.description,
        amount: firstInst.amount,
        due_date: firstInst.due_date,
        type: body.type,
        status: parentStatus,
        ...seriesPaymentFields(parentStatus, (firstInst as { payment_date?: string }).payment_date ?? body.payment_date),
        category: resolvedCategory.name,
        category_id: resolvedCategory.id,
        recurrence: null,
        is_installment: true,
        installment_count: total,
        current_installment: 1,
        bank_account_id: body.bank_account_id ?? null,
        notes: body.notes ?? null,
        created_by: authUser.email,
        updated_by: authUser.email
      })
      .select('id')
      .single()

    if (parentError || !parent) throw createError({ statusCode: 500, statusMessage: parentError?.message ?? 'Erro ao criar parcela' })

    // Create remaining installments referencing the parent
    const remaining = installmentList.slice(1).map((inst, i) => ({
      organization_id: organizationId,
      description: body.description,
      amount: inst.amount,
      due_date: inst.due_date,
      type: body.type,
      status: inst.status ?? 'pending',
      ...seriesPaymentFields(inst.status ?? 'pending', (inst as { payment_date?: string }).payment_date),
      category: resolvedCategory.name,
      category_id: resolvedCategory.id,
      recurrence: null,
      is_installment: true,
      installment_count: total,
      current_installment: i + 2,
      parent_transaction_id: parent.id,
      bank_account_id: body.bank_account_id ?? null,
      notes: body.notes ?? null,
      created_by: authUser.email,
      updated_by: authUser.email
    }))

    const { error: childError } = await supabase.from('financial_transactions').insert(remaining)
    if (childError) throw createError({ statusCode: 500, statusMessage: childError.message })

    recordAudit(event, { resourceId: String(parent.id), after: parent, extra: { installment_count: total } })
    return { id: parent.id, installment_count: total }
  }

  // Single transaction
  // BL-57: status 'paid' grava o dia efetivo (body.payment_date ou hoje BRT); caso contrário null.
  const singleStatus = body.status ?? 'pending'
  const singlePaymentDate = dayKeyBRT(body.payment_date) ?? dayKeyBRT(new Date())
  const { data: item, error } = await supabase
    .from('financial_transactions')
    .insert({
      organization_id: organizationId,
      description: body.description,
      amount: body.amount,
      due_date: body.due_date,
      type: body.type,
      status: singleStatus,
      payment_date: singleStatus === 'paid' ? singlePaymentDate : null,
      category: resolvedCategory.name,
      category_id: resolvedCategory.id,
      recurrence: body.recurrence ?? null,
      recurrence_end_date: body.recurrence_end_date ?? null,
      is_installment: body.is_installment ?? false,
      installment_count: body.installment_count ?? null,
      current_installment: body.current_installment ?? null,
      bank_account_id: body.bank_account_id ?? null,
      notes: body.notes ?? null,
      created_by: authUser.email,
      updated_by: authUser.email
    })
    .select('*, category_ref:financial_categories(id, name, icon, color)')
    .single()

  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  recordAudit(event, { after: item })

  return item
})
