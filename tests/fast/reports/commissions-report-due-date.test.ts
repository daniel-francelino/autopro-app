// Vigência (due_date) no relatório de Comissões (migration 127; plano docs/architecture/comissoes-data-vigencia-plano.md, V5).
// Camada: handler + RPC de referência em memória (tests/support/report-commissions-reference.ts). "Hoje" fixo em 21/11/2026.
//  - item.due_date = vigência efetiva = COALESCE(due_date, reference_date); due_date_is_stored indica a origem.
//  - dateField 'due' (canônico) e 'generation' (alias legado) filtram e ordenam pela vigência efetiva.
//  - "+45 dias" (pendingOverdue, pendingCompleted.overdue) mede a vigência, não a reference_date.
//  - Exportação CSV: coluna VIGÊNCIA no lugar de REF. PGTO, mesma base.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const NOV = { dateFrom: '2026-11-01', dateTo: '2026-11-30' }
const DEC = { dateFrom: '2026-12-01', dateTo: '2026-12-31' }
const YEAR = { dateFrom: '2026-01-01', dateTo: '2026-12-31' }
const CODES = ['reports.commissions', 'reports.view']
type Row = Record<string, unknown>
const base = { organization_id: 'org-a', deleted_at: null }

const order = (id: string, number: string, entry_date: string, o: Row = {}): Row =>
  ({ id, ...base, number, client_id: 'c1', status: 'completed', entry_date, total_amount: 100, payment_status: 'paid', payment_method: 'pix', items: [], ...o })
const rec = (id: string, o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', deleted_at: null, employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 10, status: 'pending', reference_date: '2026-10-10', created_at: '2026-10-10T12:00:00Z', payment_date: null, ...o })

function seed(orders: Row[], records: Row[]) {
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
    employee_financial_records: records
  })
}

const get = async (query: Row = {}) => {
  const r = await callHandler('server/api/reports/commissions.get.ts', fakeEvent({ cookies, query: { ...NOV, pageSize: 100, ...query } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data
}
const ids = (data: any) => data.items.map((i: any) => i.id).sort()
const orderedIds = (data: any) => data.items.map((i: any) => i.id)
const exportCsv = async (body: Row = {}) => {
  const r = await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...NOV, format: 'csv', ...body } }))
  expect(r.status).toBe(200)
  return Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
}
const csvRows = (csv: string) => csv.split('\n').filter(l => /^"?(Ana|Bruno)"?,/.test(l))

// Hoje = 21/11/2026. "+45": vigência anterior a 07/10/2026 (07/10 são exatamente 45 dias: NÃO conta).
const ORDERS = () => [order('A', '1', '2026-08-01'), order('B', '2', '2026-08-02'), order('C', '3', '2026-11-03'), order('D', '4', '2026-10-07')]
const RECORDS = () => [
  // reference_date antiga (agosto), mas vigência gravada futura (dezembro): NÃO é "+45".
  rec('rNew', { service_order_id: 'A', amount: 10, reference_date: '2026-08-10', due_date: '2026-12-05' }),
  // sem due_date (legado): vigência = reference_date (agosto) -> "+45".
  rec('rLegacy', { service_order_id: 'B', amount: 20, employee_id: 'e2', reference_date: '2026-08-10' }),
  // reference_date recente, vigência gravada antiga (setembro): "+45" pela vigência.
  rec('rOld', { service_order_id: 'C', amount: 40, reference_date: '2026-11-03', due_date: '2026-09-05' }),
  // vigência exatamente 45 dias atrás: NÃO é "+45".
  rec('rEdge', { service_order_id: 'D', amount: 80, reference_date: '2026-10-07', due_date: '2026-10-07' }),
  // bônus: sem due_date, vigência = reference_date.
  rec('bB', { service_order_id: null, record_type: 'bonus', amount: 5, reference_date: '2026-11-30' })
]

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-21T15:00:00Z') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  seed(ORDERS(), RECORDS())
})

describe('VG-01: item devolve a vigência efetiva', () => {
  it('due_date gravada vence; sem due_date cai em reference_date; bônus = reference_date', async () => {
    const d = await get({ dateField: 'due', ...YEAR })
    const by = Object.fromEntries(d.items.map((i: any) => [i.id, i]))
    expect(by.rNew).toMatchObject({ due_date: '2026-12-05', due_date_is_stored: true, reference_date: '2026-08-10' })
    expect(by.rLegacy).toMatchObject({ due_date: '2026-08-10', due_date_is_stored: false })
    expect(by.bB).toMatchObject({ due_date: '2026-11-30', due_date_is_stored: false })
  })
})

