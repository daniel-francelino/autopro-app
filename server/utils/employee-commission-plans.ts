// DB-access layer for the standalone Commission Plan feature — Steps 2, 3, 6
// and 8 of docs/finance/commissions-configuration-architecture.md.
//
// A "commission plan" is created once in Financeiro > Comissões, carries a
// versioned set of rules (one per product category, plus an optional
// catch-all default rule), and is assigned to one or more employees. This
// mirrors the bonus feature's architecture (server/utils/bonuses.ts):
// identity + versioned values + assignments — but resolves per-category
// rules instead of a single monthly goal.
//
// The pure calculation logic (no Supabase) lives in
// lib/utils/employee-commission-engine.ts, so the frontend live preview
// (app/utils/service-orders.ts) can use the exact same rule-matching/amount
// code without pulling in server-only DB access. This file only adds the
// Supabase-backed fetch/insert wrappers around it.
//
// Deliberately NOT re-exported from here (even though earlier versions of
// this file did): Nuxt auto-imports every export of both shared/utils/*.ts
// and server/utils/*.ts globally, so re-exporting the same names from both
// files registered two global bindings for one symbol — harmless in dev,
// but it broke Nitro's production Rollup build ("Could not resolve
// .../lib/utils/employee-commission-engine.ts", plus "Duplicated
// imports" warnings during `nuxt prepare`). Import straight from
// lib/utils/employee-commission-engine wherever those pure functions are
// needed instead of through this file.
//
// As of Step 8 (docs/finance/commissions-step8-engine-cutover.md), all 4
// legacy commission engines (server/utils/service-order-item-commissions.ts,
// service-order-commissions.ts, sales-item-commissions.ts,
// app/utils/service-orders.ts) call resolveEmployeeCommissionRules() below
// and fall back to the legacy employees.* columns only when an employee has
// no assigned plan — see each engine's own comments for its fallback point.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  currentCommissionMonthStart,
  resolveEffectiveCommissionVersion,
  type CommissionRuleType,
  type CommissionRuleBase,
  type CommissionRuleVersionRecord,
  type CommissionRuleRecord,
  type ResolvedCommissionRule
} from '../../lib/utils/employee-commission-engine'

export interface CommissionPlanRecord {
  id: string
  organization_id: string
  name: string
  description: string | null
  active: boolean
  created_at?: string
  updated_at?: string
}

export interface CommissionPlanAssignmentRecord {
  id: string
  plan_id: string
  employee_id: string
  active: boolean
  created_at?: string
}

// ─── Fetch helpers ──────────────────────────────────────────────────────────
// These need .maybeSingle()/.order(), so they take the real SupabaseClient
// rather than the minimal SupabaseClientLike used by paginated list fetches.

export async function fetchCommissionPlan(
  supabase: SupabaseClient,
  organizationId: string,
  planId: string
): Promise<CommissionPlanRecord | null> {
  const { data, error } = await supabase
    .from('employee_commission_plans')
    .select('*')
    .eq('id', planId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .maybeSingle()

  if (error || !data) return null
  return data as CommissionPlanRecord
}

export async function fetchCommissionPlanAssignments(
  supabase: SupabaseClient,
  planId: string,
  activeOnly = true
): Promise<CommissionPlanAssignmentRecord[]> {
  let query = supabase
    .from('employee_commission_plan_assignments')
    .select('*')
    .eq('plan_id', planId)
    .is('deleted_at', null)

  if (activeOnly) query = query.eq('active', true)

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data || []) as CommissionPlanAssignmentRecord[]
}

export async function fetchCommissionRuleVersions(
  supabase: SupabaseClient,
  planId: string
): Promise<CommissionRuleVersionRecord[]> {
  const { data, error } = await supabase
    .from('employee_commission_rule_versions')
    .select('*')
    .eq('plan_id', planId)
    .order('effective_from', { ascending: false })

  if (error) throw new Error(error.message)
  return (data || []) as CommissionRuleVersionRecord[]
}

