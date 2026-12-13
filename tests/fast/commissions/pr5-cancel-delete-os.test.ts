// PR-5 (US-11): cancelar ou excluir OS com comissão PAGA ATIVA retorna 409 (como payment.delete); para prosseguir o usuário
// estorna a comissão pelo fluxo da US-01 (DELETE com motivo) e depois cancela/exclui.
// Cenários P5-01..P5-12 de docs/testing/comissoes-cenarios-pr7-pr4-pr5.md. Escritos ANTES do código (red).
// Handlers: server/api/service-orders/[id]/cancel.post.ts e server/api/service-orders/[id].delete.ts.
// Achado M-1 (docs/reviews/code/comissoes-pr4a-estorno.md): hoje ambos leem employee_financial_records SEM deleted_at; após a
// PR-4 isso apagaria fisicamente o registro já estornado e reverteria o extrato de novo (crédito duplo, perda de rastro).
//
// DECISÕES ADOTADAS (PROPOSTAS; confirmar):
//  - D-12: só record_type='commission' bloqueia; bônus/adiantamento pagos vinculados à OS NÃO bloqueiam (P5-06).
//  - D-13: texto do 409 (proposto): 'Esta OS possui comissão paga. Estorne a comissão antes de cancelar ou excluir a OS (o estorno exige informar o motivo).'
//    O teste exige só as frases-chave ("comissão paga" e "Estorne a comissão") e que cancelar e excluir usem a MESMA mensagem.
//    Quantidade e total pago na mensagem (sugeridos em P5-01) NÃO são exigidos.
//  - Registro pago com deleted_at (estornado) NÃO bloqueia e NÃO é apagado nem editado; a despesa estornada não é tocada.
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

const CANCEL = 'server/api/service-orders/[id]/cancel.post.ts'
const DELETE_OS = 'server/api/service-orders/[id].delete.ts'
const DEL_COMM = 'server/api/reports/commissions/[id].delete.ts'
const MSG = 'Esta OS possui comissão paga. Estorne a comissão antes de cancelar ou excluir a OS (o estorno exige informar o motivo).'
const cookies = { 'sb-access-token': 'tok' }
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
type Row = Record<string, any>

// Estado pós-pagamento: despesa ftc (60) e extrato sc (expense 60, 1060 -> 1000). Saldo atual 1000.
const PAID: Row = { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc', payment_date: '2026-03-08' }
const PENDING: Row[] = [
  { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
  { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' }
]
// Registro já estornado pela US-01 (soft delete): mesma linha, com marcadores de exclusão.
const REVERSED: Row = { ...PAID, deleted_at: '2026-03-09T10:00:00Z', deleted_by: 'a@a.com', deletion_reason: 'duplicidade', deletion_source: 'employee_financial_records.paid_reversal' }

function seed(records: Row[], opts: { reversed?: boolean, codes?: string[], extra?: Record<string, Row[]> } = {}) {
  const codes = opts.codes ?? ['orders.cancel', 'orders.delete', 'financial.delete']
  const reversed = opts.reversed === true
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: codes.map((code, i) => ({ id: `a${i}`, code, deleted_at: null })),
    role_actions: codes.map((_, i) => ({ role_id: 'r', action_id: `a${i}`, is_granted: true })),
    bank_accounts: [
      { id: 'acc-a', organization_id: 'org-a', current_balance: reversed ? 1060 : 1000, is_active: true },
      { id: 'acc-b', organization_id: 'org-b', current_balance: 50, is_active: true }
    ],
    bank_account_statements: [
      { id: 'sc', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 60, previous_balance: 1060, balance_after: 1000, description: 'Comissão OS 100' },
      // estorno da US-01: NOVA linha income; a original permanece
      ...(reversed ? [{ id: 'sr', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'income', amount: 60, previous_balance: 1000, balance_after: 1060, description: 'Estorno: Comissão OS 100' }] : [])
    ],
    financial_transactions: [
      { id: 'ftc', organization_id: 'org-a', deleted_at: reversed ? '2026-03-09T10:00:00Z' : null, type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cm-paid', description: 'Comissão OS 100' }
    ],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }, { id: 'eb', ...org('org-b'), name: 'Beto' }],
    employee_financial_records: records.map(r => ({ ...r })),
    service_orders: [
      { id: 'o1', ...org('org-a'), number: '100', status: 'open', total_amount: 1000, payment_status: 'pending', commission_release_mode: 'proportional', items: [], responsible_employees: [] },
      { id: 'o-b', ...org('org-b'), number: '900', status: 'open', total_amount: 500, payment_status: 'pending' }
    ],
    service_order_installments: [],
    service_order_events: [],
    ...opts.extra
  })
}

beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

let lastAudit: Row = {}
const call = (file: string, id: string, method: string, body?: unknown) => {
  const e = fakeEvent({ method, cookies, params: { id }, body }) as ReturnType<typeof fakeEvent> & { context: Row }
  e.context = { audit: { requestId: 'rid-1', userId: 'u1', actorType: 'user' } }
  lastAudit = e.context.audit
  return callHandler(file, e)
}
const cancel = (id = 'o1') => call(CANCEL, id, 'POST', { reason: 'Motivo de teste' })
const delOs = (id = 'o1') => call(DELETE_OS, id, 'DELETE', { reason: 'Motivo de teste' })
const recs = () => fake.tables.employee_financial_records!
const rec = (id: string) => recs().find(r => r.id === id)
const order = (id = 'o1') => fake.tables.service_orders!.find(o => o.id === id)!
const tx = (id: string) => fake.tables.financial_transactions!.find(t => t.id === id)!
const balance = (acc = 'acc-a') => fake.tables.bank_accounts!.find(a => a.id === acc)!.current_balance as number
const statements = () => fake.tables.bank_account_statements!
const events = () => fake.tables.service_order_events ?? []
const MONEY = ['bank_accounts', 'bank_account_statements', 'financial_transactions']
const moneyWrites = () => fake.writes.filter(w => MONEY.includes(w.table))
const expectI10 = (base = 1060) => expect(balance()).toBe(base + statements().reduce((s, x) => s + (x.transaction_type === 'income' ? 1 : -1) * Number(x.amount), 0))
const HANDLERS = [['cancelar', cancel], ['excluir', delOs]] as const

describe('P5-01 / P5-02: OS com comissão paga ativa -> 409 e ZERO escritas', () => {
  it.each(HANDLERS)('%s: 409 com orientação de estornar; nada muda', async (_l, run) => {
    seed([PAID, ...PENDING])
    const before = JSON.stringify(fake.tables)
    const r = await run('o1')
    expect(r.status).toBe(409)
    expect(r.error?.statusMessage).toMatch(/comiss[aã]o paga/i)
    expect(r.error?.statusMessage).toMatch(/estorne a comiss[aã]o/i)
    expect(fake.writes).toHaveLength(0)
    expect(JSON.stringify(fake.tables)).toBe(before)
    expect(order()).toMatchObject({ status: 'open' })
    expect(order().deleted_at ?? null).toBeNull()
    expect(rec('cm-paid')).toMatchObject({ status: 'paid' })
    expect(rec('cm1')).toBeTruthy()
    expect(rec('cm2')).toBeTruthy()
    expect(tx('ftc').deleted_at ?? null).toBeNull()
    expect(statements()).toHaveLength(1)
    expect(balance()).toBe(1000)
    expect(events()).toHaveLength(0)
  })
})

