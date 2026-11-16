// F3(a): relatório de devedores. OS com is_installment=true entra com a linha residual (total - soma das linhas ativas).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS } from '../../support/phase3-guard-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const DEBTORS = 'server/api/reports/debtors.get.ts'

function seed(order: Record<string, unknown>, installments: Array<Record<string, unknown>>) {
  fake = createFakeSupabase(guardSeed(['reports.debtors'], {
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    clients: [{ id: 'c1', organization_id: 'org-a', deleted_at: null, name: 'Cliente' }],
    service_orders: [{
      id: 'o1', organization_id: 'org-a', number: 'OS1', client_id: 'c1', status: 'completed', payment_status: 'partial',
      total_amount: 1500, is_installment: true, entry_date: '2099-01-10', deleted_at: null, ...order
    }],
    service_order_installments: installments.map((i, n) => ({ id: `i${n}`, organization_id: 'org-a', service_order_id: 'o1', deleted_at: null, due_date: '2099-01-10', ...i })),
    financial_transactions: []
  }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: USERS.owner.id, email: USERS.owner.email } }, error: null })
}

const run = async () => {
  const r = await callHandler(DEBTORS, fakeEvent({ method: 'GET', cookies, query: { viewMode: 'orders', dateFrom: '2098-01-01', dateTo: '2100-12-31' } }))
  expect(r.status).toBe(200)
  return (r.body as { data: { debtorsReport: { orderItems: Array<{ totalOwed: number, pendingItems: Array<{ type: string, amount: number }> }> } } }).data.debtorsReport.orderItems
}

beforeEach(() => { auth.refreshSession.mockReset() })

describe('devedores: linha residual de OS com plano', () => {
  it('is_installment com só o adiantamento pago e total maior: deve o residual (500), não o total', async () => {
    seed({}, [{ kind: 'down_payment', amount: 1000, status: 'paid' }])
    const items = await run()
    expect(items).toHaveLength(1)
    expect(items[0]!.totalOwed).toBe(500)
    expect(items[0]!.pendingItems.map(i => [i.type, i.amount])).toEqual([['order', 500]])
  })

  it('residual soma com a parcela pendente (500 residual + 300 pendente)', async () => {
    seed({ total_amount: 1800 }, [{ kind: 'down_payment', amount: 1000, status: 'paid' }, { kind: 'installment', installment_number: 2, amount: 300, status: 'pending' }])
    const items = await run()
    expect(items[0]!.totalOwed).toBe(800)
  })

  it('plano cobre o total: sem linha residual', async () => {
    seed({ total_amount: 1000 }, [{ kind: 'down_payment', amount: 1000, status: 'paid' }])
    expect(await run()).toHaveLength(0)
  })

  it('sem plano (is_installment=false): total cheio, como antes', async () => {
    seed({ is_installment: false, payment_status: 'pending' }, [])
    const items = await run()
    expect(items[0]!.totalOwed).toBe(1500)
  })

  // DI-11-04: as linhas ativas são descontadas mesmo sem a flag is_installment.
  it('adiantamento 1000 estornado (linha pendente) com is_installment=false: deve 1000, não 2000', async () => {
    seed({ total_amount: 1000, is_installment: false, payment_status: 'pending' }, [{ kind: 'down_payment', amount: 1000, status: 'pending' }])
    const items = await run()
    expect(items).toHaveLength(1)
    expect(items[0]!.totalOwed).toBe(1000)
    expect(items[0]!.pendingItems.map(i => i.type)).toEqual(['installment'])
  })

  it('adiantamento pago sem plano (is_installment=false): desconta o recebido', async () => {
    seed({ total_amount: 1000, is_installment: false, payment_status: 'partial' }, [{ kind: 'down_payment', amount: 300, status: 'paid' }])
    const items = await run()
    expect(items[0]!.totalOwed).toBe(700)
  })
})