/** Loads every rule of a version, joined with its category assignments. */
export async function fetchCommissionRulesForVersion(
  supabase: SupabaseClient,
  versionId: string
): Promise<CommissionRuleRecord[]> {
  const { data: rules, error: rulesError } = await supabase
    .from('employee_commission_rules')
    .select('*')
    .eq('version_id', versionId)
    .order('sort_order', { ascending: true })

  if (rulesError) throw new Error(rulesError.message)
  if (!rules?.length) return []

  const { data: categoryRows, error: categoriesError } = await supabase
    .from('employee_commission_rule_categories')
    .select('rule_id, category_id')
    .in('rule_id', rules.map(rule => rule.id))

  if (categoriesError) throw new Error(categoriesError.message)

  const categoryIdsByRule = new Map<string, string[]>()
  for (const row of categoryRows || []) {
    const list = categoryIdsByRule.get(row.rule_id) ?? []
    list.push(row.category_id)
    categoryIdsByRule.set(row.rule_id, list)
  }

  return rules.map(rule => ({
    ...rule,
    commission_amount: Number(rule.commission_amount),
    category_ids: categoryIdsByRule.get(rule.id) ?? []
  })) as CommissionRuleRecord[]
}

/** Loads every rule for every version of a plan, keyed by version_id. */
export async function fetchCommissionRulesForPlan(
  supabase: SupabaseClient,
  versions: CommissionRuleVersionRecord[]
): Promise<Map<string, CommissionRuleRecord[]>> {
  const rulesByVersion = new Map<string, CommissionRuleRecord[]>()
  await Promise.all(versions.map(async (version) => {
    rulesByVersion.set(version.id, await fetchCommissionRulesForVersion(supabase, version.id))
  }))
  return rulesByVersion
}

/**
 * Rules of ONE specific plan, effective for referenceDate — same version
 * resolution as resolveEmployeeCommissionRules() below, but given the
 * plan_id directly instead of going through
 * employee_commission_plan_assignments. Used by the manual commission
 * override (docs/finance/commissions-manual-override.md): the plan applied
 * as an override doesn't need to be assigned to the employee it's applied
 * to. Returns [] if the plan doesn't exist, isn't active, or has no version
 * effective yet by referenceDate.
 */
export async function resolveCommissionPlanRules(
  supabase: SupabaseClient,
  organizationId: string,
  planId: string,
  referenceDate: string = currentCommissionMonthStart()
): Promise<ResolvedCommissionRule[]> {
  const plan = await fetchCommissionPlan(supabase, organizationId, planId)
  if (!plan || !plan.active) return []

  const versions = await fetchCommissionRuleVersions(supabase, planId)
  const effectiveVersion = resolveEffectiveCommissionVersion(versions, referenceDate)
  if (!effectiveVersion) return []

  const rules = await fetchCommissionRulesForVersion(supabase, effectiveVersion.id)
  return rules.map(rule => ({ ...rule, plan_id: planId }))
}

/**
 * Every plan currently assigned+active to an employee, together with the
 * rules of each plan's version effective for referenceDate. This is the
 * "motor consolidado" entry point Step 6 asks for, and the primary lookup
 * every Step 8 engine calls before deciding whether to use the new model or
 * fall back to the legacy employees.* columns (empty result = fall back).
 */
export async function resolveEmployeeCommissionRules(
  supabase: SupabaseClient,
  organizationId: string,
  employeeId: string,
  referenceDate: string = currentCommissionMonthStart()
): Promise<ResolvedCommissionRule[]> {
  const { data: assignments, error: assignmentsError } = await supabase
    .from('employee_commission_plan_assignments')
    .select('plan_id')
    .eq('employee_id', employeeId)
    .eq('active', true)
    .is('deleted_at', null)

  if (assignmentsError) throw new Error(assignmentsError.message)
  const planIds = [...new Set((assignments || []).map(row => row.plan_id as string))]
  if (planIds.length === 0) return []

  const { data: plans, error: plansError } = await supabase
    .from('employee_commission_plans')
    .select('id')
    .in('id', planIds)
    .eq('organization_id', organizationId)
    .eq('active', true)
    .is('deleted_at', null)

  if (plansError) throw new Error(plansError.message)

  const allRules: ResolvedCommissionRule[] = []
  for (const plan of plans || []) {
    const versions = await fetchCommissionRuleVersions(supabase, plan.id)
    const effectiveVersion = resolveEffectiveCommissionVersion(versions, referenceDate)
    if (!effectiveVersion) continue
    const rules = await fetchCommissionRulesForVersion(supabase, effectiveVersion.id)
    allRules.push(...rules.map(rule => ({ ...rule, plan_id: plan.id })))
  }
  return allRules
}