describe('P5-03 / P5-10: sem comissão paga segue como hoje', () => {
  it('cancelar só com pendentes: 200, pendentes removidas, deleted.commissions = 2, status cancelled', async () => {
    seed(PENDING)
    const r = await cancel()
    expect(r.status).toBe(200)
    expect((r.body as any).data.deleted.commissions).toBe(2)
    expect(order()).toMatchObject({ status: 'cancelled', commission_amount: 0 })
    expect(recs()).toHaveLength(0)
    expect(events().map(e => e.event_type).sort()).toEqual(['commission.removed', 'commission.removed', 'order.cancelled'])
  })
  it('excluir só com pendentes: 200, pendentes removidas, OS soft-deleted', async () => {
    seed(PENDING)
    const r = await delOs()
    expect(r.status).toBe(200)
    expect((r.body as any).data.deleted.commissions).toBe(2)
    expect(order().deleted_at).toBeTruthy()
    expect(recs()).toHaveLength(0)
  })
  it.each(HANDLERS)('P5-10 %s OS sem nenhuma comissão: 200', async (_l, run) => {
    seed([])
    const r = await run('o1')
    expect(r.status).toBe(200)
    expect((r.body as any).data.deleted.commissions).toBe(0)
  })
})

describe('P5-04: comissão já estornada (deleted_at) NÃO bloqueia, NÃO é apagada e NÃO reverte o dinheiro de novo', () => {
  it.each(HANDLERS)('%s: 200; linha estornada intacta; sem escrita em dinheiro; saldo 1060; pendentes recolhidas', async (_l, run) => {
    seed([REVERSED, ...PENDING], { reversed: true })
    const before = JSON.stringify(rec('cm-paid'))
    const stBefore = JSON.stringify(statements())
    const txBefore = JSON.stringify(tx('ftc'))
    const r = await run('o1')
    expect(r.status).toBe(200)
    // linha original preservada, inclusive deleted_by/deletion_reason/deletion_source
    expect(rec('cm-paid')).toBeTruthy()
    expect(JSON.stringify(rec('cm-paid'))).toBe(before)
    expect(rec('cm-paid')).toMatchObject({ deleted_at: '2026-03-09T10:00:00Z', deleted_by: 'a@a.com', deletion_reason: 'duplicidade', deletion_source: 'employee_financial_records.paid_reversal' })
    // dinheiro: sem crédito duplo
    expect(moneyWrites()).toHaveLength(0)
    expect(balance()).toBe(1060)
    expect(JSON.stringify(statements())).toBe(stBefore)
    expect(statements()).toHaveLength(2)
    expect(JSON.stringify(tx('ftc'))).toBe(txBefore)
    expectI10()
    // pendentes seguem sendo recolhidas (só 2, a estornada não conta)
    expect(rec('cm1')).toBeUndefined()
    expect(rec('cm2')).toBeUndefined()
    expect((r.body as any).data.deleted.commissions).toBe(2)
  })
  it('estornada + paga ATIVA na mesma OS: 409 (só a ativa bloqueia) e zero escritas', async () => {
    const ACTIVE = { ...PAID, id: 'cm-act', financial_transaction_id: null, amount: 30 }
    for (const run of [cancel, delOs]) {
      seed([REVERSED, ACTIVE, ...PENDING], { reversed: true })
      expect((await run('o1')).status).toBe(409)
      expect(fake.writes).toHaveLength(0)
    }
  })
})

describe('P5-05: fluxo ponta a ponta no fake: estornar (US-01, com motivo) e depois cancelar/excluir', () => {
  it.each(HANDLERS)('estorna cm-paid pelo DELETE com motivo e depois %s: 200 nos dois; saldo final 1060; I10', async (_l, run) => {
    seed([PAID, ...PENDING])
    expect((await run('o1')).status).toBe(409)
    const rev = await call(DEL_COMM, 'cm-paid', 'DELETE', { reason: 'Pagamento em duplicidade' })
    expect(rev.status).toBe(200)
    expect(balance()).toBe(1060)
    const r = await run('o1')
    expect(r.status).toBe(200)
    expect(rec('cm-paid')).toMatchObject({ status: 'paid', deletion_reason: 'Pagamento em duplicidade' })
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
    expect(balance()).toBe(1060)
    expect(statements().filter(s => s.transaction_type === 'income')).toHaveLength(1)
    expectI10()
  })
})

