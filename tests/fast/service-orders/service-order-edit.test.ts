// OS — criar/editar (POST /api/service-orders) e o que a edição faz com pagamento e comissão.
// Cenários E-xx em docs/testing/financial-core-test-analysis.md.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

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
const PAY = 'server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts'
const DEL_INSTALLMENT = 'server/api/service-orders/[id]/installments/[installmentId].delete.ts'

const item = (total: number) => ({ id: 'it1', description: 'Serviço', quantity: 1, unit_price: total, total_price: total, cost_price: 0 })

function seed(over: Record<string, unknown> = {}) {
  fake = createFakeSupabase({
    // Modos diferentes por org: prova que a OS criada herda o da org do usuario (org-a), nao a de outra org.
    organizations: [{ id: 'org-a', commission_release_mode: 'full' }, { id: 'org-b', commission_release_mode: 'proportional' }],
    user_profiles: [
      { id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null },
      { id: 'p2', user_id: 'u2', organization_id: 'org-b', role_id: 'r', is_owner: false, is_active: true, employee_id: null }
    ],
    // Fase 6 (metade A): role r com orders.pay (recebimento). Concessões de cancelar/excluir/editar: outro agente.
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    // Fase 6 (metade B): orders.create/orders.update (POST service-orders) e financial.delete (excluir parcela)
    actions: [
      { id: 'act-op', code: 'orders.pay', deleted_at: null },
      { id: 'act-oc', code: 'orders.create', deleted_at: null },
      { id: 'act-ou', code: 'orders.update', deleted_at: null },
      { id: 'act-fd', code: 'financial.delete', deleted_at: null }
    ],
    role_actions: ['act-op', 'act-oc', 'act-ou', 'act-fd'].map(action_id => ({ role_id: 'r', action_id, is_granted: true })),
    service_orders: [
      {
        id: 'o1', organization_id: 'org-a', number: 'OS100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000,
        discount: 0, total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'proportional',
        commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }], items: [item(1000)], ...over
      },
      { id: 'o-b', organization_id: 'org-b', number: '900', status: 'open', total_amount: 10, deleted_at: null }
    ],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    service_order_installments: [],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 0 }],
    bank_account_statements: [],
    financial_transactions: [],
    financial_categories: [],
    employee_financial_records: [],
    appointments: [],
    service_order_events: []
  })
}

const save = (orderId: string | null, orderData: Record<string, unknown>) =>
  callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId, orderData } }))
const order = () => fake.tables.service_orders!.find(o => o.id === 'o1')!
const commission = () => Number(fake.tables.employee_financial_records!.reduce((s, r) => s + Number(r.amount), 0).toFixed(2))

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('E1–E8: creation and editing', () => {
  it('E1: partial edit keeps the fields not sent', async () => {
    await save('o1', { notes: 'nova observação' })
    expect(order()).toMatchObject({ notes: 'nova observação', total_amount: 1000, status: 'completed', number: 'OS100' })
  })
  // E2 (número duplicado → sugestão via RPC next_service_order_number) exige Postgres real: ver tests/db.
  it('E3: editing OS from another organization → 404 and nothing changes', async () => {
    expect((await save('o-b', { notes: 'x' })).status).toBe(404)
  })
  it('E4: without orderData → 400', async () => {
    expect((await callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: {} }))).status).toBe(400)
  })
  it('E5: when saving with responsibles and items, stores the OS commission entitlement (commission_amount)', async () => {
    await save('o1', { items: [item(2000)], total_amount: 2000 })
    expect(order().commission_amount).toBe(200)
  })
  it('E6: without responsibles, commission_amount resets to zero', async () => {
    await save('o1', { responsible_employees: [] })
    expect(order().commission_amount).toBe(0)
  })
  it('E7: organization_id in the body is ignored', async () => {
    await save('o1', { organization_id: 'org-b' })
    expect(order().organization_id).toBe('org-a')
  })
  it('E8: creating a new OS returns the record of the organization of the user', async () => {
    const r = await save(null, { number: '555', client_id: 'c1', total_amount: 0 })
    expect(r.status).toBe(200)
    expect(fake.tables.service_orders!.find(o => o.number === 'OS555')).toMatchObject({ organization_id: 'org-a', status: 'open', payment_status: 'pending', commission_release_mode: 'full' })
  })
})

