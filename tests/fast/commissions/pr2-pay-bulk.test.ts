// PR-2 (US-03 + US-02 lote + P2-8 lote + US-17): pagamento em lote de comissão/bônus
// (financial/pay-commissions-bulk.post.ts). Cenários BLK-01..BLK-16 de docs/testing/comissoes-cenarios-pr1-pr2.md.
// Escritos ANTES do código (T1, red): descrevem o comportamento DESEJADO. Substituem CHAR-10..18 de
// pr0-characterization.test.ts. Estilo e seed seguem pr1-pay-individual.test.ts.
//
// CONTRATO ADOTADO (aditivo; ver docs/testing/comissoes-cenarios-pr1-pr2.md seção 4, O-5/O-6):
//   200 { organization_id, data: { paidCount, failedCount, criticalCount, ineligibleCount, skippedCount, results[] } }
//   results[]: { registroId, status: 'paid'|'failed'|'critical'|'ineligible', code, message, lancamentoId só se paid }
//   - "já paga" = falha comum (status 'failed', code ALREADY_PAID), não mais 'skipped'.
//   - failedCount NÃO inclui críticas (criticalCount separado) nem não elegíveis (ineligibleCount).
//   - skippedCount permanece como ALIAS de ineligibleCount (compatibilidade).
//   - falha do desfazer = status 'critical' (code UNDO_FAILED) + console.error com o id do registro, sem nova tentativa.
//   - codes (O-6): ALREADY_PAID | NOT_FOUND | STEP_FAILED | UNDO_FAILED | INELIGIBLE_TYPE.
// Premissa de ordem de escritas (plano 4.2/4.3), por item: 1) reserva condicional em employee_financial_records
// (status=pending), 2) despesa, 3) saldo, 4) extrato, 5) confirmação/vínculo (2º update em employee_financial_records).
// Elegíveis: apenas record_type 'commission' e 'bonus' (CHECK real: commission, bonus, salary, advance, discount).
import { inspect } from 'node:util'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase, type FakeWrite } from '../../support/fake-supabase'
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

