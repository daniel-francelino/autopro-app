// PR-1 (US-02 + P2-8): pagamento individual de comissão (reports/commissions/[id]/pay.post.ts).
// Cenários PAY-nn de docs/testing/comissoes-cenarios-pr1-pr2.md. Escritos ANTES do código (T1, red):
// descrevem o comportamento DESEJADO. Substituem CHAR-01..08 de pr0-characterization.test.ts.
// Decisões adotadas: O-1 (risco aceito, PAY-05 it.fails), O-2 (desfazer falho = erro distinguível + log com id),
// O-3 (409 "Esta comissão já está paga.").
// Premissa de ordem de escritas (plano 4.2): 1) reserva condicional em employee_financial_records (status=pending),
// 2) despesa, 3) saldo, 4) extrato, 5) confirmação/vínculo (2º update em employee_financial_records).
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

const PAY_FILE = 'server/api/reports/commissions/[id]/pay.post.ts'
const ALREADY_PAID = 'Esta comissão já está paga.'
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
      { id: 'bn-os', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 15, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07', financial_transaction_id: 'ftc' },
      { id: 'cm-b', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 70, status: 'pending', reference_date: '2026-03-05' }
    ],
    service_orders: [], service_order_installments: [], service_order_events: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  errorSpy.mockClear()
})

const pay = (id: string, body: unknown = {}) => callHandler(PAY_FILE, fakeEvent({ method: 'POST', cookies: { 'sb-access-token': 'tok' }, params: { id }, body }))
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)!
const balance = () => fake.tables.bank_accounts![0]!.current_balance as number
const liveTxs = (recordId: string) => fake.tables.financial_transactions!.filter(t => t.employee_financial_record_id === recordId && !t.deleted_at)
const statements = () => fake.tables.bank_account_statements!
const recWrites = () => fake.writes.filter(w => w.table === 'employee_financial_records')
// I10: saldo = saldo inicial - soma das despesas do extrato.
const expectI10 = (initial: number) => expect(balance()).toBe(initial - statements().reduce((s, x) => s + Number(x.amount), 0))

describe('PAY-01: pagamento duplo do mesmo registro (reserva condicional, 409 para a perdedora)', () => {
  it.each([2, 3])('%i chamadas simultâneas: exatamente um 200, demais 409; 1 despesa, 1 extrato, 1 débito', async (n) => {
    const res = await concurrently(...Array.from({ length: n }, () => () => pay('cm1')))
    expect(res.map(r => r.status).sort()).toEqual([200, ...Array(n - 1).fill(409)])
    expect(liveTxs('cm1')).toHaveLength(1)
    expect(statements()).toHaveLength(1)
    expect(balance()).toBe(900)
    expect(statements()[0]).toMatchObject({ previous_balance: 1000, balance_after: 900 })
    expect(rec('cm1').status).toBe('paid')
    expectI10(1000)
  })
})

describe('PAY-02: a reserva vem antes de qualquer movimentação', () => {
  it('primeira escrita = update condicional em employee_financial_records (status=pending, org, deleted_at, 1 linha)', async () => {
    expect((await pay('cm1', { paymentDate: '2026-03-20' })).status).toBe(200)
    const first = fake.writes[0]!
    expect(`${first.table}:${first.op}`).toBe('employee_financial_records:update')
    expect(first.filters).toEqual(expect.arrayContaining(['status=pending', 'organization_id=org-a', 'deleted_at is null']))
    expect(first.affected).toBe(1)
    expect(writeOrder(fake, ['employee_financial_records', 'financial_transactions', 'bank_accounts', 'bank_account_statements']).slice(0, 4))
      .toEqual(['employee_financial_records:update', 'financial_transactions:insert', 'bank_accounts:update', 'bank_account_statements:insert'])
  })
})