describe('P5-06 (D-12): só commission bloqueia; bônus e adiantamento pagos da OS não', () => {
  const BONUS: Row = { id: 'bn1', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 25, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07' }
  const ADV: Row = { id: 'ad1', ...org('org-a'), employee_id: 'e1', record_type: 'advance', amount: 70, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-08' }
  it.each(HANDLERS)('%s: 200 e bônus/adiantamento permanecem intactos', async (_l, run) => {
    seed([BONUS, ADV, ...PENDING])
    expect((await run('o1')).status).toBe(200)
    expect(rec('bn1')).toMatchObject({ status: 'paid' })
    expect(rec('ad1')).toMatchObject({ status: 'paid' })
    expect(rec('cm1')).toBeUndefined()
  })
})

describe('P5-07: isolamento por organização', () => {
  const B_PAID: Row = { id: 'cm-b', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 500, status: 'paid', service_order_id: 'o-b', reference_date: '2026-03-05' }
  it.each(HANDLERS)('%s: comissão paga de outra org (mesmo da OS dela) não bloqueia OS da org-a', async (_l, run) => {
    seed([...PENDING, B_PAID, { ...B_PAID, id: 'cm-b-leak', service_order_id: 'o1' }])
    expect((await run('o1')).status).toBe(200)
    expect(rec('cm-b')).toBeTruthy()
    expect(rec('cm-b-leak')).toBeTruthy()
  })
  it.each(HANDLERS)('%s: OS da org-b chamada pela org-a -> 404 e nada muda', async (_l, run) => {
    seed([PAID, B_PAID])
    const r = await run('o-b')
    expect(r.status).toBe(404)
    expect(fake.writes).toHaveLength(0)
  })
})

describe('P5-08/permissões: sem permissão continua 403 (antes de qualquer checagem de comissão)', () => {
  it.each([['cancelar', cancel, 'orders.delete'], ['excluir', delOs, 'orders.cancel']] as const)('%s sem a permissão própria -> 403 e zero escritas', async (_l, run, other) => {
    seed([PAID, ...PENDING], { codes: [other] })
    const r = await run('o1')
    expect(r.status).toBe(403)
    expect(fake.writes).toHaveLength(0)
  })
})

describe('P5-09: idempotência do bloqueio', () => {
  it.each(HANDLERS)('%s duas vezes: 409 nas duas, nenhuma mudança', async (_l, run) => {
    seed([PAID, ...PENDING])
    expect((await run('o1')).status).toBe(409)
    expect((await run('o1')).status).toBe(409)
    expect(fake.writes).toHaveLength(0)
    expect(order().status).toBe('open')
  })
})

describe('P5-11: o 409 não grava evento nem auditoria de cancelamento/exclusão', () => {
  it.each(HANDLERS)('%s: sem evento e sem changes/extra na auditoria', async (_l, run) => {
    seed([PAID, ...PENDING])
    expect((await run('o1')).status).toBe(409)
    expect(events()).toHaveLength(0)
    expect(lastAudit.changes).toBeUndefined()
    expect(lastAudit.resourceId).toBeUndefined()
  })
})

describe('P5-12 (D-13): mesma mensagem amigável em cancelar e excluir', () => {
  it('as duas mensagens são idênticas e orientam estornar (texto proposto)', async () => {
    seed([PAID, ...PENDING])
    const c = await cancel()
    const d = await delOs()
    expect(c.status).toBe(409)
    expect(d.status).toBe(409)
    expect(c.error?.statusMessage).toBe(d.error?.statusMessage)
    expect(c.error?.statusMessage).toBe(MSG)
  })
})