const BULK_FILE = 'server/api/financial/pay-commissions-bulk.post.ts'
const PAY_FILE = 'server/api/reports/commissions/[id]/pay.post.ts'
const CODE = { ALREADY_PAID: 'ALREADY_PAID', NOT_FOUND: 'NOT_FOUND', STEP_FAILED: 'STEP_FAILED', UNDO_FAILED: 'UNDO_FAILED', INELIGIBLE_TYPE: 'INELIGIBLE_TYPE' }
const cookies = { 'sb-access-token': 'tok' }
const org = (organization_id: string) => ({ organization_id, deleted_at: null })

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'financial.update', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }],
    bank_accounts: [
      { id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true },
      { id: 'acc-b', organization_id: 'org-b', current_balance: 50, is_active: true }
    ],
    bank_account_statements: [],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    financial_transactions: [],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'bn1', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 25, status: 'pending', reference_date: '2026-03-06' },
      { id: 'bn-os', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 15, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'adv-real', ...org('org-a'), employee_id: 'e1', record_type: 'advance', amount: 10, status: 'pending', reference_date: '2026-03-06' },
      { id: 'sal1', ...org('org-a'), employee_id: 'e1', record_type: 'salary', amount: 10, status: 'pending', reference_date: '2026-03-06' },
      { id: 'disc1', ...org('org-a'), employee_id: 'e1', record_type: 'discount', amount: 5, status: 'pending', reference_date: '2026-03-06' },
      // valor legado do código ('adiantamento' não existe no CHECK): também deve ser não elegível.
      { id: 'adt-legacy', ...org('org-a'), employee_id: 'e1', record_type: 'adiantamento', amount: 7, status: 'pending', reference_date: '2026-03-06' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc' },
      { id: 'cm-b', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 70, status: 'pending', reference_date: '2026-03-05' },
      { id: 'adv-b', ...org('org-b'), employee_id: 'eb', record_type: 'advance', amount: 20, status: 'pending', reference_date: '2026-03-05' }
    ],
    service_orders: [{
      id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'pending', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
      responsible_employees: [{ employee_id: 'e1' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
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

const bulk = (registroIds: string[], extra: Record<string, unknown> = {}) =>
  callHandler(BULK_FILE, fakeEvent({ method: 'POST', cookies, body: { registroIds, ...extra } }))
const payOne = (id: string) => callHandler(PAY_FILE, fakeEvent({ method: 'POST', cookies, params: { id }, body: {} }))
const data = (r: { body?: unknown }) => (r.body as any).data
const item = (r: { body?: unknown }, id: string) => data(r).results.find((x: any) => x.registroId === id)
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)!
const balance = (id = 'acc-a') => fake.tables.bank_accounts!.find(a => a.id === id)!.current_balance as number
const liveTxs = (recordId: string) => fake.tables.financial_transactions!.filter(t => t.employee_financial_record_id === recordId && !t.deleted_at)
const statements = () => fake.tables.bank_account_statements!
const recWrites = () => fake.writes.filter(w => w.table === 'employee_financial_records')
const logged = () => inspect(errorSpy.mock.calls, { depth: 4 })
const expectI10 = (initial: number) => expect(balance()).toBe(initial - statements().reduce((s, x) => s + Number(x.amount), 0))

// Parametrização por tipo (US-17 / Q-J / BLK-08): comissão e bônus têm as mesmas proteções.
const TYPES = [['commission', 'cm1', 100], ['bonus', 'bn1', 25]] as const

describe('BLK-01/08/14: falha em cada etapa isola o item e desfaz tudo (comissão e bônus)', () => {
  it.each(TYPES.flatMap(([type, id]) => ([
    [type, id, 'despesa (insert)', 'financial_transactions', { op: 'insert' }],
    [type, id, 'saldo (update)', 'bank_accounts', { op: 'update' }],
    [type, id, 'extrato (insert)', 'bank_account_statements', { op: 'insert' }],
    // 1º update de employee_financial_records = reserva; o 2º = confirmação/vínculo. A falha da reserva está em BLK-15.
    [type, id, 'confirmação/vínculo (2º update)', 'employee_financial_records', { op: 'update', skip: 1 }]
  ] as const)))('%s/%s: falha em %s no item 1 -> falha com motivo; pending sem campos de pagamento; demais seguem', async (_type, id, _label, table, opts) => {
    fake.failNext(table, 'boom', opts)
    const r = await bulk([id, 'cm2'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 1, criticalCount: 0, ineligibleCount: 0 })
    expect(item(r, id)).toMatchObject({ status: 'failed', code: CODE.STEP_FAILED })
    expect(item(r, id).message).toContain('boom')
    expect(item(r, id).lancamentoId).toBeUndefined()
    // estado do item 1 (nunca '' em financial_transaction_id)
    expect(rec(id).status).toBe('pending')
    expect(rec(id).payment_date ?? null).toBeNull()
    expect(rec(id).financial_transaction_id ?? null).toBeNull()
    expect(liveTxs(id)).toHaveLength(0)
    // só o item 2 moveu dinheiro
    expect(balance()).toBe(960)
    expect(statements()).toHaveLength(1)
    expect(statements()[0]).toMatchObject({ financial_transaction_id: liveTxs('cm2')[0]!.id, previous_balance: 1000, balance_after: 960 })
    expect(rec('cm2').status).toBe('paid')
    expectI10(1000)
  })

  it.each([['null', null], ['não nulo', 'ft-orig']])('BLK-14: falha de etapa restaura payment_date e financial_transaction_id originais (%s)', async (_l, originalFt) => {
    rec('cm1').payment_date = '2026-02-01'
    rec('cm1').financial_transaction_id = originalFt
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    await bulk(['cm1'])
    expect(rec('cm1')).toMatchObject({ status: 'pending', payment_date: '2026-02-01', financial_transaction_id: originalFt })
  })
})

describe('BLK-02/08: a reserva condicional vem antes de qualquer movimentação', () => {
  it.each(TYPES)('%s: primeira escrita = update condicional (status=pending, org, deleted_at, 1 linha) e ordem completa', async (_type, id) => {
    expect((await bulk([id])).status).toBe(200)
    const first = fake.writes[0]!
    expect(`${first.table}:${first.op}`).toBe('employee_financial_records:update')
    expect(first.filters).toEqual(expect.arrayContaining(['status=pending', 'organization_id=org-a', 'deleted_at is null']))
    expect(first.affected).toBe(1)
    expect(writeOrder(fake, ['employee_financial_records', 'financial_transactions', 'bank_accounts', 'bank_account_statements']).slice(0, 4))
      .toEqual(['employee_financial_records:update', 'financial_transactions:insert', 'bank_accounts:update', 'bank_account_statements:insert'])
  })
})

describe('BLK-03/08: rollback por delta, nunca por saldo absoluto, e o lote segue coerente', () => {
  it('débito externo durante a janela é preservado; itens seguintes pagam com cadeia previous/after coerente', async () => {
    let armed = true
    const real = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (t: string) => {
      const b = real(t)
      if (t !== 'bank_account_statements') return b
      const ins = b.insert.bind(b)
      b.insert = (v: any, o?: any) => {
        if (armed) { // só no extrato do item 1: outro pagamento debita 30 (900 -> 870) e o passo falha
          armed = false
          fake.tables.bank_accounts![0]!.current_balance = balance() - 30
          fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
        }
        return ins(v, o)
      }
      return b
    }
    const r = await bulk(['cm1', 'cm2', 'bn1'])
    expect(data(r)).toMatchObject({ paidCount: 2, failedCount: 1 })
    expect(item(r, 'cm1').status).toBe('failed')
    // 1000 - 100 (cm1) - 30 (externo) + 100 (delta do rollback) - 40 - 25. Rollback absoluto daria 1000 - 40 - 25 = 935.
    expect(balance()).toBe(905)
    expect(statements().map(s => [s.previous_balance, s.balance_after])).toEqual([[970, 930], [930, 905]])
    expect(balance()).toBe(1000 - 30 - statements().reduce((s, x) => s + Number(x.amount), 0))
  })
})

describe('BLK-04/08: falha do desfazer = falha crítica, com log do id e sem nova tentativa', () => {
  // Falha primária: confirmação do item 1 (2º update em employee_financial_records). Depois, uma etapa do desfazer falha.
  // LIMITE do fake (failNext): a fila é por tabela+operação e só a PRIMEIRA entrada pendente é avaliada por chamada
  // (a seguinte só é avaliada depois que a anterior é consumida). Em 'reversão da reserva' a falha primária (skip 1) é
  // consumida pelo 2º update e a segunda entrada passa a valer para o 3º update (a reversão). Mudar a ordem/quantidade
  // de updates em employee_financial_records quebra este caso por motivo de teste, não de negócio.
  const cases = [
    ['delete do extrato', () => fake.failNext('bank_account_statements', 'undo-fail', { op: 'delete' }),
      () => expect(fake.writes.filter(w => w.table === 'bank_account_statements' && w.op === 'delete')).toHaveLength(0)],
    ['reversão do saldo', () => fake.failNext('bank_accounts', 'undo-fail', { op: 'update', skip: 1 }),
      () => expect(fake.writes.filter(w => w.table === 'bank_accounts' && w.op === 'update')).toHaveLength(2)], // débito cm1 + débito cm2; nenhuma reversão bem-sucedida
    ['soft delete da despesa', () => fake.failNext('financial_transactions', 'undo-fail', { op: 'update' }),
      (id: string) => {
        expect(fake.writes.filter(w => w.table === 'financial_transactions' && w.op === 'update')).toHaveLength(0)
        expect(liveTxs(id)).toHaveLength(1)
      }],
    // a falha primária já consumiu o 2º update; o próximo update da tabela (reversão da reserva) falha.
    ['reversão da reserva', () => fake.failNext('employee_financial_records', 'undo-fail', { op: 'update' }),
      () => expect(recWrites().filter(w => (w.values as any)?.status === 'pending')).toHaveLength(0)]
  ] as const

  it.each(TYPES.flatMap(([type, id]) => cases.map(c => [type, id, ...c] as const)))('%s/%s: falha do desfazer em %s', async (_type, id, _label, arm, noRetry) => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 })
    arm()
    const r = await bulk([id, 'cm2'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 0, criticalCount: 1 })
    expect(item(r, id)).toMatchObject({ status: 'critical', code: CODE.UNDO_FAILED })
    expect(item(r, id).message).toMatch(/inconsist/i)
    expect(logged()).toContain(id) // log no servidor com o id do registro
    noRetry(id) // sem nova tentativa do passo que falhou
    expect(item(r, 'cm2').status).toBe('paid') // o lote continua
  })
})

