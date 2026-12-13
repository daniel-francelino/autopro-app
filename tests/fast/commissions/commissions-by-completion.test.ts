// Fase 4 do plano de comissões em duas visões (docs/architecture/comissoes-duas-visoes-plano.md):
// computeUnlaunchedRows (miolo aditivo) e GET /api/reports/commissions-by-completion (Visão 2).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

const { computeUnlaunchedRows, computeUnlaunchedCommissions, computeOverviewCommissions, loadCommissionBase, fetchCommissionOrdersByIds }
  = await import('../../../server/utils/report-overview-commissions')

type Row = Record<string, unknown>
const cookies = { 'sb-access-token': 'tok' }
const range = { dateFrom: '2026-03-01', dateTo: '2026-03-31' }
const CODES = ['reports.commissions', 'reports.view']
const A = { organization_id: 'org-a', deleted_at: null }
const item = (amount: number) => [{ description: 'Serviço', quantity: 1, unit_price: amount, total_amount: amount, cost_amount: 0 }]
const order = (id: string, o: Row = {}): Row => ({
  id, ...A, number: id.replace('O', ''), client_id: 'c1', status: 'completed', entry_date: '2026-03-10', total_amount: 400,
  payment_status: 'pending', payment_method: 'pix', items: item(400), responsible_employees: [{ employee_id: 'e1' }], ...o
})
const rec = (id: string, orderId: string, employeeId: string, amount: number, status = 'pending', o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', employee_id: employeeId, service_order_id: orderId, record_type: 'commission', amount, status, reference_date: '2026-03-10', deleted_at: null, ...o })

function seed(orders: Row[], records: Row[], extra: Record<string, Row[]> = {}) {
  fake = createFakeSupabase({
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'rel', is_system_role: false, organization_id: 'org-a' }],
    actions: CODES.map((code, i) => ({ id: `act-${i}`, code, deleted_at: null })),
    role_actions: CODES.map((_, i) => ({ role_id: 'r', action_id: `act-${i}`, is_granted: true })),
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    organizations: [{ id: 'org-a', name: 'Org A' }, { id: 'org-b', name: 'Org B' }],
    clients: [{ id: 'c1', ...A, name: 'Cliente 1' }],
    vehicles: [],
    employees: [{ id: 'e1', ...A, name: 'Ana' }, { id: 'e2', ...A, name: 'Bruno' }, { id: 'e3', organization_id: 'org-b', deleted_at: null, name: 'Carla' }],
    // 10% de receita para o e1 (e3, de outra org, também tem plano na org-b).
    employee_commission_plans: [
      { id: 'p1', organization_id: 'org-a', name: 'Padrão', active: true, deleted_at: null },
      { id: 'p2', organization_id: 'org-b', name: 'Padrão B', active: true, deleted_at: null }
    ],
    employee_commission_rule_versions: [{ id: 'v1', plan_id: 'p1', effective_from: '2020-01-01' }, { id: 'v2', plan_id: 'p2', effective_from: '2020-01-01' }],
    employee_commission_rules: [
      { id: 'ru1', version_id: 'v1', name: 'Padrão', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', is_default: true, sort_order: 0 },
      { id: 'ru2', version_id: 'v2', name: 'Padrão B', commission_type: 'percentage', commission_amount: 50, commission_base: 'revenue', is_default: true, sort_order: 0 }
    ],
    employee_commission_rule_categories: [],
    employee_commission_plan_assignments: [
      { id: 'as1', plan_id: 'p1', employee_id: 'e1', active: true, deleted_at: null },
      { id: 'as2', plan_id: 'p2', employee_id: 'e3', active: true, deleted_at: null }
    ],
    service_orders: orders,
    service_order_installments: [],
    employee_financial_records: records,
    ...extra
  })
}

const get = (query: Row = {}) => callHandler('server/api/reports/commissions-by-completion.get.ts', fakeEvent({ cookies, query: { ...range, ...query } }))
const data = async (query: Row = {}) => {
  const r = await get(query)
  expect(r.status, JSON.stringify(r.error ?? '')).toBe(200)
  return (r.body as { data: any }).data
}
const byKey = (d: any) => Object.fromEntries(d.items.map((i: any) => [`${i.orderNumber}|${i.employeeId}`, i]))

