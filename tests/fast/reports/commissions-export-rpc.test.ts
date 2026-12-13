// Fase 3 (docs/architecture/comissoes-duas-visoes-plano.md, seção 5): a exportação da Visão 1 usa a MESMA RPC
// report_commissions da tela, paginada (500 por vez). view=completion usa outro motor (ver commissions-export-completion.test.ts).
//
// PENDÊNCIA DE DECISÃO: bônus sem OS aparece na tela mas é excluído do arquivo (comportamento preservado). O teste
// de paridade desconta essa exclusão explicitamente; se o usuário aprovar incluir, remover o desconto e o teste de exclusão.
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
const CODES = ['reports.commissions', 'reports.view']
type Row = Record<string, unknown>
const base = { organization_id: 'org-a', deleted_at: null }

const order = (id: string, number: string, o: Row = {}): Row =>
  ({ id, ...base, number, client_id: 'c1', status: 'completed', entry_date: '2026-11-03', completion_date: '2026-11-04', total_amount: 100, payment_status: 'paid', payment_method: 'pix', items: [], ...o })
const rec = (id: string, o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', deleted_at: null, employee_id: 'e1', service_order_id: 'A', record_type: 'commission', amount: 10, status: 'pending', reference_date: '2026-11-10', created_at: '2026-11-10T12:00:00Z', payment_date: null, ...o })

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

const exportRaw = async (body: Row = {}) =>
  await callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...NOV, format: 'csv', ...body } }))
const exportCsv = async (body: Row = {}) => {
  const r = await exportRaw(body)
  expect(r.status).toBe(200)
  return Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
}
const csvRows = (csv: string) => csv.split('\n').filter(l => /^"?(Ana|Bruno)"?,/.test(l))
const getAll = async (query: Row = {}) => {
  const r = await callHandler('server/api/reports/commissions.get.ts', fakeEvent({ cookies, query: { ...NOV, pageSize: 100, ...query } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-15T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('Fase 3: exportação da Visão 1 via RPC', () => {
  it('paridade: linhas do arquivo == itens do GET com os mesmos filtros (descontando bônus sem OS, exclusão preservada)', async () => {
    seed(
      [order('A', '1'), order('B', '2'), order('C', '3', { status: 'in_progress', completion_date: null })],
      [
        rec('rA', { service_order_id: 'A', amount: 100, status: 'paid', payment_date: '2026-11-05' }),
        rec('rB', { service_order_id: 'B', amount: 50, employee_id: 'e2' }),
        rec('rC', { service_order_id: 'C', amount: 20 }),
        rec('rBonus', { service_order_id: null, record_type: 'bonus', amount: 30, reference_date: '2026-11-12' })
      ]
    )
    const filterSets: Row[] = [{}, { status: ['pending'] }, { employeeIds: ['e2'] }, { recordType: ['commission'], orderStatusFilters: ['completed'] }, { searchTerm: 'bru' }]
    for (const f of filterSets) {
      const screen = await getAll(f)
      const screenKept = screen.items.filter((i: any) => !(i.record_type === 'bonus' && !i.order_entry_date))
      const rows = csvRows(await exportCsv(f))
      expect(rows, JSON.stringify(f)).toHaveLength(screenKept.length)
    }
    // A tela mostra o bônus sem OS; o arquivo não (decisão pendente).
    expect((await getAll()).items.map((i: any) => i.id)).toContain('rBonus')
    expect(csvRows(await exportCsv())).toHaveLength(3)
  })

  it('paridade de ordem: arquivo segue a ordenação da tela (amount asc)', async () => {
    seed([order('A', '1'), order('B', '2')], [
      rec('r1', { service_order_id: 'A', amount: 70 }),
      rec('r2', { service_order_id: 'B', amount: 5, employee_id: 'e2' })
    ])
    const rows = csvRows(await exportCsv({ sortBy: 'amount', sortOrder: 'asc' }))
    expect(rows[0]).toMatch(/^"?Bruno/)
    expect(rows[1]).toMatch(/^"?Ana/)
  })

  it('view=completion nunca usa a RPC/dados da Visão 1: colunas da Visão 2 e sem chamada a report_commissions', async () => {
    seed([order('A', '1')], [rec('r1', { amount: 77 })])
    const spy = vi.spyOn(fake.client as any, 'rpc')
    const r = await exportRaw({ view: 'completion' })
    expect(r.status).toBe(200)
    const csv = Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
    expect(csv).toMatch(/"LANÇADO"/)
    expect(csv).not.toMatch(/DT\. PGTO/)
    expect(spy.mock.calls.map(c => c[0])).not.toContain('report_commissions')
  })

  it('view=completion sem período devolve 400', async () => {
    seed([order('A', '1')], [rec('r1')])
    const r = await exportRaw({ view: 'completion', dateFrom: '', dateTo: '' })
    expect(r.status).toBe(400)
  })

  it('view ausente ou inválida assume payment (exporta)', async () => {
    seed([order('A', '1')], [rec('r1')])
    expect(csvRows(await exportCsv())).toHaveLength(1)
    expect(csvRows(await exportCsv({ view: 'xyz' }))).toHaveLength(1)
    expect(csvRows(await exportCsv({ view: 'payment' }))).toHaveLength(1)
  })

  it('paginação: >500 linhas saem completas, em páginas de 500, sem duplicar', async () => {
    const N = 1203
    seed([order('A', '1')], Array.from({ length: N }, (_, i) => rec(`r${String(i).padStart(5, '0')}`, { amount: 1 + i })))
    const spy = vi.spyOn(fake.client as any, 'rpc')
    const csv = await exportCsv({ sortBy: 'amount', sortOrder: 'asc' })
    expect(csvRows(csv)).toHaveLength(N)
    const calls = spy.mock.calls.map(c => c[1] as any)
    expect(calls.map(c => c.p_page)).toEqual([1, 2, 3])
    expect(calls.every(c => c.p_page_size === 500)).toBe(true)
    expect(csv).toContain(`"Total de Linhas","${N}"`)
  })

  it('exatamente 500 linhas: uma única chamada', async () => {
    seed([order('A', '1')], Array.from({ length: 500 }, (_, i) => rec(`r${i}`)))
    const spy = vi.spyOn(fake.client as any, 'rpc')
    expect(csvRows(await exportCsv())).toHaveLength(500)
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