describe('BLK-05/08: concorrência no lote e lote x individual (reserva condicional)', () => {
  it.each(TYPES)('%s: dois lotes simultâneos com o mesmo id: 1 pago; o outro lista "já paga"; 1 despesa, 1 extrato, 1 débito', async (_type, id, amount) => {
    const [a, b] = await concurrently(() => bulk([id]), () => bulk([id]))
    expect(data(a).paidCount + data(b).paidCount).toBe(1)
    const loser = data(a).paidCount === 0 ? a : b
    expect(data(loser)).toMatchObject({ paidCount: 0, failedCount: 1 })
    expect(item(loser, id)).toMatchObject({ status: 'failed', code: CODE.ALREADY_PAID })
    expect(liveTxs(id)).toHaveLength(1)
    expect(statements()).toHaveLength(1)
    expect(balance()).toBe(1000 - amount)
    expectI10(1000)
  })

  it.each([['lote primeiro', false], ['individual primeiro', true]])('%s: lote x pagamento individual do mesmo id: exatamente um paga', async (_label, individualFirst) => {
    // Escalonamento único e determinístico do fake (lockstep): quem é disparado primeiro reserva primeiro e vence.
    let bulkRes!: Awaited<ReturnType<typeof bulk>>
    let payRes!: Awaited<ReturnType<typeof payOne>>
    const runBulk = async () => { bulkRes = await bulk(['cm1']) }
    const runPay = async () => { payRes = await payOne('cm1') }
    await (individualFirst ? concurrently(runPay, runBulk) : concurrently(runBulk, runPay))
    if (individualFirst) {
      expect(payRes.status).toBe(200)
      expect(data(bulkRes)).toMatchObject({ paidCount: 0, failedCount: 1 })
      expect(item(bulkRes, 'cm1')).toMatchObject({ status: 'failed', code: CODE.ALREADY_PAID })
    } else {
      expect(data(bulkRes)).toMatchObject({ paidCount: 1, failedCount: 0 })
      expect(item(bulkRes, 'cm1').status).toBe('paid')
      expect(payRes.status).toBe(409)
    }
    expect(liveTxs('cm1')).toHaveLength(1)
    expect(statements()).toHaveLength(1)
    expect(balance()).toBe(900)
  })
})

