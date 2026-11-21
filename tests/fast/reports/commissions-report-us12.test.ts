// PR-7 (US-12 + filtro de soft-delete) do relatório de comissões. Cenários P7-01..P7-14 de
// docs/testing/comissoes-cenarios-pr7-pr4-pr5.md. Testes RED escritos antes da correção.
//
// DECISÕES ADOTADAS COMO PROPOSTA (a confirmar pelo dono do produto):
//  - D-1/D-2/D-3: o gráfico por funcionário usa a MESMA definição do KPI (só record_type='commission',
//    sem registros com deleted_at). O KPI é a fonte da verdade. Valores arredondados a 2 casas no servidor,
//    na SOMA final (não por parcela).
//  - D-4: o servidor aceita os dois tokens de "Sem pagamento" (no_payment_method e no_payment) e acha OS
//    com payment_method null, '' ou 'no_payment'.
//  - O relatório (e a exportação) ignoram employee_financial_records com deleted_at.
//  - Valores reais de service_orders.payment_method (migration 20240101000018): pix, cash, credit_card,
//    debit_card, check, bank_slip (Boleto), transfer, no_payment. NÃO existe 'boleto' nem 'bank_transfer'.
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
const range = { dateFrom: '2026-03-01', dateTo: '2026-03-31' }
const CODES = ['reports.commissions', 'reports.view']
type Row = Record<string, unknown>
const base = { organization_id: 'org-a', deleted_at: null }
const DELETED = '2026-03-20T10:00:00Z'

const order = (id: string, number: string, payment_method: unknown, o: Row = {}): Row =>
  ({ id, ...base, number, client_id: 'c1', status: 'completed', entry_date: '2026-03-05', total_amount: 100, payment_status: 'paid', payment_method, items: [], ...o })
const rec = (id: string, o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 10, status: 'pending', reference_date: '2026-03-05', ...o })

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
  const r = await callHandler('server/api/reports/commissions.get.ts', fakeEvent({ cookies, query: { ...range, pageSize: 100, dateField: 'completion', ...query } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data
}
const ids = (data: any) => data.items.map((i: any) => i.id).sort()
const sum = (rows: any[], k: string) => rows.reduce((s, e) => s + e[k], 0)

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('P7-01..03: registros com deleted_at não entram no relatório', () => {
  it('P7-01: comissão pendente excluída (50) some de items, KPI, gráfico e distribuição', async () => {
    seed([order('A', '1', 'pix')], [
      rec('r1', { amount: 100, status: 'paid' }),
      rec('rX', { amount: 50, status: 'pending', employee_id: 'e2', deleted_at: DELETED })
    ])
    const d = await get()
    expect(ids(d)).toEqual(['r1'])
    expect(d.summary).toMatchObject({ total: 100, paid: 100, pending: 0, count: 1 })
    expect(d.charts.byEmployee.map((e: any) => e.name)).toEqual(['Ana'])
    expect(sum(d.charts.byEmployee, 'total')).toBe(100)
    expect(d.charts.statusDistribution.find((s: any) => s.name === 'Pendentes').value).toBe(0)
  })

  it('P7-02: registro pago estornado (soft delete) + comissão regerada: total da OS = 100, não 200', async () => {
    seed([order('A', '1', 'pix')], [
      rec('rOld', { amount: 100, status: 'paid', deleted_at: DELETED, deletion_source: 'employee_financial_records.paid_reversal' }),
      rec('rNew', { amount: 100, status: 'pending' })
    ])
    const d = await get()
    expect(ids(d)).toEqual(['rNew'])
    expect(d.summary).toMatchObject({ total: 100, paid: 0, pending: 100, count: 1 })
  })

  it.each(['bonus', 'all'])('P7-03: bônus excluído (500) não aparece em items, gráfico nem contagem (recordType=%s)', async (recordType) => {
    seed([order('A', '1', 'pix')], [
      rec('b1', { record_type: 'bonus', service_order_id: null, amount: 25, status: 'pending', reference_date: '2026-03-31' }),
      rec('bX', { record_type: 'bonus', service_order_id: null, amount: 500, status: 'pending', reference_date: '2026-03-31', deleted_at: DELETED })
    ])
    const d = await get({ recordType })
    expect(ids(d)).toEqual(['b1'])
    expect(d.summary.count).toBe(1)
    expect(d.charts.byEmployee.every((e: any) => e.total < 500)).toBe(true)
    expect(JSON.stringify(d.charts)).not.toMatch(/500|525/)
  })
})

describe('P7-04/05: gráfico = KPI (D-1/D-2/D-3 propostas)', () => {
  it('P7-04: com recordType=all, soma do gráfico por funcionário == KPI (total, pago, pendente), exato', async () => {
    seed([order('A', '1', 'pix'), order('B', '2', 'pix', { entry_date: '2026-03-12' })], [
      rec('r1', { amount: 100, status: 'paid' }),
      rec('r2', { amount: 30, status: 'pending', employee_id: 'e2', service_order_id: 'B' }),
      rec('r5', { amount: 25, status: 'cancelled', employee_id: 'e2', service_order_id: 'B' }),
      rec('r4', { record_type: 'bonus', service_order_id: null, amount: 40, status: 'pending', reference_date: '2026-03-31' })
    ])
    const { charts, summary } = await get({ recordType: 'all' })
    // COM-12 / D8: total = pago + pendente; a cancelada (25) fica fora
    expect(summary).toMatchObject({ total: 130, paid: 100, pending: 30 })
    expect(sum(charts.byEmployee, 'total')).toBe(summary.total)
    expect(sum(charts.byEmployee, 'paid')).toBe(summary.paid)
    expect(sum(charts.byEmployee, 'pending')).toBe(summary.pending)
  })

  it('A3 (COM-12/D8): cancelada fora do total do KPI e do gráfico; filtro status=cancelled mostra total 0', async () => {
    seed([order('A', '1', 'pix')], [
      rec('p', { amount: 100, status: 'paid' }),
      rec('n', { amount: 30, status: 'pending' }),
      rec('c', { amount: 25, status: 'cancelled' })
    ])
    const d = await get()
    expect(d.summary).toMatchObject({ total: 130, paid: 100, pending: 30, totalCommissions: 130 })
    expect(d.summary.total).toBe(d.summary.paid + d.summary.pending)
    expect(d.charts.byEmployee[0]).toMatchObject({ total: 130, paid: 100, pending: 30 })
    const c = await get({ status: 'cancelled' })
    expect(c.summary).toMatchObject({ total: 0, paid: 0, pending: 0 })
  })

  it('A3 (D8): export soma só pago + pendente, igual à tela', async () => {
    seed([order('A', '1', 'pix')], [
      rec('p', { amount: 100, status: 'paid' }),
      rec('n', { amount: 30, status: 'pending' }),
      rec('c', { amount: 25, status: 'cancelled' })
    ])
    const r = await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...range, format: 'csv', dateField: 'completion' } }))
    expect(r.status).toBe(200)
    const csv = Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
    expect(csv).toMatch(/Total da Comiss.o.*130,00/)
    expect(csv).not.toMatch(/Total da Comiss.o.*155,00/)
  })

  it('P7-05: valores monetários com no máximo 2 casas, mesmo helper no KPI e no gráfico (0.1+0.2 = 0.3; 10.004+10.004 = 20.01 por soma final)', async () => {
    seed([order('A', '1', 'pix')], [
      rec('p1', { amount: 0.1, status: 'paid' }),
      rec('p2', { amount: 0.2, status: 'paid' }),
      rec('q1', { amount: 10.004, status: 'pending' }),
      rec('q2', { amount: 10.004, status: 'pending' })
    ])
    const { charts, summary } = await get()
    expect(summary).toMatchObject({ paid: 0.3, pending: 20.01, total: 20.31 })
    expect(charts.byEmployee).toHaveLength(1)
    expect(charts.byEmployee[0]).toMatchObject({ paid: 0.3, pending: 20.01, total: 20.31 })
    expect(charts.statusDistribution.map((s: any) => s.value)).toEqual([0.3, 20.01])
  })
})

