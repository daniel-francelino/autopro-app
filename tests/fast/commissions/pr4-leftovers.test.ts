// PR-4 (achados residuais da revisão da PR-4A, docs/reviews/code/comissoes-pr4a-estorno.md): leitores de
// employee_financial_records que ignoram deleted_at. Escritos ANTES do código (red).
//  - L1: process-payment.post.ts (syncOrderReleaseModeFromOrg): comissão paga já EXCLUÍDA não conta como "liberada".
//  - L2: service-orders/index.get.ts: has_commissions ignora registro excluído.
//  - L3: reports/commissions/[id]/pay.post.ts: o desfazer da reserva não toca registro excluído
//        (um DELETE durante o pagamento não pode deixar o registro pending e excluído).
// Fora de escopo (PR-5): cancel.post.ts e service-orders/[id].delete.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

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
const PROCESS = 'server/api/service-orders/[id]/process-payment.post.ts'
const LIST = 'server/api/service-orders/index.get.ts'
const PAY = 'server/api/reports/commissions/[id]/pay.post.ts'
const DELETED = '2026-03-09T10:00:00Z'
const excluded = { id: 'c-excl', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'o1', record_type: 'commission', status: 'paid', amount: 5, deleted_at: DELETED, deletion_source: 'employee_financial_records.paid_reversal' }

function seed(records: Record<string, unknown>[] = [excluded]) {
  fake = createFakeSupabase({
    organizations: [{ id: 'org-a', commission_release_mode: 'full' }],
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: ['orders.pay', 'financial.update', 'orders.read'].map((code, i) => ({ id: `a${i}`, code, deleted_at: null })),
    role_actions: [0, 1, 2].map(i => ({ role_id: 'r', action_id: `a${i}`, is_granted: true })),
    service_orders: [{
      id: 'o1', organization_id: 'org-a', number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'proportional',
      commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }],
      items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    clients: [], vehicles: [], master_products: [],
    service_order_installments: [], service_order_events: [],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [], financial_transactions: [],
    financial_categories: [{ id: 'cat-srv', organization_id: 'org-a', name: 'Serviços', type: 'income', is_default: true, deleted_at: null }, { id: 'cat-sal', organization_id: 'org-a', name: 'Salários', type: 'expense', is_default: true, deleted_at: null }],
    employee_financial_records: records.map(r => ({ ...r })),
    appointments: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  auth.refreshSession.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('L1: process-payment ignora comissão excluída ao sincronizar o modo da OS', () => {
  it('só há comissão paga EXCLUÍDA: o modo da OS segue o da org (full)', async () => {
    const r = await callHandler(PROCESS, fakeEvent({
      method: 'POST', cookies, params: { id: 'o1' },
      body: { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 100, status: 'paid' }, { amount: 900 }] }
    }))
    expect(r.status).toBe(200)
    expect(fake.tables.service_orders!.find(o => o.id === 'o1')!.commission_release_mode).toBe('full')
  })

  it('controle: comissão ativa continua bloqueando a troca de modo', async () => {
    seed([{ ...excluded, id: 'c-live', deleted_at: null, deletion_source: null }])
    const r = await callHandler(PROCESS, fakeEvent({
      method: 'POST', cookies, params: { id: 'o1' },
      body: { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 100, status: 'paid' }, { amount: 900 }] }
    }))
    expect(r.status).toBe(200)
    expect(fake.tables.service_orders!.find(o => o.id === 'o1')!.commission_release_mode).toBe('proportional')
  })
})

describe('L2: lista de OS não marca has_commissions por registro excluído', () => {
  const list = () => callHandler(LIST, fakeEvent({ method: 'GET', cookies, query: {} }))
  const flag = (r: Awaited<ReturnType<typeof list>>) => ((r.body as any).items ?? (r.body as any).data?.items ?? []).find((o: any) => o.id === 'o1')?.has_commissions

  it('só registro excluído -> has_commissions false', async () => {
    const r = await list()
    expect(r.status).toBe(200)
    expect(flag(r)).toBe(false)
  })

  it('controle: registro ativo -> has_commissions true', async () => {
    seed([{ ...excluded, id: 'c-live', deleted_at: null, deletion_source: null }])
    expect(flag(await list())).toBe(true)
  })
})