describe('PAY-03: falha em cada etapa desfaz tudo, inclusive a reserva', () => {
  it.each([
    ['despesa (insert)', 'financial_transactions', { op: 'insert' }],
    ['saldo (update)', 'bank_accounts', { op: 'update' }],
    ['extrato (insert)', 'bank_account_statements', { op: 'insert' }],
    // 1º update de employee_financial_records = reserva; o 2º = confirmação/vínculo.
    ['confirmação/vínculo (2º update)', 'employee_financial_records', { op: 'update', skip: 1 }]
  ] as const)('falha em %s -> 500, pending com campos limpos, saldo 1000, sem extrato/despesa viva', async (_label, table, opts) => {
    fake.failNext(table, 'boom', opts)
    const r = await pay('cm1', { paymentDate: '2026-03-20' })
    expect(r.status).toBe(500)
    expect(rec('cm1').status).toBe('pending')
    expect(rec('cm1').payment_date ?? null).toBeNull()
    expect(rec('cm1').financial_transaction_id ?? null).toBeNull()
    expect(balance()).toBe(1000)
    expect(statements()).toHaveLength(0)
    expect(liveTxs('cm1')).toHaveLength(0)
    // existe escrita explícita de reversão da reserva
    expect(recWrites().some(w => w.op === 'update' && (w.values as any)?.status === 'pending')).toBe(true)
  })
})

describe('PAY-04: rollback por delta, nunca por saldo absoluto', () => {
  it('débito de outro pagamento durante a janela é preservado: saldo final = saldo no momento da falha + valor movido', async () => {
    let balanceAtFailure = NaN
    const real = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (t: string) => {
      const b = real(t)
      if (t !== 'bank_account_statements') return b
      const ins = b.insert.bind(b)
      b.insert = (v: any, o?: any) => {
        fake.tables.bank_accounts![0]!.current_balance = balance() - 30 // outro pagamento debita 30 (900 -> 870)
        balanceAtFailure = balance()
        fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
        return ins(v, o)
      }
      return b
    }
    expect((await pay('cm1')).status).toBe(500)
    expect(balanceAtFailure).toBe(870)
    expect(balance() - balanceAtFailure).toBe(100) // delta = valor movido
    expect(balance()).not.toBe(1000) // regravar o saldo anterior absoluto apagaria o débito alheio
  })
})

describe('PAY-05: lost update do saldo entre registros diferentes na mesma conta (risco aceito O-1)', () => {
  // Risco conhecido e aceito (O-1): o débito continua lido-e-gravado (sem RPC). A reserva impede duplo pagamento do
  // MESMO registro, mas não este caso. it.fails documenta; se alguém corrigir (RPC/update condicional), vai ficar
  // "verde inesperado": remover o .fails. Não é gate.
  // Valor observado hoje (lost update): ambos 200 e saldo final 960 em vez de 860 (cada um lê 1000 e grava
  // 900 ou 960; vence o último a gravar, aqui cm2 = 40).
  it.fails('cm1 e cm2 simultâneos: saldo deveria ser 860', async () => {
    const [a, b] = await concurrently(() => pay('cm1'), () => pay('cm2'))
    expect([a.status, b.status]).toEqual([200, 200])
    expect(balance()).toBe(860)
    expectI10(1000)
  })
})

