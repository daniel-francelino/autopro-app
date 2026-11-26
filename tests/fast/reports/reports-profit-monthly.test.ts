// Relatório de Lucro, aba Mensal (docs/product/profit-report-spec.md): paridade com a Visão Geral e o Anual (T1-T13),
// fórmulas puras, fronteiras de data, exclusões, informativos, mês corrente/futuro, permissão e tenant.
// As RPCs rodam pela referência em memória (NÃO conferida em Postgres real: T14 pendente).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals, callHandler, fakeEvent } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld, order, base } from '../../support/reports-world'
import { getData, callGet, GET } from '../../support/reports-test-kit'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

const { parseProfitMonth, monthBounds, profitMonthStatus, profitMarginPct, buildProfitMonthly } = await import('../../../server/utils/report-profit-monthly')

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })

const orgB = { organization_id: 'org-b', deleted_at: null }
const exp = (id: string, amount: number, status: string, category_id: string | null, dates: Record<string, string | null>, extra: Record<string, unknown> = {}) =>
  ({ id, ...base, type: 'expense', amount, status, category_id, ...dates, ...extra })
const os = (id: string, status: string, entry: string, completion: string | null, total: number, cost: number, extra: Record<string, unknown> = {}) =>
  order(id, { number: id, status, entry_date: entry, completion_date: completion, total_amount: total, total_cost_amount: cost, items: [], ...extra })

function world() {
  const w = buildWorld()
  w.service_orders = [
    os('O1', 'completed', '2025-01-20', '2025-01-31', 1000, 400, { total_taxes_amount: 50 }),
    os('O2', 'invoiced', '2025-01-25', '2025-02-01', 500, 100),
    os('O3', 'delivered', '2025-02-10', null, 200, 50), // legado sem conclusão
    os('O4', 'in_progress', '2025-01-15', null, 9999, 777), // previsto de jan; pendência anterior em fev
    os('O5', 'cancelled', '2025-01-15', '2025-01-16', 8888, 1),
    os('O8', 'estimate', '2025-01-10', null, 7777, 1),
    os('O9', 'completed', '2025-01-10', '2025-01-11', 6666, 1, { deleted_at: '2025-02-01T00:00:00Z' }),
    os('P1', 'completed', '2026-03-10', '2026-03-10', 400, 100),
    os('P2', 'in_progress', '2026-03-20', null, 300, 120),
    { ...os('OB', 'completed', '2025-01-10', '2025-01-11', 123456, 1), ...orgB }
  ]
  w.employee_financial_records = [
    { id: 'ef1', organization_id: 'org-a', deleted_at: null, employee_id: 'e1', service_order_id: 'O1', record_type: 'commission', amount: 80, status: 'paid', financial_transaction_id: 'e2' }
  ]
  w.financial_categories = [
    { id: 'g-pers', ...base, name: 'Salários', type: 'expense', expense_group: 'personnel', expense_behavior: 'variable' },
    { id: 'g-rent', ...base, name: 'Aluguel', type: 'expense', expense_group: 'facilities_utilities', expense_behavior: 'fixed' },
    { id: 'g-inv', ...base, name: 'Equipamentos', type: 'expense', expense_group: 'investment', expense_behavior: 'fixed' }
  ]
  w.financial_transactions = [
    exp('e1', 100, 'paid', 'g-rent', { due_date: '2025-01-20', payment_date: '2025-01-31' }),
    exp('e2', 80, 'paid', 'g-pers', { due_date: '2025-02-10', payment_date: '2025-02-20' }), // comissão paga
    exp('e3', 60, 'paid', 'g-pers', { due_date: '2025-02-05', payment_date: '2025-02-05' }), // salário
    exp('e4', 500, 'paid', 'g-inv', { due_date: '2025-01-10', payment_date: '2025-01-10' }), // fora do Resultado
    exp('e5', 40, 'pending', 'g-rent', { due_date: '2025-01-20' }),
    exp('e6', 25, 'paid', 'g-rent', { due_date: '2025-03-01', payment_date: null }), // legado sem pagamento
    exp('e7', 300, 'pending', 'g-inv', { due_date: '2025-01-25' }), // pendente fora do Resultado
    { ...exp('e8', 9999, 'paid', 'g-rent', { due_date: '2025-01-10', payment_date: '2025-01-10' }), ...orgB },
    exp('e9', 77, 'cancelled', 'g-rent', { due_date: '2025-01-10' }),
    exp('e11', 888, 'paid', 'g-rent', { due_date: '2025-01-10', payment_date: '2025-01-10' }, { deleted_at: '2025-02-01T00:00:00Z' }),
    exp('e12', 70, 'paid', 'g-rent', { due_date: '2026-03-05', payment_date: '2026-03-05' }),
    exp('e13', 30, 'pending', 'g-rent', { due_date: '2026-03-28' }),
    exp('e14', 15, 'pending', 'g-rent', { due_date: '2026-04-10' }), // abril/2026 (futuro)
    exp('e15', 45, 'paid', null, { due_date: '2025-05-10', payment_date: '2025-05-10' }) // sem categoria: sem classificação
  ]
  return w
}

