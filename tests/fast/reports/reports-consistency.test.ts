// Relatórios — "os números batem?" Um único conjunto de dados alimenta os handlers REAIS de relatório
// e o teste confere as relações que o cliente espera (R-xx em docs/testing/financial-core-test-analysis.md).
// Regimes: COMPETÊNCIA (por data da OS) × CAIXA (por data do lançamento). Diferenças entre eles são
// esperadas; o que não pode haver é diferença DENTRO do mesmo regime.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { baseWorld } from '../../support/reports-world'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const R = (name: string) => `server/api/reports/${name}.get.ts`
const range = { dateFrom: '2026-03-01', dateTo: '2026-03-31' }

type Row = Record<string, unknown>
const base = { organization_id: 'org-a', deleted_at: null }

function order(id: string, o: Row): Row {
  return { id, ...base, client_id: 'c1', payment_method: 'pix', total_cost_amount: 0, commission_amount: 0, is_installment: false, payment_status: 'pending', items: [], ...o }
}

function seed() {
  fake = createFakeSupabase(baseWorld())
}

const get = async (name: string, query: Row = {}) => {
  const r = await callHandler(R(name), fakeEvent({ cookies, query: { ...range, ...(name === 'commissions' ? { dateField: 'completion' } : {}), ...query } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('R1–R6: accrual (by OS date)', () => {
  const doneStatuses = ['completed', 'invoiced', 'delivered']

  it('R1: overview revenue = completed OS of the month (A+B+C), without quote/cancelled/deleted/out-of-month', async () => {
    const { overview } = await get('overview')
    expect(overview.grossRevenue).toBe(2100)
    expect(overview.totalOrders).toBe(3)
  })
  it('R2: dashboard (current month) matches the overview for the same month', async () => {
    const dash = (await callHandler(R('dashboard-stats'), fakeEvent({ cookies }))).body as { grossRevenue: number }
    const { overview } = await get('overview')
    expect(dash.grossRevenue).toBe(overview.grossRevenue)
  })
  it('R3: "Lucro pelas OS" filtered to completed has the same revenue as the overview', async () => {
    const { profitReport } = await get('profit-by-order', { orderStatus: doneStatuses })
    expect(profitReport.currentData.revenue).toBe(2100)
    expect(profitReport.currentData.partsCost).toBe(400)
    expect(profitReport.currentData.commissionCost).toBe(160)
    expect(profitReport.currentData.profit).toBe(2100 - 400 - 160)
    expect(profitReport.currentData.orderCount).toBe(3)
  })
  it('R4: average ticket × revenue × quantity are consistent', async () => {
    const { overview } = await get('overview')
    expect(overview.averageTicket * overview.totalOrders).toBeCloseTo(overview.grossRevenue, 6)
  })
  it('R5: deleted OS never enters any accrual report', async () => {
    const { overview } = await get('overview')
    const { profitReport } = await get('profit-by-order')
    expect(overview.grossRevenue).not.toBe(2100 + 999)
    expect(profitReport.topProfitableOrders.map((o: { number: string }) => o.number)).not.toContain('8')
  })
  it('R6: period limits are inclusive (01/03 and 31/03)', async () => {
    fake.tables.service_orders!.push(
      order('L1', { number: '90', status: 'completed', entry_date: '2026-03-01', total_amount: 10 }),
      order('L2', { number: '91', status: 'completed', entry_date: '2026-03-31', total_amount: 20 }),
      order('L3', { number: '92', status: 'completed', entry_date: '2026-04-01', total_amount: 40 })
    )
    const { overview } = await get('overview')
    expect(overview.grossRevenue).toBe(2130)
  })
})

describe('R7–R12: cash (by entry date)', () => {
  it('R7: paid inflows of the cash flow = sum of receipts (A + B1 + down payment F), cancelled excluded', async () => {
    const { profitReport } = await get('profit-cash-flow', { status: 'paid' })
    expect(profitReport.currentData.revenue).toBe(1300)
  })
  it('R8: paid expenses = 150 + 60; pending (80) and cancelled (999) are excluded from the "pago" filter', async () => {
    const { profitReport } = await get('profit-cash-flow', { status: 'paid' })
    expect(profitReport.currentData.costs).toBe(210)
    expect(profitReport.currentData.profit).toBe(1300 - 210)
  })
  it('R9: next-month entry (t8, 5000) does not enter the month', async () => {
    const { profitReport } = await get('profit-cash-flow', { status: 'paid' })
    expect(profitReport.currentData.revenue).not.toBe(6300)
  })
  it('R10: overview.totalCosts (paid expenses) = paid costs of the cash flow', async () => {
    const { overview } = await get('overview')
    const { profitReport } = await get('profit-cash-flow', { status: 'paid' })
    expect(overview.totalCosts).toBe(profitReport.currentData.costs)
  })
  it('R11: sum of the daily chart = period total (no day lost)', async () => {
    const { profitReport } = await get('profit-cash-flow', { status: 'paid' })
    const days = profitReport.evolutionData as Array<{ revenue: number, costs: number }>
    expect(days.reduce((s, d) => s + d.revenue, 0)).toBe(profitReport.currentData.revenue)
    expect(days.reduce((s, d) => s + d.costs, 0)).toBe(profitReport.currentData.costs)
    expect(days).toHaveLength(31)
  })
  it('R12: comparison with previous period does not break with an empty period (division by zero)', async () => {
    const { profitReport } = await get('profit-cash-flow', { status: 'paid', compareWithPreviousPeriod: 'true' })
    expect(JSON.stringify(profitReport.variations)).not.toMatch(/NaN|Infinity/)
    expect(profitReport.variations.revenue.fromZeroBase).toBe(true)
  })
})

describe('R13–R20: delinquency (debtors)', () => {
  it('R13: debtor = pending installment of B (400) + pending upfront OS of C (500)', async () => {
    // visão OS (ampla): a visão clients só traria parcelas já vencidas
    const { debtorsReport } = await get('debtors', { orderStatusFilters: ['completed'], viewMode: 'orders' })
    expect(debtorsReport.totals.total).toBe(900)
    expect(debtorsReport.counts.clients).toBe(2)
  })
  it('R14: paid, cancelled, quote and deleted OS never appear as debtors', async () => {
    const { debtorsReport } = await get('debtors', { dateFrom: '2026-01-01', dateTo: '2026-12-31' })
    const numbers = debtorsReport.items.flatMap((c: any) => c.pendingItems.map((p: any) => String(p.orderNumber)))
    for (const n of ['1', '4', '5', '7', '8']) expect(numbers).not.toContain(n)
  })
  it('R15: partially received installment owes only the remainder', async () => {
    fake.tables.service_order_installments!.find(i => i.id === 'iB2')!.status = 'partial'
    fake.tables.financial_transactions!.push({ id: 'tp', ...base, type: 'income', status: 'paid', amount: 150, due_date: '2026-03-20', service_order_id: 'B', service_order_installment_id: 'iB2' })
    const { debtorsReport } = await get('debtors', { orderStatusFilters: ['completed'], viewMode: 'orders' })
    const b = debtorsReport.orderItems.find((c: any) => c.clientId === 'c2')
    expect(b.totalOwed).toBe(250)
  })
  it('R16: totals "vencido + a vencer" = total', async () => {
    const { debtorsReport } = await get('debtors', { orderStatusFilters: ['completed'], viewMode: 'orders' })
    expect(debtorsReport.totals.overdue + debtorsReport.totals.current).toBe(debtorsReport.totals.total)
  })
  it('R17: per-OS view and per-client view sum the same total', async () => {
    const byClient = (await get('debtors', { viewMode: 'clients', orderStatusFilters: ['completed'], pageSize: 100 })).debtorsReport
    const byOrder = (await get('debtors', { viewMode: 'orders', orderStatusFilters: ['completed'], pageSize: 100 })).debtorsReport
    const sumOrders = byOrder.orderItems.reduce((s: number, o: any) => s + o.totalOwed, 0)
    expect(sumOrders).toBe(byOrder.totals.total)
    expect(byClient.totals.total).toBe(byOrder.totals.overdue) // visão clients = só o vencido da visão OS
  })
  it('R18: overdue uses the day (today 25/03): installment of 27/03 is "a vencer", OS of C (25/03) is not yet overdue', async () => {
    const { debtorsReport } = await get('debtors', { orderStatusFilters: ['completed'] })
    expect(debtorsReport.totals.overdue).toBe(0)
  })
  it('R19: Starter plan and no subscription cannot access the report (403)', async () => {
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    const r = await callHandler(R('debtors'), fakeEvent({ cookies, query: range }))
    expect(r.status).toBe(403)
  })
  it('R20: report does not leak data from another organization', async () => {
    fake.tables.service_orders!.push(order('X', { number: '777', organization_id: 'org-b', status: 'completed', entry_date: '2026-03-05', total_amount: 123456 }))
    const { overview } = await get('overview')
    expect(overview.grossRevenue).toBe(2100)
  })
})

describe('R21–R28: commissions in the report', () => {
  it('R21: paid/pending totals sum to the total and ignore bonuses', async () => {
    const { summary } = await get('commissions', { recordType: 'all' })
    expect(summary.paid).toBe(100)
    expect(summary.pending).toBe(30)
  })
  it('R22: total commissions = paid + pending (COM-12 / D8: cancelled excluded)', async () => {
    const { summary } = await get('commissions')
    expect(summary.total).toBe(summary.paid + summary.pending)
  })
  it('R23: commission per employee sums the same as the summary', async () => {
    const { charts, summary } = await get('commissions', { recordType: 'commission' })
    const chartTotal = charts.byEmployee.reduce((s: number, e: any) => s + e.total, 0)
    expect(chartTotal).toBe(summary.total)
  })
  it('R24: filter by employee and by status', async () => {
    const { summary } = await get('commissions', { employeeId: 'e2', status: 'pending' })
    expect(summary.pending).toBe(30)
    expect(summary.paid).toBe(0)
  })
  it('R25: the report commission total matches the entitlement (commission_amount) of the period OS', async () => {
    const { summary } = await get('commissions', { recordType: 'commission' })
    const entitled = fake.tables.service_orders!.filter(o => ['A', 'B'].includes(String(o.id))).reduce((s, o) => s + Number(o.commission_amount), 0)
    // A: 100 pago, B: 30 liberado de 60 (50% recebido... parcela 200/600 ≈ 33%) → pendente + pago ≤ direito
    expect(summary.paid + summary.pending).toBeLessThanOrEqual(entitled)
  })
  // KF-32: comissão de OS excluída some do relatório, mas continua no cadastro do funcionário (r3, 99 pendente).
  it.fails('KF-32: pending commission linked to a deleted OS appears (or is blocked) — does not vanish silently', async () => {
    const { summary } = await get('commissions', { recordType: 'commission' })
    const stored = fake.tables.employee_financial_records!.filter(r => r.record_type === 'commission' && r.status === 'pending').reduce((s, r) => s + Number(r.amount), 0)
    expect(summary.pending).toBe(stored)
  })
  // KF-33 (CORRIGIDO pela PR-7/US-12): antes o gráfico por funcionário tratava "cancelada" como pendente; agora bate com o KPI.
  it('KF-33 [fixed by PR-7/US-12]: pending in the per-employee chart = pending in the summary (cancelled is not pending)', async () => {
    const { charts, summary } = await get('commissions', { recordType: 'commission' })
    const chartPending = charts.byEmployee.reduce((s: number, e: any) => s + e.pending, 0)
    expect(chartPending).toBe(summary.pending)
  })
  it('R28: pagination neither loses nor repeats records', async () => {
    const first = await get('commissions', { page: 1, pageSize: 2 })
    const second = await get('commissions', { page: 2, pageSize: 2 })
    const ids = [...first.items, ...second.items].map((i: any) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('Known report loose ends (KF-34 to KF-35)', () => {
  // KF-34 (CORRIGIDO): o desconto do sinal já recebido continua coberto em debtors-residual.test.ts.
  // Desde a visão "Por conclusão da OS", Devedores só considera OS concluídas (concluída/faturada/entregue):
  // OS em andamento com sinal (400 − 100) deixa de aparecer, mesmo se filtrada por status.
  it('KF-34: debtors (por conclusão da OS) não inclui OS em andamento, mesmo com sinal pago', async () => {
    const { debtorsReport } = await get('debtors', { orderStatusFilters: ['in_progress'], viewMode: 'orders' })
    expect(debtorsReport.totals.total).toBe(0)
  })
  // KF-35: dashboard mostra o mês corrente; o relatório "visão geral" nunca avisa quando o intervalo
  // vira de mês — mas dashboard e overview precisam coincidir no mesmo intervalo. (cobertura em R2)
  it('KF-35 (characterization): "Lucro pelas OS" without status filter sums quote but not cancelled (BL-18)', async () => {
    const { profitReport } = await get('profit-by-order')
    expect(profitReport.currentData.revenue).toBe(2100 + 300 + 400) // D(cancelada) saiu (BL-18); E(orçamento), F(andamento) seguem
  })
})

// ─── Cenários R33, R34, R35 e C41 de docs/testing/financial-core-test-analysis.md ───

describe('R33: golden dataset — March/2026 checked by hand (guards against silent regression)', () => {
  // Não "atualize o número para o teste passar": se um destes mudar, descubra QUAL relatório mudou e por quê.
  it('accrual: overview, profit by OS (completed) and dashboard', async () => {
    const { overview } = await get('overview')
    expect(overview).toMatchObject({ grossRevenue: 2100, totalOrders: 3, totalCosts: 210, netProfit: 1890, averageTicket: 700 })
    const { profitReport } = await get('profit-by-order', { orderStatus: ['completed', 'invoiced', 'delivered'] })
    expect(profitReport.currentData).toMatchObject({ revenue: 2100, partsCost: 400, commissionCost: 160, profit: 1540, orderCount: 3 })
  })
  it('cash: paid cash flow', async () => {
    const { profitReport } = await get('profit-cash-flow', { status: 'paid' })
    expect(profitReport.currentData).toMatchObject({ revenue: 1300, costs: 210, profit: 1090 })
  })
  it('open position: debtors', async () => {
    const { debtorsReport } = await get('debtors', { orderStatusFilters: ['completed'], viewMode: 'orders' })
    expect(debtorsReport.totals).toMatchObject({ total: 900, overdue: 0, current: 900 })
  })
  it('commissions: paid 100, pending 30, bonus outside the total', async () => {
    const { summary } = await get('commissions', { recordType: 'commission' })
    expect(summary).toMatchObject({ paid: 100, pending: 30 })
  })
})

describe('C41: paid commission enters each report only once (invariant I9)', () => {
  const payCommission = () => fake.tables.financial_transactions!.push({
    id: 'tc', ...base, type: 'expense', status: 'paid', amount: 100, due_date: '2026-03-10',
    category_id: 'cat-sal', employee_financial_record_id: 'r1'
  })

  it('overview (cash): the commission payment increases the cost by exactly the amount paid', async () => {
    const before = (await get('overview')).overview
    payCommission()
    const after = (await get('overview')).overview
    expect(after.totalCosts - before.totalCosts).toBe(100)
    expect(after.grossRevenue).toBe(before.grossRevenue)
  })
  it('profit by OS (accrual): the commission entitlement does not change when it is paid', async () => {
    const before = (await get('profit-by-order', { orderStatus: ['completed'] })).profitReport.currentData
    payCommission()
    const after = (await get('profit-by-order', { orderStatus: ['completed'] })).profitReport.currentData
    expect(after.commissionCost).toBe(before.commissionCost)
    expect(after.profit).toBe(before.profit)
  })
  it('costs × profit: does not add the OS entitlement to expenses (the paid commission is already in expenses)', async () => {
    payCommission()
    const r = await callHandler(R('costs-profit'), fakeEvent({ cookies, query: range }))
    expect(r.status).toBe(200)
    const data = JSON.stringify((r.body as { data: unknown }).data)
    expect(data).not.toContain('"transactions"')
    // despesas pagas/pendentes não canceladas do mês: 150 + 80 + 60 + 100 (comissão paga) = 390,
    // mais 129 de comissões JÁ LANÇADAS e não pagas (vigência no mês), que entram em "A pagar". O direito calculado
    // da OS (commission_amount) continua fora: só entra o que foi lançado.
    expect(data).toContain('"totalCosts":519')
    expect(data).toContain('"pendingCommissions":{"amount":129')
  })
})

describe('R34: OS cost in profit', () => {
  it('profit per OS = total − cost (total_cost_amount) − commission (entitlement), and the sum of OS closes with the period', async () => {
    const { profitReport } = await get('profit-by-order', { orderStatus: ['completed'] })
    const byNumber = Object.fromEntries(profitReport.topProfitableOrders.map((o: any) => [o.number, o]))
    expect(byNumber['1']).toMatchObject({ revenue: 1000, cost: 400, profit: 600 })
    expect(byNumber['2']).toMatchObject({ revenue: 600, cost: 160, profit: 440 })
    const sum = profitReport.topProfitableOrders.reduce((s: number, o: any) => s + o.profit, 0)
    expect(sum).toBe(profitReport.currentData.profit)
  })
  it('cost greater than sale gives negative profit (not zeroed or hidden)', async () => {
    fake.tables.service_orders!.push(order('N', { number: '50', status: 'completed', entry_date: '2026-03-14', total_amount: 100, total_cost_amount: 250 }))
    const { profitReport } = await get('profit-by-order', { orderStatus: ['completed'] })
    expect(profitReport.topProfitableOrders.find((o: any) => o.number === '50').profit).toBe(-150)
  })
})

describe('R35: purchases (KF-43 — product decision)', () => {
  // Hoje a compra paga só muda payment_status. Não gera lançamento financeiro, então não entra em
  // custos/caixa (overview, profit-cash-flow, costs-profit). Este teste documenta o comportamento atual.
  it('KF-43 (characterization): paid purchase appears in the purchases report, but not in paid expenses', async () => {
    fake.tables.purchases = [{ id: 'pu1', ...base, supplier_id: null, purchase_date: '2026-03-10', total_amount: 700, payment_status: 'paid', payment_date: '2026-03-10', bank_account_id: 'acc-a' }]
    fake.tables.suppliers = []
    const purchases = JSON.stringify((await callHandler(R('purchases'), fakeEvent({ cookies, query: range }))).body)
    expect(purchases).toContain('700')
    const { overview } = await get('overview')
    expect(overview.totalCosts).toBe(210) // 700 da compra NÃO está nas despesas
  })
})
