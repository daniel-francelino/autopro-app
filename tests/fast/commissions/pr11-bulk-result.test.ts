// PR-11 (US-15, US-17, D-10): modal de resultado do lote de comissões. Cenários P11-01..P11-21 de
// docs/testing/comissoes-cenarios-pr10-pr11.md. Escritos ANTES do código (red).
//
// API PROPOSTA (a confirmar; nomes são o que o developer deve criar em lib/utils/commission-bulk-result.ts):
//   summarizeCommissionBulkResult(kind: 'pay'|'delete', data, selectedIds?) -> {
//     kind, okCount, okIds[], failedRows[], ineligibleRows[], failedIds[], criticalCount, hasCritical,
//     severity: 'success'|'warning'|'error', incomplete: boolean }
//     row = { id, status, code, text, critical }   (críticas primeiro em failedRows; text = texto pt-BR mapeado)
//   getCommissionBulkCodeText(code, serverMessage?) -> string (nunca lança; nunca "undefined")
//   nextCommissionSelection(selectedIds, summary) -> string[] (remove só okIds; o que não está em results permanece)
//   Pagamento: o item do servidor usa `registroId` (não `id`); a função aceita os dois (D-9).
// DECISÕES PROPOSTAS: D-5 só toast se 100% ok; D-7 não elegíveis em ineligibleRows (mesma tabela na tela, ficam selecionados);
// D-8 texto mapeado, nunca a message técnica; D-10 OSCommissionsCard no escopo.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { ROOT, read } from '../../support/source-scan'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

type Row = Record<string, any>
type Mod = {
  summarizeCommissionBulkResult: (kind: 'pay' | 'delete', data: any, selected?: string[]) => any
  getCommissionBulkCodeText: (code?: string | null, message?: string | null) => string
  nextCommissionSelection: (selected: string[], summary: any) => string[]
}
const load = async (): Promise<Mod> => (await import('../../../lib/utils/commission-bulk-result')) as unknown as Mod

const pay = (results: Row[], extra: Row = {}) => ({
  paidCount: results.filter(r => r.status === 'paid').length,
  failedCount: results.filter(r => r.status === 'failed').length,
  criticalCount: results.filter(r => r.status === 'critical').length,
  ineligibleCount: results.filter(r => r.status === 'ineligible').length,
  results,
  ...extra
})
const del = (results: Row[], extra: Row = {}) => ({
  deletedCount: results.filter(r => r.status === 'deleted').length,
  failedCount: results.filter(r => r.status === 'failed').length,
  criticalCount: results.filter(r => r.status === 'critical').length,
  results,
  ...extra
})
const p = (registroId: string, status: string, code?: string, message?: string) => ({ registroId, status, code, message })
const d = (id: string, status: string, code: string | null = null, message: string | null = null) => ({ id, status, code, message })

describe('P11-01/02: resumo de lote misto', () => {
  it('P11-01 pay: 2 paid + 3 failed -> okCount 2, 3 linhas amigáveis, warning', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', pay([p('a', 'paid'), p('b', 'paid'), p('c', 'failed', 'ALREADY_PAID', 'Já estava pago'),
      p('d', 'failed', 'NOT_FOUND', 'x'), p('e', 'failed', 'STEP_FAILED', 'db boom')]))
    expect(r.okCount).toBe(2)
    expect(r.failedRows).toHaveLength(3)
    expect(r.failedRows.map((x: Row) => x.id)).toEqual(['c', 'd', 'e'])
    expect(r.failedRows.every((x: Row) => typeof x.text === 'string' && x.text.length > 0)).toBe(true)
    expect(r.severity).toBe('warning')
  })

  it('P11-02 delete: 3 deleted + 1 ALREADY_DELETED -> okCount 3, 1 falha', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('delete', del([d('a', 'deleted'), d('b', 'deleted'), d('c', 'deleted'), d('x', 'failed', 'ALREADY_DELETED', 'm')]))
    expect(r.okCount).toBe(3)
    expect(r.failedRows).toHaveLength(1)
    expect(r.failedRows[0].id).toBe('x')
  })
})