beforeEach(() => {
  fake = createFakeSupabase(world())
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

const monthly = async (month?: string) => (await getData('profit-monthly', month ? { month } : {}, false)).monthly
const overviewOf = async (from: string, to: string) => (await getData('overview', { dateFrom: from, dateTo: to })).overview
const lastDay = (m: string) => monthBounds(m).to

// A comissão (Mensal e Visão Geral) é a paga das OS concluídas no período (competência da OS), não a do mês do pagamento.
// No mundo do teste, a O1 (concluída em 31/01) tem comissão paga em 20/02: conta em janeiro nas duas telas.
describe('paridade com a Visão Geral (T1, T3)', () => {
  it.each(['2025-01', '2025-02', '2025-03', '2025-04', '2026-03'])('mês %s: receita, custos, lucro e projetado = Visão Geral (mesma regra de comissão)', async (m) => {
    const mo = await monthly(m)
    const ov = await overviewOf(`${m}-01`, lastDay(m))
    expect(mo.realized.revenue).toBe(ov.grossRevenue)
    expect(mo.realized.netProfit).toBeCloseTo(ov.netProfit, 6)
    expect(mo.realized.itemsCost + mo.realized.commissions + mo.realized.expenses).toBeCloseTo(ov.totalCosts, 6)
    expect(mo.forecast.totalCosts).toBeCloseTo(ov.estimatedCosts, 6)
    expect(mo.forecast.itemsCost + mo.forecast.commissions + mo.forecast.expenses).toBeCloseTo(ov.estimatedCosts, 6)
    expect(mo.projected.profit).toBeCloseTo(ov.projectedProfit, 6)
    expect(mo.projected.revenue).toBeCloseTo(ov.projectedRevenue, 6)
    if (ov.grossRevenue > 0) expect(mo.realized.margin).toBeCloseTo(ov.profitMargin, 10)
    if (ov.projectedRevenue > 0) expect(mo.projected.margin).toBeCloseTo(ov.projectedProfitMargin, 10)
  })
  it('Σ 12 meses do Mensal = totais do Anual (T2)', async () => {
    const a = (await getData('annual', { year: 2025 }, false)).annual
    const sums = { revenue: 0, itemsCost: 0, commissions: 0, expenses: 0, netProfit: 0 }
    for (let i = 1; i <= 12; i++) {
      const r = (await monthly(`2025-${String(i).padStart(2, '0')}`)).realized
      sums.revenue += r.revenue
      sums.itemsCost += r.itemsCost
      sums.commissions += r.commissions
      sums.expenses += r.expenses
      sums.netProfit += r.netProfit
    }
    expect(sums.revenue).toBeCloseTo(a.totals.revenue, 6)
    expect(sums.itemsCost).toBeCloseTo(a.totals.itemsCost, 6)
    expect(sums.commissions).toBeCloseTo(a.totals.commissions, 6)
    expect(sums.expenses).toBeCloseTo(a.totals.paidExpenses, 6)
    expect(sums.netProfit).toBeCloseTo(a.totals.netProfit, 6)
  })
  it('"Líquido" do Anual por mês = lucro realizado do Mensal, exceto onde a comissão cruza meses (AC-Y1.1)', async () => {
    const a = (await getData('annual', { year: 2025 }, false)).annual
    for (let i = 3; i <= 12; i++) {
      expect(a.months[i - 1].netProfit).toBeCloseTo((await monthly(`2025-${String(i).padStart(2, '0')}`)).realized.netProfit, 6)
    }
  })
})

describe('composição e exclusões (T4, T7)', () => {
  it('comissão paga em fev aparece uma vez, no mês da conclusão da OS (jan/2025), e some de Despesas', async () => {
    const jan = await monthly('2025-01')
    expect(jan.realized.commissions).toBe(80)
    expect(jan.realized.expenses).toBe(100)
    const f = await monthly('2025-02')
    expect(f.realized.commissions).toBe(0)
    expect(f.realized.expenses).toBe(60)
    expect(f.groups.paid.some((g: any) => g.group === 'commissions')).toBe(false)
    expect(f.groups.paid.reduce((s: number, g: any) => s + g.amount, 0)).toBe(f.realized.expenses)
  })
  it('despesas por comportamento: fixas x variáveis x sem classificação; sem comissão e sem grupo fora do resultado', async () => {
    const jan = await monthly('2025-01')
    // e1 (aluguel, fixa) entra; e4 (investimento marcado fixa) fica fora do resultado; e2 (comissão) não entra em nenhum.
    expect(jan.realized.expensesByBehavior).toEqual({ fixed: { count: 1, amount: 100 }, variable: { count: 0, amount: 0 }, unclassified: { count: 0, amount: 0 } })
    const fev = await monthly('2025-02')
    expect(fev.realized.expensesByBehavior).toMatchObject({ fixed: { amount: 0 }, variable: { count: 1, amount: 60 } }) // e3 salário; e2 é comissão
    expect((await monthly('2025-05')).realized.expensesByBehavior.unclassified).toEqual({ count: 1, amount: 45 })
  })
  it('grupos por comportamento: pagas e a pagar fecham com os grupos já exibidos, em todos os meses e no ano', async () => {
    const sumRows = (rows: any[]) => rows.reduce((s, r) => s + r.amount, 0)
    for (const m of ['2025-01', '2025-02', '2025-03', '2025-05']) {
      const r = await monthly(m)
      const g = r.groupsByBehavior
      const paid = sumRows(g.fixed.paid) + sumRows(g.variable.paid) + sumRows(g.unclassified.paid)
      const pending = sumRows(g.fixed.pending) + sumRows(g.variable.pending) + sumRows(g.unclassified.pending)
      expect(paid).toBeCloseTo(r.realized.expenses, 6)
      expect(pending).toBeCloseTo(sumRows(r.groups.pending), 6)
      const b = r.realized.expensesByBehavior
      expect(b.fixed.amount + b.variable.amount + b.unclassified.amount).toBeCloseTo(r.realized.expenses, 6)
    }
    const year = (await getData('annual', { year: 2025 }, false)).annual.period
    const y = year.realized.expensesByBehavior
    expect(y.fixed.amount + y.variable.amount + y.unclassified.amount).toBeCloseTo(year.realized.expenses, 6)
  })
  it('Anual: colunas Despesas fixas e variáveis por mês; fixas + variáveis = despesas pagas; futuro e total', async () => {
    const a = (await getData('annual', { year: 2025 }, false)).annual
    const jan = a.months[0]
    const fev = a.months[1]
    expect(jan).toMatchObject({ fixedExpenses: 100, variableExpenses: 0, paidExpenses: 100 }) // e1 aluguel (fixa)
    expect(fev).toMatchObject({ fixedExpenses: 0, variableExpenses: 60, paidExpenses: 60 }) // e3 salário (variável); e2 é comissão
    for (const m of a.months.filter((x: any) => x.status !== 'future')) {
      // sem a categoria (e15, maio) a diferença é "sem classificação", fora das duas colunas
      expect(m.fixedExpenses + m.variableExpenses).toBeLessThanOrEqual(m.paidExpenses + 1e-9)
    }
    expect(a.totals.fixedExpenses).toBe(a.months.reduce((s: number, m: any) => s + (m.fixedExpenses ?? 0), 0))
    expect(a.totals.variableExpenses).toBe(a.months.reduce((s: number, m: any) => s + (m.variableExpenses ?? 0), 0))
  })
  it('o campo da categoria manda no lucro: investimento marcado "entra" soma; aluguel marcado "fora" some (Lucro, Visão Geral e Anual iguais)', async () => {
    const jan = await monthly('2025-01')
    expect(jan.realized.expenses).toBe(100) // padrão do grupo: e1 aluguel entra; e4 investimento (500) fora
    const cats = fake.tables.financial_categories!
    cats.find(c => c.id === 'g-inv')!.counts_in_result = true
    cats.find(c => c.id === 'g-rent')!.counts_in_result = false
    const jan2 = await monthly('2025-01')
    expect(jan2.realized.expenses).toBe(500) // agora só o investimento entra
    expect(jan2.outsideResult.paid).toBe(100) // e o aluguel vira "fora do lucro"
    const ov = await overviewOf('2025-01-01', '2025-01-31')
    expect(ov.netProfit).toBeCloseTo(jan2.realized.netProfit, 6)
    const annualJan = (await getData('annual', { year: 2025 }, false)).annual.months[0]
    expect(annualJan.paidExpenses).toBe(500)
    expect(annualJan.netProfit).toBeCloseTo(jan2.realized.netProfit, 6)
  })
  it('sem a chave da RPC (migration 134 ausente) a quebra vem null, sem zeros falsos', () => {
    const m = buildProfitMonthly({ month: '2025-01', todayKey: '2026-03-15', agg: {}, estimatedCommissions: null, extras: {}, payments: null } as any)
    expect(m.realized?.expensesByBehavior).toBeNull()
    expect(m.groupsByBehavior).toBeNull()
  })
  it('soma das despesas pendentes por grupo = despesas previstas (AC-M3.2)', async () => {
    const j = await monthly('2025-01')
    expect(j.groups.pending.reduce((s: number, g: any) => s + g.amount, 0)).toBe(j.forecast.expenses)
    expect(j.forecast.expenses).toBe(40) // e7 (investimento) fora do resultado
  })
  it('cancelada, orçamento, excluída, grupo fora do resultado e outra org não alteram o lucro; fora do resultado vira informativo', async () => {
    const j = await monthly('2025-01')
    expect(j.realized).toMatchObject({ revenue: 1000, itemsCost: 400, commissions: 80, expenses: 100, netProfit: 420 })
    expect(JSON.stringify(j)).not.toContain('123456')
    expect(j.outsideResult).toMatchObject({ paid: 500, pending: 300 })
    expect(j.info.orderTaxes).toBe(50) // informativo: o lucro não é reduzido por ele
  })
  it('previsto: custos separados em OS concluídas e OS em andamento fecham com o total', async () => {
    const f = (await monthly('2025-01')).forecast
    expect(f.inProgressOrders.itemsCost).toBe(f.itemsCost)
    expect(f.completedOrders.total + (f.inProgressOrders.pendingCommissions + f.inProgressOrders.unlaunchedCommissions)).toBeCloseTo(f.commissions, 6)
    expect(f.completedOrders.total + f.inProgressOrders.total + f.expenses).toBeCloseTo(f.totalCosts, 6)
  })
  it('previsto: OS em andamento do mês', async () => {
    const j = await monthly('2025-01')
    expect(j.forecast).toMatchObject({ revenue: 9999, itemsCost: 777 })
  })
  it('pendências de meses anteriores não somam no projetado do mês (decisão I)', async () => {
    const f = await monthly('2025-02')
    expect(f.info.previousPendingExpenses).toEqual({ count: 1, amount: 40 }) // e5 (e7 é investimento)
    expect(f.info.previousOpenOrders).toEqual({ count: 1, amount: 9999 }) // O4
    expect(f.forecast.revenue).toBe(0)
    expect(f.projected.profit).toBe(f.realized.netProfit + f.forecast.profit)
  })
})

describe('fronteiras, legado e margem (T5, T6, T8)', () => {
  it('31/01 fica em jan; 01/02 vai para fev; sem data de pagamento cai no vencimento (mar)', async () => {
    expect((await monthly('2025-01')).realized.revenue).toBe(1000)
    const feb = await monthly('2025-02')
    expect(feb.realized.revenue).toBe(700)
    expect(feb.legacy.ordersWithoutCompletionDate).toBe(1)
    const mar = await monthly('2025-03')
    expect(mar.realized.expenses).toBe(25)
    expect(mar.legacy.paidWithoutPaymentDate).toBe(1)
  })
  it('receita 0 => margem null (não 0, não NaN); Visão Geral mantém 0 (registro da divergência)', async () => {
    const mar = await monthly('2025-03')
    expect(mar.realized.margin).toBeNull()
    expect(mar.projected.margin).toBeNull()
    expect(JSON.stringify(mar)).not.toContain('NaN')
    expect((await overviewOf('2025-03-01', '2025-03-31')).profitMargin).toBe(0)
  })
  it('funções puras', () => {
    expect(profitMarginPct(35, 100)).toBe(35)
    expect(profitMarginPct(10, 0)).toBeNull()
    expect(monthBounds('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' })
    expect(profitMonthStatus('2026-02', '2026-03-25')).toBe('realized')
    expect(profitMonthStatus('2026-03', '2026-03-25')).toBe('partial')
    expect(profitMonthStatus('2026-04', '2026-03-25')).toBe('future')
    expect(profitMonthStatus('2027-01', '2026-12-31')).toBe('future')
  })
})

describe('mês corrente e futuro (T9)', () => {
  it('corrente: parcial, previsto até o fim do mês e série diária só até hoje', async () => {
    const m = await monthly()
    expect(m.month).toBe('2026-03')
    expect(m.status).toBe('partial')
    expect(m.asOf).toBe('2026-03-25')
    expect(m.realized.revenue).toBe(400)
    expect(m.forecast).toMatchObject({ revenue: 300, itemsCost: 120, expenses: 30 })
    expect(m.daily.at(-1).day).toBe('2026-03-25')
    expect(m.daily.at(-1)).toMatchObject({ accRevenue: m.realized.revenue, accCost: m.realized.totalCosts })
  })
  it('futuro: realizado null ("—"), previsto só do lançado, sem projetado', async () => {
    const m = await monthly('2026-04')
    expect(m.status).toBe('future')
    expect(m.realized).toBeNull()
    expect(m.projected).toBeNull()
    expect(m.forecast.expenses).toBe(15)
    expect(m.daily).toEqual([])
  })
  it('mês vazio: hasData false (estado vazio, não erro)', async () => {
    expect((await monthly('2024-06')).hasData).toBe(false)
    expect((await monthly('2025-01')).hasData).toBe(true)
  })
  it('Anual: cards do ano usam o mesmo cálculo do Mensal (período 01/01-31/12); ano corrente é parcial, passado é realizado', async () => {
    const a = (await getData('annual', { year: 2026 }, false)).annual
    const m = await monthly('2026-03')
    expect(a.period.status).toBe('partial')
    expect(a.period.realized.revenue).toBe(a.totals.revenue)
    expect(a.period.forecast.revenue).toBeGreaterThanOrEqual(m.forecast.revenue) // o ano inclui o previsto do mês
    expect((await getData('annual', { year: 2025 }, false)).annual.period.status).toBe('realized')
  })
})

describe('recebimentos das OS concluídas', () => {
  it('Recebido + A receber = receita do mês e não alteram o lucro; mês futuro = null', async () => {
    const m = await monthly('2025-01')
    expect(m.payments.received + m.payments.pending).toBeCloseTo(m.realized.revenue, 6)
    expect(m.realized.netProfit).toBe(420)
    expect((await monthly('2026-05')).payments).toBeNull()
  })
})

describe('falha parcial (T13)', () => {
  it('comissões previstas falham: realizado segue, previsto indisponível (null, sem zeros falsos)', () => {
    const m = buildProfitMonthly({ month: '2025-01', todayKey: '2026-03-25', agg: { grossRevenue: 100, itemsCost: 10, paidExpenses: 20, pendingExpenses: 5 }, estimatedCommissions: null, extras: null })
    expect(m.realized).toMatchObject({ revenue: 100, netProfit: 70 })
    expect(m.forecast).toBeNull()
    expect(m.projected).toBeNull()
    expect(m.forecastAvailable).toBe(false)
    expect(m.info).toBeNull()
  })
  it('RPC de extras falha => 500 (a comissão do Realizado depende dela; nunca critério misto)', async () => {
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_profit_monthly_extras'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    expect((await callGet('profit-monthly', { month: '2025-01' })).status).toBe(500)
  })
  it('RPC essencial falha => 500 (nunca zeros falsos)', async () => {
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_overview'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    expect((await callGet('profit-monthly', { month: '2025-01' })).status).toBe(500)
  })
})

describe('validação, permissão e tenant (T11, T12)', () => {
  it.each(['2025-13', '2025-00', '25-01', '2025-1', 'abc', '1999-12', '2101-01', '2025-01-01'])('month=%j => 400', async (m) => {
    expect((await callGet('profit-monthly', { month: m })).status).toBe(400)
  })
  it('parseProfitMonth: ausente = mês corrente; limites aceitos', () => {
    expect(parseProfitMonth(undefined, '2026-03')).toBe('2026-03')
    expect(parseProfitMonth('2000-01', '2026-03')).toBe('2000-01')
    expect(parseProfitMonth('2100-12', '2026-03')).toBe('2100-12')
    expect(() => parseProfitMonth(['2025-01'], '2026-03')).toThrow()
  })
  it('sem autenticação => 401', async () => {
    expect((await callHandler(GET('profit-monthly'), fakeEvent({ cookies: {}, query: { month: '2025-01' } }))).status).toBe(401)
  })
  it('sem reports.profit => 403 e nenhum dado', async () => {
    fake.tables.role_actions = []
    const r = await callGet('profit-monthly', { month: '2025-01' })
    expect(r.status).toBe(403)
    expect(JSON.stringify(r.body ?? '')).not.toContain('realized')
  })
  it('sem valores por funcionário na resposta', async () => {
    expect(JSON.stringify(await monthly('2025-02'))).not.toMatch(/employee/i)
  })
})
