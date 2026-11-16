// Pagamentos fora da OS, pagamento de comissão, cancelamento e geração manual de comissões.
// Cenários P45–P48, C37, C38, C42, C43, E18, E19 de docs/testing/financial-core-test-analysis.md.
// Banco em memória (sem gatilhos/RPC/concorrência): ver §6 do documento.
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
  finPay: 'server/api/financial/[id]/pay.post.ts',
  finDelete: 'server/api/financial/[id].delete.ts',
  bulk: 'server/api/financial/pay-entries-bulk.post.ts',
  commBulk: 'server/api/financial/pay-commissions-bulk.post.ts',
  commPay: 'server/api/reports/commissions/[id]/pay.post.ts',
  purchasePay: 'server/api/purchases/[id]/pay.post.ts',
  cancel: 'server/api/service-orders/[id]/cancel.post.ts',
  generate: 'server/api/service-orders/[id]/generate-commissions.post.ts',
  process: 'server/api/service-orders/[id]/process-payment.post.ts'
}

const org = (organization_id: string) => ({ organization_id, deleted_at: null })

function seed() {
  fake = createFakeSupabase({
    // Modo da organização: proporcional por padrão (C43 espera 40% de 100). P41 muda a org para 'full'.
    organizations: seedOrganizations('proportional'),
    user_profiles: [
      { id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null },
      { id: 'p2', user_id: 'u2', organization_id: 'org-b', role_id: 'r', is_owner: false, is_active: true, employee_id: null }
    ],
    // role r com purchases.update (guard de purchases/:id/pay, Fase 4)
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    // financial.update/delete: exigidos pelas rotas financeiras guardadas na Fase 5
    actions: [
      { id: 'act-pu', code: 'purchases.update', deleted_at: null },
      { id: 'act-fu', code: 'financial.update', deleted_at: null },
      { id: 'act-fd', code: 'financial.delete', deleted_at: null },
      // Fase 6: cancel.post (orders.cancel), generate-commissions e PATCH de parcela (orders.update), pay de parcela (orders.pay)
      { id: 'act-oc', code: 'orders.cancel', deleted_at: null },
      { id: 'act-ou', code: 'orders.update', deleted_at: null },
      { id: 'act-op', code: 'orders.pay', deleted_at: null }
    ],
    role_actions: [
      { role_id: 'r', action_id: 'act-pu', is_granted: true },
      { role_id: 'r', action_id: 'act-fu', is_granted: true },
      { role_id: 'r', action_id: 'act-fd', is_granted: true },
      { role_id: 'r', action_id: 'act-oc', is_granted: true },
      { role_id: 'r', action_id: 'act-ou', is_granted: true },
      { role_id: 'r', action_id: 'act-op', is_granted: true }
    ],
    bank_accounts: [
      { id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true },
      { id: 'acc-b', organization_id: 'org-b', current_balance: 50, is_active: true }
    ],
    bank_account_statements: [],
    financial_categories: [
      { id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true },
      { id: 'cat-sal-b', ...org('org-b'), name: 'Salários', type: 'expense', is_default: true },
      { id: 'cat-srv', ...org('org-a'), name: 'Serviços', type: 'income', is_default: true }
    ],
    financial_transactions: [
      { id: 'exp1', ...org('org-a'), type: 'expense', status: 'pending', amount: 80, due_date: '2026-03-10', bank_account_id: 'acc-a', description: 'Aluguel' },
      { id: 'inc1', ...org('org-a'), type: 'income', status: 'pending', amount: 120, due_date: '2026-03-11', bank_account_id: 'acc-a', description: 'Venda balcão' },
      { id: 'paid1', ...org('org-a'), type: 'expense', status: 'paid', amount: 10, due_date: '2026-03-01', bank_account_id: 'acc-a' },
      { id: 'noacc', ...org('org-a'), type: 'expense', status: 'pending', amount: 30, due_date: '2026-03-12', bank_account_id: null },
      { id: 'exp-b', ...org('org-b'), type: 'expense', status: 'pending', amount: 20, due_date: '2026-03-10', bank_account_id: 'acc-b' }
    ],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05', description: 'Comissão OS 1' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06', description: 'Comissão OS 1 (b)' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07' },
      { id: 'adv1', ...org('org-a'), employee_id: 'e1', record_type: 'advance', amount: 70, status: 'pending', reference_date: '2026-03-08' },
      { id: 'cm-b', ...org('org-b'), employee_id: 'e9', record_type: 'commission', amount: 500, status: 'pending', reference_date: '2026-03-05' }
    ],
    service_orders: [
      {
        id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000,
        discount: 0, total_taxes_amount: 0, payment_status: 'pending', commission_release_mode: 'proportional',
        commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }],
        items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
      },
      { id: 'o-b', ...org('org-b'), number: '900', status: 'completed', total_amount: 500, payment_status: 'pending' }
    ],
    service_order_installments: [],
    purchases: [
      { id: 'pu1', ...org('org-a'), total_amount: 700, payment_status: 'pending', bank_account_id: 'acc-a', purchase_date: '2026-03-10' },
      { id: 'pu-b', ...org('org-b'), total_amount: 90, payment_status: 'pending', bank_account_id: 'acc-b', purchase_date: '2026-03-10' }
    ]
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  auth.refreshSession.mockReset()
})

