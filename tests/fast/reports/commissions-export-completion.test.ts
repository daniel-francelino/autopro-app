// Fase 5 (docs/architecture/comissoes-duas-visoes-plano.md, seção 5): exportação CSV da Visão 2 ("Por conclusão da OS").
// Paridade com GET /api/reports/commissions-by-completion, sem o teto de 1000 linhas da tela, e nunca com dados da Visão 1.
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


type Row = Record<string, unknown>
const cookies = { 'sb-access-token': 'tok' }
const range = { dateFrom: '2026-03-01', dateTo: '2026-03-31' }
const CODES = ['reports.commissions', 'reports.view']
const A = { organization_id: 'org-a', deleted_at: null }
const item = (amount: number) => [{ description: 'Serviço', quantity: 1, unit_price: amount, total_amount: amount, cost_amount: 0 }]
const order = (id: string, o: Row = {}): Row => ({
  id, ...A, number: id.replace('O', ''), client_id: 'c1', status: 'completed', entry_date: '2026-03-10', total_amount: 400,
  payment_status: 'pending', payment_method: 'pix', items: item(400), responsible_employees: [{ employee_id: 'e1' }], ...o
})
const rec = (id: string, orderId: string, employeeId: string, amount: number, status = 'pending', o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', employee_id: employeeId, service_order_id: orderId, record_type: 'commission', amount, status, reference_date: '2026-03-10', deleted_at: null, ...o })

function seed(orders: Row[], records: Row[], extra: Record<string, Row[]> = {}) {
  fake = createFakeSupabase({
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'rel', is_system_role: false, organization_id: 'org-a' }],
    actions: CODES.map((code, i) => ({ id: `act-${i}`, code, deleted_at: null })),
    role_actions: CODES.map((_, i) => ({ role_id: 'r', action_id: `act-${i}`, is_granted: true })),
    subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
    organizations: [{ id: 'org-a', name: 'Org A' }, { id: 'org-b', name: 'Org B' }],
    clients: [{ id: 'c1', ...A, name: 'Cliente 1' }],
    vehicles: [],
    employees: [{ id: 'e1', ...A, name: 'Ana' }, { id: 'e2', ...A, name: 'Bruno' }, { id: 'e3', organization_id: 'org-b', deleted_at: null, name: 'Carla' }],
    // 10% de receita para o e1 (e3, de outra org, também tem plano na org-b).
    employee_commission_plans: [
      { id: 'p1', organization_id: 'org-a', name: 'Padrão', active: true, deleted_at: null },
      { id: 'p2', organization_id: 'org-b', name: 'Padrão B', active: true, deleted_at: null }
    ],
    employee_commission_rule_versions: [{ id: 'v1', plan_id: 'p1', effective_from: '2020-01-01' }, { id: 'v2', plan_id: 'p2', effective_from: '2020-01-01' }],
    employee_commission_rules: [
      { id: 'ru1', version_id: 'v1', name: 'Padrão', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', is_default: true, sort_order: 0 },
      { id: 'ru2', version_id: 'v2', name: 'Padrão B', commission_type: 'percentage', commission_amount: 50, commission_base: 'revenue', is_default: true, sort_order: 0 }
    ],
    employee_commission_rule_categories: [],
    employee_commission_plan_assignments: [
      { id: 'as1', plan_id: 'p1', employee_id: 'e1', active: true, deleted_at: null },
      { id: 'as2', plan_id: 'p2', employee_id: 'e3', active: true, deleted_at: null }
    ],
    service_orders: orders,
    service_order_installments: [],
    employee_financial_records: records,
    ...extra
  })
}

const exportRaw = (body: Row = {}) =>
  callHandler('server/api/reports/export-commissions.post.ts', fakeEvent({ method: 'POST', cookies, body: { ...range, format: 'csv', view: 'completion', ...body } }))
