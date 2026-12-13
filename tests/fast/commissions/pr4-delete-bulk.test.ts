// PR-4 parte B (US-01 lote): POST /api/reports/commissions/bulk-delete (ENDPOINT NOVO) com estorno por item.
// Cenários P4-30..P4-41 de docs/testing/comissoes-cenarios-pr7-pr4-pr5.md (seção 4 = contrato). Escritos ANTES do
// código (red): descrevem o comportamento DESEJADO. O handler individual ([id].delete.ts) é a referência da lógica.
//
// CONTRATO / DECISÕES ADOTADAS (PROPOSTAS; confirmar com o usuário):
//   POST { registroIds: string[], reason?: string } -> 200 { data: { deletedCount, failedCount, criticalCount, results[] } }
//   results[]: { id, status: 'deleted'|'failed'|'critical', code, message, reversal só em deleted }
//   codes: NOT_FOUND | ALREADY_DELETED | STEP_FAILED | REVERSAL_FAILED. reversal em deleted: reversed | no_expense | pending
//   (o doc da seção 4 diz 'not_paid' para pendente; aqui segue-se a decisão da tarefa: 'pending'. Divergência a alinhar).
//   - D-5: motivo obrigatório só se a seleção (da própria org) tiver ao menos um pago; um único motivo para todos.
//   - Pendente exclui sem estorno; item de outra org = inexistente (NOT_FOUND idêntico, sem vazar org).
//   - Validação do corpo antes de qualquer escrita. Falha por etapa isola o item e desfaz; falha do desfazer = critical + log com id.
//   - Concorrência (lote x lote, lote x individual) gera 1 estorno. organization_id em todo write.
//   - D-10 (aberto): nome da ação de auditoria NÃO é asserido; só ids e contadores.
//   - Processamento sequencial na ordem de entrada (os failNext com skip dependem disso).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { concurrently } from '../../support/concurrency'
import { seedOrganizations } from '../../support/organizations-fixture'
import { ROOT } from '../../support/source-scan'

let fake: FakeSupabase
let errorSpy: ReturnType<typeof vi.spyOn>
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const BULK_REL = 'server/api/reports/commissions/bulk-delete.post.ts'
const DEL_FILE = 'server/api/reports/commissions/[id].delete.ts'
const SRC = 'employee_financial_records.paid_reversal'
const SRC_NO_EXPENSE = 'employee_financial_records.paid_delete_no_expense'
const REASON = 'Pagamento em duplicidade'
const RID = '11111111-1111-4111-8111-111111111111' // o histórico só reaproveita request_id se for UUID
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
type Row = Record<string, any>
type Res = Awaited<ReturnType<typeof callHandler>>