const post = (file: string, params: Record<string, string> = {}, body: unknown = {}, method = 'POST') =>
  callHandler(file, fakeEvent({ method, cookies, params, body }))

const balance = (id = 'acc-a') => fake.tables.bank_accounts!.find(a => a.id === id)!.current_balance as number
const tx = (id: string) => fake.tables.financial_transactions!.find(t => t.id === id)!
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)
const statements = (acc = 'acc-a') => fake.tables.bank_account_statements!.filter(s => s.bank_account_id === acc)
/** I10: Σ extrato (com sinal) == Δ saldo. */
const signed = (acc = 'acc-a') => Number(statements(acc).reduce((s, x) => s + (x.transaction_type === 'income' ? 1 : -1) * Number(x.amount), 0).toFixed(2))
const expectI10 = (start: number, acc = 'acc-a') => expect(Number((balance(acc) - start).toFixed(2))).toBe(signed(acc))

describe('P45 / KF-43: pay purchase (product decision)', () => {
  it('today it only changes the purchase status: does not create an entry, statement or touch the balance', async () => {
    const r = await post(H.purchasePay, { id: 'pu1' }, { payment_date: '2026-03-15' })
    expect(r.status).toBe(200)
    expect(fake.tables.purchases!.find(p => p.id === 'pu1')).toMatchObject({ payment_status: 'paid', payment_date: '2026-03-15' })
    expect(balance()).toBe(1000)
    expect(statements()).toHaveLength(0)
    expect(fake.tables.financial_transactions!.filter(t => t.purchase_id === 'pu1')).toHaveLength(0)
  })
  it('paying twice → 400', async () => {
    await post(H.purchasePay, { id: 'pu1' }, {})
    expect((await post(H.purchasePay, { id: 'pu1' }, {})).status).toBe(400)
  })
  it('purchase from another organization → 404 and nothing changes', async () => {
    expect((await post(H.purchasePay, { id: 'pu-b' }, {})).status).toBe(404)
    expect(fake.tables.purchases!.find(p => p.id === 'pu-b')!.payment_status).toBe('pending')
  })
})

