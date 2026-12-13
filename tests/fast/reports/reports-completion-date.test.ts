// Base por data de conclusão: Receita bruta (Visão Geral) e Relatório de Clientes.
// Finalizadas entram pelo mês de conclusão (legado sem completion_date cai em entry_date); em andamento seguem por entrada.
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

const patch = (id: string, p: Record<string, unknown>) => Object.assign(fake.tables.service_orders!.find(o => o.id === id)!, p)

beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('Visão Geral: Receita bruta por data de conclusão', () => {
  it('sem completion_date (legado) usa entry_date: números atuais não mudam e as OS são contadas', async () => {
    const { overview } = await getData('overview')
    expect(overview.grossRevenue).toBe(2950)
    expect(overview.totalOrders).toBe(6)
    expect(overview.breakdown.costs.completedWithoutCompletionDate).toBe(6)
  })
  it('OS aberta em março e concluída em abril sai de março', async () => {
    patch('A', { completion_date: '2026-04-02' }) // entrada 05/03, R$ 1.000
    const { overview } = await getData('overview')
    expect(overview.grossRevenue).toBe(1950)
    expect(overview.totalOrders).toBe(5)
    expect(overview.breakdown.costs.completedWithoutCompletionDate).toBe(5)
  })
  it('OS de fevereiro concluída em março entra em março, no dia da conclusão (gráfico diário)', async () => {
    patch('G', { completion_date: '2026-03-03' }) // entrada 28/02, R$ 700
    const { overview } = await getData('overview')
    expect(overview.grossRevenue).toBe(3650)
    const day3 = overview.chartData.find((p: { name: string }) => p.name.startsWith('03'))
    expect(day3.revenue).toBe(700)
  })
  it('OS em andamento continua por data de entrada; recebidos das OS seguem a mesma população', async () => {
    patch('F', { completion_date: '2026-05-01' }) // em andamento: completion_date ignorada
    patch('A', { completion_date: '2026-04-02' })
    const { overview } = await getData('overview')
    expect(overview.estimatedRevenue).toBe(400)
    expect(overview.payments.receivedCompleted + overview.payments.pendingCompleted).toBe(overview.grossRevenue)
    expect(overview.payments.advancesInProgress).toBe(100)
  })
})

describe('Relatório de Clientes: período por data de conclusão', () => {
  const totalSpent = (data: { items: { totalSpent: number }[] }) => data.items.reduce((s, i) => s + i.totalSpent, 0)
  it('legado sem completion_date: total do período não muda', async () => {
    const data = await getData('customers')
    expect(totalSpent(data)).toBe(2950)
  })
  it('OS concluída depois do período sai do total; concluída dentro do período entra', async () => {
    patch('A', { completion_date: '2026-04-02' })
    patch('G', { completion_date: '2026-03-03' })
    const data = await getData('customers')
    expect(totalSpent(data)).toBe(2950 - 1000 + 700)
  })
})
