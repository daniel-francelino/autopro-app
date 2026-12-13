// PR-4 parte A (US-01): DELETE individual de registro de funcionário com estorno (reports/commissions/[id].delete.ts).
// Cenários P4-01..P4-21 de docs/testing/comissoes-cenarios-pr7-pr4-pr5.md. Escritos ANTES do código (red): descrevem o
// comportamento DESEJADO. Desenho: docs/financial/audits/comissoes/desenho-estorno-pagamento.md (2.3), SEM migration.
//
// DECISÕES ADOTADAS (PROPOSTAS; confirmar com o usuário):
//  - Motivo obrigatório (400) só para registro PAGO; pendente segue sem motivo (hard delete, comportamento atual).
//  - Motivo no DELETE por body JSON (D-14). fakeEvent/readBody aceitam body em qualquer método (verificado).
//  - D-6: despesa já excluída (ou inexistente) = registro "sem despesa": soft delete com motivo, sem mexer no saldo,
//    deletion_source '...paid_delete_no_expense'. O extrato ativo dessa despesa NÃO é estornado (risco registrado).
//  - D-9: exclusão de pendente condicional a status=pending (0 linhas = 409, nunca hard delete de pago).
//  - D-7: falha crítica = 500 com "Possível inconsistência financeira no registro <id>" + console.error com o id.
//  - D-8 (proposta): evento commission.removed de pago traz reason:'paid_reversal' e deletion_reason:<motivo>.
//  - Estorno = NOVA linha de extrato income (valor positivo); a linha original permanece.
//  - Marcadores em deletion_source: ...paid_reversal.in_progress (transitório), ...paid_reversal, ...paid_delete_no_expense.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { concurrently, writeOrder } from '../../support/concurrency'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
let errorSpy: ReturnType<typeof vi.spyOn>
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const DEL_FILE = 'server/api/reports/commissions/[id].delete.ts'
const SRC = 'employee_financial_records.paid_reversal'
const SRC_PROGRESS = `${SRC}.in_progress`
const SRC_NO_EXPENSE = 'employee_financial_records.paid_delete_no_expense'
const REASON = 'Pagamento em duplicidade'
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
type Row = Record<string, any>

function seed(codes: string[] = ['financial.delete'], extra: Record<string, Row[]> = {}) {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: codes.map((code, i) => ({ id: `a${i}`, code, deleted_at: null })),
    role_actions: codes.map((_, i) => ({ role_id: 'r', action_id: `a${i}`, is_granted: true })),
    bank_accounts: [
      { id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true },
      { id: 'acc-b', organization_id: 'org-b', current_balance: 50, is_active: true }
    ],
    // Estado pós-pagamento: despesa ftc (60) e extrato sc (expense 60, 1060 -> 1000). Saldo atual 1000.
    bank_account_statements: [
      { id: 'sc', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 60, previous_balance: 1060, balance_after: 1000, description: 'Comissão OS 1' },
      { id: 'sb', ...org('org-b'), bank_account_id: 'acc-b', financial_transaction_id: 'ftb', transaction_type: 'expense', amount: 20, previous_balance: 70, balance_after: 50, description: 'Comissão org-b' }
    ],
    financial_transactions: [
      { id: 'ftc', ...org('org-a'), type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cm-paid', description: 'Comissão OS 1' },
      { id: 'ftb', ...org('org-b'), type: 'expense', status: 'paid', amount: 20, bank_account_id: 'acc-b', employee_financial_record_id: 'cm-b-paid', description: 'Comissão org-b' }
    ],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc', payment_date: '2026-03-08' },
      { id: 'cm-b-paid', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 20, status: 'paid', reference_date: '2026-03-05', financial_transaction_id: 'ftb' }
    ],
    service_orders: [{ id: 'o1', ...org('org-a') }],
    service_order_installments: [],
    service_order_events: [],
    ...extra
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  errorSpy.mockClear()
})