describe('VG-02: filtro dateField=due e alias generation', () => {
  it('dezembro traz só quem tem vigência em dezembro (rNew), apesar da reference_date de agosto', async () => {
    expect(ids(await get({ dateField: 'due', ...DEC }))).toEqual(['rNew'])
  })
  it('novembro traz só o bônus (vigência = 30/11)', async () => {
    expect(ids(await get({ dateField: 'due', ...NOV }))).toEqual(['bB'])
  })
  it('\'generation\' (alias legado) devolve exatamente o mesmo que \'due\'', async () => {
    for (const range of [DEC, NOV, YEAR]) {
      const a = await get({ dateField: 'due', ...range })
      const b = await get({ dateField: 'generation', ...range })
      expect(orderedIds(b)).toEqual(orderedIds(a))
      expect(b.summary).toEqual(a.summary)
    }
  })
  it('ordenação por data (sortBy=date) segue a vigência efetiva', async () => {
    const all = { dateField: 'due', ...YEAR, sortBy: 'date' }
    expect(orderedIds(await get({ ...all, sortOrder: 'asc' }))).toEqual(['rLegacy', 'rOld', 'rEdge', 'bB', 'rNew'])
    expect(orderedIds(await get({ ...all, sortOrder: 'desc' }))).toEqual(['rNew', 'bB', 'rEdge', 'rOld', 'rLegacy'])
  })
  it('filtro por entrada não muda por existir due_date (D1 inalterado)', async () => {
    expect(ids(await get({ dateField: 'entry', dateFrom: '2026-08-01', dateTo: '2026-08-31' }))).toEqual(['rLegacy', 'rNew'])
  })
})

describe('VG-03: "+45 dias" por vigência (D11)', () => {
  it('conta pendentes de comissão com vigência há mais de 45 dias; ignora reference_date e bônus', async () => {
    const d = await get({ dateField: 'due', ...YEAR })
    // rLegacy (10/08, fallback) e rOld (05/09 gravada); rNew (vigência futura), rEdge (45 dias exatos) e bônus fora.
    expect(d.summary.pendingOverdue).toEqual({ count: 2, total: 60 })
    expect(d.summary.pendingCompleted.overdue).toEqual({ count: 2, total: 60 })
  })
  it('paga ou cancelada com vigência antiga não conta', async () => {
    seed(ORDERS(), [
      rec('p', { service_order_id: 'A', due_date: '2026-01-05', status: 'paid', payment_date: '2026-11-10T15:00:00Z' }),
      rec('c', { service_order_id: 'A', due_date: '2026-01-05', status: 'cancelled' })
    ])
    const d = await get({ dateField: 'due', ...YEAR })
    expect(d.summary.pendingOverdue).toEqual({ count: 0, total: 0 })
  })
  it('pendingCompleted.overdue só considera OS concluídas; pendingOverdue considera todas', async () => {
    seed([order('A', '1', '2026-08-01', { status: 'in_progress' })], [
      rec('rIP', { service_order_id: 'A', amount: 30, due_date: '2026-09-01' })
    ])
    const d = await get({ dateField: 'due', ...YEAR })
    expect(d.summary.pendingOverdue).toEqual({ count: 1, total: 30 })
    expect(d.summary.pendingCompleted.overdue).toEqual({ count: 0, total: 0 })
  })
})

describe('VG-04: exportação com coluna Vigência', () => {
  it('cabeçalho VIGÊNCIA no lugar de REF. PGTO e valor = vigência efetiva', async () => {
    const csv = await exportCsv({ dateField: 'due', ...YEAR })
    expect(csv).toContain('VIGÊNCIA')
    expect(csv).not.toContain('REF. PGTO')
    const rows = csvRows(csv)
    expect(rows).toHaveLength(4) // bônus sem OS fica fora da exportação (regra existente)
    expect(rows.some(r => r.includes('05/12/2026'))).toBe(true) // rNew: vigência gravada, não a referência de agosto
    expect(rows.some(r => r.includes('10/08/2026'))).toBe(true) // rLegacy: fallback para reference_date
  })
  it('mesma base da tela e alias generation na exportação', async () => {
    expect(csvRows(await exportCsv({ dateField: 'due', ...DEC }))).toHaveLength((await get({ dateField: 'due', ...DEC })).items.length)
    expect(csvRows(await exportCsv({ dateField: 'generation', ...DEC }))).toHaveLength(1)
  })
})

describe('VG-05: normalização do dateField', () => {
  it('\'due\' é aceito; \'generation\' continua aceito; inválido cai em payment', async () => {
    const { normalizeCommissionDateField: n } = await import('../../../server/utils/commission-date-filter')
    expect(['due', 'generation', 'xyz', undefined].map(n)).toEqual(['due', 'generation', 'payment', 'payment'])
  })
})
