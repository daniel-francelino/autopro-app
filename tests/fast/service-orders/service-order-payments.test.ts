// OS → pagamentos → comissão, ponta a ponta nos handlers reais (banco em memória).
// Aqui a liberação de comissão NÃO é mockada: só a busca das regras (employee-commission-plans).
// Cenários P-xx documentados em docs/testing/financial-core-test-analysis.md.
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
const H = {
  process: 'server/api/service-orders/[id]/process-payment.post.ts',
  down: 'server/api/service-orders/[id]/down-payment.post.ts',
  extra: 'server/api/service-orders/[id]/receive-extra-payment.post.ts',
  pay: 'server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts',
  undo: 'server/api/service-orders/[id]/payment.delete.ts',
  cancel: 'server/api/service-orders/[id]/cancel.post.ts'
}

function seed(orderOverrides: Record<string, unknown> = {}, orgMode: 'proportional' | 'full' = 'proportional') {
  fake = createFakeSupabase({
    organizations: seedOrganizations(orgMode),
    user_profiles: [
      { id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null },
      { id: 'p2', user_id: 'u2', organization_id: 'org-b', role_id: 'r', is_owner: false, is_active: true, employee_id: null }
    ],
    // Fase 6 (metade A): role r com orders.pay (recebimento). Concessões de cancelar/excluir/editar: outro agente.
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    // Fase 6 (metade B): orders.cancel (estorno de pagamento, payment.delete)
    actions: [
      { id: 'act-op', code: 'orders.pay', deleted_at: null },
      { id: 'act-oc', code: 'orders.cancel', deleted_at: null }
    ],
    role_actions: [
      { role_id: 'r', action_id: 'act-op', is_granted: true },
      { role_id: 'r', action_id: 'act-oc', is_granted: true }
    ],
    service_orders: [
      {
        id: 'o1', organization_id: 'org-a', number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000,
        discount: 0, total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'proportional',
        commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }],
        items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }], ...orderOverrides
      },
      { id: 'o-open', organization_id: 'org-a', number: '101', status: 'in_progress', entry_date: '2026-03-10', total_amount: 500, payment_status: 'pending', deleted_at: null },
      { id: 'o-b', organization_id: 'org-b', number: '900', status: 'completed', total_amount: 500, payment_status: 'pending', deleted_at: null }
    ],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    service_order_installments: [],
    bank_accounts: [
      { id: 'acc-a', organization_id: 'org-a', current_balance: 1000 },
      { id: 'acc-b', organization_id: 'org-b', current_balance: 50 }
    ],
    bank_account_statements: [],
    financial_transactions: [],
    financial_categories: [],
    employee_financial_records: []
  })
}

const call = (file: string, params: Record<string, string>, body?: unknown, method = 'POST') =>
  callHandler(file, fakeEvent({ method, cookies, params, body }))
const processPayment = (id: string, body: unknown) => call(H.process, { id }, body)
const down = (id: string, body: unknown) => call(H.down, { id }, body)
const extra = (id: string, body: unknown) => call(H.extra, { id }, body)
const payInst = (id: string, installmentId: string, body?: unknown) => call(H.pay, { id, installmentId }, body ?? {})

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  auth.refreshSession.mockReset()
})

const order = (id = 'o1') => fake.tables.service_orders!.find(o => o.id === id)!
const balance = (id = 'acc-a') => fake.tables.bank_accounts!.find(a => a.id === id)!.current_balance as number
const incomes = () => fake.tables.financial_transactions!.filter(t => t.type === 'income' && !t.deleted_at)
const paidIncome = () => Number(incomes().filter(t => t.status === 'paid').reduce((s, t) => s + Number(t.amount), 0).toFixed(2))
const commission = () => Number(fake.tables.employee_financial_records!.filter(r => r.record_type === 'commission').reduce((s, r) => s + Number(r.amount), 0).toFixed(2))
const inst = () => fake.tables.service_order_installments!.filter(i => !i.deleted_at)

/** Invariante central: o que a OS diz que recebeu == transações pagas == variação do saldo == extrato. */
function expectMoneyConsistent(startingBalance = 1000) {
  const stmtSum = Number(fake.tables.bank_account_statements!.reduce((s, x) => s + Number(x.amount), 0).toFixed(2))
  expect(Number((balance() - startingBalance).toFixed(2))).toBe(stmtSum)
  expect(stmtSum).toBe(paidIncome())
}