/**
 * Batched version of resolveEmployeeCommissionRules() for every responsible
 * employee of one order at once — avoids N sequential round-trips (assignments
 * → plans → versions → rules, per employee) when an order has several
 * responsibles. Employees with no assignment/plan get an empty array (the
 * caller's cue to fall back to the legacy calculation).
 */
export async function resolveEmployeeCommissionRulesForEmployees(
  supabase: SupabaseClient,
  organizationId: string,
  employeeIds: string[],
  referenceDate: string = currentCommissionMonthStart()
): Promise<Map<string, ResolvedCommissionRule[]>> {
  const result = new Map<string, ResolvedCommissionRule[]>()
  const uniqueEmployeeIds = [...new Set(employeeIds.filter(Boolean))]
  uniqueEmployeeIds.forEach(id => result.set(id, []))
  if (uniqueEmployeeIds.length === 0) return result

  const { data: assignments, error: assignmentsError } = await supabase
    .from('employee_commission_plan_assignments')
    .select('plan_id, employee_id')
    .in('employee_id', uniqueEmployeeIds)
    .eq('active', true)
    .is('deleted_at', null)

  if (assignmentsError) throw new Error(assignmentsError.message)

  const employeeIdsByPlan = new Map<string, string[]>()
  for (const row of (assignments || []) as { plan_id: string, employee_id: string }[]) {
    const list = employeeIdsByPlan.get(row.plan_id) ?? []
    list.push(row.employee_id)
    employeeIdsByPlan.set(row.plan_id, list)
  }

  const planIds = [...employeeIdsByPlan.keys()]
  if (planIds.length === 0) return result

  const { data: plans, error: plansError } = await supabase
    .from('employee_commission_plans')
    .select('id')
    .in('id', planIds)
    .eq('organization_id', organizationId)
    .eq('active', true)
    .is('deleted_at', null)

  if (plansError) throw new Error(plansError.message)

  for (const plan of plans || []) {
    const versions = await fetchCommissionRuleVersions(supabase, plan.id)
    const effectiveVersion = resolveEffectiveCommissionVersion(versions, referenceDate)
    if (!effectiveVersion) continue
    const rules = await fetchCommissionRulesForVersion(supabase, effectiveVersion.id)
    const resolvedRules: ResolvedCommissionRule[] = rules.map(rule => ({ ...rule, plan_id: plan.id }))

    for (const employeeId of employeeIdsByPlan.get(plan.id) ?? []) {
      const existing = result.get(employeeId) ?? []
      result.set(employeeId, [...existing, ...resolvedRules])
    }
  }

  return result
}

export interface ParsedCommissionRuleInput {
  name: string | null
  commissionType: CommissionRuleType
  commissionAmount: number
  commissionBase: CommissionRuleBase | null
  isDefault: boolean
  categoryIds: string[]
  sortOrder: number
}

const VALID_COMMISSION_TYPES: CommissionRuleType[] = ['percentage', 'fixed_amount']
const VALID_COMMISSION_BASES: CommissionRuleBase[] = ['revenue', 'profit']

/**
 * Validates and normalizes the `rules` array of a create-plan/create-version
 * request body. Throws a descriptive Error (callers map it to a 400) rather
 * than an h3 createError, so it stays reusable outside HTTP handlers.
 *
 * Enforces, within this one rule set (one version): every rule has a valid
 * type/amount/base, at most one is_default rule, non-default rules carry at
 * least one category, and no category is repeated across rules — the
 * "validações necessárias" listed in section 4.5 of the design doc.
 */
