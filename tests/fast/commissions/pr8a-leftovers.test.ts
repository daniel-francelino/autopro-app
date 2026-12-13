// Pendências da revisão docs/reviews/code/comissoes-pr8a-pr9.md (M-1, M-2). Teste red escrito antes do código.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth: {} }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const EFR = 'employee_financial_records'
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const rules = [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true, sort_order: 0 }]

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }, { id: 'e2', ...org('org-a'), name: 'Beto' }],
    employee_financial_records: [],
    service_orders: [{
      id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'paid', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
      responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
    service_order_installments: [{ id: 'i0', ...org('org-a'), service_order_id: 'o1', status: 'paid', amount: 1000, kind: 'installment' }],
    service_order_events: []
  })
}

const rec = (id: string, employee_id: string, amount: number, extra: Record<string, unknown> = {}) => ({
  id, ...org('org-a'), service_order_id: 'o1', employee_id, record_type: 'commission', amount, status: 'pending', created_at: '2026-03-11T10:00:00Z', ...extra
})
const orderRecs = () => fake.tables[EFR]!.filter(r => r.service_order_id === 'o1')
const logEntries = () => (fake.tables.service_orders![0]!.commission_manual_adjustments_log ?? []) as Array<Record<string, unknown>>
const recalcEvents = () => fake.tables.service_order_events!.filter(e => e.event_type === 'commission.recalculated')

beforeEach(() => {
  seed()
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
  const { historyContext, OS_SOURCE_POLICIES } = await import('../../../server/utils/os-history/events')
  const history = historyContext(fakeEvent({ method: 'POST', params: { id: 'o1' }, headers: { 'x-origin': 'os_detail' } }), OS_SOURCE_POLICIES.osDetail)
  return releaseServiceOrderCommissions({
    supabase: fake.client, organizationId: 'org-a', orderId: 'o1', userEmail: 'u@x.com', recalculateAll: true, reason: 'conferência', history, ...extra
  } as never)
}

describe('M-2: falha no funcionário N do recálculo geral não perde o que já foi concluído', () => {
  it('falha no INSERT do 2o funcionário: e1 substituído com log + evento parcial; erro propagado', async () => {
    fake.tables[EFR]!.push(rec('p1', 'e1', 50), rec('p2', 'e2', 40))
    fake.failNext(EFR, 'boom', { op: 'insert', skip: 1 })
    await expect(run()).rejects.toMatchObject({ statusCode: 500 })
    expect(orderRecs().filter(r => r.employee_id === 'e1').map(r => Number(r.amount))).toEqual([100])
    expect(orderRecs().find(r => r.id === 'p2')).toBeTruthy()
    expect(logEntries().map(e => e.employee_id)).toEqual(['e1'])
    const events = recalcEvents()
    expect(events).toHaveLength(1)
    const payload = events[0]!.payload as Record<string, any>
    expect(payload.employees.map((e: any) => e.employee_id)).toEqual(['e1'])
    expect(payload.partial_failure).toMatchObject({ employee_id: 'e2' })
  })

  it('falha na REMOÇÃO do 2o funcionário: e1 registrado; e2 (novo criado, antigo sobra) fica fora do log; erro propagado', async () => {
    fake.tables[EFR]!.push(rec('p1', 'e1', 50), rec('p2', 'e2', 40))
    fake.failNext(EFR, 'del-fail', { op: 'delete', skip: 1 })
    const err = await run().catch(e => e) as { statusCode?: number, statusMessage?: string }
    expect(err.statusCode).toBe(500)
    expect(err.statusMessage).toContain('p2')
    expect(logEntries().map(e => e.employee_id)).toEqual(['e1'])
    const events = recalcEvents()
    expect(events).toHaveLength(1)
    expect((events[0]!.payload as Record<string, any>).partial_failure).toMatchObject({ employee_id: 'e2' })
  })

  it('sem falha: evento sem partial_failure (regressão)', async () => {
    fake.tables[EFR]!.push(rec('p1', 'e1', 50), rec('p2', 'e2', 40))
    await run()
    expect(logEntries()).toHaveLength(2)
    expect(recalcEvents()).toHaveLength(1)
    expect((recalcEvents()[0]!.payload as Record<string, any>).partial_failure).toBeUndefined()
  })
})

describe('M-1 (caracterização): comissão paga estornada (excluída) e novo recebimento', () => {
  // COMPORTAMENTO A CONFIRMAR PELO PRODUCT-OWNER/USUÁRIO: após o estorno de uma comissão paga (US-01), o ramo
  // automático ignora o registro excluído (deleted_at) e libera uma NOVA pendente no próximo recebimento.
  it('estornada -> novo recebimento libera nova pendente, sem duplicar o pago excluído nem mexer nele', async () => {
    const deleted = rec('pd', 'e1', 100, { status: 'paid', paid_at: '2026-03-12', deleted_at: '2026-03-13T00:00:00Z' })
    fake.tables[EFR]!.push(deleted)
    const snapshot = JSON.stringify(deleted)
    await run({ recalculateAll: false, reason: undefined, history: undefined, triggeringInstallmentId: 'i0' })
    const e1Active = orderRecs().filter(r => r.employee_id === 'e1' && !r.deleted_at)
    expect(e1Active).toHaveLength(1)
    expect(e1Active[0]).toMatchObject({ status: 'pending', amount: 100 })
    expect(JSON.stringify(fake.tables[EFR]!.find(r => r.id === 'pd'))).toBe(snapshot)
    expect(fake.writes.filter(w => w.table === EFR && w.op !== 'insert')).toEqual([])
  })
})

describe('renderer de commission.recalculated lista employees e falha parcial', () => {
  it('detalhes por funcionário (antes/depois) e aviso de falha parcial', async () => {
    const { renderOsEvent } = await import('../../../server/utils/os-history/render')
    const r = renderOsEvent({
      id: 'e1', occurred_at: '2026-11-13T12:00:00Z', event_type: 'commission.recalculated', schema_version: 1, category: 'commission',
      actor_name: 'Maria', correlation_id: '11111111-1111-4111-8111-111111111111', source_code: 'os_detail', source_label: 'OS',
      payload: {
        employee_name: null, previous_amount: 50, new_amount: 100, reason: 'x',
        employees: [{ employee_id: 'e1', employee_name: 'Ana', before: { amount: 50 }, after: { amount: 100 }, removed: [] }],
        partial_failure: { employee_id: 'e2', employee_name: 'Beto' }
      }
    } as never)
    expect(r.details).toEqual([
      { label: 'Comissão', from: 'R$ 50,00', to: 'R$ 100,00' },
      { label: 'Ana', from: 'R$ 50,00', to: 'R$ 100,00' }
    ])
    expect(r.description).toContain('Falha parcial')
    expect(r.description).toContain('Beto')
  })
})