function seed(codes: string[] = ['financial.delete']) {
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
    // Pós-pagamento de 3 despesas (60, 40, 20) na mesma conta: pré-pagamento 1120 -> saldo atual 1000.
    bank_account_statements: [
      { id: 'sc', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 60, previous_balance: 1120, balance_after: 1060, description: 'Comissão OS 1' },
      { id: 'sc2', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc2', transaction_type: 'expense', amount: 40, previous_balance: 1060, balance_after: 1020, description: 'Comissão OS 1 (2)' },
      { id: 'sc3', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc3', transaction_type: 'expense', amount: 20, previous_balance: 1020, balance_after: 1000, description: 'Comissão OS 1 (3)' },
      { id: 'sb', ...org('org-b'), bank_account_id: 'acc-b', financial_transaction_id: 'ftb', transaction_type: 'expense', amount: 20, previous_balance: 70, balance_after: 50, description: 'Comissão org-b' }
    ],
    financial_transactions: [
      { id: 'ftc', ...org('org-a'), type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cm-paid', description: 'Comissão OS 1' },
      { id: 'ftc2', ...org('org-a'), type: 'expense', status: 'paid', amount: 40, bank_account_id: 'acc-a', employee_financial_record_id: 'cp2', description: 'Comissão OS 1 (2)' },
      { id: 'ftc3', ...org('org-a'), type: 'expense', status: 'paid', amount: 20, bank_account_id: 'acc-a', employee_financial_record_id: 'cp3', description: 'Comissão OS 1 (3)' },
      { id: 'ftb', ...org('org-b'), type: 'expense', status: 'paid', amount: 20, bank_account_id: 'acc-b', employee_financial_record_id: 'cm-b-paid', description: 'Comissão org-b' }
    ],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'bn1', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 25, status: 'pending', reference_date: '2026-03-06' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc', payment_date: '2026-03-08' },
      { id: 'cp2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'paid', reference_date: '2026-03-07', financial_transaction_id: 'ftc2', payment_date: '2026-03-08' },
      { id: 'cp3', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 20, status: 'paid', reference_date: '2026-03-07', financial_transaction_id: 'ftc3', payment_date: '2026-03-08' },
      { id: 'cm-orph', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 15, status: 'paid', reference_date: '2026-03-07', financial_transaction_id: null, payment_date: '2026-03-08' },
      { id: 'cm-b', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 70, status: 'pending', reference_date: '2026-03-05' },
      { id: 'cm-b-paid', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 20, status: 'paid', reference_date: '2026-03-05', financial_transaction_id: 'ftb' }
    ],
    service_orders: [{ id: 'o1', ...org('org-a') }],
    service_order_installments: [],
    service_order_events: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  errorSpy.mockClear()
})

let lastAudit: Row = {}
const mkEvent = (o: { method: string, params?: Record<string, string>, body?: unknown, headers?: Record<string, string> }) => {
  const e = fakeEvent({ cookies: { 'sb-access-token': 'tok' }, ...o }) as ReturnType<typeof fakeEvent> & { context: Row }
  e.context = { audit: { requestId: RID, userId: 'u1', actorType: 'user' } }
  lastAudit = e.context.audit
  return e
}
const bulkRaw = (body: unknown, headers: Record<string, string> = {}) => callHandler(BULK_REL, mkEvent({ method: 'POST', body, headers }))
// reason: omitido => REASON; `undefined` explícito => corpo sem o campo (um default de parâmetro engoliria o undefined).
const bulk = (registroIds: string[], ...rest: [reason?: string | null, headers?: Record<string, string>]) => {
  const reason = rest.length === 0 ? REASON : rest[0]
  return bulkRaw(reason === undefined ? { registroIds } : { registroIds, reason }, rest[1] ?? {})
}
const delOne = (id: string, reason = REASON) => callHandler(DEL_FILE, mkEvent({ method: 'DELETE', params: { id }, body: { reason } }))

const data = (r: Res) => (r.body as any).data
const item = (r: Res, id: string) => data(r).results.find((x: any) => x.id === id)
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)
const tx = (id: string) => fake.tables.financial_transactions!.find(t => t.id === id)!
const balance = (acc = 'acc-a') => fake.tables.bank_accounts!.find(a => a.id === acc)!.current_balance as number
const statements = () => fake.tables.bank_account_statements!.filter(s => s.organization_id === 'org-a')
const newStatements = () => statements().filter(s => !['sc', 'sc2', 'sc3'].includes(String(s.id)))
const events = (type = 'commission.removed') => (fake.tables.service_order_events ?? []).filter(e => e.event_type === type)
const writesOf = (...tables: string[]) => fake.writes.filter(w => tables.includes(w.table))
const logged = () => inspect(errorSpy.mock.calls, { depth: 4 })
const MONEY_TABLES = ['bank_accounts', 'bank_account_statements', 'financial_transactions']
const BASE = 1120 // saldo pré-pagamento das 3 despesas
// I10: saldo = base + soma com sinal de todas as linhas do extrato da conta.
const expectI10 = () => expect(balance()).toBe(BASE + statements().reduce((s, x) => s + (x.transaction_type === 'income' ? 1 : -1) * Number(x.amount), 0))
const expectAllScoped = () => {
  for (const w of writesOf('employee_financial_records', ...MONEY_TABLES)) {
    if (w.op === 'insert') expect(w.values, `${w.table}:insert`).toMatchObject({ organization_id: 'org-a' })
    else expect(w.filters, `${w.table}:${w.op}`).toContain('organization_id=org-a')
  }
}

describe('P4-30: lote misto exclui tudo com 1 motivo; pendentes hard delete, pagos estornados, órfã sem estorno', () => {
  it('o endpoint existe (bulk-delete.post.ts)', () => {
    expect(existsSync(join(ROOT, BULK_REL))).toBe(true)
  })

  it('200; results na ordem de entrada; contadores; efeitos por tipo; mesmo motivo/autor; saldo 1060; I10', async () => {
    const ids = ['cm1', 'cm2', 'cm-paid', 'cm-orph', 'bn1']
    const r = await bulk(ids)
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ deletedCount: 5, failedCount: 0, criticalCount: 0 })
    expect(data(r).results.map((x: any) => x.id)).toEqual(ids)
    expect(data(r).results.every((x: any) => x.status === 'deleted' && (x.code ?? null) === null)).toBe(true)
    expect(data(r).results.map((x: any) => x.reversal)).toEqual(['pending', 'pending', 'reversed', 'no_expense', 'pending'])
    for (const id of ['cm1', 'cm2', 'bn1']) expect(rec(id), id).toBeUndefined() // hard delete
    expect(rec('cm-paid')).toMatchObject({ status: 'paid', deleted_by: 'a@a.com', deletion_reason: REASON, deletion_source: SRC })
    expect(rec('cm-orph')).toMatchObject({ status: 'paid', deleted_by: 'a@a.com', deletion_reason: REASON, deletion_source: SRC_NO_EXPENSE })
    expect(rec('cm-paid')!.deleted_at).toBeTruthy()
    expect(rec('cm-orph')!.deleted_at).toBeTruthy()
    expect(tx('ftc').deleted_at).toBeTruthy()
    expect(newStatements()).toHaveLength(1)
    expect(newStatements()[0]).toMatchObject({ transaction_type: 'income', amount: 60, financial_transaction_id: 'ftc', organization_id: 'org-a' })
    expect(balance()).toBe(1060)
    expectI10()
    expect(balance('acc-b')).toBe(50)
  })
})

