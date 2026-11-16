// PR-12 (P2-3): recolher o pendente de funcionário removido da OS. Cenários RM-01..RM-12 de
// docs/testing/comissoes-cenarios-pr6-pr12-pr13.md (RM-01/RM-02 = KF-25/KF-26 em commissions-release.test.ts).
// Decisões: pendentes do removido são recolhidos (remoção conforme o padrão atual: delete; aceita-se soft delete,
// por isso os testes olham só linhas "vivas"); pagos NUNCA alterados; só o removido; bônus não é recolhido (D-7);
// escopo por organization_id e service_order_id; geração/recálculo/liberação não ressuscitam o removido.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { fakeEvent, installNitroGlobals } from '../../support/handler-harness'
import { releaseServiceOrderCommissions } from '../../../server/utils/service-order-commissions'
import { OS_SOURCE_POLICIES, historyContext } from '../../../server/utils/os-history/events'

installNitroGlobals()
const ORG = 'org-a'
const RID = '44444444-4444-4444-8444-444444444444'
const rules = vi.hoisted(() => ({ byEmployee: new Map<string, unknown[]>() }))

vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) =>
    new Map(ids.filter(id => rules.byEmployee.has(id)).map(id => [id, rules.byEmployee.get(id)!]))),
  resolveCommissionPlanRules: vi.fn(async () => []),
  fetchCommissionPlan: vi.fn(async () => null)
}))

const pct = (amount: number) => ({
  id: `rule-${amount}`, plan_id: 'plan-1', version_id: 'v1', name: `${amount}%`,
  commission_type: 'percentage', commission_amount: amount, commission_base: 'revenue', category_ids: [], is_default: true
})

type Row = Record<string, any>
let fake: FakeSupabase

/** OS o1: responsáveis atuais = `responsibles` (e1 NÃO está, salvo indicação). Recebido: parcela paga de 1000 (ou pendente em modo full). */
function seed(opts: { responsibles?: string[], order?: Row, paid?: boolean, records?: Row[] } = {}) {
  const { responsibles = ['e2'], order = {}, paid = true, records = [] } = opts
  fake = createFakeSupabase({
    service_orders: [{
      id: 'o1', organization_id: ORG, number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, deleted_at: null, commission_release_mode: null, commission_manual_adjustments_log: [],
      responsible_employees: responsibles.map(employee_id => ({ employee_id })),
      items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1, category_id: null }], ...order
    }],
    employees: ['e1', 'e2', 'e3'].map(id => ({ id, organization_id: ORG, name: id.toUpperCase(), deleted_at: null })),
    service_order_installments: [{ id: 'i0', organization_id: ORG, service_order_id: 'o1', deleted_at: null, status: paid ? 'paid' : 'pending', amount: 1000 }],
    employee_financial_records: records.map((r, n) => ({
      id: `r${n}`, organization_id: ORG, service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', status: 'pending',
      created_at: `2026-03-1${n}T10:00:00Z`, ...r
    })),
    service_order_events: []
  })
}

const ctx = () => {
  const e = fakeEvent({ method: 'POST', headers: { 'x-origin': 'os_detail' } })
  ;(e as any).context = { audit: { requestId: RID, actorType: 'user' } }
  return historyContext(e as never, OS_SOURCE_POLICIES.osDetail)
}
const run = (extra: Row = {}) =>
  releaseServiceOrderCommissions({ supabase: fake.client, organizationId: ORG, orderId: 'o1', userEmail: 'u@x.com', ...extra } as never)
const live = (employee: string) => fake.tables.employee_financial_records!.filter(r => r.employee_id === employee && !r.deleted_at)
const sum = (rows: Row[]) => Number(rows.reduce((s, r) => s + Number(r.amount), 0).toFixed(2))
const row = (id: string) => fake.tables.employee_financial_records!.find(r => r.id === id)
const mutations = () => fake.writes.filter(w => w.table === 'employee_financial_records' && (w.op === 'update' || w.op === 'delete'))
const events = (): Row[] => fake.tables.service_order_events as Row[]

beforeEach(() => {
  rules.byEmployee = new Map([['e1', [pct(10)]], ['e2', [pct(5)]], ['e3', [pct(10)]]])
})

