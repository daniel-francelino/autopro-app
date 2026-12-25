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
    expect(summary).toMatchObject({ totalRevenue: 2950, estimatedRevenue: 400, totalActiveClients: 3, totalOrders: 6, estimatedOrders: 1 })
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
  it('detalhe do cliente: histórico completo (ignora o período), receita total e estimada separadas', async () => {
    const { selectedCustomerDetail: d } = await getData('customers', { selectedClientId: 'c1' })
    // Histórico completo do cliente (ignora o período da lista): inclui a OS G de fevereiro (700).
    expect(d.stats).toMatchObject({ totalSpent: 2500, totalPaid: 2000, totalPending: 500, estimatedRevenue: 400, totalOrders: 4, estimatedOrders: 1, averageTicket: 625 })
    expect(d.orders.map((o: any) => o.id)).toContain('G')
  })
  it('[ATUAL] filtro de concluídas exclui F mas hoje o detalhe de c1 usa os mesmos filtros da lista', async () => {
    const { items } = await getData('customers', { orderStatusFilters: DONE })
    expect(byId(items).c1).toMatchObject({ totalSpent: 1800, totalOrders: 3, estimatedRevenue: 0 })
  })
  it('BL-19: c2 pago considera o recebimento parcial de B (350 = K 150 + B 200)', async () => {
    expect(byId((await getData('customers')).items).c2.totalPaid).toBe(350)
  })
  describe('Fatia 4: segmentos, risco, em aberto, comparação e exportação', () => {
    const addClient = (id: string, name: string, orders: Array<{ id: string, date: string, status?: string, amount: number, pay?: string }>) => {
      fake.tables.clients!.push({ id, organization_id: 'org-a', deleted_at: null, name, created_at: '2026-01-01T00:00:00Z' })
      for (const o of orders) {
        fake.tables.service_orders!.push({ id: o.id, organization_id: 'org-a', deleted_at: null, number: o.id, client_id: id, status: o.status ?? 'completed', entry_date: o.date, total_amount: o.amount, payment_status: o.pay ?? 'paid', total_cost_amount: 0, items: [] })
      }
    }
    it('cliente novo (primeira OS no período) vs recorrente; resumo conta cada segmento', async () => {
      addClient('c9', 'Novo 9', [{ id: 'Z9', date: '2026-03-10', amount: 100 }])
      addClient('c8', 'Recorrente 8', [{ id: 'Z8a', date: '2025-10-01', amount: 50 }, { id: 'Z8b', date: '2026-03-11', amount: 70 }])
      const { items, summary } = await getData('customers')
      const c = byId(items)
      expect(c.c9.segment).toBe('new')
      expect(c.c8.segment).toBe('recurring')
      expect(summary.newClients).toBe(items.filter((i: any) => i.segment === 'new').length)
      expect(summary.recurringClients).toBe(items.filter((i: any) => i.segment === 'recurring').length)
    })
    it('clientes inativos: 90+ dias sem OS concluída, fora do período; card inativos ignora o período', async () => {
      addClient('c7', 'Sumido 7', [{ id: 'Z7', date: '2025-10-01', amount: 80 }])
      const periodList = await getData('customers')
      expect(periodList.items.map((i: any) => i.id)).not.toContain('c7')
      expect(periodList.summary.inactiveClients).toBeGreaterThanOrEqual(1)
      const risk = await getData('customers', { focus: 'inactive' })
      expect(risk.items.map((i: any) => i.id)).toContain('c7')
      expect(risk.items.every((i: any) => i.isInactive && i.daysSinceLastVisit >= 90)).toBe(true)
      expect(byId(risk.items).c7.daysSinceLastVisit).toBe(175)
      expect(risk.summary).toEqual(periodList.summary) // card selecionado não muda o resumo
    })
    it('card "Falta receber": filtra a lista e não muda o resumo; resumo traz o detalhe de quem deve', async () => {
      const all = await getData('customers')
      expect(all.summary.pendingClients).toBe(all.items.filter((i: any) => i.totalPending > 0).length)
      expect(all.summary.topPending[0].value).toBe(Math.max(...all.items.map((i: any) => i.totalPending)))
      const pending = await getData('customers', { focus: 'pending' })
      expect(pending.items.length).toBeGreaterThan(0)
      expect(pending.items.every((i: any) => i.totalPending > 0)).toBe(true)
      expect(pending.items.map((i: any) => i.id)).not.toContain(all.items.find((i: any) => i.totalPending === 0)?.id ?? '__none__')
      expect(pending.summary).toEqual(all.summary)
    })
    it('card "Novos clientes": lista só os novos; resumo traz a receita de novos x recorrentes', async () => {
      addClient('c9', 'Novo 9', [{ id: 'Z9', date: '2026-03-10', amount: 100 }])
      const all = await getData('customers')
      const news = await getData('customers', { focus: 'new' })
      expect(news.items.map((i: any) => i.id)).toContain('c9')
      expect(news.items.every((i: any) => i.segment === 'new')).toBe(true)
      expect(news.summary).toEqual(all.summary)
      expect(all.summary.newClientsRevenue).toBe(news.items.reduce((s: number, i: any) => s + i.totalSpent, 0))
    })
    it('card "Top 10": lista os 10 maiores por receita total; com mais de 10 clientes a concentração é menor que 100', async () => {
      for (let n = 1; n <= 10; n++) addClient(`t${n}`, `Top ${n}`, [{ id: `T${n}`, date: '2026-03-15', amount: 1000 + n }])
      const all = await getData('customers', { pageSize: 100 })
      const top = await getData('customers', { focus: 'top10', pageSize: 100 })
      expect(top.items).toHaveLength(10)
      const ranked = [...all.items].sort((a: any, b: any) => b.totalSpent - a.totalSpent).slice(0, 10).map((i: any) => i.id)
      expect(top.items.map((i: any) => i.id).sort()).toEqual([...ranked].sort())
      expect(all.summary.topTenShare).toBeLessThan(100)
      expect(top.summary).toEqual(all.summary)
    })
    it('comparação: período anterior equivalente (mesmos dias, imediatamente antes) e concentração top 10', async () => {
      const { summary, previousSummary } = await getData('customers')
      expect(previousSummary.period).toEqual({ from: '2026-01-29', to: '2026-02-28' })
      expect(previousSummary.totalRevenue).toBe(700) // OS G (28/02, c1, 700)
      expect(summary.topTenShare).toBe(100) // poucos clientes: top 10 = tudo
      const open = await getData('customers', { dateTo: undefined }, false)
      expect(open.previousSummary).toBeNull() // sem as duas datas não há período anterior
    })
    it('exportação CSV: lista completa com os mesmos filtros; sem paginação', async () => {
      const { header, rows, footer } = decodeCsv(await callPost('export-customers', { focus: '' }))
      expect(header).toEqual(['CLIENTE', 'RECEITA TOTAL', 'TOTAL PAGO', 'EM ABERTO', 'OS', 'TICKET MÉDIO', 'ÚLTIMA VISITA'])
      expect(rows.map(r => r[0])).toEqual(['Cliente 1', 'Cliente 2', 'Cliente 3']) // ordenado por receita total desc
      expect(brl(rows[0]![1])).toBe(1800)
      expect(brl(rows[0]![3])).toBe(500)
      expect(footer['Total de Clientes']).toBe('3')
      expect(JSON.stringify(rows)).not.toContain('123456') // org B fora
    })
    it('exportação respeita a permissão do plano (starter => 403)', async () => {
      fake.tables.subscriptions![0]!.plan_key = 'starter'
      expect((await callPost('export-customers')).status).toBe(403)
    })
  })
  it.todo('BL-25: detalhe do cliente ignora filtros da lista')
})