describe('P7-06..08: filtro de forma de pagamento (D-4 proposta)', () => {
  const orders = () => [
    order('X', '101', null), order('Y', '102', ''), order('N', '103', 'no_payment'), order('Z', '104', 'pix'),
    order('W', '105', 'bank_slip'), order('K', '106', 'check'), order('T', '107', 'transfer')
  ]
  const records = () => ['X', 'Y', 'N', 'Z', 'W', 'K', 'T'].map(o => rec(`r${o}`, { service_order_id: o, amount: 10 }))
  const filter = async (paymentMethods: string[]) => get({ paymentMethods })

  beforeEach(() => seed(orders(), records()))

  it('P7-06: token do front "no_payment_method" retorna OS sem forma (null, vazio e no_payment), não a de pix', async () => {
    const d = await filter(['no_payment_method'])
    expect(ids(d)).toEqual(['rN', 'rX', 'rY'])
    expect(d.summary).toMatchObject({ total: 30, count: 3 })
  })
  it('P7-06b (guarda): token "no_payment" também funciona', async () => {
    expect(ids(await filter(['no_payment']))).toEqual(['rN', 'rX', 'rY'])
  })
  it('P7-07: ["pix"] filtra só pix; ["pix","no_payment_method"] soma os dois grupos', async () => {
    expect(ids(await filter(['pix']))).toEqual(['rZ'])
    expect(ids(await filter(['pix', 'no_payment_method']))).toEqual(['rN', 'rX', 'rY', 'rZ'])
  })
  it('P7-08: bank_slip (Boleto), check (Cheque) e transfer filtram pelos valores reais do banco', async () => {
    expect(ids(await filter(['bank_slip']))).toEqual(['rW'])
    expect(ids(await filter(['check']))).toEqual(['rK'])
    expect(ids(await filter(['transfer']))).toEqual(['rT'])
    expect(ids(await filter(['bank_slip', 'check']))).toEqual(['rK', 'rW'])
  })
})

