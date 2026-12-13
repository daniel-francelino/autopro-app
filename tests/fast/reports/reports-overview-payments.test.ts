// Cards "Pagamentos das OS" da Visão Geral (RPC report_overview_payments, migration 120).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { getData } from '../../support/reports-test-kit'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('overview.payments', () => {
  it('recebido e a receber das OS finalizadas fecham com a receita bruta (recebido + a receber = receita bruta)', async () => {
    const { overview } = await getData('overview')
    const p = overview.payments
    expect(p.receivedCompleted + p.pendingCompleted).toBe(overview.grossRevenue)
    expect(p.receivedCompleted).toBe(1650) // A, J, K quitadas + 200 do pagamento parcial de B
    expect(p.pendingCompleted).toBe(1300)
  })
  it('conta OS quitadas, parciais e sem pagamento; soma das três = ordens finalizadas', async () => {
    const { overview } = await getData('overview')
    const p = overview.payments
    expect(p).toMatchObject({ ordersPaid: 3, ordersPartial: 1, ordersUnpaid: 2 })
    expect(p.ordersPaid + p.ordersPartial + p.ordersUnpaid).toBe(overview.totalOrders)
  })
  it('adiantamento em OS em andamento fica à parte e não entra no recebido das finalizadas', async () => {
    const { overview } = await getData('overview')
    expect(overview.payments.advancesInProgress).toBe(100) // entrada de OS F (em andamento)
    expect(overview.payments.advanceOrders).toBe(1)
  })
  it('recebimento acima do total da OS é limitado ao total; estorno (excluído) não conta; org B não vaza', async () => {
    fake.tables.financial_transactions!.push({ id: 'tx-over', organization_id: 'org-a', deleted_at: null, type: 'income', status: 'paid', amount: 5000, due_date: '2026-03-12', service_order_id: 'B' })
    fake.tables.financial_transactions!.push({ id: 'tx-del', organization_id: 'org-a', deleted_at: '2026-03-20T00:00:00Z', type: 'income', status: 'paid', amount: 900, due_date: '2026-03-12', service_order_id: 'C' })
    const { overview } = await getData('overview')
    const p = overview.payments
    expect(p.receivedCompleted + p.pendingCompleted).toBe(overview.grossRevenue) // B limitada ao total: nada vira "crédito"
    expect(p.receivedCompleted).toBe(2050) // B passa a quitada (600 em vez de 200); C excluída não conta
    expect(JSON.stringify(p)).not.toContain('123456')
  })
  it('se a consulta complementar falhar, a Visão Geral continua e payments vem nulo', async () => {
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_overview_payments'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    const { overview } = await getData('overview')
    expect(overview.payments).toBeNull()
    expect(overview.grossRevenue).toBe(2950)
  })
})
