// PR-4 parte A (US-01), P4-22..P4-24: os bloqueios "existe comissão paga na OS" passam a IGNORAR registro com deleted_at
// (comissão paga já estornada pela exclusão da US-01). Comissão paga ATIVA continua bloqueando (409).
// Rotas: service-orders/[id]/payment.delete.ts, installments/[installmentId].delete.ts e o helper
// server/utils/service-order-receipt-reversal.ts. Red hoje: nenhum dos três filtra deleted_at (verificado na leitura).
// Decisão adotada (proposta): o registro excluído também NUNCA é apagado nem reestornado por essas rotas (trilha de auditoria).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { reverseServiceOrderReceipt } from '../../../server/utils/service-order-receipt-reversal'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
vi.mock('../../../server/utils/service-order-commissions', () => ({
  releaseServiceOrderCommissions: vi.fn(async () => ({ commissions: [], totalCommission: 0, warnings: [] }))
}))

installNitroGlobals()
await installServerUtilsGlobals()

const UNDO = 'server/api/service-orders/[id]/payment.delete.ts'
const DEL_INSTALLMENT = 'server/api/service-orders/[id]/installments/[installmentId].delete.ts'
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const EXCLUDED = { id: 'c-excl', ...org('org-a'), employee_id: 'e1', record_type: 'commission', status: 'paid', amount: 30, service_order_id: 'o1', deleted_at: '2026-03-09T10:00:00Z', deleted_by: 'a@a.com', deletion_reason: 'duplicidade', deletion_source: 'employee_financial_records.paid_reversal' }
const ACTIVE = { id: 'c-act', ...org('org-a'), employee_id: 'e1', record_type: 'commission', status: 'paid', amount: 40, service_order_id: 'o1' }

function seed(records: Array<Record<string, unknown>>) {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'orders.cancel', deleted_at: null }, { id: 'a2', code: 'financial.delete', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }, { role_id: 'r', action_id: 'a2', is_granted: true }],
    service_orders: [{ id: 'o1', ...org('org-a'), number: 'OS1', status: 'completed', total_amount: 100, payment_status: 'paid' }],
    service_order_installments: [{ id: 'i1', ...org('org-a'), service_order_id: 'o1', installment_number: 1, amount: 100, status: 'paid', financial_transaction_id: 't1', payment_date: '2026-03-01' }],
    financial_transactions: [{ id: 't1', ...org('org-a'), type: 'income', status: 'paid', amount: 100, service_order_id: 'o1', service_order_installment_id: 'i1', bank_account_id: 'acc', due_date: '2026-03-01' }],
    bank_accounts: [{ id: 'acc', organization_id: 'org-a', current_balance: 1100 }],
    bank_account_statements: [{ id: 's1', ...org('org-a'), bank_account_id: 'acc', financial_transaction_id: 't1', transaction_type: 'income', amount: 100, previous_balance: 1000, balance_after: 1100 }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: records.map(r => ({ ...r })),
    service_order_events: []
  })
}

beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const cookies = { 'sb-access-token': 'tok' }
const undo = () => callHandler(UNDO, fakeEvent({ method: 'DELETE', cookies, params: { id: 'o1' } }))
const delInstallment = () => callHandler(DEL_INSTALLMENT, fakeEvent({ method: 'DELETE', cookies, params: { id: 'o1', installmentId: 'i1' }, body: { reason: 'erro de lançamento' } }))
const balance = () => fake.tables.bank_accounts![0]!.current_balance as number
const excluded = () => fake.tables.employee_financial_records!.find(r => r.id === 'c-excl')

describe('P4-22: payment.delete ignora comissão paga já excluída (estornada)', () => {
  it('só a excluída: não responde 409, desfaz o recebimento (saldo 1000) e preserva o registro excluído', async () => {
    seed([EXCLUDED])
    const r = await undo()
    expect(r.status).toBe(200)
    expect(balance()).toBe(1000)
    expect(fake.tables.bank_account_statements).toHaveLength(0)
    expect(excluded()).toMatchObject({ status: 'paid', deletion_reason: 'duplicidade', deletion_source: 'employee_financial_records.paid_reversal' })
    expect(excluded()!.deleted_at).toBe('2026-03-09T10:00:00Z')
    expect(fake.writes.some(w => w.table === 'employee_financial_records' && w.op === 'delete')).toBe(false)
  })
})

describe('P4-23: comissão paga ATIVA continua bloqueando payment.delete', () => {
  it('excluída + ativa: 409 e saldo intacto', async () => {
    seed([EXCLUDED, ACTIVE])
    expect((await undo()).status).toBe(409)
    expect(balance()).toBe(1100)
    expect(fake.writes).toHaveLength(0)
  })
})

describe('P4-24: exclusão de parcela e service-order-receipt-reversal', () => {
  it('parcela: só a excluída -> não responde 409', async () => {
    seed([EXCLUDED])
    const r = await delInstallment()
    expect(r.status).toBe(200)
    expect(balance()).toBe(1000)
    expect(excluded()!.deleted_at).toBe('2026-03-09T10:00:00Z')
  })

  it('parcela: excluída + ativa -> 409 mantido', async () => {
    seed([EXCLUDED, ACTIVE])
    expect((await delInstallment()).status).toBe(409)
    expect(balance()).toBe(1100)
    expect(fake.writes).toHaveLength(0)
  })

  const reverse = () => reverseServiceOrderReceipt({
    supabase: fake.client, organizationId: 'org-a', userEmail: 'a@a.com', reason: 'erro', source: 'service_orders.financial_transactions.delete',
    transaction: { id: 't1', type: 'income', service_order_id: 'o1', service_order_installment_id: 'i1' }
  })

  it('helper: só a excluída -> reverte o recebimento (saldo 1000)', async () => {
    seed([EXCLUDED])
    await expect(reverse()).resolves.toBeTruthy()
    expect(balance()).toBe(1000)
  })

  it('helper: excluída + ativa -> 409 e saldo intacto', async () => {
    seed([EXCLUDED, ACTIVE])
    await expect(reverse()).rejects.toMatchObject({ statusCode: 409 })
    expect(balance()).toBe(1100)
  })
})
