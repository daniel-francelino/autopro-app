import { defineEventHandler, readBody, getRouterParam, createError } from 'h3'
import { getSupabaseAdminClient } from '../../../utils/supabase'
import { requireAuthUser } from '../../../utils/require-auth'
import { requireOrgPermission } from '../../../utils/require-org-permission'
import { resolveOrganizationId } from '../../../utils/organization'
import { recordAudit } from '../../../utils/audit/record'
import {
  CommissionVersionDuplicateError,
  buildCommissionConflictMessage,
  fetchCommissionPlan,
  fetchCommissionPlanAssignments,
  fetchCommissionRuleVersions,
  findCommissionScheduleConflicts,
  insertCommissionRuleVersion,
  parseCommissionEffectiveFrom,
  parseCommissionRulesInput
} from '../../../utils/employee-commission-plans'

/**
 * POST /api/commissions/:id/versions
 * Appends a new rule version to a plan — editing rules NEVER updates an
 * existing version, it always creates a new one (mirrors POST
 * /api/bonuses/:id/value-versions). Rejects with 409 if a version already
 * starts in the same effectiveFrom month, instead of silently creating a
 * second one.
 */
export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'commissions.update', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const planId = getRouterParam(event, 'id')
  if (!planId) {
    throw createError({ statusCode: 400, statusMessage: 'Plan id is required' })
  }

  const plan = await fetchCommissionPlan(supabase, organizationId, planId)
  if (!plan) {
    throw createError({ statusCode: 404, statusMessage: 'Configuração de comissão não encontrada' })
  }

  const body = await readBody(event)

  let parsedRules
  let effectiveFrom: string
  try {
    parsedRules = parseCommissionRulesInput(body?.rules)
    effectiveFrom = parseCommissionEffectiveFrom(body?.effectiveFrom)
  } catch (parseError) {
    throw createError({ statusCode: 400, statusMessage: (parseError as Error).message })
  }

  const categoryIds = [...new Set(parsedRules.flatMap(rule => rule.categoryIds))]
  if (categoryIds.length > 0) {
    const { data: categories, error: categoriesError } = await supabase
      .from('product_categories')
      .select('id')
      .eq('organization_id', organizationId)
      .in('id', categoryIds)

    if (categoriesError) {
      throw createError({ statusCode: 500, statusMessage: `Failed to validate categories: ${categoriesError.message}` })
    }
    if ((categories?.length ?? 0) !== categoryIds.length) {
      throw createError({ statusCode: 400, statusMessage: 'Uma ou mais categorias informadas são inválidas' })
    }
  }

  const { data: existingVersion, error: existingVersionError } = await supabase
    .from('employee_commission_rule_versions')
    .select('id')
    .eq('plan_id', planId)
    .eq('effective_from', effectiveFrom)
    .maybeSingle()

  if (existingVersionError) {
    throw createError({ statusCode: 500, statusMessage: `Failed to check existing versions: ${existingVersionError.message}` })
  }
  if (existingVersion) {
    throw createError({ statusCode: 409, statusMessage: 'Já existe uma versão desta configuração começando neste mês.' })
  }

  // Period-aware conflict check: the new version changes this plan's rules from
  // effectiveFrom onwards, so every change point from there on must be conflict-free
  // for each employee assigned to this plan.
  let assignees: string[]
  let existingVersions: Awaited<ReturnType<typeof fetchCommissionRuleVersions>>
  try {
    assignees = (await fetchCommissionPlanAssignments(supabase, planId)).map(a => a.employee_id)
    existingVersions = await fetchCommissionRuleVersions(supabase, planId)
  } catch (error) {
    throw createError({ statusCode: 500, statusMessage: (error as Error).message })
  }
  if (assignees.length > 0) {
    const newVersionId = '__new_version__'
    const candidateRules = parsedRules.map((rule, index) => ({
      id: `__new_rule_${index}__`,
      version_id: newVersionId,
      name: rule.name,
      commission_type: rule.commissionType,
      commission_amount: rule.commissionAmount,
      commission_base: rule.commissionBase,
      is_default: rule.isDefault,
      sort_order: rule.sortOrder,
      category_ids: rule.categoryIds
    }))
    let conflicts
    try {
      conflicts = await findCommissionScheduleConflicts(supabase, organizationId, {
        planId,
        employeeIds: assignees,
        candidateVersions: [...existingVersions, { id: newVersionId, plan_id: planId, effective_from: effectiveFrom, notes: null }],
        candidateRulesByVersion: new Map([[newVersionId, candidateRules]]),
        startDate: effectiveFrom
      })
    } catch (error) {
      throw createError({ statusCode: 500, statusMessage: (error as Error).message })
    }
    if (conflicts[0]) {
      throw createError({ statusCode: 409, statusMessage: await buildCommissionConflictMessage(supabase, organizationId, conflicts[0]) })
    }
  }

  try {
    const { version, rules } = await insertCommissionRuleVersion(
      supabase,
      planId,
      { effectiveFrom, notes: body?.notes ?? null, createdBy: authUser.email },
      parsedRules
    )
    recordAudit(event, { after: version, extra: { rules } })
    return { item: { ...version, rules } }
  } catch (error) {
    if (error instanceof CommissionVersionDuplicateError) {
      throw createError({ statusCode: 409, statusMessage: error.message })
    }
    throw createError({ statusCode: 500, statusMessage: (error as Error).message })
  }
})
