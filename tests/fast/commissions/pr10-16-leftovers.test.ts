// Pendências da revisão docs/reviews/code/comissoes-pr10-a-pr16.md.
//  F-1 (PR-10): commissionsStale/notificação só quando a edição altera campos que entram no cálculo da comissão
//      (itens: category_id/quantity/total_price/total_amount/unit_price/cost_price/cost_amount; discount; total_taxes_amount;
//      responsible_employees; entry_date — ver service-order-item-commissions.ts e toCommissionOrderItemInput).
//  F-5 (PR-15a): paymentDate/dataPagamento informado e inválido => 400 (vazio/ausente continua = agora).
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

type Row = Record<string, any>
const cookies = { 'sb-access-token': 'tok' }
const SAVE = 'server/api/service-orders/index.post.ts'
const PAY_FILE = 'server/api/reports/commissions/[id]/pay.post.ts'
const BULK_FILE = 'server/api/financial/pay-commissions-bulk.post.ts'
const item = (total: number, extra: Row = {}) => ({ id: 'it1', description: 'Serviço', quantity: 1, unit_price: total, total_price: total, cost_price: 0, ...extra })
const org = (organization_id: string) => ({ organization_id, deleted_at: null })

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [
      { id: 'p-att', user_id: 'u-att', organization_id: 'org-a', role_id: 'r-att', is_owner: false, is_active: true, employee_id: null },
      { id: 'p-admin', user_id: 'u-admin', organization_id: 'org-a', role_id: 'r-admin', is_owner: false, is_active: true, employee_id: null }
    ],
    roles: [
      { id: 'r-att', name: 'atendente', is_system_role: false },
      { id: 'r-admin', name: 'admin', is_system_role: true }
    ],
    actions: [
      { id: 'a-ou', code: 'orders.update', deleted_at: null },
      { id: 'a-fu', code: 'financial.update', deleted_at: null }
    ],
    role_actions: [
      { role_id: 'r-att', action_id: 'a-ou', is_granted: true },
      { role_id: 'r-admin', action_id: 'a-fu', is_granted: true }
    ],
    service_orders: [{
      id: 'o1', organization_id: 'org-a', number: 'OS100', status: 'open', entry_date: '2026-03-10', total_amount: 1000,
      discount: 0, total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'proportional',
      commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }], items: [item(1000)]
    }],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    employee_financial_records: [
      { id: 'c1', organization_id: 'org-a', service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', deleted_at: null, reference_date: '2026-03-05' }
    ],
    service_order_events: [],
    notifications: [],
    appointments: [],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    financial_transactions: []
  })
}

const as = (userId: string) => auth.getUser.mockResolvedValue({ data: { user: { id: userId, email: `${userId}@a.com` } }, error: null })
const save = (orderData: Row) => callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId: 'o1', orderData } }))
const notifs = () => fake.tables.notifications ?? []
const stale = (r: { body: unknown }) => (r.body as Row).commissionsStale

beforeEach(() => {
  vi.restoreAllMocks()
  seed()
  as('u-att')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('F-1: commissionsStale só quando a edição afeta o cálculo da comissão', () => {
  it.each([
    ['status', { status: 'in_progress' }],
    ['status completed', { status: 'completed' }],
    ['notes', { notes: 'obs' }],
    ['payment_method', { payment_method: 'pix' }],
    ['NFS-e (campos sem efeito)', { notes: 'nfse emitida', diagnosis: 'x' }],
    ['mesmos itens/desconto/responsáveis reenviados', { items: [item(1000)], discount: 0, total_taxes_amount: 0, responsible_employees: [{ employee_id: 'e1' }], entry_date: '2026-03-10', status: 'completed' }]
  ])('%s: 200, commissionsStale=false e nenhuma notificação', async (_n, data) => {
    const r = await save(data)
    expect(r.status).toBe(200)
    expect(stale(r)).toBe(false)
    expect(notifs()).toHaveLength(0)
  })

  it.each([
    ['itens (valor)', { items: [item(2000)] }],
    ['itens (quantidade)', { items: [item(1000, { quantity: 2 })] }],
    ['itens (categoria)', { items: [item(1000, { category_id: 'cat-x' })] }],
    ['itens (custo)', { items: [item(1000, { cost_price: 300 })] }],
    ['itens (novo item)', { items: [item(1000), item(50, { id: 'it2' })] }],
    ['discount', { discount: 50 }],
    ['impostos (apply_taxes + selected_taxes; total_taxes_amount do cliente é ignorado)', { apply_taxes: true, selected_taxes: [{ tax_id: 't1', name: 'ISS', type: 'percentage', rate: 3 }], total_taxes_amount: 0 }],
    ['responsible_employees', { responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }] }],
    ['entry_date', { entry_date: '2026-04-02' }]
  ])('%s: commissionsStale=true e notifica', async (_n, data) => {
    const r = await save(data)
    expect(r.status).toBe(200)
    expect(stale(r)).toBe(true)
    expect(notifs().length).toBeGreaterThan(0)
  })

  it('edição que muda status E desconto => true', async () => {
    expect(stale(await save({ status: 'completed', discount: 10 }))).toBe(true)
  })

  it('sem comissão liberada continua false mesmo alterando itens', async () => {
    fake.tables.employee_financial_records!.length = 0
    expect(stale(await save({ items: [item(5)] }))).toBeFalsy()
  })
})

describe('F-5: data de pagamento inválida => 400 (nunca "agora" em silêncio)', () => {
  const pay = (body: unknown) => callHandler(PAY_FILE, fakeEvent({ method: 'POST', cookies, params: { id: 'c1' }, body }))
  const rec = () => fake.tables.employee_financial_records!.find(r => r.id === 'c1')!

  it.each(['abc', '2026-13-45', '31/12/2026', 'xx-yy'])('pay individual paymentDate=%s => 400 sem escrita', async (bad) => {
    as('u-admin')
    const r = await pay({ paymentDate: bad })
    expect(r.status).toBe(400)
    expect(String(r.error?.statusMessage ?? r.error?.message ?? '')).toMatch(/data/i)
    expect(rec().status).toBe('pending')
    expect(fake.tables.financial_transactions).toHaveLength(0)
  })

  it.each([undefined, '', '   ', null])('pay individual paymentDate=%j (vazio/ausente) => paga com agora', async (v) => {
    as('u-admin')
    const r = await pay(v === undefined ? {} : { paymentDate: v })
    expect(r.status).toBe(200)
    expect(rec().status).toBe('paid')
  })

  it('pay individual com data válida segue funcionando', async () => {
    as('u-admin')
    expect((await pay({ paymentDate: '2026-03-20' })).status).toBe(200)
  })

  it('bulk dataPagamento inválida => 400 do lote, nada pago', async () => {
    as('u-admin')
    const r = await callHandler(BULK_FILE, fakeEvent({ method: 'POST', cookies, body: { registroIds: ['c1'], dataPagamento: 'abc' } }))
    expect(r.status).toBe(400)
    expect(rec().status).toBe('pending')
    expect(fake.tables.financial_transactions).toHaveLength(0)
  })

  it.each([undefined, '', null])('bulk dataPagamento=%j (vazio/ausente) => paga', async (v) => {
    as('u-admin')
    const r = await callHandler(BULK_FILE, fakeEvent({ method: 'POST', cookies, body: { registroIds: ['c1'], ...(v === undefined ? {} : { dataPagamento: v }) } }))
    expect(r.status).toBe(200)
    expect(rec().status).toBe('paid')
  })
})