const rows = async (employeeFilter?: Set<string>) => {
  const base = await loadCommissionBase(fake.client as any, 'org-a', range.dateFrom, range.dateTo, ['completed', 'invoiced', 'delivered'])
  return computeUnlaunchedRows(fake.client as any, 'org-a', {
    orders: await fetchCommissionOrdersByIds(fake.client as any, 'org-a', base.orderIds),
    launched: base.launched,
    orderStates: base.orderStates,
    activeEmployeeIds: new Set(['e1', 'e2']),
    employeeFilter
  })
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  seed(
    [
      order('O1'), // direito 40, nada lançado
      order('O2', { payment_status: 'paid', payment_method: 'cash' }), // lançado total (40)
      order('O3', { status: 'invoiced' }), // lançado parcial (15 de 40)
      order('O4', { responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }] }), // e2 só com lançamento (sem plano)
      order('O5', { responsible_employees: [] }), // sem responsável: sem linha (D8)
      order('O6', { status: 'in_progress' }), // não concluída: fora
      order('O7', { organization_id: 'org-b', responsible_employees: [{ employee_id: 'e3' }] }), // outra org: fora
      order('O8', { commission_release_mode: 'proportional', payment_method: null }), // recebeu 200 de 400 -> libera 50%
      order('O9', { commission_release_mode: 'full', status: 'delivered', payment_method: 'pix' }), // plano de parcelas -> libera 100%
      order('O10', { entry_date: '2026-02-10' }) // fora do período
    ],
    [
      rec('r2', 'O2', 'e1', 40, 'paid', { payment_date: '2026-03-12T10:00:00Z' }),
      rec('r3', 'O3', 'e1', 15),
      rec('r3x', 'O3', 'e1', 99, 'cancelled'), // cancelado não conta
      rec('r4', 'O4', 'e2', 10),
      rec('r7', 'O7', 'e3', 99, 'pending', { organization_id: 'org-b' })
    ],
    {
      service_order_installments: [
        { id: 'i8', ...A, service_order_id: 'O8', kind: 'down_payment', installment_number: 1, amount: 200, status: 'paid' },
        { id: 'i9', ...A, service_order_id: 'O9', kind: 'installment', installment_number: 1, amount: 400, status: 'pending' }
      ]
    }
  )
})

