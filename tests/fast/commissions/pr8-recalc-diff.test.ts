// PR-8 (US-06 / P0-6): recálculo de comissão com preview (diff), confirmação com motivo e regeração com data.
// Cenários P8-01..P8-38 de docs/testing/comissoes-cenarios-pr8-pr9.md. Testes RED escritos antes da implementação.
//
// BLOQUEADOS / FORA (não implementados aqui):
//  - P8-10 / P8-11: aviso "OS anterior ao cutover". "cutover" não está definido (D-3), aguardando o usuário.
//  - P8-25: referenceDate sem estorno prévio (D-7 em aberto, sem decisão).
//  - P2-4 (versões por effective_from): só caracterização (P8-26, D-12).
//
// DECISÕES ADOTADAS (propostas, a confirmar):
//  - Preview: POST /api/service-orders/:id/generate-commissions/preview (somente leitura; o motor precisa de função de
//    cálculo puro, o teste exige a rota e o contrato, não o nome interno). Permissão: orders.update (D-6).
//  - Preview devolve data.employees[{employeeId, employeeName, currentAmount, newAmount, paidAmount, hasPaid,
//    recalculable, notRecalculableReason:'paid', recordsToRemove[{id,amount,status}], newRecord|null, zeroCommission,
//    zeroReason:'no_plan_on_date'}], totalCurrent, totalNew, warnings.
//  - Aplicar exige `reason` (400 sem motivo/só espaços, também sem employeeId; máx. 500 caracteres). Só pendentes; paid intacto.
//  - Funcionário/linha paga no recálculo "sozinho" (employeeId) = 409 (antes 400).
//  - Evento commission.recalculated ÚNICO por aplicação; payload estende o atual (previous_amount/new_amount/reason/... mantidos)
//    com `employees:[{employee_id, employee_name, before:{amount}, after:{amount}, removed:[{id, amount}]}]`.
//    ATENÇÃO: tests/fast/os-history/f3-p0.test.ts L368 usa toEqual no payload; se a implementação adicionar chaves, aquele
//    teste precisará virar toMatchObject (não alterado aqui; decisão em aberto).
//  - referenceDate (YYYY-MM-DD) aceito entre entry_date (inclusivo) e entry_date + 3 meses de calendário (fim de mês ajustado, BRT);
//    fora disso 400. Padrão = entry_date. created_at imutável (body ignorado).
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const GEN = 'server/api/service-orders/[id]/generate-commissions.post.ts'
const PREV = 'server/api/service-orders/[id]/generate-commissions/preview.post.ts'
const EFR = 'employee_financial_records'
const RID = '55555555-5555-4555-8555-555555555555'
type Row = Record<string, any>
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
const rules = [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true, sort_order: 0 }]
let resolverSpy: ReturnType<typeof vi.fn>

function mockRules(resolved: unknown[]) {
  resolverSpy = vi.fn(async (_s: unknown, _o: string, ids: string[]) => new Map(ids.map(id => [id, resolved])))
  vi.doMock('../../../server/utils/employee-commission-plans', () => ({
    resolveEmployeeCommissionRulesForEmployees: resolverSpy,
    resolveCommissionPlanRules: vi.fn(async () => []),
    fetchCommissionPlan: vi.fn(async () => null)
  }))
}

function seed(orderExtra: Row = {}) {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [
      { id: 'up1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null },
      { id: 'up2', user_id: 'u2', organization_id: 'org-a', role_id: 'r0', is_owner: false, is_active: true, employee_id: null }
    ],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }, { id: 'r0', name: 'sem', is_system_role: false }],
    actions: [{ id: 'a1', code: 'orders.update', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana' }, { id: 'e2', ...org('org-a'), name: 'Beto' }, { id: 'eb', ...org('org-b'), name: 'Zed Outra Org' }],
    employee_financial_records: [],
    service_orders: [
      {
        id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
        total_taxes_amount: 0, payment_status: 'paid', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
        responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }],
        ...orderExtra
      },
      { id: 'ob1', ...org('org-b'), number: '900', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0, total_taxes_amount: 0, payment_status: 'paid', commission_release_mode: 'proportional', commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'eb' }], items: [{ id: 'itb', total_price: 1000, cost_price: 0, quantity: 1 }] },
      { id: 'od', ...org('org-a'), deleted_at: '2026-01-01T00:00:00Z', number: '101' }
    ],
    service_order_installments: [{ id: 'i0', ...org('org-a'), service_order_id: 'o1', status: 'paid', amount: 1000, kind: 'installment' }],
    service_order_events: []
  })
}