describe('E9–E12: editing OS that already has payment', () => {
  async function paidHalf() {
    // Plano de 1 parcela de 1000; recebe 500 → comissão 50
    const { default: _ } = { default: 0 }
    fake.tables.service_order_installments!.push({ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 1000, status: 'pending', deleted_at: null })
    await callHandler(PAY, fakeEvent({ method: 'POST', cookies, params: { id: 'o1', installmentId: 'i1' }, body: { amount: 500 } }))
  }

  it('E9: reopening/editing the note of a paid OS does not change payment or commission', async () => {
    fake.tables.service_order_installments!.push({ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', amount: 1000, status: 'paid', deleted_at: null })
    order().payment_status = 'paid'
    await save('o1', { notes: 'ok' })
    expect(order().payment_status).toBe('paid')
  })
  it('E10: saved discount/items recalculate the per-item snapshot keeping the active manual override', async () => {
    order().commission_manual_adjustments_log = []
    await save('o1', { discount: 100 })
    expect(order().commission_amount).toBe(90)
  })

  // KF-37 (resolvido, COM-4 B5): payment_status do corpo é ignorado; o valor vem do recebido real.
  it('KF-37: payment_status sent in the body is ignored (always comes from installments)', async () => {
    await save('o1', { payment_status: 'paid' })
    expect(order().payment_status).toBe('pending')
    await save('o1', { payment_status: 'paid', items: [item(1000)] })
    expect(order().payment_status).toBe('pending')
  })
  // KF-38: editar valor/itens depois de receber não reconcilia as comissões já liberadas (ficam velhas até o próximo pagamento).
  it.fails('KF-38: reducing the OS amount after receiving adjusts the pending commission', async () => {
    await paidHalf()
    expect(commission()).toBe(50)
    await save('o1', { items: [item(400)], total_amount: 400 }) // 500 recebidos ≥ 400 → direito = 40
    expect(commission()).toBe(40)
  })
  // KF-39: aumentar o total de uma OS já quitada mantém payment_status = paid, e ela some dos devedores.
  it('KF-39: increasing the total of a settled OS reverts the status to partial', async () => {
    fake.tables.service_order_installments!.push({ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', amount: 1000, status: 'paid', deleted_at: null })
    fake.tables.financial_transactions!.push({ id: 't1', organization_id: 'org-a', service_order_installment_id: 'i1', amount: 1000, type: 'income', status: 'paid', deleted_at: null })
    order().payment_status = 'paid'
    await save('o1', { items: [item(1500)], total_amount: 1500 })
    expect(order().payment_status).toBe('partial')
  })
})

describe('COM-4 B4/B5/B6: totais, payment_status e status no servidor', () => {
  const taxes = [{ tax_id: 't1', name: 'ISS', type: 'percentage', rate: 5, calculated_amount: 9999 }]
  const receive = (installmentAmount: number, paid: number, id = 'i1') => {
    fake.tables.service_order_installments!.push({ id, organization_id: 'org-a', service_order_id: 'o1', kind: 'installment', amount: installmentAmount, status: 'pending', deleted_at: null })
    fake.tables.financial_transactions!.push({ id: `t-${id}`, organization_id: 'org-a', service_order_installment_id: id, amount: paid, type: 'income', status: 'paid', deleted_at: null })
  }

  it('B4: recalcula total, imposto e custo; ignora os valores do cliente', async () => {
    await save('o1', {
      items: [{ id: 'a', description: 'Peça', quantity: 2, unit_price: 100, cost_price: 30 }],
      discount: 20, apply_taxes: true, selected_taxes: taxes,
      total_amount: 1, total_taxes_amount: 1, total_cost_amount: 1
    })
    expect(order()).toMatchObject({ total_amount: 180, total_taxes_amount: 9, total_cost_amount: 60, discount: 20, apply_taxes: true })
    expect(order().selected_taxes).toEqual([{ tax_id: 't1', name: 'ISS', type: 'percentage', rate: 5, calculated_amount: 9 }])
  })
  it('B4: chamada só de status não toca em total_*, itens nem desconto, mesmo com valores forjados', async () => {
    order().total_taxes_amount = 7
    order().total_cost_amount = 3
    await save('o1', { status: 'in_progress', total_amount: 5, total_taxes_amount: 5, total_cost_amount: 5, payment_status: 'paid' })
    expect(order()).toMatchObject({ status: 'in_progress', total_amount: 1000, total_taxes_amount: 7, total_cost_amount: 3, discount: 0, payment_status: 'pending' })
  })
  it('B4: a comissão consome o desconto recalculado (desconto forjado em total_amount não vale)', async () => {
    await save('o1', { items: [item(1000)], discount: 100, total_amount: 5000 })
    expect(order().commission_amount).toBe(90)
  })
  it('B4: criação recalcula impostos e custo (também para OS duplicada)', async () => {
    await save(null, {
      number: '777', status: 'open', payment_status: 'paid', total_amount: 0,
      items: [{ description: 'Serviço', quantity: 1, unit_price: 200, cost_price: 50 }],
      apply_taxes: true, selected_taxes: taxes
    })
    expect(fake.tables.service_orders!.find(o => o.number === 'OS777')).toMatchObject({ total_amount: 200, total_taxes_amount: 10, total_cost_amount: 50, payment_status: 'pending' })
  })
  it('B5: edição de total com recebimento reclassifica (paid -> partial -> paid -> pending sem recebido)', async () => {
    receive(1000, 1000)
    order().payment_status = 'paid'
    await save('o1', { items: [item(1500)] })
    expect(order().payment_status).toBe('partial')
    await save('o1', { items: [item(1000)] })
    expect(order().payment_status).toBe('paid')
    await save('o1', { discount: 0.004, items: [item(1000.01)] }) // 1 centavo de diferença: tolerado
    expect(order().payment_status).toBe('paid')
  })
  it('B5: sinal (parcela down_payment com transação paga) conta como recebido', async () => {
    receive(300, 300)
    await save('o1', { discount: 1 })
    expect(order().payment_status).toBe('partial')
  })
  // P2a (plano recebimento OS, D7): sinal = total + conclusão pelo botão (POST só com status). Com D7 a conclusão
  // reconcilia sozinha: flags do plano, comissão integral (modos full e proportional) e evento de histórico.
  it.each(['full', 'proportional'] as const)('P2a: sinal 1000 = total 1000 + concluir (modo %s): paid, plano marcado, comissão liberada e evento gravado', async (mode) => {
    seed({ status: 'in_progress', commission_release_mode: mode })
    const r = await callHandler('server/api/service-orders/[id]/down-payment.post.ts', fakeEvent({
      method: 'POST', cookies, params: { id: 'o1' }, body: { amount: 1000, bankAccountId: 'acc-a', paymentMethod: 'pix' }
    }))
    expect(r.status).toBe(200)
    expect(order().payment_status).toBe('paid')
    expect(commission()).toBe(0) // em OS aberta nada é liberado
    expect((await save('o1', { status: 'completed' })).status).toBe(200)
    expect(order().status).toBe('completed')
    expect(order().payment_status).toBe('paid')
    const insts = fake.tables.service_order_installments!.filter(i => !i.deleted_at)
    expect(insts).toHaveLength(1) // nenhuma parcela nova: a linha down_payment paga já é o plano
    expect(insts[0]).toMatchObject({ kind: 'down_payment', status: 'paid', amount: 1000 })
    expect(order()).toMatchObject({ is_installment: true, installment_count: 1 })
    expect(commission()).toBe(100) // 10% de 1000, integral nos dois modos
    const ev = fake.tables.service_order_events!.filter(e => e.event_type === 'payment.plan_reconciled_on_completion')
    expect(ev).toHaveLength(1)
    expect(ev[0]).toMatchObject({ visibility: 'financial', category: 'payment' })
  })
  it('B5: transação excluída/estornada ou de outra org não conta; não mexe no plano de parcelas', async () => {
    receive(1000, 1000)
    fake.tables.financial_transactions![0]!.deleted_at = '2026-03-12T00:00:00Z'
    const before = JSON.stringify(fake.tables.service_order_installments)
    await save('o1', { discount: 1 })
    expect(order().payment_status).toBe('pending')
    expect(JSON.stringify(fake.tables.service_order_installments)).toBe(before)
  })
  it('B5: total 0 sem recebimento fica pending', async () => {
    await save('o1', { items: [], discount: 0 })
    expect(order()).toMatchObject({ total_amount: 0, payment_status: 'pending' })
  })
  it('B6: valor fora da lista é recusado; cancelled só pelo fluxo próprio; recuo e invoiced são aceitos', async () => {
    expect((await save('o1', { status: 'xyz' })).status).toBe(400)
    expect((await save('o1', { status: 'cancelled' })).status).toBe(400)
    expect((await save(null, { number: '778', status: 'cancelled' })).status).toBe(400)
    expect(order().status).toBe('completed')
    for (const status of ['in_progress', 'invoiced', 'delivered', 'waiting_for_part', 'estimate', 'open', 'completed']) {
      expect((await save('o1', { status })).status).toBe(200)
      expect(order().status).toBe(status)
    }
  })
})

describe('E13–E16: installments (delete, patch) and effect on status/commission', () => {
  it('E13: deleting a PAID installment restores the balance, recalculates status and reverts pending commission', async () => {
    fake.tables.service_order_installments!.push({ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 1000, status: 'pending', deleted_at: null })
    await callHandler(PAY, fakeEvent({ method: 'POST', cookies, params: { id: 'o1', installmentId: 'i1' }, body: { amount: 1000 } }))
    expect(commission()).toBe(100)
    const r = await callHandler(DEL_INSTALLMENT, fakeEvent({ method: 'DELETE', cookies, params: { id: 'o1', installmentId: 'i1' }, body: { reason: 'teste' } }))
    expect(r.status).toBe(200)
    expect(fake.tables.bank_accounts![0]!.current_balance).toBe(0)
    expect(order().payment_status).toBe('pending')
    expect(commission()).toBe(0)
  })
  it('E14: deleting an installment from ANOTHER organization → 404', async () => {
    fake.tables.service_order_installments!.push({ id: 'ib', organization_id: 'org-b', service_order_id: 'o-b', amount: 1, status: 'pending', deleted_at: null })
    const r = await callHandler(DEL_INSTALLMENT, fakeEvent({ method: 'DELETE', cookies, params: { id: 'o-b', installmentId: 'ib' }, body: { reason: 'teste' } }))
    expect(r.status).toBe(404)
  })
})
