// Relatório de comissões: base de data no SERVIDOR + contrato estático do front (abas por visão).
// Cenários DF-xx de docs/testing/comissoes-cenarios-pr6-pr12-pr13.md.
//
// Estado atual (plano docs/architecture/comissoes-duas-visoes-plano.md, Fase 1):
//  - A tela NÃO tem mais o seletor "Filtrar por": a Visão 1 ("Por pagamento", padrão, view=payment) fixa dateField=payment
//    e a Visão 2 ("Por conclusão da OS", view=completion) é uma aba com aviso "em breve" (Fase 5).
//  - O servidor continua aceitando dateField (completion|entry|generation|due|payment) por compatibilidade; valor ausente,
//    inválido, vazio ou array cai em 'payment' (sem 400). Os cenários de entry/generation abaixo caracterizam essa
//    compatibilidade do servidor e saem junto com o código na Fase 6.
//  - 'payment' é HÍBRIDO: pago = payment_date (dia BRT); pendente = conclusão da OS (fallback entrada; bônus: reference_date).
//    Cancelados e pagos legados sem payment_date ficam fora (P6-F1). Sem grupo "pendentes sem data".
//  - 'generation' = reference_date (alias legado de 'due' no servidor; vigência efetiva = due_date ?? reference_date).
//  - KPI, gráfico, itens e exportação geral usam UMA função de filtro em server/utils/commission-date-filter.ts
//    (matchesCommissionDateField / normalizeCommissionDateField).
//  - Rota de exportação do funcionário (employees/[id]/export-commissions.post.ts) FORA DO ESCOPO.
//  - Este arquivo caracteriza payment_date como YYYY-MM-DD; limites de fuso/ISO ficam em tests/fast/commissions/pr15a-payment-date-brt.test.ts.
//  - Ordenação sortBy=date segue o campo escolhido; sem data de pagamento fica por último (desc).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { read } from '../../support/source-scan'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const OCT = { dateFrom: '2026-10-01', dateTo: '2026-10-31' }
const NOV = { dateFrom: '2026-11-01', dateTo: '2026-11-30' }
const CODES = ['reports.commissions', 'reports.view']
type Row = Record<string, unknown>
const base = { organization_id: 'org-a', deleted_at: null }

const order = (id: string, number: string, entry_date: string, o: Row = {}): Row =>
  ({ id, ...base, number, client_id: 'c1', status: 'completed', entry_date, total_amount: 100, payment_status: 'paid', payment_method: 'pix', items: [], ...o })
const rec = (id: string, o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', deleted_at: null, employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 10, status: 'pending', reference_date: '2026-10-10', created_at: '2026-10-10T12:00:00Z', payment_date: null, ...o })

// Fixture comum: OS-A entrada 10/10, comissão paga em 05/11; OS-B entrada 03/11 pendente;
// OS-C entrada 20/10, comissão gerada (reference_date) em 02/11, pendente.
const ORDERS = () => [order('A', '1', '2026-10-10'), order('B', '2', '2026-11-03'), order('C', '3', '2026-10-20')]
const RECORDS = () => [
  rec('rA', { service_order_id: 'A', amount: 100, status: 'paid', payment_date: '2026-11-05' }),
  rec('rB', { service_order_id: 'B', amount: 50, employee_id: 'e2', reference_date: '2026-11-03', created_at: '2026-11-03T12:00:00Z' }),
  rec('rC', { service_order_id: 'C', amount: 20, reference_date: '2026-11-02', created_at: '2026-11-02T12:00:00Z' })
]

function seed(orders: Row[] = ORDERS(), records: Row[] = RECORDS(), extra: Record<string, Row[]> = {}) {
  fake = createFakeSupabase({
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'rel', is_system_role: false, organization_id: 'org-a' }],
    actions: CODES.map((code, i) => ({ id: `act-${i}`, code, deleted_at: null })),
    role_actions: CODES.map((_, i) => ({ role_id: 'r', action_id: `act-${i}`, is_granted: true })),
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    clients: [{ id: 'c1', ...base, name: 'Cliente 1' }],
    employees: [{ id: 'e1', ...base, name: 'Ana' }, { id: 'e2', ...base, name: 'Bruno' }],
    vehicles: [],
    organizations: [{ id: 'org-a', name: 'Org A' }],
    service_orders: orders,
    employee_financial_records: records,
    ...extra
  })
}