export function parseCommissionRulesInput(rawRules: unknown): ParsedCommissionRuleInput[] {
  if (!Array.isArray(rawRules) || rawRules.length === 0) {
    throw new Error('Informe ao menos uma regra de comissão')
  }

  const parsed: ParsedCommissionRuleInput[] = []
  const seenCategoryIds = new Set<string>()
  let defaultCount = 0

  rawRules.forEach((raw, index) => {
    const body = (raw ?? {}) as Record<string, unknown>

    const commissionType = body.commissionType
    if (typeof commissionType !== 'string' || !VALID_COMMISSION_TYPES.includes(commissionType as CommissionRuleType)) {
      throw new Error(`Regra ${index + 1}: commissionType deve ser "percentage" ou "fixed_amount"`)
    }

    const commissionAmount = Number(body.commissionAmount)
    if (!Number.isFinite(commissionAmount) || commissionAmount <= 0) {
      throw new Error(`Regra ${index + 1}: commissionAmount deve ser um número maior que zero`)
    }
    if (commissionType === 'percentage' && commissionAmount > 100) {
      throw new Error(`Regra ${index + 1}: commissionAmount percentual não pode ser maior que 100`)
    }

    // commissionBase only makes sense for a rate applied over revenue/profit.
    // A fixed_amount rule is a flat R$ per unit, independent of either — the
    // field is ignored (stored as null) for that type.
    let commissionBase: CommissionRuleBase | null = null
    if (commissionType === 'percentage') {
      if (typeof body.commissionBase !== 'string' || !VALID_COMMISSION_BASES.includes(body.commissionBase as CommissionRuleBase)) {
        throw new Error(`Regra ${index + 1}: commissionBase deve ser "revenue" ou "profit"`)
      }
      commissionBase = body.commissionBase as CommissionRuleBase
    }

    const isDefault = body.isDefault === true
    if (isDefault) defaultCount += 1

    const rawCategoryIds = Array.isArray(body.categoryIds) ? body.categoryIds : []
    const categoryIds = [...new Set(rawCategoryIds.map(id => String(id)).filter(Boolean))]

    if (!isDefault && categoryIds.length === 0) {
      throw new Error(`Regra ${index + 1}: categoryIds é obrigatório para uma regra que não é padrão`)
    }

    for (const categoryId of categoryIds) {
      if (seenCategoryIds.has(categoryId)) {
        throw new Error(`Categoria repetida entre regras desta versão (regra ${index + 1})`)
      }
      seenCategoryIds.add(categoryId)
    }

    parsed.push({
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : null,
      commissionType: commissionType as CommissionRuleType,
      commissionAmount,
      commissionBase,
      isDefault,
      categoryIds: isDefault ? [] : categoryIds,
      sortOrder: index
    })
  })

  if (defaultCount > 1) {
    throw new Error('No máximo uma regra pode ser marcada como padrão por versão')
  }

  return parsed
}

/**
 * Inserts a new rule version (+ its rules + rule categories) for a plan in
 * one call. On any failure after the version row is created, the version is
 * deleted again (cascades to rules/rule_categories) so a half-written
 * version never lingers — same "insert, best-effort cleanup on failure"
 * pattern used by POST /api/bonuses for bonus + first value version.
 */
export async function insertCommissionRuleVersion(
  supabase: SupabaseClient,
  planId: string,
  options: { effectiveFrom: string, notes?: string | null, createdBy?: string | null },
  parsedRules: ParsedCommissionRuleInput[]
): Promise<{ version: CommissionRuleVersionRecord, rules: CommissionRuleRecord[] }> {
  const { data: version, error: versionError } = await supabase
    .from('employee_commission_rule_versions')
    .insert({
      plan_id: planId,
      effective_from: options.effectiveFrom,
      notes: options.notes ?? null,
      created_by: options.createdBy ?? null
    })
    .select()
    .single()

  if (isUniqueViolation(versionError)) throw new CommissionVersionDuplicateError()
  if (versionError || !version) {
    throw new Error(`Failed to create rule version: ${versionError?.message}`)
  }

  try {
    const { data: insertedRules, error: rulesError } = await supabase
      .from('employee_commission_rules')
      .insert(parsedRules.map(rule => ({
        version_id: version.id,
        name: rule.name,
        commission_type: rule.commissionType,
        commission_amount: rule.commissionAmount,
        commission_base: rule.commissionBase,
        is_default: rule.isDefault,
        sort_order: rule.sortOrder
      })))
      .select()

    if (rulesError || !insertedRules) {
      throw new Error(`Failed to create rules: ${rulesError?.message}`)
    }

    const categoryRows: { rule_id: string, category_id: string }[] = []
    insertedRules
      .sort((a, b) => a.sort_order - b.sort_order)
      .forEach((rule, index) => {
        for (const categoryId of parsedRules[index]?.categoryIds ?? []) {
          categoryRows.push({ rule_id: rule.id, category_id: categoryId })
        }
      })

    if (categoryRows.length > 0) {
      const { error: categoriesError } = await supabase
        .from('employee_commission_rule_categories')
        .insert(categoryRows)

      if (categoriesError) {
        throw new Error(`Failed to link rule categories: ${categoriesError.message}`)
      }
    }

    const rules = insertedRules.map((rule, index) => ({
      ...rule,
      commission_amount: Number(rule.commission_amount),
      category_ids: parsedRules[index]?.categoryIds ?? []
    })) as CommissionRuleRecord[]

    return { version: version as CommissionRuleVersionRecord, rules }
  } catch (error) {
    await supabase.from('employee_commission_rule_versions').delete().eq('id', version.id)
    throw error
  }
}