let lastAudit: Row = {}
const del = (id: string, body?: unknown, headers: Record<string, string> = {}) => {
  const e = fakeEvent({ method: 'DELETE', cookies: { 'sb-access-token': 'tok' }, params: { id }, body, headers }) as ReturnType<typeof fakeEvent> & { context: Row }
  e.context = { audit: { requestId: 'rid-1', userId: 'u1', actorType: 'user' } }
  lastAudit = e.context.audit
  return callHandler(DEL_FILE, e)
}
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)
const tx = (id: string) => fake.tables.financial_transactions!.find(t => t.id === id)!
const balance = (acc = 'acc-a') => fake.tables.bank_accounts!.find(a => a.id === acc)!.current_balance as number
const statements = () => fake.tables.bank_account_statements!.filter(s => s.organization_id === 'org-a')
const newStatements = () => statements().filter(s => !['sc', 'sc2', 'est0'].includes(String(s.id)))
const events = (type = 'commission.removed') => (fake.tables.service_order_events ?? []).filter(e => e.event_type === type)
const writesOf = (...tables: string[]) => fake.writes.filter(w => tables.includes(w.table))
const MONEY_TABLES = ['bank_accounts', 'bank_account_statements', 'financial_transactions']
// I10: saldo = saldo pré-pagamento (1060 no seed) + soma COM SINAL de todas as linhas do extrato.
const expectI10 = (base = 1060) => expect(balance()).toBe(base + statements().reduce((s, x) => s + (x.transaction_type === 'income' ? 1 : -1) * Number(x.amount), 0))
const expectUntouched = () => {
  expect(rec('cm-paid')).toMatchObject({ status: 'paid' })
  expect(rec('cm-paid')!.deleted_at ?? null).toBeNull()
  expect(tx('ftc').deleted_at ?? null).toBeNull()
  expect(balance()).toBe(1000)
  expect(statements()).toHaveLength(1)
  expect(statements()[0]).toMatchObject({ id: 'sc', amount: 60, transaction_type: 'expense', previous_balance: 1060, balance_after: 1000 })
}
const expectCritical = (r: Awaited<ReturnType<typeof del>>) => {
  expect(r.status).toBe(500)
  expect(r.error?.statusMessage).toMatch(/inconsist/i)
  expect(r.error?.statusMessage).toContain('cm-paid')
  const logged = JSON.stringify(errorSpy.mock.calls)
  for (const part of ['cm-paid', 'ftc', 'acc-a']) expect(logged).toContain(part)
}

describe('P4-01: registro pago sem motivo é recusado (400) sem nenhuma escrita', () => {
  it.each([
    ['sem body', undefined],
    ['body vazio', {}],
    ['reason vazio', { reason: '' }],
    ['reason só espaços', { reason: '   ' }],
    ['reason null', { reason: null }],
    ['reason não string', { reason: 123 }]
  ] as const)('%s -> 400; registro, despesa, saldo e extrato intactos', async (_l, body) => {
    expect((await del('cm-paid', body)).status).toBe(400)
    expect(fake.writes).toHaveLength(0)
    expectUntouched()
  })
})

