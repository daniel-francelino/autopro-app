// PR-10 (US-10 / P1-1): editar OS com comissão liberada. Cenários P10-01..P10-22 de
// docs/testing/comissoes-cenarios-pr10-pr11.md. Testes RED escritos antes da implementação.
//
// DECISÕES ADOTADAS (propostas, a confirmar):
//  - D-1: status/total_amount recalculados no servidor. BLOQUEADO: não há fonte única da fórmula
//    (total = soma dos total_price - desconto existe só inline em CreateModal.vue; status é escolhido pelo
//    usuário no formulário, não derivado). P10-01, P10-02 e P10-22 ficam it.todo.
//  - D-2: status 'cancelled' vindo da edição => 400.
//  - D-3: uma notificação por destinatário e OS até novo `commission.recalculated` (consulta a notifications
//    por source + link_path + user_id, comparada ao último evento em service_order_events; sem coluna nova).
//  - D-4: o autor da edição não é notificado.
//  - Retorno: `commissionsStale: true` quando a OS tem comissão liberada (registros não excluídos).
//  - Notificação: type 'system', channels ['in_app'], category 'commissions', source 'service_order',
//    link_path '/app/service-orders?id=<id>' (mesma rota usada pelas telas de relatório), sem e-mail.
//  - Destinatários: admin da org (role de sistema 'admin') + ativos com 'financial.update'; org isolada.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { read } from '../../support/source-scan'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) =>
    new Map(ids.map(id => [id, [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true }]]))),
  resolveCommissionPlanRules: vi.fn(async () => []),
  fetchCommissionPlan: vi.fn(async () => null)
}))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const SAVE = 'server/api/service-orders/index.post.ts'
const EFR = 'employee_financial_records'
const NOTIF = 'notifications'
const item = (total: number) => ({ id: 'it1', description: 'Serviço', quantity: 1, unit_price: total, total_price: total, cost_price: 0 })
const profile = (user_id: string, organization_id: string, role_id: string, extra: Record<string, unknown> = {}) =>
  ({ id: `p-${user_id}`, user_id, organization_id, role_id, is_owner: false, is_active: true, employee_id: null, ...extra })
const rec = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, organization_id: 'org-a', service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', deleted_at: null, ...extra })

function seed(opts: { withCommissions?: boolean } = {}) {
  const withCommissions = opts.withCommissions ?? true
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [
      profile('u-att', 'org-a', 'r-att'),
      profile('u-admin', 'org-a', 'r-admin'),
      profile('u-fin', 'org-a', 'r-fin'),
      profile('u-fin-off', 'org-a', 'r-fin', { is_active: false }),
      profile('u-none', 'org-a', 'r-none'),
      profile('u-b-admin', 'org-b', 'r-admin')
    ],
    roles: [
      { id: 'r-att', name: 'atendente', is_system_role: false },
      { id: 'r-admin', name: 'admin', is_system_role: true },
      { id: 'r-fin', name: 'financeiro', is_system_role: false },
      { id: 'r-none', name: 'sem-acesso', is_system_role: false }
    ],
    actions: [
      { id: 'a-ou', code: 'orders.update', deleted_at: null },
      { id: 'a-oc', code: 'orders.create', deleted_at: null },
      { id: 'a-fu', code: 'financial.update', deleted_at: null }
    ],
    role_actions: [
      { role_id: 'r-att', action_id: 'a-ou', is_granted: true },
      { role_id: 'r-att', action_id: 'a-oc', is_granted: true },
      { role_id: 'r-fin', action_id: 'a-fu', is_granted: true },
      { role_id: 'r-fin', action_id: 'a-ou', is_granted: true },
      // admin também tem financial.update: não pode gerar duplicata
      { role_id: 'r-admin', action_id: 'a-fu', is_granted: true }
    ],
    service_orders: [
      {
        id: 'o1', organization_id: 'org-a', number: 'OS100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000,
        discount: 0, total_taxes_amount: 0, payment_status: 'paid', deleted_at: null, commission_release_mode: 'proportional',
        commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }], items: [item(1000)]
      },
      { id: 'o-b', organization_id: 'org-b', number: '900', status: 'open', total_amount: 10, deleted_at: null, items: [], responsible_employees: [] }
    ],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    employee_financial_records: withCommissions
      ? [rec('c1', { amount: 60 }), rec('c2', { amount: 40, status: 'paid' }), rec('c-b', { organization_id: 'org-b', service_order_id: 'o-b' })]
      : [],
    service_order_events: [],
    notifications: [],
    appointments: []
  })
}

