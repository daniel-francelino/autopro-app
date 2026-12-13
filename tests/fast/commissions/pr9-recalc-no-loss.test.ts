// PR-9 (US-09 / P1-3): recálculo manual de comissão sem perda. Cenários P9-01..P9-16 de
// docs/testing/comissoes-cenarios-pr8-pr9.md. Testes RED escritos antes da implementação.
//
// DECISÕES ADOTADAS (propostas, a confirmar):
//  - D-1: insere os novos pendentes PRIMEIRO e remove os antigos só após insert bem-sucedido.
//  - Falha no insert: antigos preservados, erro 500, nenhuma remoção executada.
//  - Falha na remoção dos antigos: erro 500 que lista os ids que sobraram (a OS NUNCA fica sem comissão;
//    pendentes duplicados temporários são risco aceito e documentado).
//  - Pagos nunca são alterados. A remoção filtra organization_id e deleted_at.
//  - Duas liberações simultâneas continuam risco conhecido (P1-4, sem UNIQUE/RPC): it.fails documentado.
//  - D-2: CHAR-42 permanece como caracterização em pr0-characterization.test.ts; aqui P9-13 é it.fails.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { concurrently, writeOrder } from '../../support/concurrency'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const GEN = 'server/api/service-orders/[id]/generate-commissions.post.ts'
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const EFR = 'employee_financial_records'
const rules = [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true, sort_order: 0 }]

function mockRules(resolved: unknown[]) {
  vi.doMock('../../../server/utils/employee-commission-plans', () => ({
    resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) => new Map(ids.map(id => [id, resolved]))),
    resolveCommissionPlanRules: vi.fn(async () => []),
    fetchCommissionPlan: vi.fn(async () => null)
  }))
}