describe('P4-31: pago na seleção sem motivo -> 400 e zero writes', () => {
  it.each([
    ['ausente', undefined],
    ['vazio', ''],
    ['só espaços', '   '],
    ['null', null],
    ['não string', 123 as unknown as string]
  ] as const)('reason %s', async (_l, reason) => {
    const r = await bulk(['cm1', 'cm-paid'], reason)
    expect(r.status).toBe(400)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm1')).toBeTruthy()
    expect(rec('cm-paid')!.deleted_at ?? null).toBeNull()
    expect(balance()).toBe(1000)
  })
})

describe('P4-32 (D-5): só pendentes não exigem motivo', () => {
  it('200 sem reason; hard delete; zero escrita em dinheiro', async () => {
    const r = await bulk(['cm1', 'bn1'], undefined)
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ deletedCount: 2, failedCount: 0, criticalCount: 0 })
    expect(rec('cm1')).toBeUndefined()
    expect(rec('bn1')).toBeUndefined()
    expect(writesOf(...MONEY_TABLES)).toHaveLength(0)
    expect(balance()).toBe(1000)
  })
})

describe('P4-33: validação do corpo e deduplicação', () => {
  it.each([
    ['registroIds ausente', {}],
    ['registroIds vazio', { registroIds: [], reason: REASON }],
    ['registroIds não array', { registroIds: 'cm1', reason: REASON }],
    ['201 ids', { registroIds: Array.from({ length: 201 }, (_, i) => `x${i}`), reason: REASON }],
    ['sem corpo', undefined]
  ] as const)('%s -> 400 sem writes', async (_l, body) => {
    expect((await bulkRaw(body)).status).toBe(400)
    expect(fake.writes).toHaveLength(0)
  })

  it('200 ids (limite) é aceito: 200 com NOT_FOUND por item, sem writes', async () => {
    const r = await bulk(Array.from({ length: 200 }, (_, i) => `x${i}`))
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ deletedCount: 0, failedCount: 200, criticalCount: 0 })
    expect(fake.writes).toHaveLength(0)
  })

  it('ids duplicados: 1 resultado, 1 estorno, ordem preservada', async () => {
    const r = await bulk(['cm-paid', 'cm1', 'cm-paid', 'cm1'])
    expect(r.status).toBe(200)
    expect(data(r).results.map((x: any) => x.id)).toEqual(['cm-paid', 'cm1'])
    expect(data(r)).toMatchObject({ deletedCount: 2, failedCount: 0 })
    expect(newStatements()).toHaveLength(1)
    expect(balance()).toBe(1060)
    expectI10()
  })
})