describe('P46: financial/:id/pay (KF-18 regression)', () => {
  it('expense: balance −amount, 1 statement with before/after, entry paid', async () => {
    const r = await post(H.finPay, { id: 'exp1' })
    expect(r.status).toBe(200)
    expect(balance()).toBe(920)
    expect(statements()).toHaveLength(1)
    expect(statements()[0]).toMatchObject({ previous_balance: 1000, balance_after: 920, amount: 80, transaction_type: 'expense', financial_transaction_id: 'exp1' })
    expect(tx('exp1').status).toBe('paid')
    expectI10(1000)
  })
  it('income: balance +amount', async () => {
    await post(H.finPay, { id: 'inc1' })
    expect(balance()).toBe(1120)
    expectI10(1000)
  })
  it('already paid → 400 and balance does not move; paying twice moves it only once', async () => {
    expect((await post(H.finPay, { id: 'paid1' })).status).toBe(400)
    await post(H.finPay, { id: 'exp1' })
    expect((await post(H.finPay, { id: 'exp1' })).status).toBe(400)
    expect(balance()).toBe(920)
    expect(statements()).toHaveLength(1)
  })
  it('entry from another organization → 404', async () => {
    expect((await post(H.finPay, { id: 'exp-b' })).status).toBe(404)
    expect(balance('acc-b')).toBe(50)
    expect(tx('exp-b').status).toBe('pending')
  })
  it('no bank account: marks as paid and creates no statement', async () => {
    await post(H.finPay, { id: 'noacc' })
    expect(tx('noacc').status).toBe('paid')
    expect(statements()).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
  it('if the statement already exists (created by another flow), does not duplicate it or touch the balance', async () => {
    fake.tables.bank_account_statements!.push({ id: 's0', organization_id: 'org-a', bank_account_id: 'acc-a', financial_transaction_id: 'exp1', amount: 80, transaction_type: 'expense' })
    await post(H.finPay, { id: 'exp1' })
    expect(statements()).toHaveLength(1)
    expect(balance()).toBe(1000)
  })
})

describe('P47: financial/pay-entries-bulk', () => {
  const bulk = (entryIds: unknown) => post(H.bulk, {}, { entryIds })

  it('mixed batch (expense + income): counters, balance and statement reconcile (I10)', async () => {
    const r = await bulk(['exp1', 'inc1'])
    expect((r.body as any).data).toMatchObject({ paidCount: 2, skippedCount: 0, failedCount: 0 })
    expect(balance()).toBe(1040) // −80 + 120
    expect(statements()).toHaveLength(2)
    expectI10(1000)
  })
  it('paid, nonexistent and other-organization items do not break the batch; only the valid one moves', async () => {
    const r = await bulk(['exp1', 'paid1', 'nao-existe', 'exp-b'])
    expect((r.body as any).data).toMatchObject({ paidCount: 1, skippedCount: 1, failedCount: 2 })
    expect(balance()).toBe(920)
    expect(balance('acc-b')).toBe(50)
    expect(tx('exp-b').status).toBe('pending')
  })
  it('repeated ids count once; repeating the whole batch does not pay again', async () => {
    await bulk(['exp1', 'exp1', 'exp1'])
    expect(balance()).toBe(920)
    const again = await bulk(['exp1'])
    expect((again.body as any).data).toMatchObject({ paidCount: 0, skippedCount: 1 })
    expect(balance()).toBe(920)
    expect(statements()).toHaveLength(1)
  })
  it('empty list or more than 200 → 400', async () => {
    expect((await bulk([])).status).toBe(400)
    expect((await bulk(Array.from({ length: 201 }, (_, i) => `x${i}`))).status).toBe(400)
  })
  it('entry without account is paid without statement; with a prior statement it is not duplicated', async () => {
    fake.tables.bank_account_statements!.push({ id: 's0', organization_id: 'org-a', bank_account_id: 'acc-a', financial_transaction_id: 'exp1', amount: 80, transaction_type: 'expense' })
    const r = await bulk(['noacc', 'exp1'])
    expect((r.body as any).data).toMatchObject({ paidCount: 2, extratoSkippedCount: 1 })
    expect(statements()).toHaveLength(1)
    expect(balance()).toBe(1000)
  })
  it('linked commission (employee_financial_record_id) is marked as paid together', async () => {
    Object.assign(tx('exp1'), { employee_financial_record_id: 'cm1' })
    await bulk(['exp1'])
    expect(rec('cm1')!.status).toBe('paid')
  })
  // KF-41: igual ao KF-30, mas no pagamento em lote — o saldo é somado sem arredondar.
  it.fails('KF-41: 10 incomes of R$ 0,10 paid in a batch sum exactly R$ 1,00 in the balance', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `c${i}`)
    for (const id of ids) fake.tables.financial_transactions!.push({ id, ...org('org-a'), type: 'income', status: 'pending', amount: 0.1, due_date: '2026-03-10', bank_account_id: 'acc-a' })
    await bulk(ids)
    expect(balance()).toBe(1001)
  })
})

describe('P48 / KF-42: delete already paid entry', () => {
  // Pago pelo fluxo normal (saldo e extrato movidos); depois o usuário exclui o lançamento.
  it.fails('KF-42: deleting a paid expense restores the balance and removes/reverses the statement (I10)', async () => {
    await post(H.finPay, { id: 'exp1' })
    expect(balance()).toBe(920)
    const r = await post(H.finDelete, { id: 'exp1' }, { reason: 'lançado por engano' }, 'DELETE')
    expect(r.status).toBe(200)
    expect(tx('exp1').deleted_at).toBeTruthy()
    expect(balance()).toBe(1000)
  })
  it('deleting requires a reason (400) and an entry from another organization is 404', async () => {
    expect((await post(H.finDelete, { id: 'exp1' }, {}, 'DELETE')).status).toBe(400)
    expect((await post(H.finDelete, { id: 'exp-b' }, { reason: 'x' }, 'DELETE')).status).toBe(404)
  })
  it('deleting a still-pending expense does not touch the balance', async () => {
    expect((await post(H.finDelete, { id: 'exp1' }, { reason: 'duplicada' }, 'DELETE')).status).toBe(200)
    expect(tx('exp1').deleted_at).toBeTruthy()
    expect(balance()).toBe(1000)
  })
})