const get = async (query: Row = {}) => {
  const r = await callHandler('server/api/reports/commissions.get.ts', fakeEvent({ cookies, query: { ...NOV, pageSize: 100, ...query } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data
}
const ids = (data: any) => data.items.map((i: any) => i.id).sort()
const order_ids = (data: any) => data.items.map((i: any) => i.id)
const sum = (rows: any[], k: string) => rows.reduce((s, e) => s + e[k], 0)
const exportCsv = async (body: Row = {}) => {
  const r = await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...NOV, format: 'csv', ...body } }))
  expect(r.status).toBe(200)
  return Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
}
const csvRows = (csv: string) => csv.split('\n').filter(l => /^"?(Ana|Bruno|Zed)"?,/.test(l))

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  seed()
})

describe('DF-01/02/11: padrão = Pagamento híbrido (decisão do responsável, 2026-11-21; CA-1)', () => {
  it('DF-01: sem dateField, novembro: rA (pago em nov) + rB (pendente, OS concluída em nov); rC (OS de out) fica fora', async () => {
    const d = await get()
    expect(ids(d)).toEqual(['rA', 'rB'])
    expect(d.summary).toMatchObject({ total: 150, paid: 100, pending: 50, count: 2 })
    expect(d.summary.pendingWithoutDate).toBeUndefined()
  })
  it('DF-01b: "A lançar" se aplica em Pagamento e Conclusão (mesma base de conclusão da OS), não em Entrada/Referência', () => {
    expect(read('server/api/reports/commissions.get.ts')).toMatch(/dateField === 'completion' \|\| dateField === 'payment'/)
  })
  it('DF-02: dateField=entry explícito segue disponível (entrada da OS)', async () => {
    expect(ids(await get({ dateField: 'entry' }))).toEqual(['rB'])
  })
  it('DF-11: exportação sem dateField usa Pagamento (2 linhas, igual à tela)', async () => {
    const rows = csvRows(await exportCsv())
    expect(rows).toHaveLength(2)
    expect(rows).toHaveLength((await get()).items.length)
  })
})

describe('CA-3/CA-5: caso de referência (OS concluída em outubro, comissão paga em novembro)', () => {
  beforeEach(() => {
    seed([order('A', '1', '2026-10-05', { completion_date: '2026-10-10' })], [
      rec('rA', { service_order_id: 'A', amount: 100, status: 'paid', payment_date: '2026-11-05', reference_date: '2026-10-10' })
    ])
  })
  it('Pagamento/novembro mostra o valor pago; KPI Pago = 100', async () => {
    const d = await get({ dateField: 'payment', ...NOV })
    expect(ids(d)).toEqual(['rA'])
    expect(d.summary).toMatchObject({ paid: 100, total: 100 })
  })
  it('Conclusão/outubro mostra o valor', async () => {
    expect(ids(await get({ dateField: 'completion', ...OCT }))).toEqual(['rA'])
  })
  it('Pagamento/outubro NÃO mostra o valor pago em novembro', async () => {
    const d = await get({ dateField: 'payment', ...OCT })
    expect(ids(d)).toEqual([])
    expect(d.summary.paid).toBe(0)
  })
  it('Conclusão/novembro NÃO mostra o valor (a OS foi concluída em outubro)', async () => {
    expect(ids(await get({ dateField: 'completion', ...NOV }))).toEqual([])
  })
  it('híbrido: a MESMA comissão ainda pendente aparece em Pagamento/outubro (conclusão) e não em novembro', async () => {
    seed([order('A', '1', '2026-10-05', { completion_date: '2026-10-10' })], [
      rec('rP', { service_order_id: 'A', amount: 100, status: 'pending' })
    ])
    const oct = await get({ dateField: 'payment', ...OCT })
    expect(ids(oct)).toEqual(['rP'])
    expect(oct.summary).toMatchObject({ pending: 100, paid: 0 })
    expect(ids(await get({ dateField: 'payment', ...NOV }))).toEqual([])
  })
  it('CA-6: exportação com o mesmo filtro bate com a tela (Pagamento/nov e Pagamento/out)', async () => {
    expect(csvRows(await exportCsv({ dateField: 'payment', ...NOV }))).toHaveLength(1)
  })
  it('CA-6: bônus pago em novembro não entra no total/KPI Pago (nem no export)', async () => {
    seed([order('A', '1', '2026-10-05', { completion_date: '2026-10-10' })], [
      rec('rA', { service_order_id: 'A', amount: 100, status: 'paid', payment_date: '2026-11-05' }),
      rec('bz', { service_order_id: null, record_type: 'bonus', amount: 500, status: 'paid', payment_date: '2026-11-06' })
    ])
    const d = await get({ dateField: 'payment', ...NOV, recordType: 'all' })
    expect(d.summary).toMatchObject({ paid: 100, total: 100 })
    expect(csvRows(await exportCsv({ dateField: 'payment', ...NOV }))).toHaveLength(1)
  })
})

