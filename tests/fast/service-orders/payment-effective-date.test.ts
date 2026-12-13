// BL-31 / BL-57 (L3): data efetiva do recebimento. Lancamento (due_date), payment_date e extrato usam o dia efetivo, nao o vencimento da parcela.
// Desenho: docs/architecture/reports-phase5-completion-payment-date-design.md
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { useProcessTimeZone } from '../../support/tz'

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
  pay: 'server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts'
}

function seed(orderOverrides: Record<string, unknown> = {}) {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'act-op', code: 'orders.pay', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'act-op', is_granted: true }],
    service_orders: [{
      id: 'o1', organization_id: 'org-a', number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000,
      discount: 0, total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'proportional',
      commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }],
      items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }], ...orderOverrides
    }],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    service_order_installments: [],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000 }],
    bank_account_statements: [],
    financial_transactions: [],
    financial_categories: [],
    employee_financial_records: []
  })
}

const call = (file: string, params: Record<string, string>, body?: unknown) =>
  callHandler(file, fakeEvent({ method: 'POST', cookies, params, body }))
const txs = () => fake.tables.financial_transactions!.filter(t => t.type === 'income' && !t.deleted_at)
const stmts = () => fake.tables.bank_account_statements!
const insts = () => fake.tables.service_order_installments!

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  auth.refreshSession.mockReset()
})

