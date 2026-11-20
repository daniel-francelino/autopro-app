// Fase 0 (matriz 3.8, 3.9, 3.13 sales-items): clientes, itens vendidos e export de itens vendidos.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { getData, callGet, callPost, decodeCsv, brl } from '../../support/reports-test-kit'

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

describe('3.8 customers', () => {
  const byId = (items: any[]) => Object.fromEntries(items.map(i => [i.id, i]))
  it('receita total (concluídas) e estimada (aberta/andamento) por cliente; resumo com ambos', async () => {
    const { items, summary } = await getData('customers')
    const c = byId(items)
    expect(c.c1).toMatchObject({ totalSpent: 1800, estimatedRevenue: 400, totalPaid: 1300, totalPending: 500, totalOrders: 3, estimatedOrders: 1, averageTicket: 600, lastVisit: '2026-03-22' })
    expect(c.c2).toMatchObject({ totalSpent: 750, estimatedRevenue: 0, totalPaid: 350, totalPending: 400, totalOrders: 2, averageTicket: 375, lastVisit: '2026-03-12' })
    expect(c.c3).toMatchObject({ totalSpent: 400, estimatedRevenue: 0, totalPaid: 0, totalPending: 400, totalOrders: 1, averageTicket: 400, lastVisit: '2026-03-08' })
    expect(summary).toEqual({ totalRevenue: 2950, estimatedRevenue: 400, totalActiveClients: 3, totalOrders: 6, estimatedOrders: 1 })
  })
  it('cancelada (D), excluída (H), fora do mês (G), org B e orçamento (E) ficam fora; andamento (F) é só estimada', async () => {
    const { items } = await getData('customers')
    expect(items.map((i: any) => i.id)).not.toContain('cb')
    expect(byId(items).c1.totalOrders).toBe(3) // A, C, J concluídas
    expect(byId(items).c1.estimatedOrders).toBe(1) // F
  })
  it('busca não altera o resumo', async () => {
    const all = await getData('customers')
    const searched = await getData('customers', { searchTerm: 'Cliente 3' })
    expect(searched.items.map((i: any) => i.id)).toEqual(['c3'])
    expect(searched.summary).toEqual(all.summary)
  })
  it('ordena por nº de OS e por receita estimada', async () => {
    const byOrders = await getData('customers', { sortBy: 'totalOrders', sortOrder: 'desc' })
    expect(byOrders.items[0].id).toBe('c1')
    const byEst = await getData('customers', { sortBy: 'estimatedRevenue', sortOrder: 'desc' })
    expect(byEst.items[0].id).toBe('c1')
  })
  it('[ATUAL] starter => 403', async () => {
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callGet('customers')).status).toBe(403)
  })
  it('[ATUAL] selectedClientId da org B não devolve o cliente nem OS', async () => {
    const { selectedCustomerDetail } = await getData('customers', { selectedClientId: 'cb' })
    expect(selectedCustomerDetail.client).toBeUndefined()
    expect(selectedCustomerDetail.orders).toEqual([])
  })
  it('detalhe do cliente: receita total e estimada separadas', async () => {
    const { selectedCustomerDetail: d } = await getData('customers', { selectedClientId: 'c1' })
    expect(d.stats).toMatchObject({ totalSpent: 1800, totalPaid: 1300, totalPending: 500, estimatedRevenue: 400, totalOrders: 3, estimatedOrders: 1, averageTicket: 600 })
  })
  it('[ATUAL] filtro de concluídas exclui F mas hoje o detalhe de c1 usa os mesmos filtros da lista', async () => {
    const { items } = await getData('customers', { orderStatusFilters: DONE })
    expect(byId(items).c1).toMatchObject({ totalSpent: 1800, totalOrders: 3, estimatedRevenue: 0 })
  })
  it('BL-19: c2 pago considera o recebimento parcial de B (350 = K 150 + B 200)', async () => {
    expect(byId((await getData('customers')).items).c2.totalPaid).toBe(350)
  })
  it.todo('BL-25: detalhe do cliente ignora filtros da lista')
})