describe('P11-03/04: extremos', () => {
  it.each([
    ['pay', () => pay([p('a', 'paid'), p('b', 'paid')])],
    ['delete', () => del([d('a', 'deleted'), d('b', 'deleted')])]
  ] as const)('P11-03 %s 100%% ok: sem falhas, success', async (kind, mk) => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s(kind, mk())
    expect(r.okCount).toBe(2)
    expect(r.failedRows).toEqual([])
    expect(r.severity).toBe('success')
    expect(r.hasCritical).toBe(false)
  })

  it('P11-04 tudo falhou: okCount 0, failedIds = todos, error', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', pay([p('a', 'failed', 'STEP_FAILED', 'x'), p('b', 'failed', 'NOT_FOUND', 'y')]))
    expect(r.okCount).toBe(0)
    expect(r.failedIds).toEqual(['a', 'b'])
    expect(r.severity).toBe('error')
  })
})

describe('P11-05/06: críticas', () => {
  it('P11-05 pay UNDO_FAILED: critical, primeiro, texto de possível inconsistência', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', pay([p('f', 'failed', 'STEP_FAILED', 'x'), p('k', 'critical', 'UNDO_FAILED', 'Falha ao pagar e ao desfazer (saldo). Erro original: boom'), p('ok', 'paid')]))
    expect(r.criticalCount).toBe(1)
    expect(r.hasCritical).toBe(true)
    expect(r.failedRows[0]).toMatchObject({ id: 'k', critical: true })
    expect(r.failedRows[0].text).toMatch(/possível inconsistência/i)
    expect(r.failedRows[0].text).toMatch(/saldo/i)
    expect(r.failedRows[0].text).toMatch(/extrato/i)
    expect(r.failedRows[1]).toMatchObject({ id: 'f', critical: false })
  })

  it('P11-06 delete REVERSAL_FAILED: idem, não conta como excluído', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('delete', del([d('a', 'deleted'), d('k', 'critical', 'REVERSAL_FAILED', 'm')]))
    expect(r.okCount).toBe(1)
    expect(r.criticalCount).toBe(1)
    expect(r.failedRows[0]).toMatchObject({ id: 'k', critical: true })
    expect(r.failedRows[0].text).toMatch(/possível inconsistência/i)
  })
})

describe('P11-07: não elegíveis (D-7)', () => {
  it('listados em ineligibleRows; fora de falhas e de pagos', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', pay([p('a', 'paid'), p('s', 'ineligible', 'INELIGIBLE_TYPE', 'Tipo de registro não suportado para pagamento em massa'),
      p('v', 'ineligible', 'INELIGIBLE_TYPE', 'x'), p('f', 'failed', 'NOT_FOUND', 'x')]))
    expect(r.ineligibleRows.map((x: Row) => x.id)).toEqual(['s', 'v'])
    expect(r.ineligibleRows[0].text.length).toBeGreaterThan(0)
    expect(r.failedRows.map((x: Row) => x.id)).toEqual(['f'])
    expect(r.okCount).toBe(1)
  })
})

describe('P11-08/09/10: mapeamento de códigos (D-8, D-11)', () => {
  const CODES = ['ALREADY_PAID', 'NOT_FOUND', 'STEP_FAILED', 'UNDO_FAILED', 'INELIGIBLE_TYPE', 'ALREADY_DELETED', 'REVERSAL_FAILED']

  it('P11-08 texto pt-BR não vazio e distinto por código; ALREADY_PAID = "já" + "paga"', async () => {
    const { getCommissionBulkCodeText: t } = await load()
    const texts = CODES.map(c => t(c))
    expect(texts.every(x => typeof x === 'string' && x.trim().length > 0)).toBe(true)
    expect(new Set(texts).size).toBe(CODES.length)
    expect(t('ALREADY_PAID')).toBe('Esta comissão já está paga.')
    expect(t('ALREADY_PAID')).toMatch(/já/i)
    expect(t('ALREADY_PAID')).toMatch(/paga/i)
    expect(t('UNDO_FAILED')).toMatch(/possível inconsistência/i)
    expect(t('REVERSAL_FAILED')).toMatch(/possível inconsistência/i)
  })

  it.each([[undefined], [null], [''], ['NOVO_CODIGO']])('P11-09 código %j: usa message do servidor se houver; senão genérico; nunca undefined', async (code) => {
    const { getCommissionBulkCodeText: t } = await load()
    expect(t(code as any, 'Mensagem do servidor')).toBe('Mensagem do servidor')
    const generic = t(code as any, null)
    expect(generic.trim().length).toBeGreaterThan(0)
    expect(generic).not.toMatch(/undefined|null/)
    expect(() => t(code as any)).not.toThrow()
    expect(t(code as any)).not.toMatch(/undefined|null/)
  })

  it('P11-10 detalhe técnico do servidor não vai para a tela', async () => {
    const { getCommissionBulkCodeText: t, summarizeCommissionBulkResult: s } = await load()
    const raw = 'duplicate key value violates unique constraint "pk_xyz" (SQLSTATE 23505)'
    expect(t('STEP_FAILED', raw)).not.toContain('SQLSTATE')
    expect(t('STEP_FAILED', raw)).toBe(t('STEP_FAILED'))
    const r = s('pay', pay([p('a', 'failed', 'STEP_FAILED', raw)]))
    expect(JSON.stringify(r.failedRows)).not.toContain('SQLSTATE')
    const crit = s('pay', pay([p('k', 'critical', 'UNDO_FAILED', `Erro original: ${raw}`)]))
    expect(JSON.stringify(crit.failedRows[0].text)).not.toContain('SQLSTATE')
  })
})

