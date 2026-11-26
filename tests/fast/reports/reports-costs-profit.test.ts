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
  it('sem filtro: pagas 250; a pagar 249 = despesas 80 + comissões lançadas e não pagas 169 (vigência no período)', async () => {
    expect(await summary()).toMatchObject({
      totalCosts: 499,
      paid: { amount: 250, count: 3 },
      paidCommissions: { amount: 0 },
      pending: { amount: 249 },
      pendingExpenses: { amount: 80, count: 1 },
      pendingCommissions: { amount: 169 },
      paidOutside: { amount: 0, count: 0 }
    })
  })
  it('peças das OS: custo das OS concluídas no período (sem filtros); com filtro de categoria/status/busca não se aplica', async () => {
    const parts = (await summary()).parts
    expect(parts.amount).toBeGreaterThan(0)
    expect(parts.count).toBeGreaterThan(0)
    expect((await summary({ categoryIds: 'cat1' })).parts).toBeNull()
    expect((await summary({ status: 'paid' })).parts).toBeNull()
  })
  it('só despesas: o relatório não traz receita, lucro nem margem', async () => {
    const s = await summary()
    for (const k of ['totalRevenue', 'netProfit', 'profitMargin']) expect(s, k).not.toHaveProperty(k)
  })
  it('status=paid: só as pagas (250), sem comissões pendentes', async () => {
    expect(await summary({ status: 'paid' })).toMatchObject({ totalCosts: 250, paid: { amount: 250 }, pending: { amount: 0 } })
  })
  it('status=pending: só as a pagar (249)', async () => {
    expect(await summary({ status: 'pending' })).toMatchObject({ totalCosts: 249, paid: { amount: 0 }, pending: { amount: 249 } })
  })
  it('[1.4] despesas por grupo: pagas+pendentes somam o total de custos; pendente 80 separada', async () => {
    const { costsReport } = await getData('costs-profit')
    const g = costsReport.expensesByGroup
    const sum = (rows: any[]) => rows.reduce((s, r) => s + r.amount, 0)
    expect(sum(g.paid)).toBe(250)
    expect(sum(g.pending)).toBe(249)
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
    expect(cats['Aluguel'].percentage).toBeCloseTo((230 / 499) * 100, 2)
    expect(cats['Salários'].amount).toBe(60)
    expect(cats['Sem categoria'].amount).toBe(40)
    expect(cats['Comissões'].amount).toBe(169) // comissões lançadas e pendentes (ainda não são despesa)
    expect(costsReport.charts.categories.reduce((s: number, c: any) => s + c.percentage, 0)).toBeCloseTo(100, 6)
  })
  it('categoryIds=cat1: total 230 (pagas 150, a pagar 80)', async () => {
    expect(await summary({ categoryIds: 'cat1' })).toMatchObject({ totalCosts: 230, paid: { amount: 150 }, pending: { amount: 80 } })
  })

  describe('grupos, comissões e data de pagamento', () => {
    const org = 'org-a'
    const tx = (id: string, amount: number, over: Record<string, unknown> = {}) => ({ id, organization_id: org, deleted_at: null, type: 'expense', status: 'paid', amount, due_date: '2026-03-10', category_id: 'cat1', ...over })
    beforeEach(() => {
      const t = fake.tables
      t.financial_categories!.find(c => c.id === 'cat-sal')!.expense_group = 'personnel'
      t.financial_categories!.push({ id: 'cat-inv', organization_id: org, deleted_at: null, name: 'Investimento', type: 'expense', expense_group: 'investment' })
      t.financial_transactions!.push(
        tx('tc1', 100, { category_id: 'cat-sal', due_date: '2026-03-05' }), // comissão paga
        tx('tinv', 500, { category_id: 'cat-inv' }), // fora do resultado
        tx('tp1', 70, { due_date: '2026-02-20', payment_date: '2026-03-03' }), // vence em fev, paga em março
        tx('tp2', 90, { due_date: '2026-03-10', payment_date: '2026-04-02' }) // vence em março, paga em abril
      )
      ;(t.employee_financial_records ??= []).push({ id: 'rc1', organization_id: org, deleted_at: null, record_type: 'commission', financial_transaction_id: 'tc1' })
    })

    it('paga conta pela data de pagamento (e não pelo vencimento)', async () => {
      const { costsReport } = await getData('costs-profit')
      const details = (await getData('costs-profit', { includeCategoryDetails: 'true', selectedCategory: 'cat1' })).costsCategoryDetails
      const ids = details.items.map((i: any) => i.id)
      expect(ids).toContain('tp1')
      expect(ids).not.toContain('tp2')
      expect(costsReport.summary.paidWithoutPaymentDate).toBeGreaterThan(0) // as demais caíram no vencimento
    })

    it('despesas pagas por comportamento: fixas + variáveis + sem classificação = Despesas pagas; sem comissão e sem grupo fora do resultado', async () => {
      const t = fake.tables
      t.financial_categories!.push(
        { id: 'cat-fix', organization_id: org, deleted_at: null, name: 'Aluguel', type: 'expense', expense_group: 'facilities_utilities', expense_behavior: 'fixed' },
        { id: 'cat-var', organization_id: org, deleted_at: null, name: 'Frete', type: 'expense', expense_group: 'operational', expense_behavior: 'variable' }
      )
      t.financial_categories!.find(c => c.id === 'cat-inv')!.expense_behavior = 'fixed' // fora do resultado: não conta
      t.financial_categories!.find(c => c.id === 'cat-sal')!.expense_behavior = 'fixed' // categoria da comissão: a comissão não conta
      t.financial_transactions!.push(tx('tf1', 300, { category_id: 'cat-fix' }), tx('tv1', 40, { category_id: 'cat-var' }), tx('tv2', 10, { category_id: 'cat-var' }))
      const s = (await getData('costs-profit')).costsReport.summary
      expect(s.paidByBehavior.fixed).toEqual({ amount: 300 + 60, count: 2 }) // aluguel + salário não ligado a comissão (60)
      expect(s.paidByBehavior.variable).toEqual({ amount: 50, count: 2 })
      const sum = s.paidByBehavior.fixed.amount + s.paidByBehavior.variable.amount + s.paidByBehavior.unclassified.amount
      expect(sum).toBe(s.paidExpenses.amount)
      expect(s.paidByBehavior.fixed.amount).not.toBeGreaterThanOrEqual(500) // investimento e comissão (100) fora
    })

    it('o campo da categoria decide o que é custo: aluguel marcado "fora" vai para Outras saídas; investimento marcado "entra" vira custo', async () => {
      const t = fake.tables
      t.financial_categories!.push({ id: 'cat-rent', organization_id: org, deleted_at: null, name: 'Aluguel', type: 'expense', expense_group: 'facilities_utilities', counts_in_result: false })
      t.financial_categories!.find(c => c.id === 'cat-inv')!.counts_in_result = true
      t.financial_transactions!.push(tx('trent', 300, { category_id: 'cat-rent' }))
      const { summary: s, expensesByGroup } = (await getData('costs-profit')).costsReport
      expect(s.paidOutside.amount).toBe(300) // aluguel fora (o investimento de 500 agora entra)
      expect(s.paidExpenses.amount).toBeGreaterThanOrEqual(500)
      expect(expensesByGroup.paid.find((g: any) => g.group === 'facilities_utilities')).toMatchObject({ inResult: false, amount: 300 })
      expect(expensesByGroup.paid.find((g: any) => g.group === 'investment')).toMatchObject({ inResult: true, amount: 500 })
    })

    it('A pagar pela vigência: comissão pendente com vigência fora do período não entra', async () => {
      const t = fake.tables
      t.employee_financial_records!.push(
        { id: 'rv1', organization_id: org, deleted_at: null, record_type: 'commission', status: 'pending', amount: 1000, due_date: '2026-05-10', reference_date: '2026-03-10', financial_transaction_id: null },
        { id: 'rv2', organization_id: org, deleted_at: null, record_type: 'commission', status: 'pending', amount: 500, due_date: null, reference_date: '2026-03-11', financial_transaction_id: null }
      )
      const { summary: s } = (await getData('costs-profit')).costsReport
      expect(s.pendingCommissions.amount).toBe(169 + 500) // rv1 vence em maio (fora); rv2 sem vigência usa a data de referência (março)
    })

    it('despesa de comissão sai de Pessoal e vira "Comissões"; o total não muda', async () => {
      const { costsReport } = await getData('costs-profit')
      const cats = Object.fromEntries(costsReport.charts.categories.map((c: any) => [c.category, c]))
      expect(cats['Comissões']).toMatchObject({ amount: 269, paid: 100, pending: 169, groupLabel: 'Pessoal' })
      expect(cats['Salários'].amount).toBe(60) // só o que não é comissão
      const g = costsReport.expensesByGroup.paid.find((r: any) => r.group === 'commissions')
      expect(g).toMatchObject({ label: 'Comissões', amount: 100, inResult: true })
      expect((await getData('costs-profit')).costsReport.summary.paidCommissions).toMatchObject({ amount: 100, count: 1 })
    })

    it('saída paga fora do custo fica à parte; total lançado = pagas + a pagar + outras saídas pagas', async () => {
      const { summary: s } = (await getData('costs-profit')).costsReport
      expect(s.paidOutside).toMatchObject({ amount: 500, count: 1 })
      expect(s.paid.amount + s.pending.amount + s.paidOutside.amount).toBe(s.totalCosts)
      const inv = (await getData('costs-profit')).costsReport.charts.categories.find((c: any) => c.category === 'Investimento')
      expect(inv).toMatchObject({ inResult: false, groupLabel: 'Investimento' })
    })
  })
  it('[ATUAL] despesa da org B (777) não aparece', async () => {
    const { costsReport } = await getData('costs-profit')
    expect(JSON.stringify(costsReport)).not.toContain('777')
    expect(costsReport.summary.totalCosts).toBe(499)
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
