// BL-56: completion_date gravada pelo servidor na primeira entrada em completed/invoiced/delivered.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const SAVE = 'server/api/service-orders/index.post.ts'

function seed(over: Record<string, unknown> = {}) {
  fake = createFakeSupabase({
    organizations: [{ id: 'org-a', commission_release_mode: 'full' }],
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [
      { id: 'a1', code: 'orders.update', deleted_at: null },
      { id: 'a2', code: 'orders.create', deleted_at: null }
    ],
    role_actions: ['a1', 'a2'].map(action_id => ({ role_id: 'r', action_id, is_granted: true })),
    service_orders: [{
      id: 'o1', organization_id: 'org-a', number: 'OS100', status: 'open', entry_date: '2026-03-10', total_amount: 0,
      discount: 0, total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'full',
      commission_manual_adjustments_log: [], responsible_employees: [], items: [], completion_date: null, ...over
    }],
    employees: [], service_order_installments: [], bank_accounts: [], bank_account_statements: [],
    financial_transactions: [], financial_categories: [], employee_financial_records: [],
    service_order_events: [], appointments: []
  })
}

const save = (orderData: Record<string, unknown>, orderId: string | null = 'o1') =>
  callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { ...(orderId ? { orderId } : {}), orderData } }))
const order = () => fake.tables.service_orders!.find(o => o.id === 'o1')!
const today = () => dayKeyBRT(new Date())

beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('BL-56 completion_date', () => {
  it('open -> completed grava o dia BRT de hoje', async () => {
    seed()
    expect((await save({ status: 'completed' })).status).toBe(200)
    expect(order().completion_date).toBe(today())
  })

  it('open -> invoiced direto grava a data', async () => {
    seed()
    await save({ status: 'invoiced' })
    expect(order().completion_date).toBe(today())
  })

  it('open -> delivered direto grava a data', async () => {
    seed()
    await save({ status: 'delivered' })
    expect(order().completion_date).toBe(today())
  })

  it('transicao sem status final nao grava', async () => {
    seed()
    await save({ status: 'in_progress' })
    expect(order().completion_date ?? null).toBeNull()
  })

  it('ja com data: nao regrava em nova entrada em status final', async () => {
    seed({ status: 'in_progress', completion_date: '2026-01-05' })
    await save({ status: 'completed' })
    expect(order().completion_date).toBe('2026-01-05')
  })

  it('recuo de status mantem a data; reentrada nao regrava', async () => {
    seed({ status: 'completed', completion_date: '2026-01-05' })
    await save({ status: 'in_progress' })
    expect(order().completion_date).toBe('2026-01-05')
    await save({ status: 'delivered' })
    expect(order().completion_date).toBe('2026-01-05')
  })

  it('valor enviado pelo cliente e ignorado (com e sem transicao)', async () => {
    seed()
    await save({ status: 'completed', completion_date: '1999-01-01' })
    expect(order().completion_date).toBe(today())
    await save({ completion_date: '1999-01-01', notes: 'x' })
    expect(order().completion_date).toBe(today())
    seed()
    await save({ status: 'in_progress', completion_date: '1999-01-01' })
    expect(order().completion_date ?? null).toBeNull()
  })

  it('criacao com status final grava; sem status final fica nula', async () => {
    seed()
    fake.tables.service_orders!.length = 0
    const r1 = await save({ number: 'OS201', status: 'completed', completion_date: '1999-01-01' }, null)
    const r2 = await save({ number: 'OS202', status: 'open' }, null)
    expect([r1.status, r2.status]).toEqual([200, 200])
    const rows = fake.tables.service_orders!
    expect(rows).toHaveLength(2)
    expect(rows.find(r => r.status === 'completed')!.completion_date).toBe(today())
    expect(rows.find(r => r.status === 'open')!.completion_date ?? null).toBeNull()
  })

  it('I2: update sem transicao nao envia completion_date no payload; transicao envia; ja com data nao envia', async () => {
    const sent = () => fake.writes.filter(w => w.table === 'service_orders' && w.op === 'update').map(w => w.values as Record<string, unknown>)
    seed({ completion_date: '2026-01-05', status: 'completed' })
    await save({ notes: 'x' })
    expect(sent().at(-1)).not.toHaveProperty('completion_date')
    expect(order().completion_date).toBe('2026-01-05')

    seed({ status: 'in_progress', completion_date: '2026-01-05' })
    await save({ status: 'completed' })
    expect(sent().at(-1)).not.toHaveProperty('completion_date')

    seed()
    await save({ notes: 'y' })
    expect(sent().at(-1)).not.toHaveProperty('completion_date')

    seed()
    await save({ status: 'completed' })
    expect(sent().at(-1)).toMatchObject({ completion_date: today() })
  })

  it('historico: mudanca de completion_date aparece em order.fields_changed', async () => {
    seed()
    await save({ status: 'completed' })
    const ev = fake.tables.service_order_events!.find(e => e.event_type === 'order.fields_changed')
    expect(JSON.stringify(ev?.payload)).toContain('completion_date')
  })
})