const as = (userId: string) => auth.getUser.mockResolvedValue({ data: { user: { id: userId, email: `${userId}@a.com` } }, error: null })
let seq = 0
// F-1: só edição que altera insumo da comissão notifica; cada edição muda o desconto.
const bump = () => ({ discount: ++seq })
const save = (orderId: string | null, orderData: Record<string, unknown>) =>
  callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId, orderData: orderId ? { ...bump(), ...orderData } : orderData } }))
const order = () => fake.tables.service_orders!.find(o => o.id === 'o1')!
const notifs = () => fake.tables[NOTIF] ?? []
const recipients = () => notifs().map(n => n.user_id as string).sort()

beforeEach(() => {
  vi.restoreAllMocks()
  seed()
  as('u-att')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('P10-01/02/22: status e total_amount no servidor (COM-4)', () => {
  it('P10-01: total_amount/total_taxes_amount/total_cost_amount forjados são ignorados; grava o recalculado dos itens', async () => {
    const r = await save('o1', { items: [item(2000)], total_amount: 1, total_taxes_amount: 999, total_cost_amount: 888, discount: 100 })
    expect(r.status).toBe(200)
    expect(order()).toMatchObject({ total_amount: 1900, total_taxes_amount: 0, total_cost_amount: 0, discount: 100 })
  })
  it('P10-02 (redefinido): status fora da lista é recusado (400) e nada muda; recuo de etapa é permitido', async () => {
    expect((await save('o1', { status: 'forjado' })).status).toBe(400)
    expect(order().status).toBe('completed')
    expect((await save('o1', { status: 'in_progress' })).status).toBe(200)
    expect(order().status).toBe('in_progress')
  })
  it('P10-22: estático, o handler não lê status/total_*/discount/payment_status pelo keepExisting sem passar pelo motor', () => {
    const src = read(SAVE)
    for (const key of ['total_amount', 'total_taxes_amount', 'total_cost_amount', 'discount', 'payment_status', 'selected_taxes', 'apply_taxes']) {
      expect(src).not.toMatch(new RegExp(`keepExisting\\('${key}'`))
      expect(src).not.toMatch(new RegExp(`pickValue\\('${key}'`))
    }
    expect(src).toMatch(/computeServiceOrderTotals/)
  })
})

describe('P10-03: status cancelled na edição', () => {
  it('P10-03: status=cancelled => 400, OS e comissões intactos, nenhuma notificação', async () => {
    const before = JSON.stringify(fake.tables[EFR])
    const r = await save('o1', { status: 'cancelled', notes: 'x' })
    expect(r.status).toBe(400)
    expect(order()).toMatchObject({ status: 'completed' })
    expect(order().notes).toBeUndefined()
    expect(JSON.stringify(fake.tables[EFR])).toBe(before)
    expect(notifs()).toHaveLength(0)
  })
  it('P10-03b: também sem comissão liberada => 400', async () => {
    seed({ withCommissions: false })
    expect((await save('o1', { status: 'cancelled' })).status).toBe(400)
  })
})

describe('P10-04/05: edição com comissão liberada', () => {
  it('P10-04: edita nota/itens e não toca nos registros de comissão (caracterização)', async () => {
    const before = JSON.stringify(fake.tables[EFR])
    const r = await save('o1', { notes: 'nova', items: [item(2000)], total_amount: 2000 })
    expect(r.status).toBe(200)
    expect(order().notes).toBe('nova')
    expect(JSON.stringify(fake.tables[EFR])).toBe(before)
    expect(fake.writes.filter(w => w.table === EFR)).toHaveLength(0)
  })
  it('P10-05: resposta traz commissionsStale=true quando há comissão liberada', async () => {
    const r = await save('o1', { notes: 'nova' })
    expect((r.body as Record<string, unknown>).commissionsStale).toBe(true)
  })
  it('P10-05b: sem comissão liberada => indicador falso/ausente', async () => {
    seed({ withCommissions: false })
    const r = await save('o1', { notes: 'nova' })
    expect((r.body as Record<string, unknown>).commissionsStale).toBeFalsy()
  })
  it('P10-05c: registros excluídos (deleted_at) não contam como liberada', async () => {
    fake.tables[EFR]!.forEach((r) => { r.deleted_at = '2026-03-12T00:00:00Z' })
    const r = await save('o1', { notes: 'nova' })
    expect((r.body as Record<string, unknown>).commissionsStale).toBeFalsy()
    expect(notifs()).toHaveLength(0)
  })
})

// D5 (KF-38): edição com recebimento e OS em status liberável recalcula as comissões PENDENTES; pagas nunca mudam.
describe('D5: recálculo automático das pendentes ao editar', () => {
  const paidInstallment = (amount: number) => ({ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', status: 'paid', amount, deleted_at: null })
  const efr = () => (fake.tables[EFR] ?? []).filter(r => r.service_order_id === 'o1' && r.organization_id === 'org-a')
  const byId = (id: string) => fake.tables[EFR]!.find(r => r.id === id)

  it('D5-1: itens reduzidos (recebido 100%): pendente reduzida, paga intacta, sem aviso nem stale', async () => {
    fake.tables.service_order_installments = [paidInstallment(1000)]
    const r = await save('o1', { items: [item(500)], discount: 0 })
    const body = r.body as Record<string, unknown>
    expect(r.status).toBe(200)
    expect(byId('c1')!.amount).toBe(10)
    expect(byId('c2')).toMatchObject({ amount: 40, status: 'paid' })
    expect(body.warnings).toEqual([])
    expect(body.commissionsStale).toBe(false)
  })
  it('D5-2: redução abaixo do já pago: pendente recolhida, paga intacta, aviso de conciliação e stale=true (+ notificação)', async () => {
    fake.tables.service_order_installments = [paidInstallment(1000)]
    const r = await save('o1', { items: [item(200)] })
    const body = r.body as Record<string, unknown>
    expect(byId('c1')).toBeUndefined()
    expect(byId('c2')).toMatchObject({ amount: 40, status: 'paid' })
    expect((body.warnings as string[]).some(w => w.includes('Ana'))).toBe(true)
    expect(body.commissionsStale).toBe(true)
    expect(notifs().length).toBeGreaterThan(0)
  })
  it('D5-3: aumento do total: gera pendente adicional para o delta; paga intacta', async () => {
    fake.tables.service_order_installments = [paidInstallment(2000)]
    await save('o1', { items: [item(2000)], discount: 0 })
    expect(byId('c2')).toMatchObject({ amount: 40, status: 'paid' })
    expect(byId('c1')!.amount).toBe(60)
    expect(efr().filter(r => r.status === 'pending').reduce((a, r) => a + Number(r.amount), 0)).toBe(160)
  })
  it('D5-4: OS aberta com recebimento: nenhuma comissão criada ou alterada; sem stale nem recálculo', async () => {
    seed({ withCommissions: false })
    order().status = 'open'
    fake.tables.service_order_installments = [paidInstallment(1000)]
    const r = await save('o1', { items: [item(2000)] })
    const body = r.body as Record<string, unknown>
    expect(r.status).toBe(200)
    expect(efr()).toHaveLength(0)
    expect(body.commissionsStale).toBe(false)
    expect(body.commissionsRecalculated).toBe(false)
  })
  it('D5-5: OS concluída sem recebimento: comissões intactas (comportamento anterior)', async () => {
    const before = JSON.stringify(fake.tables[EFR])
    await save('o1', { items: [item(2000)] })
    expect(JSON.stringify(fake.tables[EFR])).toBe(before)
  })
  it('D5-5b (F5): modo full sem parcela paga e sem comissão: a edição não cria comissão', async () => {
    seed({ withCommissions: false })
    order().commission_release_mode = 'full'
    await save('o1', { items: [item(2000)], discount: 0 })
    expect(efr()).toHaveLength(0)
  })
  it('D5-6: falha no recálculo não derruba a edição: 200, OS salva, warning pt-BR, stale por fallback', async () => {
    fake.tables.service_order_installments = [paidInstallment(2000)]
    fake.failNext(EFR, 'boom', { op: 'insert' })
    const r = await save('o1', { items: [item(2000)], discount: 0, notes: 'salva' })
    const body = r.body as Record<string, unknown>
    expect(r.status).toBe(200)
    expect(order().notes).toBe('salva')
    expect((body.warnings as string[]).some(w => w.startsWith('Falha ao recalcular as comissões'))).toBe(true)
    expect(body.commissionsStale).toBe(true)
    expect(body.commissionsRecalculated).toBe(false)
  })
  it('D5-7: o endpoint chamado duas vezes é idempotente (sem duplicar pendentes)', async () => {
    fake.tables.service_order_installments = [paidInstallment(1000)]
    await save('o1', { items: [item(500)], discount: 0 })
    const snapshot = JSON.stringify(efr().map(r => [r.id, r.amount, r.status]))
    await save('o1', { items: [item(500)], discount: 0, notes: 'de novo' })
    expect(JSON.stringify(efr().map(r => [r.id, r.amount, r.status]))).toBe(snapshot)
  })
  it('D5-8 (F3): resposta traz commissionsRecalculated e commission_amount atualizado', async () => {
    fake.tables.service_order_installments = [paidInstallment(1000)]
    const r = await save('o1', { items: [item(500)], discount: 0 })
    const body = r.body as { commissionsRecalculated: boolean, order: Record<string, unknown> }
    expect(body.commissionsRecalculated).toBe(true)
    expect(body.order.commission_amount).toBe(50)
  })
  it('D5-9 (F1a): funcionário removido da OS com comissão paga: aviso com nome, stale=true, paga intacta', async () => {
    fake.tables.employees!.push({ id: 'e2', organization_id: 'org-a', name: 'Bruno', deleted_at: null })
    fake.tables[EFR]!.push(rec('c-e2', { employee_id: 'e2', amount: 30, status: 'paid' }))
    fake.tables.service_order_installments = [paidInstallment(1000)]
    const r = await save('o1', { items: [item(500)], discount: 0 })
    const body = r.body as Record<string, unknown>
    expect(byId('c-e2')).toMatchObject({ amount: 30, status: 'paid' })
    expect(body.commissionsStale).toBe(true)
    expect((body.warnings as string[]).some(w => w.includes('Bruno'))).toBe(true)
  })
  it('D5-10 (F1b): funcionário inativo (excluído) com comissão paga: aviso com nome, stale=true', async () => {
    fake.tables.employees!.push({ id: 'e3', organization_id: 'org-a', name: 'Carla', deleted_at: '2026-01-01' })
    order().responsible_employees = [{ employee_id: 'e1' }, { employee_id: 'e3' }]
    fake.tables[EFR]!.push(rec('c-e3', { employee_id: 'e3', amount: 30, status: 'paid' }))
    fake.tables.service_order_installments = [paidInstallment(1000)]
    const r = await save('o1', { items: [item(500)], discount: 0 })
    const body = r.body as Record<string, unknown>
    expect(byId('c-e3')).toMatchObject({ amount: 30, status: 'paid' })
    expect(body.commissionsStale).toBe(true)
    expect((body.warnings as string[]).some(w => w.includes('Carla'))).toBe(true)
  })
})

describe('P10-06..P10-12: notificação no sistema', () => {
  it('P10-06: atendente sem financial.* edita (200) e a notificação é criada', async () => {
    const r = await save('o1', { notes: 'nova' })
    expect(r.status).toBe(200)
    expect(notifs().length).toBeGreaterThan(0)
  })

  it('P10-07: uma linha por destinatário (admin + financial.update), com org, link, categoria, texto e só in_app', async () => {
    await save('o1', { notes: 'nova' })
    expect(recipients()).toEqual(['u-admin', 'u-fin'])
    for (const n of notifs()) {
      expect(n).toMatchObject({
        organization_id: 'org-a',
        type: 'system',
        link_path: '/app/service-orders?id=o1',
        category: 'commissions',
        source: 'service_order'
      })
      expect(n.read_at ?? null).toBeNull()
      expect(n.channels).toEqual(['in_app'])
      // D-12 / COM-13: texto aprovado, literal
      expect(String(n.body)).toBe('A OS #OS100 foi editada e as comissões já geradas podem estar desatualizadas. Abra a OS, revise os valores e recalcule as comissões.')
    }
  })
  it('P10-07b: nenhum e-mail enviado (sem chamada de rede)', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    await save('o1', { notes: 'nova' })
    vi.unstubAllGlobals()
    expect(notifs().length).toBeGreaterThan(0) // vácuo-proof: houve notificação
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('P10-08: não notifica atendente, admin de outra org, inativo; sem duplicatas (admin com financial.update)', async () => {
    await save('o1', { notes: 'nova' })
    const r = recipients()
    expect(r).toEqual(['u-admin', 'u-fin'])
    expect(r).not.toContain('u-att')
    expect(r).not.toContain('u-b-admin')
    expect(r).not.toContain('u-fin-off')
    expect(r).not.toContain('u-none')
  })

  it('P10-09: OS sem comissão gerada => nenhuma notificação (hoje passa por vacuidade)', async () => {
    seed({ withCommissions: false })
    await save('o1', { notes: 'nova' })
    expect(notifs()).toHaveLength(0)
  })

  it('P10-10: duas edições seguidas sem recálculo => uma notificação por destinatário', async () => {
    await save('o1', { notes: 'a' })
    await save('o1', { notes: 'b' })
    expect(recipients()).toEqual(['u-admin', 'u-fin'])
  })

  it('P10-11: após novo commission.recalculated, a próxima edição notifica de novo', async () => {
    await save('o1', { notes: 'a' })
    expect(notifs()).toHaveLength(2)
    // O fake não carimba created_at: o teste fixa o instante da 1ª notificação e do recálculo posterior.
    notifs().forEach((n) => { n.created_at = '2026-03-11T10:00:00Z' })
    fake.tables.service_order_events!.push({
      id: 'ev1', organization_id: 'org-a', service_order_id: 'o1', event_type: 'commission.recalculated', occurred_at: '2026-03-11T12:00:00Z'
    })
    await save('o1', { notes: 'b' })
    expect(notifs()).toHaveLength(4)
    expect(recipients()).toEqual(['u-admin', 'u-admin', 'u-fin', 'u-fin'])
  })

  it('P10-12: admin edita => o autor não recebe; os demais sim (D-4)', async () => {
    as('u-admin')
    await callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId: 'o1', orderData: { ...bump(), notes: 'nova' } } }))
    expect(recipients()).toEqual(['u-fin'])
  })
})

describe('P10-13/14: falha ao notificar não falha a edição', () => {
  it('P10-13a: erro no insert de notifications => 200, OS salva, indicador presente, erro logado', async () => {
    fake.failNext(NOTIF, 'boom', { op: 'insert' })
    const r = await save('o1', { notes: 'salva' })
    expect(r.status).toBe(200)
    expect(order().notes).toBe('salva')
    expect((r.body as Record<string, unknown>).commissionsStale).toBe(true)
    const logged = (console.error as unknown as { mock: { calls: unknown[] } }).mock.calls.length
      + (console.warn as unknown as { mock: { calls: unknown[] } }).mock.calls.length
    expect(logged).toBeGreaterThan(0)
  })
  it('P10-13b: exceção ao tocar em notifications => 200 e OS salva', async () => {
    const realFrom = fake.client.from.bind(fake.client)
    vi.spyOn(fake.client, 'from').mockImplementation(((t: string) => {
      if (t === NOTIF) throw new Error('notifications down')
      return realFrom(t)
    }) as never)
    const r = await save('o1', { notes: 'salva' })
    expect(r.status).toBe(200)
    expect(order().notes).toBe('salva')
    expect((r.body as Record<string, unknown>).commissionsStale).toBe(true)
  })
  it('P10-14: falha ao listar destinatários (roles/actions/role_actions) => 200, OS salva e indicador', async () => {
    fake.tables.user_profiles!.push(profile('u-owner', 'org-a', 'r-att', { is_owner: true })) // owner não consulta roles no guard
    as('u-owner')
    const realFrom = fake.client.from.bind(fake.client)
    vi.spyOn(fake.client, 'from').mockImplementation(((t: string) => {
      if (['roles', 'actions', 'role_actions'].includes(t)) throw new Error('permissions query down')
      return realFrom(t)
    }) as never)
    const r = await callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId: 'o1', orderData: { ...bump(), notes: 'salva' } } }))
    expect(r.status).toBe(200)
    expect(order().notes).toBe('salva')
    expect((r.body as Record<string, unknown>).commissionsStale).toBe(true)
  })
})