/** Raised when UNIQUE(plan_id, effective_from) rejects a version insert (race after the pre-check). */
export class CommissionVersionDuplicateError extends Error {
  constructor() {
    super('Já existe uma versão desta configuração começando neste mês.')
    this.name = 'CommissionVersionDuplicateError'
  }
}

function isUniqueViolation(error: { code?: string | number | null, message?: string | null } | null | undefined): boolean {
  if (!error) return false
  if (String(error.code) === '23505') return true
  return /duplicate key.*unique constraint/i.test(String(error.message ?? ''))
}

/**
 * Validates the effectiveFrom of a new rule version: 'YYYY-MM-DD', a real
 * date, day 01 (versions always start on the 1st of a month). Blank/absent =>
 * first day of the current month. Past and future are accepted. Throws Error
 * (callers map it to 400).
 */
export function parseCommissionEffectiveFrom(raw: unknown): string {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
    return currentCommissionMonthStart()
  }
  const value = typeof raw === 'string' ? raw.trim() : ''
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const month = match ? Number(match[2]) : 0
  if (!match || month < 1 || month > 12 || match[3] !== '01') {
    throw new Error('effectiveFrom deve ser uma data válida no formato AAAA-MM-DD e cair no dia 01 do mês')
  }
  return value
}

export interface CommissionScheduleConflict {
  employeeId: string
  /** Change point (YYYY-MM-DD) where the overlap happens. */
  date: string
  conflicts: CommissionConflict[]
}

/**
 * Checks, for each employee, the candidate plan's rule schedule against the
 * schedules of the employee's OTHER active plans, at the change points from
 * `startDate` onwards (startDate itself + every later effective_from of any
 * involved plan). Returns the first conflict per employee.
 * `candidateVersions` is the full version list of the candidate plan (already
 * including a hypothetical new version) and `candidateRulesByVersion` supplies
 * rules for versions not yet persisted (others are fetched).
 */
