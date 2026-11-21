// Fase 0 (matriz 3.1-3.5): visão geral, lucro pelas OS, fluxo de caixa e costs-profit sobre o mundo estendido.
// Números (D) confirmados na 1ª execução. Marcas: [ATUAL] verde; [FAIL BLxx] it.fails com alvo correto; [TODO] it.todo.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { getData, callGet } from '../../support/reports-test-kit'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

const DONE = ['completed', 'invoiced', 'delivered']

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('3.1 overview (mundo estendido)', () => {
  it('[ATUAL] concluídas = completed+invoiced+delivered (A,B,C,I,J,K); org B não entra', async () => {
    const { overview } = await getData('overview')
    expect(overview).toMatchObject({ grossRevenue: 2950, totalOrders: 6, totalCosts: 250, netProfit: 2700, itemsCost: 570, activeClients: 3, newClients: 2 })
    expect(overview.averageTicket).toBeCloseTo(2950 / 6, 6)
  })
  it('[ATUAL] dashboard = overview no mês corrente', async () => {
    const { callHandler, fakeEvent } = await import('../../support/handler-harness')
    const dash = (await callHandler('server/api/reports/dashboard-stats.get.ts', fakeEvent({ cookies: { 'sb-access-token': 'tok' } }))).body as { grossRevenue: number }
    expect((await getData('overview')).overview.grossRevenue).toBe(dash.grossRevenue)
  })
  it.todo('BL-35: overview/dashboard por fonte única (decisão pendente)')
})

describe('3.2/3.3 lucro pelas OS', () => {
  it('[ATUAL] concluídas: receita 2950, peças 570, comissão 200, lucro 2180, 6 OS; soma por OS = total', async () => {
    const { profitReport } = await getData('profit-by-order', { orderStatus: DONE })
    expect(profitReport.currentData).toMatchObject({ revenue: 2950, partsCost: 570, commissionCost: 200, profit: 2180, orderCount: 6 })
    const byNumber = Object.fromEntries(profitReport.topProfitableOrders.map((o: any) => [o.number, o.profit]))
    expect(byNumber).toMatchObject({ 1: 600, 2: 440, 9: 260, 10: 250, 11: 130 })
    const sum = profitReport.topProfitableOrders.reduce((s: number, o: any) => s + o.profit, 0)
    expect(sum).toBe(profitReport.currentData.profit)
  })
  // BL-18 parcial: cancelada (800) saiu; orçamento e andamento seguem somando (Fase 7 decide o orçamento).
  it('[ATUAL] KF-35: sem filtro de status soma orçamento e andamento, mas não cancelada (3650)', async () => {
    const { profitReport } = await getData('profit-by-order')
    expect(profitReport.currentData.revenue).toBe(3650)
  })
  it('[BL-18] OS cancelada nunca entra, nem com filtro explícito de status cancelled', async () => {
    const { profitReport } = await getData('profit-by-order')
    expect(profitReport.currentData.revenue).toBe(3650)
    const explicit = (await getData('profit-by-order', { orderStatus: 'cancelled' })).profitReport
    expect(explicit.currentData.revenue).toBe(0)
  })
  it.todo('D1: orçamento (estimate) entra ou não no lucro pelas OS sem filtro (decisão PO)')
})

describe('3.4 fluxo de caixa', () => {
  it('[ATUAL] pago: receita 1600, custos 250, lucro 1350; gráfico de 31 dias fecha com o total; sem NaN', async () => {
    const { profitReport } = await getData('profit-cash-flow', { status: 'paid', compareWithPreviousPeriod: 'true' })
    expect(profitReport.currentData).toMatchObject({ revenue: 1600, costs: 250, profit: 1350 })
    const days = profitReport.evolutionData as Array<{ revenue: number, costs: number }>
    expect(days).toHaveLength(31)
    expect(days.reduce((s, d) => s + d.revenue, 0)).toBe(1600)
    expect(days.reduce((s, d) => s + d.costs, 0)).toBe(250)
    expect(JSON.stringify(profitReport)).not.toMatch(/NaN|Infinity/)
  })
  it('[ATUAL] filtro pending: só a despesa t5 (80)', async () => {
    const { profitReport } = await getData('profit-cash-flow', { status: 'pending' })
    expect(profitReport.currentData.costs).toBe(80)
  })
})