describe('P10-15..P10-17: permissões, isolamento e criação', () => {
  it('P10-15: sem orders.update => 403, sem notificação e sem alteração', async () => {
    as('u-none')
    const r = await callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId: 'o1', orderData: { ...bump(), notes: 'x' } } }))
    expect(r.status).toBe(403)
    expect(order().notes).toBeUndefined()
    expect(notifs()).toHaveLength(0)
  })
  it('P10-16: OS de outra org => 404 e nenhuma notificação em nenhuma org', async () => {
    const r = await save('o-b', { notes: 'x' })
    expect(r.status).toBe(404)
    expect(notifs()).toHaveLength(0)
  })
  it('P10-17: criação (sem orderId) não notifica', async () => {
    const r = await save(null, { number: '555', client_id: 'c1', total_amount: 0 })
    expect(r.status).toBe(200)
    expect(notifs()).toHaveLength(0)
  })
})

describe('P10-21: aviso na interface (estático)', () => {
  it('P10-21: há aviso "comissões podem estar desatualizadas" ligado a commissionsStale e ao modal de recálculo', () => {
    const files = [
      'app/components/service-orders/OSCommissionsRecalcModal.vue',
      'app/components/service-orders/CreateModal.vue',
      'app/components/service-orders/detail/Modal.vue',
      'app/components/service-orders/detail/OSCommissionsCard.vue'
    ]
    const withWarning = files.map(f => ({ f, src: read(f) })).filter(x => /desatualizad/i.test(x.src))
    expect(withWarning.length, 'nenhum componente tem o aviso de comissões desatualizadas').toBeGreaterThan(0)
    const wired = withWarning.some(x => /commissionsStale/.test(x.src) && /Recalc/.test(x.src))
    expect(wired, 'aviso deve usar commissionsStale e abrir o modal de recálculo').toBe(true)
  })
})
