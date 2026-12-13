// Correcoes da revisao independente da Fase 6: export x KPI (BL-24), overview so com dateTo, 'Sem fornecedor'.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { read } from '../../support/source-scan'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const CODES = ['reports.commissions', 'reports.view']
type Row = Record<string, unknown>
const base = { organization_id: 'org-a', deleted_at: null }

function seed(orders: Row[], records: Row[]) {
  fake = createFakeSupabase({
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'rel', is_system_role: false, organization_id: 'org-a' }],
    actions: CODES.map((code, i) => ({ id: `act-${i}`, code, deleted_at: null })),
    role_actions: CODES.map((_, i) => ({ role_id: 'r', action_id: `act-${i}`, is_granted: true })),
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    clients: [{ id: 'c1', ...base, name: 'Cliente 1', created_at: '2026-10-05T12:00:00Z' }],
    employees: [{ id: 'e1', ...base, name: 'Ana' }, { id: 'e2', ...base, name: 'Bruno' }],
    vehicles: [],
    organizations: [{ id: 'org-a', name: 'Org A' }],
    financial_transactions: [],
    service_orders: orders,
    employee_financial_records: records
  })
}

const order = (id: string, entry_date: string): Row =>
  ({ id, ...base, number: id, client_id: 'c1', status: 'completed', entry_date, total_amount: 100, payment_status: 'paid', payment_method: 'pix', items: [] })
const rec = (id: string, o: Row = {}): Row =>
  ({ id, ...base, employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 10, status: 'pending', reference_date: '2026-10-10', created_at: '2026-10-10T12:00:00Z', payment_date: null, ...o })

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('Pagamento híbrido: export x tela em dateField=payment', () => {
  it('rodape do export = KPI da tela; pago por payment_date, pendente pela conclusão da OS (sem grupo "sem data")', async () => {
    seed([order('A', '2026-10-10'), order('B', '2026-11-03')], [
      rec('rA', { amount: 100, status: 'paid', payment_date: '2026-11-05' }),
      rec('rB', { service_order_id: 'B', amount: 50, employee_id: 'e2', status: 'pending' })
    ])
    const q = { dateFrom: '2026-11-01', dateTo: '2026-11-30', dateField: 'payment' }
    const screen = await callHandler('server/api/reports/commissions.get.ts', fakeEvent({ cookies, query: { ...q, pageSize: 100 } }))
    const summary = (screen.body as { data: { summary: Record<string, any> } }).data.summary
    expect(summary).toMatchObject({ total: 150, paid: 100, pending: 50 })
    expect(summary.pendingWithoutDate).toBeUndefined()

    const r = await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...q, format: 'csv' } }))
    expect(r.status).toBe(200)
    const csv = Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
    expect(csv).toContain('Bruno')
    expect(csv).not.toContain('Pendente sem data')
    const totalLine = csv.split('\n').find(l => l.includes('Total da Comiss')) ?? ''
    expect(totalLine).toMatch(/150,00/)
  })
})

describe('overview: so dateTo anterior ao mes corrente', () => {
  it('nao devolve 400; from padrao = min(inicio do mes, dateTo)', async () => {
    seed([order('A', '2026-10-10'), order('B', '2026-11-03')], [])
    const r = await callHandler('server/api/reports/overview.get.ts', fakeEvent({ cookies, query: { dateTo: '2026-10-20' } }))
    expect(r.status).toBe(200)
  })
})

describe('Sem fornecedor (estatico)', () => {
  it('acao de detalhe desabilitada para isNoSupplier', () => {
    expect(read('app/pages/app/reports/suppliers.vue')).toMatch(/:disabled="Boolean\(row\.original\.isNoSupplier\)"/)
  })
})