describe('C37 / C38: pay a commission (reports/commissions/:id/pay)', () => {
  const pay = (id: string, body: unknown = {}) => post(H.commPay, { id }, body)

  it('C37: creates a paid "Salários" expense, statement, reduces the balance and links the record to the transaction', async () => {
    const r = await pay('cm1', { paymentDate: '2026-03-20' })
    expect(r.status).toBe(200)
    const t = fake.tables.financial_transactions!.find(x => x.employee_financial_record_id === 'cm1')!
    expect(t).toMatchObject({ type: 'expense', status: 'paid', amount: 100, category: 'Salários', category_id: 'cat-sal', organization_id: 'org-a', due_date: '2026-03-20' })
    expect(rec('cm1')).toMatchObject({ status: 'paid', financial_transaction_id: t.id })
    // PR-15a (US-14): payment_date passa a ser instante (meio-dia BRT do dia escolhido); exige o MESMO dia BRT (aceita '2026-03-20' legado ou ISO).
    const brtDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(v))
    expect(brtDay(String(rec('cm1')!.payment_date))).toBe('2026-03-20')
    expect(balance()).toBe(900)
    expect(statements()[0]).toMatchObject({ previous_balance: 1000, balance_after: 900, amount: 100, transaction_type: 'expense' })
    expectI10(1000)
  })
  it('C38: paying twice (double click) → 409 and the balance drops only once', async () => {
    await pay('cm1')
    expect((await pay('cm1')).status).toBe(409)
    expect(balance()).toBe(900)
    expect(fake.tables.financial_transactions!.filter(x => x.employee_financial_record_id === 'cm1')).toHaveLength(1)
  })
  it('commission already paid → 409, from another organization → 404', async () => {
    expect((await pay('cm-paid')).status).toBe(409)
    expect((await pay('cm-b')).status).toBe(404)
    expect(rec('cm-b')!.status).toBe('pending')
    expect(balance()).toBe(1000)
  })
  it('bank account from another organization is refused and nothing is stored', async () => {
    const r = await pay('cm1', { bankAccountId: 'acc-b' })
    expect(r.status).toBe(400)
    expect(balance('acc-b')).toBe(50)
    expect(rec('cm1')!.status).toBe('pending')
    expect(fake.tables.financial_transactions!.filter(x => x.employee_financial_record_id === 'cm1')).toHaveLength(0)
  })
  it('without an account, uses the first active account of the own organization', async () => {
    await pay('cm1')
    expect(balance('acc-a')).toBe(900)
    expect(balance('acc-b')).toBe(50)
  })
  it('no active account → 400 and the commission stays pending', async () => {
    fake.tables.bank_accounts = fake.tables.bank_accounts!.filter(a => a.organization_id !== 'org-a')
    expect((await pay('cm1')).status).toBe(400)
    expect(rec('cm1')!.status).toBe('pending')
  })
})

describe('C42: pay-commissions-bulk', () => {
  const bulk = (registroIds: unknown, extra: Record<string, unknown> = {}) => post(H.commBulk, {}, { registroIds, ...extra })

  it('mixed batch: pays only the valid pending one; paid, other org and nonexistent fail; advance is ineligible', async () => {
    const r = await bulk(['cm1', 'cm-paid', 'adv1', 'cm-b', 'nao-existe'])
    // Contrato PR-2: "já paga" e não encontrado = falhas; advance = não elegível (skippedCount = alias de ineligibleCount).
    expect((r.body as any).data).toMatchObject({ paidCount: 1, failedCount: 3, ineligibleCount: 1, skippedCount: 1, criticalCount: 0 })
    expect(balance()).toBe(900)
    expect(rec('cm1')!.status).toBe('paid')
    expect(rec('adv1')!.status).toBe('pending')
    expect(rec('cm-b')!.status).toBe('pending')
    expectI10(1000)
  })
  it('multiple records: one "Salários" expense and one statement per record; balance drops by the sum', async () => {
    await bulk(['cm1', 'cm2'])
    expect(balance()).toBe(860)
    const exp = fake.tables.financial_transactions!.filter(t => t.employee_financial_record_id)
    expect(exp).toHaveLength(2)
    expect(exp.every(t => t.category === 'Salários' && t.status === 'paid' && t.type === 'expense')).toBe(true)
    expect(statements()).toHaveLength(2)
    expectI10(1000)
  })
  it('repeating the batch does not pay again (idempotent)', async () => {
    await bulk(['cm1'])
    const again = await bulk(['cm1'])
    expect((again.body as any).data).toMatchObject({ paidCount: 0, failedCount: 1, skippedCount: 0 })
    expect((again.body as any).data.results[0]).toMatchObject({ status: 'failed', code: 'ALREADY_PAID' })
    expect(balance()).toBe(900)
  })
  it('account from another organization → 400 and nothing is paid', async () => {
    const r = await bulk(['cm1'], { contaBancariaId: 'acc-b' })
    expect(r.status).toBe(400)
    expect(balance('acc-b')).toBe(50)
    expect(rec('cm1')!.status).toBe('pending')
  })
  it('failure in the middle of the record rolls back balance, statement and transaction (rollback)', async () => {
    // o registro "some" entre a leitura e a escrita final: o update devolve 0 linhas
    const original = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (table: string) => {
      const b = original(table)
      if (table !== 'employee_financial_records') return b
      const upd = b.update.bind(b)
      b.update = (values: any) => {
        const q = upd(values)
        if (values?.financial_transaction_id) fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.id !== 'cm1')
        return q
      }
      return b
    }
    const r = await bulk(['cm1'])
    expect((r.body as any).data).toMatchObject({ paidCount: 0, failedCount: 1 })
    expect(balance()).toBe(1000)
    expect(statements()).toHaveLength(0)
    const t = fake.tables.financial_transactions!.find(x => x.employee_financial_record_id === 'cm1')
    expect(t?.deleted_at).toBeTruthy()
  })
  it('empty list or more than 200 → 400', async () => {
    expect((await bulk([])).status).toBe(400)
    expect((await bulk(Array.from({ length: 201 }, (_, i) => `x${i}`))).status).toBe(400)
  })
})