describe('P4-34: outra org e inexistente = NOT_FOUND idêntico, sem vazar org', () => {
  it('cm-paid deleted; cm-b-paid e nao-existe failed NOT_FOUND com a mesma mensagem; org-b intacta; 200', async () => {
    const r = await bulk(['cm-paid', 'cm-b-paid', 'nao-existe'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ deletedCount: 1, failedCount: 2, criticalCount: 0 })
    expect(item(r, 'cm-paid')).toMatchObject({ status: 'deleted', reversal: 'reversed' })
    expect(item(r, 'cm-b-paid')).toMatchObject({ status: 'failed', code: 'NOT_FOUND' })
    expect(item(r, 'nao-existe')).toMatchObject({ status: 'failed', code: 'NOT_FOUND' })
    expect(item(r, 'cm-b-paid').message).toBe(item(r, 'nao-existe').message)
    expect(rec('cm-b-paid')!.deleted_at ?? null).toBeNull()
    expect(tx('ftb').deleted_at ?? null).toBeNull()
    expect(balance('acc-b')).toBe(50)
    expect(fake.tables.bank_account_statements!.filter(s => s.organization_id === 'org-b')).toHaveLength(1)
  })

  it('pago de OUTRA org não exige motivo (não vaza existência via 400): 200 com NOT_FOUND', async () => {
    const r = await bulk(['cm1', 'cm-b-paid'], undefined)
    expect(r.status).toBe(200)
    expect(item(r, 'cm-b-paid')).toMatchObject({ status: 'failed', code: 'NOT_FOUND' })
    expect(item(r, 'cm1')).toMatchObject({ status: 'deleted' })
    expect(rec('cm-b-paid')!.deleted_at ?? null).toBeNull()
  })

  it('já excluído (soft) = NOT_FOUND, sem writes nele', async () => {
    rec('cm-paid')!.deleted_at = '2026-03-09T10:00:00Z'
    const r = await bulk(['cm-paid'])
    expect(r.status).toBe(200)
    expect(item(r, 'cm-paid')).toMatchObject({ status: 'failed', code: expect.stringMatching(/^(NOT_FOUND|ALREADY_DELETED)$/) })
    expect(fake.writes).toHaveLength(0)
    expect(balance()).toBe(1000)
  })

  it('todo write carrega organization_id=org-a (insert nos values; update/delete nos filtros), caminho feliz misto', async () => {
    expect((await bulk(['cm1', 'cm-paid', 'cm-orph'])).status).toBe(200)
    expect(writesOf('employee_financial_records', ...MONEY_TABLES).length).toBeGreaterThanOrEqual(7)
    expectAllScoped()
  })
})

describe('P4-35: falha de etapa só no 2º item isola e desfaz; demais seguem', () => {
  it('2º STEP_FAILED restaurado; 1º e 3º deleted; saldo 1000+60+20; I10; HTTP 200', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert', skip: 1 }) // 0 = cm-paid, 1 = cp2, 2 = cp3
    const r = await bulk(['cm-paid', 'cp2', 'cp3'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ deletedCount: 2, failedCount: 1, criticalCount: 0 })
    expect(item(r, 'cm-paid')).toMatchObject({ status: 'deleted', reversal: 'reversed' })
    expect(item(r, 'cp2')).toMatchObject({ status: 'failed', code: 'STEP_FAILED' })
    expect(item(r, 'cp3')).toMatchObject({ status: 'deleted', reversal: 'reversed' })
    // cp2 restaurado: nada pela metade
    expect(rec('cp2')).toMatchObject({ status: 'paid' })
    expect(rec('cp2')!.deleted_at ?? null).toBeNull()
    expect(rec('cp2')!.deleted_by ?? null).toBeNull()
    expect(rec('cp2')!.deletion_reason ?? null).toBeNull()
    expect(rec('cp2')!.deletion_source ?? null).toBeNull()
    expect(tx('ftc2').deleted_at ?? null).toBeNull()
    expect(newStatements().map(s => s.financial_transaction_id).sort()).toEqual(['ftc', 'ftc3'])
    expect(balance()).toBe(1000 + 60 + 20)
    expectI10()
    expect(events()).toHaveLength(1) // só cm-paid tem OS; sem evento do item que falhou
    expectAllScoped()
  })
})

