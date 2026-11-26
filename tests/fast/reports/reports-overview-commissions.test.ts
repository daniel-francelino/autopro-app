// Comissões nos custos da Visão Geral: pagas (informativo, já em Custo bruto), pendentes e "a lançar" (Custo estimado).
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

beforeEach(() => {
  const world = buildWorld({ extended: true, orgB: true })
  // r1 paga com data de pagamento no período; bônus (r4, r8) nunca entram.
  world.employee_financial_records!.find(r => r.id === 'r1')!.payment_date = '2026-03-06T15:00:00Z'
  // Plano 10% sobre receita para e1.
  Object.assign(world, {
    employee_commission_plans: [{ id: 'p1', organization_id: 'org-a', name: 'Padrão', active: true, deleted_at: null }],
    employee_commission_rule_versions: [{ id: 'v1', plan_id: 'p1', effective_from: '2020-01-01' }],
    employee_commission_rules: [{ id: 'ru1', version_id: 'v1', name: 'Padrão', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', is_default: true, sort_order: 0 }],
    employee_commission_rule_categories: [],
    employee_commission_plan_assignments: [{ id: 'as1', plan_id: 'p1', employee_id: 'e1', active: true, deleted_at: null }]
  })
  const patch = (id: string, p: Record<string, unknown>) => Object.assign(world.service_orders!.find(o => o.id === id)!, p)
  patch('F', { items: item(400), responsible_employees: resp }) // em andamento, sem comissão lançada -> 40 a lançar
  patch('I', { items: item(400), responsible_employees: resp }) // 40 já lançados (pendente r6) -> 0 a lançar
  patch('D', { items: item(800), responsible_employees: resp }) // cancelada: fora
  patch('E', { items: item(300), responsible_employees: resp }) // orçamento: fora
  fake = createFakeSupabase(world)
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('overview.commissions', () => {
  it('pendentes + a lançar compõem o Custo estimado; pagas ficam só no detalhe', async () => {
    const { overview } = await getData('overview')
    const c = overview.breakdown.costs.commissions
    expect(c).toMatchObject({ paid: 100, paidCount: 1, pending: 70, pendingCount: 2, unlaunched: 40, unlaunchedOrders: 1 })
    const c2 = overview.breakdown.costs
    expect(overview.estimatedCosts).toBe(c2.pendingExpenses + c2.estimatedItemsCost + 110)
    // pagas não somam de novo no Custo bruto
    // (a comissão paga entra à parte, das OS concluídas no período: breakdown.costs.commissionsPaid)
    expect(overview.totalCosts).toBe(c2.paidExpenses + c2.commissionsPaid + c2.itemsCost)
  })
  it('OS cancelada, orçamento, OS excluída, comissão cancelada e bônus não entram; org B não vaza', async () => {
    const { overview } = await getData('overview')
    const c = overview.breakdown.costs.commissions
    expect(c.pending).toBe(70) // r2 (30) + r6 (40); r3 (OS excluída), r5 (cancelada) e r4 (bônus) fora
    expect(c.unlaunched).toBe(40) // só F; D (cancelada) e E (orçamento) fora
    expect(JSON.stringify(overview)).not.toContain('5000')
  })
  it('não duplica: comissão já lançada (paga ou pendente) é abatida do direito da OS', async () => {
    const world = fake.tables
    world.employee_financial_records!.push({ id: 'rF', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'F', record_type: 'commission', amount: 15, status: 'pending', reference_date: '2026-03-18' })
    const { overview } = await getData('overview')
    expect(overview.breakdown.costs.commissions).toMatchObject({ pending: 85, unlaunched: 25 })
  })
  it('se o cálculo de comissões falhar, a Visão Geral continua e commissions vem nulo', async () => {
    const original = fake.client.rpc
    ;(fake.client as unknown as { rpc: unknown }).rpc = (name: string, args: unknown) =>
      name === 'report_commission_base'
        ? Promise.resolve({ data: null, error: { message: 'boom' } })
        : (original as (n: string, a: unknown) => Promise<unknown>)(name, args)
    const { overview } = await getData('overview')
    expect(overview.breakdown.costs.commissions).toBeNull()
    expect(overview.grossRevenue).toBe(2950)
  })
})