describe('3.9 sales-items', () => {
  const summary = async (q: Record<string, unknown> = {}) => (await getData('sales-items', { pageSize: 100, ...q })).salesItemsReport.summary
  it('[ATUAL] sem filtro: 7 itens, 5 OS, qtd 8, custo 170, receita 2000 (inclui D e E)', async () => {
    expect(await summary()).toMatchObject({ itemCount: 7, orderCount: 5, totalQuantity: 8, totalCost: 170, totalRevenue: 2000 })
  })
  it('[ATUAL] statusFilters concluídas: 5 itens, 3 OS, qtd 6, custo 170, receita da lista 900', async () => {
    expect(await summary({ statusFilters: DONE })).toMatchObject({ itemCount: 5, orderCount: 3, totalQuantity: 6, totalCost: 170, totalRevenue: 900 })
  })
  it('[ATUAL] costFilters: zeroCost 4 itens (D, E, Mão de obra, Serviço Y); withCost 3', async () => {
    expect((await summary({ costFilters: 'zeroCost' })).itemCount).toBe(4)
    expect((await summary({ costFilters: 'withCost' })).itemCount).toBe(3)
  })
  it('[ATUAL] costSources: item 5, none 2 (itens de D e E), product 0', async () => {
    expect((await summary({ costSources: 'item' })).itemCount).toBe(5)
    expect((await summary({ costSources: 'none' })).itemCount).toBe(2)
    expect((await summary({ costSources: 'product' })).itemCount).toBe(0)
  })
  it('[ATUAL] comissão por item hoje não aparece (r1/r2/r6 => 0 no resumo); caracterização, não regra', async () => {
    expect((await summary()).totalCommissionCost).toBe(0)
  })
  it('[ATUAL] org B fora; starter => 403', async () => {
    const d = await getData('sales-items', { pageSize: 100 })
    expect(JSON.stringify(d)).not.toContain('123456')
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callGet('sales-items')).status).toBe(403)
  })
  it.fails('[FAIL BL-21] item com total 0 vale igual na lista e no export (alvo 850)', async () => {
    expect((await summary({ statusFilters: DONE })).totalRevenue).toBe(850)
  })
  it.todo('BL-26/BL-27: itens de OS cancelada/orçamento sem filtro (decisão PO)')
})

describe('3.13 export-sales-items', () => {
  const exportRevenue = async (body: Record<string, unknown> = {}) => {
    const { rows, footer } = decodeCsv(await callPost('export-sales-items', body))
    return { rows, footer, revenue: rows.reduce((s, r) => s + brl(r[6]), 0) }
  }
  it('[ATUAL] concluídas: 5 linhas e receita 850 (item de total 0 vale 0 no export)', async () => {
    const e = await exportRevenue({ statusFilters: DONE })
    expect(e.rows).toHaveLength(5)
    expect(e.footer['Total de Linhas']).toBe('5')
    expect(e.revenue).toBe(850)
  })
  it.fails('[FAIL BL-21] paridade tela x export de receita (lista 900 x export 850)', async () => {
    const list = (await getData('sales-items', { pageSize: 100, statusFilters: DONE })).salesItemsReport.summary.totalRevenue
    expect((await exportRevenue({ statusFilters: DONE })).revenue).toBe(list)
  })
  it('[ATUAL] pro => 200; org B fora', async () => {
    const r = await callPost('export-sales-items', { statusFilters: DONE })
    expect(r.status).toBe(200)
    expect(decodeCsv(r).text).not.toContain('123456')
  })
  it('[BL-01] starter/sem assinatura => 403 no export', async () => {
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callPost('export-sales-items', { statusFilters: DONE })).status).toBe(403)
  })
  it.todo('BL-08: escape CSV (nome de cliente "=cmd", espaço antes de "=", "\\r", negativos)')
})
