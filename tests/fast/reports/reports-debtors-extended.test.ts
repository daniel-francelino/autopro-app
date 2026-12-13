// Fase 0 (matriz 3.12): devedores no mundo estendido (hoje = 2026-03-25).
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
const debtors = async (q: Record<string, unknown> = {}) => (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, ...q })).debtorsReport

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('3.12 debtors', () => {
  // Visão "clients" (Por pagamento): só parcelas lançadas JÁ VENCIDAS. c2 (parcela a vencer) e c1 (OS sem parcela) saem.
  it('[ATUAL] por cliente: só c3 (150 vencida); c2 (a vencer) e c1 (OS sem parcela) fora; total 150 em 1 cliente', async () => {
    const r = await debtors()
    const byClient = Object.fromEntries(r.items.map((i: any) => [i.clientId, i.totalOwed]))
    expect(byClient).toEqual({ c3: 150 })
    expect(r.totals.total).toBe(150)
    expect(r.counts.clients).toBe(1)
  })
  it('[ATUAL] parcela cancelada (100) não conta; visão cliente traz só a vencida (150) de I; a vencer (250) fica na visão OS', async () => {
    const c3 = (await debtors()).items.find((i: any) => i.clientId === 'c3')
    expect(c3.pendingItems.map((p: any) => [p.amount, p.status])).toEqual([[150, 'overdue']])
    const o = (await debtors({ viewMode: 'orders' })).orderItems.find((i: any) => i.clientId === 'c3')
    expect(o).toMatchObject({ totalOwed: 400, overdueAmount: 150, currentAmount: 250 })
  })
  it('BL-17/D5 A: parcela cancelada (100) vira total "cancelado" a parte (cliente c3, OS, resumo), sem somar na divida', async () => {
    const r = await debtors()
    expect(r.totals.cancelled).toBe(100)
    expect(r.totals.total).toBe(150) // visão cliente: só vencido
    const c3 = r.items.find((i: any) => i.clientId === 'c3')
    expect(c3).toMatchObject({ totalOwed: 150, cancelledAmount: 100 })
    expect(r.items.filter((i: any) => i.clientId !== 'c3').every((i: any) => i.cancelledAmount === 0)).toBe(true)
    const ordersR = await debtors({ viewMode: 'orders' })
    expect(ordersR.totals.total).toBe(1300) // visão OS: ampla (com a vencer e OS sem parcela)
    const orders = ordersR.orderItems
    expect(orders.reduce((s: number, o: any) => s + o.cancelledAmount, 0)).toBe(100)
    expect(orders.filter((o: any) => o.cancelledAmount > 0).map((o: any) => o.clientId)).toEqual(['c3'])
  })
  it('BL-17: filtro de cliente restringe o total cancelado', async () => {
    expect((await debtors({ clientIds: 'c1' })).totals.cancelled).toBe(0)
    expect((await debtors({ clientIds: 'c3' })).totals.cancelled).toBe(100)
  })
  it('BL-23: dateFrom > dateTo => 400 com mensagem clara; data invalida => 400', async () => {
    const r = await callGet('debtors', { dateFrom: '2026-03-30', dateTo: '2026-03-01' })
    expect(r.status).toBe(400)
    expect(r.error?.statusMessage).toBe('A data inicial não pode ser maior que a data final.')
    const bad = await callGet('debtors', { dateFrom: '2026-02-31' })
    expect(bad.status).toBe(400)
    expect(bad.error?.statusMessage).toBe('Data inicial inválida. Use o formato AAAA-MM-DD.')
  })
  // BL-12: substitui a caracterização antiga (c3 inteiro 400 em atraso, pela pior parcela).
  it('BL-12: cliente c3 tem 150 vencido + 250 em dia (por parcela), nas visões cliente e OS', async () => {
    const c3 = (await debtors()).items.find((i: any) => i.clientId === 'c3')
    expect(c3).toMatchObject({ totalOwed: 150, overdueAmount: 150, currentAmount: 0 }) // visão cliente: só vencido
    const orders = (await debtors({ viewMode: 'orders' })).orderItems
    expect(orders.find((o: any) => o.clientId === 'c3')).toMatchObject({ totalOwed: 400, overdueAmount: 150, currentAmount: 250 })
    expect(orders.reduce((s: number, o: any) => s + o.overdueAmount, 0)).toBe(150)
    expect(orders.reduce((s: number, o: any) => s + o.currentAmount, 0)).toBe(1150)
  })
  it('[ATUAL] vencido + a vencer = total; visão cliente = só o vencido; visão OS soma o total amplo', async () => {
    const byClient = await debtors({ viewMode: 'clients' })
    const byOrder = await debtors({ viewMode: 'orders' })
    expect(byClient.totals.overdue + byClient.totals.current).toBe(byClient.totals.total)
    expect(byOrder.totals.overdue + byOrder.totals.current).toBe(byOrder.totals.total)
    expect(byOrder.orderItems.reduce((s: number, o: any) => s + o.totalOwed, 0)).toBe(byOrder.totals.total)
    expect(byClient.totals.total).toBe(byOrder.totals.overdue) // clients = exatamente o vencido da visão OS
  })
  it('[BL-12] classificação por parcela (visão OS, ampla): vencido 150, em dia 1150', async () => {
    expect((await debtors({ viewMode: 'orders' })).totals).toMatchObject({ overdue: 150, current: 1150 })
  })
  it('[ATUAL] org B (OS X 123456 pendente) e starter (403)', async () => {
    expect(JSON.stringify(await debtors())).not.toMatch(/123456|Cliente B/)
    fake.tables.subscriptions![0]!.plan_key = 'starter'
    expect((await callGet('debtors')).status).toBe(403)
  })
  it.todo('BL-17/D5: regra de OS sem parcela e data esperada (fora do escopo da Fase 6)')
  it.todo('BL-19: OS M (600, parcial, sem parcela, recebido 200) => devedor +400 (hoje +600)')
  it.todo('BL-16: OS N com linha cancelada (residual 500) e tolerância 0,005/0,01')
  it('BL-15: parcela que vence hoje (03-25) é "a vencer"; 03-24 é vencida', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.clients!.push({ id: 'c9', ...org, name: 'Hoje', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push({ id: 'Z1', ...org, client_id: 'c9', number: '90', status: 'completed', entry_date: '2026-03-01', total_amount: 300, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    fake.tables.service_order_installments!.push(
      { id: 'z1', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 1, amount: 100, status: 'pending', due_date: '2026-03-24' },
      { id: 'z2', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 2, amount: 200, status: 'pending', due_date: '2026-03-25' }
    )
    // visão OS (ampla) enxerga as duas parcelas; visão cliente só a vencida (03-24)
    const o9 = (await debtors({ clientIds: ['c9'], viewMode: 'orders' })).orderItems[0]
    expect(o9).toMatchObject({ overdueAmount: 100, currentAmount: 200 })
    expect((await debtors({ clientIds: ['c9'] })).items[0]).toMatchObject({ totalOwed: 100, overdueAmount: 100, currentAmount: 0 })
  })
})

describe('3.12 debtors: base do período por visão', () => {
  it('cliente = vigência (vencimento); OS = data de conclusão. Mesma OS vencida, períodos distintos', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.clients!.push({ id: 'c8', ...org, name: 'Periodo', created_at: '2026-03-02T10:00:00Z' })
    // concluída em fevereiro, parcela vencida em 03-20 (já vencida hoje, 03-25)
    fake.tables.service_orders!.push({ id: 'P1', ...org, client_id: 'c8', number: '80', status: 'completed', entry_date: '2026-02-05', completion_date: '2026-02-10', total_amount: 100, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    fake.tables.service_order_installments!.push(
      { id: 'p1', ...org, service_order_id: 'P1', kind: 'installment', installment_number: 1, amount: 100, status: 'pending', due_date: '2026-03-20' }
    )
    const march = { clientIds: ['c8'], dateFrom: '2026-03-01', dateTo: '2026-03-31' }
    expect((await debtors({ ...march, viewMode: 'clients' })).items).toHaveLength(1) // vence em março: dentro
    expect((await debtors({ ...march, viewMode: 'orders' })).orderItems).toHaveLength(0) // concluída em fevereiro: fora
    const feb = { clientIds: ['c8'], dateFrom: '2026-02-01', dateTo: '2026-02-28' }
    expect((await debtors({ ...feb, viewMode: 'clients' })).items).toHaveLength(0)
    const orders = (await debtors({ ...feb, viewMode: 'orders' })).orderItems
    expect(orders).toHaveLength(1)
    expect(orders[0]).toMatchObject({ orderNumber: '80', totalOwed: 100, status: 'overdue' }) // status segue o vencimento
  })
})

describe('3.12 debtors: regra da visão clients (somente parcelas vencidas)', () => {
  const org = { organization_id: 'org-a', deleted_at: null }
  // Q1: parcela vencida parcial (100, recebido 30 => saldo 70) + parcela a vencer (200). Q2: OS sem parcela (residual 500).
  const seedScenario = () => {
    const t = fake.tables
    t.clients!.push({ id: 'c7', ...org, name: 'Regra', created_at: '2026-03-02T10:00:00Z' })
    t.service_orders!.push(
      { id: 'Q1', ...org, client_id: 'c7', number: '70', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-03-01', total_amount: 300, total_cost_amount: 0, commission_amount: 0, payment_status: 'partial', payment_method: 'pix', is_installment: true, items: [] },
      { id: 'Q2', ...org, client_id: 'c7', number: '71', status: 'completed', entry_date: '2026-03-02', completion_date: '2026-03-02', total_amount: 500, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: false, items: [] }
    )
    t.service_order_installments!.push(
      { id: 'q1', ...org, service_order_id: 'Q1', kind: 'installment', installment_number: 1, amount: 100, status: 'partial', due_date: '2026-03-10' },
      { id: 'q2', ...org, service_order_id: 'Q1', kind: 'installment', installment_number: 2, amount: 200, status: 'pending', due_date: '2026-04-10' }
    )
    t.financial_transactions!.push({ id: 'tq1', ...org, type: 'income', status: 'paid', amount: 30, due_date: '2026-03-10', service_order_id: 'Q1', service_order_installment_id: 'q1' })
  }
  it('visão clients exclui parcela a vencer e OS sem parcela; inclui vencida parcial só pelo saldo', async () => {
    seedScenario()
    const r = await debtors({ clientIds: ['c7'], viewMode: 'clients' })
    expect(r.items).toHaveLength(1)
    expect(r.items[0].pendingItems.map((p: any) => [p.orderNumber, p.amount, p.status])).toEqual([['70', 70, 'overdue']])
    expect(r.items[0]).toMatchObject({ totalOwed: 70, overdueAmount: 70, currentAmount: 0 })
    expect(r.totals).toMatchObject({ total: 70, overdue: 70, current: 0 })
  })
  it('mesmo cenário na visão orders inclui a parcela a vencer e a OS sem parcela', async () => {
    seedScenario()
    const r = await debtors({ clientIds: ['c7'], viewMode: 'orders' })
    const byNum = Object.fromEntries(r.orderItems.map((o: any) => [o.orderNumber, o]))
    expect(byNum['70']).toMatchObject({ totalOwed: 270, overdueAmount: 70, currentAmount: 200 })
    expect(byNum['71']).toMatchObject({ totalOwed: 500 })
    expect(r.totals.total).toBe(770)
  })
  it('sem dateFrom/dateTo, dívida vencida antiga aparece na visão clients', async () => {
    const t = fake.tables
    t.clients!.push({ id: 'c6', ...org, name: 'Antigo', created_at: '2025-01-02T10:00:00Z' })
    t.service_orders!.push({ id: 'Q3', ...org, client_id: 'c6', number: '60', status: 'completed', entry_date: '2025-01-05', completion_date: '2025-01-05', total_amount: 80, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    t.service_order_installments!.push({ id: 'q3', ...org, service_order_id: 'Q3', kind: 'installment', installment_number: 1, amount: 80, status: 'overdue', due_date: '2025-01-20' })
    // withRange=false: sem dateFrom/dateTo, sem corte de período
    const r = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, clientIds: ['c6'], viewMode: 'clients' }, false)).debtorsReport
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ totalOwed: 80, overdueAmount: 80 })
    expect(r.summary.oldestOverdueDays).toBeGreaterThan(365)
  })
})

describe('3.12 debtors: visão por conclusão da OS', () => {
  it('só OS concluídas (concluída/faturada/entregue); em andamento fica de fora e focus current/overdue filtra a lista', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.clients!.push({ id: 'c7', ...org, name: 'Andamento', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push({ id: 'W1', ...org, client_id: 'c7', number: '77', status: 'in_progress', entry_date: '2026-03-01', total_amount: 500, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: false, items: [] })
    const r = await getData('debtors', { pageSize: 100, clientIds: ['c7'], viewMode: 'orders' })
    expect(r.debtorsReport.orderItems).toHaveLength(0)
    expect(r.debtorsReport.totals.total).toBe(0)
    const all = (await getData('debtors', { pageSize: 100, viewMode: 'orders' })).debtorsReport
    expect(all.orderItems.every((o: { pendingItems: Array<{ orderStatus: string }> }) => o.pendingItems.every(i => DONE.includes(i.orderStatus)))).toBe(true)
    const overdueOnly = (await getData('debtors', { pageSize: 100, viewMode: 'orders', focus: 'overdue' })).debtorsReport
    expect(overdueOnly.orderItems.every((o: { currentAmount: number }) => o.currentAmount === 0)).toBe(true)
    expect(overdueOnly.totals).toEqual(all.totals)
    const currentOnly = (await getData('debtors', { pageSize: 100, viewMode: 'orders', focus: 'current' })).debtorsReport
    expect(currentOnly.orderItems.every((o: { overdueAmount: number }) => o.overdueAmount === 0)).toBe(true)
  })
})

describe('3.12 debtors: lançado x não lançado (visão por conclusão da OS)', () => {
  it('summary.byKind separa parcelas lançadas de OS sem parcela; soma = total; focus filtra a lista', async () => {
    const r = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, viewMode: 'orders' })).debtorsReport
    const { launched, notLaunched, planResidual } = r.summary.byKind
    expect(Math.round((launched.amount + notLaunched.amount + planResidual.amount) * 100) / 100).toBe(r.totals.total)
    expect(launched.count + notLaunched.count).toBeGreaterThan(0)
    for (const k of [launched, notLaunched, planResidual]) expect(Math.round((k.overdue + k.current) * 100) / 100).toBe(k.amount) // em dia + em atraso = valor do card
    const onlyLaunched = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, viewMode: 'orders', focus: 'launched' })).debtorsReport
    expect(onlyLaunched.orderItems.every((o: { pendingItems: Array<{ type: string }> }) => o.pendingItems.every(i => i.type === 'installment'))).toBe(true)
    const onlyNot = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, viewMode: 'orders', focus: 'notLaunched' })).debtorsReport
    expect(onlyNot.orderItems.every((o: { pendingItems: Array<{ type: string, planResidual?: boolean }> }) => o.pendingItems.every(i => i.type === 'order' && !i.planResidual))).toBe(true)
    expect(onlyLaunched.summary.byKind).toEqual(r.summary.byKind) // foco não altera o resumo
  })
})

