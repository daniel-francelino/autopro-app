import { defineEventHandler, readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../utils/supabase'
import { requireAuthUser } from '../../../utils/require-auth'
import { requireOrgPermission } from '../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../utils/organization'
import { recordAudit } from '../../../utils/audit/record'
import { DEFAULT_EXPENSE_GROUP, EXPENSE_GROUPS, defaultCountsInResult, isExpenseGroupKey } from '../../../../lib/utils/expense-groups'
import { DEFAULT_EXPENSE_BEHAVIOR, EXPENSE_BEHAVIORS, isExpenseBehaviorKey } from '../../../../lib/utils/expense-behavior'

/**
 * POST /api/financial/categories
 * Create a custom financial category.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const body = await readBody(event)

  const name = String(body?.name || '').trim()
  const type = String(body?.type || '').trim()
  const icon = String(body?.icon || 'i-lucide-folder-open').trim()
  const colorInput = String(body?.color || '#64748b').trim()
  const color = /^#[0-9a-fA-F]{6}$/.test(colorInput) ? colorInput : '#64748b'

  if (!name) throw createError({ statusCode: 400, statusMessage: 'O campo "name" é obrigatório' })
  if (!['income', 'expense'].includes(type)) throw createError({ statusCode: 400, statusMessage: 'O campo "type" deve ser "income" ou "expense"' })

  // Grupo só vale para despesa; income é sempre 'unclassified'. Ausente = 'unclassified'.
  let expenseGroup: string = DEFAULT_EXPENSE_GROUP
  if (type === 'expense' && body?.expense_group !== undefined && body?.expense_group !== null && body?.expense_group !== '') {
    if (!isExpenseGroupKey(body.expense_group)) {
      throw createError({ statusCode: 400, statusMessage: `O campo "expense_group" é inválido. Valores aceitos: ${EXPENSE_GROUPS.map(g => g.key).join(', ')}` })
    }
    expenseGroup = body.expense_group
  }

  // "Entra no lucro?" só vale para despesa (income = true, sem efeito). Ausente = padrão sugerido pelo grupo.
  let countsInResult = true
  if (type === 'expense') {
    if (body?.counts_in_result !== undefined && body?.counts_in_result !== null) {
      if (typeof body.counts_in_result !== 'boolean') {
        throw createError({ statusCode: 400, statusMessage: 'O campo "counts_in_result" deve ser verdadeiro ou falso' })
      }
      countsInResult = body.counts_in_result
    } else {
      countsInResult = defaultCountsInResult(expenseGroup)
    }
  }

  // Comportamento (fixa/variável) só vale para despesa; income é sempre 'unclassified'. Ausente = 'unclassified'.
  let expenseBehavior: string = DEFAULT_EXPENSE_BEHAVIOR
  if (type === 'expense' && body?.expense_behavior !== undefined && body?.expense_behavior !== null && body?.expense_behavior !== '') {
    if (!isExpenseBehaviorKey(body.expense_behavior)) {
      throw createError({ statusCode: 400, statusMessage: `O campo "expense_behavior" é inválido. Valores aceitos: ${EXPENSE_BEHAVIORS.map(b => b.key).join(', ')}` })
    }
    expenseBehavior = body.expense_behavior
  }

  // Matches against is_default rows too — a custom category can't shadow a
  // default one of the same name+type (docs/finance/financial-categories-crud.md,
  // section 4.1). Scoped by type because 'Outros' legitimately exists once
  // per type (financial_categories_org_name_type_uq).
  const { data: existing } = await supabase
    .from('financial_categories')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('type', type)
    .ilike('name', name)
    .is('deleted_at', null)
    .maybeSingle()

  if (existing) throw createError({ statusCode: 409, statusMessage: 'Categoria já existe' })

  const { data: category, error } = await supabase
    .from('financial_categories')
    .insert({
      organization_id: organizationId,
      name,
      type,
      icon,
      color,
      expense_group: expenseGroup,
      expense_behavior: expenseBehavior,
      counts_in_result: countsInResult,
      created_by: authUser.email
    })
    .select()
    .single()

  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  recordAudit(event, { after: category })

  return category
})
