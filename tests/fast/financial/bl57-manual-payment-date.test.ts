// BL-57 (L4/L5): financial_transactions.payment_date nos caminhos manuais e de despesa de comissão.
// Dia efetivo = dia BRT; relógio fixo em 2026-11-15T21:30-03:00 (= 2026-11-16T00:30Z), onde o dia UTC (16) difere do BRT (15).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { PROCESS_TIME_ZONES, useProcessTimeZone } from '../../support/tz'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

type Row = Record<string, any>
const H = {
  pay: 'server/api/financial/[id]/pay.post.ts',
  bulk: 'server/api/financial/pay-entries-bulk.post.ts',
  create: 'server/api/financial/index.post.ts',
  put: 'server/api/financial/[id].put.ts',
  commBulk: 'server/api/financial/pay-commissions-bulk.post.ts',
  commPay: 'server/api/reports/commissions/[id]/pay.post.ts'
}
const cookies = { 'sb-access-token': 'tok' }
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const NOW_ISO = '2026-11-16T00:30:00.000Z'
const TODAY_BRT = '2026-11-15'

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [
      { id: 'a1', code: 'financial.update', deleted_at: null },
      { id: 'a2', code: 'financial.create', deleted_at: null }
    ],
    role_actions: [
      { role_id: 'r', action_id: 'a1', is_granted: true },
      { role_id: 'r', action_id: 'a2', is_granted: true }
    ],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [],
    financial_categories: [
      { id: 'cat-x', ...org('org-a'), name: 'Aluguel', type: 'expense', is_default: false },
      { id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }
    ],
    financial_transactions: [
      { id: 'exp1', ...org('org-a'), type: 'expense', status: 'pending', amount: 80, due_date: '2026-03-10', bank_account_id: 'acc-a', description: 'Aluguel' },
      { id: 'exp2', ...org('org-a'), type: 'expense', status: 'pending', amount: 20, due_date: '2026-03-12', bank_account_id: 'acc-a', description: 'Luz' },
      { id: 'pd1', ...org('org-a'), type: 'expense', status: 'paid', amount: 10, due_date: '2026-03-01', payment_date: '2026-03-02', bank_account_id: null, description: 'Pago' }
    ],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', reference_date: '2026-03-06' }
    ],
    service_order_events: []
  })
}

const run = (file: string, init: Parameters<typeof fakeEvent>[0]) => callHandler(file, fakeEvent({ method: 'POST', cookies, ...init }))
const tx = (id: string) => fake.tables.financial_transactions!.find(t => t.id === id)!
const stmts = () => fake.tables.bank_account_statements!
const linked = (recordId: string) => fake.tables.financial_transactions!.filter(t => t.employee_financial_record_id === recordId).at(-1)!