describe('P7-09: exportação com as mesmas regras da tela', () => {
  const exportCsv = async (body: Row = {}) => {
    const r = await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...range, format: 'csv', dateField: 'completion', ...body } }))
    expect(r.status).toBe(200)
    const b64 = (r.body as { data: { base64: string } }).data.base64
    return Buffer.from(b64, 'base64').toString('utf8')
  }
  const rows = (csv: string) => csv.split('\n').filter(l => /^"?(Ana|Bruno)"?,/.test(l))

  beforeEach(() => {
    seed([order('X', '101', null), order('Y', '102', ''), order('Z', '104', 'pix')], [
      rec('rX', { service_order_id: 'X', amount: 10 }),
      rec('rY', { service_order_id: 'Y', amount: 20, employee_id: 'e2' }),
      rec('rZ', { service_order_id: 'Z', amount: 40 }),
      rec('rDel', { service_order_id: 'Z', amount: 999, deleted_at: DELETED })
    ])
  })

  it('registro com deleted_at não é exportado e a contagem bate com a tela', async () => {
    const csv = await exportCsv()
    const screen = await get()
    expect(csv).not.toContain('999')
    expect(rows(csv)).toHaveLength(screen.summary.count)
    expect(rows(csv)).toHaveLength(3)
  })
  it('"no_payment_method" exporta as OS sem forma de pagamento, igual à tela', async () => {
    const csv = await exportCsv({ paymentMethods: ['no_payment_method'] })
    const screen = await get({ paymentMethods: ['no_payment_method'] })
    expect(screen.summary.count).toBe(2)
    expect(rows(csv)).toHaveLength(2)
    expect(csv).toContain('101')
    expect(csv).toContain('102')
    expect(csv).not.toContain('104')
  })
})

describe('P7-10: contrato estático front x back (CommissionsFilters.vue)', () => {
  const src = () => read('app/components/reports/commissions/CommissionsFilters.vue')
  const options = () => {
    const block = /const paymentMethodOptions[^=]*=\s*\[([\s\S]*?)\n\]/.exec(src())?.[1] ?? ''
    return [...block.matchAll(/value:\s*'([^']+)'\s*,\s*label:\s*'([^']+)'/g)].map(m => ({ value: m[1]!, label: m[2]! }))
  }
  const DB_VALUES = ['pix', 'cash', 'credit_card', 'debit_card', 'check', 'bank_slip', 'transfer', 'no_payment']

  it('todo value de paymentMethodOptions é um valor real de service_orders.payment_method ou token de "sem pagamento"', () => {
    const values = options().map(o => o.value)
    expect(values.length).toBeGreaterThan(0)
    const invalid = values.filter(v => ![...DB_VALUES, 'no_payment_method'].includes(v))
    expect(invalid).toEqual([]) // hoje: bank_transfer nunca casa (o banco grava "transfer")
  })
  it('inclui Boleto (bank_slip) e Cheque (check)', () => {
    const byValue = Object.fromEntries(options().map(o => [o.value, o.label]))
    expect(byValue.bank_slip).toBe('Boleto')
    expect(byValue.check).toBe('Cheque')
  })
})

describe('P7-11: detalhe da comissão ignora registro excluído', () => {
  it('relatedCommissions e employeeOrderTotal não incluem rX excluído da mesma OS', async () => {
    seed([order('A', '1', 'pix', { commission_amount: 50 })], [
      rec('rA', { amount: 30 }),
      rec('rX', { amount: 70, deleted_at: DELETED })
    ])
    const r = await callHandler('server/api/reports/commissions/[id].get.ts', fakeEvent({ cookies, params: { id: 'rA' } }))
    expect(r.status).toBe(200)
    const detail = (r.body as { data: { detail: any } }).data.detail
    expect(detail.relatedCommissions.map((c: any) => c.id)).toEqual(['rA'])
    expect(detail.calculation.employeeOrderTotal).toBe(30)
  })
})

describe('P7-13: isolamento de organização (guarda)', () => {
  it('registros de org-b (ativos ou excluídos) nunca aparecem para org-a', async () => {
    seed([order('A', '1', 'pix'), order('B', '9', 'pix', { organization_id: 'org-b' })], [
      rec('r1', { amount: 10 }),
      rec('rB1', { organization_id: 'org-b', service_order_id: 'B', amount: 777 }),
      rec('rB2', { organization_id: 'org-b', service_order_id: 'B', amount: 888, deleted_at: DELETED })
    ])
    const d = await get()
    expect(ids(d)).toEqual(['r1'])
    expect(d.summary.total).toBe(10)
  })
})

// P7-12 (regressão R1-R28 sem mudança) e P7-14 (KF-32 continua it.fails): cobertos por reports-consistency.test.ts
// inalterado e pela execução completa de `pnpm test`.