describe('3.12 debtors: recebido das OS concluídas (visão por conclusão)', () => {
  it('summary.received soma receitas pagas das OS concluídas no período, inclusive OS quitadas, e respeita o período', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.clients!.push({ id: 'c6r', ...org, name: 'Recebido', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push(
      { id: 'R1', ...org, client_id: 'c6r', number: '60', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-03-10', total_amount: 300, total_cost_amount: 0, commission_amount: 0, payment_status: 'paid', payment_method: 'pix', is_installment: false, items: [] },
      { id: 'R2', ...org, client_id: 'c6r', number: '61', status: 'completed', entry_date: '2026-01-01', completion_date: '2026-01-10', total_amount: 900, total_cost_amount: 0, commission_amount: 0, payment_status: 'paid', payment_method: 'pix', is_installment: false, items: [] }
    )
    fake.tables.financial_transactions!.push(
      { id: 'rt1', ...org, type: 'income', status: 'paid', amount: 100, service_order_id: 'R1', payment_date: '2026-03-12' },
      { id: 'rt2', ...org, type: 'income', status: 'paid', amount: 200, service_order_id: 'R1', payment_date: '2026-04-02' },
      { id: 'rt3', ...org, type: 'income', status: 'paid', amount: 900, service_order_id: 'R2', payment_date: '2026-01-15' }
    )
    const q = { clientIds: ['c6r'], viewMode: 'orders', dateFrom: '2026-03-01', dateTo: '2026-03-31' }
    const r = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, ...q })).debtorsReport
    expect(r.summary.received).toMatchObject({ amount: 300, count: 1, orders: 1 }) // R1 (concluída em março), qualquer data de pagamento; R2 fora do período
    expect(r.totals.total).toBe(0) // quitada: sem pendência, mas entra no recebido
    // Mesma regra do "Já recebido" da Visão geral: via parcela, OS 'paid' sem transação (legado) conta o total, e nunca passa do total da OS.
    fake.tables.service_orders!.push(
      { id: 'R3', ...org, client_id: 'c6r', number: '62', status: 'completed', entry_date: '2026-03-02', completion_date: '2026-03-15', total_amount: 400, total_cost_amount: 0, commission_amount: 0, payment_status: 'partial', payment_method: 'pix', is_installment: true, items: [] },
      { id: 'R4', ...org, client_id: 'c6r', number: '63', status: 'completed', entry_date: '2026-03-03', completion_date: '2026-03-16', total_amount: 250, total_cost_amount: 0, commission_amount: 0, payment_status: 'paid', payment_method: 'cash', is_installment: false, items: [] },
      { id: 'R5', ...org, client_id: 'c6r', number: '64', status: 'completed', entry_date: '2026-03-04', completion_date: '2026-03-17', total_amount: 100, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: false, items: [] }
    )
    fake.tables.service_order_installments!.push({ id: 'ri1', ...org, service_order_id: 'R3', kind: 'installment', installment_number: 1, amount: 400, status: 'partial', due_date: '2026-04-10' })
    fake.tables.financial_transactions!.push(
      { id: 'rt4', ...org, type: 'income', status: 'paid', amount: 150, service_order_installment_id: 'ri1', payment_date: '2026-03-20' }, // só pela parcela
      { id: 'rt5', ...org, type: 'income', status: 'paid', amount: 500, service_order_id: 'R5', payment_date: '2026-03-20' } // acima do total (100): limita
    )
    const r2 = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, ...q })).debtorsReport
    expect(r2.summary.received).toMatchObject({ amount: 300 + 150 + 250 + 100, count: 4, orders: 4 })
    const clients = (await getData('debtors', { orderStatusFilters: DONE, pageSize: 100, ...q, viewMode: 'clients' })).debtorsReport
    expect(clients.summary.received).toMatchObject({ amount: 0, count: 0 }) // só na visão por conclusão
  })
})

