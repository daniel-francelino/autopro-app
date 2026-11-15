// PR-13 (P2-2, Q12, D-8): a regra do override (plano escolhido manualmente na OS) VENCE a regra do plano padrão.
// Cenários OV-01..OV-15 de docs/testing/comissoes-cenarios-pr6-pr12-pr13.md.
// Decisão D-8: com catch-all (is_default) no override o plano padrão nunca é usado; sem catch-all o override cobre só
// as categorias que declara e o resto cai no plano padrão; override vence a regra específica do plano; sem override
// o comportamento atual; nada recalcula pagos. Produção tem 0 OS com override (sem migração).
// Os testes usam só a API pública (resolveEffectiveCommissionRules + getApplicable/computeEmployeeOrderCommission,
// releaseServiceOrderCommissions): não fixam a forma interna da implementação.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { releaseServiceOrderCommissions } from '../../../server/utils/service-order-commissions'
import {
  computeEmployeeOrderCommission,
  getApplicableCommissionRule,
  resolveEffectiveCommissionRules,
  type CommissionManualAdjustmentLogEntry,
  type ResolvedCommissionRule
} from '../../../lib/utils/employee-commission-engine'

const ORG = 'org-a'
const planCalls = vi.hoisted(() => ({
  orgs: [] as string[],
  byEmployee: new Map<string, unknown[]>(),
  byPlan: new Map<string, unknown[]>()
}))

vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, org: string, ids: string[]) => {
    planCalls.orgs.push(org)
    return new Map(ids.filter(id => planCalls.byEmployee.has(id)).map(id => [id, planCalls.byEmployee.get(id)!]))
  }),
  resolveCommissionPlanRules: vi.fn(async (_s: unknown, org: string, planId: string) => {
    planCalls.orgs.push(org)
    return planCalls.byPlan.get(planId) ?? []
  }),
  fetchCommissionPlan: vi.fn(async () => null)
}))

const mk = (o: Partial<ResolvedCommissionRule>): ResolvedCommissionRule => ({
  id: 'r', version_id: 'v', plan_id: 'p', name: 'n', commission_type: 'percentage', commission_amount: 10,
  commission_base: 'revenue', is_default: false, sort_order: 0, category_ids: [], ...o
})
const spec = (id: string, cat: string, amount: number, plan = 'pStd') => mk({ id, plan_id: plan, category_ids: [cat], commission_amount: amount })
const catchAll = (id: string, amount: number, plan = 'pOv') => mk({ id, plan_id: plan, is_default: true, commission_amount: amount })

const ovLog = (employeeId: string, planId: string, extra: Partial<CommissionManualAdjustmentLogEntry> = {}): CommissionManualAdjustmentLogEntry => ({
  employee_id: employeeId, employee_name: 'x', reason: 'x', previous_amount: 0, new_amount: 0, recalculated_by_email: null,
  recalculated_by_name: null, recalculated_at: '2026-03-01T00:00:00Z', override_action: 'apply',
  override_commission_plan_id: planId, override_commission_plan_name: planId, ...extra
} as CommissionManualAdjustmentLogEntry)

/** Regras efetivas de e1: plano padrão `std` + override(s) do log. */
const effective = (std: ResolvedCommissionRule[], plans: Record<string, ResolvedCommissionRule[]>, log = [ovLog('e1', 'pOv')]) =>
  resolveEffectiveCommissionRules(new Map([['e1', std]]), log, new Map(Object.entries(plans))).get('e1')!
const applicable = (rules: ResolvedCommissionRule[], cat: string | null | undefined) => getApplicableCommissionRule(rules, cat)?.id ?? null

const ctx = { discount: 0, totalTaxesAmount: 0 }