describe('P4-36: falha do desfazer do 2º item = critical REVERSAL_FAILED, log com id, sem retry', () => {
  it('criticalCount 1; demais seguem; saldo mantém o crédito não desfeito; cp2 fica marcado in_progress', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert', skip: 1 })
    // bank_accounts.update: 0 = crédito cm-paid, 1 = crédito cp2, 2 = débito de volta de cp2 (falha), 3 = crédito cp3
    fake.failNext('bank_accounts', 'undo-fail', { op: 'update', skip: 2 })
    const r = await bulk(['cm-paid', 'cp2', 'cp3'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ deletedCount: 2, failedCount: 0, criticalCount: 1 })
    expect(item(r, 'cp2')).toMatchObject({ status: 'critical', code: 'REVERSAL_FAILED' })
    expect(item(r, 'cm-paid').status).toBe('deleted')
    expect(item(r, 'cp3').status).toBe('deleted')
    expect(logged()).toContain('cp2')
    expect(logged()).toContain('ftc2')
    // O fake não registra a escrita que falhou (a do desfazer): 3 registradas = créditos de cm-paid, cp2 e cp3. Um retry geraria um 4º update.
    expect(writesOf('bank_accounts').filter(w => w.op === 'update')).toHaveLength(3)
    expect(balance()).toBe(1000 + 60 + 40 + 20)
    expect(rec('cp2')).toMatchObject({ deletion_source: expect.stringContaining('in_progress') })
    expect(rec('cp2')!.deleted_at).toBeTruthy()
    expect(tx('ftc2').deleted_at ?? null).toBeNull()
  })
})

describe('P4-37: concorrência gera 1 estorno por registro', () => {
  it('2 lotes sobrepostos [A,B] e [B,C]: cada id estornado uma vez; B é deleted em um e ALREADY_DELETED no outro; saldo 1120; I10', async () => {
    const [r1, r2] = await concurrently(() => bulk(['cm-paid', 'cp2']), () => bulk(['cp2', 'cp3']))
    expect([r1!.status, r2!.status]).toEqual([200, 200])
    const bItems = [item(r1!, 'cp2'), item(r2!, 'cp2')]
    expect(bItems.filter(x => x.status === 'deleted')).toHaveLength(1)
    expect(bItems.filter(x => x.status === 'failed' && x.code === 'ALREADY_DELETED')).toHaveLength(1)
    expect(item(r1!, 'cm-paid').status).toBe('deleted')
    expect(item(r2!, 'cp3').status).toBe('deleted')
    expect(newStatements().map(s => s.financial_transaction_id).sort()).toEqual(['ftc', 'ftc2', 'ftc3'])
    expect(writesOf('bank_accounts').filter(w => w.op === 'update')).toHaveLength(3)
    expect(writesOf('financial_transactions').filter(w => w.op === 'update')).toHaveLength(3)
    expect(balance()).toBe(1000 + 60 + 40 + 20)
    expectI10()
  })

  it('lote [A] x DELETE individual de A: um só estorno; o perdedor é ALREADY_DELETED (lote) ou 409 (individual)', async () => {
    // Aquece o import dinâmico do handler individual (404, sem writes): sem isso ele só inicia depois que o lote termina.
    expect((await delOne('nao-existe')).status).toBe(404)
    const [rb, rd] = await concurrently(() => bulk(['cm-paid']), () => delOne('cm-paid'))
    const bulkWon = item(rb!, 'cm-paid').status === 'deleted'
    if (bulkWon) {
      expect(rd!.status).toBe(409)
    } else {
      expect(rd!.status).toBe(200)
      expect(item(rb!, 'cm-paid')).toMatchObject({ status: 'failed', code: 'ALREADY_DELETED' })
    }
    expect(newStatements()).toHaveLength(1)
    expect(writesOf('bank_accounts').filter(w => w.op === 'update')).toHaveLength(1)
    expect(balance()).toBe(1060)
    expectI10()
  })
})