describe('BLK-06: "já paga" é falha com motivo (não mais skipped)', () => {
  it('cm-paid entra em falhas (ALREADY_PAID), cm1 paga; repetir o lote não paga de novo', async () => {
    const r = await bulk(['cm-paid', 'cm1'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 1, ineligibleCount: 0, skippedCount: 0 })
    expect(item(r, 'cm-paid')).toMatchObject({ status: 'failed', code: CODE.ALREADY_PAID })
    expect(item(r, 'cm-paid').message).toMatch(/já/i)
    expect(item(r, 'cm1').status).toBe('paid')
    const again = await bulk(['cm-paid', 'cm1'])
    expect(data(again)).toMatchObject({ paidCount: 0, failedCount: 2 })
    expect(item(again, 'cm1')).toMatchObject({ status: 'failed', code: CODE.ALREADY_PAID })
    expect(balance()).toBe(900)
  })
})

describe('BLK-07: lista de permitidos (só commission e bonus)', () => {
  it('advance, salary, discount e o legado "adiantamento" são não elegíveis; comissão e bônus pagam', async () => {
    const r = await bulk(['adv-real', 'sal1', 'disc1', 'adt-legacy', 'bn1', 'cm1'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ paidCount: 2, failedCount: 0, criticalCount: 0, ineligibleCount: 4, skippedCount: 4 })
    for (const id of ['adv-real', 'sal1', 'disc1', 'adt-legacy']) {
      expect(item(r, id)).toMatchObject({ status: 'ineligible', code: CODE.INELIGIBLE_TYPE })
      expect(rec(id).status).toBe('pending')
      expect(rec(id).financial_transaction_id ?? null).toBeNull()
      expect(liveTxs(id)).toHaveLength(0)
    }
    expect(['bn1', 'cm1'].map(id => item(r, id).status)).toEqual(['paid', 'paid'])
    expect(balance()).toBe(875)
    expect(statements()).toHaveLength(2)
    expectI10(1000)
  })
})

