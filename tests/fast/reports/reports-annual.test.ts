// Relatório "Acompanhamento anual" (docs/product/annual-report-spec.md): fórmulas, razão das somas, mês parcial/futuro,
// paridade com a Visão Geral (RPC report_annual_monthly, migration 128, via referência em memória), tenant, permissão e year.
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

const {
  parseAnnualYear, marginPct, deltaVsTarget, monthStatus, buildAnnualMonths, buildAnnualTotals, DEFAULT_TARGET_MARGIN
} = await import('../../../server/utils/report-annual')

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })

const orgB = { organization_id: 'org-b', deleted_at: null }
const exp = (id: string, amount: number, status: string, category_id: string | null, dates: Record<string, string | null>, extra: Record<string, unknown> = {}) =>
  ({ id, ...base, type: 'expense', amount, status, category_id, ...dates, ...extra })
const os = (id: string, status: string, entry: string, completion: string | null, total: number, cost: number, extra: Record<string, unknown> = {}) =>
  order(id, { number: id, status, entry_date: entry, completion_date: completion, total_amount: total, total_cost_amount: cost, items: [], ...extra })

function annualWorld() {
  const w = buildWorld()
  w.service_orders = [
    os('O1', 'completed', '2025-01-20', '2025-01-31', 1000, 400), // último dia de janeiro
    os('O2', 'invoiced', '2025-01-25', '2025-02-01', 500, 100), // primeiro dia de fevereiro
    os('O3', 'delivered', '2025-02-10', null, 200, 50), // legado sem conclusão: cai na entrada
    os('O4', 'in_progress', '2025-01-15', null, 9999, 777), // não entra (em andamento)
    os('O5', 'cancelled', '2025-01-15', '2025-01-16', 8888, 1), // não entra
    os('O6', 'completed', '2025-12-20', '2025-12-31', 300, 30), // último dia do ano
    os('O7', 'completed', '2025-12-30', '2026-01-01', 700, 70), // virada de ano: 2026
    os('O8', 'estimate', '2025-01-10', null, 7777, 1), // orçamento
    os('O9', 'completed', '2025-01-10', '2025-01-11', 6666, 1, { deleted_at: '2025-02-01T00:00:00Z' }), // excluída
    { ...os('OB', 'completed', '2025-01-10', '2025-01-11', 123456, 1), ...orgB }
  ]
  w.employee_financial_records = [
    { id: 'ef1', organization_id: 'org-a', deleted_at: null, employee_id: 'e1', service_order_id: 'O1', record_type: 'commission', amount: 80, status: 'paid', financial_transaction_id: 'e2' },
    { id: 'ef2', organization_id: 'org-a', deleted_at: null, employee_id: 'e1', service_order_id: 'O1', record_type: 'commission', amount: 55, status: 'pending', financial_transaction_id: 'e10' }
  ]
  w.financial_categories = [
    { id: 'g-pers', ...base, name: 'Salários', type: 'expense', expense_group: 'personnel' },
    { id: 'g-rent', ...base, name: 'Aluguel', type: 'expense', expense_group: 'facilities_utilities' },
    { id: 'g-inv', ...base, name: 'Equipamentos', type: 'expense', expense_group: 'investment' }
  ]
  w.financial_transactions = [
    exp('e1', 100, 'paid', 'g-rent', { due_date: '2025-01-20', payment_date: '2025-01-31' }),
    exp('e2', 80, 'paid', 'g-pers', { due_date: '2025-02-10', payment_date: '2025-02-20' }), // comissão de OS de janeiro, paga em fevereiro
    exp('e3', 60, 'paid', 'g-pers', { due_date: '2025-02-05', payment_date: '2025-02-05' }), // salário (sem registro de comissão)
    exp('e4', 500, 'paid', 'g-inv', { due_date: '2025-01-10', payment_date: '2025-01-10' }), // fora do Resultado
    exp('e5', 40, 'pending', 'g-rent', { due_date: '2025-01-20' }), // pendente
    exp('e6', 25, 'paid', 'g-rent', { due_date: '2025-03-01', payment_date: null }), // legado sem pagamento: vencimento
    exp('e7', 15, 'paid', 'g-rent', { due_date: '2025-12-31', payment_date: '2025-12-31' }), // último dia do ano
    { ...exp('e8', 9999, 'paid', 'g-rent', { due_date: '2025-01-10', payment_date: '2025-01-10' }), ...orgB },
    exp('e9', 77, 'cancelled', 'g-rent', { due_date: '2025-01-10' }),
    exp('e10', 55, 'pending', 'g-pers', { due_date: '2025-02-25' }), // comissão pendente: fora do realizado
    exp('e11', 888, 'paid', 'g-rent', { due_date: '2025-01-10', payment_date: '2025-01-10' }, { deleted_at: '2025-02-01T00:00:00Z' }),
    exp('e12', 10, 'paid', null, { due_date: '2026-01-15', payment_date: '2026-01-15' }) // 2026, sem categoria
  ]
  // Receita em andamento do ano (só para a projeção): O4 (9999) já está acima.
  return w
}