describe.each(PROCESS_TIME_ZONES)('BL-57 L4/L5 payment_date [TZ do processo=%s]', (tz) => {
  useProcessTimeZone(tz)
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW_ISO) }) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(() => {
    seed()
    auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  describe('financial/[id]/pay', () => {
    it('grava payment_date = hoje BRT (não o dia UTC) e o extrato usa essa data, não o vencimento', async () => {
      expect((await run(H.pay, { params: { id: 'exp1' } })).status).toBe(200)
      expect(tx('exp1')).toMatchObject({ status: 'paid', payment_date: TODAY_BRT, due_date: '2026-03-10' })
      expect(stmts()).toHaveLength(1)
      expect(stmts()[0]!.transaction_date).toBe(TODAY_BRT)
    })
  })

  describe('financial/pay-entries-bulk', () => {
    it('grava payment_date = hoje BRT em cada lançamento e o extrato usa essa data', async () => {
      expect((await run(H.bulk, { body: { entryIds: ['exp1', 'exp2'] } })).status).toBe(200)
      expect(tx('exp1')).toMatchObject({ status: 'paid', payment_date: TODAY_BRT, due_date: '2026-03-10' })
      expect(tx('exp2')).toMatchObject({ status: 'paid', payment_date: TODAY_BRT, due_date: '2026-03-12' })
      expect(stmts().map(s => s.transaction_date)).toEqual([TODAY_BRT, TODAY_BRT])
    })

    it('lançamento já pago é ignorado e seu payment_date não muda', async () => {
      await run(H.bulk, { body: { entryIds: ['pd1'] } })
      expect(tx('pd1').payment_date).toBe('2026-03-02')
    })
  })

  describe('financial/index.post (criação)', () => {
    const base = { description: 'Novo', amount: 10, due_date: '2026-05-01', type: 'expense', category_id: 'cat-x' }
    const created = (r: { body?: unknown }) => (r.body as Row)

    it('status \'paid\' sem payment_date => hoje BRT', async () => {
      const r = await run(H.create, { body: { ...base, status: 'paid' } })
      expect(r.status).toBe(200)
      expect(created(r).payment_date).toBe(TODAY_BRT)
    })

    it('status \'paid\' com body.payment_date => usa o informado', async () => {
      const r = await run(H.create, { body: { ...base, status: 'paid', payment_date: '2026-11-01' } })
      expect(created(r).payment_date).toBe('2026-11-01')
    })

    it('status pendente (ou omitido) => payment_date null, mesmo se o corpo enviar payment_date', async () => {
      const r1 = await run(H.create, { body: base })
      const r2 = await run(H.create, { body: { ...base, status: 'pending', payment_date: '2026-11-01' } })
      expect(created(r1).payment_date).toBeNull()
      expect(created(r2).payment_date).toBeNull()
    })
  })

  describe('financial/index.post (séries)', () => {
    const base = { description: 'Série', amount: 10, due_date: '2026-05-01', type: 'expense', category_id: 'cat-x' }
    const series = () => fake.tables.financial_transactions!.filter(t => t.description === 'Série')

    it('recorrência: ocorrências \'paid\' gravam payment_date (informado ou hoje BRT); \'pending\' fica null; sem extrato', async () => {
      const r = await run(H.create, { body: { ...base, recurrence: 'monthly', occurrences: [
        { number: 1, amount: 10, due_date: '2026-05-01', status: 'paid' },
        { number: 2, amount: 10, due_date: '2026-06-01', status: 'paid', payment_date: '2026-11-02T15:00:00Z' },
        { number: 3, amount: 10, due_date: '2026-07-01', status: 'pending', payment_date: '2026-11-03' }
      ] } })
      expect(r.status).toBe(200)
      const rows = series()
      expect(rows).toHaveLength(3)
      expect(rows.map(t => t.payment_date ?? null)).toEqual([TODAY_BRT, '2026-11-02', null])
      expect(rows.map(t => t.payment_date_approx ?? false)).toEqual([false, false, false])
      expect(stmts()).toHaveLength(0)
    })

    it('parcelamento: parcelas \'paid\' gravam payment_date; \'pending\' fica null; sem extrato', async () => {
      const r = await run(H.create, { body: { ...base, is_installment: true, installments: [
        { number: 1, amount: 10, due_date: '2026-05-01', status: 'paid' },
        { number: 2, amount: 10, due_date: '2026-06-01', status: 'paid', payment_date: '2026-11-01' },
        { number: 3, amount: 10, due_date: '2026-07-01', status: 'pending' }
      ] } })
      expect(r.status).toBe(200)
      const rows = series()
      expect(rows).toHaveLength(3)
      expect(rows.map(t => t.payment_date ?? null)).toEqual([TODAY_BRT, '2026-11-01', null])
      expect(stmts()).toHaveLength(0)
    })
  })

  describe('financial/[id].put', () => {
    const put = (id: string, body: Row) => run(H.put, { method: 'PUT', params: { id }, body })

    it('virar \'paid\' grava payment_date = hoje BRT', async () => {
      expect((await put('exp1', { status: 'paid' })).status).toBe(200)
      expect(tx('exp1').payment_date).toBe(TODAY_BRT)
    })

    it('virar \'paid\' com payment_date informado usa o informado', async () => {
      await put('exp1', { status: 'paid', payment_date: '2026-11-02' })
      expect(tx('exp1').payment_date).toBe('2026-11-02')
    })

    it('reabrir (paid -> pending) limpa payment_date', async () => {
      expect((await put('pd1', { status: 'pending' })).status).toBe(200)
      expect(tx('pd1')).toMatchObject({ status: 'pending', payment_date: null })
    })

    it('mudança de status zera payment_date_approx (ao pagar e ao reabrir)', async () => {
      tx('exp1').payment_date_approx = true
      await put('exp1', { status: 'paid' })
      expect(tx('exp1').payment_date_approx).toBe(false)
      tx('pd1').payment_date_approx = true
      await put('pd1', { status: 'pending' })
      expect(tx('pd1').payment_date_approx).toBe(false)
    })

    it('editar sem mudar status não toca payment_date', async () => {
      await put('pd1', { notes: 'x' })
      await put('pd1', { status: 'paid' })
      expect(tx('pd1').payment_date).toBe('2026-03-02')
    })
  })

  describe('despesa de comissão (L5)', () => {
    it('pay-commissions-bulk (hoje): payment_date = dia BRT do instante de pagamento', async () => {
      const r = await run(H.commBulk, { body: { registroIds: ['cm1'], bankAccountId: 'acc-a' } })
      expect(r.status).toBe(200)
      expect(linked('cm1')).toMatchObject({ status: 'paid', due_date: TODAY_BRT, payment_date: TODAY_BRT })
    })

    it('pay-commissions-bulk (dataPagamento escolhida): payment_date = dia escolhido', async () => {
      await run(H.commBulk, { body: { registroIds: ['cm1'], bankAccountId: 'acc-a', dataPagamento: '2026-03-20' } })
      expect(linked('cm1').payment_date).toBe('2026-03-20')
    })

    it('pay-commissions-bulk (reference_date): payment_date = dia da referência', async () => {
      await run(H.commBulk, { body: { registroIds: ['cm2'], bankAccountId: 'acc-a', dateStrategy: 'reference_date' } })
      expect(linked('cm2').payment_date).toBe('2026-03-06')
    })

    it('reports/commissions/[id]/pay (hoje): payment_date = dia BRT do instante', async () => {
      const r = await run(H.commPay, { params: { id: 'cm1' }, body: {} })
      expect(r.status).toBe(200)
      expect(linked('cm1')).toMatchObject({ status: 'paid', payment_date: TODAY_BRT })
    })

    it('reports/commissions/[id]/pay (paymentDate ISO 00:30Z): usa o dia BRT, não o UTC', async () => {
      await run(H.commPay, { params: { id: 'cm1' }, body: { paymentDate: '2026-11-16T00:30:00.000Z' } })
      expect(linked('cm1').payment_date).toBe(TODAY_BRT)
    })
  })
})