describe('BLK-08: bônus não gera evento de histórico (nem com service_order_id)', () => {
  it('bônus COM service_order_id: paga e não gera evento (só record_type commission gera)', async () => {
    const r = await bulk(['bn-os', 'cm1'])
    expect(data(r)).toMatchObject({ paidCount: 2, failedCount: 0 })
    expect(item(r, 'bn-os').status).toBe('paid')
    const ev = fake.tables.service_order_events!
    expect(ev).toHaveLength(1)
    expect(String(ev[0]!.idempotency_key)).toContain('cm1')
    expect(ev.some(e => String(e.idempotency_key).includes('bn-os'))).toBe(false)
  })

  it('lote só de bônus: paga com despesa "Salários", extrato e nenhum evento', async () => {
    const r = await bulk(['bn1'])
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 0 })
    expect(liveTxs('bn1')[0]).toMatchObject({ category: 'Salários', type: 'expense', status: 'paid', amount: 25 })
    expect(fake.tables.service_order_events).toHaveLength(0)
  })
})

describe('BLK-09: isolamento por organização', () => {
  it('outra org, id inexistente e advance de outra org: mesma falha "não encontrado"; nada de org-b muda', async () => {
    const orgB = () => JSON.stringify([fake.tables.employee_financial_records!.filter(r => r.organization_id === 'org-b'), balance('acc-b')])
    const before = orgB()
    const r = await bulk(['cm1', 'cm-b', 'nao-existe', 'adv-b'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 3, criticalCount: 0, ineligibleCount: 0 })
    expect(item(r, 'cm1').status).toBe('paid')
    const miss = ['cm-b', 'nao-existe', 'adv-b'].map(id => item(r, id))
    for (const m of miss) expect(m).toMatchObject({ status: 'failed', code: CODE.NOT_FOUND })
    expect(new Set(miss.map(m => m.message)).size).toBe(1) // não distingue "outra org" de "inexistente"
    expect(miss[0].message).toMatch(/não encontrad/i)
    expect(orgB()).toBe(before)
    expect(balance('acc-b')).toBe(50)
    expect(fake.writes.some(w => w.affected && w.filters.some(f => /^id=(cm-b|adv-b)$/.test(f)))).toBe(false)
  })
})

describe('BLK-10/08: todas as escritas carregam organization_id', () => {
  const TABLES = ['employee_financial_records', 'bank_accounts', 'financial_transactions', 'bank_account_statements']
  const carriesOrg = (w: FakeWrite) => (w.op === 'insert' || w.op === 'upsert')
    ? (w.values as any)?.organization_id === 'org-a'
    : w.filters.includes('organization_id=org-a')
  const expectScoped = () => {
    const mine = fake.writes.filter(w => TABLES.includes(w.table))
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.filter(w => !carriesOrg(w)).map(w => `${w.table}:${w.op}:${w.filters.join(',')}`)).toEqual([])
    for (const w of mine.filter(x => x.table === 'bank_accounts' && x.op === 'update')) expect(w.filters).toEqual(expect.arrayContaining(['id=acc-a', 'organization_id=org-a']))
  }

  it.each(TYPES)('%s: lote feliz', async (_type, id) => {
    await bulk([id])
    expectScoped()
  })

  it.each(TYPES)('%s: lote com falha de etapa + desfazer (reversão da reserva, soft delete, saldo, extrato)', async (_type, id) => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 })
    await bulk([id])
    expect(fake.writes.filter(w => w.table === 'financial_transactions' && w.op === 'update').length).toBeGreaterThan(0) // houve desfazer
    expectScoped()
  })
})