describe('P6-F1 (híbrido): em payment, pendente usa a conclusão da OS; cancelado e pago sem payment_date saem', () => {
  it('unit + tela', async () => {
    const day = new Date('2026-11-01T00:00:00')
    const nov = { dateFrom: day, dateTo: new Date('2026-11-30T00:00:00') }
    const m = (await import('../../../server/utils/commission-date-filter')).matchesCommissionDateField
    const ordNov = { entry_date: '2026-11-03', status: 'completed' }
    const ordOct = { entry_date: '2026-10-03', status: 'completed' }
    expect(m({ status: 'pending', payment_date: null } as any, ordNov, 'payment', nov)).toBe(true)
    expect(m({ status: 'pending', payment_date: null } as any, ordOct, 'payment', nov)).toBe(false)
    expect(m({ status: 'pending', payment_date: null } as any, null, 'payment', nov)).toBe(false)
    expect(m({ status: 'cancelled', payment_date: null } as any, ordNov, 'payment', nov)).toBe(false)
    expect(m({ status: 'paid', payment_date: null } as any, ordNov, 'payment', nov)).toBe(false)
    seed(ORDERS(), [...RECORDS(), rec('rX', { service_order_id: 'B', status: 'cancelled' }), rec('rY', { service_order_id: 'B', status: 'paid' })])
    expect(ids(await get({ dateField: 'payment' }))).toEqual(['rA', 'rB'])
  })
})

describe('DF-03..05: Pagamento', () => {
  it('DF-03: payment/nov traz a comissão paga em nov (rA) mesmo com entrada em out', async () => {
    expect(ids(await get({ dateField: 'payment' }))).toContain('rA')
  })
  it('DF-04: payment/nov = pago em nov (rA) + pendente de OS concluída em nov (rB); rC (OS de out) fora', async () => {
    expect(ids(await get({ dateField: 'payment' }))).toEqual(['rA', 'rB'])
  })
  it('DF-05: payment/out exclui rA (pago em nov) e rB; traz só o pendente de OS de out (rC)', async () => {
    expect(ids(await get({ dateField: 'payment', ...OCT }))).toEqual(['rC'])
  })
  it('pago com payment_date fora do período é excluído (payment/dez)', async () => {
    expect(ids(await get({ dateField: 'payment', dateFrom: '2026-12-01', dateTo: '2026-12-31' }))).not.toContain('rA')
  })
})

describe('DF-06/07: Geração', () => {
  it('DF-06: generation/nov traz rB e rC (reference_date em nov), não rA', async () => {
    expect(ids(await get({ dateField: 'generation' }))).toEqual(['rB', 'rC'])
  })
  it('DF-06b: generation/out traz só rA', async () => {
    expect(ids(await get({ dateField: 'generation', ...OCT }))).toEqual(['rA'])
  })
  it('DF-07: rC (entrada out, geração nov) aparece só no filtro do respectivo campo', async () => {
    expect(ids(await get({ dateField: 'generation' }))).toContain('rC')
    expect(ids(await get({ dateField: 'entry' }))).not.toContain('rC')
    expect(ids(await get({ dateField: 'entry', ...OCT }))).toContain('rC')
    expect(ids(await get({ dateField: 'generation', ...OCT }))).not.toContain('rC')
  })
})

