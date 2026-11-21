// BL-58: grupos de despesa no relatório Visão Geral (investment e owner_withdrawal ficam fora do Resultado).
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

const org = { organization_id: 'org-a', deleted_at: null }
const exp = (id: string, amount: number, status: string, category_id: string | null, due_date = '2026-03-10') =>
  ({ id, ...org, type: 'expense', amount, status, category_id, due_date })

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  const world = buildWorld()
  world.service_orders = [{ id: 'S1', ...org, number: 1, status: 'completed', entry_date: '2026-03-02', total_amount: 1000, total_cost_amount: 100, client_id: 'c1', items: [] }]
  world.employee_financial_records = []
  world.financial_categories = [
    { id: 'g-inv', ...org, name: 'Equipamentos', type: 'expense', expense_group: 'investment' },
    { id: 'g-own', ...org, name: 'Pró-labore', type: 'expense', expense_group: 'owner_withdrawal' },
    { id: 'g-debt', ...org, name: 'Financiamento', type: 'expense', expense_group: 'debt_financing' },
    { id: 'g-adm', ...org, name: 'Contador', type: 'expense', expense_group: 'administrative' },
    { id: 'g-none', ...org, name: 'Sem grupo', type: 'expense', expense_group: null }
  ]
  world.financial_transactions = [
    exp('t1', 500, 'paid', 'g-inv'),
    exp('t2', 300, 'paid', 'g-own'),
    exp('t3', 200, 'paid', 'g-adm'),
    exp('t4', 50, 'paid', 'g-none'),
    exp('t5', 700, 'pending', 'g-inv'),
    exp('t6', 80, 'pending', 'g-adm'),
    exp('t7', 150, 'paid', 'g-debt'),
    exp('t8', 40, 'pending', 'g-debt')
  ]
  fake = createFakeSupabase(world)
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('overview: grupos de despesa fora do Resultado (BL-58)', () => {
  it('investment/owner_withdrawal não entram em custos, lucro nem série diária', async () => {
    const { overview } = await getData('overview')
    // Pagas dentro do Resultado: 200 (administrative) + 50 (unclassified) + peças 100.
    expect(overview.totalCosts).toBe(350)
    expect(overview.netProfit).toBe(650)
    // A pagar dentro do Resultado: 80; investimento (700) fica fora.
    expect(overview.estimatedCosts).toBe(80)
    expect(overview.projectedCosts).toBe(430)
    const day = overview.chartData.find((p: any) => p.cost > 0)
    expect(day.cost).toBe(100 + 0) // dia 02: só peças da OS
    expect(overview.chartData.reduce((a: number, p: any) => a + p.cost, 0)).toBe(350)
  })

  it('aparecem no breakdown como fora do Resultado (informativo)', async () => {
    const { overview } = await getData('overview')
    const c = overview.breakdown.costs
    const paidOut = c.paidGroups.filter((g: any) => !g.inResult)
    expect(paidOut.map((g: any) => [g.group, g.amount, g.count])).toEqual([['investment', 500, 1], ['owner_withdrawal', 300, 1], ['debt_financing', 150, 1]])
    expect(c.paidOutsideResult).toBe(950)
    expect(c.paidOutsideResultCount).toBe(3)
    expect(c.pendingOutsideResult).toBe(740)
    expect(c.paidExpenses).toBe(250)
    expect(c.paidExpensesCount).toBe(2)
    expect(c.pendingExpenses).toBe(80)
  })

  it('peças e materiais não entram no custo (o custo das peças já vem das OS), só informativo', async () => {
    fake.tables.financial_categories!.push({ id: 'g-parts', ...org, name: 'PEÇAS', type: 'expense', expense_group: 'parts_materials' })
    fake.tables.financial_transactions!.push(exp('t9', 400, 'paid', 'g-parts'), exp('t10', 60, 'pending', 'g-parts'))
    const { overview } = await getData('overview')
    const c = overview.breakdown.costs
    // Mesmos totais do cenário sem a compra de peças: 200 + 50 + peças das OS (100); a pagar 80.
    expect(overview.totalCosts).toBe(350)
    expect(overview.estimatedCosts).toBe(80)
    expect(c.paidExpenses).toBe(250)
    expect(c.pendingExpenses).toBe(80)
    const parts = c.paidGroups.find((g: any) => g.group === 'parts_materials')
    expect(parts).toMatchObject({ amount: 400, count: 1, inResult: false })
    expect(c.paidOutsideResult).toBe(950 + 400)
    expect(c.pendingOutsideResult).toBe(740 + 60)
  })

  it('outros grupos entram e categoria sem grupo = unclassified entra', async () => {
    const { overview } = await getData('overview')
    const paidIn = overview.breakdown.costs.paidGroups.filter((g: any) => g.inResult)
    expect(paidIn.map((g: any) => [g.group, g.label, g.amount])).toEqual([
      ['administrative', 'Administrativo e serviços', 200],
      ['unclassified', 'Sem classificação', 50]
    ])
    expect(paidIn[0].categories).toBeUndefined()
  })
})