describe('PAY-06: falha do próprio desfazer é distinguível e logada, sem nova tentativa (O-2)', () => {
  it('desfazer do saldo falha: 500 com aviso de possível inconsistência + id, console.error com id, 1 só tentativa', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    fake.failNext('bank_accounts', 'undo-fail', { op: 'update', skip: 1 }) // 0 = débito, 1 = desfazer
    const r = await pay('cm1')
    expect(r.status).toBe(500)
    expect(r.error?.statusMessage).toMatch(/inconsist/i)
    expect(r.error?.statusMessage).toContain('cm1')
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('cm1')
    expect(fake.writes.filter(w => w.table === 'bank_accounts' && w.op === 'update')).toHaveLength(1) // só o débito gravado
    expect(balance()).toBe(900) // permanece debitado (documentado)
    // passos não desfeitos: registro segue reservado como paid, despesa viva, extrato nunca criado
    expect(rec('cm1').status).toBe('paid')
    expect(liveTxs('cm1')).toHaveLength(1)
    expect(statements()).toHaveLength(0)
  })

  it('reversão da reserva falha: mesmo tratamento (1º update = reserva, 2º = reversão)', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    fake.failNext('employee_financial_records', 'undo-fail', { op: 'update', skip: 1 })
    const r = await pay('cm1')
    expect(r.status).toBe(500)
    expect(r.error?.statusMessage).toMatch(/inconsist/i)
    expect(r.error?.statusMessage).toContain('cm1')
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('cm1')
    expect(recWrites().filter(w => w.op === 'update')).toHaveLength(1) // reserva gravada; reversão falhou e não foi repetida
    // passos anteriores do desfazer concluídos; só a reserva ficou sem desfazer
    expect(rec('cm1').status).toBe('paid')
    expect(balance()).toBe(1000)
    expect(liveTxs('cm1')).toHaveLength(0)
    expect(statements()).toHaveLength(0)
  })

  const expectUndoCritical = (r: Awaited<ReturnType<typeof pay>>) => {
    expect(r.status).toBe(500)
    expect(r.error?.statusMessage).toMatch(/inconsist/i)
    expect(r.error?.statusMessage).toContain('Possível inconsistência financeira no registro cm1')
    expect(JSON.stringify(errorSpy.mock.calls)).toContain('cm1')
  }
  const bankUpdates = () => fake.writes.filter(w => w.table === 'bank_accounts' && w.op === 'update')
  const txUpdates = () => fake.writes.filter(w => w.table === 'financial_transactions' && w.op === 'update')
  const recUpdates = () => recWrites().filter(w => w.op === 'update')

  it('desfazer da despesa (soft delete) falha: para ali; extrato apagado e saldo revertido, despesa viva, registro paid', async () => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 }) // confirmação
    fake.failNext('financial_transactions', 'undo-fail', { op: 'update' })
    expectUndoCritical(await pay('cm1'))
    expect(statements()).toHaveLength(0)
    expect(balance()).toBe(1000)
    expect(liveTxs('cm1')).toHaveLength(1)
    expect(txUpdates()).toHaveLength(0) // sem nova tentativa
    expect(rec('cm1').status).toBe('paid')
    expect(recUpdates()).toHaveLength(1) // só a reserva; reversão da reserva não executada
  })

  it('desfazer do extrato (delete) falha: para no 1º passo; extrato, débito, despesa e registro paid permanecem', async () => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 }) // confirmação
    fake.failNext('bank_account_statements', 'undo-fail', { op: 'delete' })
    expectUndoCritical(await pay('cm1'))
    expect(statements()).toHaveLength(1)
    expect(fake.writes.filter(w => w.table === 'bank_account_statements' && w.op === 'delete')).toHaveLength(0)
    expect(balance()).toBe(900)
    expect(bankUpdates()).toHaveLength(1) // só o débito
    expect(liveTxs('cm1')).toHaveLength(1)
    expect(txUpdates()).toHaveLength(0)
    expect(rec('cm1').status).toBe('paid')
    expect(recUpdates()).toHaveLength(1)
  })

  it('revertStatementOnAccount retorna false (conta não encontrada na leitura): para ali; saldo debitado, despesa viva, registro paid', async () => {
    const acc = fake.tables.bank_accounts![0]!
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 }) // confirmação
    const real = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (t: string) => {
      const b = real(t)
      if (t !== 'bank_account_statements') return b
      const del = b.delete.bind(b)
      b.delete = (...a: any[]) => {
        fake.tables.bank_accounts = fake.tables.bank_accounts!.filter(x => x !== acc) // leitura do saldo no desfazer não acha a conta
        return del(...a)
      }
      return b
    }
    expectUndoCritical(await pay('cm1'))
    expect(statements()).toHaveLength(0) // 1º passo do desfazer ok
    expect(acc.current_balance).toBe(900) // reversão não aplicada
    expect(bankUpdates()).toHaveLength(1)
    expect(liveTxs('cm1')).toHaveLength(1)
    expect(txUpdates()).toHaveLength(0)
    expect(rec('cm1').status).toBe('paid')
    expect(recUpdates()).toHaveLength(1)
  })
})

describe('PAY-07: falha da reserva não movimenta nada', () => {
  it('1º update de employee_financial_records falha: 500, nenhuma despesa/saldo/extrato', async () => {
    fake.failNext('employee_financial_records', 'boom', { op: 'update' })
    const r = await pay('cm1')
    expect(r.status).toBe(500)
    expect(fake.writes.filter(w => ['bank_accounts', 'financial_transactions', 'bank_account_statements'].includes(w.table))).toHaveLength(0)
    expect(balance()).toBe(1000)
    expect(rec('cm1').status).toBe('pending')
  })
})

