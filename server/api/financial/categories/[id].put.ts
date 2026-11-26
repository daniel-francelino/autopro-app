import { defineEventHandler, readBody, getRouterParam, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../utils/supabase'
import { requireAuthUser } from '../../../utils/require-auth'
import { requireOrgPermission } from '../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../utils/organization'
import { recordAudit } from '../../../utils/audit/record'
import { DEFAULT_EXPENSE_GROUP, EXPENSE_GROUPS, defaultCountsInResult, isExpenseGroupKey } from '../../../../lib/utils/expense-groups'
import { DEFAULT_EXPENSE_BEHAVIOR, EXPENSE_BEHAVIORS, isExpenseBehaviorKey } from '../../../../lib/utils/expense-behavior'

/**
 * PUT /api/financial/categories/:id
 * Edit a custom financial category (name/icon/color/expense_group/expense_behavior). Default categories
 * (is_default=true) can't be edited, except for `expense_behavior` (fixa/variável) and `counts_in_result`
 * (entra no lucro), which only the owner can decide — docs/finance/financial-categories-crud.md,
 * section 3.3 leaves open whether name should ever be freely editable even
 * for custom categories; icon/color are always safe to edit since they
 * carry no "old transaction shows the old name" implication.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'financial.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'ID inválido' })

  const body = await readBody(event)

  const { data: existing } = await supabase
    .from('financial_categories')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Categoria não encontrada' })
  // Categoria padrão: só o comportamento (fixa/variável) e "entra no lucro" podem ser definidos; qualquer outro campo continua bloqueado.
  if (existing.is_default && Object.keys(body ?? {}).some(key => key !== 'expense_behavior' && key !== 'counts_in_result')) {
    throw createError({ statusCode: 409, statusMessage: 'Categoria padrão não pode ser editada' })
  }

  const updates: Record<string, unknown> = { updated_by: authUser.email }

  if ('name' in body) {
    const name = String(body.name || '').trim()
    if (!name) throw createError({ statusCode: 400, statusMessage: 'O campo "name" é obrigatório' })

    const { data: duplicate } = await supabase
      .from('financial_categories')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('type', existing.type)
      .ilike('name', name)
      .neq('id', id)
      .is('deleted_at', null)
      .maybeSingle()

    if (duplicate) throw createError({ statusCode: 409, statusMessage: 'Categoria já existe' })

    updates.name = name
  }

  // expense_group: validado contra a lista compartilhada. Em categoria de
  // entrada (income) o campo não tem significado: é ignorado e o valor segue
  // 'unclassified' (a UI não o exibe).
  if ('expense_group' in body) {
    if (existing.type === 'expense') {
      const group = body.expense_group === null || body.expense_group === '' ? DEFAULT_EXPENSE_GROUP : body.expense_group
      if (!isExpenseGroupKey(group)) {
        throw createError({ statusCode: 400, statusMessage: `O campo "expense_group" é inválido. Valores aceitos: ${EXPENSE_GROUPS.map(g => g.key).join(', ')}` })
      }
      updates.expense_group = group
    }
  }

  // counts_in_result: a despesa da categoria entra no lucro? Em income não tem significado (ignorado). Se o grupo mudar sem o campo,
  // segue o padrão do novo grupo (o dono pode sobrescrever enviando o campo).
  if (existing.type === 'expense') {
    if ('counts_in_result' in body && body.counts_in_result !== null && body.counts_in_result !== undefined) {
      if (typeof body.counts_in_result !== 'boolean') {
        throw createError({ statusCode: 400, statusMessage: 'O campo "counts_in_result" deve ser verdadeiro ou falso' })
      }
      updates.counts_in_result = body.counts_in_result
    } else if (typeof updates.expense_group === 'string' && updates.expense_group !== existing.expense_group) {
      updates.counts_in_result = defaultCountsInResult(updates.expense_group)
    }
  }

  // expense_behavior: fixa/variável/sem classificação. Em income não tem significado: ignorado (segue 'unclassified').
  if ('expense_behavior' in body) {
    if (existing.type === 'expense') {
      const behavior = body.expense_behavior === null || body.expense_behavior === '' ? DEFAULT_EXPENSE_BEHAVIOR : body.expense_behavior
      if (!isExpenseBehaviorKey(behavior)) {
        throw createError({ statusCode: 400, statusMessage: `O campo "expense_behavior" é inválido. Valores aceitos: ${EXPENSE_BEHAVIORS.map(b => b.key).join(', ')}` })
      }
      updates.expense_behavior = behavior
    }
  }

  if ('icon' in body) updates.icon = String(body.icon || '').trim() || 'i-lucide-folder-open'
  if ('color' in body) {
    const colorInput = String(body.color || '').trim()
    updates.color = /^#[0-9a-fA-F]{6}$/.test(colorInput) ? colorInput : '#64748b'
  }

  const { data: category, error } = await supabase
    .from('financial_categories')
    .update(updates)
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select()
    .single()

  if (error) throw createError({ statusCode: 500, statusMessage: error.message })

  recordAudit(event, { before: existing, after: category })

  return category
})