describe('BLK-11: contrato de resposta (mistura completa)', () => {
  // cm1 paga; cm-paid já paga; adv-real não elegível; nao-existe; cm2 falha de etapa (despesa); bn1 crítica (extrato falha + soft delete falha).
  const IDS = ['cm1', 'cm-paid', 'adv-real', 'nao-existe', 'cm2', 'bn1']
  const arm = () => {
    fake.failNext('financial_transactions', 'boom', { op: 'insert', skip: 1 }) // 2ª despesa = cm2
    fake.failNext('bank_account_statements', 'boom', { op: 'insert', skip: 1 }) // 2º extrato = bn1 (cm2 nem chega ao extrato)
    fake.failNext('financial_transactions', 'undo-fail', { op: 'update' }) // desfazer de bn1: soft delete falha
  }

  it('200, contadores e itens por tipo, na ordem de entrada, sem duplicados; ineligible fora de failedCount', async () => {
    arm()
    const r = await bulk([...IDS, 'cm1', 'cm2'])
    expect(r.status).toBe(200)
    const d = data(r)
    expect(d).toMatchObject({ paidCount: 1, failedCount: 3, criticalCount: 1, ineligibleCount: 1, skippedCount: 1 })
    expect(d.paidCount + d.failedCount + d.criticalCount + d.ineligibleCount).toBe(IDS.length)
    expect(d.results.map((x: any) => x.registroId)).toEqual(IDS)
    expect(d.results.map((x: any) => [x.status, x.code])).toEqual([
      ['paid', undefined],
      ['failed', CODE.ALREADY_PAID],
      ['ineligible', CODE.INELIGIBLE_TYPE],
      ['failed', CODE.NOT_FOUND],
      ['failed', CODE.STEP_FAILED],
      ['critical', CODE.UNDO_FAILED]
    ])
    for (const x of d.results) {
      if (x.status === 'paid') expect(x.lancamentoId).toBe(liveTxs('cm1')[0]!.id)
      else {
        expect(x.lancamentoId).toBeUndefined()
        expect(typeof x.message).toBe('string')
        expect(x.message.length).toBeGreaterThan(0)
      }
    }
  })
})

describe('BLK-12: invariantes globais após lote misto', () => {
  it('saldo = 1000 - pagos; extrato = pagos; despesa viva <=> registro paid com vínculo', async () => {
    fake.failNext('financial_transactions', 'boom', { op: 'insert', skip: 1 }) // cm2 falha na despesa
    fake.failNext('bank_account_statements', 'boom', { op: 'insert', skip: 1 }) // bn1 falha no extrato (cm2 não chega lá)
    const r = await bulk(['cm1', 'cm2', 'bn1', 'cm-paid', 'adv-real'])
    expect(data(r).paidCount).toBe(1)
    expect(balance()).toBe(900)
    expect(statements()).toHaveLength(1)
    expectI10(1000)
    const live = fake.tables.financial_transactions!.filter(t => t.employee_financial_record_id && !t.deleted_at)
    expect(live.map(t => t.employee_financial_record_id)).toEqual(['cm1'])
    for (const row of fake.tables.employee_financial_records!.filter(x => x.organization_id === 'org-a' && ['cm1', 'cm2', 'bn1'].includes(x.id))) {
      if (row.status === 'paid') {
        expect(row.financial_transaction_id).toBeTruthy()
        expect(live.some(t => t.employee_financial_record_id === row.id)).toBe(true)
      } else {
        expect(live.some(t => t.employee_financial_record_id === row.id)).toBe(false)
      }
    }
  })
})