describe('3.12 debtors: foco dos cards (focus)', () => {
  it('focus filtra só a lista; totais, faixas e contagens ficam sobre todas as parcelas em atraso', async () => {
    const base = await debtors()
    const buckets = base.summary.overdueByAge as Record<string, { count: number }>
    const withData = (['d1_30', 'd31_60'] as const).find(k => buckets[k]!.count > 0)!
    const empty = (['d1_30', 'd31_60'] as const).find(k => buckets[k]!.count === 0)
    const focused = await debtors({ focus: withData })
    expect(focused.items.length).toBeGreaterThan(0)
    expect(focused.totals).toEqual(base.totals)
    expect(focused.summary.overdueByAge).toEqual(base.summary.overdueByAge)
    expect(focused.counts).toEqual(base.counts)
    if (empty) {
      const none = await debtors({ focus: empty })
      expect(none.items).toHaveLength(0)
      expect(none.totals).toEqual(base.totals)
    }
    const oldest = await debtors({ focus: 'oldest' })
    expect(oldest.items.every((i: { daysOverdue: number }) => i.daysOverdue === base.summary.oldestOverdueDays)).toBe(true)
    // foco inválido é ignorado
    expect((await debtors({ focus: 'xyz' })).items).toHaveLength(base.items.length)
  })
})