describe('P11-11/12/13/14: seleção, resultado incompleto, contagens', () => {
  it('P11-11 nova seleção = selecionados menos os ok; ausentes de results permanecem', async () => {
    const { summarizeCommissionBulkResult: s, nextCommissionSelection: n } = await load()
    const sel = ['a', 'b', 'c', 'd', 'e']
    const r = s('pay', pay([p('a', 'paid'), p('b', 'paid'), p('c', 'failed', 'NOT_FOUND', 'x'), p('d', 'failed', 'STEP_FAILED', 'x'), p('e', 'failed', 'ALREADY_PAID', 'x')]), sel)
    expect(n(sel, r)).toEqual(['c', 'd', 'e'])
    const partial = s('pay', pay([p('a', 'paid'), p('b', 'paid')]), sel)
    expect(n(sel, partial)).toEqual(['c', 'd', 'e'])
  })

  it.each([
    ['ausente', { paidCount: 2, failedCount: 1, criticalCount: 0, ineligibleCount: 0 }],
    ['vazio', { paidCount: 2, failedCount: 1, criticalCount: 0, ineligibleCount: 0, results: [] }],
    ['parcial', { paidCount: 2, failedCount: 1, criticalCount: 0, ineligibleCount: 0, results: [p('a', 'paid')] }]
  ])('P11-12 results %s: não lança, usa contagens e sinaliza incompleto', async (_l, data) => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', data)
    expect(r.incomplete).toBe(true)
    expect(r.okCount).toBe(2)
    expect(r.severity).toBe('warning')
  })

  it('P11-12 item sem id: ignorado na seleção mas contado', async () => {
    const { summarizeCommissionBulkResult: s, nextCommissionSelection: n } = await load()
    const r = s('pay', pay([{ status: 'paid' }, p('b', 'failed', 'NOT_FOUND', 'x')]))
    expect(r.okCount).toBe(1)
    expect(n(['b'], r)).toEqual(['b'])
  })

  it('P11-13 results[] é a fonte quando contagens divergem', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', pay([p('a', 'paid'), p('b', 'failed', 'NOT_FOUND', 'x')], { paidCount: 9, failedCount: 0 }))
    expect(r.okCount).toBe(1)
    expect(r.failedRows).toHaveLength(1)
  })

  it('P11-14 skippedCount é ignorado (usa ineligibleCount/results)', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const r = s('pay', pay([p('a', 'paid'), p('s', 'ineligible', 'INELIGIBLE_TYPE', 'x')], { skippedCount: 99 }))
    expect(r.ineligibleRows).toHaveLength(1)
    expect(r.okCount).toBe(1)
    expect(JSON.stringify(r)).not.toContain('99')
  })
})

