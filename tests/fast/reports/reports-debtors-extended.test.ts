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
  it('[ATUAL] por cliente: c2 400 (parcela a vencer), c1 500 (C não vencida), c3 400; total 1300 em 3 clientes', async () => {
    const r = await debtors()
    const byClient = Object.fromEntries(r.items.map((i: any) => [i.clientId, i.totalOwed]))
    expect(byClient).toEqual({ c2: 400, c1: 500, c3: 400 })
    expect(r.totals.total).toBe(1300)
    expect(r.counts.clients).toBe(3)
  })
  it('[ATUAL] parcela cancelada (100) não conta; I tem 150 vencida + 250 a vencer', async () => {
    const c3 = (await debtors()).items.find((i: any) => i.clientId === 'c3')
    expect(c3.pendingItems.map((p: any) => [p.amount, p.status]).sort()).toEqual([[150, 'overdue'], [250, 'current']])
  })
  it('BL-17/D5 A: parcela cancelada (100) vira total "cancelado" a parte (cliente c3, OS, resumo), sem somar na divida', async () => {
    const r = await debtors()
    expect(r.totals.cancelled).toBe(100)
    expect(r.totals.total).toBe(1300)
    const c3 = r.items.find((i: any) => i.clientId === 'c3')
    expect(c3).toMatchObject({ totalOwed: 400, cancelledAmount: 100 })
    expect(r.items.filter((i: any) => i.clientId !== 'c3').every((i: any) => i.cancelledAmount === 0)).toBe(true)
    const orders = (await debtors({ viewMode: 'orders' })).orderItems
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
    expect(c3).toMatchObject({ totalOwed: 400, overdueAmount: 150, currentAmount: 250 })
    const orders = (await debtors({ viewMode: 'orders' })).orderItems
    expect(orders.reduce((s: number, o: any) => s + o.overdueAmount, 0)).toBe(150)
    expect(orders.reduce((s: number, o: any) => s + o.currentAmount, 0)).toBe(1150)
  })
  it('[ATUAL] vencido + a vencer = total (visão cliente e OS somam o mesmo total)', async () => {
    const byClient = await debtors({ viewMode: 'clients' })
    const byOrder = await debtors({ viewMode: 'orders' })
    expect(byClient.totals.overdue + byClient.totals.current).toBe(byClient.totals.total)
    expect(byOrder.orderItems.reduce((s: number, o: any) => s + o.totalOwed, 0)).toBe(byClient.totals.total)
  })
  it('[BL-12] classificação por parcela: vencido 150, em dia 1150', async () => {
    expect((await debtors()).totals).toMatchObject({ overdue: 150, current: 1150 })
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
    const c9 = (await debtors({ clientIds: ['c9'] })).items[0]
    expect(c9).toMatchObject({ overdueAmount: 100, currentAmount: 200 })
  })
})

describe('3.12 debtors: base do período por visão', () => {
  it('cliente = vigência (vencimento); OS = data de conclusão. Mesma OS, mesmo período (março)', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.clients!.push({ id: 'c8', ...org, name: 'Periodo', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push({ id: 'P1', ...org, client_id: 'c8', number: '80', status: 'completed', entry_date: '2026-02-20', completion_date: '2026-03-10', total_amount: 100, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    fake.tables.service_order_installments!.push(
      { id: 'p1', ...org, service_order_id: 'P1', kind: 'installment', installment_number: 1, amount: 100, status: 'pending', due_date: '2026-04-20' }
    )
    const period = { clientIds: ['c8'], dateFrom: '2026-03-01', dateTo: '2026-03-31' }
    expect((await debtors({ ...period, viewMode: 'clients' })).items).toHaveLength(0) // vence em abril: fora
    const orders = (await debtors({ ...period, viewMode: 'orders' })).orderItems
    expect(orders).toHaveLength(1) // concluída em março: dentro
    expect(orders[0]).toMatchObject({ orderNumber: '80', totalOwed: 100, status: 'current' }) // status segue o vencimento
    const out = { clientIds: ['c8'], dateFrom: '2026-04-01', dateTo: '2026-04-30' }
    expect((await debtors({ ...out, viewMode: 'clients' })).items).toHaveLength(1)
    expect((await debtors({ ...out, viewMode: 'orders' })).orderItems).toHaveLength(0)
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
    expect(r.totals).toMatchObject({ total: 1300, overdue: 150, current: 1150, cancelled: 100 })
  })
  it('topDebtor = cliente com maior valor EM ATRASO (não o maior total) e respeita clientIds', async () => {
    expect((await debtors()).summary.topDebtor).toMatchObject({ clientId: 'c3', totalOwed: 400, overdueAmount: 150 })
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
    expect(c.pendingItems.map((p: any) => p.amount)).toEqual([33.23, 33.13, 33.34])
    expect(c).toMatchObject({ totalOwed: 99.7, overdueAmount: 66.36, currentAmount: 33.34 })
    expect(r.totals).toEqual({ total: 99.7, overdue: 66.36, current: 33.34, cancelled: 0 })
    expect(r.totals.total).toBe(Math.round((r.totals.overdue + r.totals.current) * 100) / 100)
    const o = (await debtors({ clientIds: ['c9'], viewMode: 'orders' })).orderItems[0]
    expect(o).toMatchObject({ totalOwed: 99.7, overdueAmount: 66.36, currentAmount: 33.34 })
  })
})