describe('OV unidade: precedência override x plano padrão', () => {
  it('OV-01: override só com catch-all vence a regra ESPECÍFICA do plano padrão', () => {
    const rules = effective([spec('std-c1', 'c1', 20)], { pOv: [catchAll('ov-all', 5)] })
    expect(applicable(rules, 'c1')).toBe('ov-all')
  })

  it('OV-02: override com específica c1 vence a específica c1 do plano', () => {
    const rules = effective([spec('std-c1', 'c1', 20)], { pOv: [spec('ov-c1', 'c1', 5, 'pOv')] })
    expect(applicable(rules, 'c1')).toBe('ov-c1')
  })

  it('OV-03 (D-8): override só com específica c1: c2 e demais categorias caem no plano padrão', () => {
    const std = [spec('std-c2', 'c2', 15), mk({ id: 'std-def', is_default: true, commission_amount: 8 })]
    const rules = effective(std, { pOv: [spec('ov-c1', 'c1', 5, 'pOv')] })
    expect(applicable(rules, 'c1')).toBe('ov-c1')
    expect(applicable(rules, 'c2')).toBe('std-c2')
    expect(applicable(rules, 'c3')).toBe('std-def')
  })

  it('OV-04 (D-8): override com catch-all cobre TODAS as categorias; o plano padrão nunca é usado', () => {
    const std = [spec('std-c1', 'c1', 20), spec('std-c2', 'c2', 15), mk({ id: 'std-def', is_default: true, commission_amount: 8 })]
    const rules = effective(std, { pOv: [catchAll('ov-all', 5)] })
    for (const cat of ['c1', 'c2', 'c3']) expect(applicable(rules, cat), cat).toBe('ov-all')
  })

  it('OV-05: sem override, o plano padrão se comporta como hoje (específica para c1, default para c2)', () => {
    const std = [spec('std-c1', 'c1', 20), mk({ id: 'std-def', is_default: true, commission_amount: 8 })]
    const rules = effective(std, {}, [])
    expect(applicable(rules, 'c1')).toBe('std-c1')
    expect(applicable(rules, 'c2')).toBe('std-def')
  })

  it('OV-05b: override removido (último do log é `remove`) volta ao comportamento do plano padrão', () => {
    const std = [spec('std-c1', 'c1', 20)]
    const log = [ovLog('e1', 'pOv'), ovLog('e1', 'pOv', { override_action: 'remove', override_commission_plan_id: null })]
    expect(applicable(effective(std, { pOv: [catchAll('ov-all', 5)] }, log), 'c1')).toBe('std-c1')
  })

  it('OV-06: plano padrão sem nenhuma regra e sem override: nenhuma regra aplicável', () => {
    expect(applicable(effective([], {}, []), 'c1')).toBeNull()
  })

  it('OV-07: plano padrão sem regra + override com catch-all: vale o override', () => {
    expect(applicable(effective([], { pOv: [catchAll('ov-all', 5)] }), 'c1')).toBe('ov-all')
  })

  it('OV-08: categoria null/undefined com override catch-all: catch-all do override (mesmo com plano padrão tendo default)', () => {
    const std = [spec('std-c1', 'c1', 20), mk({ id: 'std-def', is_default: true, commission_amount: 8 })]
    const rules = effective(std, { pOv: [catchAll('ov-all', 5)] })
    expect(applicable(rules, null)).toBe('ov-all')
    expect(applicable(rules, undefined)).toBe('ov-all')
  })

  it('OV-11: "último vence" no log: a última entrada (catch-all) vence o plano padrão e a entrada anterior', () => {
    const std = [spec('std-c1', 'c1', 20)]
    const log = [ovLog('e1', 'pA'), ovLog('e1', 'pB')]
    const rules = effective(std, { pA: [spec('a-c1', 'c1', 7, 'pA')], pB: [catchAll('b-all', 5, 'pB')] }, log)
    expect(applicable(rules, 'c1')).toBe('b-all')
  })

  it('OV-15: o resultado não depende da ordem das regras dentro de cada plano', () => {
    const stdRules = [spec('std-c1', 'c1', 20), mk({ id: 'std-def', is_default: true, commission_amount: 8 })]
    const ovRules = [spec('ov-c2', 'c2', 6, 'pOv'), catchAll('ov-all', 5)]
    const orders: Array<[ResolvedCommissionRule[], ResolvedCommissionRule[]]> = [
      [stdRules, ovRules], [[...stdRules].reverse(), ovRules], [stdRules, [...ovRules].reverse()], [[...stdRules].reverse(), [...ovRules].reverse()]
    ]
    for (const [s, o] of orders) {
      const rules = effective(s, { pOv: o })
      expect(applicable(rules, 'c1')).toBe('ov-all') // override catch-all vence a específica do plano
      expect(applicable(rules, 'c2')).toBe('ov-c2') // específica do override vence o catch-all do override
      expect(applicable(rules, 'c9')).toBe('ov-all')
    }
  })
})