describe('P1–P8: down payment', () => {
  const body = { amount: 200, bankAccountId: 'acc-a', paymentMethod: 'pix' }

  it('P1: down payment on open OS moves balance/statement and reclassifies payment_status to partial (FA-06/D2)', async () => {
    const r = await down('o-open', body)
    expect(r.status).toBe(200)
    expect(balance()).toBe(1200)
    expect(order('o-open').payment_status).toBe('partial')
    expect(inst()[0]).toMatchObject({ kind: 'down_payment', status: 'paid', amount: 200 })
    expectMoneyConsistent()
  })
  it('P1b: sinal cobrindo o total da OS aberta => paid; segundo sinal mantém coerência', async () => {
    expect((await down('o-open', { ...body, amount: 500 })).status).toBe(200)
    expect(order('o-open').payment_status).toBe('paid')
  })
  it('P2: down payment on completed OS is refused (409)', async () => {
    expect((await down('o1', body)).status).toBe(409)
    expect(balance()).toBe(1000)
  })
  it.each([0, -10, 'abc', null, undefined])('P3: valor inválido (%s) → 400 e nada muda', async (amount) => {
    expect((await down('o-open', { ...body, amount })).status).toBe(400)
    expect(inst()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('P4: no bank account → 400', async () => {
    expect((await down('o-open', { amount: 100 })).status).toBe(400)
  })
  it('P5: account from another organization is refused and leaves no active orphan entry', async () => {
    const r = await down('o-open', { ...body, bankAccountId: 'acc-b' })
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(balance('acc-b')).toBe(50)
    expect(incomes().filter(t => t.status === 'paid')).toHaveLength(0)
  })
  it('P6: OS from another organization → 404', async () => {
    expect((await down('o-b', body)).status).toBe(404)
  })
  it('P7: two consecutive down payments number the installments 1 and 2', async () => {
    await down('o-open', body)
    await down('o-open', { ...body, amount: 50 })
    expect(inst().map(i => i.installment_number)).toEqual([1, 2])
    expect(balance()).toBe(1250)
  })
  it('D2: down payment above the current total is refused (409) and nothing is written', async () => {
    const r = await down('o-open', { ...body, amount: 500.01 })
    expect(r.status).toBe(409)
    expect(inst()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('D2b: second down payment is capped by total minus already received', async () => {
    await down('o-open', { ...body, amount: 300 })
    expect((await down('o-open', { ...body, amount: 200.01 })).status).toBe(409)
    expect((await down('o-open', { ...body, amount: 200 })).status).toBe(200)
    expect(order('o-open').payment_status).toBe('paid')
    expectMoneyConsistent()
  })
  it('P8: down payment + completion: the plan covers only the remainder and the received sum closes at the OS total', async () => {
    await down('o-open', body) // sinal de 200 em OS aberta (total 500)
    order('o-open').status = 'completed' // conclusão da OS
    const r = await processPayment('o-open', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 100, status: 'paid' }, { amount: 200 }] })
    expect(r.status).toBe(200)
    expect(paidIncome()).toBe(300) // sinal 200 + 1ª parcela 100; faltam 200
    expect(order('o-open').payment_status).toBe('partial')
    expectMoneyConsistent()
  })
  it('P8b: sinal 300 + total 1000: plano de 700 sem duplicar o sinal; recebido 1000/1000 e comissão proporcional final de 100%', async () => {
    order().status = 'in_progress'
    expect((await down('o1', { ...body, amount: 300 })).status).toBe(200)
    order().status = 'completed'
    const r = await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 700, status: 'paid' }] })
    expect(r.status).toBe(200)
    expect(inst().filter(i => i.kind === 'down_payment')).toHaveLength(1) // sinal não vira parcela duplicada
    expect(inst().filter(i => i.kind === 'down_payment')[0]).toMatchObject({ amount: 300 })
    expect(inst().reduce((s, i) => s + Number(i.amount), 0)).toBe(1000) // 300 + 700
    expect(paidIncome()).toBe(1000)
    expect(order().payment_status).toBe('paid')
    expect(commission()).toBe(100) // 10% de 1000, proporção 1000/1000
    expectMoneyConsistent()
  })
})