describe('3.9 sales-items', () => {
  const summary = async (q: Record<string, unknown> = {}) => (await getData('sales-items', { pageSize: 100, scope: 'custom', ...q })).salesItemsReport.summary
  it('[ATUAL] sem filtro: 6 itens, 4 OS, custo 170, receita 1650 (total das OS; inclui D; orçamento E fora)', async () => {
    expect(await summary()).toMatchObject({ itemCount: 6, orderCount: 4, totalCost: 170, totalRevenue: 1650 })
  })
  it('[ATUAL] statusFilters concluídas: 5 itens, 3 OS, qtd 6, custo 170, receita da lista 850 (total da OS rateado nos itens)', async () => {
    expect(await summary({ statusFilters: DONE })).toMatchObject({ itemCount: 5, orderCount: 3, totalQuantity: 6, totalCost: 170, totalRevenue: 850 })
  })
  it('[ATUAL] costFilters: zeroCost 3 itens (D, Mão de obra, Serviço Y); withCost 3', async () => {
    expect((await summary({ costFilters: 'zeroCost' })).itemCount).toBe(3)
    expect((await summary({ costFilters: 'withCost' })).itemCount).toBe(3)
  })
  it('[ATUAL] costSources: item 5, none 1 (item de D; E é orçamento e fica fora), product 0', async () => {
    expect((await summary({ costSources: 'item' })).itemCount).toBe(5)
    expect((await summary({ costSources: 'none' })).itemCount).toBe(1)
    expect((await summary({ costSources: 'product' })).itemCount).toBe(0)
  })
  it('[CORRIGIDO] comissão lançada (r1/r2/r6, sem cancelados) aparece no resumo e fecha com o relatório de Comissões', async () => {
    expect((await summary()).totalCommissionCost).toBe(40)
  })
  it('[ATUAL] org B fora; starter => 403', async () => {
    const d = await getData('sales-items', { pageSize: 100, scope: 'custom' })
    expect(JSON.stringify(d)).not.toContain('123456')
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callGet('sales-items', { scope: 'custom' })).status).toBe(403)
  })
  it('[BL-21 corrigido] item com total 0 vale igual na lista e no export (850)', async () => {
    expect((await summary({ statusFilters: DONE })).totalRevenue).toBe(850)
  })
  it.todo('BL-26/BL-27: itens de OS cancelada/orçamento sem filtro (decisão PO)')
})