describe('E18: cancel OS (cancel.post)', () => {
  const cancel = (id: string) => post(H.cancel, { id }, { reason: 'Motivo de teste' })
  // PR-5 (US-11): o seed base tem 'cm-paid' (comissão paga ativa) na OS o1, e isso passa a bloquear o cancelamento (409).
  // Estes testes cobrem outros cenários; por isso o registro pago sai do seed aqui. O KF-40 abaixo o recoloca.
  beforeEach(() => {
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.id !== 'cm-paid')
  })

  it('OS without payment: cancels, resets the snapshot and reverts pending commissions', async () => {
    const r = await cancel('o1')
    expect(r.status).toBe(200)
    const o = fake.tables.service_orders!.find(x => x.id === 'o1')!
    expect(o).toMatchObject({ status: 'cancelled', commission_amount: 0 })
    expect(fake.tables.employee_financial_records!.filter(x => x.service_order_id === 'o1' && x.status === 'pending')).toHaveLength(0)
    expect((r.body as any).data.deleted.commissions).toBeGreaterThan(0)
  })
  it('with payment (partial or full) is refused (409): the user must undo the payment first', async () => {
    Object.assign(fake.tables.service_orders!.find(x => x.id === 'o1')!, { payment_status: 'partial' })
    expect((await cancel('o1')).status).toBe(409)
    expect(fake.tables.service_orders!.find(x => x.id === 'o1')!.status).toBe('completed')
  })
  it('with a registered installment, even "pending", is refused (409)', async () => {
    fake.tables.service_order_installments!.push({ id: 'i1', ...org('org-a'), service_order_id: 'o1', amount: 1000, status: 'pending', kind: 'installment' })
    expect((await cancel('o1')).status).toBe(409)
  })
  it('with a one-off receipt recorded in the description "OS #número" is refused (409)', async () => {
    fake.tables.financial_transactions!.push({ id: 'x', ...org('org-a'), type: 'income', status: 'paid', amount: 10, description: 'Recebimento OS #100' })
    expect((await cancel('o1')).status).toBe(409)
  })
  it('already cancelled is idempotent; OS from another organization → 404', async () => {
    await cancel('o1')
    const again = await cancel('o1')
    expect(again.status).toBe(200)
    expect((again.body as any).data.deleted).toEqual({ statements: 0, transactions: 0, commissions: 0 })
    expect((await cancel('o-b')).status).toBe(404)
  })
  // KF-40 (PR-5, US-11): cancelar a OS com comissão paga ativa é recusado (409), como payment.delete. Possível com liberação
  // integral (commission_release_mode='full'): a comissão é paga antes de a OS receber qualquer valor. O usuário estorna a
  // comissão (US-01) e só então cancela.
  it('KF-40: commission already paid blocks the OS cancellation (409); it is not deleted or reversed', async () => {
    fake.tables.financial_transactions!.push({ id: 'ftc', ...org('org-a'), type: 'expense', status: 'paid', amount: 60, employee_financial_record_id: 'cm-paid', bank_account_id: 'acc-a' })
    fake.tables.bank_account_statements!.push({ id: 'sc', organization_id: 'org-a', bank_account_id: 'acc-a', financial_transaction_id: 'ftc', amount: 60, transaction_type: 'expense', previous_balance: 1060, balance_after: 1000 })
    fake.tables.employee_financial_records!.push({ id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc' })
    const r = await cancel('o1')
    expect(r.status).toBe(409)
    expect(rec('cm-paid')).toBeTruthy()
    expect(balance()).toBe(1000)
  })
})

describe('E19 / C43: manual generate-commissions', () => {
  // PR-8: o recálculo exige motivo (com ou sem employeeId).
  const generate = (body: unknown = {}) => post(H.generate, { id: 'o1' }, { reason: 'teste', ...(body as object) })
  const pendingTotal = () => Number(fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission' && r.status === 'pending' && ['cm1', 'cm2', 'cm-paid'].indexOf(String(r.id)) < 0).reduce((s, r) => s + Number(r.amount), 0).toFixed(2))

  beforeEach(() => {
    // zera as comissões do cenário base para isolar a geração
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1')
  })

  it('E19: calling twice does not duplicate records or amounts', async () => {
    fake.tables.service_order_installments!.push({ id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 1000, status: 'paid' })
    await generate()
    const first = fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission')
    await generate()
    const second = fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission')
    expect(first).toHaveLength(1)
    expect(second).toHaveLength(1)
    expect(Number(second[0]!.amount)).toBe(100)
  })
  it('nothing received does not release commission', async () => {
    await generate()
    expect(fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission' && Number(r.amount) > 0)).toHaveLength(0)
  })
  it('C43: with 40% received, the manual result equals the automatic flow (R$ 40 of R$ 100)', async () => {
    // fluxo automático
    await post(H.process, { id: 'o1' }, { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, status: 'paid' }, { amount: 600 }] })
    expect(pendingTotal()).toBe(40)
    const automatic = fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission').map(r => ({ e: r.employee_id, a: Number(r.amount) }))
    await generate()
    const manual = fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission').map(r => ({ e: r.employee_id, a: Number(r.amount) }))
    expect(manual).toEqual(automatic)
  })
  it('OS from another organization → error and no commission created', async () => {
    const r = await post(H.generate, { id: 'o-b' }, {})
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(fake.tables.employee_financial_records!.filter(x => x.service_order_id === 'o-b')).toHaveLength(0)
  })
})

describe('E16: PATCH installments/:id (reschedule / adjust amount)', () => {
  const patch = (installmentId: string, body: unknown, orderId = 'o1') =>
    post('server/api/service-orders/[id]/installments/[installmentId].patch.ts', { id: orderId, installmentId }, body, 'PATCH')
  const inst = (id: string) => fake.tables.service_order_installments!.find(i => i.id === id)!

  beforeEach(() => {
    fake.tables.service_order_installments!.push(
      { id: 'ip', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 400, status: 'pending', due_date: '2026-04-10' },
      { id: 'ipart', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 2, amount: 300, status: 'partial', due_date: '2026-04-20' },
      { id: 'ipaid', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 3, amount: 300, status: 'paid', due_date: '2026-04-30' }
    )
  })

  it('pending installment: changes date and amount without touching balance, statement or OS status', async () => {
    const r = await patch('ip', { due_date: '2026-05-05', amount: 450 })
    expect(r.status).toBe(200)
    expect(inst('ip')).toMatchObject({ due_date: '2026-05-05', amount: 450 })
    expect(balance()).toBe(1000)
    expect(statements()).toHaveLength(0)
    expect(fake.tables.service_orders!.find(o => o.id === 'o1')!.payment_status).toBe('pending')
  })
  it('partial or paid installment is locked (409): fix it by cancelling the receipt', async () => {
    expect((await patch('ipart', { amount: 100 })).status).toBe(409)
    expect((await patch('ipaid', { due_date: '2026-06-01' })).status).toBe(409)
    expect(inst('ipart').amount).toBe(300)
    expect(inst('ipaid').due_date).toBe('2026-04-30')
  })
  it.each([0, -5, 'abc'])('valor inválido (%s) → 400 e nada muda', async (amount) => {
    expect((await patch('ip', { amount })).status).toBe(400)
    expect(inst('ip').amount).toBe(400)
  })
  it('body without date or amount → 400', async () => {
    expect((await patch('ip', {})).status).toBe(400)
  })
  it('installment from another OS or another organization → 404', async () => {
    expect((await patch('ip', { amount: 10 }, 'o-b')).status).toBe(404)
    fake.tables.service_order_installments!.push({ id: 'ib', ...org('org-b'), service_order_id: 'o-b', amount: 50, status: 'pending' })
    expect((await patch('ib', { amount: 10 }, 'o-b')).status).toBe(404)
    expect(inst('ib').amount).toBe(50)
  })
})

describe('P41: modo de comissão vem da organização e fica fixo após a primeira liberação (D2)', () => {
  // O modo não é mais escolhido por pagamento (releaseCommissionsInFull é ignorado): a OS herda o da organização
  // enquanto não houver comissão liberada. Com ao menos uma linha de comissão o modo da OS não muda mais.
  const plan = (extra: Record<string, unknown> = {}) => post(H.process, { id: 'o1' }, {
    paymentMethod: 'pix', bankAccountId: 'acc-a', ...extra,
    installments: [{ amount: 100, status: 'paid' }, { amount: 900 }]
  })
  const setOrgMode = (mode: 'full' | 'proportional') => { fake.tables.organizations!.find(o => o.id === 'org-a')!.commission_release_mode = mode }
  const osMode = () => fake.tables.service_orders!.find(o => o.id === 'o1')!.commission_release_mode
  const undo = () => post('server/api/service-orders/[id]/payment.delete.ts', { id: 'o1' }, {}, 'DELETE')
  const commissions = () => Number(fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission' && r.status === 'pending' && !['cm1', 'cm2', 'cm-paid'].includes(String(r.id))).reduce((s, r) => s + Number(r.amount), 0).toFixed(2))

  beforeEach(() => {
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1')
  })

  it('P41a: org "full": 10% received releases 100% of the commission and the order becomes "full" (OS started as proportional)', async () => {
    setOrgMode('full')
    expect(osMode()).toBe('proportional')
    const r = await plan()
    expect(r.status).toBe(200)
    expect(commissions()).toBe(100)
    expect(osMode()).toBe('full')
  })
  it('P41a2: the legacy releaseCommissionsInFull flag is ignored: org "proportional" keeps 10% released', async () => {
    const r = await plan({ releaseCommissionsInFull: true })
    expect(r.status).toBe(200)
    expect(commissions()).toBe(10)
    expect(osMode()).toBe('proportional')
  })
  it('P41b: once commission exists the order keeps "full" even if the org changes to "proportional"; paying more does not re-sync', async () => {
    setOrgMode('full')
    expect((await plan()).status).toBe(200)
    expect(commissions()).toBe(100)
    setOrgMode('proportional')
    const writesBefore = fake.writes.length
    const i2 = fake.tables.service_order_installments!.find(i => i.service_order_id === 'o1' && i.status === 'pending')!
    const pay = await post('server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts', { id: 'o1', installmentId: String(i2.id) }, { bankAccountId: 'acc-a', paymentMethod: 'pix' })
    expect(pay.status).toBe(200)
    expect(osMode()).toBe('full')
    expect(fake.writes.slice(writesBefore).filter(w => w.table === 'service_orders' && w.values && 'commission_release_mode' in (w.values as object))).toHaveLength(0)
    expect(commissions()).toBe(100)
  })
  it('P41c (D2, characterization): after undo removes every commission row the next plan re-reads the org: "full" order becomes "proportional" (reversible while no commission remains)', async () => {
    setOrgMode('full')
    await plan()
    expect(osMode()).toBe('full')
    const u = await undo()
    expect(u.status).toBe(200)
    expect(commissions()).toBe(0)
    expect(fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o1' && r.record_type === 'commission')).toHaveLength(0)
    setOrgMode('proportional')
    const r = await plan()
    expect(r.status).toBe(200)
    expect(osMode()).toBe('proportional')
    expect(commissions()).toBe(10)
  })
})

describe('Audit (Layer 2): before/after on commission routes and cancellation', () => {
  /** Chama o handler com um contexto de auditoria e devolve o que o plugin anexaria à linha. */
  async function audited(file: string, params: Record<string, string>, body: unknown = {}, method = 'POST') {
    const event = fakeEvent({ method, cookies, params, body }) as ReturnType<typeof fakeEvent> & { context: { audit: Record<string, any> } }
    event.context = { audit: { requestId: 'req-1', startedAt: 0 } }
    const res = await callHandler(file, event)
    return { res, audit: event.context.audit }
  }

  it('paying commission: stores status before/after, transaction, account and balance', async () => {
    const { res, audit } = await audited(H.commPay, { id: 'cm1' }, { paymentDate: '2026-03-20' })
    expect(res.status).toBe(200)
    expect(audit.resourceType).toBe('employee_financial_record')
    expect(audit.resourceId).toBe('cm1')
    expect(audit.changes.changed_fields).toContain('status')
    expect(audit.changes.diff.status).toEqual({ from: 'pending', to: 'paid' })
    expect(audit.changes.extra).toMatchObject({ bank_account_id: 'acc-a', balance: { from: 1000, to: 900 } })
  })
  it('paying a commission that fails (already paid) leaves no before/after', async () => {
    const { res, audit } = await audited(H.commPay, { id: 'cm-paid' })
    expect(res.status).toBe(409)
    expect(audit.changes).toBeUndefined()
  })
  it('deleting commission: stores the deleted record (amount, employee, OS)', async () => {
    const { res, audit } = await audited('server/api/reports/commissions/[id].delete.ts', { id: 'cm1' }, {}, 'DELETE')
    expect(res.status).toBe(200)
    expect(audit.resourceId).toBe('cm1')
    expect(audit.changes.before).toMatchObject({ id: 'cm1', amount: 100, employee_id: 'e1', service_order_id: 'o1' })
  })
  it('generate-commissions: stores the commission per employee before and after the recalculation', async () => {
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1')
    fake.tables.employee_financial_records!.push({ id: 'old', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 5, status: 'pending', service_order_id: 'o1' })
    fake.tables.service_order_installments!.push({ id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 1000, status: 'paid' })
    const { res, audit } = await audited(H.generate, { id: 'o1' }, { reason: 'teste' })
    expect(res.status).toBe(200)
    expect(audit.resourceType).toBe('service_order')
    expect(audit.resourceId).toBe('o1')
    expect(audit.changes.diff.e1.from).toEqual([{ amount: 5, status: 'pending' }])
    // PR-8: o recálculo manual substitui os pendentes por um único registro com o direito de R$ 100
    expect(audit.changes.diff.e1.to).toEqual([{ amount: 100, status: 'pending' }])
  })
  it('cancelling OS: stores status before/after and what was reverted', async () => {
    // PR-5: comissão paga ativa bloqueia o cancelamento (409); este teste audita o cancelamento com comissões pendentes.
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.id !== 'cm-paid')
    const { res, audit } = await audited(H.cancel, { id: 'o1' }, { reason: 'Motivo de teste' })
    expect(res.status).toBe(200)
    expect(audit.changes.diff.status).toEqual({ from: 'completed', to: 'cancelled' })
    expect(audit.changes.extra.deleted.commissions).toBeGreaterThan(0)
  })
})

describe('KF-44: delete already paid commission (reports/commissions/:id DELETE)', () => {
  // PR-4 (US-01, P4-19): KF-44 fecha por ESTORNO, não por 409. Comissão paga exige motivo (400 sem ele) e a exclusão
  // com motivo faz soft delete do registro, exclui a despesa e devolve o saldo (linha de estorno no extrato).
  // Seed: o 'cm-paid' base é órfão; aqui ganha despesa e extrato (saldo atual 1000 = 1060 pré-pagamento - 60).
  const linkPaid = () => {
    fake.tables.financial_transactions!.push({ id: 'ftc-44', ...org('org-a'), type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cm-paid', description: 'Comissão' })
    fake.tables.bank_account_statements!.push({ id: 'sc-44', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc-44', transaction_type: 'expense', amount: 60, previous_balance: 1060, balance_after: 1000 })
    rec('cm-paid')!.financial_transaction_id = 'ftc-44'
  }
  it('KF-44 (a): already paid commission without reason → 400 and everything intact', async () => {
    linkPaid()
    const res = await post('server/api/reports/commissions/[id].delete.ts', { id: 'cm-paid' }, {}, 'DELETE')
    expect(res.status).toBe(400)
    expect(rec('cm-paid')!.deleted_at ?? null).toBeNull()
    expect(tx('ftc-44').deleted_at ?? null).toBeNull()
    expect(balance()).toBe(1000)
    expect(statements()).toHaveLength(1)
  })
  it('KF-44 (b): already paid commission with reason → soft delete, expense excluded, balance restored (I10)', async () => {
    linkPaid()
    const res = await post('server/api/reports/commissions/[id].delete.ts', { id: 'cm-paid' }, { reason: 'Pagamento em duplicidade' }, 'DELETE')
    expect(res.status).toBe(200)
    expect(rec('cm-paid')).toMatchObject({ status: 'paid', deletion_reason: 'Pagamento em duplicidade' })
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
    expect(tx('ftc-44').deleted_at).toBeTruthy()
    expect(balance()).toBe(1060)
    expect(statements()).toHaveLength(2) // a linha original permanece + a de estorno
    expectI10(1060)
  })
  it('pending commission can be deleted; from another organization → 404', async () => {
    expect((await post('server/api/reports/commissions/[id].delete.ts', { id: 'cm1' }, {}, 'DELETE')).status).toBe(200)
    expect(rec('cm1')).toBeUndefined()
    expect((await post('server/api/reports/commissions/[id].delete.ts', { id: 'cm-b' }, {}, 'DELETE')).status).toBe(404)
    expect(rec('cm-b')).toBeTruthy()
  })
})