// ---- Contrato com handlers reais (P11-15/16) ----
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const cookies = { 'sb-access-token': 'tok' }
const PAY_FILE = 'server/api/financial/pay-commissions-bulk.post.ts'
const DEL_FILE = 'server/api/reports/commissions/bulk-delete.post.ts'

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'financial.update', deleted_at: null }, { id: 'a2', code: 'financial.delete', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }, { role_id: 'r', action_id: 'a2', is_granted: true }],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [
      { id: 'sc', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftc', transaction_type: 'expense', amount: 60, previous_balance: 1060, balance_after: 1000, description: 'Comissão' }
    ],
    financial_transactions: [
      { id: 'ftc', ...org('org-a'), type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cm-paid', description: 'Comissão' }
    ],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', reference_date: '2026-03-06' },
      { id: 'sal1', ...org('org-a'), employee_id: 'e1', record_type: 'salary', amount: 10, status: 'pending', reference_date: '2026-03-06' },
      { id: 'cm-paid', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', reference_date: '2026-03-07', financial_transaction_id: 'ftc', payment_date: '2026-03-08' }
    ],
    service_orders: [],
    service_order_installments: [],
    service_order_events: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const bulkPay = (registroIds: string[]) => callHandler(PAY_FILE, fakeEvent({ method: 'POST', cookies, body: { registroIds } }))
const bulkDel = (registroIds: string[], reason = 'Duplicidade') => callHandler(DEL_FILE, fakeEvent({ method: 'POST', cookies, body: { registroIds, reason } }))
const data = (r: { body?: unknown }) => (r.body as any).data

describe('P11-15: resposta real dos handlers alimenta o resumo', () => {
  it('pay misto (paid, ineligible, NOT_FOUND): resumo bate; contrato usa registroId aceito (D-9)', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const res = await bulkPay(['cm1', 'sal1', 'nope', 'cm2'])
    expect(res.status).toBe(200)
    const r = s('pay', data(res))
    expect(r.okCount).toBe(2)
    expect(r.okIds).toEqual(['cm1', 'cm2'])
    expect(r.ineligibleRows.map((x: Row) => x.id)).toEqual(['sal1'])
    expect(r.failedRows.map((x: Row) => x.id)).toEqual(['nope'])
    expect(r.failedIds).toContain('nope')
    expect(r.severity).toBe('warning')
  })

  it('delete misto (pendente, pago, NOT_FOUND)', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    const res = await bulkDel(['cm1', 'cm-paid', 'nope'])
    expect(res.status).toBe(200)
    const r = s('delete', data(res))
    expect(r.okCount).toBe(2)
    expect(r.failedRows.map((x: Row) => x.id)).toEqual(['nope'])
    expect(r.severity).toBe('warning')
  })
})

describe('P11-16: críticas reais chegam como critical', () => {
  it('pay: UNDO_FAILED', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    fake.failNext('employee_financial_records', 'boom', { op: 'update', skip: 1 })
    fake.failNext('financial_transactions', 'undo-fail', { op: 'update' })
    const res = await bulkPay(['cm1', 'cm2'])
    expect(data(res).results.find((x: Row) => x.code === 'UNDO_FAILED')).toBeTruthy()
    const r = s('pay', data(res))
    expect(r.criticalCount).toBe(1)
    expect(r.failedRows[0].critical).toBe(true)
    expect(r.failedRows[0].text).toMatch(/possível inconsistência/i)
  })

  it('delete: REVERSAL_FAILED', async () => {
    const { summarizeCommissionBulkResult: s } = await load()
    // estorno: crédito do saldo (1º update) ok, extrato de estorno falha, desfazer o saldo (2º update) falha
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    fake.failNext('bank_accounts', 'undo-fail', { op: 'update', skip: 1 })
    const res = await bulkDel(['cm-paid'])
    const raw = data(res).results[0]
    expect(raw.status).toBe('critical')
    expect(raw.code).toBe('REVERSAL_FAILED')
    const r = s('delete', data(res))
    expect(r.criticalCount).toBe(1)
    expect(r.okCount).toBe(0)
    expect(r.failedRows[0].critical).toBe(true)
  })
})

// ---- Estáticos das telas (P11-17..21) ----
const fnBody = (src: string, name: string) => {
  const start = src.search(new RegExp(`(async )?function ${name}\\b`))
  expect(start, `função ${name} não encontrada`).toBeGreaterThanOrEqual(0)
  const rest = src.slice(start + 10)
  const next = rest.search(/\n(async )?function \w+|\n\/\/ /)
  return src.slice(start, next < 0 ? undefined : start + 10 + next)
}
const catchBlock = (body: string) => body.slice(body.indexOf('catch'))
const PAGE = 'app/pages/app/reports/commissions.vue'
const CARD = 'app/components/service-orders/detail/OSCommissionsCard.vue'
const MODAL = 'app/components/reports/commissions/CommissionsBulkResultModal.vue'
const LIB = 'lib/utils/commission-bulk-result'