describe('P9–P16: process-payment (payment plan)', () => {
  const plan = (installments: unknown[]) => ({ paymentMethod: 'pix', bankAccountId: 'acc-a', installments })

  it('P9: paid in full settles, full commission released', async () => {
    await processPayment('o1', plan([{ amount: 1000, status: 'paid' }]))
    expect(order().payment_status).toBe('paid')
    expect(commission()).toBe(100)
    expectMoneyConsistent()
  })
  it('P10: installments with 1st paid → proportional commission (10%)', async () => {
    await processPayment('o1', plan([{ amount: 250, status: 'paid' }, { amount: 750 }]))
    expect(order().payment_status).toBe('partial')
    expect(commission()).toBe(25)
  })
  it('P11: all pending → no commission and balance intact', async () => {
    await processPayment('o1', plan([{ amount: 500 }, { amount: 500 }]))
    expect(commission()).toBe(0)
    expect(balance()).toBe(1000)
    expect(order().payment_status).toBe('pending')
  })
  it('P12a: org "full": releases everything even without receiving (OS inherits the org mode)', async () => {
    seed({}, 'full')
    const r = await processPayment('o1', plan([{ amount: 1000 }]))
    expect(r.status).toBe(200)
    expect(commission()).toBe(100)
    expect(order().commission_release_mode).toBe('full')
  })
  it('P12b: releaseCommissionsInFull in the body is ignored (D7): org "proportional" keeps the order proportional', async () => {
    seed({ commission_release_mode: 'full' }, 'proportional')
    const r = await processPayment('o1', { ...plan([{ amount: 500, status: 'paid' }, { amount: 500 }]), releaseCommissionsInFull: true })
    expect(r.status).toBe(200)
    expect(order().commission_release_mode).toBe('proportional')
    expect(commission()).toBe(50)
  })
  it('P13: sum of lines with a 1-cent difference is accepted (tolerance); 2 cents is not', async () => {
    expect((await processPayment('o1', plan([{ amount: 999.99, status: 'paid' }]))).status).toBe(200)
    seed()
    expect((await processPayment('o1', plan([{ amount: 999.98, status: 'paid' }]))).status).toBe(400)
  })
  it('P14: installments with cents (333,33 + 333,33 + 333,34) close at the total', async () => {
    const r = await processPayment('o1', plan([{ amount: 333.33, status: 'paid' }, { amount: 333.33, status: 'paid' }, { amount: 333.34, status: 'paid' }]))
    expect(r.status).toBe(200)
    expect(order().payment_status).toBe('paid')
    expect(paidIncome()).toBe(1000)
    expect(commission()).toBe(100)
    expectMoneyConsistent()
  })
  it('P15: line with invalid kind becomes "installment"', async () => {
    await processPayment('o1', plan([{ amount: 1000, kind: 'hack' }]))
    expect(inst()[0]!.kind).toBe('installment')
  })
  it('P16: cancelled OS/quote does not receive payment', async () => {
    order().status = 'cancelled'
    expect((await processPayment('o1', plan([{ amount: 1000, status: 'paid' }]))).status).toBe(409)
    expect(balance()).toBe(1000)
  })
})

describe('P17–P28: installment payment (includes partial)', () => {
  async function withPlan(lines: unknown[] = [{ amount: 400 }, { amount: 600 }]) {
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: lines })
    return inst()
  }

  it('P17: paying the whole installment → paid, balance rises, OS becomes partial and commission follows', async () => {
    const [p1] = await withPlan()
    expect((await payInst('o1', String(p1!.id))).status).toBe(200)
    expect(inst()[0]!.status).toBe('paid')
    expect(order().payment_status).toBe('partial')
    expect(balance()).toBe(1400)
    expect(commission()).toBe(40)
    expectMoneyConsistent()
  })
  it('P18: paying all installments → OS paid, full commission', async () => {
    const [p1, p2] = await withPlan()
    await payInst('o1', String(p1!.id))
    await payInst('o1', String(p2!.id))
    expect(order().payment_status).toBe('paid')
    expect(commission()).toBe(100)
    expectMoneyConsistent()
  })
  it('P19: paying an already paid installment → 409 and balance does not change', async () => {
    const [p1] = await withPlan()
    await payInst('o1', String(p1!.id))
    expect((await payInst('o1', String(p1!.id))).status).toBe(409)
    expect(balance()).toBe(1400)
  })
  it('P20: installment from ANOTHER OS (installment id does not belong to the URL OS) → 404', async () => {
    const [p1] = await withPlan()
    expect((await payInst('o-open', String(p1!.id))).status).toBe(404)
    expect(balance()).toBe(1000)
  })
  it('P21: installment from another organization → 404', async () => {
    fake.tables.service_order_installments!.push({ id: 'ib', organization_id: 'org-b', service_order_id: 'o-b', amount: 100, status: 'pending', deleted_at: null })
    expect((await payInst('o-b', 'ib')).status).toBe(404)
  })

  describe('installment without prior entry (receipt in parts)', () => {
    // process-payment nunca cria lançamento para parcela pendente; o pagamento parcial vale para elas.
    it('P22: 3 partial receipts (100 + 150 + 150) settle an installment of 400', async () => {
      const [p1] = await withPlan()
      const id = String(p1!.id)
      await payInst('o1', id, { amount: 100 })
      expect(inst()[0]!.status).toBe('partial')
      expect(order().payment_status).toBe('partial')
      await payInst('o1', id, { amount: 150 })
      expect(inst()[0]!.status).toBe('partial')
      await payInst('o1', id, { amount: 150 })
      expect(inst()[0]!.status).toBe('paid')
      expect(balance()).toBe(1400)
      expectMoneyConsistent()
    })
    it('P23: amount greater than the remaining installment balance → 400 and nothing changes', async () => {
      const [p1] = await withPlan()
      await payInst('o1', String(p1!.id), { amount: 300 })
      const r = await payInst('o1', String(p1!.id), { amount: 150 })
      expect(r.status).toBe(400)
      expect(balance()).toBe(1300)
    })
    it.each([0, -5, 'abc'])('P24: valor inválido (%s) → 400', async (amount) => {
      const [p1] = await withPlan()
      expect((await payInst('o1', String(p1!.id), { amount })).status).toBe(400)
      expect(balance()).toBe(1000)
    })
    it('P25: installment fully received in parts does not accept a new receipt (409)', async () => {
      const [p1] = await withPlan()
      await payInst('o1', String(p1!.id), { amount: 200 })
      await payInst('o1', String(p1!.id), { amount: 200 })
      expect((await payInst('o1', String(p1!.id), { amount: 1 })).status).toBe(409)
    })
    it.fails('KF-24 · P26: partial receipt generates commission proportional to the amount actually received', async () => {
      const [p1] = await withPlan([{ amount: 1000 }])
      await payInst('o1', String(p1!.id), { amount: 500 })
      expect(commission()).toBe(50)
    })
  })

  it('P27: installment with prior entry refuses partial payment (400)', async () => {
    seed()
    fake.tables.service_order_installments!.push({ id: 'ix', organization_id: 'org-a', service_order_id: 'o1', amount: 400, status: 'pending', financial_transaction_id: 'tx1', bank_account_id: 'acc-a', deleted_at: null })
    fake.tables.financial_transactions!.push({ id: 'tx1', organization_id: 'org-a', type: 'income', status: 'pending', amount: 400, description: 'x', deleted_at: null })
    expect((await payInst('o1', 'ix', { amount: 100 })).status).toBe(400)
    expect(balance()).toBe(1000)
  })
  it('P28: installment with prior entry is paid in full and moves the balance', async () => {
    seed()
    fake.tables.service_order_installments!.push({ id: 'ix', organization_id: 'org-a', service_order_id: 'o1', amount: 400, status: 'pending', financial_transaction_id: 'tx1', bank_account_id: 'acc-a', deleted_at: null })
    fake.tables.financial_transactions!.push({ id: 'tx1', organization_id: 'org-a', type: 'income', status: 'pending', amount: 400, description: 'x', deleted_at: null })
    expect((await payInst('o1', 'ix')).status).toBe(200)
    expect(balance()).toBe(1400)
    expect(fake.tables.bank_account_statements).toHaveLength(1)
  })
})

