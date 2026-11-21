// Conciliação: o relatório de Comissões (padrão "Conclusão da OS") e os custos de comissão da Visão Geral
// saem da mesma base e da mesma função (computeUnlaunchedCommissions), então precisam fechar no mesmo período.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { getData } from '../../support/reports-test-kit'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })

const item = (amount: number) => [{ description: 'Serviço', quantity: 1, unit_price: amount, total_amount: amount, cost_amount: 0 }]
const resp = [{ employee_id: 'e1' }]
const patch = (id: string, p: Record<string, unknown>) => Object.assign(fake.tables.service_orders!.find(o => o.id === id)!, p)

beforeEach(() => {
  const world = buildWorld({ extended: true, orgB: true })
  world.employee_financial_records!.find(r => r.id === 'r1')!.payment_date = '2026-03-06T15:00:00Z'
  Object.assign(world, {
    employee_commission_plans: [{ id: 'p1', organization_id: 'org-a', name: 'Padrão', active: true, deleted_at: null }],
    employee_commission_rule_versions: [{ id: 'v1', plan_id: 'p1', effective_from: '2020-01-01' }],
    employee_commission_rules: [{ id: 'ru1', version_id: 'v1', name: 'Padrão', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', is_default: true, sort_order: 0 }],
    employee_commission_rule_categories: [],
    employee_commission_plan_assignments: [{ id: 'as1', plan_id: 'p1', employee_id: 'e1', active: true, deleted_at: null }]
  })
  fake = createFakeSupabase(world)
  patch('F', { items: item(400), responsible_employees: resp }) // em andamento, sem comissão lançada -> 40 a lançar
  patch('I', { items: item(400), responsible_employees: resp }) // 40 já lançados -> 0 a lançar
  patch('D', { items: item(800), responsible_employees: resp }) // cancelada: fora
  patch('E', { items: item(300), responsible_employees: resp }) // orçamento: fora
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

const both = async (reportQuery: Record<string, unknown> = {}) => {
  const { overview } = await getData('overview')
  const report = await getData('commissions', reportQuery)
  return { c: overview.breakdown.costs.commissions, summary: report.summary }
}

describe('Comissões x Visão Geral', () => {
  it('padrão (conclusão): pendentes e a lançar do relatório = Visão Geral', async () => {
    const { c, summary } = await both()
    expect(summary.totalPending).toBe(c.pending)
    expect(summary.pendingCount).toBe(c.pendingCount)
    expect(summary.unlaunched).toEqual({ total: c.unlaunched, orders: c.unlaunchedOrders })
    expect(c).toMatchObject({ pending: 70, unlaunched: 40 })
  })
  it('por data de pagamento: pagas do relatório = comissões pagas da Visão Geral; a lançar não se aplica', async () => {
    const { c, summary } = await both({ dateField: 'payment' })
    expect(summary.totalPaid).toBe(c.paid)
    expect(summary.paidCount).toBe(c.paidCount)
    expect(summary.unlaunched).toBeNull()
  })
  it('OS concluída em abril sai de março nos dois lados (pendente e a lançar acompanham a conclusão)', async () => {
    patch('B', { completion_date: '2026-04-10' }) // r2 pendente de 30 (e2) sai do período
    const { c, summary } = await both()
    expect(summary.totalPending).toBe(40)
    expect(c.pending).toBe(40)
    expect(summary.totalPending).toBe(c.pending)
  })
  it('OS em andamento segue por entrada mesmo com completion_date preenchida', async () => {
    patch('F', { completion_date: '2026-05-01' })
    const { c, summary } = await both()
    expect(c.unlaunched).toBe(40)
    expect(summary.unlaunched.total).toBe(40)
  })
  it('modo "Entrada da OS" (API) ignora a conclusão', async () => {
    patch('B', { completion_date: '2026-04-10' })
    const report = await getData('commissions', { dateField: 'entry' })
    expect(report.summary.totalPending).toBe(70)
  })
  it('período por Referência da comissão: "a lançar" não se aplica', async () => {
    const report = await getData('commissions', { dateField: 'generation' })
    expect(report.summary.unlaunched).toBeNull()
  })
  it('filtros que descaracterizam o "a lançar" o escondem (só pagas)', async () => {
    const report = await getData('commissions', { status: 'paid' })
    expect(report.summary.unlaunched).toBeNull()
  })
  it('se o cálculo do "a lançar" falhar, o relatório segue e marca o card como indisponível', async () => {
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_commission_base'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    const report = await getData('commissions')
    expect(report.summary.unlaunched).toBeNull()
    expect(report.summary.unlaunchedUnavailable).toBe(true)
    expect(report.summary.totalPending).toBe(70)
  })
  it('filtro por funcionário restringe o "a lançar" ao funcionário', async () => {
    const e1 = await getData('commissions', { employeeIds: 'e1' })
    const e2 = await getData('commissions', { employeeIds: 'e2' })
    expect(e1.summary.unlaunched.total).toBe(40)
    expect(e2.summary.unlaunched.total).toBe(0)
  })
})