describe('L3: pay.post.ts não desfaz a reserva sobre registro excluído', () => {
  it('falha após a reserva: o update que volta para pending exige deleted_at nulo', async () => {
    seed([{ id: 'cm1', organization_id: 'org-a', employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05', deleted_at: null }])
    fake.failNext('financial_transactions', 'boom', { op: 'insert' })
    const r = await callHandler(PAY, fakeEvent({ method: 'POST', cookies, params: { id: 'cm1' }, body: {} }))
    expect(r.status).toBe(500)
    const undo = fake.writes.find(w => w.table === 'employee_financial_records' && w.op === 'update' && (w.values as Record<string, unknown>).status === 'pending')
    expect(undo, 'update de desfazer a reserva').toBeTruthy()
    expect(undo!.filters).toEqual(expect.arrayContaining(['id=cm1', 'organization_id=org-a', 'deleted_at is null']))
  })
})

// L4 (revisão da PR-4B, M-2): limite do motivo (500 após trim) nos dois endpoints de exclusão; descrição do extrato (varchar 300) truncada.
describe('L4: limite de tamanho do motivo da exclusão', () => {
  const DEL = 'server/api/reports/commissions/[id].delete.ts'
  const BULK = 'server/api/reports/commissions/bulk-delete.post.ts'
  const paid = { id: 'cm-paid', organization_id: 'org-a', employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc', deleted_at: null }
  function seedDel(stmtDescription = 'Comissão OS 100') {
    fake = createFakeSupabase({
      organizations: [{ id: 'org-a', commission_release_mode: 'proportional' }],
      user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
      roles: [{ id: 'r', name: 'operador', is_system_role: false }],
      actions: [{ id: 'a0', code: 'financial.delete', deleted_at: null }],
      role_actions: [{ role_id: 'r', action_id: 'a0', is_granted: true }],
      bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
      bank_account_statements: [{ id: 'sc', organization_id: 'org-a', deleted_at: null, bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 60, previous_balance: 1060, balance_after: 1000, description: stmtDescription }],
      financial_transactions: [{ id: 'ftc', organization_id: 'org-a', deleted_at: null, type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cm-paid', description: 'Comissão OS 100' }],
      employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
      employee_financial_records: [{ ...paid }],
      service_orders: [{ id: 'o1', organization_id: 'org-a', number: '100', status: 'completed', deleted_at: null }],
      service_order_events: []
    })
  }
  const one = (reason: string) => callHandler(DEL, fakeEvent({ method: 'DELETE', cookies, params: { id: 'cm-paid' }, body: { reason } }))
  const many = (reason: string) => callHandler(BULK, fakeEvent({ method: 'POST', cookies, body: { registroIds: ['cm-paid'], reason } }))

  it.each([['individual', one], ['lote', many]] as const)('%s: motivo > 500 (após trim) -> 400 e zero escritas', async (_l, run) => {
    seedDel()
    const r = await run('x'.repeat(501))
    expect(r.status).toBe(400)
    expect(fake.writes).toHaveLength(0)
  })
  it.each([['individual', one], ['lote', many]] as const)('%s: motivo de exatamente 500 (com espaços nas pontas) é aceito e gravado completo', async (_l, run) => {
    seedDel()
    const reason = 'y'.repeat(500)
    const r = await run(`  ${reason}  `)
    expect(r.status).toBe(200)
    expect(fake.tables.employee_financial_records![0]!.deletion_reason).toBe(reason)
  })
  it('descrição do estorno no extrato nunca passa de 300; motivo completo em deletion_reason', async () => {
    seedDel('D'.repeat(400))
    const reason = 'z'.repeat(500)
    expect((await one(reason)).status).toBe(200)
    const rev = fake.tables.bank_account_statements!.find(s => s.id !== 'sc')!
    expect(String(rev.description).length).toBeLessThanOrEqual(300)
    expect(fake.tables.employee_financial_records![0]!.deletion_reason).toBe(reason)
  })
})

describe('L5: texto do modal de exclusão em lote (estático)', () => {
  it('não diz "permanentemente"', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('app/pages/app/reports/commissions.vue', 'utf8')).not.toMatch(/permanentemente/)
  })
})