export async function findCommissionScheduleConflicts(
  supabase: SupabaseClient,
  organizationId: string,
  options: {
    planId: string
    employeeIds: string[]
    candidateVersions: CommissionRuleVersionRecord[]
    candidateRulesByVersion?: Map<string, CommissionRuleRecord[]>
    startDate: string
  }
): Promise<CommissionScheduleConflict[]> {
  const ruleCache = new Map<string, CommissionRuleRecord[]>(options.candidateRulesByVersion ?? [])
  const rulesOf = async (versionId: string) => {
    if (!ruleCache.has(versionId)) ruleCache.set(versionId, await fetchCommissionRulesForVersion(supabase, versionId))
    return ruleCache.get(versionId)!
  }
  const rulesAt = async (versions: CommissionRuleVersionRecord[], date: string) => {
    const version = resolveEffectiveCommissionVersion(versions, date)
    return version ? await rulesOf(version.id) : []
  }

  const result: CommissionScheduleConflict[] = []
  for (const employeeId of [...new Set(options.employeeIds)]) {
    const { data: assignments, error: assignmentsError } = await supabase
      .from('employee_commission_plan_assignments')
      .select('plan_id')
      .eq('employee_id', employeeId)
      .eq('active', true)
      .is('deleted_at', null)
    if (assignmentsError) throw new Error(assignmentsError.message)

    const otherIds = [...new Set((assignments || []).map(row => row.plan_id as string))].filter(id => id !== options.planId)
    const otherPlans: Array<{ id: string, versions: CommissionRuleVersionRecord[] }> = []
    if (otherIds.length > 0) {
      const { data: plans, error: plansError } = await supabase
        .from('employee_commission_plans')
        .select('id')
        .in('id', otherIds)
        .eq('organization_id', organizationId)
        .eq('active', true)
        .is('deleted_at', null)
      if (plansError) throw new Error(plansError.message)
      for (const plan of plans || []) {
        otherPlans.push({ id: plan.id, versions: await fetchCommissionRuleVersions(supabase, plan.id) })
      }
    }
    if (otherPlans.length === 0) continue

    const points = new Set<string>([options.startDate])
    for (const version of [...options.candidateVersions, ...otherPlans.flatMap(p => p.versions)]) {
      if (version.effective_from > options.startDate) points.add(version.effective_from)
    }

    for (const date of [...points].sort()) {
      const candidateRules = await rulesAt(options.candidateVersions, date)
      const existingRules: CommissionRuleRecord[] = []
      for (const plan of otherPlans) existingRules.push(...await rulesAt(plan.versions, date))
      const conflicts = findCommissionConflicts(candidateRules, existingRules)
      if (conflicts.length > 0) {
        result.push({ employeeId, date, conflicts })
        break
      }
    }
  }
  return result
}

/** Human-readable 409 message for the first schedule conflict (employee/category/month when available). */
export async function buildCommissionConflictMessage(
  supabase: SupabaseClient,
  organizationId: string,
  conflict: CommissionScheduleConflict
): Promise<string> {
  const { data: employee } = await supabase
    .from('employees').select('name').eq('id', conflict.employeeId).eq('organization_id', organizationId).maybeSingle()
  const who = employee?.name ? `Funcionário ${employee.name}` : 'Funcionário'
  const [year, month] = conflict.date.split('-')
  const when = `a partir de ${month}/${year}`
  const hasCategory = conflict.conflicts.some(c => c.type === 'category')
  const hasDefault = conflict.conflicts.some(c => c.type === 'default')

  if (hasCategory && !hasDefault) {
    const categoryIds = conflict.conflicts.map(c => c.categoryId).filter((id): id is string => Boolean(id))
    const { data: categories } = await supabase.from('product_categories').select('name').eq('organization_id', organizationId).in('id', categoryIds)
    const names = (categories || []).map(c => c.name).join(', ')
    return `Categoria já coberta por outra configuração deste funcionário (${who}, ${when}): ${names || 'categoria em conflito'}.`
  }
  if (hasDefault && !hasCategory) {
    return `${who} já tem outra configuração com regra padrão ativa ${when}.`
  }
  return `Esta configuração conflita com outra já atribuída a este funcionário (${who}, ${when}).`
}

export interface CommissionConflict {
  type: 'category' | 'default'
  categoryId?: string
}

/**
 * Checks whether the rules of a candidate plan version would conflict with
 * the rules already effective (for referenceDate) across an employee's
 * OTHER active plan assignments — same category covered twice, or two
 * catch-all (default) rules at once. Used by the assignment endpoint
 * (Step 3) before letting a plan be assigned to an employee.
 */
export function findCommissionConflicts(
  candidateRules: CommissionRuleRecord[],
  existingRules: CommissionRuleRecord[]
): CommissionConflict[] {
  const conflicts: CommissionConflict[] = []

  const existingCategoryIds = new Set(existingRules.flatMap(rule => rule.category_ids))
  const candidateCategoryIds = new Set(candidateRules.flatMap(rule => rule.category_ids))
  for (const categoryId of candidateCategoryIds) {
    if (existingCategoryIds.has(categoryId)) conflicts.push({ type: 'category', categoryId })
  }

  const existingHasDefault = existingRules.some(rule => rule.is_default)
  const candidateHasDefault = candidateRules.some(rule => rule.is_default)
  if (existingHasDefault && candidateHasDefault) conflicts.push({ type: 'default' })

  return conflicts
}
