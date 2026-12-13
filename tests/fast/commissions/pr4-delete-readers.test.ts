// PR-4 parte A (US-01), P4-25 e R7-02: leitores que passam a ignorar registro de comissão excluído (deleted_at).
//  - P4-25: geração/recálculo (service-order-commissions.ts) não é bloqueada nem "compensada" pelo registro paga já
//    excluída (estornada) e nunca escreve nele. Red hoje: a leitura dos existentes não filtra deleted_at.
//  - R7-02 (docs/reviews/code/comissoes-pr7-relatorio.md): o detalhe reports/commissions/[id].get.ts não abre registro excluído.
//  - P4-26 (relatórios do funcionário): verificado por leitura que employee-commission-report.ts e employee-report.ts já
//    filtram deleted_at (nullColumns/.is); sem teste novo nesta parte (ver relatório).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) =>
    new Map(ids.map(id => [id, [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true }]]))),
  resolveCommissionPlanRules: vi.fn(async () => []),
  fetchCommissionPlan: vi.fn(async () => null)
}))

installNitroGlobals()
await installServerUtilsGlobals()

const GENERATE = 'server/api/service-orders/[id]/generate-commissions.post.ts'
const DETAIL = 'server/api/reports/commissions/[id].get.ts'
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const EXCLUDED = { id: 'c-excl', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-05', created_at: '2026-03-05T10:00:00Z', deleted_at: '2026-03-09T10:00:00Z', deleted_by: 'a@a.com', deletion_reason: 'duplicidade', deletion_source: 'employee_financial_records.paid_reversal' }

beforeEach(() => {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'orders.update', deleted_at: null }, { id: 'a2', code: 'reports.commissions', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }, { role_id: 'r', action_id: 'a2', is_granted: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    service_orders: [{
      id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000,
      discount: 0, total_taxes_amount: 0, payment_status: 'paid', commission_release_mode: 'proportional',
      commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }],
      items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
    service_order_installments: [{ id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 1000, status: 'paid' }],
    employee_financial_records: [{ ...EXCLUDED }],
    service_order_events: [], bank_accounts: [], bank_account_statements: [], financial_transactions: []
  })
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

const cookies = { 'sb-access-token': 'tok' }
const generate = (body: unknown = {}) => callHandler(GENERATE, fakeEvent({ method: 'POST', cookies, params: { id: 'o1' }, body: { reason: 'teste', ...(body as object) } })) // PR-8: motivo obrigatório
const active = () => fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission' && !r.deleted_at)
const excludedRow = () => fake.tables.employee_financial_records!.find(r => r.id === 'c-excl')!
const touchedExcluded = () => fake.writes.filter(w => w.table === 'employee_financial_records' && w.op !== 'insert' && w.filters.includes('id=c-excl'))

describe('P4-25: geração e recálculo não são bloqueados pelo registro pago excluído', () => {
  it('generate-commissions (OS 100% recebida): cria a pendente de 100, sem escrever no excluído; repetir não duplica', async () => {
    expect((await generate()).status).toBe(200)
    expect(active()).toHaveLength(1)
    expect(active()[0]).toMatchObject({ status: 'pending', employee_id: 'e1' })
    expect(Number(active()[0]!.amount)).toBe(100)
    expect((await generate()).status).toBe(200)
    expect(active()).toHaveLength(1) // E19
    expect(touchedExcluded()).toHaveLength(0)
    expect(excludedRow()).toMatchObject({ status: 'paid', deletion_source: 'employee_financial_records.paid_reversal' })
    expect(excludedRow().deleted_at).toBe('2026-03-09T10:00:00Z')
  })

  it('recálculo manual por funcionário: não recusa com "já possui comissão paga" por causa do excluído', async () => {
    const r = await generate({ employeeId: 'e1', reason: 'refazer após estorno' })
    expect(r.status).toBe(200)
    expect(active().filter(x => x.status === 'pending')).toHaveLength(1)
    expect(Number(active()[0]!.amount)).toBe(100)
    expect(touchedExcluded()).toHaveLength(0)
  })
})

describe('R7-02: detalhe da comissão não abre registro excluído por id', () => {
  const detail = (id: string) => callHandler(DETAIL, fakeEvent({ cookies, params: { id } }))
  it('registro excluído -> 404; registro ativo -> 200 (controle)', async () => {
    expect((await detail('c-excl')).status).toBe(404)
    fake.tables.employee_financial_records!.push({ id: 'c-live', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 10, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' })
    expect((await detail('c-live')).status).toBe(200)
  })
})