describe('P29–P34: one-off receipt (extra)', () => {
  const body = { amount: 100, bankAccountId: 'acc-a', paymentMethod: 'cash' }

  it('P29: creates a paid kind=extra installment, moves the balance and recalculates status', async () => {
    const r = await extra('o1', body)
    expect(r.status).toBe(200)
    expect(inst()[0]).toMatchObject({ kind: 'extra', status: 'paid', amount: 100 })
    expect(balance()).toBe(1100)
    expect(commission()).toBe(10)
  })
  it('P30: only completed OS (409); invalid amount and no account (400)', async () => {
    expect((await extra('o-open', body)).status).toBe(409)
    expect((await extra('o1', { ...body, amount: 0 })).status).toBe(400)
    expect((await extra('o1', { amount: 10 })).status).toBe(400)
  })
  it('P31: OS from another organization → 404', async () => {
    expect((await extra('o-b', body)).status).toBe(404)
  })
  // KF-27 (corrigido, D2): o avulso é limitado ao saldo em aberto: total - max(recebido, alocado).
  it('KF-27: one-off receipt above the open balance is refused', async () => {
    const r = await extra('o1', { ...body, amount: 5000 })
    expect(r.status).toBe(409)
    expect(inst()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('KF-27b: one-off receipt above total minus already received is refused; exactly the balance is accepted', async () => {
    await extra('o1', { ...body, amount: 900 })
    expect((await extra('o1', { ...body, amount: 100.01 })).status).toBe(409)
    expect(inst()).toHaveLength(1)
    expect((await extra('o1', { ...body, amount: 100 })).status).toBe(200)
    expect(order().payment_status).toBe('paid')
    expect(paidIncome()).toBe(1000)
  })
  // KF-28 (corrigido, D2): o avulso pago antes do plano é reconciliado como o sinal.
  it('KF-28: one-off receipt before the plan does not prevent generating the plan for the remainder', async () => {
    await extra('o1', body)
    const r = await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 900, status: 'paid' }] })
    expect(r.status).toBe(200)
  })
  it('KF-28b: extra 100 + plan of the remainder: lines sum to 900, no duplicate row, received 1000, proportional commission 100', async () => {
    await extra('o1', body)
    const r = await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, status: 'paid' }, { amount: 500 }] })
    expect(r.status).toBe(200)
    expect(inst().filter(i => i.kind === 'extra')).toHaveLength(1)
    const planLines = inst().filter(i => i.kind === 'installment')
    expect(planLines.reduce((s, i) => s + Number(i.amount), 0)).toBe(900)
    expect(paidIncome()).toBe(500) // 100 avulso + 400 da 1ª linha
    expect(order().payment_status).toBe('partial')
    expect(commission()).toBe(50) // 10% de 1000 x 500/1000
    expectMoneyConsistent()
  })
  it('KF-28c: plan whose lines do not sum to the remainder (total - extra) is refused (400)', async () => {
    await extra('o1', body)
    const r = await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1000, status: 'paid' }] })
    expect(r.status).toBe(400)
    expect(inst()).toHaveLength(1)
  })
  it('KF-28d: after the plan exists (installment rows), process-payment is still blocked (409)', async () => {
    await extra('o1', body)
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 900 }] })
    expect((await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 900 }] })).status).toBe(409)
  })
  it('KF-28e: extra covering the whole total reconciles only (no plan lines), status paid, full commission', async () => {
    await extra('o1', { ...body, amount: 1000 })
    const r = await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a' })
    expect(r.status).toBe(200)
    expect(inst()).toHaveLength(1)
    expect(order().payment_status).toBe('paid')
    expect(commission()).toBe(100)
  })
})

