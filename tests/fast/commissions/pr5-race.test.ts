// P5-F1 (docs/reviews/code/comissoes-pr5-pr6.md): entre a leitura das comissões pendentes e o delete físico, um pagamento pode
// concluir. O delete tem de ser condicional (status <> 'paid'); 0 linhas afetadas = 409 com a mesma mensagem do bloqueio,
// sem cancelar/excluir a OS e sem apagar a comissão paga nem mexer no dinheiro.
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

const CANCEL = 'server/api/service-orders/[id]/cancel.post.ts'
const DELETE_OS = 'server/api/service-orders/[id].delete.ts'
const MSG = 'Esta OS possui comissão paga. Estorne a comissão antes de cancelar ou excluir a OS (o estorno exige informar o motivo).'
type Row = Record<string, any>
const org = { organization_id: 'org-a', deleted_at: null }

function seed() {
  const codes = ['orders.cancel', 'orders.delete']
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: codes.map((code, i) => ({ id: `a${i}`, code, deleted_at: null })),
    role_actions: codes.map((_, i) => ({ role_id: 'r', action_id: `a${i}`, is_granted: true })),
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [],
    financial_transactions: [],
    employees: [{ id: 'e1', ...org, name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org, employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm2', ...org, employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' }
    ],
    service_orders: [{ id: 'o1', ...org, number: '100', status: 'open', total_amount: 1000, payment_status: 'pending', commission_release_mode: 'proportional', items: [], responsible_employees: [] }],
    service_order_installments: [],
    service_order_events: []
  })
  // Simula o pagamento concluindo logo depois da PRIMEIRA leitura das comissões (antes do delete).
  const realFrom = fake.client.from.bind(fake.client) as (t: string) => any
  let reads = 0
  ;(fake.client as any).from = (table: string) => {
    const b = realFrom(table)
    if (table !== 'employee_financial_records') return b
    const realThen = b.then.bind(b)
    b.then = (res: any, rej: any) => realThen((v: any) => {
      if (reads === 0 && Array.isArray(v?.data)) {
        reads++
        const cm1 = fake.tables.employee_financial_records!.find(r => r.id === 'cm1')!
        cm1.status = 'paid'
        cm1.payment_date = '2026-03-08'
      }
      return res(v)
    }, rej)
    return b
  }
}

beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const call = (file: string, method: string) => {
  const e = fakeEvent({ method, cookies: { 'sb-access-token': 'tok' }, params: { id: 'o1' }, body: { reason: 'Motivo de teste' } }) as ReturnType<typeof fakeEvent> & { context: Row }
  e.context = { audit: { requestId: 'rid-1', userId: 'u1', actorType: 'user' } }
  return callHandler(file, e)
}

describe('P5-F1: pagamento entre a leitura e o delete', () => {
  it.each([['cancelar', CANCEL, 'POST'], ['excluir', DELETE_OS, 'DELETE']] as const)('%s: 409, comissão paga preservada, OS intacta, sem escrita em dinheiro', async (_l, file, method) => {
    seed()
    const r = await call(file, method)
    expect(r.status).toBe(409)
    expect(r.error?.statusMessage).toBe(MSG)
    const recs = fake.tables.employee_financial_records!
    expect(recs.find(x => x.id === 'cm1')).toMatchObject({ status: 'paid' })
    expect(recs.find(x => x.id === 'cm2')).toBeTruthy()
    const o = fake.tables.service_orders![0]!
    expect(o.status).toBe('open')
    expect(o.deleted_at ?? null).toBeNull()
    expect(fake.writes.filter(w => ['bank_accounts', 'bank_account_statements', 'financial_transactions', 'service_order_installments'].includes(w.table))).toHaveLength(0)
    expect(fake.tables.service_order_events).toHaveLength(0)
    // o delete foi condicional ao status
    const del = fake.writes.find(w => w.table === 'employee_financial_records' && w.op === 'delete')
    expect(del?.filters).toContain('status!=paid')
  })
})