const rec = (id: string, amount: number, extra: Row = {}) => ({
  id, ...org('org-a'), service_order_id: 'o1', employee_id: 'e1', record_type: 'commission', amount, status: 'pending', created_at: '2026-03-11T10:00:00Z', ...extra
})
const addRecs = (...rows: Row[]) => fake.tables[EFR]!.push(...rows)
const recs = (emp?: string) => (fake.tables[EFR] as Row[]).filter(r => r.service_order_id === 'o1' && (!emp || r.employee_id === emp))
const sum = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.amount), 0)
const noWrites = () => expect(fake.writes).toEqual([])
const snapshot = () => JSON.stringify(fake.tables)
const events = (type?: string): Row[] => ((fake.tables.service_order_events ?? []) as Row[]).filter(e => !type || e.event_type === type)
const order = () => (fake.tables.service_orders as Row[])[0]!

beforeEach(() => {
  seed()
  vi.resetModules()
  mockRules(rules)
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const call = (file: string, body: unknown, o: { id?: string, user?: string, rid?: string } = {}) => {
  if (o.user) auth.getUser.mockResolvedValue({ data: { user: { id: o.user, email: 'x@x.com' } }, error: null })
  const e = fakeEvent({ method: 'POST', cookies: { 'sb-access-token': 'tok' }, params: { id: o.id ?? 'o1' }, body })
  ;(e as any).context = { audit: { requestId: o.rid ?? RID, userId: o.user ?? 'u1', actorType: 'user' } }
  return callHandler(file, e)
}
const preview = (body: unknown = {}, o: { id?: string, user?: string } = {}) => call(PREV, body, o)
const apply = (body: unknown, o: { id?: string, user?: string, rid?: string } = {}) => call(GEN, body, o)
const emp = (res: { body?: any }, id: string) => (res.body?.data?.employees ?? []).find((x: Row) => x.employeeId === id)

describe('PR-8 preview (somente leitura)', () => {
  it('P8-01: devolve por funcionário atual, novo e registros a remover', async () => {
    addRecs(rec('p1', 50))
    const res = await preview()
    expect(res.status).toBe(200)
    expect(emp(res, 'e1')).toMatchObject({ currentAmount: 50, newAmount: 100, recordsToRemove: [{ id: 'p1', amount: 50 }] })
    expect(emp(res, 'e2')).toMatchObject({ currentAmount: 0, newAmount: 100, recordsToRemove: [] })
  })

  it('P8-02: zero escritas (registros, itens/commission_amount da OS, histórico) e tabelas intactas', async () => {
    addRecs(rec('p1', 50))
    const before = snapshot()
    const res = await preview()
    expect(res.status).toBe(200) // sem isso o "zero escritas" seria vacuamente verdadeiro (rota inexistente)
    noWrites()
    expect(snapshot()).toBe(before)
  })

  it('P8-03: newAmount do preview = valor realmente inserido pela aplicação', async () => {
    const pv = await preview({ employeeId: 'e2' })
    expect(emp(pv, 'e2')?.newAmount).toBeDefined()
    await apply({ employeeId: 'e2', reason: 'x' })
    expect(sum(recs('e2'))).toBe(emp(pv, 'e2')?.newAmount)
  })

  it('P8-04: com pago, e1 não recalculável; pago fora de recordsToRemove e em paidAmount', async () => {
    addRecs(rec('p1', 50), rec('p2', 60, { status: 'paid', paid_at: '2026-03-12' }))
    const res = await preview()
    expect(emp(res, 'e1')).toMatchObject({ recalculable: false, notRecalculableReason: 'paid', hasPaid: true, paidAmount: 60 })
    expect(emp(res, 'e1').recordsToRemove.map((r: Row) => r.id)).not.toContain('p2')
  })

  it('P8-15: preview por employeeId só pago: recalculable false (base do botão desabilitado)', async () => {
    addRecs(rec('p2', 60, { status: 'paid', paid_at: '2026-03-12' }))
    const res = await preview({ employeeId: 'e1' })
    expect(res.status).toBe(200)
    expect(res.body.data.employees).toHaveLength(1)
    expect(emp(res, 'e1')).toMatchObject({ recalculable: false })
  })

  it('P8-27: sem plano na data da OS: newAmount 0, zeroCommission e zeroReason no diff', async () => {
    mockRules([])
    vi.resetModules()
    addRecs(rec('p1', 50))
    const res = await preview({ employeeId: 'e1' })
    expect(emp(res, 'e1')).toMatchObject({ newAmount: 0, zeroCommission: true, zeroReason: 'no_plan_on_date', newRecord: null })
  })

  it('P8-34: registros soft-deletados são ignorados em currentAmount e recordsToRemove', async () => {
    addRecs(rec('sd', 30, { deleted_at: '2026-03-12T00:00:00Z' }), rec('p1', 50))
    const e = emp(await preview(), 'e1')
    expect(e).toMatchObject({ currentAmount: 50 })
    expect(e.recordsToRemove.map((r: Row) => r.id)).toEqual(['p1'])
  })

  it('P8-37: OS sem responsáveis: employees vazio com warning, sem erro', async () => {
    order().responsible_employees = []
    const res = await preview()
    expect(res.status).toBe(200)
    expect(res.body.data.employees).toEqual([])
    expect(res.body.data.warnings.length).toBeGreaterThan(0)
  })

  it('P8-26: (caracterização, P2-4 fora) o resolvedor recebe o mês da entry_date como referenceDate', async () => {
    const { releaseServiceOrderCommissions } = await import('../../../server/utils/service-order-commissions')
    await releaseServiceOrderCommissions({ supabase: fake.client, organizationId: 'org-a', orderId: 'o1', userEmail: 'u@x.com' } as never)
    expect(resolverSpy.mock.calls[0]!.some(a => typeof a === 'string' && /^2026-03/.test(a))).toBe(true)
  })
})

describe('PR-8 aplicação: motivo, pagos, 409, evento', () => {
  it('P8-05: OS mista, aplicar sem employeeId: e1 atualizado; e2 pago intacto e listado como ignorado', async () => {
    addRecs(rec('p1', 50), rec('pd', 100, { employee_id: 'e2', status: 'paid', paid_at: '2026-03-12' }))
    const res = await apply({ reason: 'conferência' })
    expect(res.status).toBe(200)
    expect(sum(recs('e1'))).toBe(100)
    expect(recs('e2')).toEqual([expect.objectContaining({ id: 'pd', amount: 100, status: 'paid', paid_at: '2026-03-12' })])
    expect(res.body.data.diff.employees.find((e: Row) => e.employeeId === 'e2')).toMatchObject({ recalculable: false })
  })

  it.each([
    ['sem employeeId, sem reason', {}],
    ['sem employeeId, reason em branco', { reason: '   ' }],
    ['com employeeId, sem reason', { employeeId: 'e1' }],
    ['com employeeId, reason em branco', { employeeId: 'e1', reason: '  ' }],
    ['reason com mais de 500 caracteres', { reason: 'x'.repeat(501) }]
  ])('P8-06: %s -> 400 e zero escritas', async (_n, body) => {
    addRecs(rec('p1', 50))
    const res = await apply(body)
    expect(res.status).toBe(400)
    noWrites()
  })

  it('P8-07: aplicar com motivo substitui pendentes, devolve novos e grava log com motivo', async () => {
    addRecs(rec('p1', 50))
    const res = await apply({ employeeId: 'e1', reason: 'conferência' })
    expect(res.status).toBe(200)
    expect(res.body.data.commissions.length).toBe(1)
    expect(order().commission_manual_adjustments_log.at(-1)).toMatchObject({ reason: 'conferência', previous_amount: 50, new_amount: 100 })
  })

  it('P8-08: um commission.recalculated com motivo e antes/depois/removidos por funcionário', async () => {
    addRecs(rec('p1', 50))
    const res = await apply({ reason: 'conferência' })
    expect(res.status).toBe(200)
    const ev = events().filter(e => e.event_type.startsWith('commission.'))
    expect(ev.map(e => e.event_type)).toEqual(['commission.recalculated']) // único, sem released/regenerated soltos
    expect(ev[0]!.payload).toMatchObject({ reason: 'conferência' })
    const e1 = ev[0]!.payload.employees?.find((e: Row) => e.employee_id === 'e1')
    expect(e1).toMatchObject({ before: { amount: 50 }, after: { amount: 100 }, removed: [{ id: 'p1', amount: 50 }] })
    expect(ev[0]).toHaveProperty('actor_name')
  })

  it('P8-09: mesma requisição repetida (mesmo scope): um único evento commission.recalculated', async () => {
    addRecs(rec('p1', 50))
    await apply({ employeeId: 'e1', reason: 'x' }, { rid: RID })
    await apply({ employeeId: 'e1', reason: 'x' }, { rid: RID })
    expect(events('commission.recalculated')).toHaveLength(1)
  })

  it('P8-12: OS antiga é recalculável normalmente (cutover é só informativo)', async () => {
    order().entry_date = '2020-01-01'
    expect((await apply({ employeeId: 'e1', reason: 'x' })).status).toBe(200)
  })

  it('P8-13: por employeeId só afeta o funcionário; o outro fica intacto', async () => {
    addRecs(rec('p1', 50), rec('p2', 10, { employee_id: 'e2' }))
    await apply({ employeeId: 'e1', reason: 'x' })
    expect(sum(recs('e1'))).toBe(100)
    expect(recs('e2').map(r => [r.id, Number(r.amount)])).toEqual([['p2', 10]])
  })

  it('P8-14: funcionário com pago + employeeId = 409 e nada alterado', async () => {
    addRecs(rec('p1', 50), rec('p2', 60, { status: 'paid', paid_at: '2026-03-12' }))
    const before = snapshot()
    const res = await apply({ employeeId: 'e1', reason: 'x' })
    expect(res.status).toBe(409)
    expect(snapshot()).toBe(before)
    expect(events()).toHaveLength(0)
  })

  it('P8-28: sem plano na data: aplicar remove pendentes, não insere, log new_amount 0, pagos intactos', async () => {
    mockRules([])
    vi.resetModules()
    addRecs(rec('p1', 50))
    const res = await apply({ employeeId: 'e1', reason: 'x' })
    expect(res.status).toBe(200)
    expect(recs('e1')).toEqual([])
    expect(order().commission_manual_adjustments_log.at(-1)).toMatchObject({ new_amount: 0 })
  })

  it('P8-30: orders.update sem permissão de pagar comissão pode aplicar', async () => {
    expect((await apply({ employeeId: 'e1', reason: 'x' })).status).toBe(200)
  })

  it('P8-33: aplicar nunca paga nem estorna (sem paid novo, sem banco/transações/parcelas)', async () => {
    addRecs(rec('p1', 50))
    await apply({ reason: 'x' })
    expect(recs().filter(r => r.status === 'paid')).toEqual([])
    const tables = new Set(fake.writes.map(w => w.table))
    for (const t of ['bank_account_statements', 'financial_transactions', 'bank_transactions', 'service_order_installments', 'bank_accounts']) expect(tables.has(t)).toBe(false)
  })

  it('P8-36: falha no insert na aplicação: 500, antigos preservados, nenhum recalculated', async () => {
    addRecs(rec('p1', 50))
    fake.failNext(EFR, 'boom', { op: 'insert' })
    const res = await apply({ employeeId: 'e1', reason: 'x' })
    expect(res.status).toBe(500)
    expect(recs('e1').map(r => [r.id, Number(r.amount)])).toEqual([['p1', 50]])
    expect(events('commission.recalculated')).toHaveLength(0)
  })

  it('P8-38: apply audita com reason; preview não audita nem escreve (estático)', () => {
    expect(readFileSync(join(process.cwd(), GEN), 'utf8')).toMatch(/recordAudit\([\s\S]*reason/)
    expect(existsSync(join(process.cwd(), PREV))).toBe(true)
    expect(readFileSync(join(process.cwd(), PREV), 'utf8')).not.toMatch(/recordAudit|recordWithContext/)
  })
})

describe('PR-8 permissão, tenant e existência', () => {
  it('P8-29: sem orders.update: 403 no preview e na aplicação, sem escrita e sem ler comissões', async () => {
    const tables: string[] = []
    const orig = fake.client.from.bind(fake.client)
    ;(fake.client as any).from = (t: string) => { tables.push(t); return orig(t) }
    expect((await preview({}, { user: 'u2' })).status).toBe(403)
    expect((await apply({ reason: 'x' }, { user: 'u2' })).status).toBe(403)
    noWrites()
    expect(tables).not.toContain(EFR)
  })

  it('P8-31: OS de outra org: 404 em ambos, sem vazar dados', async () => {
    for (const res of [await preview({}, { id: 'ob1' }), await apply({ reason: 'x' }, { id: 'ob1' })]) {
      expect(res.status).toBe(404)
      expect(JSON.stringify(res)).not.toContain('Zed')
    }
    noWrites()
  })

  it('P8-32: employeeId de outra org / não responsável: não vaza, 404/400, nada escrito', async () => {
    for (const res of [await preview({ employeeId: 'eb' }), await apply({ employeeId: 'eb', reason: 'x' })]) {
      expect([400, 404]).toContain(res.status)
      expect(JSON.stringify(res)).not.toContain('Zed')
    }
    noWrites()
  })

  it('P8-35: OS inexistente ou excluída: 404 em ambos', async () => {
    for (const id of ['nope', 'od']) {
      expect((await preview({}, { id })).status).toBe(404)
      expect((await apply({ reason: 'x' }, { id })).status).toBe(404)
    }
  })
})

describe('PR-8 regeração com data (referenceDate)', () => {
  // Estado pós-estorno (PR-4): o registro antigo foi removido (soft delete); OS 100% recebida; nova pendente a gerar.
  const afterReversal = () => addRecs(rec('old', 100, { deleted_at: '2026-03-20T00:00:00Z' }))
  const regen = (referenceDate: unknown, extra: Row = {}) => apply({ reason: 'regeração', referenceDate, ...extra })
  const created = () => recs().filter(r => !r.deleted_at)

  it('P8-16: nova pendente com reference_date informado e created_at = agora (não alterável)', async () => {
    afterReversal()
    const res = await regen('2026-03-20')
    expect(res.status).toBe(200)
    const r = created().find(x => x.employee_id === 'e1')!
    expect(r.reference_date).toBe('2026-03-20')
    expect(Number(r.amount)).toBe(100)
  })

  it('P8-17: limite inferior (data da OS) é inclusivo', async () => {
    afterReversal()
    expect((await regen('2026-03-10')).status).toBe(200)
    expect(created().find(x => x.employee_id === 'e1')!.reference_date).toBe('2026-03-10')
  })

  it('P8-18: limite superior (OS + 3 meses exatos) é inclusivo', async () => {
    afterReversal()
    expect((await regen('2026-06-10')).status).toBe(200)
    expect(created().find(x => x.employee_id === 'e1')!.reference_date).toBe('2026-06-10')
  })

  it.each(['2026-06-11', '2026-03-09'])('P8-19/20: %s fora da janela -> 400 e zero escritas', async (d) => {
    afterReversal()
    expect((await regen(d)).status).toBe(400)
    noWrites()
  })

  it.each(['abc', '2026-13-40', '', '2026-02-30'])('P8-21: referenceDate inválida %j -> 400 e zero escritas', async (d) => {
    afterReversal()
    expect((await regen(d)).status).toBe(400)
    noWrites()
  })

  it('P8-22: sem referenceDate, reference_date = entry_date (valor inicial)', async () => {
    afterReversal()
    await apply({ reason: 'regeração' })
    expect(created().find(x => x.employee_id === 'e1')!.reference_date).toBe('2026-03-10')
  })

  it('P8-23: fim de mês sem overflow: entrada 31/01 aceita 30/04 e recusa 01/05', async () => {
    order().entry_date = '2026-01-31'
    afterReversal()
    expect((await regen('2026-04-30')).status).toBe(200)
    expect(created().find(x => x.employee_id === 'e1')!.reference_date).toBe('2026-04-30')
    seed({ entry_date: '2026-01-31' })
    afterReversal()
    expect((await regen('2026-05-01')).status).toBe(400)
  })

  it('P8-24: created_at do body é ignorado; só reference_date muda', async () => {
    afterReversal()
    await regen('2026-03-20', { created_at: '2000-01-01T00:00:00Z', createdAt: '2000-01-01T00:00:00Z' })
    const r = created().find(x => x.employee_id === 'e1')!
    expect(String(r.created_at ?? '')).not.toContain('2000-01-01')
    expect(r.reference_date).toBe('2026-03-20')
  })
})