describe('P4-02: pendente segue como hoje (hard delete, sem motivo, sem tocar dinheiro)', () => {
  it.each([['sem motivo', undefined], ['motivo enviado é aceito sem erro (D-5, proposta)', { reason: 'qualquer' }]] as const)('%s', async (_l, body) => {
    expect((await del('cm1', body)).status).toBe(200)
    expect(rec('cm1')).toBeUndefined()
    expect(fake.writes.some(w => w.table === 'employee_financial_records' && w.op === 'delete')).toBe(true)
    expect(writesOf(...MONEY_TABLES)).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
})

describe('P4-03: pago com despesa e extrato: soft delete + estorno (linha nova), original preservada', () => {
  it('200; registro continua com deleted_at/by/reason/source; despesa excluída; income +60; saldo 1060; I10', async () => {
    const r = await del('cm-paid', { reason: REASON })
    expect(r.status).toBe(200)
    expect(rec('cm-paid')).toMatchObject({ status: 'paid', deleted_by: 'a@a.com', deletion_reason: REASON, deletion_source: SRC })
    expect(Number.isNaN(Date.parse(String(rec('cm-paid')!.deleted_at)))).toBe(false)
    expect(tx('ftc').deleted_at).toBeTruthy()
    expect(String(tx('ftc').deletion_reason)).toContain(REASON)
    expect(statements().find(s => s.id === 'sc')).toMatchObject({ amount: 60, transaction_type: 'expense', previous_balance: 1060, balance_after: 1000 })
    expect(newStatements()).toHaveLength(1)
    expect(newStatements()[0]).toMatchObject({ transaction_type: 'income', amount: 60, financial_transaction_id: 'ftc', bank_account_id: 'acc-a', organization_id: 'org-a', previous_balance: 1000, balance_after: 1060 })
    expect(String(newStatements()[0]!.description)).toMatch(/^Estorno/)
    expect(balance()).toBe(1060)
    expectI10()
    expect(balance('acc-b')).toBe(50)
  })
})

describe('P4-04: ordem das escritas (reivindicação primeiro, finalização por último)', () => {
  it('claim condicional -> saldo -> estorno -> soft delete da despesa -> finalização', async () => {
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    const tables = ['employee_financial_records', 'bank_accounts', 'bank_account_statements', 'financial_transactions']
    expect(writeOrder(fake, tables)).toEqual([
      'employee_financial_records:update', 'bank_accounts:update', 'bank_account_statements:insert', 'financial_transactions:update', 'employee_financial_records:update'
    ])
    const writes = writesOf(...tables)
    const claim = writes[0]!
    expect(claim.filters).toEqual(expect.arrayContaining(['id=cm-paid', 'organization_id=org-a', 'deleted_at is null']))
    expect(claim.affected).toBe(1)
    expect(claim.values).toMatchObject({ deleted_by: 'a@a.com', deletion_reason: REASON, deletion_source: SRC_PROGRESS })
    expect((claim.values as Row).deleted_at).toBeTruthy()
    expect(writes[1]!.filters).toEqual(expect.arrayContaining(['id=acc-a', 'organization_id=org-a']))
    const finalize = writes[4]!
    expect(finalize.filters).toEqual(expect.arrayContaining(['id=cm-paid', 'organization_id=org-a', `deletion_source=${SRC_PROGRESS}`]))
    expect(finalize.values).toMatchObject({ deletion_source: SRC })
  })
})

describe('P4-05: todo record_type pago é estornado igual', () => {
  it.each(['commission', 'bonus', 'advance', 'salary', 'discount'])('%s', async (record_type) => {
    rec('cm-paid')!.record_type = record_type
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    expect(rec('cm-paid')).toMatchObject({ deletion_reason: REASON, deletion_source: SRC })
    expect(tx('ftc').deleted_at).toBeTruthy()
    expect(newStatements()).toHaveLength(1)
    expect(newStatements()[0]).toMatchObject({ transaction_type: 'income', amount: 60 })
    expect(balance()).toBe(1060)
    expectI10()
  })
})

describe('P4-06: pago sem despesa vinculada (órfã): soft delete com motivo, sem mexer em dinheiro', () => {
  it('200; deletion_source no_expense; zero writes em saldo/extrato/despesa; resposta ou auditoria registram a ausência', async () => {
    rec('cm-paid')!.financial_transaction_id = null
    const r = await del('cm-paid', { reason: REASON })
    expect(r.status).toBe(200)
    expect(rec('cm-paid')).toMatchObject({ status: 'paid', deleted_by: 'a@a.com', deletion_reason: REASON, deletion_source: SRC_NO_EXPENSE })
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
    expect(writesOf(...MONEY_TABLES)).toHaveLength(0)
    expect(balance()).toBe(1000)
    expect(JSON.stringify({ body: r.body, changes: lastAudit.changes })).toMatch(/no_expense|sem despesa|without_expense/i)
  })
})

describe('P4-07 (D-6): despesa inexistente ou já excluída = tratada como sem despesa', () => {
  it.each([
    ['inexistente', () => { rec('cm-paid')!.financial_transaction_id = 'ghost' }],
    ['já excluída (extrato ativo permanece)', () => { tx('ftc').deleted_at = '2026-03-09T10:00:00Z' }]
  ] as const)('%s -> 200 sem mexer no saldo', async (_l, setup) => {
    setup()
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    expect(rec('cm-paid')).toMatchObject({ deletion_reason: REASON, deletion_source: SRC_NO_EXPENSE })
    expect(writesOf(...MONEY_TABLES)).toHaveLength(0)
    expect(balance()).toBe(1000)
    expect(statements()).toHaveLength(1)
  })
})

describe('P4-08: falha em cada etapa desfaz tudo (registro restaurado, saldo e extrato como antes)', () => {
  it.each([
    ['E2 reivindicação (update)', 'employee_financial_records', { op: 'update' }, false],
    ['E3 leitura da despesa', 'financial_transactions', { op: 'select' }, true],
    ['E4 leitura do extrato', 'bank_account_statements', { op: 'select' }, true],
    ['E5 crédito no saldo (update)', 'bank_accounts', { op: 'update' }, true],
    ['E6 insert do estorno', 'bank_account_statements', { op: 'insert' }, true],
    ['E7 soft delete da despesa (update)', 'financial_transactions', { op: 'update' }, true]
  ] as const)('%s -> 500, nada pela metade', async (_l, table, opts, restores) => {
    fake.failNext(table, 'boom', opts)
    const r = await del('cm-paid', { reason: REASON })
    expect(r.status).toBe(500)
    expect(r.error?.statusMessage ?? '').not.toMatch(/inconsist/i) // desfazer limpo não é falha crítica
    expectUntouched()
    expect(rec('cm-paid')!.deleted_by ?? null).toBeNull()
    expect(rec('cm-paid')!.deletion_reason ?? null).toBeNull()
    expect(rec('cm-paid')!.deletion_source ?? null).toBeNull()
    expect(events()).toHaveLength(0)
    expectI10()
    const recUpdates = writesOf('employee_financial_records').filter(w => w.op === 'update')
    if (restores) {
      const restore = recUpdates[recUpdates.length - 1]!
      expect(restore.filters).toEqual(expect.arrayContaining(['id=cm-paid', 'organization_id=org-a', `deletion_source=${SRC_PROGRESS}`]))
      expect(restore.values).toMatchObject({ deleted_at: null, deleted_by: null, deletion_reason: null, deletion_source: null })
    } else {
      expect(fake.writes).toHaveLength(0) // a reivindicação falhou: nada foi escrito
    }
  })
})

describe('P4-09: falha da finalização (E8) não desfaz o dinheiro já estornado', () => {
  it('500 crítico com id, saldo 1060, estorno e despesa excluída mantidos, registro com marcador in_progress, sem retry', async () => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 }) // 0 = claim, 1 = finalização
    const r = await del('cm-paid', { reason: REASON })
    expect(r.status).toBe(500)
    expect(r.error?.statusMessage).toContain('cm-paid')
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('cm-paid')
    expect(balance()).toBe(1060)
    expect(newStatements()).toHaveLength(1)
    expect(tx('ftc').deleted_at).toBeTruthy()
    expect(rec('cm-paid')).toMatchObject({ deletion_source: SRC_PROGRESS })
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
    expect(writesOf('employee_financial_records').filter(w => w.op === 'update')).toHaveLength(1) // só o claim; sem retry nem restauração
    expectI10()
  })
})