describe('OV engine: OS multi-item', () => {
  const items = [{ categoryId: 'c1', total: 600, cost: 0, quantity: 1 }, { categoryId: 'c2', total: 400, cost: 0, quantity: 1 }]

  it('OV-09: override só com catch-all (5%): todos os itens usam a regra do override (soma = 5% da base total)', () => {
    const rules = effective([spec('std-c1', 'c1', 20)], { pOv: [catchAll('ov-all', 5)] })
    expect(computeEmployeeOrderCommission(rules, items, ctx).total).toBe(50)
  })

  it('OV-10 (D-8): override com específica c1 e plano com específica c2: c1 pelo override, c2 pelo plano', () => {
    const std = [spec('std-c1', 'c1', 20), spec('std-c2', 'c2', 10)]
    const rules = effective(std, { pOv: [spec('ov-c1', 'c1', 5, 'pOv')] })
    expect(computeEmployeeOrderCommission(rules, items, ctx).total).toBe(30 + 40)
  })
})

describe('OV integração: releaseServiceOrderCommissions com override no log da OS', () => {
  let fake: FakeSupabase
  const orderRow = (log: CommissionManualAdjustmentLogEntry[], responsibles: string[]) => ({
    id: 'o1', organization_id: ORG, number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
    total_taxes_amount: 0, deleted_at: null, commission_release_mode: null, commission_manual_adjustments_log: log,
    responsible_employees: responsibles.map(employee_id => ({ employee_id })),
    items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1, category_id: 'c1' }]
  })
  function seed(log: CommissionManualAdjustmentLogEntry[], responsibles: string[], records: Array<Record<string, unknown>> = []) {
    fake = createFakeSupabase({
      service_orders: [orderRow(log, responsibles)],
      employees: ['e1', 'e2'].map(id => ({ id, organization_id: ORG, name: id, deleted_at: null })),
      service_order_installments: [{ id: 'i0', organization_id: ORG, service_order_id: 'o1', deleted_at: null, status: 'paid', amount: 1000 }],
      employee_financial_records: records.map((r, n) => ({
        id: `r${n}`, organization_id: ORG, service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', created_at: `2026-03-1${n}T10:00:00Z`, ...r
      }))
    })
  }
  const run = () => releaseServiceOrderCommissions({ supabase: fake.client, organizationId: ORG, orderId: 'o1', userEmail: 'u@x.com' } as never)
  const sum = (emp: string) => Number(fake.tables.employee_financial_records!.filter(r => r.employee_id === emp).reduce((s, r) => s + Number(r.amount), 0).toFixed(2))

  beforeEach(() => {
    planCalls.orgs = []
    // plano padrão de ambos: específica c1 20%. Plano de override pOv: só catch-all 5%.
    planCalls.byEmployee = new Map([['e1', [spec('std-c1', 'c1', 20)]], ['e2', [spec('std-c1', 'c1', 20)]]])
    planCalls.byPlan = new Map([['pOv', [catchAll('ov-all', 5)]]])
  })

  it('OV-12: com override, registros PAGOS ficam intactos (nada recalcula pagos); só pendente novo recebe a nova precedência', async () => {
    // Direito de e1 pela precedência nova = 5% de 1000 = 50. Já existe um pago de 40 (regra antiga): a diferença (10) vira pendente novo.
    seed([ovLog('e1', 'pOv')], ['e1'], [{ amount: 40, status: 'paid', payment_date: '2026-03-20', financial_transaction_id: 'ft1' }])
    const before = JSON.stringify(fake.tables.employee_financial_records![0])
    await run()
    expect(JSON.stringify(fake.tables.employee_financial_records!.find(r => r.id === 'r0'))).toBe(before)
    const mutations = fake.writes.filter(w => w.table === 'employee_financial_records' && (w.op === 'update' || w.op === 'delete'))
    expect(mutations).toEqual([])
    const pending = fake.tables.employee_financial_records!.filter(r => r.status === 'pending')
    expect(pending.map(r => Number(r.amount))).toEqual([10]) // 50 (override) - 40 (pago)
  })

  it('OV-13: override de e1 não afeta e2 na mesma OS (e1 = 5%, e2 = plano padrão 20%)', async () => {
    seed([ovLog('e1', 'pOv')], ['e1', 'e2'])
    await run()
    expect(sum('e1')).toBe(50)
    expect(sum('e2')).toBe(200)
  })

  it('OV-14: regras do override e do funcionário são resolvidas SEMPRE com a organização da OS', async () => {
    seed([ovLog('e1', 'pOv')], ['e1'])
    await run()
    expect(planCalls.orgs.length).toBeGreaterThan(0)
    expect(new Set(planCalls.orgs)).toEqual(new Set([ORG]))
    expect(sum('e1')).toBe(50)
  })
})