describe('3.12 debtors: summary aditivo e sortBy=overdue_amount', () => {
  it('summary.overdueByAge soma totals.overdue (150) e cai na faixa certa; oldestOverdueDays > 0', async () => {
    const r = await debtors()
    const b = r.summary.overdueByAge
    const sum = Math.round((b.d1_30.amount + b.d31_60.amount + b.d61_90.amount + b.d90plus.amount) * 100) / 100
    expect(sum).toBe(r.totals.overdue)
    expect(b.d1_30.count + b.d31_60.count + b.d61_90.count + b.d90plus.count).toBeGreaterThan(0)
    expect(r.summary.oldestOverdueDays).toBeGreaterThan(0)
    // contrato antigo intacto
    expect(r.totals).toMatchObject({ total: 150, overdue: 150, current: 0, cancelled: 100 }) // visão cliente: só vencido
  })
  it('topDebtor = cliente com maior valor EM ATRASO (não o maior total) e respeita clientIds', async () => {
    expect((await debtors()).summary.topDebtor).toMatchObject({ clientId: 'c3', totalOwed: 150, overdueAmount: 150 })
    expect((await debtors({ clientIds: 'c3' })).summary.topDebtor).toMatchObject({ clientId: 'c3', overdueAmount: 150 })
    expect((await debtors({ clientIds: 'c1' })).summary.topDebtor).toBeNull() // c1 deve 500, nada vencido
  })
  it('sem devedores: topDebtor null, faixas zeradas, oldestOverdueDays 0', async () => {
    const r = await debtors({ searchTerm: 'zzz-inexistente' })
    expect(r.summary.topDebtor).toBeNull()
    expect(r.summary.overdueByAge).toEqual({
      d1_30: { amount: 0, count: 0 }, d31_60: { amount: 0, count: 0 }, d61_90: { amount: 0, count: 0 }, d90plus: { amount: 0, count: 0 }
    })
    expect(r.summary.oldestOverdueDays).toBe(0)
  })
  it('sortBy=overdue_amount ordena por overdueAmount (clientes e OS); sortBy invalido cai em earliest_due', async () => {
    const desc = (await debtors({ sortBy: 'overdue_amount', sortOrder: 'desc' }))
    expect(desc.sort.sortBy).toBe('overdue_amount')
    const vals = desc.items.map((i: any) => i.overdueAmount)
    expect(vals).toEqual([...vals].sort((a: number, b: number) => b - a))
    const asc = await debtors({ sortBy: 'overdue_amount', sortOrder: 'asc', viewMode: 'orders' })
    const ov = asc.orderItems.map((i: any) => i.overdueAmount)
    expect(ov).toEqual([...ov].sort((a: number, b: number) => a - b))
    expect((await debtors({ sortBy: 'drop_table' })).sort.sortBy).toBe('earliest_due')
  })
})