describe('3.5 costs-profit', () => {
  const summary = async (q: Record<string, unknown> = {}) => (await getData('costs-profit', q)).costsReport.summary
  it('[ATUAL] sem filtro: custos 330, receita 2950, lucro 2620', async () => {
    expect(await summary()).toMatchObject({ totalCosts: 330, totalRevenue: 2950, netProfit: 2620 })
  })
  it('[D1.4] status=paid: só a despesa filtra (250); receita não muda (2950)', async () => {
    expect(await summary({ status: 'paid' })).toMatchObject({ totalCosts: 250, totalRevenue: 2950, netProfit: 2700 })
  })
  it('[D1.4] status=pending: custos 80; receita segue 2950', async () => {
    expect(await summary({ status: 'pending' })).toMatchObject({ totalCosts: 80, totalRevenue: 2950, netProfit: 2870 })
  })
  it('[1.4] despesas por grupo: pagas+pendentes somam o total de custos; pendente 80 separada', async () => {
    const { costsReport } = await getData('costs-profit')
    const g = costsReport.expensesByGroup
    const sum = (rows: any[]) => rows.reduce((s, r) => s + r.amount, 0)
    expect(sum(g.paid)).toBe(250)
    expect(sum(g.pending)).toBe(80)
    expect(sum(g.paid) + sum(g.pending)).toBe(costsReport.summary.totalCosts)
  })
  it('[0.3] availableCategories respeita o período (fora do período: vazio)', async () => {
    const { costsReport } = await getData('costs-profit', { dateFrom: '2020-01-01', dateTo: '2020-01-31' })
    expect(costsReport.availableCategories).toEqual([])
  })
  it('[ATUAL] categorias: Aluguel 230, Salários 60, Sem categoria 40; soma 100%', async () => {
    const { costsReport } = await getData('costs-profit')
    const cats = Object.fromEntries(costsReport.charts.categories.map((c: any) => [c.category, c]))
    expect(cats['Aluguel'].amount).toBe(230)
    expect(cats['Aluguel'].percentage).toBeCloseTo(69.70, 2)
    expect(cats['Salários'].amount).toBe(60)
    expect(cats['Salários'].percentage).toBeCloseTo(18.18, 2)
    expect(cats['Sem categoria'].amount).toBe(40)
    expect(cats['Sem categoria'].percentage).toBeCloseTo(12.12, 2)
    expect(costsReport.charts.categories.reduce((s: number, c: any) => s + c.percentage, 0)).toBeCloseTo(100, 6)
  })
  it('[ATUAL] categoryIds=cat1: custos 230, lucro 2720 (receita não segue a categoria)', async () => {
    expect(await summary({ categoryIds: 'cat1' })).toMatchObject({ totalCosts: 230, totalRevenue: 2950, netProfit: 2720 })
  })
  it.todo('BL-11: receita acompanha o filtro de categoria (decisão pendente)')
  it('[ATUAL] despesa da org B (777) não aparece', async () => {
    const { costsReport } = await getData('costs-profit')
    expect(JSON.stringify(costsReport)).not.toContain('777')
    expect(costsReport.summary.totalCosts).toBe(330)
  })
  it('[BL-05] payload não traz transactions nem orders', async () => {
    const data = await getData('costs-profit', { includeRawData: 'true' })
    expect(data.transactions).toBeUndefined()
    expect(data.orders).toBeUndefined()
  })
  it('[ATUAL] gate de plano: starter => 403 em costs-profit (a matriz dizia sem gate; o código usa a chave "costs")', async () => {
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callGet('costs-profit')).status).toBe(403)
  })
  it.todo('BL-03: gate dos relatórios de lucro/compras/fornecedores (decisão do security-analyst)')
})