describe('BL-31/BL-57 L3: data efetiva do recebimento', () => {
  it('process-payment: parcela paga com vencimento futuro => lancamento, payment_date e extrato no dia efetivo; parcela mantem o vencimento', async () => {
    const r = await call(H.process, { id: 'o1' }, {
      paymentDate: '2026-03-12', paymentMethod: 'pix', bankAccountId: 'acc-a',
      installments: [{ amount: 400, status: 'paid', due_date: '2026-06-30' }, { amount: 600, due_date: '2026-07-30' }]
    })
    expect(r.status).toBe(200)
    expect(txs()).toHaveLength(1)
    expect(txs()[0]).toMatchObject({ status: 'paid', due_date: '2026-03-12', payment_date: '2026-03-12' })
    expect(stmts()).toHaveLength(1)
    expect(stmts()[0]).toMatchObject({ transaction_date: '2026-03-12', amount: 400 })
    expect(insts().find(i => i.amount === 400)).toMatchObject({ due_date: '2026-06-30', payment_date: '2026-03-12' })
  })

  it('process-payment: parcela pendente nao gera lancamento nem extrato', async () => {
    await call(H.process, { id: 'o1' }, { paymentDate: '2026-03-12', paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 1000, due_date: '2026-07-30' }] })
    expect(txs()).toHaveLength(0)
    expect(stmts()).toHaveLength(0)
  })

  it('down-payment e receive-extra-payment gravam payment_date e extrato no dia informado', async () => {
    seed({ status: 'in_progress' })
    expect((await call(H.down, { id: 'o1' }, { amount: 100, paymentDate: '2026-03-11', bankAccountId: 'acc-a', paymentMethod: 'pix' })).status).toBe(200)
    expect(txs()[0]).toMatchObject({ due_date: '2026-03-11', payment_date: '2026-03-11' })
    expect(stmts()[0]).toMatchObject({ transaction_date: '2026-03-11' })

    seed()
    expect((await call(H.extra, { id: 'o1' }, { amount: 50, paymentDate: '2026-03-13', bankAccountId: 'acc-a', paymentMethod: 'cash' })).status).toBe(200)
    expect(txs()[0]).toMatchObject({ due_date: '2026-03-13', payment_date: '2026-03-13' })
    expect(stmts()[0]).toMatchObject({ transaction_date: '2026-03-13' })
  })

  it('pay parcial (sem lancamento previo): cada recebimento grava o proprio payment_date e extrato; parcela so ganha payment_date ao quitar', async () => {
    await call(H.process, { id: 'o1' }, { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, due_date: '2026-09-01' }, { amount: 600, due_date: '2026-10-01' }] })
    const id = String(insts()[0]!.id)
    await call(H.pay, { id: 'o1', installmentId: id }, { amount: 100, payment_date: '2026-03-14' })
    expect(insts()[0]).toMatchObject({ status: 'partial', due_date: '2026-09-01' })
    expect(insts()[0]!.payment_date ?? null).toBeNull()
    await call(H.pay, { id: 'o1', installmentId: id }, { amount: 300, payment_date: '2026-03-15' })
    expect(txs().map(t => [t.amount, t.due_date, t.payment_date])).toEqual([[100, '2026-03-14', '2026-03-14'], [300, '2026-03-15', '2026-03-15']])
    expect(stmts().map(s => s.transaction_date)).toEqual(['2026-03-14', '2026-03-15'])
    expect(insts()[0]).toMatchObject({ status: 'paid', payment_date: '2026-03-15' })
  })

  // due_date segue sobrescrito: os relatorios financeiros ainda leem due_date como data de caixa ate migrarem para payment_date.
  it('pay (transacao existente): grava payment_date e due_date = dia efetivo (data de caixa dos relatorios), extrato no dia efetivo', async () => {
    fake.tables.financial_transactions!.push({ id: 'tx-old', organization_id: 'org-a', type: 'income', status: 'pending', amount: 400, due_date: '2026-09-01', description: 'Parcela legada', service_order_id: 'o1', deleted_at: null })
    insts().push({ id: 'i-old', organization_id: 'org-a', service_order_id: 'o1', installment_number: 1, kind: 'regular', amount: 400, due_date: '2026-09-01', status: 'pending', bank_account_id: 'acc-a', financial_transaction_id: 'tx-old', deleted_at: null })
    expect((await call(H.pay, { id: 'o1', installmentId: 'i-old' }, { payment_date: '2026-03-16' })).status).toBe(200)
    const tx = fake.tables.financial_transactions!.find(t => t.id === 'tx-old')!
    expect(tx).toMatchObject({ status: 'paid', due_date: '2026-03-16', payment_date: '2026-03-16' })
    expect(stmts()[0]).toMatchObject({ transaction_date: '2026-03-16', amount: 400 })
  })

  describe.each(['UTC', 'America/Sao_Paulo'])('default sem data informada perto da meia-noite BRT [TZ=%s]', (tz) => {
    useProcessTimeZone(tz)
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
    afterEach(() => { vi.useRealTimers() })

    it('22:30 BRT de 17/11 (01:30Z de 18/11): process e pay gravam dia 17', async () => {
      vi.setSystemTime(new Date('2026-11-18T01:30:00Z'))
      await call(H.process, { id: 'o1' }, { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, status: 'paid', due_date: '2026-12-30' }, { amount: 600, due_date: '2026-12-31' }] })
      const pending = insts().find(i => i.status === 'pending')!
      await call(H.pay, { id: 'o1', installmentId: String(pending.id) }, {})
      expect(txs().map(t => [t.due_date, t.payment_date])).toEqual([['2026-11-17', '2026-11-17'], ['2026-11-17', '2026-11-17']])
      expect(stmts().map(s => s.transaction_date)).toEqual(['2026-11-17', '2026-11-17'])
      expect(insts().map(i => i.payment_date)).toEqual(['2026-11-17', '2026-11-17'])
    })

    it('22:30 BRT de 17/11: down-payment e receive-extra-payment gravam dia 17', async () => {
      vi.setSystemTime(new Date('2026-11-18T01:30:00Z'))
      seed({ status: 'in_progress' })
      await call(H.down, { id: 'o1' }, { amount: 5, bankAccountId: 'acc-a', paymentMethod: 'cash' })
      expect(txs()[0]).toMatchObject({ due_date: '2026-11-17', payment_date: '2026-11-17' })
      expect(stmts()[0]).toMatchObject({ transaction_date: '2026-11-17' })
      seed()
      await call(H.extra, { id: 'o1' }, { amount: 5, bankAccountId: 'acc-a', paymentMethod: 'cash' })
      expect(txs()[0]).toMatchObject({ due_date: '2026-11-17', payment_date: '2026-11-17' })
      expect(stmts()[0]).toMatchObject({ transaction_date: '2026-11-17' })
    })
  })
  // S1: datas do corpo normalizadas por dayKeyBRT (ISO com hora => dia BRT; 'YYYY-MM-DD' passa direto).
  describe('S1: normalizacao de datas do corpo', () => {
    const ISO = '2026-03-26T01:30:00Z' // 22:30 BRT de 25/03

    it('down-payment e receive-extra-payment: ISO => dia BRT; YYYY-MM-DD preservado', async () => {
      seed({ status: 'in_progress' })
      await call(H.down, { id: 'o1' }, { amount: 5, paymentDate: ISO, bankAccountId: 'acc-a', paymentMethod: 'cash' })
      expect(txs()[0]).toMatchObject({ due_date: '2026-03-25', payment_date: '2026-03-25' })
      expect(stmts()[0]).toMatchObject({ transaction_date: '2026-03-25' })
      seed()
      await call(H.extra, { id: 'o1' }, { amount: 5, paymentDate: ISO, bankAccountId: 'acc-a', paymentMethod: 'cash' })
      expect(txs()[0]).toMatchObject({ payment_date: '2026-03-25' })
      seed()
      await call(H.extra, { id: 'o1' }, { amount: 5, paymentDate: '2026-03-26', bankAccountId: 'acc-a', paymentMethod: 'cash' })
      expect(txs()[0]).toMatchObject({ payment_date: '2026-03-26' })
    })

    it('process-payment: ISO => dia BRT; YYYY-MM-DD preservado', async () => {
      const inst = [{ amount: 1000, status: 'paid', due_date: '2026-06-30' }]
      await call(H.process, { id: 'o1' }, { paymentDate: ISO, paymentMethod: 'pix', bankAccountId: 'acc-a', installments: inst })
      expect(txs()[0]).toMatchObject({ payment_date: '2026-03-25' })
      seed()
      await call(H.process, { id: 'o1' }, { paymentDate: '2026-03-26', paymentMethod: 'pix', bankAccountId: 'acc-a', installments: inst })
      expect(txs()[0]).toMatchObject({ payment_date: '2026-03-26' })
    })

    it('formato ambiguo/invalido no corpo (05/03/2026, 2026-02-31) cai em hoje BRT', async () => {
      seed({ status: 'in_progress' })
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
      await call(H.down, { id: 'o1' }, { amount: 5, paymentDate: '05/03/2026', bankAccountId: 'acc-a', paymentMethod: 'cash' })
      expect(txs()[0]).toMatchObject({ payment_date: today })
    })

    it('installments/pay: payment_date ISO => dia BRT; YYYY-MM-DD preservado', async () => {
      await call(H.process, { id: 'o1' }, { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, due_date: '2026-09-01' }, { amount: 600, due_date: '2026-10-01' }] })
      const id = String(insts()[0]!.id)
      await call(H.pay, { id: 'o1', installmentId: id }, { amount: 100, payment_date: ISO })
      await call(H.pay, { id: 'o1', installmentId: id }, { amount: 300, payment_date: '2026-03-26' })
      expect(txs().map(t => t.payment_date)).toEqual(['2026-03-25', '2026-03-26'])
    })
  })
})