describe('F6 (onda 1): arredondamento monetário em devedores', () => {
  it('parcelas 33,33/33,33/33,34 com recebidos 0,10/0,20: total === overdue + current (arredondado), por item e agregado', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    const t = fake.tables
    t.clients!.push({ id: 'c9', ...org, name: 'Fracionado', created_at: '2026-03-02T10:00:00Z' })
    t.service_orders!.push({ id: 'Z1', ...org, client_id: 'c9', number: '90', status: 'completed', entry_date: '2026-03-01', total_amount: 100, total_cost_amount: 0, commission_amount: 0, payment_status: 'partial', payment_method: 'pix', is_installment: true, items: [] })
    t.service_order_installments!.push(
      { id: 'z1', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 1, amount: 33.33, status: 'partial', due_date: '2026-03-10' },
      { id: 'z2', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 2, amount: 33.33, status: 'partial', due_date: '2026-03-12' },
      { id: 'z3', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 3, amount: 33.34, status: 'pending', due_date: '2026-03-30' }
    )
    t.financial_transactions!.push(
      { id: 'tz1', ...org, type: 'income', status: 'paid', amount: 0.1, due_date: '2026-03-10', service_order_id: 'Z1', service_order_installment_id: 'z1' },
      { id: 'tz2', ...org, type: 'income', status: 'paid', amount: 0.2, due_date: '2026-03-12', service_order_id: 'Z1', service_order_installment_id: 'z2' }
    )
    const r = await debtors({ clientIds: ['c9'] })
    const c = r.items[0]
    // visão cliente: só as vencidas (33,33-0,10 e 33,33-0,20); a 3ª (03-30) ainda não venceu
    expect(c.pendingItems.map((p: any) => p.amount)).toEqual([33.23, 33.13])
    expect(c).toMatchObject({ totalOwed: 66.36, overdueAmount: 66.36, currentAmount: 0 })
    expect(r.totals).toEqual({ total: 66.36, overdue: 66.36, current: 0, cancelled: 0 })
    expect(r.totals.total).toBe(Math.round((r.totals.overdue + r.totals.current) * 100) / 100)
    const o = (await debtors({ clientIds: ['c9'], viewMode: 'orders' })).orderItems[0]
    expect(o).toMatchObject({ totalOwed: 99.7, overdueAmount: 66.36, currentAmount: 33.34 })
  })
})