beforeEach(() => {
  fake = createFakeSupabase(annualWorld())
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

const annual = async (year: number | string) => (await getData('annual', { year }, false)).annual
const monthOf = (a: any, m: number) => a.months[m - 1]
const overviewOf = async (from: string, to: string) => (await getData('overview', { dateFrom: from, dateTo: to })).overview

describe('fórmulas por mês (spec seção 4)', () => {
  it('Subtotal = Venda − Custo OS − Comissões; Líquido = Subtotal − Despesas; Margem = Líquido ÷ Venda', async () => {
    const a = await annual(2025)
    const jan = monthOf(a, 1)
    // Comissão de 80 = paga das OS concluídas em janeiro (O1), mesmo paga em fevereiro.
    expect(jan).toMatchObject({ status: 'realized', orderCount: 1, revenue: 1000, itemsCost: 400, commissions: 80, paidExpenses: 100, subtotal: 520, netProfit: 420, totalCosts: 580 })
    expect(jan.profitMargin).toBeCloseTo(42, 10)
    const feb = monthOf(a, 2)
    // Fev: O2 (500) + O3 legado (200); sem comissão de OS concluídas em fev; salário 60 em Despesas pagas (a comissão paga em fev sai das Despesas).
    expect(feb).toMatchObject({ orderCount: 2, revenue: 700, itemsCost: 150, commissions: 0, paidExpenses: 60, subtotal: 550, netProfit: 490, ordersWithoutCompletionDate: 1 })
    expect(feb.profitMargin).toBeCloseTo((490 / 700) * 100, 10)
  })
  it('comissão cai no mês da conclusão da OS (não do pagamento); pendente e fora do Resultado não entram', async () => {
    const a = await annual(2025)
    expect(monthOf(a, 1).commissions).toBe(80) // OS O1 concluída em janeiro, comissão paga em fevereiro
    expect(monthOf(a, 2).commissions).toBe(0) // e10 pendente (55) fora
    expect(monthOf(a, 1).paidExpenses).toBe(100) // e4 investimento (500) e e5 pendente (40) fora
  })
  it('legado: OS sem conclusão entra pela entrada e é contada; pagamento sem data cai no vencimento', async () => {
    const a = await annual(2025)
    expect(monthOf(a, 2).ordersWithoutCompletionDate).toBe(1)
    expect(a.totals.ordersWithoutCompletionDate).toBe(1)
    expect(monthOf(a, 3).paidExpenses).toBe(25)
  })
  it('exclusões: em andamento, cancelada, orçamento, excluída e despesa cancelada/excluída não entram', async () => {
    const a = await annual(2025)
    expect(a.totals.revenue).toBe(1000 + 500 + 200 + 300)
    expect(a.totals.orderCount).toBe(4)
  })
  it('fronteiras: último dia do mês/ano fica no mês; primeiro dia do ano seguinte vai para o novo ano', async () => {
    const a = await annual(2025)
    expect(monthOf(a, 1).revenue).toBe(1000) // 31/01
    expect(monthOf(a, 2).revenue).toBe(700) // 01/02 entra em fev
    expect(monthOf(a, 12)).toMatchObject({ revenue: 300, paidExpenses: 15 }) // 31/12
    const b = await annual(2026)
    expect(monthOf(b, 1)).toMatchObject({ revenue: 700, paidExpenses: 10 }) // 01/01/2026
  })
  it('mês sem venda: margem null (sem NaN) e sem acumulado quebrado', async () => {
    const a = await annual(2025)
    expect(monthOf(a, 3)).toMatchObject({ revenue: 0, netProfit: -25, profitMargin: null })
    expect(monthOf(a, 4)).toMatchObject({ revenue: 0, netProfit: 0, profitMargin: null })
    expect(JSON.stringify(a)).not.toContain('NaN')
  })
})

describe('total do ano, acumulado e razão das somas', () => {
  it('cada total = soma dos meses; margem do ano = Σ líquido ÷ Σ venda (não a média das margens)', async () => {
    const a = await annual(2025)
    const sum = (k: string) => a.months.reduce((s: number, m: any) => s + (m[k] ?? 0), 0)
    expect(a.totals).toMatchObject({ revenue: sum('revenue'), itemsCost: sum('itemsCost'), commissions: sum('commissions'), paidExpenses: sum('paidExpenses'), netProfit: sum('netProfit'), subtotal: sum('subtotal') })
    expect(a.totals.netProfit).toBe(1140)
    expect(a.totals.profitMargin).toBeCloseTo((1140 / 2000) * 100, 10)
    const withMargin = a.months.filter((m: any) => m.profitMargin !== null)
    const mean = withMargin.reduce((s: number, m: any) => s + m.profitMargin, 0) / withMargin.length
    expect(Math.abs(a.totals.profitMargin - mean)).toBeGreaterThan(1) // a média simples divergiria
  })
  it('acumulado até m = Visão Geral de 01/01 até o fim de m (razão das somas)', async () => {
    const a = await annual(2025)
    for (const [m, last] of [[1, '31'], [2, '28'], [3, '31']] as const) {
      const ov = await overviewOf('2025-01-01', `2025-${String(m).padStart(2, '0')}-${last}`)
      const acc = monthOf(a, m).accumulated
      expect(acc.revenue).toBe(ov.grossRevenue)
      expect(acc.netProfit).toBe(ov.netProfit)
      if (ov.grossRevenue > 0) expect(acc.profitMargin).toBeCloseTo(ov.profitMargin, 10)
    }
  })
  it('totais vazios: margem null quando a venda é 0', () => {
    const months = buildAnnualMonths(2025, {}, '2026-03-25')
    expect(buildAnnualTotals(months)).toMatchObject({ revenue: 0, netProfit: 0, profitMargin: null })
  })
})

describe('paridade com a Visão Geral (invariantes)', () => {
  it('mês a mês: venda, Custo OS + Comissões + Despesas = totalCosts, Líquido = netProfit, margem', async () => {
    const a = await annual(2025)
    for (let m = 1; m <= 12; m++) {
      const last = new Date(Date.UTC(2025, m, 0)).getUTCDate()
      const p = String(m).padStart(2, '0')
      const ov = await overviewOf(`2025-${p}-01`, `2025-${p}-${last}`)
      const row = monthOf(a, m)
      expect(row.revenue, `venda m${m}`).toBe(ov.grossRevenue)
      expect(row.itemsCost + row.commissions + row.paidExpenses, `custos m${m}`).toBeCloseTo(ov.totalCosts, 6)
      expect(row.itemsCost, `custo OS m${m}`).toBe(ov.itemsCost)
      expect(row.netProfit, `líquido m${m}`).toBeCloseTo(ov.netProfit, 6)
      expect(row.subtotal - row.paidExpenses, `subtotal-despesas m${m}`).toBeCloseTo(row.netProfit, 6)
      if (ov.grossRevenue > 0) expect(row.profitMargin).toBeCloseTo(ov.profitMargin, 10)
      else expect(row.profitMargin).toBeNull()
    }
  })
  it('Comissões do relatório = comissões pagas das OS concluídas da Visão Geral do mês', async () => {
    for (const [from, to, idx] of [['2025-01-01', '2025-01-31', 0], ['2025-02-01', '2025-02-28', 1]] as const) {
      const ov = await overviewOf(from, to)
      expect((await annual(2025)).months[idx].commissions).toBe(ov.breakdown.costs.commissionsPaid)
    }
  })
  it('cards do ano (period) = Visão Geral 01/01-31/12 e = Σ da tabela', async () => {
    const a = await annual(2025)
    const ov = await overviewOf('2025-01-01', '2025-12-31')
    expect(a.period).toMatchObject({ month: '2025', from: '2025-01-01', to: '2025-12-31', status: 'realized' })
    expect(a.period.projected.revenue).toBeCloseTo(ov.projectedRevenue, 6)
    expect(a.period.projected.profit).toBeCloseTo(ov.projectedProfit, 6)
    expect(a.period.forecast.expenses).toBeCloseTo(ov.breakdown.costs.pendingExpenses, 6)
    expect(a.period.forecast.revenue).toBe(9999)
    expect(a.period.realized.revenue).toBe(a.totals.revenue)
    expect(a.period.realized.commissions).toBe(a.totals.commissions)
    expect(a.period.realized.expenses).toBe(a.totals.paidExpenses)
    expect(a.period.realized.netProfit).toBeCloseTo(a.totals.netProfit, 6)
    expect(a.totals.netProfit).toBeCloseTo(ov.netProfit, 6)
  })
  it('a resposta não traz mais projeção nem previsto do mês corrente (agora em period)', async () => {
    const a = await annual(2025)
    expect(a.projection).toBeUndefined()
    expect(a.currentMonthForecast).toBeUndefined()
  })
})

describe('mês parcial, futuro e ano', () => {
  it('ano anterior: tudo realizado; ano corrente: mês corrente parcial, seguintes futuros com null', async () => {
    const prev = await annual(2025)
    expect(prev.months.every((m: any) => m.status === 'realized')).toBe(true)
    expect(prev.currentMonth).toBeNull()
    const cur = await annual(2026)
    expect(cur.currentMonth).toBe(3)
    expect(cur.asOf).toBe('2026-03-25')
    expect(cur.months.map((m: any) => m.status)).toEqual(['realized', 'realized', 'partial', ...Array(9).fill('future')])
    const apr = monthOf(cur, 4)
    expect(apr).toMatchObject({ revenue: null, itemsCost: null, commissions: null, paidExpenses: null, netProfit: null, profitMargin: null, accumulated: null })
  })
  it('meses futuros não somam nos totais; mês parcial soma', async () => {
    fake.tables.service_orders!.push(os('P1', 'completed', '2026-03-10', '2026-03-10', 400, 100), os('P2', 'completed', '2026-04-10', '2026-04-10', 999, 1))
    const cur = await annual(2026)
    expect(monthOf(cur, 3).revenue).toBe(400)
    expect(cur.totals.revenue).toBe(700 + 400) // jan + mar; abril (futuro) não entra
  })
  it('ano futuro: 12 meses futuros, totais zerados e sem dados', async () => {
    const f = await annual(2027)
    expect(f.months.every((m: any) => m.status === 'future')).toBe(true)
    expect(f.totals).toMatchObject({ revenue: 0, netProfit: 0, profitMargin: null })
    expect(f.hasData).toBe(false)
  })
  it('ano sem OS nem despesas pagas: hasData false (vazio, não erro)', async () => {
    expect((await annual(2020)).hasData).toBe(false)
    expect((await annual(2025)).hasData).toBe(true)
  })
  it('sem year usa o ano corrente (BRT)', async () => {
    const d = (await getData('annual', {}, false)).annual
    expect(d.year).toBe(2026)
    expect(d.target).toBe(DEFAULT_TARGET_MARGIN)
  })
})

describe('funções puras', () => {
  it('monthStatus', () => {
    expect(monthStatus(2025, 12, '2026-01-01')).toBe('realized')
    expect(monthStatus(2026, 1, '2026-01-01')).toBe('partial')
    expect(monthStatus(2026, 2, '2026-01-31')).toBe('future')
    expect(monthStatus(2027, 1, '2026-12-31')).toBe('future')
  })
  it('marginPct e deltaVsTarget (pp, null-safe)', () => {
    expect(marginPct(35, 100)).toBe(35)
    expect(marginPct(10, 0)).toBeNull()
    expect(marginPct(-5, 0)).toBeNull()
    expect(deltaVsTarget(30, 35)).toBe(-5)
    expect(deltaVsTarget(40.5, 35)).toBe(5.5)
    expect(deltaVsTarget(null, 35)).toBeNull()
  })
})

describe('validação de year (AC-09.4)', () => {
  it.each(['abc', '2026.5', '1999', '2101', '-2026', '20260', '0x7EA', ''.padEnd(1, ' ')])('year=%j => 400', async (y) => {
    const r = await callGet('annual', { year: y })
    expect(r.status).toBe(400)
  })
  it('limites 2000 e 2100 são aceitos; parseAnnualYear aceita número', () => {
    expect(parseAnnualYear('2000', 2026)).toBe(2000)
    expect(parseAnnualYear(2100, 2026)).toBe(2100)
    expect(() => parseAnnualYear(['2026', '2025'], 2026)).toThrow()
    expect(() => parseAnnualYear(Number.NaN, 2026)).toThrow()
  })
})

describe('permissão e tenant (US-09)', () => {
  it('sem autenticação => 401', async () => {
    const r = await callHandler(GET('annual'), fakeEvent({ cookies: {}, query: { year: 2025 } }))
    expect(r.status).toBe(401)
  })
  it('sem reports.profit => 403 e nenhum dado', async () => {
    fake.tables.role_actions = []
    const r = await callGet('annual', { year: 2025 })
    expect(r.status).toBe(403)
    expect(JSON.stringify(r.body ?? '')).not.toContain('months')
  })
  it('org B não vaza (venda 123456 e despesa 9999 ficam de fora)', async () => {
    const a = await annual(2025)
    expect(JSON.stringify(a)).not.toContain('123456')
    expect(a.totals.revenue).toBe(2000)
    expect(monthOf(a, 1).paidExpenses).toBe(100)
  })
  it('falha da RPC mensal => 500 (nunca zeros falsos)', async () => {
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_annual_monthly'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    const r = await callGet('annual', { year: 2025 })
    expect(r.status).toBe(500)
  })
})