describe('P11-17: handleBulkPay', () => {
  const body = () => fnBody(read(PAGE), 'handleBulkPay')
  it('lê a resposta (results/failedCount), usa a função pura e abre o modal', () => {
    const b = body()
    expect(b).toMatch(/(const|let)\s+\w+\s*=\s*await \$fetch/)
    expect(b).toMatch(/summarizeCommissionBulkResult\(\s*'pay'/)
    expect(read(PAGE)).toMatch(/commission-bulk-result/)
    expect(b).toMatch(/(resultOpen|bulkResult\w*)\.value\s*=/)
  })
  it('não mostra "pagas com sucesso" incondicional; seleção via função (só ok sai)', () => {
    const b = body()
    const toastIdx = b.indexOf('Comissões pagas com sucesso')
    if (toastIdx >= 0) expect(b.slice(Math.max(0, toastIdx - 250), toastIdx)).toMatch(/if\s*\(|severity|failedRows|okCount/)
    expect(b).not.toMatch(/selectedIds\.value\s*=\s*selectedIds\.value\.filter\(v => !pendingIds\.includes\(v\)\)/)
    expect(b).toMatch(/nextCommissionSelection\(/)
  })
  it('não lê skippedCount', () => {
    expect(read(PAGE)).not.toContain('skippedCount')
  })
})

describe('P11-18: handleBulkDelete', () => {
  const body = () => fnBody(read(PAGE), 'handleBulkDelete')
  it('usa a função pura e o mesmo modal; seleção via função', () => {
    const b = body()
    expect(b).toMatch(/summarizeCommissionBulkResult\(\s*'delete'/)
    expect(b).toMatch(/(resultOpen|bulkResult\w*)\.value\s*=/)
    expect(b).toMatch(/nextCommissionSelection\(/)
  })
  it('a página usa o componente do modal', () => {
    expect(read(PAGE)).toMatch(/<CommissionsBulkResultModal\b/)
  })
})

describe('P11-19: OSCommissionsCard (D-10)', () => {
  it('trata results[] da resposta, não mostra sucesso incondicional', () => {
    const src = read(CARD)
    const b = fnBody(src, 'confirmPaySingle')
    expect(b).toMatch(/(const|let)\s+\w+\s*=\s*await \$fetch/)
    expect(b).toMatch(/summarizeCommissionBulkResult\(/)
    expect(src).not.toContain('skippedCount')
    // o toast de sucesso só depois de checar o resultado
    const idx = b.indexOf('Comissão paga com sucesso')
    expect(idx).toBeGreaterThan(b.indexOf('summarizeCommissionBulkResult('))
  })
})

describe('P11-20: componente do modal', () => {
  it('existe e segue o contrato da função pura', () => {
    expect(existsSync(join(ROOT, MODAL))).toBe(true)
    const src = read(MODAL)
    expect(src).toMatch(/defineProps/)
    expect(src).toMatch(/summary|result/)
    expect(src).toMatch(/failedRows/)
    expect(src).toMatch(/v-if="[^"]*failedRows[^"]*"/) // tabela só quando houver falhas
    expect(src).toMatch(/critical|hasCritical/)
    expect(src).toMatch(/possível inconsistência|hasCritical/i)
  })
  it('não carrega texto de código solto (usa só o mapeamento); fechar não mexe na seleção', () => {
    const src = read(MODAL)
    for (const c of ['ALREADY_PAID', 'NOT_FOUND', 'STEP_FAILED', 'UNDO_FAILED', 'REVERSAL_FAILED', 'INELIGIBLE_TYPE', 'ALREADY_DELETED']) {
      expect(src).not.toContain(c)
    }
    expect(src).not.toMatch(/selectedIds/)
    expect(src).not.toMatch(/\.message\b/) // nunca a message técnica do servidor
  })
  it('a função pura existe', () => {
    expect(existsSync(join(ROOT, `${LIB}.ts`))).toBe(true)
  })
})

describe('P11-21: catch do lote (guarda, Green hoje e depois)', () => {
  it.each([['handleBulkPay', 'Erro ao pagar comissões'], ['handleBulkDelete', 'Erro ao excluir comissões']])('%s: erro genérico, modal não abre, seleção intacta', (name, msg) => {
    const c = catchBlock(fnBody(read(PAGE), name))
    expect(c).toContain(msg)
    expect(c).not.toMatch(/(resultOpen|bulkResult\w*)\.value\s*=\s*(true|\w+Summary)/)
    expect(c).not.toMatch(/selectedIds/)
    expect(c).not.toMatch(/nextCommissionSelection/)
  })
  it('OSCommissionsCard: catch continua com erro genérico', () => {
    const c = catchBlock(fnBody(read(CARD), 'confirmPaySingle'))
    expect(c).toContain('Erro ao pagar comissão')
  })
})