describe('P35–P44: undo payment / cancel', () => {
  it('P35: undo restores the balance to the initial value, deletes installments/commission and the OS returns to pending', async () => {
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, status: 'paid' }, { amount: 600, status: 'paid' }] })
    const r = await call(H.undo, { id: 'o1' }, undefined, 'DELETE')
    expect(r.status).toBe(200)
    expect(balance()).toBe(1000)
    expect(inst()).toHaveLength(0)
    expect(commission()).toBe(0)
    expect(order().payment_status).toBe('pending')
    expect(incomes()).toHaveLength(0)
  })
  it('P36: undo with commission already paid is blocked and nothing is reverted', async () => {
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1000, status: 'paid' }] })
    fake.tables.employee_financial_records![0]!.status = 'paid'
    const r = await call(H.undo, { id: 'o1' }, undefined, 'DELETE')
    expect(r.status).toBe(409)
    expect(balance()).toBe(2000)
    expect(incomes()).toHaveLength(1)
  })
  it('P37: undo partial receipts (3 parts) restores the exact balance', async () => {
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1000 }] })
    const id = String(inst()[0]!.id)
    await payInst('o1', id, { amount: 100 })
    await payInst('o1', id, { amount: 200 })
    await payInst('o1', id, { amount: 300 })
    await call(H.undo, { id: 'o1' }, undefined, 'DELETE')
    expect(balance()).toBe(1000)
    expect(incomes()).toHaveLength(0)
  })
  it('P38: undo payment of OS from another organization → 404 and nothing changes', async () => {
    expect((await call(H.undo, { id: 'o-b' }, undefined, 'DELETE')).status).toBe(404)
  })
  it('P39: undo payment and pay again reproduces the same result (cycle idempotence)', async () => {
    const body = { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1000, status: 'paid' }] }
    await processPayment('o1', body)
    await call(H.undo, { id: 'o1' }, undefined, 'DELETE')
    const r = await processPayment('o1', body)
    expect(r.status).toBe(200)
    expect(balance()).toBe(2000)
    expect(commission()).toBe(100)
    expect(order().payment_status).toBe('paid')
  })
  it('P40: balance never becomes NaN/undefined in any flow', async () => {
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 333.33, status: 'paid' }, { amount: 666.67, status: 'paid' }] })
    expect(Number.isFinite(balance())).toBe(true)
  })
})

describe('Known loose ends (KF-27 to KF-30) — the test describes the correct behavior', () => {
  // KF-24 (parcial recebida não libera comissão) está em commissions-release.test.ts e aqui em P26 (via it.fails abaixo).
  it.fails('KF-24 (E2E): partial receipt of 500/1000 releases 50 of commission', async () => {
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1000 }] })
    await payInst('o1', String(inst()[0]!.id), { amount: 500 })
    expect(commission()).toBe(50)
  })
  // KF-31 (resolvido, COM-4 B5): payment_status compara o recebido real com o total; um avulso de 100 numa OS de 1000 é parcial.
  it('KF-31: one-off receipt less than the total leaves the OS as partial (not paid)', async () => {
    await extra('o1', { amount: 100, bankAccountId: 'acc-a' })
    expect(order().payment_status).toBe('partial')
  })
  // KF-29: o plano aceita linhas negativas/zeradas desde que a soma feche (ex.: 1300 + (-300)).
  it.fails('KF-29: payment line with negative or zero amount is refused', async () => {
    const r = await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1300, status: 'paid' }, { amount: -300 }] })
    expect(r.status).toBe(400)
  })
  // KF-30: saldo = saldo + valor sem arredondar → deriva em ponto flutuante (0,1 + 0,2 ≠ 0,3).
  it.fails('KF-30: ten receipts of R$ 0,10 sum exactly R$ 1,00 in the balance', async () => {
    fake.tables.bank_accounts![0]!.current_balance = 0
    fake.tables.service_orders![0]!.total_amount = 1
    fake.tables.service_orders![0]!.items = [{ id: 'it1', total_price: 1, quantity: 1 }]
    await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: Array.from({ length: 10 }, () => ({ amount: 0.1, status: 'paid' })) })
    expect(balance()).toBe(1)
  })
})

