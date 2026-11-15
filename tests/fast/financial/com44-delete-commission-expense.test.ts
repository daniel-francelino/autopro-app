// COM-44 (A6): excluir pela tela Financeiro a despesa ligada a comissão PAGA retorna 409 orientando o estorno.
// Despesas comuns e despesas ligadas a comissão não paga seguem excluindo como antes.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS } from '../../support/phase3-guard-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const FILE = 'server/api/financial/[id].delete.ts'
type Row = Record<string, any>

const tx = (id: string, over: Row = {}): Row => ({
  id, organization_id: 'org-a', status: 'paid', type: 'expense', amount: 50, due_date: '2026-11-10', description: 'Lançamento',
  bank_account_id: 'ba1', deleted_at: null, service_order_id: null, employee_financial_record_id: null, ...over
})
const rec = (id: string, over: Row = {}): Row => ({
  id, organization_id: 'org-a', employee_id: 'emp1', service_order_id: 'o1', record_type: 'commission', status: 'paid',
  amount: 50, deleted_at: null, ...over
})

function seed(transactions: Row[], records: Row[]) {
  fake = createFakeSupabase(guardSeed(['financial.delete'], {
    service_orders: [{ id: 'o1', organization_id: 'org-a' }],
    employees: [{ id: 'emp1', organization_id: 'org-a', name: 'João' }],
    bank_accounts: [{ id: 'ba1', organization_id: 'org-a', current_balance: 1000, is_active: true, name: 'Caixa' }],
    bank_account_statements: [], financial_categories: [], service_order_installments: [], service_order_events: [],
    financial_transactions: transactions,
    employee_financial_records: records
  }))
  const u = USERS.admin
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: u.id, email: u.email } }, error: null })
}

const del = (id: string, body: unknown = { reason: 'engano' }) => {
  const e = fakeEvent({ method: 'DELETE', cookies: { 'sb-access-token': 'tok' }, params: { id }, body })
  ;(e as any).context = { audit: { requestId: '22222222-2222-4222-8222-222222222222', userId: USERS.admin.id, actorType: 'user' } }
  return callHandler(FILE, e)
}
const txRow = (id: string) => (fake.tables.financial_transactions as Row[]).find(t => t.id === id)!

beforeEach(() => {
  auth.refreshSession.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('COM-44: exclusão de despesa de comissão no Financeiro', () => {
  it('despesa ligada a comissão paga: 409 em pt-BR orientando estornar a comissão com motivo, sem tocar em nada', async () => {
    seed([tx('t1', { employee_financial_record_id: 'r1' })], [rec('r1')])
    const res = await del('t1')
    expect(res.status).toBe(409)
    expect(res.error?.statusMessage).toMatch(/lançamento de comissão\/pagamento/i)
    expect(res.error?.statusMessage).toMatch(/estorne o pagamento em Relatórios > Comissões/i)
    expect(res.error?.statusMessage).toMatch(/motivo/i)
    expect((res.error as any).data).toMatchObject({ code: 'COMMISSION_PAID_EXPENSE', employeeFinancialRecordId: 'r1' })
    expect(txRow('t1').deleted_at).toBeNull()
    expect((fake.tables.employee_financial_records as Row[])[0]!.status).toBe('paid')
    expect(fake.tables.bank_account_statements).toHaveLength(0)
  })

  it('B3: adiantamento/salário/desconto pagos também bloqueiam com a mesma mensagem e code', async () => {
    for (const record_type of ['advance', 'salary', 'discount']) {
      seed([tx('t1', { employee_financial_record_id: 'r1' })], [rec('r1', { record_type })])
      const res = await del('t1')
      expect(res.status).toBe(409)
      expect(res.error?.statusMessage).toMatch(/comissão, adiantamento, salário ou desconto/i)
      expect((res.error as any).data).toMatchObject({ code: 'COMMISSION_PAID_EXPENSE' })
      expect(txRow('t1').deleted_at).toBeNull()
    }
  })

  it('o 409 vale mesmo sem motivo informado? Não: motivo obrigatório (400) continua vindo antes', async () => {
    seed([tx('t1', { employee_financial_record_id: 'r1' })], [rec('r1')])
    expect((await del('t1', {})).status).toBe(400)
  })

  it('não regressão: despesa comum (sem vínculo) exclui como antes', async () => {
    seed([tx('t2')], [rec('r1')])
    const res = await del('t2')
    expect(res.status).toBe(200)
    expect(txRow('t2').deleted_at).not.toBeNull()
  })

  it('não regressão: despesa ligada a comissão NÃO paga (pendente) ou já estornada exclui como antes', async () => {
    seed([tx('t3', { employee_financial_record_id: 'r2' })], [rec('r2', { status: 'pending' })])
    expect((await del('t3')).status).toBe(200)
    expect(txRow('t3').deleted_at).not.toBeNull()

    seed([tx('t4', { employee_financial_record_id: 'r3' })], [rec('r3', { deleted_at: '2026-11-01T00:00:00Z' })])
    expect((await del('t4')).status).toBe(200)
  })

  it('isolamento: comissão paga de OUTRA organização não bloqueia a despesa', async () => {
    seed([tx('t5', { employee_financial_record_id: 'r4' })], [rec('r4', { organization_id: 'org-b' })])
    expect((await del('t5')).status).toBe(200)
  })
})