describe('PAY-08: já paga responde 409 amigável', () => {
  it('sequencial: 409 com statusMessage "Esta comissão já está paga.", sem alterar saldo nem despesas', async () => {
    const r = await pay('cm-paid')
    expect(r.status).toBe(409)
    expect(r.error?.statusMessage).toBe(ALREADY_PAID)
    expect(balance()).toBe(1000)
    expect(fake.tables.financial_transactions).toHaveLength(0)
  })
})

describe('PAY-10: validação da conta vem antes da reserva (nenhuma escrita se recusar)', () => {
  it.each([
    ['conta de outra organização', 'cm1', { bankAccountId: 'acc-b' }, 400],
    ['id inexistente', 'nao-existe', {}, 404]
  ] as const)('%s -> %i e zero escritas', async (_l, id, body, status) => {
    expect((await pay(id, body)).status).toBe(status)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm1').status).toBe('pending')
  })

  it('sem conta bancária ativa -> 400 e zero escritas', async () => {
    fake.tables.bank_accounts![0]!.is_active = false
    expect((await pay('cm1')).status).toBe(400)
    expect(fake.writes).toHaveLength(0)
    expect(rec('cm1').status).toBe('pending')
  })
})

describe('PAY-11: toda escrita carrega organization_id (P2-8)', () => {
  const TABLES = ['employee_financial_records', 'bank_accounts', 'financial_transactions', 'bank_account_statements']
  const expectOrgScoped = () => {
    const scoped = fake.writes.filter(w => TABLES.includes(w.table))
    expect(scoped.length).toBeGreaterThan(0)
    for (const w of scoped) {
      if (w.op === 'insert') expect(w.values, `${w.table}:insert`).toMatchObject({ organization_id: 'org-a' })
      else expect(w.filters, `${w.table}:${w.op}`).toContain('organization_id=org-a')
    }
  }

  it('caminho feliz: saldo filtra id E organization_id; demais escritas com org', async () => {
    await pay('cm1')
    const bal = fake.writes.find(w => w.table === 'bank_accounts' && w.op === 'update')!
    expect(bal.filters).toEqual(expect.arrayContaining(['id=acc-a', 'organization_id=org-a']))
    expectOrgScoped()
  })

  it('caminho de falha (reversões, soft delete da despesa, delete do extrato) também com org', async () => {
    // falha na confirmação (2º update de records): exercita delete do extrato, reversão do saldo, soft delete e reversão da reserva
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 })
    expect((await pay('cm1')).status).toBe(500)
    expectOrgScoped()
    expect(fake.writes.some(w => w.table === 'bank_account_statements' && w.op === 'delete')).toBe(true)
  })
})

describe('PAY-12: isolamento entre organizações', () => {
  it('registro de outra org -> 404; conta de outra org -> 400; nada escrito', async () => {
    expect((await pay('cm-b')).status).toBe(404)
    expect((await pay('cm1', { bankAccountId: 'acc-b' })).status).toBe(400)
    expect(fake.writes).toHaveLength(0)
    expect(fake.tables.bank_accounts![1]!.current_balance).toBe(50)
    expect(rec('cm-b').status).toBe('pending')
    expect(rec('cm1').status).toBe('pending')
  })
})

describe('PAY-09b: bônus com service_order_id não gera evento de histórico (só commission)', () => {
  it('paga o bônus e não grava service_order_events', async () => {
    const r = await pay('bn-os')
    expect(r.status).toBe(200)
    expect(rec('bn-os').status).toBe('paid')
    expect(fake.tables.service_order_events).toHaveLength(0)
  })
})

describe('PAY-13: registro excluído (soft delete)', () => {
  it('404 e zero escritas', async () => {
    rec('cm1').deleted_at = '2026-03-01T00:00:00Z'
    expect((await pay('cm1')).status).toBe(404)
    expect(fake.writes).toHaveLength(0)
  })
})