// D2 complemento: travas leves (DI-01/02/05/06), teto max(recebido, alocado) (DI-03/04) e lacunas do gate financeiro.
describe('D2 complemento: teto, travas e erros de leitura', () => {
  const dpBody = { amount: 600, bankAccountId: 'acc-a', paymentMethod: 'pix' }
  const planBody = (installments: unknown[]) => ({ paymentMethod: 'pix', bankAccountId: 'acc-a', installments })
  const moneyWrites = () => fake.writes.filter(w => w.table === 'service_order_installments' || w.table === 'financial_transactions')
  const reverse = () => {
    Object.assign(inst()[0]!, { status: 'pending', financial_transaction_id: null })
    fake.tables.financial_transactions!.forEach((t) => { t.deleted_at = '2026-01-01' })
  }

  /** Dispara `fn` na primeira consulta da tabela, depois de a OS já ter sido lida (simula outra requisição). */
  function onFirstAccess(table: string, fn: () => void) {
    const original = fake.client.from.bind(fake.client)
    let done = false
    ;(fake.client as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      if (t === table && !done) {
        done = true
        fn()
      }
      return original(t)
    }
  }

  it('DI-05: read error while computing received (extra) -> 500 and nothing is written', async () => {
    fake.failNext('service_order_installments', 'boom', { op: 'select' })
    expect((await extra('o1', { amount: 100, bankAccountId: 'acc-a' })).status).toBe(500)
    expect(moneyWrites()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('DI-05: read error on the transactions sum (down payment) -> 500 and nothing new is written', async () => {
    await down('o-open', { amount: 100, bankAccountId: 'acc-a' })
    const before = fake.writes.length
    fake.failNext('financial_transactions', 'boom', { op: 'select' })
    expect((await down('o-open', { amount: 100, bankAccountId: 'acc-a' })).status).toBe(500)
    expect(fake.writes.length).toBe(before)
  })
  it('DI-05: read error on the allocated sum -> 500 and nothing is written', async () => {
    fake.failNext('service_order_installments', 'boom', { op: 'select', skip: 1 })
    expect((await extra('o1', { amount: 100, bankAccountId: 'acc-a' })).status).toBe(500)
    expect(moneyWrites()).toHaveLength(0)
  })
  it('DI-05: read error on existing installments in process-payment -> 500 and nothing is written', async () => {
    fake.failNext('service_order_installments', 'boom', { op: 'select' })
    expect((await processPayment('o1', planBody([{ amount: 1000, status: 'paid' }]))).status).toBe(500)
    expect(fake.writes).toHaveLength(0)
    expect(balance()).toBe(1000)
  })

  it('DI-01: plan flag taken by another request after the read -> 409 and nothing is written', async () => {
    onFirstAccess('service_order_installments', () => { order().is_installment = true })
    expect((await processPayment('o1', planBody([{ amount: 1000, status: 'paid' }]))).status).toBe(409)
    expect(inst()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('DI-01: order changed (updated_at) between the read and the plan claim -> 409 and nothing is written', async () => {
    order().updated_at = '2026-01-01T00:00:00.000Z'
    onFirstAccess('service_order_installments', () => { order().updated_at = '2026-01-01T00:00:05.000Z' })
    expect((await processPayment('o1', planBody([{ amount: 1000, status: 'paid' }]))).status).toBe(409)
    expect(inst()).toHaveLength(0)
    expect(order().is_installment).toBeFalsy()
    expect(balance()).toBe(1000)
  })
  it('DI-01: normal plan with updated_at set goes through', async () => {
    order().updated_at = '2026-01-01T00:00:00.000Z'
    expect((await processPayment('o1', planBody([{ amount: 1000, status: 'paid' }]))).status).toBe(200)
  })
  it('DI-01: second process-payment with the flag already true and plan rows -> 409', async () => {
    expect((await processPayment('o1', planBody([{ amount: 1000 }]))).status).toBe(200)
    expect(order().is_installment).toBe(true)
    expect((await processPayment('o1', planBody([{ amount: 1000 }]))).status).toBe(409)
    expect(inst()).toHaveLength(1)
  })
  it('DI-01: legacy order with an orphan is_installment=true (no installment rows) still gets its plan', async () => {
    order().is_installment = true
    expect((await processPayment('o1', planBody([{ amount: 1000, status: 'paid' }]))).status).toBe(200)
    expect(order().payment_status).toBe('paid')
  })
  it('DI-01: failure while creating the plan releases the flag again', async () => {
    fake.failNext('service_order_installments', 'boom', { op: 'insert' })
    expect((await processPayment('o1', planBody([{ amount: 1000 }]))).status).toBe(500)
    expect(order().is_installment).toBe(false)
  })

  it('DI-02: order changed after the read (extra) -> 409 and nothing is written', async () => {
    order().updated_at = '2026-01-01T00:00:00.000Z'
    onFirstAccess('service_order_installments', () => { order().updated_at = '2026-01-01T00:00:05.000Z' })
    expect((await extra('o1', { amount: 100, bankAccountId: 'acc-a' })).status).toBe(409)
    expect(moneyWrites()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('DI-02: order changed after the read (down payment) -> 409 and nothing is written', async () => {
    order('o-open').updated_at = '2026-01-01T00:00:00.000Z'
    onFirstAccess('service_order_installments', () => { order('o-open').updated_at = '2026-01-01T00:00:05.000Z' })
    expect((await down('o-open', dpBody)).status).toBe(409)
    expect(moneyWrites()).toHaveLength(0)
  })
  it('DI-02: unchanged order with updated_at set goes through', async () => {
    order().updated_at = '2026-01-01T00:00:00.000Z'
    expect((await extra('o1', { amount: 100, bankAccountId: 'acc-a' })).status).toBe(200)
  })

  it('DI-06: next installment number is max+1 even with a gap', async () => {
    await down('o-open', { amount: 100, bankAccountId: 'acc-a' })
    await down('o-open', { amount: 100, bankAccountId: 'acc-a' })
    fake.tables.service_order_installments![0]!.deleted_at = '2026-01-01'
    await down('o-open', { amount: 100, bankAccountId: 'acc-a' })
    expect(inst().map(i => i.installment_number)).toEqual([2, 3])
  })

  it('DI-03: pending plan of 1000 + extra 1000 -> 409 (allocated ceiling)', async () => {
    await processPayment('o1', planBody([{ amount: 500 }, { amount: 500 }]))
    expect((await extra('o1', { amount: 1000, bankAccountId: 'acc-a' })).status).toBe(409)
    expect(inst()).toHaveLength(2)
    expect(balance()).toBe(1000)
  })
  it('DI-03: extra on an order with a fully allocated pending plan is refused even for 0,01', async () => {
    await processPayment('o1', planBody([{ amount: 1000 }]))
    expect((await extra('o1', { amount: 0.01, bankAccountId: 'acc-a' })).status).toBe(409)
  })
  it('DI-04: reversed down payment of 600 (pending line) + new down payment of 1000 -> 409, 400 accepted', async () => {
    seed({ status: 'in_progress' })
    await down('o1', dpBody)
    reverse()
    expect((await down('o1', { ...dpBody, amount: 1000 })).status).toBe(409)
    expect((await down('o1', { ...dpBody, amount: 400 })).status).toBe(200)
  })

  it('gate: down payment reversed before the plan -> plan = total - line, reversed line stays pending and payable, lines sum to the total', async () => {
    seed({ status: 'in_progress' })
    await down('o1', dpBody)
    reverse()
    const reversedId = String(inst()[0]!.id)
    order().status = 'completed'
    expect((await processPayment('o1', planBody([{ amount: 400, status: 'paid' }]))).status).toBe(200)
    expect(inst().reduce((s, i) => s + Number(i.amount), 0)).toBe(1000)
    expect(inst().filter(i => i.kind === 'installment')[0]).toMatchObject({ amount: 400 })
    expect(inst().find(i => String(i.id) === reversedId)).toMatchObject({ status: 'pending' })
    expect((await payInst('o1', reversedId)).status).toBe(200)
    expect(order().payment_status).toBe('paid')
  })
  it('gate: extra reversed before the plan behaves the same', async () => {
    await extra('o1', { amount: 300, bankAccountId: 'acc-a' })
    reverse()
    expect((await processPayment('o1', planBody([{ amount: 700 }]))).status).toBe(200)
    expect(inst().reduce((s, i) => s + Number(i.amount), 0)).toBe(1000)
  })
  it('gate: total reduced below the down payment already received -> new down payment 409 and process-payment 409', async () => {
    await down('o-open', { amount: 400, bankAccountId: 'acc-a' })
    order('o-open').total_amount = 300
    expect((await down('o-open', { amount: 1, bankAccountId: 'acc-a' })).status).toBe(409)
    order('o-open').status = 'completed'
    const before = fake.writes.length
    expect((await processPayment('o-open', planBody([{ amount: 100 }]))).status).toBe(409)
    expect(fake.writes.length).toBe(before)
  })
  it('gate: down payment on an open order with total_amount 0 -> 409 and nothing is written', async () => {
    order('o-open').total_amount = 0
    expect((await down('o-open', { amount: 10, bankAccountId: 'acc-a' })).status).toBe(409)
    expect(fake.writes).toHaveLength(0)
  })
  it('gate: down payment + extra before the plan: prior amounts sum both', async () => {
    seed({ status: 'in_progress' })
    await down('o1', { ...dpBody, amount: 200 })
    order().status = 'completed'
    await extra('o1', { amount: 100, bankAccountId: 'acc-a' })
    expect((await processPayment('o1', planBody([{ amount: 700 }]))).status).toBe(200)
    expect(inst().filter(i => i.kind === 'installment')[0]).toMatchObject({ amount: 700 })
    expect(inst().reduce((s, i) => s + Number(i.amount), 0)).toBe(1000)
  })
  it('gate: cents edge (3 x 333,33 received of 1000): 0,02 refused, 0,01 accepted', async () => {
    for (let i = 0; i < 3; i++) await extra('o1', { amount: 333.33, bankAccountId: 'acc-a' })
    expect((await extra('o1', { amount: 0.02, bankAccountId: 'acc-a' })).status).toBe(409)
    expect((await extra('o1', { amount: 0.01, bankAccountId: 'acc-a' })).status).toBe(200)
  })
  // Ajuste (regra do dono): em 'full', avulso/adiantamento pagos ANTES do plano não geram comissão (zero, nem 100% nem
  // proporcional). O 100% só sai com o plano criado ou quando as linhas PAGAS cobrem o total (testes abaixo).
  it('gate: extra with commission_release_mode full releases nothing before the plan (zero, not 100%)', async () => {
    seed({ commission_release_mode: 'full' }, 'full')
    expect((await extra('o1', { amount: 100, bankAccountId: 'acc-a' })).status).toBe(200)
    expect(commission()).toBe(0)
  })
  it('regra full: down payment in full mode does not release 100%; creating the plan does', async () => {
    seed({ status: 'in_progress', commission_release_mode: 'full' }, 'full')
    await down('o1', { amount: 300, bankAccountId: 'acc-a', paymentMethod: 'pix' })
    expect(commission()).toBe(0) // OS aberta: nada
    order().status = 'completed'
    expect((await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 700 }] })).status).toBe(200)
    expect(commission()).toBe(100) // criação do plano em full: 100%
  })
  it('regra full: extra paid in full mode generates zero; plan creation then releases 100%', async () => {
    seed({ commission_release_mode: 'full' }, 'full')
    await extra('o1', { amount: 300, bankAccountId: 'acc-a' })
    expect(commission()).toBe(0)
    expect((await processPayment('o1', { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 700 }] })).status).toBe(200)
    expect(commission()).toBe(100)
  })
  // Linha estornada (pendente) é DESCONTADA do plano e continua pagável; soma das linhas nunca excede o total.
  describe('adiantamento estornado (regra do dono: alocado, não pago)', () => {
    const revBody = { paymentMethod: 'pix', bankAccountId: 'acc-a' }
    const reverseFirst = () => {
      Object.assign(inst()[0]!, { status: 'pending', financial_transaction_id: null })
      fake.tables.financial_transactions!.forEach((t) => { t.deleted_at = '2026-01-01' })
    }
    it.each(['full', 'proportional'] as const)('1000 pago, estornado, concluir, Receber: 409 com a mensagem, sem comissão nem flags (%s)', async (mode) => {
      seed({ status: 'in_progress', commission_release_mode: mode }, mode)
      await down('o1', { amount: 1000, bankAccountId: 'acc-a', paymentMethod: 'pix' })
      reverseFirst()
      order().status = 'completed'
      const r = await processPayment('o1', revBody)
      expect(r.status).toBe(409)
      expect(r.error?.statusMessage).toContain('lançado em uma linha pendente')
      expect(commission()).toBe(0)
      expect(Boolean(order().is_installment)).toBe(false)
      expect(inst()).toHaveLength(1)
    })
    it('400 pago + 600 pendente (estornado): alocado = total, sem plano: 409 e nada gravado', async () => {
      seed({ status: 'in_progress' })
      await down('o1', { amount: 400, bankAccountId: 'acc-a', paymentMethod: 'pix' })
      fake.tables.service_order_installments!.push({ id: 'pend600', organization_id: 'org-a', service_order_id: 'o1', kind: 'down_payment', installment_number: 2, amount: 600, status: 'pending', deleted_at: null })
      order().status = 'completed'
      const before = fake.writes.length
      const r = await processPayment('o1', revBody)
      expect(r.status).toBe(409)
      expect(r.error?.statusMessage).toContain('lançado em uma linha pendente')
      expect(fake.writes.length).toBe(before)
      expect(commission()).toBe(0)
    })
    it.each(['full', 'proportional'] as const)('300 pendente + total 1000: plano de 700, soma das linhas = 1000, linha de 300 continua pagável (%s)', async (mode) => {
      seed({ status: 'in_progress', commission_release_mode: mode }, mode)
      await down('o1', { amount: 300, bankAccountId: 'acc-a', paymentMethod: 'pix' })
      reverseFirst()
      const lineId = String(inst()[0]!.id)
      order().status = 'completed'
      expect((await processPayment('o1', { ...revBody, installments: [{ amount: 700, status: 'paid' }] })).status).toBe(200)
      expect(inst().reduce((s, i) => s + Number(i.amount), 0)).toBe(1000)
      expect(inst().find(i => String(i.id) === lineId)).toMatchObject({ status: 'pending', amount: 300 })
      // full: plano criado libera 100% (10% de 1000); proportional: só o pago (700 de 1000 = 70)
      expect(commission()).toBe(mode === 'full' ? 100 : 70)
      expect((await payInst('o1', lineId)).status).toBe(200)
      expect(order().payment_status).toBe('paid')
      expect(commission()).toBe(100) // pagar a linha de 300: proporção completa
    })
  })
})
