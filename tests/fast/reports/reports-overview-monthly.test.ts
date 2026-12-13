// Gráfico "Faturamento vs Custo" da Visão Geral: últimos 12 meses (RPC report_overview_monthly, migration 122).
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
const point = (chart: { name: string, revenue: number, cost: number }[], name: string) => chart.find(p => p.name === name)!

beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('overview.monthlyChart (últimos 12 meses)', () => {
  it('traz 12 meses, do mais antigo ao mês corrente, com rótulo mês/ano', async () => {
    const { overview } = await getData('overview')
    const chart = overview.monthlyChart
    expect(chart).toHaveLength(12)
    expect(chart[0].name).toBe('abr/25')
    expect(chart[11].name).toBe('mar/26')
    // Meses sem movimento ficam zerados (não somem do gráfico).
    expect(point(chart, 'jun/25')).toEqual({ name: 'jun/25', revenue: 0, cost: 0 })
  })
  it('o mês corrente fecha com a Receita bruta e o Custo bruto da Visão Geral do mesmo mês', async () => {
    const { overview } = await getData('overview')
    const mar = point(overview.monthlyChart, 'mar/26')
    expect(mar.revenue).toBe(overview.grossRevenue)
    expect(mar.cost).toBe(overview.totalCosts)
  })
  it('independe do período dos filtros', async () => {
    const march = (await getData('overview')).overview.monthlyChart
    const january = (await getData('overview', { dateFrom: '2026-01-01', dateTo: '2026-01-31' })).overview.monthlyChart
    expect(january).toEqual(march)
  })
  it('OS concluída em outro mês vai para o mês da conclusão', async () => {
    patch('A', { completion_date: '2026-02-10' }) // entrada 05/03, R$ 1.000, custo 300
    const { overview } = await getData('overview')
    expect(point(overview.monthlyChart, 'fev/26').revenue).toBe(700 + 1000) // OS G (700, já em fevereiro) + A
    expect(point(overview.monthlyChart, 'mar/26').revenue).toBe(overview.grossRevenue)
  })
  it('despesa pega entra no mês do vencimento; grupo fora do Resultado não entra', async () => {
    const before = point((await getData('overview')).overview.monthlyChart, 'mar/26').cost
    fake.tables.financial_categories!.push({ id: 'g-inv', organization_id: 'org-a', deleted_at: null, name: 'Equipamentos', type: 'expense', expense_group: 'investment' })
    fake.tables.financial_transactions!.push(
      { id: 'tm1', organization_id: 'org-a', deleted_at: null, type: 'expense', amount: 500, status: 'paid', category_id: 'g-inv', due_date: '2026-03-10' },
      { id: 'tm2', organization_id: 'org-a', deleted_at: null, type: 'expense', amount: 70, status: 'paid', category_id: null, due_date: '2026-02-20' },
      { id: 'tm3', organization_id: 'org-a', deleted_at: null, type: 'expense', amount: 90, status: 'pending', category_id: null, due_date: '2026-03-12' }
    )
    const { overview } = await getData('overview')
    expect(point(overview.monthlyChart, 'mar/26').cost).toBe(before) // investimento e pendente não entram
    expect(point(overview.monthlyChart, 'fev/26').cost).toBe(70)
  })
  it('org B não vaza e, se a consulta falhar, o restante da Visão Geral continua com o gráfico vazio', async () => {
    const { overview } = await getData('overview')
    expect(JSON.stringify(overview.monthlyChart)).not.toContain('123456')
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_overview_monthly'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    const failed = (await getData('overview')).overview
    expect(failed.monthlyChart).toEqual([])
    expect(failed.grossRevenue).toBe(2950)
  })
})
