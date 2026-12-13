// V7 (servidor): PATCH /api/reports/commissions/:id/due-date — edição manual da vigência.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const FILE = 'server/api/reports/commissions/[id]/due-date.patch.ts'
const org = (organization_id: string) => ({ organization_id, deleted_at: null })

function seed(granted = true) {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'financial.update', deleted_at: null }],
    role_actions: granted ? [{ role_id: 'r', action_id: 'a1', is_granted: true }] : [],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05', due_date: '2026-04-05', payment_date: null },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', due_date: '2026-04-05', payment_date: '2026-03-20T15:00:00.000Z' },
      { id: 'cm-null', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 10, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-07', due_date: null },
      { id: 'cm-canc', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 10, status: 'cancelled', service_order_id: 'o1', reference_date: '2026-03-07', due_date: '2026-04-05' },
      { id: 'cm-del', organization_id: 'org-a', deleted_at: '2026-03-30T00:00:00Z', employee_id: 'e1', record_type: 'commission', amount: 10, status: 'pending', service_order_id: 'o1', due_date: '2026-04-05' },
      { id: 'bn1', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 15, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06', due_date: null },
      { id: 'cm-b', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 70, status: 'pending', reference_date: '2026-03-05', due_date: '2026-04-05' }
    ],
    service_orders: [], service_order_installments: [], service_order_events: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const patch = (id: string, body: unknown) => callHandler(FILE, fakeEvent({ method: 'PATCH', cookies: { 'sb-access-token': 'tok' }, params: { id }, body }))
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)!
const recWrites = () => fake.writes.filter(w => w.table === 'employee_financial_records')

describe('PATCH due-date da comissão', () => {
  it.each(['cm1', 'cm-paid', 'cm-null'])('sucesso em %s: grava vigência e updated_by; devolve { id, due_date, updated_at }', async (id) => {
    const r = await patch(id, { dueDate: '2026-12-15' })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ id, due_date: '2026-12-15' })
    expect(r.body.data).toHaveProperty('updated_at')
    expect(rec(id).due_date).toBe('2026-12-15')
    expect(rec(id).updated_by).toBe('a@a.com')
  })

  it('não altera payment_date, status, amount nem reference_date (pendente e paga)', async () => {
    const before = structuredClone(['cm1', 'cm-paid'].map(rec))
    await patch('cm1', { dueDate: '2026-12-15' })
    await patch('cm-paid', { dueDate: '2026-12-15' })
    for (const b of before) {
      const a = rec(String(b.id))
      expect({ p: a.payment_date, s: a.status, m: a.amount, r: a.reference_date }).toEqual({ p: b.payment_date, s: b.status, m: b.amount, r: b.reference_date })
    }
  })

  it('registra evento na OS com data anterior e nova', async () => {
    await patch('cm1', { dueDate: '2026-12-15' })
    const ev = fake.tables.service_order_events!
    expect(ev).toHaveLength(1)
    expect(ev[0]).toMatchObject({ service_order_id: 'o1', event_type: 'commission.entry_edited', organization_id: 'org-a' })
    expect(JSON.stringify(ev[0]!.payload)).toContain('"from":"2026-04-05"')
    expect(JSON.stringify(ev[0]!.payload)).toContain('"to":"2026-12-15"')
  })

  it('idempotente: mesma data = 200 sem escrita (nem evento)', async () => {
    const r = await patch('cm1', { dueDate: '2026-04-05' })
    expect(r.status).toBe(200)
    expect(r.body.data).toMatchObject({ id: 'cm1', due_date: '2026-04-05' })
    expect(fake.writes).toHaveLength(0)
  })

  it('escrita filtra por organização, tipo, status e exclusão', async () => {
    await patch('cm1', { dueDate: '2026-12-15' })
    expect(recWrites()[0]!.filters).toEqual(expect.arrayContaining(['organization_id=org-a', 'record_type=commission', 'status!=cancelled', 'deleted_at is null']))
  })

  it.each([
    ['formato errado', '15/12/2026'],
    ['com hora', '2026-12-15T00:00:00Z'],
    ['data impossível', '2026-02-30'],
    ['mês 13', '2026-13-01'],
    ['ano < 2000', '1999-12-31'],
    ['ano > 2100', '2101-01-01'],
    ['número', 20261215],
    ['vazio', ''],
    ['nulo', null]
  ])('400 para %s e nenhuma escrita', async (_l, dueDate) => {
    const r = await patch('cm1', { dueDate })
    expect(r.status).toBe(400)
    expect(fake.writes).toHaveLength(0)
  })

  it('400 sem corpo', async () => {
    expect((await patch('cm1', undefined)).status).toBe(400)
  })

  it('404 para comissão de outra organização e inexistente; sem escrita', async () => {
    expect((await patch('cm-b', { dueDate: '2026-12-15' })).status).toBe(404)
    expect((await patch('nope', { dueDate: '2026-12-15' })).status).toBe(404)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm-b').due_date).toBe('2026-04-05')
  })

  it.each([['cancelada', 'cm-canc'], ['excluída', 'cm-del'], ['bônus', 'bn1']])('409 para %s e nenhuma escrita', async (_l, id) => {
    const r = await patch(id, { dueDate: '2026-12-15' })
    expect(r.status).toBe(409)
    expect(fake.writes).toHaveLength(0)
  })

  it('403 sem a permissão financial.update, sem escrita', async () => {
    seed(false)
    const r = await patch('cm1', { dueDate: '2026-12-15' })
    expect(r.status).toBe(403)
    expect(fake.writes).toHaveLength(0)
  })

  it('coluna due_date ausente: 409 claro, não 500', async () => {
    fake.failNext('employee_financial_records', 'column employee_financial_records.due_date does not exist', { op: 'update' })
    const r = await patch('cm1', { dueDate: '2026-12-15' })
    expect(r.status).toBe(409)
    expect(r.error?.statusMessage).toContain('migration pendente')
  })

  it('outro erro do banco continua 500', async () => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update' })
    expect((await patch('cm1', { dueDate: '2026-12-15' })).status).toBe(500)
  })
})
