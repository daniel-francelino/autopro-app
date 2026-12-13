// PR-15a (US-14 / P1-9 / D-11 / Q-H): payment_date como INSTANTE, dias em America/Sao_Paulo. Código compatível com a coluna
// `date` (hoje) e `timestamptz` (M-2, NÃO faz parte desta etapa). Itens C1..C7 e T0/T1 de
// docs/data-integrity/audits/comissoes-us14-payment-date-impacto.md. Escritos ANTES do código (red).
//
// DECISÕES ADOTADAS (propostas):
//  C1 lib/utils/brazil-time.ts: dayKeyBRT / nowInstantIso / noonBRTIso (testado em tests/fast/utils/brazil-time.test.ts).
//  C2 o filtro por dia compara chaves de dia BRT (string); aceita 'YYYY-MM-DD' (legado) e ISO (Z, +00:00, -03:00).
//  C3 escritores gravam em payment_date o INSTANTE (ISO) e o DIA BRT em due_date / transaction_date / payload do histórico.
//     "hoje" = instante real; dia escolhido (paymentDate / dataPagamento / reference_date) = meio-dia BRT desse dia.
//  C4 exportação formata em BRT fixo.  C5 formatPaymentDate (app/utils/payment-date.ts): só o dia, fuso do navegador
//  (Q-H), aceita 'YYYY-MM-DD' sem deslocar.  C6 o modal deixa de calcular "hoje" em UTC.
//  C7 cada teste de fuso roda com TZ do processo = America/Sao_Paulo e UTC (tests/support/tz.ts).
// Os testes de handler NÃO importam o helper novo (calculam o dia com Intl local): ficam red pelo comportamento, não por import.
// Cenário-chave: relógio em 2026-11-15T21:30-03:00 = 2026-11-16T00:30:00Z (hoje o dia UTC é 16; o dia BRT é 15).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { read } from '../../support/source-scan'
import { PROCESS_TIME_ZONES, useProcessTimeZone } from '../../support/tz'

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

const NOW_ISO = '2026-11-16T00:30:00.000Z' // 21:30 de 15/11 em Brasília
const NOW_DAY_BRT = '2026-11-15'
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

// Dia BRT calculado localmente (independente do código novo e do TZ do processo).
const brtDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
const noonUtcMs = (day: string) => Date.parse(`${day}T15:00:00Z`) // 12:00 BRT (sem DST em 2026)

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'financial.update', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }],
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true }],
    bank_account_statements: [],
    financial_categories: [{ id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true }],
    financial_transactions: [
      { id: 'ftl1', ...org('org-a'), type: 'expense', status: 'pending', amount: 100, due_date: '2026-03-10', bank_account_id: 'acc-a', description: 'Comissão', employee_financial_record_id: 'cm1' },
      { id: 'ftl2', ...org('org-a'), type: 'expense', status: 'pending', amount: 40, due_date: null, bank_account_id: 'acc-a', description: 'Comissão 2', employee_financial_record_id: 'cm2' }
    ],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'bn1', ...org('org-a'), employee_id: 'e1', record_type: 'bonus', amount: 25, status: 'pending', reference_date: '2026-03-06' }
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

const run = (file: string, init: Parameters<typeof fakeEvent>[0]) => callHandler(file, fakeEvent({ method: 'POST', cookies, ...init }))
const payOne = (id: string, body: unknown = {}) => run(PAY_FILE, { params: { id }, body })
const bulk = (registroIds: string[], extra: Row = {}) => run(BULK_FILE, { body: { registroIds, ...extra } })
const entries = (entryIds: string[]) => run(ENTRIES_FILE, { body: { entryIds } })
const rec = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)!
// Última despesa vinculada: o seed já traz `ftl1` (cm1) e `ftl2` (cm2) — a do handler é a inserida depois.
const txOf = (recordId: string) => fake.tables.financial_transactions!.filter(t => t.employee_financial_record_id === recordId && !t.deleted_at).at(-1)!
const stmts = () => fake.tables.bank_account_statements!
const histPaymentDates = () => ((fake.tables.service_order_events ?? []) as Row[]).filter(e => e.event_type === 'commission.paid').map(e => e.payload?.payment_date)

