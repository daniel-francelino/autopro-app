// A4 (COM-10) + A5 (COM-3/COM-32/COM-37, D6): tipos pagáveis no relatório e conta de pagamento.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

type Row = Record<string, any>
const PAY_FILE = 'server/api/reports/commissions/[id]/pay.post.ts'
const BULK_FILE = 'server/api/financial/pay-commissions-bulk.post.ts'
const ENTRIES_FILE = 'server/api/financial/pay-entries-bulk.post.ts'
const cookies = { 'sb-access-token': 'tok' }
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const acc = (id: string, name: string, extra: Row = {}) => ({ id, organization_id: 'org-a', account_name: name, current_balance: 1000, is_active: true, deleted_at: null, ...extra })

function seed(accounts: Row[], defaultAccountId: string | null = null) {
  const orgs = seedOrganizations('proportional').map((o: Row) => (o.id === 'org-a' ? { ...o, default_bank_account_id: defaultAccountId } : o))
  fake = createFakeSupabase({
    organizations: orgs,
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'financial.update', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }],
    bank_accounts: accounts,
    bank_account_statements: [],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    financial_transactions: [],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: ['commission', 'bonus', 'advance', 'salary', 'discount'].map(t => (
      { id: `r-${t}`, ...org('org-a'), employee_id: 'e1', record_type: t, amount: 100, status: 'pending', reference_date: '2026-03-05' }
    )),
    service_orders: [],
    service_order_installments: [],
    service_order_events: []
  })
}

const run = (file: string, init: Parameters<typeof fakeEvent>[0]) => callHandler(file, fakeEvent({ method: 'POST', cookies, ...init }))
const payOne = (id: string, body: unknown = {}) => run(PAY_FILE, { params: { id }, body })
const bulk = (registroIds: string[], extra: Row = {}) => run(BULK_FILE, { body: { registroIds, ...extra } })
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)!
const balance = (id: string) => fake.tables.bank_accounts!.find(r => r.id === id)!.current_balance
const txAccount = () => fake.tables.financial_transactions!.at(-1)?.bank_account_id

beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('A4 pay.post.ts: tipos', () => {
  beforeEach(() => seed([acc('acc-1', 'Alfa')]))

  it.each(['advance', 'salary', 'discount'])('recusa %s com 400 pt-BR sem alterar nada', async (t) => {
    const res = await payOne(`r-${t}`)
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.body ?? res)).toContain('Financeiro')
    expect(rec(`r-${t}`).status).toBe('pending')
    expect(fake.tables.financial_transactions).toHaveLength(0)
    expect(balance('acc-1')).toBe(1000)
  })

  it.each(['commission', 'bonus'])('paga %s', async (t) => {
    expect((await payOne(`r-${t}`)).status).toBe(200)
    expect(rec(`r-${t}`).status).toBe('paid')
    expect(balance('acc-1')).toBe(900)
  })

  it('Financeiro (pay-entries-bulk) continua pagando despesa de qualquer tipo de registro', async () => {
    seed([acc('acc-1', 'Alfa')])
    fake.tables.financial_transactions!.push({ id: 'ft-adv', ...org('org-a'), type: 'expense', status: 'pending', amount: 50, due_date: '2026-03-10', bank_account_id: 'acc-1', description: 'Adiantamento', employee_financial_record_id: 'r-advance' })
    const res = await run(ENTRIES_FILE, { body: { entryIds: ['ft-adv'] } })
    expect(res.status).toBe(200)
    expect(fake.tables.financial_transactions!.find(t => t.id === 'ft-adv')!.status).toBe('paid')
  })
})

describe.each([['individual', (id: string, b: Row = {}) => payOne(id, b)], ['lote', (id: string, b: Row = {}) => bulk([id], b)]] as const)('A5 conta [%s]', (mode, pay) => {
  const req = (account?: string) => (mode === 'individual' ? { bankAccountId: account } : { contaBancariaId: account })

  it('sem conta: usa a preferencial da organização', async () => {
    seed([acc('acc-1', 'Alfa'), acc('acc-2', 'Zeta')], 'acc-2')
    await pay('r-commission', req())
    expect(txAccount()).toBe('acc-2')
    expect(balance('acc-2')).toBe(900)
  })

  it('sem preferencial: primeira ativa por nome ASC (ignora excluída e inativa)', async () => {
    seed([acc('acc-z', 'Zeta'), acc('acc-del', 'Aaa', { deleted_at: '2026-01-01T00:00:00Z' }), acc('acc-off', 'Abb', { is_active: false }), acc('acc-b', 'Beta'), acc('acc-o', 'Outra', { organization_id: 'org-b' })])
    await pay('r-commission', req())
    expect(txAccount()).toBe('acc-b')
  })

  it('preferencial excluída ou inativa cai para a primeira ativa por nome', async () => {
    seed([acc('acc-pref', 'Aaa', { deleted_at: '2026-01-01T00:00:00Z' }), acc('acc-m', 'Meio'), acc('acc-z', 'Zeta')], 'acc-pref')
    await pay('r-commission', req())
    expect(txAccount()).toBe('acc-m')
  })

  it('usuário troca a conta: usa a informada', async () => {
    seed([acc('acc-1', 'Alfa'), acc('acc-2', 'Zeta')], 'acc-1')
    await pay('r-commission', req('acc-2'))
    expect(txAccount()).toBe('acc-2')
  })

  it.each([
    ['excluída', { deleted_at: '2026-01-01T00:00:00Z' }],
    ['inativa', { is_active: false }],
    ['de outro tenant', { organization_id: 'org-b' }]
  ])('conta informada %s é recusada (400) sem reservar o registro', async (_n, extra) => {
    seed([acc('acc-1', 'Alfa'), acc('acc-x', 'Xis', extra)])
    const res = await pay('r-commission', req('acc-x'))
    expect(res.status).toBe(400)
    expect(rec('r-commission').status).toBe('pending')
    expect(fake.tables.financial_transactions).toHaveLength(0)
    expect(balance('acc-x')).toBe(1000)
  })

  it('sem nenhuma conta ativa: 400', async () => {
    seed([acc('acc-off', 'Abb', { is_active: false })])
    const res = await pay('r-commission', req())
    expect(res.status).toBe(400)
    expect(rec('r-commission').status).toBe('pending')
  })
})