describe('computeUnlaunchedRows', () => {
  it('uma linha por OS x funcionário: nenhum, parcial, total, só lançamento; sem responsável e fora de escopo não geram linha', async () => {
    const r = await rows()
    const k = (o: string, e: string) => r.find(x => x.orderId === o && x.employeeId === e)
    expect(k('O1', 'e1')).toMatchObject({ entitled: 40, launched: 0, remaining: 40, hasEntitlement: true })
    expect(k('O2', 'e1')).toMatchObject({ entitled: 40, launched: 40, remaining: 0 })
    expect(k('O3', 'e1')).toMatchObject({ entitled: 40, launched: 15, remaining: 25 })
    expect(k('O4', 'e2')).toMatchObject({ entitled: 0, launched: 10, remaining: 0, releasable: 0, hasEntitlement: false })
    expect(r.some(x => x.orderId === 'O5')).toBe(false)
    expect(r.some(x => ['O6', 'O7', 'O10'].includes(x.orderId))).toBe(false)
  })

  it('releaseMode e liberável: proporcional pelo recebido, integral com plano de parcelas', async () => {
    const r = await rows()
    const k = (o: string) => r.find(x => x.orderId === o)!
    expect(k('O1')).toMatchObject({ releaseMode: 'proportional', releasable: 0 })
    expect(k('O8')).toMatchObject({ releaseMode: 'proportional', releasable: 20 })
    expect(k('O9')).toMatchObject({ releaseMode: 'full', releasable: 40 })
  })

  it('employeeFilter restringe as linhas (também as só com lançamento)', async () => {
    const only1 = await rows(new Set(['e1']))
    expect(only1.every(x => x.employeeId === 'e1')).toBe(true)
    const only2 = await rows(new Set(['e2']))
    expect(only2.map(x => `${x.orderId}|${x.employeeId}`)).toEqual(['O4|e2'])
  })

  it('INVARIANTE: fold das linhas == computeUnlaunchedCommissions == Visão Geral (a lançar de OS concluídas)', async () => {
    const base = await loadCommissionBase(fake.client as any, 'org-a', range.dateFrom, range.dateTo)
    const input = {
      orders: await fetchCommissionOrdersByIds(fake.client as any, 'org-a', base.orderIds),
      launched: base.launched,
      orderStates: base.orderStates,
      activeEmployeeIds: new Set(['e1', 'e2'])
    }
    const direct = await computeUnlaunchedCommissions(fake.client as any, 'org-a', input)
    // O6 (em andamento) entra no cálculo geral; a soma das linhas concluídas bate com o bloco "completed".
    const allRows = await computeUnlaunchedRows(fake.client as any, 'org-a', input)
    const finished = allRows.filter(r => r.finished)
    expect(Math.round(finished.reduce((s, r) => s + r.remaining, 0) * 100) / 100).toBe(direct.completed.total)
    expect(Math.round(finished.reduce((s, r) => s + r.releasable, 0) * 100) / 100).toBe(direct.completed.releasableNow)
    expect(new Set(finished.filter(r => r.remaining > 0).map(r => r.orderId)).size).toBe(direct.completed.orders)
    const overview = await computeOverviewCommissions(fake.client as any, 'org-a', range.dateFrom, range.dateTo)
    expect(overview.unlaunchedCompleted).toBe(direct.completed.total)
    expect(overview.unlaunchedCompletedReleasable).toBe(direct.completed.releasableNow)
    expect(overview.unlaunchedCompletedOrders).toBe(direct.completed.orders)
    expect(overview.unlaunched).toBe(direct.unlaunched)
    // E o endpoint da Visão 2 fecha com a Visão Geral.
    const d = await data()
    expect(d.summary.unlaunched).toMatchObject({
      total: overview.unlaunchedCompleted,
      orders: overview.unlaunchedCompletedOrders,
      releasableNow: overview.unlaunchedCompletedReleasable,
      awaitingReceipt: overview.unlaunchedCompletedAwaiting
    })
  })
})