function seed() {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'up1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'orders.update', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }, { id: 'e2', ...org('org-a'), name: 'Beto' }],
    employee_financial_records: [],
    service_orders: [{
      id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'paid', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
      responsible_employees: [{ employee_id: 'e1' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
    service_order_installments: [{ id: 'i0', ...org('org-a'), service_order_id: 'o1', status: 'paid', amount: 1000, kind: 'installment' }],
    service_order_events: []
  })
}

const rec = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({
  id, ...org('org-a'), service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', amount, status: 'pending', created_at: '2026-03-11T10:00:00Z', ...extra
})
const addRecs = (...rows: Record<string, unknown>[]) => fake.tables[EFR]!.push(...rows)
const orderRecs = () => fake.tables[EFR]!.filter(r => r.service_order_id === 'o1')
const has = (id: string) => orderRecs().some(r => r.id === id)
const total = () => orderRecs().reduce((s, r) => s + Number(r.amount), 0)
const efrWrites = () => writeOrder(fake, [EFR])
const manual = (extra: Record<string, unknown> = {}) => ({ employeeId: 'e1', reason: 'ajuste', ...extra })

beforeEach(() => {
  seed()
  vi.resetModules()
  mockRules(rules)
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const run = async (extra: Record<string, unknown> = {}) => {
  const { releaseServiceOrderCommissions } = await import('../../../server/utils/service-order-commissions')
  return releaseServiceOrderCommissions({ supabase: fake.client, organizationId: 'org-a', orderId: 'o1', userEmail: 'u@x.com', ...extra } as never)
}
const call = (body: unknown) => callHandler(GEN, fakeEvent({ method: 'POST', cookies: { 'sb-access-token': 'tok' }, params: { id: 'o1' }, body }))
const logEntries = () => (fake.tables.service_orders![0]!.commission_manual_adjustments_log ?? []) as Array<Record<string, unknown>>

describe('PR-9 ordem e falhas do recálculo manual', () => {
  it('P9-01: insere o novo ANTES de remover o antigo; sobra só o novo (100)', async () => {
    addRecs(rec('p1', 50))
    await run(manual())
    expect(efrWrites().slice(0, 2)).toEqual([`${EFR}:insert`, `${EFR}:delete`])
    expect(has('p1')).toBe(false)
    expect(orderRecs().map(r => Number(r.amount))).toEqual([100])
  })

  it('P9-02: falha no insert: 500, antigo p1 preservado, nenhum novo, nenhum delete', async () => {
    addRecs(rec('p1', 50))
    fake.failNext(EFR, 'boom', { op: 'insert' })
    await expect(run(manual())).rejects.toMatchObject({ statusCode: 500 })
    expect(orderRecs().map(r => [r.id, Number(r.amount)])).toEqual([['p1', 50]])
    expect(efrWrites().filter(w => w.endsWith(':delete'))).toHaveLength(0)
  })

  it('P9-03: falha ao remover o antigo é reportada (500) e a OS não fica sem comissão', async () => {
    addRecs(rec('p1', 50))
    fake.failNext(EFR, 'del-fail', { op: 'delete' })
    await expect(run(manual())).rejects.toMatchObject({ statusCode: 500 })
    expect(has('p1')).toBe(true) // duplicidade temporária
    expect(orderRecs().some(r => Number(r.amount) === 100)).toBe(true) // novo existe
  })

  it('P9-04: a mensagem lista os ids que sobraram; duplicidade (150) é risco aceito e documentada', async () => {
    addRecs(rec('p1', 50))
    fake.failNext(EFR, 'del-fail', { op: 'delete' })
    const err = await run(manual()).catch(e => e) as { statusMessage?: string, message?: string }
    expect(`${err?.statusMessage ?? ''} ${err?.message ?? ''}`).toContain('p1')
    // Risco aceito: até a limpeza, o total fica duplicado (novo 100 + antigo 50) em vez de perder a comissão.
    expect(total()).toBe(150)
  })

  it('P9-05: dois pendentes antigos (30+20) removidos só depois do insert; um novo = 100', async () => {
    addRecs(rec('p1', 30), rec('p2', 20))
    await run(manual())
    const w = efrWrites()
    expect(w[0]).toBe(`${EFR}:insert`)
    expect(w.filter(x => x.endsWith(':delete'))).toHaveLength(2)
    expect(orderRecs().map(r => Number(r.amount))).toEqual([100])
  })

  it('P9-06: falha ao remover o 2º antigo: erro lista p2; novo existe, p1 removido, p2 permanece', async () => {
    addRecs(rec('p1', 30), rec('p2', 20))
    fake.failNext(EFR, 'del-fail', { op: 'delete', skip: 1 })
    const err = await run(manual()).catch(e => e) as { statusCode?: number, statusMessage?: string, message?: string }
    expect(err?.statusCode).toBe(500)
    const msg = `${err?.statusMessage ?? ''} ${err?.message ?? ''}`
    expect(msg).toContain('p2')
    expect(msg).not.toContain('p1')
    expect(has('p1')).toBe(false)
    expect(has('p2')).toBe(true)
    expect(orderRecs().some(r => Number(r.amount) === 100)).toBe(true)
  })

  it('P9-07: com registro pago do funcionário o recálculo é recusado e nada é escrito (400 hoje; 409 na PR-8)', async () => {
    addRecs(rec('p1', 50), rec('p2', 60, { status: 'paid', paid_at: '2026-03-12' }))
    const before = JSON.stringify(orderRecs())
    await expect(run(manual())).rejects.toMatchObject({ statusCode: 409 }) // PR-8: 400 -> 409
    expect(JSON.stringify(orderRecs())).toBe(before)
    expect(efrWrites()).toEqual([])
  })

  it('P9-08: fluxo automático (delta) nunca altera nem remove o pago de outro funcionário', async () => {
    fake.tables.service_orders![0]!.responsible_employees = [{ employee_id: 'e1' }, { employee_id: 'e2' }]
    addRecs(rec('p1', 60), rec('pd', 100, { employee_id: 'e2', status: 'paid', paid_at: '2026-03-12' }))
    await run()
    expect(fake.tables[EFR]!.find(r => r.id === 'pd')).toMatchObject({ amount: 100, status: 'paid', paid_at: '2026-03-12' })
    expect(fake.writes.filter(w => w.table === EFR && w.op !== 'insert').every(w => !w.filters.includes('id=pd'))).toBe(true)
    expect(orderRecs().filter(r => r.employee_id === 'e1').reduce((s, r) => s + Number(r.amount), 0)).toBe(100)
  })

  it('P9-09: direito zero com pendente: não insere, remove p1, sem erro, log com new_amount 0', async () => {
    fake.tables.service_orders![0]!.items = [{ id: 'it1', total_price: 0, cost_price: 0, quantity: 1 }]
    addRecs(rec('p1', 50))
    await run(manual())
    expect(efrWrites().filter(w => w.endsWith(':insert'))).toHaveLength(0)
    expect(has('p1')).toBe(false)
    expect(logEntries().at(-1)).toMatchObject({ previous_amount: 50, new_amount: 0 })
  })

  it('P9-10: registro soft-deletado é ignorado (fora do previous_amount, não removido); só o ativo é substituído', async () => {
    addRecs(rec('sd', 30, { deleted_at: '2026-03-12T00:00:00Z' }), rec('p1', 50))
    await run(manual())
    expect(fake.tables[EFR]!.some(r => r.id === 'sd')).toBe(true)
    expect(has('p1')).toBe(false)
    expect(logEntries().at(-1)).toMatchObject({ previous_amount: 50, new_amount: 100 })
  })

  it('P9-11: a remoção filtra organization_id e deleted_at; registro de outra org com mesmo service_order_id fica intacto', async () => {
    addRecs(rec('p1', 50), rec('ob', 70, { organization_id: 'org-b' }))
    await run(manual())
    const deletes = fake.writes.filter(w => w.table === EFR && w.op === 'delete')
    expect(deletes.length).toBeGreaterThan(0)
    for (const d of deletes) {
      expect(d.filters).toContain('organization_id=org-a')
      expect(d.filters).toContain('deleted_at is null')
    }
    expect(fake.tables[EFR]!.find(r => r.id === 'ob')).toMatchObject({ amount: 70, organization_id: 'org-b' })
  })

  it('P9-12: valor inalterado (pendente 50 = direito 50): fica 1 registro, sem duplicata', async () => {
    fake.tables.service_order_installments![0]!.amount = 500 // proporcional: direito liberado = 50
    addRecs(rec('p1', 50))
    await run(manual())
    expect(orderRecs()).toHaveLength(1)
    expect(total()).toBe(50)
  })

  it('P9-16: sem regra aplicável (zero sintetizado) com pendente: não insere, remove pendentes; pago recusa', async () => {
    mockRules([])
    vi.resetModules()
    addRecs(rec('p1', 50))
    await run(manual())
    expect(efrWrites().filter(w => w.endsWith(':insert'))).toHaveLength(0)
    expect(has('p1')).toBe(false)

    addRecs(rec('p3', 40), rec('p4', 10, { status: 'paid' }))
    await expect(run(manual())).rejects.toMatchObject({ statusCode: expect.any(Number) })
    expect(has('p3')).toBe(true)
    expect(has('p4')).toBe(true)
  })
})

describe('PR-9 concorrência (risco conhecido P1-4: sem UNIQUE/RPC)', () => {
  // Remover estes it.fails quando P1-4 existir (aí passam a it normal).
  it.fails('P9-13: duas liberações automáticas simultâneas deveriam totalizar 100 (hoje 200)', async () => {
    await concurrently(() => run(), () => run())
    expect(total()).toBe(100)
  })

  it.fails('P9-14: duas recalculações manuais simultâneas do mesmo funcionário deveriam terminar com 1 pendente (100)', async () => {
    addRecs(rec('p1', 50))
    await concurrently(() => run(manual()), () => run(manual()))
    expect(total()).toBe(100)
  })
})

describe('PR-9 endpoint generate-commissions', () => {
  it('P9-15: falha ao remover antigos: resposta de erro, sem evento/log de recálculo de sucesso', async () => {
    addRecs(rec('p1', 50))
    fake.failNext(EFR, 'del-fail', { op: 'delete' })
    const res = await call({ employeeId: 'e1', reason: 'ajuste' })
    expect(res.status).toBe(500)
    expect(fake.tables.service_order_events!.filter(e => e.event_type === 'commission.recalculated')).toHaveLength(0)
    expect(logEntries()).toHaveLength(0)
  })
})