describe('DF-08: bônus (sem OS) nos 3 campos (decisão proposta)', () => {
  const bonus = (id: string, o: Row = {}) => rec(id, { record_type: 'bonus', service_order_id: null, ...o })
  beforeEach(() => {
    seed(ORDERS(), [
      bonus('b1', { reference_date: '2026-10-15', created_at: '2026-11-10T12:00:00Z' }),
      bonus('b2', { reference_date: '2026-10-15', created_at: '2026-10-15T12:00:00Z', status: 'paid', payment_date: '2026-11-20' })
    ])
  })
  it('entry: reference_date (comportamento atual)', async () => {
    expect(ids(await get({ recordType: 'bonus', dateField: 'entry', ...OCT }))).toEqual(['b1', 'b2'])
    expect(ids(await get({ recordType: 'bonus', dateField: 'entry' }))).toEqual([])
  })
  // DECISÃO FINAL (PR-6): 'generation' usa reference_date para TODOS os registros (única origem; é a data
  // do relatório e a informada na regeração da US-06). Antes o teste assumia created_at para bônus.
  it('generation: reference_date do bônus', async () => {
    expect(ids(await get({ recordType: 'bonus', dateField: 'generation' }))).toEqual([])
    expect(ids(await get({ recordType: 'bonus', dateField: 'generation', ...OCT }))).toEqual(['b1', 'b2'])
  })
  it('payment (híbrido): pago por payment_date; pendente por reference_date', async () => {
    expect(ids(await get({ recordType: 'bonus', dateField: 'payment' }))).toEqual(['b2'])
    expect(ids(await get({ recordType: 'bonus', dateField: 'payment', ...OCT }))).toEqual(['b1'])
  })
})

describe('DF-09: KPI, gráfico e itens sobre o MESMO conjunto', () => {
  it.each(['entry', 'generation', 'payment'])('%s: soma dos itens = KPI = gráfico = totalItems', async (dateField) => {
    const d = await get({ dateField, pageSize: 1 })
    const all = await get({ dateField, pageSize: 100 })
    // BL-24/D8 B: itens "undated_pending" ficam na lista mas fora dos totais do periodo.
    const inPeriod = all.items.filter((i: any) => !i.undated_pending)
    expect(d.pagination.totalItems).toBe(all.items.length)
    expect(d.summary.count).toBe(inPeriod.length)
    expect(sum(inPeriod, 'amount')).toBe(d.summary.total)
    expect(sum(d.charts.byEmployee, 'total')).toBe(d.summary.total)
    expect(sum(d.charts.byEmployee, 'paid')).toBe(d.summary.paid)
    expect(sum(d.charts.byEmployee, 'pending')).toBe(d.summary.pending)
  })
  it('Pagamento híbrido: payment/nov = pago 100 (rA) + pendente 50 (rB, conclusão em nov); sem grupo "sem data"', async () => {
    const d = await get({ dateField: 'payment' })
    expect(d.summary).toMatchObject({ total: 150, paid: 100, pending: 50, count: 2 })
    expect(d.summary.pendingWithoutDate).toBeUndefined()
    const all = await get({ dateField: 'payment', pageSize: 100 })
    expect(all.items.map((i: any) => i.id).sort()).toEqual(['rA', 'rB'])
    expect(all.items.some((i: any) => i.undated_pending)).toBe(false)
  })
})

describe('DF-10: exportação com o mesmo dateField', () => {
  it.each([
    ['payment', 2],
    ['generation', 2],
    ['entry', 1]
  ])('%s: linhas exportadas = itens do relatório (%i)', async (dateField, n) => {
    const screen = await get({ dateField })
    const rows = csvRows(await exportCsv({ dateField }))
    expect(screen.items).toHaveLength(n)
    expect(rows).toHaveLength(screen.items.length)
  })
  it('payment: pendente de OS concluída no período é exportado, igual à tela; sem linha "sem data"', async () => {
    const csv = await exportCsv({ dateField: 'payment' })
    expect(csv).toContain('Bruno')
    expect(csv).not.toContain('Pendente sem data')
  })
})

describe('DF-12: valor inválido cai em payment (padrão; sem 400, sem consulta aberta)', () => {
  it.each(['xyz', '', 'PAYMENT '])('GET dateField=%j == payment', async (dateField) => {
    expect(ids(await get({ dateField }))).toEqual(['rA', 'rB'])
  })
  it('GET array de valores == payment', async () => {
    expect(ids(await get({ dateField: ['entry', 'generation'] }))).toEqual(['rA', 'rB'])
  })
  it('POST export com valor inválido == payment', async () => {
    expect(csvRows(await exportCsv({ dateField: 'xyz' }))).toHaveLength(2)
    expect(csvRows(await exportCsv({ dateField: ['entry'] }))).toHaveLength(2)
  })
})