describe('P4-10: falha do próprio desfazer é crítica, logada com id, sem nova tentativa', () => {
  it('(a) E6 falha e o débito de volta falha: saldo fica creditado, registro em in_progress', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    fake.failNext('bank_accounts', 'undo-fail', { op: 'update', skip: 1 }) // 0 = crédito, 1 = débito de volta
    expectCritical(await del('cm-paid', { reason: REASON }))
    expect(writesOf('bank_accounts').filter(w => w.op === 'update')).toHaveLength(1) // sem retry
    expect(balance()).toBe(1060)
    expect(newStatements()).toHaveLength(0)
    expect(tx('ftc').deleted_at ?? null).toBeNull()
    expect(rec('cm-paid')).toMatchObject({ deletion_source: SRC_PROGRESS })
  })

  it('(b) E7 falha e apagar o estorno falha: estorno e saldo ficam, despesa viva, registro em in_progress', async () => {
    fake.failNext('financial_transactions', 'boom', { op: 'update' })
    fake.failNext('bank_account_statements', 'undo-fail', { op: 'delete' })
    expectCritical(await del('cm-paid', { reason: REASON }))
    expect(writesOf('bank_account_statements').filter(w => w.op === 'delete')).toHaveLength(0) // sem retry
    expect(writesOf('financial_transactions').filter(w => w.op === 'update')).toHaveLength(0)
    expect(newStatements()).toHaveLength(1)
    expect(balance()).toBe(1060)
    expect(tx('ftc').deleted_at ?? null).toBeNull()
    expect(rec('cm-paid')).toMatchObject({ deletion_source: SRC_PROGRESS })
  })

  it('(c) E6 falha, saldo desfeito, mas a restauração do registro (E2) falha: registro fica em in_progress', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    fake.failNext('employee_financial_records', 'undo-fail', { op: 'update', skip: 1 }) // 0 = claim, 1 = restauração
    expectCritical(await del('cm-paid', { reason: REASON }))
    expect(writesOf('employee_financial_records').filter(w => w.op === 'update')).toHaveLength(1) // só o claim; sem retry
    expect(balance()).toBe(1000)
    expect(newStatements()).toHaveLength(0)
    expect(rec('cm-paid')).toMatchObject({ deletion_source: SRC_PROGRESS })
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
  })
})