describe('3.13 export-sales-items', () => {
  const exportRevenue = async (body: Record<string, unknown> = {}) => {
    const { rows, footer } = decodeCsv(await callPost('export-sales-items', { scope: 'custom', ...body }))
    return { rows, footer, revenue: rows.reduce((s, r) => s + brl(r[6]), 0) }
  }
  it('[ATUAL] concluídas: 5 linhas e receita 850 (item de total 0 vale 0 no export)', async () => {
    const e = await exportRevenue({ statusFilters: DONE })
    expect(e.rows).toHaveLength(5)
    expect(e.footer['Total de Linhas']).toBe('5')
    expect(e.revenue).toBe(850)
  })
  it('[BL-21 corrigido] paridade tela x export de receita (850)', async () => {
    const list = (await getData('sales-items', { pageSize: 100, scope: 'custom', statusFilters: DONE })).salesItemsReport.summary.totalRevenue
    expect((await exportRevenue({ statusFilters: DONE })).revenue).toBe(list)
  })
  it('[ATUAL] pro => 200; org B fora', async () => {
    const r = await callPost('export-sales-items', { scope: 'custom', statusFilters: DONE })
    expect(r.status).toBe(200)
    expect(decodeCsv(r).text).not.toContain('123456')
  })
  it('[BL-01] starter/sem assinatura => 403 no export', async () => {
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callPost('export-sales-items', { statusFilters: DONE })).status).toBe(403)
  })
  it.todo('BL-08: escape CSV (nome de cliente "=cmd", espaço antes de "=", "\\r", negativos)')
})

describe('sales-items: views (scope) completed x custom', () => {
  const list = async (q: Record<string, unknown> = {}) => (await getData('sales-items', { pageSize: 100, viewMode: 'os', ...q })).salesItemsReport
  const orderIdsOf = (r: any) => r.table.items.map((i: any) => i.orderId).sort()
  const exportRows = async (body: Record<string, unknown> = {}) => decodeCsv(await callPost('export-sales-items', body)).rows
  const setOrder = (id: string, patch: Record<string, unknown>) => Object.assign(fake.tables.service_orders!.find(o => o.id === id)!, patch)

  it('padrão (sem scope) = concluída: só finalizadas, ignora statusFilters antigos e exclui cancelada/orçamento/andamento', async () => {
    const base = await list()
    const withStale = await list({ statusFilters: 'cancelled' })
    expect(withStale.summary).toEqual(base.summary)
    const ids = orderIdsOf(base)
    expect(ids).not.toContain('D')
    expect(ids).not.toContain('E')
    expect(ids).not.toContain('F')
    expect(base.table.scope).toBe('completed')
    expect(base.summary).toMatchObject({ orderCount: 3, itemCount: 5 })
  })

  it('concluída usa conclusão com fallback na entrada', async () => {
    setOrder('K', { completion_date: '2026-04-10' }) // entrou em março, concluiu em abril
    setOrder('J', { entry_date: '2026-02-20', completion_date: '2026-03-15' }) // entrou em fevereiro, concluiu em março
    const march = await list()
    expect(orderIdsOf(march)).toEqual(['I', 'J']) // I sem completion_date: cai na entrada
    expect(march.table.items.find((i: any) => i.orderId === 'J').date).toBe('2026-03-15')
    const april = await list({ dateFrom: '2026-04-01', dateTo: '2026-04-30' })
    expect(orderIdsOf(april)).toEqual(['K'])
  })

  it('custom preserva o comportamento atual: entrada, status livre, sem seleção = todos', async () => {
    setOrder('K', { completion_date: '2026-04-10' })
    const all = await list({ scope: 'custom' })
    expect(all.summary).toMatchObject({ itemCount: 6, orderCount: 4 }) // orçamento (E) nunca entra
    expect(orderIdsOf(all)).toEqual(['D', 'I', 'J', 'K']) // data-base = entrada
    const cancelled = await list({ scope: 'custom', statusFilters: 'cancelled' })
    expect(orderIdsOf(cancelled)).toEqual(['D'])
  })

  it('Personalizado: lista de status é fixa (todos os status de OS) e nunca inclui orçamento', async () => {
    const d = await getData('sales-items', { scope: 'custom', pageSize: 1 })
    const values = d.salesItemsReport.filters.availableStatuses.map((status: { value: string }) => status.value)
    expect(values).toEqual(['open', 'in_progress', 'waiting_for_part', 'completed', 'invoiced', 'delivered', 'cancelled'])
    expect(values).not.toContain('estimate')
    // Mesmo pedindo orçamento explicitamente, ele não entra.
    expect(orderIdsOf(await list({ scope: 'custom', statusFilters: 'estimate' }))).toEqual([])
  })

  it('exportação coerente com a tela nas duas views', async () => {
    setOrder('K', { completion_date: '2026-04-10' })
    for (const body of [{}, { scope: 'completed', statusFilters: ['cancelled'] }, { scope: 'custom' }, { scope: 'custom', statusFilters: ['cancelled'] }]) {
      const screen = await list({ ...body, viewMode: 'item' })
      const rows = await exportRows(body)
      expect(rows).toHaveLength(screen.summary.itemCount)
    }
    expect(await exportRows({ scope: 'completed' })).toHaveLength(3) // K saiu do mês (concluída em abril)
    expect(await exportRows({ scope: 'custom' })).toHaveLength(6)
  })
})

