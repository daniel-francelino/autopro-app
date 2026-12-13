// PR-0 (Fase 0): caracterização do comportamento ATUAL de pagamento, lote, exclusão, cancelamento,
// recálculo e override de comissões. Todos verdes; nenhum descreve o comportamento desejado.
// Quando uma PR do plano (docs/engineering/comissoes-plano-implementacao.md) corrigir o ponto, o teste
// correspondente é ATUALIZADO naquela PR (marcado CHAR-nn). Complementa financial-payments.test.ts e
// f1-handlers-outside-os.test.ts (não duplica C37/C38/C42/OSH-125/KF-40/KF-44).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { concurrently, writeOrder } from '../../support/concurrency'
import { seedOrganizations } from '../../support/organizations-fixture'
import {
  computeEmployeeOrderCommission,
  resolveEffectiveCommissionRules,
  type CommissionManualAdjustmentLogEntry,
  type ResolvedCommissionRule
} from '../../../lib/utils/employee-commission-engine'
import { fetchAllOrganizationRows } from '../../../server/utils/supabase-pagination'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const H = {
  pay: 'server/api/reports/commissions/[id]/pay.post.ts',
  del: 'server/api/reports/commissions/[id].delete.ts',
  bulk: 'server/api/financial/pay-commissions-bulk.post.ts',
  cancel: 'server/api/service-orders/[id]/cancel.post.ts'
}
const org = (organization_id: string) => ({ organization_id, deleted_at: null })

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [
      { id: 'a1', code: 'financial.update', deleted_at: null },
      { id: 'a2', code: 'financial.delete', deleted_at: null },
      { id: 'a3', code: 'orders.cancel', deleted_at: null }
    ],
    role_actions: ['a1', 'a2', 'a3'].map(action_id => ({ role_id: 'r', action_id, is_granted: true })),
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    financial_transactions: [],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'bn1', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 25, status: 'pending', reference_date: '2026-03-06' },
      { id: 'adv-real', ...org('org-a'), employee_id: 'e1', record_type: 'advance', amount: 10, status: 'pending', reference_date: '2026-03-06' },
      { id: 'sal1', ...org('org-a'), employee_id: 'e1', record_type: 'salary', amount: 10, status: 'pending', reference_date: '2026-03-06' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc' }
    ],
    service_orders: [{
      id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'pending', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
      responsible_employees: [{ employee_id: 'e1' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
    service_order_installments: [],
    service_order_events: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const call = (file: string, params: Record<string, string> = {}, body: unknown = {}, method = 'POST') =>
  callHandler(file, fakeEvent({ method, cookies, params, body }))
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)
const balance = () => fake.tables.bank_accounts![0]!.current_balance as number

// CHAR-01..08 (pagamento individual) foram substituídos na PR-1 por PAY-01..PAY-13 em pr1-pay-individual.test.ts.

// CHAR-10..18 (pagamento em lote) foram substituídos na PR-2 por BLK-01..BLK-16 em pr2-pay-bulk.test.ts.

describe('CHAR exclusão de comissão (reports/commissions/:id DELETE)', () => {
  const del = (id: string) => call(H.del, { id }, {}, 'DELETE')

  // CHAR-20 (hard delete de pago sem motivo/estorno) foi substituído na PR-4 por P4-01..P4-16 em pr4-delete-reversal.test.ts.

  it('CHAR-21 (atualizado na PR-4, D-9): dois DELETE simultâneos de pendente: um 200 e o outro 409 (delete condicional com linhas afetadas)', async () => {
    const [a, b] = await concurrently(() => del('cm1'), () => del('cm1'))
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect(rec('cm1')).toBeUndefined()
  })

  // CHAR-22 (endpoint de lote inexistente / Promise.all na tela) foi removido: o endpoint existe e a tela o usa.
  // Ver tests/fast/commissions/pr4-delete-bulk.test.ts (P4-30..P4-41).
})

// CHAR-30 (cancelar OS apagava a comissão paga e estornava o dinheiro) removido na PR-5 (US-11): o comportamento passou a ser 409.
// Coberto por tests/fast/commissions/pr5-cancel-delete-os.test.ts (P5-01) e por KF-40 em financial-payments.test.ts.

describe('CHAR recálculo/liberação (service-order-commissions.ts)', () => {
  const rules = [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true, sort_order: 0 }]
  beforeEach(() => {
    vi.resetModules()
    vi.doMock('../../../server/utils/employee-commission-plans', () => ({
      resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) => new Map(ids.map(id => [id, rules]))),
      resolveCommissionPlanRules: vi.fn(async () => []),
      fetchCommissionPlan: vi.fn(async () => null)
    }))
    fake.tables.employee_financial_records = []
    fake.tables.service_order_installments!.push({ id: 'i0', ...org('org-a'), service_order_id: 'o1', status: 'paid', amount: 1000, kind: 'installment' })
  })
  const run = async (extra: Record<string, unknown> = {}) => {
    const { releaseServiceOrderCommissions } = await import('../../../server/utils/service-order-commissions')
    return releaseServiceOrderCommissions({ supabase: fake.client, organizationId: 'org-a', orderId: 'o1', userEmail: 'u@x.com', ...extra } as never)
  }

  // CHAR-40 (atualizado na PR-9, US-09/P1-3): o recálculo manual insere o novo ANTES de remover os antigos (insert -> delete).
  it('CHAR-40: recálculo manual insere o novo pendente ANTES de remover o antigo (ordem insert -> delete)', async () => {
    fake.tables.employee_financial_records!.push({ id: 'p1', ...org('org-a'), service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', amount: 50, status: 'pending', created_at: '2026-03-11T10:00:00Z' })
    await run({ employeeId: 'e1', reason: 'ajuste' })
    expect(writeOrder(fake, ['employee_financial_records']).slice(0, 2)).toEqual(['employee_financial_records:insert', 'employee_financial_records:delete'])
  })

  // CHAR-41 (atualizado na PR-9): falha no insert mantém o pendente antigo (a OS não fica sem comissão).
  it('CHAR-41: falha no insert preserva o pendente antigo e responde 500', async () => {
    fake.tables.employee_financial_records!.push({ id: 'p1', ...org('org-a'), service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', amount: 50, status: 'pending', created_at: '2026-03-11T10:00:00Z' })
    fake.failNext('employee_financial_records', 'boom', { op: 'insert' })
    await expect(run({ employeeId: 'e1', reason: 'ajuste' })).rejects.toMatchObject({ statusCode: 500 })
    expect(fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1').map(r => [r.id, Number(r.amount)])).toEqual([['p1', 50]])
  })

  it('CHAR-42: duas liberações simultâneas duplicam o delta (risco conhecido, adiado P1-4)', async () => {
    await concurrently(() => run(), () => run())
    const total = fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1').reduce((s, r) => s + Number(r.amount), 0)
    expect(total).toBe(200) // direito é 100
  })

  it('CHAR-43: motor novo grava a regra usada (snapshot) quando uma única regra contribui', async () => {
    await run()
    expect(fake.tables.employee_financial_records![0]).toMatchObject({ commission_plan_id: 'p1', commission_rule_id: 'r10', commission_rule_version_id: 'v1', commission_rule_name: '10%', commission_amount_snapshot: 100 })
  })

  it('CHAR-44: com mais de uma regra contribuindo, os campos de regra ficam null (só o plano é gravado se for único)', async () => {
    const two = [
      { ...rules[0], id: 'rc', is_default: false, category_ids: ['c1'], commission_amount: 20 },
      { ...rules[0], id: 'rd' }
    ]
    vi.doMock('../../../server/utils/employee-commission-plans', () => ({
      resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) => new Map(ids.map(id => [id, two]))),
      resolveCommissionPlanRules: vi.fn(async () => []),
      fetchCommissionPlan: vi.fn(async () => null)
    }))
    fake.tables.service_orders![0]!.items = [
      { id: 'a', total_price: 500, cost_price: 0, quantity: 1, category_id: 'c1' },
      { id: 'b', total_price: 500, cost_price: 0, quantity: 1, category_id: null }
    ]
    await run()
    expect(fake.tables.employee_financial_records![0]).toMatchObject({ commission_plan_id: 'p1', commission_rule_id: null, commission_amount_snapshot: null })
  })
})

describe('CHAR precedência do override (P2-2, motor puro)', () => {
  const mk = (o: Partial<ResolvedCommissionRule>): ResolvedCommissionRule => ({
    id: 'r', version_id: 'v', plan_id: 'p', name: 'n', commission_type: 'percentage', commission_amount: 10,
    commission_base: 'revenue', is_default: false, sort_order: 0, category_ids: [], ...o
  })
  const log: CommissionManualAdjustmentLogEntry[] = [{
    employee_id: 'e1', employee_name: 'Ana', reason: 'x', previous_amount: 0, new_amount: 0, recalculated_by_email: null,
    recalculated_by_name: null, recalculated_at: '2026-03-01T00:00:00Z', override_action: 'apply', override_commission_plan_id: 'pOv', override_commission_plan_name: 'Ov'
  } as CommissionManualAdjustmentLogEntry]
  const item = [{ categoryId: 'c1', total: 1000, cost: 0, quantity: 1 }]
  const ctx = { discount: 0, totalTaxesAmount: 0 }

  it('CHAR-50: override com regra da mesma categoria vence a padrão', () => {
    const std = [mk({ id: 'std-c1', category_ids: ['c1'], commission_amount: 20 })]
    const ov = [mk({ id: 'ov-c1', plan_id: 'pOv', category_ids: ['c1'], commission_amount: 5 })]
    const rules = resolveEffectiveCommissionRules(new Map([['e1', std]]), log, new Map([['pOv', ov]])).get('e1')!
    expect(computeEmployeeOrderCommission(rules, item, ctx).total).toBe(50)
  })

  // Invertido na PR-13 (OV-01, Q12/D-8): antes o override catch-all perdia para a específica do plano padrão.
  it('CHAR-51 (invertido na PR-13): override só com catch-all VENCE a regra específica da categoria no plano padrão', () => {
    const std = [mk({ id: 'std-c1', category_ids: ['c1'], commission_amount: 20 })]
    const ov = [mk({ id: 'ov-all', plan_id: 'pOv', is_default: true, commission_amount: 5 })]
    const rules = resolveEffectiveCommissionRules(new Map([['e1', std]]), log, new Map([['pOv', ov]])).get('e1')!
    expect(computeEmployeeOrderCommission(rules, item, ctx).total).toBe(50) // 5% do override, não 20% do padrão
  })
})

describe('CHAR paginação fetchAllOrganizationRows (P2-11)', () => {
  it('CHAR-60 (atualizado BL-36): as consultas do relatório de comissões ordenam por reference_date e desempatam por id (ascending)', async () => {
    const orders: unknown[] = []
    const rows = [{ id: 'a', reference_date: '2026-03-01' }]
    const b: any = {
      select: () => b, eq: () => b, is: () => b,
      order: (col: string, o: unknown) => { orders.push([col, o]); return b },
      range: async () => ({ data: rows, error: null })
    }
    await fetchAllOrganizationRows({ from: () => b } as never, { table: 'employee_financial_records', organizationId: 'org-a', order: { column: 'reference_date' } })
    // BL-36: fetchAllOrganizationRows agora acrescenta .order('id', asc) como desempate determinístico entre páginas do range.
    expect(orders).toEqual([['reference_date', { ascending: false }], ['id', { ascending: true }]])
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { ROOT } = await import('../../support/source-scan')
    // O relatório agora roda na RPC report_commissions (migration 121): exclui registros soft-deletados (US-12/PR-7)
    // e desempata a ordenação por reference_date e id (BL-36), de forma determinística entre páginas.
    const sql = readFileSync(join(ROOT, 'supabase/migrations/20240101000121_create_report_commissions_rpcs.sql'), 'utf8')
    expect(sql).toMatch(/FROM public\.employee_financial_records r[\s\S]*?r\.deleted_at IS NULL/)
    expect(sql).toMatch(/k\.reference_date ASC, k\.id ASC/)
  })
})