const exportCsv = async (body: Row = {}) => {
  const r = await exportRaw(body)
  expect(r.status, JSON.stringify(r.error ?? '')).toBe(200)
  return Buffer.from((r.body as { data: { base64: string } }).data.base64, 'base64').toString('utf8')
}
// Linhas de dados: a primeira coluna é o número da OS.
const csvRows = (csv: string) => csv.split(/\r?\n/).filter(l => /^"?\d+"?,/.test(l))
const getItems = async (query: Row = {}) => {
  const r = await callHandler('server/api/reports/commissions-by-completion.get.ts', fakeEvent({ cookies, query: { ...range, ...query } }))
  expect(r.status).toBe(200)
  return (r.body as { data: any }).data
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

function seedMixed() {
  seed(
    [
      order('O1'),
      order('O2', { payment_status: 'paid', payment_method: 'cash' }),
      order('O3', { status: 'invoiced' }),
      order('O4', { responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }] }),
      order('O6', { status: 'in_progress' }),
      order('O7', { organization_id: 'org-b', responsible_employees: [{ employee_id: 'e3' }] })
    ],
    [
      rec('r2', 'O2', 'e1', 40, 'paid', { payment_date: '2026-03-12T10:00:00Z' }),
      rec('r3', 'O3', 'e1', 15),
      rec('r4', 'O4', 'e2', 10),
      // Registro da Visão 1 que NÃO pode vazar para a exportação da Visão 2 (OS não concluída).
      rec('r6', 'O6', 'e1', 777)
    ]
  )
}

describe('exportação da Visão 2 (view=completion)', () => {
  it('paridade: linhas do arquivo == items do GET com os mesmos filtros', async () => {
    seedMixed()
    const sets: Row[] = [
      {},
      { launchState: 'unlaunched' },
      { launchState: 'launched' },
      { employeeIds: ['e2'] },
      { orderStatus: ['invoiced'] },
      { paymentStatusFilters: ['paid'] },
      { paymentMethods: ['cash'] },
      { searchTerm: 'bru' }
    ]
    for (const f of sets) {
      const screen = await getItems(f)
      const csv = await exportCsv(f)
      expect(csvRows(csv), JSON.stringify(f)).toHaveLength(screen.items.length)
      expect(csv).toContain(`"Total de Linhas","${screen.items.length}"`)
    }
    expect((await getItems()).items.length).toBeGreaterThan(0)
  })

  it('colunas da Visão 2; sem dados da Visão 1 (valor 777 da OS aberta e colunas da Visão 1)', async () => {
    seedMixed()
    const csv = await exportCsv()
    expect(csv).not.toContain('777')
    expect(csv).not.toMatch(/DT\. PGTO|VIGÊNCIA/)
    expect(csv).toMatch(/LANÇADO/)
  })

  it('ordenação do arquivo segue sortBy/sortOrder da tela', async () => {
    seedMixed()
    const asc = await getItems({ sortBy: 'order', sortOrder: 'asc' })
    const csv = await exportCsv({ sortBy: 'order', sortOrder: 'asc' })
    const fileOrders = csvRows(csv).map(l => l.split(',')[0]!.replace(/"/g, ''))
    expect(fileOrders).toEqual(asc.items.map((i: any) => i.orderNumber))
  })

  it('isolamento: OS de outra organização não aparece', async () => {
    seedMixed()
    const csv = await exportCsv()
    expect(csv).not.toContain('Carla')
    expect(csvRows(csv).some(l => /^"?7"?,/.test(l))).toBe(false)
  })

  it('sem o teto de 1000 da tela: 1001 linhas saem completas e sem aviso de corte', async () => {
    const N = 1001
    seed(Array.from({ length: N }, (_, i) => order(`O${i + 100}`)), [])
    const screen = await getItems()
    expect(screen.truncated).toBe(true)
    expect(screen.items).toHaveLength(1000)
    const csv = await exportCsv()
    expect(csvRows(csv)).toHaveLength(N)
    expect(csv).not.toContain('AVISO')
  }, 60_000)

  it('teto de exportação 5000 com aviso no arquivo (estático)', () => {
    const src = read('server/api/reports/export-commissions.post.ts')
    expect(src).toMatch(/COMPLETION_EXPORT_LIMIT = 5000/)
    expect(src).toMatch(/limit: COMPLETION_EXPORT_LIMIT/)
    expect(src).toMatch(/report\.truncated[\s\S]*?AVISO/)
    expect(src).toContain('buildCommissionCompletionReport')
  })
})