describe('3.12 debtors: visão custom (Personalizado)', () => {
  const custom = (q: Record<string, unknown> = {}) => debtors({ viewMode: 'custom', orderStatusFilters: [], ...q })
  const orders = (q: Record<string, unknown> = {}) => debtors({ viewMode: 'orders', ...q })

  it('lista por cliente (items), inclui parcela a vencer e OS sem parcela; orderItems vazio', async () => {
    const r = await custom({ orderStatusFilters: DONE })
    expect(r.orderItems).toEqual([])
    const ids = r.items.map((i: any) => i.clientId)
    expect(ids).toEqual(expect.arrayContaining(['c1', 'c2', 'c3']))
    const kinds = r.items.flatMap((i: any) => i.pendingItems.map((p: any) => p.type))
    expect(kinds).toEqual(expect.arrayContaining(['order', 'installment']))
    const c3 = r.items.find((i: any) => i.clientId === 'c3')
    expect(c3).toMatchObject({ totalOwed: 400, overdueAmount: 150, currentAmount: 250 })
  })
  it('com status da OS concluídas, bate com a visão por OS; totals.total = overdue + current', async () => {
    const r = await custom({ orderStatusFilters: DONE })
    const o = await orders()
    expect(r.totals).toMatchObject({ total: o.totals.total, overdue: o.totals.overdue, current: o.totals.current })
    expect(Math.round((r.totals.overdue + r.totals.current) * 100) / 100).toBe(r.totals.total)
  })
  it('status da OS livre: sem filtro inclui OS em andamento (F 400); filtro in_progress restringe a ela', async () => {
    const all = await custom()
    const done = await custom({ orderStatusFilters: DONE })
    expect(all.totals.total).toBeGreaterThan(done.totals.total)
    const only = await custom({ orderStatusFilters: ['in_progress'] })
    const statuses = new Set(only.items.flatMap((i: any) => i.pendingItems.map((p: any) => p.orderStatus)))
    expect([...statuses]).toEqual(['in_progress'])
    expect(only.totals.total).toBeCloseTo(all.totals.total - done.totals.total, 2)
  })
  it('período pelo vencimento (não pela conclusão); sem período = sem corte', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.clients!.push({ id: 'c8', ...org, name: 'Periodo', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push({ id: 'P1', ...org, client_id: 'c8', number: '80', status: 'completed', entry_date: '2026-02-05', completion_date: '2026-02-10', total_amount: 100, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    fake.tables.service_order_installments!.push({ id: 'p1', ...org, service_order_id: 'P1', kind: 'installment', installment_number: 1, amount: 100, status: 'pending', due_date: '2026-03-20' })
    expect((await custom({ clientIds: ['c8'] })).items).toHaveLength(1)
    expect((await custom({ clientIds: ['c8'], dateFrom: '2026-03-01', dateTo: '2026-03-31' })).items).toHaveLength(1)
    expect((await custom({ clientIds: ['c8'], dateFrom: '2026-02-01', dateTo: '2026-02-28' })).items).toHaveLength(0)
  })
  it('statusFilters, paymentMethodFilters e clientIds', async () => {
    const base = await custom({ orderStatusFilters: DONE })
    const overdueOnly = await custom({ orderStatusFilters: DONE, statusFilters: ['overdue'] })
    expect(overdueOnly.totals).toMatchObject({ total: base.totals.overdue, overdue: base.totals.overdue, current: 0 })
    const currentOnly = await custom({ orderStatusFilters: DONE, statusFilters: ['current'] })
    expect(currentOnly.totals).toMatchObject({ total: base.totals.current, overdue: 0 })
    const pix = await custom({ orderStatusFilters: DONE, paymentMethodFilters: ['pix'] })
    expect(pix.items.flatMap((i: any) => i.pendingItems).every((p: any) => p.paymentMethod === 'pix')).toBe(true)
    const c3 = await custom({ orderStatusFilters: DONE, clientIds: ['c3'] })
    expect(c3.items.map((i: any) => i.clientId)).toEqual(['c3'])
    expect(c3.totals.total).toBe(400)
  })
  it('focus overdue/current filtra a lista; totais seguem sobre tudo', async () => {
    const base = await custom({ orderStatusFilters: DONE })
    const ov = await custom({ orderStatusFilters: DONE, focus: 'overdue' })
    expect(ov.items.flatMap((i: any) => i.pendingItems).every((p: any) => p.status === 'overdue')).toBe(true)
    expect(ov.totals).toEqual(base.totals)
    const cur = await custom({ orderStatusFilters: DONE, focus: 'current' })
    expect(cur.items.flatMap((i: any) => i.pendingItems).every((p: any) => p.status === 'current')).toBe(true)
    expect(cur.items.find((i: any) => i.clientId === 'c3')).toMatchObject({ totalOwed: 250, overdueAmount: 0 })
  })
})