describe('P4-11: desfazer por delta, nunca por saldo absoluto', () => {
  it('débito externo de 30 após o crédito: o desfazer subtrai exatamente 60 do saldo atual', async () => {
    let balanceAtFailure = NaN
    const real = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (t: string) => {
      const b = real(t)
      if (t !== 'bank_account_statements') return b
      const ins = b.insert.bind(b)
      b.insert = (v: any, o?: any) => {
        fake.tables.bank_accounts![0]!.current_balance = balance() - 30 // outro pagamento debita 30 (1060 -> 1030)
        balanceAtFailure = balance()
        fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
        return ins(v, o)
      }
      return b
    }
    expect((await del('cm-paid', { reason: REASON })).status).toBe(500)
    expect(balanceAtFailure).toBe(1030)
    expect(balanceAtFailure - balance()).toBe(60)
    expect(balance()).toBe(970)
    expect(balance()).not.toBe(1000) // regravar o saldo anterior absoluto apagaria o débito alheio
  })
})

describe('P4-12: DELETE simultâneo estorna uma vez (a perdedora recebe 409)', () => {
  it.each([2, 3])('%i chamadas: um 200 e os demais 409; 1 estorno, 1 soft delete da despesa, 1 evento, saldo 1060', async (n) => {
    const res = await concurrently(...Array.from({ length: n }, () => () => del('cm-paid', { reason: REASON })))
    expect(res.map(r => r.status).sort()).toEqual([200, ...Array(n - 1).fill(409)])
    expect(newStatements()).toHaveLength(1)
    expect(writesOf('financial_transactions').filter(w => w.op === 'update')).toHaveLength(1)
    expect(writesOf('bank_accounts').filter(w => w.op === 'update')).toHaveLength(1)
    expect(balance()).toBe(1060)
    expectI10()
    expect(events()).toHaveLength(1)
  })
})