describe('PR-12: recolher pendente do funcionário removido da OS', () => {
  it('RM-01: pendente do removido é recolhido; o removido não ganha registro novo; o responsável atual recebe a sua', async () => {
    seed({ records: [{ amount: 100 }] })
    await run()
    expect(sum(live('e1'))).toBe(0)
    expect(sum(live('e2'))).toBe(50)
    expect(fake.writes.filter(w => w.op === 'insert' && w.table === 'employee_financial_records' && (w.values as Row).employee_id === 'e1')).toEqual([])
  })

  it('RM-03: pago do removido fica 100% intacto (id, valor, status, payment_date, transação); só o pendente sai', async () => {
    seed({ records: [
      { amount: 100, status: 'paid', payment_date: '2026-03-20', financial_transaction_id: 'ft1' },
      { amount: 50, status: 'pending' }
    ] })
    const paidBefore = JSON.stringify(row('r0'))
    await run()
    expect(JSON.stringify(row('r0'))).toBe(paidBefore)
    expect(row('r1') === undefined || row('r1')!.deleted_at).toBeTruthy()
  })

  it('RM-04: removido só com pago: nenhuma linha alterada e nenhum update/delete em employee_financial_records', async () => {
    seed({ records: [{ amount: 100, status: 'paid', payment_date: '2026-03-20', financial_transaction_id: 'ft1' }] })
    const before = JSON.stringify(row('r0'))
    await run()
    expect(JSON.stringify(row('r0'))).toBe(before)
    expect(mutations()).toEqual([])
  })

  it('RM-05: só o pendente do removido (e1) é recolhido; o do responsável atual (e3) segue as regras normais', async () => {
    seed({ responsibles: ['e2', 'e3'], records: [{ amount: 100 }, { amount: 100, employee_id: 'e3' }] })
    await run()
    expect(sum(live('e1'))).toBe(0)
    expect(live('e3').map(r => [r.id, Number(r.amount)])).toEqual([['r1', 100]]) // direito 10% de 1000 = 100: sem delta
  })

  it('RM-06: pendente do mesmo funcionário em OUTRA OS não é tocado', async () => {
    seed({ records: [{ amount: 100 }, { amount: 70, service_order_id: 'o2' }] })
    await run()
    expect(row('r1')).toMatchObject({ id: 'r1', service_order_id: 'o2', amount: 70, status: 'pending' })
    expect(sum(live('e1').filter(r => r.service_order_id === 'o1'))).toBe(0) // o recolhimento da o1 de fato ocorreu
  })

  it('RM-07 (D-7): bônus do removido (com ou sem OS) nunca é recolhido por este fluxo', async () => {
    seed({ records: [
      { amount: 25, record_type: 'bonus', service_order_id: null },
      { amount: 30, record_type: 'bonus' }
    ] })
    await run()
    expect(row('r0')).toMatchObject({ amount: 25, status: 'pending' })
    expect(row('r0')!.deleted_at).toBeFalsy()
    expect(row('r1')).toMatchObject({ amount: 30, status: 'pending' })
    expect(row('r1')!.deleted_at).toBeFalsy()
  })

  describe('RM-08: recolhe nos três caminhos (geração full, liberação por recebimento, recálculo manual geral)', () => {
    it('geração (modo full, sem recebimento; criação do plano = fullRelease)', async () => {
      seed({ order: { commission_release_mode: 'full' }, paid: false, records: [{ amount: 100 }] })
      await run({ fullRelease: true })
      expect(sum(live('e1'))).toBe(0)
      expect(sum(live('e2'))).toBe(50)
    })
    it('liberação por recebimento (proporcional)', async () => {
      seed({ records: [{ amount: 100 }] })
      await run()
      expect(sum(live('e1'))).toBe(0)
    })
    it('recálculo manual geral (recalculateAll + motivo)', async () => {
      seed({ records: [{ amount: 100 }] })
      await run({ recalculateAll: true, reason: 'conferência' })
      expect(sum(live('e1'))).toBe(0)
      expect(sum(live('e2'))).toBe(50)
    })
  })

  it('RM-09: isolamento por organização: registro de OUTRA org com mesmo employee/OS não é tocado; escritas filtram organization_id', async () => {
    seed({ records: [{ amount: 100 }, { amount: 100, organization_id: 'org-b' }] })
    await run()
    expect(row('r1')).toMatchObject({ organization_id: 'org-b', amount: 100, status: 'pending' })
    expect(row('r1')!.deleted_at).toBeFalsy()
    expect(sum(live('e1').filter(r => r.organization_id === ORG))).toBe(0) // recolhimento da org A de fato ocorreu
    const orgBMutations = mutations().filter(w => w.affected && !w.filters.some(f => /organization_id/.test(f)))
    expect(orgBMutations).toEqual([])
  })

  it('RM-10: falha no insert do responsável atual NÃO recolhe o pendente do removido; ao repetir com sucesso, recolhe', async () => {
    seed({ records: [{ amount: 100 }] })
    fake.failNext('employee_financial_records', 'boom', { op: 'insert' })
    await expect(run()).rejects.toMatchObject({ statusCode: 500 })
    expect(sum(live('e1'))).toBe(100)
    await run()
    expect(sum(live('e1'))).toBe(0)
    expect(sum(live('e2'))).toBe(50)
  })

  it('RM-11: emite commission.removed para o pendente recolhido e nenhum evento de remoção para o pago', async () => {
    seed({ records: [{ amount: 100, status: 'paid', payment_date: '2026-03-20', financial_transaction_id: 'ft1' }, { amount: 40 }] })
    await run({ history: ctx() })
    const removed = events().filter(e => e.event_type === 'commission.removed')
    expect(removed.map(e => e.idempotency_key)).toEqual(['commission_removed:r1'])
    expect(removed[0]!.payload).toMatchObject({ amount: 40, was_paid: false })
  })

  it('RM-12: removido, depois re-adicionado: 2ª rodada não recolhe de novo; re-adição regenera (sem duplicar nem ressuscitar o antigo)', async () => {
    seed({ records: [{ amount: 100 }] })
    await run()
    expect(sum(live('e1'))).toBe(0)
    const writesAfterFirst = fake.writes.length
    await run() // continua removido: idempotente, sem escrita nova em e1
    expect(sum(live('e1'))).toBe(0)
    expect(fake.writes.slice(writesAfterFirst).filter(w => w.table === 'employee_financial_records' && w.op !== 'insert')).toEqual([])

    fake.tables.service_orders![0]!.responsible_employees = [{ employee_id: 'e1' }, { employee_id: 'e2' }]
    await run()
    expect(live('e1').map(r => Number(r.amount))).toEqual([100]) // regenerado uma única vez (10% de 1000)
    await run()
    expect(live('e1').map(r => Number(r.amount))).toEqual([100])
  })
})