describe('BLK-13: histórico da OS e auditoria', () => {
  it('evento commission.paid só para o pago de comissão-de-OS; auditoria com contagens e code por item', async () => {
    fake.failNext('financial_transactions', 'boom', { op: 'insert', skip: 1 }) // cm2 falha
    const e: any = fakeEvent({ method: 'POST', cookies, body: { registroIds: ['cm1', 'cm2', 'cm-paid', 'adv-real', 'bn1'] } })
    e.context = { audit: { requestId: 'req-1', userId: 'u1', actorType: 'user' } }
    const r = await callHandler(BULK_FILE, e)
    expect(data(r)).toMatchObject({ paidCount: 2, failedCount: 2, ineligibleCount: 1 })
    const ev = fake.tables.service_order_events!
    expect(ev).toHaveLength(1)
    expect(ev[0]).toMatchObject({ event_type: 'commission.paid', service_order_id: 'o1' })
    expect(String(ev[0]!.idempotency_key)).toContain('cm1')
    const extra = e.context.audit.changes.extra
    expect(extra).toMatchObject({ paidCount: 2, failedCount: 2, criticalCount: 0, ineligibleCount: 1 })
    expect(extra.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'cm-paid', status: 'failed', code: CODE.ALREADY_PAID }),
      expect.objectContaining({ id: 'adv-real', status: 'ineligible', code: CODE.INELIGIBLE_TYPE })
    ]))
  })
})

describe('BLK-15: validação da conta antes da reserva; falha da reserva e da leitura da conta', () => {
  it('conta de outra org -> 400, zero writes (nenhum registro reservado)', async () => {
    const r = await bulk(['cm1', 'cm2'], { contaBancariaId: 'acc-b' })
    expect(r.status).toBe(400)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm1').status).toBe('pending')
    expect(balance('acc-b')).toBe(50)
  })

  it('sem conta ativa -> 400, zero writes', async () => {
    fake.tables.bank_accounts = fake.tables.bank_accounts!.filter(a => a.organization_id !== 'org-a')
    const r = await bulk(['cm1'])
    expect(r.status).toBe(400)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm1').status).toBe('pending')
  })

  it('falha da reserva do item 1: nenhuma movimentação para ele; item 2 segue', async () => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update' }) // 1ª = reserva de cm1
    const r = await bulk(['cm1', 'cm2'])
    // as únicas escritas de movimento são do item 2: despesa, saldo e extrato, uma vez cada
    expect(fake.writes.filter(w => ['financial_transactions', 'bank_accounts', 'bank_account_statements'].includes(w.table))).toHaveLength(3)
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 1 })
    expect(item(r, 'cm1')).toMatchObject({ status: 'failed', code: CODE.STEP_FAILED })
    expect(rec('cm1').status).toBe('pending')
    expect(liveTxs('cm1')).toHaveLength(0)
    expect(balance()).toBe(960)
  })

  // op 'select' em bank_accounts: o 1º select é a validação da conta (antes do loop); o 2º (skip 1) é a leitura por
  // item depois da reserva.
  it('falha da leitura da conta DEPOIS da reserva: reserva revertida, sem movimentação, item 2 segue', async () => {
    fake.failNext('bank_accounts', 'boom', { op: 'select', skip: 1 })
    const r = await bulk(['cm1', 'cm2'])
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 1 })
    expect(item(r, 'cm1').status).toBe('failed')
    expect(rec('cm1').status).toBe('pending')
    expect(rec('cm1').payment_date ?? null).toBeNull()
    expect(recWrites().some(w => (w.values as any)?.status === 'pending')).toBe(true) // reversão explícita da reserva
    expect(liveTxs('cm1')).toHaveLength(0)
    expect(balance()).toBe(960)
  })
})

describe('BLK-16: validação de entrada e contrato "200 mesmo com falhas"', () => {
  it('registroIds vazio ou >200 -> 400', async () => {
    expect((await bulk([])).status).toBe(400)
    expect((await bulk(Array.from({ length: 201 }, (_, i) => `x${i}`))).status).toBe(400)
  })

  it('todos os itens falham -> 200 com 0 pagos, sem eventos e sem movimentação', async () => {
    const r = await bulk(['cm-b', 'nao-existe'])
    expect(r.status).toBe(200)
    expect(data(r)).toMatchObject({ paidCount: 0, failedCount: 2 })
    expect(fake.tables.service_order_events).toHaveLength(0)
    expect(balance()).toBe(1000)
  })

  it('ids duplicados contam uma vez', async () => {
    const r = await bulk(['cm1', 'cm1', 'cm1'])
    expect(data(r).results).toHaveLength(1)
    expect(data(r)).toMatchObject({ paidCount: 1, failedCount: 0 })
    expect(balance()).toBe(900)
    expect(liveTxs('cm1')).toHaveLength(1)
  })
})