describe('P4-13: registro já excluído (soft) -> 404 sem escrita', () => {
  it('404 e zero writes', async () => {
    rec('cm-paid')!.deleted_at = '2026-03-09T10:00:00Z'
    expect((await del('cm-paid', { reason: REASON })).status).toBe(404)
    expect(fake.writes).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
})

describe('P4-14: isolamento entre organizações e organization_id em todo write', () => {
  it('registro pago de outra org e id inexistente: 404 idêntico, zero writes, dinheiro de org-b intacto', async () => {
    const other = await del('cm-b-paid', { reason: REASON })
    const missing = await del('nao-existe', { reason: REASON })
    expect(other.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(other.error?.statusMessage).toBe(missing.error?.statusMessage)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm-b-paid')!.deleted_at ?? null).toBeNull()
    expect(balance('acc-b')).toBe(50)
    expect(tx('ftb').deleted_at ?? null).toBeNull()
  })

  it('caminho feliz: todo write carrega organization_id=org-a (insert nos values; demais nos filtros)', async () => {
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    const scoped = writesOf('employee_financial_records', ...MONEY_TABLES)
    expect(scoped.length).toBeGreaterThanOrEqual(5)
    for (const w of scoped) {
      if (w.op === 'insert') expect(w.values, `${w.table}:insert`).toMatchObject({ organization_id: 'org-a' })
      else expect(w.filters, `${w.table}:${w.op}`).toContain('organization_id=org-a')
    }
  })

  it('caminho de falha (restauração) também filtra organization_id', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    expect((await del('cm-paid', { reason: REASON })).status).toBe(500)
    const scoped = writesOf('employee_financial_records', ...MONEY_TABLES)
    expect(scoped.length).toBeGreaterThanOrEqual(4)
    for (const w of scoped) {
      if (w.op === 'insert') expect(w.values, `${w.table}:insert`).toMatchObject({ organization_id: 'org-a' })
      else expect(w.filters, `${w.table}:${w.op}`).toContain('organization_id=org-a')
    }
  })
})

describe('P4-15: permissão igual à exclusão atual (financial.delete)', () => {
  it('só financial.update -> 403, zero writes, registro pago intacto', async () => {
    seed(['financial.update'])
    expect((await del('cm-paid', { reason: REASON })).status).toBe(403)
    expect(fake.writes).toHaveLength(0)
    expectUntouched()
  })
})

describe('P4-16: histórico da OS e auditoria do estorno', () => {
  it('1 commission.removed (was_paid, motivo do usuário), chave por registro, sem id cru; auditoria com before e dados do estorno', async () => {
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    expect(events()).toHaveLength(1)
    const e = events()[0]!
    // entity_id só é gravado para UUID (ids deste seed não são); o entity_id é coberto no OSH-125 (f1-handlers-outside-os).
    expect(e).toMatchObject({ service_order_id: 'o1', idempotency_key: 'commission_removed:cm-paid', category: 'commission', visibility: 'commission' })
    // D-8 (proposta): reason fixo + deletion_reason com o texto do usuário
    expect(e.payload).toMatchObject({ employee_name: 'Ana', amount: 60, was_paid: true, reason: 'paid_reversal', deletion_reason: REASON })
    expect(JSON.stringify(e.payload)).not.toContain('"e1"')
    expect(lastAudit.resourceId).toBe('cm-paid')
    expect(lastAudit.changes.before).toMatchObject({ id: 'cm-paid', amount: 60, status: 'paid' })
    const audited = JSON.stringify(lastAudit.changes)
    expect(audited).toContain(REASON)
    expect(audited).toContain('ftc')
  })

  it('bônus pago com OS e comissão paga sem OS: sem evento', async () => {
    rec('cm-paid')!.record_type = 'bonus'
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    expect(events()).toHaveLength(0)
    expect(rec('cm-paid')!.deleted_at).toBeTruthy() // soft delete (hoje o registro some)
    seed()
    rec('cm-paid')!.service_order_id = null
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    expect(events()).toHaveLength(0)
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
  })
})

describe('P4-17: despesa com 2 linhas de extrato: uma linha de estorno por linha original, crédito pelo total', () => {
  it('estorna 60 e 20 (saldo 1000 -> 1080), I10', async () => {
    fake.tables.bank_account_statements = [
      { id: 'sc', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 60, previous_balance: 1080, balance_after: 1020 },
      { id: 'sc2', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 20, previous_balance: 1020, balance_after: 1000 }
    ]
    tx('ftc').amount = 80
    expect((await del('cm-paid', { reason: REASON })).status).toBe(200)
    expect(newStatements().map(s => [s.transaction_type, Number(s.amount)]).sort()).toEqual([['income', 20], ['income', 60]])
    expect(balance()).toBe(1080)
    expectI10(1080)
  })
})

describe('P4-20 (P2, [H]): idempotência do estorno', () => {
  it('já existe linha income "Estorno" da mesma despesa: não credita de novo', async () => {
    fake.tables.bank_accounts![0]!.current_balance = 1060
    fake.tables.bank_account_statements!.push({ id: 'est0', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'income', amount: 60, previous_balance: 1000, balance_after: 1060, description: 'Estorno: Comissão OS 1' })
    await del('cm-paid', { reason: REASON })
    expect(rec('cm-paid')).toMatchObject({ deletion_reason: REASON }) // a exclusão em si acontece (soft delete)
    expect(balance()).toBe(1060)
    expect(statements().filter(s => s.transaction_type === 'income')).toHaveLength(1)
    expect(writesOf('bank_accounts')).toHaveLength(0)
  })
})

describe('P4-21 (D-9, proposta): exclusão de pendente é condicional a status=pending', () => {
  it('pendente vira paga entre a leitura e o delete: 409 e o registro NÃO é apagado', async () => {
    const real = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (t: string) => {
      const b = real(t)
      if (t !== 'employee_financial_records') return b
      const d = b.delete.bind(b)
      b.delete = (...a: any[]) => {
        rec('cm1')!.status = 'paid' // outro pagamento concluiu agora
        return d(...a)
      }
      return b
    }
    expect((await del('cm1')).status).toBe(409)
    expect(rec('cm1')).toBeTruthy()
    expect(rec('cm1')).toMatchObject({ status: 'paid' })
    expect(fake.writes.some(w => w.table === 'employee_financial_records' && w.op === 'delete' && (w.affected ?? 0) > 0)).toBe(false)
  })
})
