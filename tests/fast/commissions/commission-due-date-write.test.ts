// V3 (servidor): gravação de employee_financial_records.due_date na geração, herança no recálculo e tolerância à coluna ausente.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

let fake: FakeSupabase

vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

const EFR = 'employee_financial_records'
const org = { organization_id: 'org-a', deleted_at: null }
const rules = [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true, sort_order: 0 }]

function seed(orgExtra: Record<string, unknown> = { commission_due_mode: 'next_month_day', commission_due_day: 5, commission_due_days: 30 }, orderExtra: Record<string, unknown> = { completion_date: '2026-11-21' }) {
  fake = createFakeSupabase({
    organizations: [{ id: 'org-a', commission_release_mode: 'proportional', ...orgExtra }],
    employees: [{ id: 'e1', ...org, name: 'Ana' }, { id: 'e2', ...org, name: 'Beto' }],
    employee_financial_records: [],
    service_orders: [{
      id: 'o1', ...org, number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'paid', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
      responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }], ...orderExtra
    }],
    service_order_installments: [{ id: 'i0', ...org, service_order_id: 'o1', status: 'paid', amount: 1000, kind: 'installment' }],
    service_order_events: []
  })
}

const rec = (id: string, employee: string, extra: Record<string, unknown> = {}) => ({
  id, ...org, service_order_id: 'o1', employee_id: employee, record_type: 'commission', amount: 50, status: 'pending', created_at: '2026-03-11T10:00:00Z', ...extra
})
const recs = () => fake.tables[EFR]!.filter(r => r.service_order_id === 'o1')

beforeEach(() => {
  vi.resetModules()
  vi.doMock('../../../server/utils/employee-commission-plans', () => ({
    resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) => new Map(ids.map(id => [id, rules]))),
    resolveCommissionPlanRules: vi.fn(async () => []),
    fetchCommissionPlan: vi.fn(async () => null)
  }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const run = async (extra: Record<string, unknown> = {}) => {
  const { releaseServiceOrderCommissions } = await import('../../../server/utils/service-order-commissions')
  return releaseServiceOrderCommissions({ supabase: fake.client, organizationId: 'org-a', orderId: 'o1', userEmail: 'u@x.com', ...extra } as never)
}

describe('due_date na geração', () => {
  it('opção A (padrão): dia 5 do mês seguinte à conclusão; uma leitura da regra para vários funcionários', async () => {
    seed()
    const from = vi.spyOn(fake.client, 'from')
    await run()
    expect(recs().map(r => r.due_date)).toEqual(['2026-12-05', '2026-12-05'])
    expect(from.mock.calls.filter(c => c[0] === 'organizations')).toHaveLength(1)
  })

  it('opção B: 30 dias corridos após a conclusão', async () => {
    seed({ commission_due_mode: 'days_after', commission_due_day: 5, commission_due_days: 30 })
    await run()
    expect(recs().map(r => r.due_date)).toEqual(['2026-12-21', '2026-12-21'])
  })

  it('vigência no passado é aceita (conclusão antiga)', async () => {
    seed(undefined, { completion_date: '2025-01-10' })
    await run()
    expect(recs().map(r => r.due_date)).toEqual(['2025-02-05', '2025-02-05'])
  })

  it('sem completion_date usa o dia da geração (BRT)', async () => {
    seed(undefined, { completion_date: null })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T01:30:00Z')) // 30/nov em Brasília
    try {
      await run()
    } finally {
      vi.useRealTimers()
    }
    expect(recs().map(r => r.due_date)).toEqual(['2026-12-05', '2026-12-05'])
  })

  it('banco sem as colunas da regra: não grava due_date e segue sem erro', async () => {
    seed({})
    await run()
    expect(recs()).toHaveLength(2)
    expect(recs().every(r => !('due_date' in r))).toBe(true)
  })

  it('erro ao ler a regra: gera a comissão sem due_date', async () => {
    seed()
    fake.failNext('organizations', 'column does not exist')
    await run()
    expect(recs()).toHaveLength(2)
    expect(recs().every(r => !('due_date' in r))).toBe(true)
  })

  it('regra inválida no banco: ignora e não grava due_date', async () => {
    seed({ commission_due_mode: 'days_after', commission_due_day: 5, commission_due_days: 0 })
    await run()
    expect(recs().every(r => !('due_date' in r))).toBe(true)
  })

  it('coluna employee_financial_records.due_date ausente: reinsere sem a vigência', async () => {
    seed()
    fake.failNext(EFR, 'Could not find the \'due_date\' column of \'employee_financial_records\' in the schema cache', { op: 'insert' })
    await run()
    expect(recs()).toHaveLength(2)
    const failedFirst = recs().filter(r => !('due_date' in r))
    expect(failedFirst).toHaveLength(1) // o 1º insert caiu no fallback; o 2º já gravou com a vigência
  })
})

describe('herança no recálculo manual', () => {
  it('herda a MENOR vigência dos pendentes removidos (não recalcula pela regra)', async () => {
    seed()
    fake.tables[EFR]!.push(rec('p1', 'e1', { amount: 30, due_date: '2026-09-05' }), rec('p2', 'e1', { amount: 20, due_date: '2026-08-05' }))
    await run({ employeeId: 'e1', reason: 'ajuste' })
    const created = recs().filter(r => !['p1', 'p2'].includes(String(r.id)))
    expect(created).toHaveLength(1)
    expect(created[0]!.due_date).toBe('2026-08-05')
  })

  it('pendente sem due_date (legado): calcula pela regra vigente', async () => {
    seed()
    fake.tables[EFR]!.push(rec('p1', 'e1'))
    await run({ employeeId: 'e1', reason: 'ajuste' })
    const created = recs().filter(r => r.id !== 'p1')
    expect(created.map(r => r.due_date)).toEqual(['2026-12-05'])
  })

  it('sem pendente anterior: calcula pela regra vigente', async () => {
    seed()
    await run({ employeeId: 'e1', reason: 'ajuste' })
    expect(recs().map(r => r.due_date)).toEqual(['2026-12-05'])
  })
})
