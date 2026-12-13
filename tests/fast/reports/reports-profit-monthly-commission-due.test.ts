// Previsto de comissões por VIGÊNCIA (aba Mensal do Lucro): pendentes pelo due_date; a lançar pela regra da empresa
// aplicada ao dia de competência da OS. Cada comissão entra em um único mês.
import { describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

let fake: FakeSupabase
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth: { getUser: vi.fn(), refreshSession: vi.fn() } }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

const { computeCommissionsForecastByDue, commissionEventWindowForDueRange }
  = await import('../../../server/utils/report-overview-commissions')

type Row = Record<string, unknown>
const A = { organization_id: 'org-a', deleted_at: null }
const item = (amount: number) => [{ description: 'Serviço', quantity: 1, unit_price: amount, total_amount: amount, cost_amount: 0 }]
const order = (id: string, o: Row = {}): Row => ({
  id, ...A, number: id, client_id: 'c1', status: 'completed', entry_date: '2026-03-10', total_amount: 400,
  payment_status: 'pending', payment_method: 'pix', items: item(400), responsible_employees: [{ employee_id: 'e1' }], ...o
})
const rec = (id: string, orderId: string, amount: number, o: Row = {}): Row =>
  ({ id, organization_id: 'org-a', employee_id: 'e1', service_order_id: orderId, record_type: 'commission', amount, status: 'pending', reference_date: '2026-03-10', deleted_at: null, ...o })

function seed(orders: Row[], records: Row[]) {
  fake = createFakeSupabase({
    employees: [{ id: 'e1', ...A, name: 'Ana' }],
    employee_commission_plans: [{ id: 'p1', organization_id: 'org-a', name: 'Padrão', active: true, deleted_at: null }],
    employee_commission_rule_versions: [{ id: 'v1', plan_id: 'p1', effective_from: '2020-01-01' }],
    employee_commission_rules: [{ id: 'ru1', version_id: 'v1', name: 'Padrão', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', is_default: true, sort_order: 0 }],
    employee_commission_rule_categories: [],
    employee_commission_plan_assignments: [{ id: 'as1', plan_id: 'p1', employee_id: 'e1', active: true, deleted_at: null }],
    service_orders: orders,
    service_order_installments: [],
    employee_financial_records: records
  })
}

const NEXT5 = { mode: 'next_month_day' as const, day: 5, days: 30 }
const AFTER30 = { mode: 'days_after' as const, day: 5, days: 30 }
const forecast = (rule: typeof NEXT5 | typeof AFTER30, from: string, to: string) =>
  computeCommissionsForecastByDue(fake.client as any, 'org-a', from, to, rule)

describe('janela do evento (vigência -> competência)', () => {
  it('next_month_day: mês anterior inteiro', () => {
    expect(commissionEventWindowForDueRange(NEXT5, '2026-03-01', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(commissionEventWindowForDueRange(NEXT5, '2026-01-01', '2026-01-31')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
  })
  it('days_after: desloca N dias', () => {
    expect(commissionEventWindowForDueRange(AFTER30, '2026-03-01', '2026-03-31')).toEqual({ from: '2026-01-30', to: '2026-03-01' })
  })
})

describe('previsto de comissões por vigência', () => {
  it('pendente cai no mês do due_date, não no mês da OS', async () => {
    seed(
      [order('O1', { entry_date: '2026-03-10', completion_date: '2026-03-10' }), order('O2', { entry_date: '2026-02-10', completion_date: '2026-02-10' })],
      [rec('r1', 'O1', 40, { due_date: '2026-04-05' }), rec('r2', 'O2', 40, { due_date: '2026-03-05' })]
    )
    const mar = await forecast(NEXT5, '2026-03-01', '2026-03-31')
    expect(mar.pending).toBe(40)
    expect(mar.pendingCount).toBe(1)
    const abr = await forecast(NEXT5, '2026-04-01', '2026-04-30')
    expect(abr.pending).toBe(40)
  })

  it('sem due_date usa reference_date; paga, cancelada e OS cancelada ficam de fora', async () => {
    seed(
      [order('O1', { completion_date: '2026-03-10' }), order('O3', { status: 'cancelled' })],
      [
        rec('r1', 'O1', 10, { due_date: null, reference_date: '2026-03-20' }),
        rec('r2', 'O1', 20, { status: 'paid', due_date: '2026-03-20' }),
        rec('r3', 'O1', 30, { status: 'cancelled', due_date: '2026-03-20' }),
        rec('r4', 'O3', 50, { due_date: '2026-03-20' })
      ]
    )
    const mar = await forecast(NEXT5, '2026-03-01', '2026-03-31')
    expect(mar.pending).toBe(10)
    expect(mar.pendingCount).toBe(1)
  })

  it('a lançar: OS concluída em fevereiro vence em março; a de março só em abril', async () => {
    seed(
      [
        order('OF', { entry_date: '2026-02-10', completion_date: '2026-02-12' }),
        order('OM', { entry_date: '2026-03-10', completion_date: '2026-03-12' })
      ],
      []
    )
    const mar = await forecast(NEXT5, '2026-03-01', '2026-03-31')
    expect(mar.unlaunched).toBe(40)
    expect(mar.unlaunchedOrders).toBe(1)
    const abr = await forecast(NEXT5, '2026-04-01', '2026-04-30')
    expect(abr.unlaunched).toBe(40)
  })

  it('a lançar: OS em andamento usa a entrada como aproximação do evento', async () => {
    seed([order('OP', { status: 'in_progress', entry_date: '2026-02-20', completion_date: null })], [])
    expect((await forecast(NEXT5, '2026-03-01', '2026-03-31')).unlaunched).toBe(40)
    expect((await forecast(NEXT5, '2026-02-01', '2026-02-28')).unlaunched).toBe(0)
  })

  it('days_after: conclusão + 30 dias decide o mês', async () => {
    seed([order('OA', { entry_date: '2026-02-10', completion_date: '2026-02-10' })], [])
    // 10/02 + 30 = 12/03
    expect((await forecast(AFTER30, '2026-03-01', '2026-03-31')).unlaunched).toBe(40)
    expect((await forecast(AFTER30, '2026-02-01', '2026-02-28')).unlaunched).toBe(0)
  })

  it('já lançado não é contado de novo como a lançar', async () => {
    seed(
      [order('OF', { entry_date: '2026-02-10', completion_date: '2026-02-12' })],
      [rec('r1', 'OF', 40, { due_date: '2026-03-05' })]
    )
    const mar = await forecast(NEXT5, '2026-03-01', '2026-03-31')
    expect(mar.pending).toBe(40)
    expect(mar.unlaunched).toBe(0)
  })

  it('isolamento de organização', async () => {
    seed(
      [order('OX', { organization_id: 'org-b', entry_date: '2026-02-10', completion_date: '2026-02-10' })],
      [rec('r1', 'OX', 99, { organization_id: 'org-b', due_date: '2026-03-05' })]
    )
    const mar = await forecast(NEXT5, '2026-03-01', '2026-03-31')
    expect(mar.pending + mar.unlaunched).toBe(0)
  })
})