describe('P4-38: permissão igual à exclusão atual (financial.delete)', () => {
  it('só financial.update -> 403 e zero writes', async () => {
    seed(['financial.update'])
    expect((await bulk(['cm1', 'cm-paid'])).status).toBe(403)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm-paid')!.deleted_at ?? null).toBeNull()
    expect(balance()).toBe(1000)
  })
})

describe('P4-39: histórico da OS e auditoria do lote', () => {
  it('1 commission.removed por comissão com OS, chave por registro, mesmo correlation_id; auditoria com ids e contadores', async () => {
    const r = await bulk(['cm1', 'cm2', 'cm-paid', 'bn1'], REASON, { 'x-origin': 'commission_bulk' })
    expect(r.status).toBe(200)
    const ev = events()
    expect(ev.map(e => e.idempotency_key).sort()).toEqual(['commission_removed:cm-paid', 'commission_removed:cm1', 'commission_removed:cm2'])
    expect(new Set(ev.map(e => e.correlation_id))).toEqual(new Set([RID]))
    expect(ev.every(e => e.service_order_id === 'o1' && e.category === 'commission' && e.visibility === 'commission')).toBe(true)
    expect(ev.find(e => e.idempotency_key === 'commission_removed:cm-paid')!.payload).toMatchObject({ was_paid: true, reason: 'paid_reversal', deletion_reason: REASON })
    expect(ev.find(e => e.idempotency_key === 'commission_removed:cm1')!.payload).toMatchObject({ reason: 'manual_delete' })
    const audited = JSON.stringify(lastAudit)
    for (const id of ['cm1', 'cm2', 'cm-paid', 'bn1']) expect(audited).toContain(id)
    expect(audited).toMatch(/deletedCount|deleted_count/)
  })

  it('item que falha (STEP_FAILED) não gera evento', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    const r = await bulk(['cm-paid', 'cm1'])
    expect(item(r, 'cm-paid').status).toBe('failed')
    expect(events().map(e => e.idempotency_key)).toEqual(['commission_removed:cm1'])
  })
})

describe('P4-40: todo record_type pago é aceito e estornado (US-01 vale para todos)', () => {
  it.each(['advance', 'salary', 'discount', 'bonus', 'commission'])('%s', async (record_type) => {
    rec('cm-paid')!.record_type = record_type
    const r = await bulk(['cm-paid'])
    expect(r.status).toBe(200)
    expect(item(r, 'cm-paid')).toMatchObject({ status: 'deleted', reversal: 'reversed' })
    expect(data(r).results.some((x: any) => x.code === 'INELIGIBLE_TYPE')).toBe(false)
    expect(rec('cm-paid')).toMatchObject({ deletion_reason: REASON, deletion_source: SRC })
    expect(newStatements()).toHaveLength(1)
    expect(balance()).toBe(1060)
    expectI10()
  })
})

describe('P4-41 (estático, D-11 = PR-4 assumida): commissions.vue usa o endpoint novo e coleta motivo', () => {
  const page = readFileSync(join(ROOT, 'app/pages/app/reports/commissions.vue'), 'utf8')
  const slice = (from: string, to: string) => {
    const a = page.indexOf(from)
    const b = page.indexOf(to, a + from.length)
    expect(a, `${from} existe`).toBeGreaterThanOrEqual(0)
    expect(b, `${to} existe`).toBeGreaterThan(a)
    return page.slice(a, b)
  }

  it('handleBulkDelete não faz Promise.all de DELETEs individuais e chama /api/reports/commissions/bulk-delete', () => {
    const fn = slice('async function handleBulkDelete', '// Export')
    expect(fn).not.toMatch(/Promise\.all/)
    expect(fn).not.toMatch(/method:\s*'DELETE'/)
    expect(fn).toContain('/api/reports/commissions/bulk-delete')
    expect(fn).toMatch(/method:\s*'POST'/)
    expect(fn).toMatch(/registroIds/)
  })

  it('a exclusão de registro pago (individual) envia reason no corpo do DELETE', () => {
    const fn = slice('async function confirmDelete', 'function setDeleteTarget')
    expect(fn).toMatch(/method:\s*'DELETE'/)
    expect(fn).toMatch(/body:\s*\{[^}]*reason/)
  })

  it('a exclusão em lote também envia reason', () => {
    const fn = slice('async function handleBulkDelete', '// Export')
    expect(fn).toMatch(/reason/)
  })
})