describe('GET /api/reports/commissions-by-completion', () => {
  it('400 sem período (dateFrom ou dateTo) e 400 com período inválido', async () => {
    expect((await callHandler('server/api/reports/commissions-by-completion.get.ts', fakeEvent({ cookies, query: {} }))).status).toBe(400)
    expect((await callHandler('server/api/reports/commissions-by-completion.get.ts', fakeEvent({ cookies, query: { dateFrom: '2026-03-01' } }))).status).toBe(400)
    expect((await get({ dateFrom: '2026-04-01', dateTo: '2026-03-01' })).status).toBe(400)
  })

  it('sem autenticação não executa', async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'x' } })
    expect((await get()).status).toBeGreaterThanOrEqual(400)
  })

  it('itens, estados, liberável e summary do conjunto completo', async () => {
    const d = await data({ sortBy: 'order', sortOrder: 'asc' })
    const k = byKey(d)
    expect(Object.keys(k).sort()).toEqual(['1|e1', '2|e1', '3|e1', '4|e1', '4|e2', '8|e1', '9|e1'].sort())
    expect(k['1|e1']).toMatchObject({ orderId: 'O1', orderStatus: 'completed', entitled: 40, launched: 0, remaining: 40, state: 'unlaunched', employeeName: 'Ana', paymentMethod: 'pix', completionDate: '2026-03-10' })
    expect(k['2|e1']).toMatchObject({ state: 'launched', remaining: 0, orderPaymentStatus: 'paid' })
    expect(k['3|e1']).toMatchObject({ state: 'partial', launched: 15, remaining: 25 })
    expect(k['4|e2']).toMatchObject({ entitled: 0, launched: 10, noEntitlement: true, state: 'launched', employeeName: 'Bruno' })
    expect(k['9|e1']).toMatchObject({ releaseMode: 'full', releasableNow: 40 })
    // Restante: O1 40 + O3 25 + O4(e1) 40 + O8 40 + O9 40 = 185; liberável: 0+0+0+20+40 = 60.
    expect(d.summary).toMatchObject({
      orders: 6, ordersLaunched: 3, ordersUnlaunched: 5, launchedTotal: 65,
      launchedPaid: 40, launchedPending: 25, // r2 paga (40); r3 (15) e r4 (10) pendentes; a cancelada não conta
      unlaunched: { total: 185, orders: 5, releasableNow: 60, awaitingReceipt: 125 }
    })
    expect(d.truncated).toBe(false)
    expect(d.items.map((i: any) => i.orderNumber)).toEqual(['1', '2', '3', '4', '4', '8', '9'])
  })

  it('isolamento: OS, lançamentos e funcionários de outra organização ficam de fora', async () => {
    const d = await data()
    expect(d.items.some((i: any) => i.orderId === 'O7' || i.employeeId === 'e3')).toBe(false)
    expect(d.employees.map((e: any) => e.value).sort()).toEqual(['e1', 'e2'])
    expect(d.summary.launchedTotal).toBe(65) // os 99 da org-b não entram
  })

  it('status de OS fora do conjunto são descartados; subconjunto filtra', async () => {
    const all = await data({ orderStatus: ['in_progress', 'cancelled', 'estimate'] }) // tudo descartado = os três padrão
    expect(all.summary.orders).toBe(6)
    const inv = await data({ orderStatus: ['invoiced', 'in_progress'] })
    expect(inv.items.map((i: any) => i.orderId)).toEqual(['O3'])
    const del = await data({ orderStatus: 'delivered' })
    expect(del.items.map((i: any) => i.orderId)).toEqual(['O9'])
  })

  it('filtros: funcionário, pagamento da OS, forma de pagamento, situação e busca', async () => {
    expect((await data({ employeeIds: ['e2'] })).items.map((i: any) => i.orderId)).toEqual(['O4'])
    expect((await data({ paymentStatusFilters: ['paid'] })).items.map((i: any) => i.orderId)).toEqual(['O2'])
    expect((await data({ paymentMethods: ['cash'] })).items.map((i: any) => i.orderId)).toEqual(['O2'])
    expect((await data({ paymentMethods: ['no_payment_method'] })).items.map((i: any) => i.orderId)).toEqual(['O8'])
    const un = await data({ launchState: 'unlaunched', sortBy: 'order', sortOrder: 'asc' })
    expect(un.items.map((i: any) => i.orderId)).toEqual(['O1', 'O3', 'O4', 'O8', 'O9'])
    const la = await data({ launchState: 'launched', sortBy: 'order', sortOrder: 'asc' })
    expect(la.items.map((i: any) => `${i.orderId}|${i.employeeId}`)).toEqual(['O2|e1', 'O3|e1', 'O4|e2'])
    expect((await data({ searchTerm: 'bruno' })).items.map((i: any) => i.orderId)).toEqual(['O4'])
    expect((await data({ searchTerm: '9' })).items.map((i: any) => i.orderId)).toEqual(['O9'])
    // Summary acompanha os filtros (conjunto filtrado completo).
    expect((await data({ employeeIds: ['e2'] })).summary).toMatchObject({ orders: 1, launchedTotal: 10, unlaunched: { total: 0, orders: 0 } })
  })

  it('ordenação por restante e por funcionário', async () => {
    const rem = await data({ sortBy: 'remaining', sortOrder: 'desc' })
    expect(rem.items[0].remaining).toBe(40)
    expect(rem.items.at(-1).remaining).toBe(0)
    const emp = await data({ sortBy: 'employee', sortOrder: 'desc' })
    expect(emp.items[0].employeeName).toBe('Bruno')
    const inv = await data({ sortBy: 'invalido' }) // cai em conclusão
    expect(inv.items).toHaveLength(7)
  })

  it('teto de linhas: truncated=true e summary continua sobre o conjunto completo', async () => {
    const { buildCommissionCompletionReport } = await import('../../../server/utils/commission-unlaunched-list')
    const rep = await buildCommissionCompletionReport(fake.client as any, 'org-a', {
      fromKey: range.dateFrom, toKey: range.dateTo, sortBy: 'order', sortOrder: 'asc', limit: 3,
      filters: { employeeIds: [], orderStatuses: [], paymentStatusFilters: [], paymentMethods: [], launchState: 'all', searchTerm: '' }
    })
    expect(rep.items).toHaveLength(3)
    expect(rep.truncated).toBe(true)
    expect(rep.summary.orders).toBe(6)
    expect(rep.summary.unlaunched.total).toBe(185)
  })
})