/** payment_date é um instante ISO (não só data) e representa exatamente `expectedMs`. */
function expectInstant(value: unknown, expectedMs: number) {
  expect(String(value)).toMatch(ISO_WITH_ZONE)
  expect(Math.abs(Date.parse(String(value)) - expectedMs)).toBeLessThan(1000)
}

describe.each(PROCESS_TIME_ZONES)('PR-15a escritores [TZ do processo=%s]', (tz) => {
  useProcessTimeZone(tz)
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW_ISO) }) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(() => {
    seed()
    auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  describe('W1/W2 pay.post.ts (T0/T1)', () => {
    it('P15A-01: sem paymentDate (hoje às 21:30 BRT): payment_date = instante real; despesa, extrato e histórico = dia BRT 15/11', async () => {
      expect((await payOne('cm1')).status).toBe(200)
      expectInstant(rec('cm1').payment_date, Date.parse(NOW_ISO))
      expect(txOf('cm1').due_date).toBe(NOW_DAY_BRT)
      expect(stmts()[0]!.transaction_date).toBe(NOW_DAY_BRT)
      expect(histPaymentDates()).toEqual([NOW_DAY_BRT])
    })

    it('P15A-02: dia escolhido (paymentDate YYYY-MM-DD): payment_date = meio-dia BRT desse dia; demais datas = o próprio dia', async () => {
      expect((await payOne('cm1', { paymentDate: '2026-03-20' })).status).toBe(200)
      expectInstant(rec('cm1').payment_date, noonUtcMs('2026-03-20'))
      expect(brtDay(rec('cm1').payment_date)).toBe('2026-03-20')
      expect(txOf('cm1').due_date).toBe('2026-03-20')
      expect(stmts()[0]!.transaction_date).toBe('2026-03-20')
      expect(histPaymentDates()).toEqual(['2026-03-20'])
    })

    it('P15A-03 (F-5): paymentDate inválido => 400 sem escrita (antes caía em "agora")', async () => {
      expect((await payOne('cm1', { paymentDate: 'não-é-data' })).status).toBe(400)
      expect(rec('cm1').status).toBe('pending')
    })

    it('P15A-04 (OD-2): paymentDate já em ISO (instante) usa o dia BRT do instante, não o dia UTC', async () => {
      expect((await payOne('cm1', { paymentDate: '2026-11-16T00:30:00.000Z' })).status).toBe(200)
      expect(txOf('cm1').due_date).toBe('2026-11-15')
      expect(stmts()[0]!.transaction_date).toBe('2026-11-15')
      expect(brtDay(rec('cm1').payment_date)).toBe('2026-11-15')
    })

    it('P15A-05: bônus (sem OS) segue a mesma regra e não gera histórico de OS', async () => {
      expect((await payOne('bn1')).status).toBe(200)
      expectInstant(rec('bn1').payment_date, Date.parse(NOW_ISO))
      expect(txOf('bn1').due_date).toBe(NOW_DAY_BRT)
      expect(histPaymentDates()).toEqual([])
    })

    it('P15A-06: falha de etapa continua restaurando payment_date nulo (sem regressão)', async () => {
      fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
      expect((await payOne('cm1')).status).toBe(500)
      expect(rec('cm1').payment_date ?? null).toBeNull()
      expect(rec('cm1').status).toBe('pending')
    })
  })

  describe('W4/W5 pay-commissions-bulk.post.ts (T0/T1)', () => {
    it('P15A-10: dateStrategy=today: payment_date = instante; despesa/extrato/histórico = dia BRT 15/11 (comissão e bônus)', async () => {
      expect((await bulk(['cm1', 'bn1'])).status).toBe(200)
      for (const id of ['cm1', 'bn1']) {
        expectInstant(rec(id).payment_date, Date.parse(NOW_ISO))
        expect(txOf(id).due_date).toBe(NOW_DAY_BRT)
      }
      expect(stmts().map(s => s.transaction_date)).toEqual([NOW_DAY_BRT, NOW_DAY_BRT])
      expect(histPaymentDates()).toEqual([NOW_DAY_BRT])
    })

    it('P15A-11: dateStrategy=reference_date: payment_date = meio-dia BRT do reference_date; demais = o próprio dia', async () => {
      expect((await bulk(['cm1', 'bn1'], { dateStrategy: 'reference_date' })).status).toBe(200)
      expectInstant(rec('cm1').payment_date, noonUtcMs('2026-03-05'))
      expectInstant(rec('bn1').payment_date, noonUtcMs('2026-03-06'))
      expect(txOf('cm1').due_date).toBe('2026-03-05')
      expect(txOf('bn1').due_date).toBe('2026-03-06')
      expect(stmts().map(s => s.transaction_date)).toEqual(['2026-03-05', '2026-03-06'])
      expect(histPaymentDates()).toEqual(['2026-03-05'])
    })

    it('P15A-12: dataPagamento YYYY-MM-DD (estratégia today) vira meio-dia BRT desse dia', async () => {
      expect((await bulk(['cm1'], { dataPagamento: '2026-03-20' })).status).toBe(200)
      expectInstant(rec('cm1').payment_date, noonUtcMs('2026-03-20'))
      expect(txOf('cm1').due_date).toBe('2026-03-20')
      expect(histPaymentDates()).toEqual(['2026-03-20'])
    })

    it.each([
      ['legado YYYY-MM-DD', '2026-02-01'],
      ['ISO timestamptz (+00:00)', '2026-02-01T15:00:00+00:00']
    ])('P15A-13 (BLK-14): falha de etapa restaura o payment_date ORIGINAL (%s) sem reformatar', async (_l, original) => {
      rec('cm1').payment_date = original
      fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
      await bulk(['cm1'])
      expect(rec('cm1')).toMatchObject({ status: 'pending', payment_date: original })
    })
  })

  describe('W7/W8 pay-entries-bulk.post.ts (despesa vinculada)', () => {
    it('P15A-20: sincroniza o registro com instante real; histórico com dia BRT 15/11', async () => {
      expect((await entries(['ftl1'])).status).toBe(200)
      expect(rec('cm1').status).toBe('paid')
      expectInstant(rec('cm1').payment_date, Date.parse(NOW_ISO))
      expect(histPaymentDates()).toEqual([NOW_DAY_BRT])
    })

    it('P15A-21 (DA-4): extrato de lançamento sem due_date usa o dia BRT (não o dia UTC)', async () => {
      expect((await entries(['ftl2'])).status).toBe(200)
      expect(stmts()[0]!.transaction_date).toBe(NOW_DAY_BRT)
    })

    // BL-57 (L4): este teste fixava o defeito (extrato com o vencimento em vez do dia do pagamento). Agora o extrato
    // usa o dia efetivo (hoje BRT) e due_date segue intacto como data de caixa/vencimento.
    it('P15A-22 (BL-57): extrato usa o dia efetivo do pagamento; due_date do lançamento não muda', async () => {
      expect((await entries(['ftl1'])).status).toBe(200)
      expect(stmts()[0]!.transaction_date).toBe(NOW_DAY_BRT)
      expect(fake.tables.financial_transactions!.find(t => t.id === 'ftl1')!.due_date).toBe('2026-03-10')
    })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// R1/R4: filtro por dia (payment) e exportação, pelos handlers reais.
const FCODES = ['reports.commissions', 'reports.view']
const fbase = { organization_id: 'org-a', deleted_at: null }
const forder = (id: string): Row => ({ id, ...fbase, number: '1', client_id: 'c1', status: 'completed', entry_date: '2026-10-10', total_amount: 100, payment_status: 'paid', payment_method: 'pix', items: [] })
const frec = (id: string, payment_date: string | null, o: Row = {}): Row =>
  ({ id, ...fbase, employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 10, status: 'paid', reference_date: '2026-10-10', created_at: '2026-10-10T12:00:00Z', payment_date, ...o })

function seedFilter(records: Row[]) {
  fake = createFakeSupabase({
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'rel', is_system_role: false, organization_id: 'org-a' }],
    actions: FCODES.map((code, i) => ({ id: `act-${i}`, code, deleted_at: null })),
    role_actions: FCODES.map((_, i) => ({ role_id: 'r', action_id: `act-${i}`, is_granted: true })),
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    clients: [{ id: 'c1', ...fbase, name: 'Cliente 1' }],
    employees: [{ id: 'e1', ...fbase, name: 'Ana' }],
    vehicles: [],
    organizations: [{ id: 'org-a', name: 'Org A' }],
    service_orders: [forder('A')],
    employee_financial_records: records
  })
}
const listIds = async (from: string, to: string) => {
  const r = await callHandler('server/api/reports/commissions.get.ts', fakeEvent({ cookies, query: { dateFrom: from, dateTo: to, dateField: 'payment', pageSize: 100 } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data.items.map((i: any) => i.id).sort() as string[]
}
const exportCsv = async (from: string, to: string) => {
  const r = await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { dateFrom: from, dateTo: to, dateField: 'payment', format: 'csv' } }))
  expect(r.status, JSON.stringify(r.error?.message ?? r.error)).toBe(200)
  return Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
}

describe.each(PROCESS_TIME_ZONES)('PR-15a leitura: filtro por dia e exportação [TZ do processo=%s]', (tz) => {
  useProcessTimeZone(tz)
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T15:00:00Z') }) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(() => {
    auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  })

  describe('R1 filtro dateField=payment (C2)', () => {
    it('P15A-30: 21:30 BRT de 15/11 gravado como 2026-11-16T00:30:00+00:00 pertence a 15/11 e NÃO a 16/11', async () => {
      seedFilter([frec('r1', '2026-11-16T00:30:00+00:00')])
      expect(await listIds('2026-11-15', '2026-11-15')).toEqual(['r1'])
      expect(await listIds('2026-11-16', '2026-11-16')).toEqual([])
    })

    it.each([
      ['Z', '2026-11-16T00:30:00Z'],
      ['+00:00', '2026-11-16T00:30:00+00:00'],
      ['-03:00', '2026-11-15T21:30:00-03:00'],
      ['microssegundos', '2026-11-16T00:30:00.123456+00:00']
    ])('P15A-31: o mesmo instante em formato %s cai no mesmo dia BRT (15/11)', async (_l, value) => {
      seedFilter([frec('r1', value)])
      expect(await listIds('2026-11-15', '2026-11-15')).toEqual(['r1'])
      expect(await listIds('2026-11-14', '2026-11-14')).toEqual([])
      expect(await listIds('2026-11-16', '2026-11-16')).toEqual([])
    })

    it('P15A-32: limites do dia BRT: 03:00:00.000Z abre o dia 15; 02:59:59.999Z do dia 16 ainda é 15; 03:00Z do 16 é 16', async () => {
      seedFilter([
        frec('abre15', '2026-11-15T03:00:00.000Z'),
        frec('antes15', '2026-11-15T02:59:59.999Z'),
        frec('fecha15', '2026-11-16T02:59:59.999Z'),
        frec('abre16', '2026-11-16T03:00:00.000Z')
      ])
      expect(await listIds('2026-11-15', '2026-11-15')).toEqual(['abre15', 'fecha15'])
      expect(await listIds('2026-11-14', '2026-11-14')).toEqual(['antes15'])
      expect(await listIds('2026-11-16', '2026-11-16')).toEqual(['abre16'])
    })

    it('P15A-33: 21:30 BRT de 31/10 (01/11 00:30Z) pertence a outubro, não a novembro', async () => {
      seedFilter([frec('r1', '2026-11-01T00:30:00Z')])
      expect(await listIds('2026-10-01', '2026-10-31')).toEqual(['r1'])
      expect(await listIds('2026-11-01', '2026-11-30')).toEqual([])
    })

    it('P15A-34: YYYY-MM-DD legado continua sendo o próprio dia (sem deslocar), misturado com ISO', async () => {
      seedFilter([frec('legado', '2026-11-15'), frec('novo', '2026-11-15T18:00:00-03:00'), frec('fora', '2026-11-14')])
      expect(await listIds('2026-11-15', '2026-11-15')).toEqual(['legado', 'novo'])
    })

    it('P15A-35: pendente sem payment_date segue a conclusão da OS (híbrido, 2026-11-21): fora do dia do pagamento, dentro do dia da OS', async () => {
      seedFilter([frec('pend', null, { status: 'pending' }), frec('r1', '2026-11-16T00:30:00Z')])
      expect(await listIds('2026-11-16', '2026-11-16')).toEqual([])
      expect(await listIds('2026-11-15', '2026-11-15')).toEqual(['r1'])
      expect(await listIds('2026-10-10', '2026-10-10')).toEqual(['pend'])
    })
  })

  describe('R4 exportação em BRT fixo (C4 / DA-2)', () => {
    it('P15A-40: exportação filtra e exibe o dia BRT (15/11), nunca o dia UTC (16/11)', async () => {
      seedFilter([frec('r1', '2026-11-16T00:30:00+00:00')])
      const csv = await exportCsv('2026-11-15', '2026-11-15')
      expect(csv).toContain('Ana')
      expect(csv).toContain('15/11/2026')
      expect(csv).not.toContain('16/11/2026')
    })

    it('P15A-42: formatação isolada do filtro (período amplo): a coluna de pagamento sai em BRT (15/11), não no fuso do processo', async () => {
      seedFilter([frec('r1', '2026-11-16T00:30:00+00:00')])
      const csv = await exportCsv('2026-11-01', '2026-11-30')
      expect(csv).toContain('15/11/2026')
      expect(csv).not.toContain('16/11/2026')
    })

    it('P15A-43 (A1): "Gerado em" do export sai em BRT (00:30Z de 16/11 = 15/11 21:30) em qualquer TZ do processo', async () => {
      vi.setSystemTime(new Date('2026-11-16T00:30:00Z'))
      seedFilter([frec('r1', '2026-11-16T00:30:00+00:00')])
      const csv = await exportCsv('2026-11-15', '2026-11-15')
      expect(csv).toMatch(/Gerado em: 15\/11\/2026,? 21:30/)
      vi.setSystemTime(new Date('2026-11-20T15:00:00Z'))
    })

    it('P15A-41: formatOptionalDate (report-helpers) formata em BRT independentemente do TZ do processo; legado intacto', async () => {
      const { formatOptionalDate } = await import('../../../server/utils/report-helpers')
      expect(formatOptionalDate('2026-11-16T00:30:00+00:00')).toBe('15/11/2026')
      expect(formatOptionalDate('2026-11-15T02:30:00Z')).toBe('14/11/2026')
      expect(formatOptionalDate('2026-11-15')).toBe('15/11/2026')
      expect(formatOptionalDate(null)).toBe('-')
    })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// R11: defesa no histórico da OS (OD-3). Handlers devem passar a chave de dia BRT; se passar ISO, o snapshot não pode virar dia UTC.
describe('R11 snapshotDate (os-history/events.ts)', () => {
  it('P15A-50 (OD-3): ISO 2026-11-16T00:30:00+00:00 vira o dia BRT 2026-11-15 (hoje: prefixo UTC 2026-11-16)', async () => {
    const { snapshotDate } = await import('../../../server/utils/os-history/events')
    expect(snapshotDate('2026-11-16T00:30:00+00:00')).toBe('2026-11-15')
  })
  it('P15A-51: YYYY-MM-DD e inválidos preservados (guarda de regressão)', async () => {
    const { snapshotDate } = await import('../../../server/utils/os-history/events')
    expect(snapshotDate('2026-11-13')).toBe('2026-11-13')
    expect(snapshotDate('2026-02-31')).toBeNull()
    expect(snapshotDate(null)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// C5: formatador do front (só a coluna payment_date). Sem split('-') ingênuo; só o dia (DA-1); fuso do navegador (Q-H).
describe.each(PROCESS_TIME_ZONES)('PR-15a front: formatPaymentDate [TZ do processo = fuso do navegador = %s]', (tz) => {
  useProcessTimeZone(tz)
  const load = async () => (await import('../../../app/utils/payment-date')) as unknown as { formatPaymentDate: (v: string | null | undefined) => string }

  it('P15A-60: YYYY-MM-DD legado -> dd/mm/aaaa sem deslocar, em qualquer fuso', async () => {
    expect((await load()).formatPaymentDate('2026-11-15')).toBe('15/11/2026')
  })
  it('P15A-61 (A1): instante ISO -> só o dia em Brasília, independente do fuso do navegador (21:30 BRT = 15/11 em qualquer TZ)', async () => {
    expect((await load()).formatPaymentDate('2026-11-16T00:30:00+00:00')).toBe('15/11/2026')
    expect((await load()).formatPaymentDate('2026-11-16T02:59:59.999Z')).toBe('15/11/2026')
    expect((await load()).formatPaymentDate('2026-11-16T03:00:00Z')).toBe('16/11/2026')
  })
  it('P15A-61b (A1): inválido -> "—"', async () => {
    expect((await load()).formatPaymentDate('lixo')).toBe('—')
  })
  it('P15A-62: meio-dia BRT (valor migrado, DA-1) mostra o dia certo e nunca a hora', async () => {
    const out = (await load()).formatPaymentDate('2026-03-20T15:00:00+00:00')
    expect(out).toBe('20/03/2026')
    expect(out).not.toMatch(/\d{2}:\d{2}/)
  })
  it.each([[null], [undefined], ['']])('P15A-63: vazio (%j) -> "—"', async (v) => {
    expect((await load()).formatPaymentDate(v as any)).toBe('—')
  })
  it('P15A-64: nunca devolve lixo como "15T15:00:00+00:00/11/2026"', async () => {
    const out = (await load()).formatPaymentDate('2026-11-15T15:00:00+00:00')
    expect(out).toMatch(/^\d{2}\/\d{2}\/\d{4}$/)
  })
})

describe('PR-15a front: uso nos 4 pontos e no modal (varredura de fonte; sem montar componente)', () => {
  it.each([
    ['app/pages/app/reports/commissions.vue', /formatPaymentDate\(\s*rowItem\(row\)\.payment_date/],
    ['app/components/reports/commissions/CommissionsDetailSlideover.vue', /formatPaymentDate\(props\.data\.paymentDate\)/],
    ['app/components/reports/commissions/CommissionsDetailSlideover.vue', /formatPaymentDate\(item\.paymentDate\)/],
    ['app/pages/app/financial/bonuses/[id].vue', /formatPaymentDate\(record\.paymentDate\)/],
    ['app/components/service-orders/detail/OSCommissionsCard.vue', /formatPaymentDate\(commission\.payment_date\)/]
  ])('P15A-70: %s exibe payment_date com formatPaymentDate', (file, re) => {
    expect(read(file)).toMatch(re)
  })

  it('P15A-71: nenhum dos 4 pontos ainda passa payment_date pelo formatDate com split(-)', () => {
    expect(read('app/pages/app/reports/commissions.vue')).not.toMatch(/formatDate\(\s*rowItem\(row\)\.payment_date/)
    expect(read('app/components/reports/commissions/CommissionsDetailSlideover.vue')).not.toMatch(/formatDate\((props\.data|item)\.paymentDate\)/)
    expect(read('app/pages/app/financial/bonuses/[id].vue')).not.toMatch(/formatDate\(record\.paymentDate\)/)
    expect(read('app/components/service-orders/detail/OSCommissionsCard.vue')).not.toMatch(/formatDate\(commission\.payment_date\)/)
  })

  it('P15A-72: formatDate genérico de utils/service-orders NÃO muda (parcelas e outras datas date); guarda de regressão', async () => {
    const { formatDate } = await import('../../../app/utils/service-orders')
    expect(formatDate('2026-03-20')).toBe('20/03/2026')
    expect(formatDate(null)).toBe('—')
  })

  it('P15A-73 (C6): o modal de pagamento não calcula "hoje" em UTC (toISOString().split) nem o reenvia como data', () => {
    const src = read('app/components/reports/commissions/CommissionsPayConfirmModal.vue')
    expect(src).not.toMatch(/toISOString\(\)\s*\.split\(/)
    expect(src).not.toMatch(/\btodayIso\b/)
  })

  it('P15A-74 (C6): o rótulo "hoje" do modal usa o dia BRT (helper brazil-time)', () => {
    expect(read('app/components/reports/commissions/CommissionsPayConfirmModal.vue')).toMatch(/brazil-time|dayKeyBRT/)
  })
})