describe('DF-13: UMA função de filtro compartilhada (nome/assinatura PROPOSTOS)', () => {
  const MOD = '../../../server/utils/commission-date-filter'
  const load = async () => await import(/* @vite-ignore */ MOD) as any

  it('relatório e exportação geral usam o MESMO parse de filtros (server/utils/commission-report-filters), que normaliza dateField', () => {
    for (const f of ['server/api/reports/commissions.get.ts', 'server/api/reports/export-commissions.post.ts']) {
      const src = read(f)
      expect(src, f).toMatch(/from '\.\.\/\.\.\/utils\/commission-report-filters'/)
      expect(src, f).not.toMatch(/new Date\(`\$\{order\??\.entry_date\}/)
    }
    expect(read('server/utils/commission-report-filters.ts')).toMatch(/from '\.\/commission-date-filter'/)
  })
  it('normalizeCommissionDateField: padrão payment, inválidos caem em payment', async () => {
    const { normalizeCommissionDateField: n } = await load()
    expect([undefined, '', 'xyz', ['entry'], null].map(n)).toEqual(['payment', 'payment', 'payment', 'payment', 'payment'])
    expect(['completion', 'entry', 'generation', 'payment'].map(n)).toEqual(['completion', 'entry', 'generation', 'payment'])
  })
  it('matchesCommissionDateField(record, order, field, {dateFrom, dateTo}): matriz por campo, datas nulas', async () => {
    const { matchesCommissionDateField: m } = await load()
    const { parseDateRange } = await import('../../../server/utils/report-helpers')
    const nov = parseDateRange('2026-11-01', '2026-11-30')
    const ord = { entry_date: '2026-10-10' }
    const r = { reference_date: '2026-11-02', created_at: '2026-11-02T12:00:00Z', payment_date: '2026-11-05', status: 'paid', record_type: 'commission' }
    expect(m(r, ord, 'entry', nov)).toBe(false)
    expect(m(r, ord, 'generation', nov)).toBe(true)
    expect(m(r, ord, 'payment', nov)).toBe(true)
    expect(m({ ...r, payment_date: null, status: 'pending' }, ord, 'payment', nov)).toBe(false) // pendente: conclusão/entrada da OS (10/10)
    expect(m({ ...r, payment_date: null, status: 'pending' }, { entry_date: '2026-11-03' }, 'payment', nov)).toBe(true)
    expect(m(r, { entry_date: null }, 'entry', nov)).toBe(false)
  })
})

describe('DF-14/15/16: limites com payment_date YYYY-MM-DD (caracterização; sem fuso/ISO, ver US-14)', () => {
  beforeEach(() => {
    seed(ORDERS(), [
      rec('p1', { status: 'paid', payment_date: '2026-11-01' }),
      rec('p30', { status: 'paid', payment_date: '2026-11-30' }),
      rec('p31', { status: 'paid', payment_date: '2026-10-31' }),
      rec('p121', { status: 'paid', payment_date: '2026-12-01' })
    ])
  })
  it('DF-15: inclusivo em 01/11 e 30/11; exclui 31/10 e 01/12', async () => {
    expect(ids(await get({ dateField: 'payment' }))).toEqual(['p1', 'p30'])
  })
  it('DF-16: só dateFrom = dia único, nos 3 campos', async () => {
    expect(ids(await get({ dateField: 'payment', dateFrom: '2026-11-30', dateTo: undefined }))).toEqual(['p30'])
  })
  it('DF-15 (entry, regressão): entrada em 30/11 incluída, 01/12 excluída', async () => {
    seed([order('A', '1', '2026-11-30'), order('B', '2', '2026-12-01')], [
      rec('rA', { service_order_id: 'A' }), rec('rB', { service_order_id: 'B' })
    ])
    expect(ids(await get({ dateField: 'entry' }))).toEqual(['rA'])
  })
})

describe('DF-17: isolamento por organização nos 3 campos', () => {
  beforeEach(() => {
    seed(
      [...ORDERS(), order('Z', '9', '2026-11-04', { organization_id: 'org-b' })],
      [...RECORDS(), rec('rZ', { organization_id: 'org-b', service_order_id: 'Z', employee_id: 'e9', amount: 777, status: 'paid', payment_date: '2026-11-06', reference_date: '2026-11-04', created_at: '2026-11-04T12:00:00Z' })],
      { employees: [{ id: 'e1', ...base, name: 'Ana' }, { id: 'e2', ...base, name: 'Bruno' }, { id: 'e9', organization_id: 'org-b', deleted_at: null, name: 'Zed' }] }
    )
  })
  it.each(['entry', 'generation', 'payment'])('%s: nada da org-b em itens, KPI, gráfico, export', async (dateField) => {
    const d = await get({ dateField })
    expect(ids(d)).not.toContain('rZ')
    expect(JSON.stringify(d.summary) + JSON.stringify(d.charts)).not.toMatch(/777|Zed/)
    expect(await exportCsv({ dateField })).not.toMatch(/777|Zed/)
  })
})

describe('DF-18: comissão sem OS válida (OS soft-deleted ou service_order_id nulo), decisão proposta', () => {
  beforeEach(() => {
    seed([...ORDERS(), order('D', '4', '2026-11-08', { deleted_at: '2026-11-09T00:00:00Z' })], [
      rec('rDel', { service_order_id: 'D', reference_date: '2026-11-08', created_at: '2026-11-08T12:00:00Z', status: 'paid', payment_date: '2026-11-12' }),
      rec('rNull', { service_order_id: null, created_at: '2026-11-08T12:00:00Z', status: 'paid', payment_date: '2026-11-12', reference_date: '2026-10-01' })
    ])
  })
  it('payment: usa payment_date do registro', async () => {
    expect(ids(await get({ dateField: 'payment' }))).toEqual(['rDel', 'rNull'])
    expect(ids(await get({ dateField: 'payment', ...OCT }))).toEqual([])
  })
  // DECISÃO FINAL (PR-6): 'generation' = reference_date (não created_at). rDel ref 08/11; rNull ref 01/10.
  it('generation: usa reference_date do registro', async () => {
    expect(ids(await get({ dateField: 'generation' }))).toEqual(['rDel'])
    expect(ids(await get({ dateField: 'generation', ...OCT }))).toEqual(['rNull'])
  })
})

describe('DF-20: sortBy=date segue o campo escolhido', () => {
  it('payment desc: pago mais recente, pago antigo, pendente por último', async () => {
    seed([order('A', '1', '2026-11-01'), order('B', '2', '2026-11-10'), order('C', '3', '2026-11-20')], [
      rec('rA', { service_order_id: 'A', status: 'paid', payment_date: '2026-11-20' }),
      rec('rB', { service_order_id: 'B', status: 'paid', payment_date: '2026-11-05' }),
      rec('rP', { service_order_id: 'B' })
    ])
    // pago ordena por payment_date; pendente pela conclusão da OS (B, 10/11) no mesmo eixo de dia
    expect(order_ids(await get({ dateField: 'payment', sortBy: 'date', sortOrder: 'desc' }))).toEqual(['rA', 'rP', 'rB'])
  })
  it('generation desc: ordena por reference_date', async () => {
    seed([order('A', '1', '2026-11-05'), order('B', '2', '2026-11-06'), order('C', '3', '2026-11-07')], [
      rec('rA', { service_order_id: 'A', reference_date: '2026-11-25', created_at: '2026-11-25T12:00:00Z' }),
      rec('rB', { service_order_id: 'B', reference_date: '2026-11-02', created_at: '2026-11-02T12:00:00Z' }),
      rec('rC', { service_order_id: 'C', reference_date: '2026-11-15', created_at: '2026-11-15T12:00:00Z' })
    ])
    expect(order_ids(await get({ dateField: 'generation', sortBy: 'date', sortOrder: 'desc' }))).toEqual(['rA', 'rC', 'rB'])
  })
  it('entry desc (regressão): ordena pela entrada da OS', async () => {
    seed([order('A', '1', '2026-11-05'), order('B', '2', '2026-11-06'), order('C', '3', '2026-11-07')], [
      rec('rA', { service_order_id: 'A', reference_date: '2026-11-25' }),
      rec('rB', { service_order_id: 'B', reference_date: '2026-11-02' }),
      rec('rC', { service_order_id: 'C', reference_date: '2026-11-15' })
    ])
    expect(order_ids(await get({ dateField: 'entry', sortBy: 'date', sortOrder: 'desc' }))).toEqual(['rC', 'rB', 'rA'])
  })
})

describe('DF-19: front (estático; sem browser)', () => {
  const page = () => read('app/pages/app/reports/commissions.vue')
  const filters = () => read('app/components/reports/commissions/CommissionsFilters.vue')
  const stats = () => read('app/components/reports/commissions/CommissionsStats.vue')

  it('página tem abas UTabs variant="link" ligadas a `view` (useReportQueryParam("view", "completion"))', () => {
    const src = page()
    // 3º argumento: { persist: false } — a aba padrão é sempre "Por conclusão da OS" (não lembra a última escolha).
    expect(src).toMatch(/useReportQueryParam(<string>)?\('view', 'completion', \{ persist: false \}\)/)
    expect(src).toMatch(/<UTabs[\s\S]*?v-model="view"[\s\S]*?variant="link"/)
    expect([...src.matchAll(/value: '(payment|completion|custom)' as const/g)].map(m => m[1])).toEqual(['completion', 'payment', 'custom'])
    expect(src).toContain('Por pagamento')
    expect(src).toContain('Por conclusão da OS')
    expect(src).toContain('Personalizado')
  })
  it('view inválido/ausente cai em payment (normalizeCommissionView)', async () => {
    const { normalizeCommissionView: n } = await import('../../../lib/utils/commission-view')
    expect([undefined, null, '', 'xyz', 'PAYMENT', ['completion'], 1].map(n)).toEqual(Array(7).fill('payment'))
    expect(['payment', 'completion', 'custom'].map(n)).toEqual(['payment', 'completion', 'custom'])
    expect(page()).toMatch(/normalizeCommissionView\(viewParam\.value\)/)
  })
  it('aba "Personalizado": mesma lista de "Por pagamento" + base de data e filtros da OS (estático)', () => {
    const src = page()
    const f = filters()
    // Fora do Personalizado a lista volta ao padrão: vigência e sem filtros da OS.
    expect(src).toMatch(/effectiveDateField = computed\(\(\) => isCustom\.value \? customDateField\.value : 'due'\)/)
    expect(src).toMatch(/effectiveOrderStatus = computed\(\(\) => isCustom\.value \? customOrderStatus\.value : NO_VALUES\)/)
    // Chaves de URL próprias (não contaminam "Por pagamento").
    for (const key of ['cuDateField', 'cuOrderStatus', 'cuOsPayment', 'cuOsMethod']) expect(src).toContain(`'${key}'`)
    expect(src).toContain(':advanced="isCustom"')
    expect(src).toContain(':show-search="isCustom"')
    // O filtro avançado só oferece as bases aceitas pelo servidor.
    expect([...f.matchAll(/value: '(due|payment|completion|entry)' \}/g)].map(m => m[1])).toEqual(['due', 'payment', 'completion', 'entry'])
    for (const label of ['Status da OS', 'Pagamento da OS', 'Forma de pagamento da OS', 'Base da data']) expect(f).toContain(label)
  })
  it('aba "Por conclusão da OS" renderiza CommissionsCompletionView (sem "Em breve") e não renderiza a Visão 1', () => {
    const src = page()
    expect(src).toMatch(/<ReportsCommissionsCompletionView\s+v-if="view === 'completion'"\s*\/>/)
    expect(src).toMatch(/<template v-else>\s*<ReportsCommissionsFilters/)
    expect(src).not.toContain('Em breve')
    expect(src).not.toMatch(/<UAlert[^>]*v-if="view === 'completion'"/)
  })
  it('seletor de base da data só existe no Personalizado (v-if advanced); "Por pagamento" segue fixo em vigência', () => {
    expect(filters()).not.toContain('Filtrar por')
    expect(page()).not.toMatch(/Filtrar por/)
    // O seletor só renderiza no modo avançado.
    expect(filters()).toMatch(/<div v-if="props\.advanced"[^>]*>\s*<p[^>]*>\s*Base da data/)
    // Fora do Personalizado o valor efetivo volta a 'due'.
    expect(page()).toMatch(/effectiveDateField = computed\(\(\) => isCustom\.value \? customDateField\.value : 'due'\)/)
    expect(stats()).not.toMatch(/dateField|PAID_BASE_LABELS/)
  })
  it('exportação envia o mesmo dateField efetivo da tela (vigência fora do Personalizado)', () => {
    const src = page()
    const body = src.match(/'\/api\/reports\/export-commissions',[\s\S]*?body: \{[\s\S]*?\n {8}\}/)?.[0] ?? ''
    expect(body).toContain('dateFrom')
    expect(body).toMatch(/dateField: effectiveDateField\.value/)
    expect(body).toMatch(/orderStatusFilters: effectiveOrderStatus\.value/)
  })
  it('lista do relatório usa vigência ("due") por padrão e o dateField da visão quando informado', () => {
    expect(read('app/composables/useCommissionsReportList.ts')).toMatch(/dateField: filters\.dateField\?\.value \|\| 'due'/)
  })
  it('período rotulado "Vigência da comissão"; filtros da OS (status, pagamento, forma) só no modo avançado', () => {
    const src = filters()
    expect(src).toMatch(/dateLabel: 'Vigência da comissão'/)
    expect(src).not.toMatch(/Mais filtros/)
    expect(src).toContain('v-model="commissionStatus"')
    expect(src).toContain('v-model="recordType"')
    // Os filtros da OS ficam dentro do bloco `v-if="props.advanced"` (não aparecem em "Por pagamento").
    const advancedBlock = src.slice(src.indexOf('<!-- Row 3 (avançado)'))
    expect(advancedBlock).toContain('v-if="props.advanced"')
    for (const model of ['orderStatus', 'orderPaymentStatus', 'orderPaymentMethod']) expect(advancedBlock).toContain(`v-model="${model}"`)
    // Fora do Personalizado a lista não recebe filtros da OS.
    const page = read('app/pages/app/reports/commissions.vue')
    expect(page).toMatch(/effectiveOrderPayment = computed\(\(\) => isCustom\.value \? customOrderPayment\.value : NO_VALUES\)/)
    expect(page).toMatch(/effectiveOrderMethod = computed\(\(\) => isCustom\.value \? customOrderMethod\.value : NO_VALUES\)/)
  })
  it('filtros: sem opção Orçamento no status da OS', () => {
    expect(filters()).not.toMatch(/value: 'estimate'/)
  })
  it('cards da Visão 1: Pagas no período, Pendentes a pagar (todos os pendentes pela vigência, D2), Funcionários/média; Total das comissões à esquerda; sem card de vencidas', () => {
    const src = stats()
    expect(src).toContain('label: \'Pagas no período\'')
    expect(src).toContain('label: \'Pendentes a pagar\'')
    expect(src).toContain('label: \'Total das comissões\'')
    expect(src).not.toContain('label: \'Pendentes vencidas\'')
    expect(src.indexOf('label: \'Total das comissões\'')).toBeLessThan(src.indexOf('label: \'Pagas no período\''))
    expect(src).toContain('label: \'Funcionários\'')
    expect(src).not.toMatch(/props.summary.pendingCompleted/)
    expect(src).not.toMatch(/unlaunched|A lançar/)
  })
  it('Fase 3: subtítulo da exportação traz "Visão: Por pagamento" (sem rótulo de campo de data)', () => {
    const src = read('server/api/reports/export-commissions.post.ts')
    expect(src).toMatch(/Visão: \$\{VIEW_LABELS\[view\]\} \| Período: \$\{/)
    expect(src).toMatch(/payment: 'Por pagamento'/)
    expect(src).not.toMatch(/dateFieldLabel/)
  })
  it('useReportDateRange expõe dateField com padrão payment (compartilhado com outros relatórios)', () => {
    expect(read('app/composables/useReportDateRange.ts')).toMatch(/'dateField', 'payment'/)
  })
  it('exportação usa a RPC report_commissions paginada (não lê a organização inteira) e envia view', () => {
    const src = read('server/api/reports/export-commissions.post.ts')
    expect(src).toMatch(/rpc\('report_commissions'/)
    expect(src).not.toMatch(/fetchAllOrganizationRows|matchesCommissionDateField/)
    expect(read('app/pages/app/reports/commissions.vue')).toMatch(/view: view\.value/)
  })
})