describe('sales-items-annual', () => {
  const annual = async (query: Record<string, unknown> = {}) => (await getData('sales-items-annual', { year: '2026', ...query })).salesItemsAnnual
  const yearList = async (query: Record<string, unknown> = {}) => (await getData('sales-items', { dateFrom: '2026-01-01', dateTo: '2026-12-31', ...query })).salesItemsReport.summary

  it.each([{}, { responsibleIds: 'e1' }, { responsibleIds: 'e2' }])('total do ano = lista de 01/01 a 31/12 (%o)', async (filters) => {
    const [a, list] = [await annual(filters), await yearList(filters)]
    expect(a.totals).toMatchObject({ revenue: list.totalRevenue, cost: list.totalCost, commission: list.totalCommissionCost, netGain: list.totalProfit, quantity: list.totalQuantity, orderCount: list.orderCount })
  })

  it('mês pela conclusão em Brasília, com fallback na entrada', async () => {
    const before = await annual()
    // 01/03 02:00 UTC ainda é 28/02 em Brasília.
    fake.tables.service_orders!.find(o => o.id === 'J')!.completion_date = '2026-03-01T02:00:00Z'
    const after = await annual()
    expect(after.months[1].revenue - before.months[1].revenue).toBe(300)
    expect(after.totals.revenue).toBe(before.totals.revenue)
  })

  it('item compartilhado conta uma vez com os dois funcionários; dois filtros de categoria; sem categoria é informado', async () => {
    fake.tables.product_categories!.push(
      { id: 'motor', organization_id: 'org-a', deleted_at: null, name: 'Motor' },
      { id: 'cabecote', organization_id: 'org-a', deleted_at: null, name: 'Cabeçote' }
    )
    fake.tables.service_orders!.push({
      id: 'S1', organization_id: 'org-a', deleted_at: null, number: 'S1', client_id: 'c1', status: 'completed', entry_date: '2026-01-10', total_amount: 600, payment_status: 'paid',
      items: [
        { description: 'Pistão', quantity: 1, total_amount: 100, category_id: 'motor', commissions: [{ employee_id: 'e1', amount: 5 }, { employee_id: 'e2', amount: 5 }] },
        { description: 'Válvula', quantity: 1, total_amount: 200, category_id: 'cabecote' },
        { description: 'Diversos', quantity: 1, total_amount: 300 }
      ]
    })
    const both = await annual({ responsibleIds: 'e1,e2', categoryIds: 'motor' })
    expect(both.months[0]).toMatchObject({ revenue: 100, quantity: 1, orderCount: 1 })
    const two = await annual({ categoryIds: 'motor,cabecote' })
    expect(two.months[0].revenue).toBe(300)
    expect(two.uncategorizedRevenue).toBeGreaterThanOrEqual(300)
    expect((await annual()).uncategorizedRevenue).toBeNull()
  })

  it('org B fora; funcionário excluído com venda aparece como inativo', async () => {
    const before = await annual()
    expect(before.totals.revenue).toBeLessThan(123456)
    expect(before.filters.availableResponsibles.map((r: any) => r.value)).not.toContain('e3')
    fake.tables.employees!.find(e => e.id === 'e1')!.deleted_at = '2026-03-01T00:00:00Z'
    const after = await annual({ responsibleIds: 'e1' })
    expect(after.filters.availableResponsibles.find((r: any) => r.value === 'e1')?.label).toContain('(inativo)')
    expect(after.totals.revenue).toBeGreaterThan(0)
  })

  it('ano inválido => 400; starter => 403', async () => {
    expect((await callGet('sales-items-annual', { year: 'abc' })).status).toBe(400)
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callGet('sales-items-annual')).status).toBe(403)
  })
})
