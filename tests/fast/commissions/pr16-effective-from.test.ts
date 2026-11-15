// PR-16 (P2-4, Q15, Q-I): vigência por data de entrada da OS via versões de regra (effective_from).
// Fonte: docs/architecture/comissoes-us08-p24-desenho.md (parte B). Escritos ANTES do código (red).
// Decisões ADOTADAS (propostas, ainda não aprovadas pelo PO):
//  - vigência SOMENTE em versões de regra; sem vigência na atribuição; sem migration.
//  - D2: effectiveFrom deve ser YYYY-MM-DD real e dia 01; senão 400 (não normaliza).
//  - D3: mês passado e futuro aceitos (retroativo só gera delta no próximo Recalcular; pagos nunca mudam).
//  - Conflito por período ao criar versão/plano: findCommissionConflicts no effectiveFrom novo e em cada
//    effective_from posterior dos planos do funcionário; 409.
//  - D1: atribuição valida de hoje em diante (hoje + pontos de mudança futuros); passado NÃO bloqueia.
//  - UNIQUE(plan_id, effective_from) violado na corrida => 409 (hoje 500).
//  - D5: sem versão/plano na data da OS => comissão zero com zeroReason 'no_plan_on_date' (motivo existente mantido).
// Relógio fixo em 2026-11-15 (mês corrente = 2026-11-01).
// Os grupos EF-0x (unit/contrato/integração) caracterizam o que já existe e devem passar; EF-V/C/U/A (handlers) são red.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'
import { resolveEffectiveCommissionVersion, type CommissionRuleVersionRecord } from '../../../lib/utils/employee-commission-engine'
import { previewCommissionRecalculation, releaseServiceOrderCommissions } from '../../../server/utils/service-order-commissions'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
const refDates = vi.hoisted(() => ({ list: [] as string[] }))

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
// Passa direto para a implementação real, só registrando o referenceDate recebido.
vi.mock('../../../server/utils/employee-commission-plans', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../server/utils/employee-commission-plans')>()
  return {
    ...actual,
    resolveEmployeeCommissionRulesForEmployees: vi.fn((...args: Parameters<typeof actual.resolveEmployeeCommissionRulesForEmployees>) => {
      refDates.list.push(String(args[3])); return actual.resolveEmployeeCommissionRulesForEmployees(...args)
    }),
    resolveCommissionPlanRules: vi.fn((...args: Parameters<typeof actual.resolveCommissionPlanRules>) => {
      refDates.list.push(String(args[3])); return actual.resolveCommissionPlanRules(...args)
    })
  }
})

installNitroGlobals()
await installServerUtilsGlobals()

const ORG = 'org-a'
const VERSIONS = 'server/api/commissions/[id]/versions.post.ts'
const ASSIGN = 'server/api/commissions/[id]/assignments.post.ts'
const CREATE = 'server/api/commissions/index.post.ts'
const ROOT = process.cwd()

type Row = Record<string, any>
interface RuleSeed { id: string, amount?: number, cats?: string[], def?: boolean }
interface VerSeed { plan: string, id: string, from: string, rules: RuleSeed[] }

function seed(opts: { versions: VerSeed[], assignments?: Array<[string, string]>, extra?: Record<string, Row[]> }) {
  const rules: Row[] = []
  const ruleCats: Row[] = []
  for (const v of opts.versions) {
    v.rules.forEach((r, n) => {
      rules.push({
        id: r.id, version_id: v.id, name: r.id, commission_type: 'percentage', commission_amount: r.amount ?? 10,
        commission_base: 'revenue', is_default: !!r.def, sort_order: n
      })
      for (const c of r.cats ?? []) ruleCats.push({ rule_id: r.id, category_id: c })
    })
  }
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: ORG, role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [{ id: 'a1', code: 'commissions.update', deleted_at: null }, { id: 'a2', code: 'commissions.create', deleted_at: null }],
    role_actions: [{ role_id: 'r', action_id: 'a1', is_granted: true }, { role_id: 'r', action_id: 'a2', is_granted: true }],
    employees: ['e1', 'e2'].map(id => ({ id, organization_id: ORG, name: id.toUpperCase(), deleted_at: null })),
    product_categories: ['c1', 'c2', 'c3'].map(id => ({ id, organization_id: ORG, name: id })),
    employee_commission_plans: ['pA', 'pB', 'pF'].map(id => ({ id, organization_id: ORG, name: id, active: true, deleted_at: null })),
    employee_commission_rule_versions: opts.versions.map(v => ({ id: v.id, plan_id: v.plan, effective_from: v.from })),
    employee_commission_rules: rules,
    employee_commission_rule_categories: ruleCats,
    employee_commission_plan_assignments: (opts.assignments ?? []).map(([plan_id, employee_id], n) => ({
      id: `as${n}`, plan_id, employee_id, active: true, deleted_at: null
    })),
    service_orders: [], service_order_installments: [], employee_financial_records: [], service_order_events: [],
    ...opts.extra
  })
}

const post = (file: string, params: Record<string, string>, body: unknown) =>
  callHandler(file, fakeEvent({ method: 'POST', cookies: { 'sb-access-token': 'tok' }, params, body }))
const rule = (cats: string[], amount = 10) => ({ commissionType: 'percentage', commissionAmount: amount, commissionBase: 'revenue', categoryIds: cats })
const defRule = (amount = 10) => ({ commissionType: 'percentage', commissionAmount: amount, commissionBase: 'revenue', isDefault: true })
const newVersion = (plan: string, effectiveFrom: string | undefined, rules: unknown[]) =>
  post(VERSIONS, { id: plan }, { effectiveFrom, rules })
const versionsOf = (plan: string) => fake.tables.employee_commission_rule_versions!.filter(v => v.plan_id === plan)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-15T12:00:00Z'))
  refDates.list = []
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

// ---------------------------------------------------------------------------------------------------------------
describe('EF unidade: resolveEffectiveCommissionVersion (já existe; regressão)', () => {
  const v = (id: string, effective_from: string) => ({ id, plan_id: 'p', effective_from }) as CommissionRuleVersionRecord
  const versions = [v('v1', '2026-01-01'), v('v2', '2026-06-01')]
  const at = (d: string, list = versions) => resolveEffectiveCommissionVersion(list, d)?.id ?? null

  it('EF-01: data anterior à primeira versão => null', () => expect(at('2025-12-01')).toBeNull())
  it('EF-02: exatamente no effective_from vale a versão (limite inclusivo)', () => {
    expect(at('2026-01-01')).toBe('v1')
    expect(at('2026-06-01')).toBe('v2')
  })
  it('EF-03: entre versões vale a anterior; depois da última vale a última', () => {
    expect(at('2026-05-01')).toBe('v1')
    expect(at('2030-01-01')).toBe('v2')
  })
  it('EF-04: só versão futura => null; ordem do array não importa', () => {
    expect(at('2026-11-01', [v('f', '2027-01-01')])).toBeNull()
    expect(at('2026-07-01', [versions[1]!, versions[0]!])).toBe('v2')
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe('EF contrato: nenhum caminho de OS usa o mês corrente como referência', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : []
  })
  const files = [...walk(join(ROOT, 'server/api')), ...walk(join(ROOT, 'server/utils'))]
    // rules.get (consulta "vigente hoje", referenceDate opcional) não é caminho de OS: fora do contrato.
    .filter(f => !/server\/utils\/employee-commission-plans\.ts$|server\/api\/commissions\//.test(f.replace(/\\/g, '/')))
    .map(f => ({ f: f.replace(/\\/g, '/').replace(`${ROOT.replace(/\\/g, '/')}/`, ''), src: readFileSync(f, 'utf8') }))
  const pathFiles = files.filter(({ src }) =>
    /resolveEmployeeCommissionRulesForEmployees\(|resolveCommissionPlanRules\(|releaseServiceOrderCommissions\(|previewCommissionRecalculation\(|calculateCommissionEntitlements\(/.test(src))

  it('EF-05: o contrato enxerga os 4 caminhos (geração, liberação, recálculo, preview)', () => {
    const names = pathFiles.map(x => x.f)
    expect(names).toContain('server/api/service-orders/index.post.ts')
    expect(names).toContain('server/utils/service-order-commissions.ts')
    expect(names).toContain('server/api/service-orders/[id]/generate-commissions.post.ts')
  })

  it('EF-06: nenhum arquivo desses caminhos referencia currentCommissionMonthStart', () => {
    const offenders = pathFiles.filter(({ src }) => src.includes('currentCommissionMonthStart')).map(x => x.f)
    expect(offenders).toEqual([])
  })

  it('EF-07: toda chamada de resolução de regras nesses caminhos passa referenceDate explícito (sem o default do mês atual)', () => {
    const bad: string[] = []
    for (const { f, src } of pathFiles) {
      for (const m of src.matchAll(/await\s+(resolveEmployeeCommissionRulesForEmployees|resolveCommissionPlanRules)\(/g)) {
        const window = src.slice(m.index!, m.index! + 600)
        const call = window.split(/\n\s*\)\s*\n/)[0] ?? window
        if (!/referenceDate/.test(call)) bad.push(`${f}:${m[1]}`)
      }
    }
    expect(bad).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe('EF integração: regra resolvida pela entry_date da OS (relógio em 2026-11)', () => {
  const order = (id: string, entry_date: string, responsibles = ['e1']): Row => ({
    id, organization_id: ORG, number: id, status: 'completed', entry_date, total_amount: 1000, discount: 0, total_taxes_amount: 0,
    deleted_at: null, commission_release_mode: null, commission_manual_adjustments_log: [],
    responsible_employees: responsibles.map(employee_id => ({ employee_id })),
    items: [{ id: `it-${id}`, total_price: 1000, cost_price: 0, quantity: 1, category_id: null }]
  })
  const paidInstallment = (id: string): Row => ({ id: `i-${id}`, organization_id: ORG, service_order_id: id, deleted_at: null, status: 'paid', amount: 1000 })
  const A = [
    { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', amount: 10, def: true }] },
    { plan: 'pA', id: 'vA2', from: '2026-06-01', rules: [{ id: 'rA2', amount: 20, def: true }] }
  ]
  const seedOrders = (orders: Row[], versions: VerSeed[] = A, assignments: Array<[string, string]> = [['pA', 'e1']]) =>
    seed({ versions, assignments, extra: { service_orders: orders, service_order_installments: orders.map(o => paidInstallment(o.id)) } })
  const preview = (orderId: string, employeeId = 'e1') =>
    previewCommissionRecalculation({ supabase: fake.client, organizationId: ORG, orderId } as never)
      .then(d => d.employees.find(e => e.employeeId === employeeId)!)

  it('EF-10: OS em meses com versões distintas usam a versão vigente na entry_date de cada uma', async () => {
    seedOrders([order('o-mar', '2026-03-10'), order('o-jul', '2026-07-05'), order('o-jun', '2026-06-01')])
    expect((await preview('o-mar')).newAmount).toBe(100)
    expect((await preview('o-jul')).newAmount).toBe(200)
    expect((await preview('o-jun')).newAmount).toBe(200) // limite: dia 1 do mês da versão
  })

  it('EF-11: OS anterior à primeira versão => comissão zero com zeroReason no diff', async () => {
    seedOrders([order('o-old', '2025-12-20')])
    const e = await preview('o-old')
    expect(e.newAmount).toBe(0)
    expect(e.newRecord).toBeNull()
    expect(e.zeroCommission).toBe(true)
    expect(e.zeroReason).toBe('no_plan_on_date')
  })

  it('EF-12: plano atribuído cuja única versão começa DEPOIS da OS => zero com zeroReason (D5: mesmo motivo)', async () => {
    seedOrders([order('o-mar', '2026-03-10', ['e2'])],
      [{ plan: 'pF', id: 'vF', from: '2027-01-01', rules: [{ id: 'rF', amount: 50, def: true }] }], [['pF', 'e2']])
    const e = await preview('o-mar', 'e2')
    expect(e.newAmount).toBe(0)
    expect(e.zeroReason).toBe('no_plan_on_date')
  })

  it('EF-13: mudar de versão no mês corrente não altera OS antiga (referência não é o mês atual)', async () => {
    seedOrders([order('o-mar', '2026-03-10')], [...A, { plan: 'pA', id: 'vA3', from: '2026-11-01', rules: [{ id: 'rA3', amount: 90, def: true }] }])
    expect((await preview('o-mar')).newAmount).toBe(100)
  })

  it('EF-14: paridade preview x recálculo x liberação: mesma entry_date => mesmo referenceDate e mesmo valor', async () => {
    seedOrders([order('o-mar', '2026-03-20')])
    refDates.list = []
    const diff = await preview('o-mar')
    const previewRefs = [...refDates.list]
    refDates.list = []
    await releaseServiceOrderCommissions({
      supabase: fake.client, organizationId: ORG, orderId: 'o-mar', userEmail: 'u@x.com', recalculateAll: true, reason: 'paridade'
    } as never)
    const recalcRefs = [...refDates.list]
    refDates.list = []
    await releaseServiceOrderCommissions({ supabase: fake.client, organizationId: ORG, orderId: 'o-mar', userEmail: 'u@x.com' } as never)
    const releaseRefs = [...refDates.list]

    expect(previewRefs.length).toBeGreaterThan(0)
    for (const refs of [previewRefs, recalcRefs, releaseRefs]) expect(new Set(refs)).toEqual(new Set(['2026-03-01']))
    expect(diff.newAmount).toBe(100)
    const live = fake.tables.employee_financial_records!.filter(r => r.service_order_id === 'o-mar' && r.employee_id === 'e1' && !r.deleted_at)
    expect(live.reduce((s, r) => s + Number(r.amount), 0)).toBe(100)
  })

  it('EF-15: comissão paga nunca é alterada ao criar versão retroativa e recalcular', async () => {
    seedOrders([order('o-mar', '2026-03-10')])
    fake.tables.employee_financial_records!.push({
      id: 'cm-paid', organization_id: ORG, service_order_id: 'o-mar', employee_id: 'e1', record_type: 'commission',
      status: 'paid', amount: 100, created_at: '2026-03-12T10:00:00Z', financial_transaction_id: 'ft1', deleted_at: null
    })
    const created = await newVersion('pA', '2026-03-01', [defRule(30)])
    expect(created.status).toBe(200) // D3: retroativo aceito
    const e = await preview('o-mar')
    expect(e.hasPaid).toBe(true)
    expect(e.recalculable).toBe(false)
    expect(e.notRecalculableReason).toBe('paid')
    await releaseServiceOrderCommissions({
      supabase: fake.client, organizationId: ORG, orderId: 'o-mar', userEmail: 'u@x.com', recalculateAll: true, reason: 'retro'
    } as never).catch(() => {})
    const paid = fake.tables.employee_financial_records!.find(r => r.id === 'cm-paid')!
    expect(paid).toMatchObject({ status: 'paid', amount: 100, financial_transaction_id: 'ft1' })
    expect(fake.writes.filter(w => w.table === 'employee_financial_records' && (w.op === 'update' || w.op === 'delete')
      && w.filters.some(f => f.includes('cm-paid')))).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe('EF handlers: versions.post (validação de effectiveFrom)', () => {
  beforeEach(() => seed({ versions: [{ plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] }] }))

  it('EF-V01 (D2): dia diferente de 1 => 400 e nada gravado', async () => {
    const r = await newVersion('pA', '2026-03-15', [rule(['c1'])])
    expect(r.status).toBe(400)
    expect(versionsOf('pA')).toHaveLength(1)
  })

  it.each(['abc', '2026-13-01', '2026-02-30', '2026-3-1', '03/01/2026', '2026-03'])(
    'EF-V02: effectiveFrom inválido %j => 400 (não 500 do banco)', async (bad) => {
      const r = await newVersion('pA', bad, [rule(['c1'])])
      expect(r.status).toBe(400)
      expect(versionsOf('pA')).toHaveLength(1)
    })

  it('EF-V03 (D3): mês passado dia 1 é aceito', async () => {
    const r = await newVersion('pA', '2026-03-01', [rule(['c1'], 15)])
    expect(r.status).toBe(200)
    expect(versionsOf('pA').map(v => v.effective_from)).toContain('2026-03-01')
  })

  it('EF-V04 (D3): mês futuro dia 1 é aceito', async () => {
    const r = await newVersion('pA', '2027-05-01', [rule(['c1'], 15)])
    expect(r.status).toBe(200)
    expect(versionsOf('pA').map(v => v.effective_from)).toContain('2027-05-01')
  })

  it('EF-V05: vazio => default mês corrente (dia 1)', async () => {
    const r = await newVersion('pA', undefined, [rule(['c1'], 15)])
    expect(r.status).toBe(200)
    expect(versionsOf('pA').map(v => v.effective_from)).toContain('2026-11-01')
  })

  it('EF-V06: mesma data em versão existente => 409 (mantido)', async () => {
    expect((await newVersion('pA', '2026-01-01', [rule(['c1'])])).status).toBe(409)
  })

  it('EF-U01: UNIQUE(plan_id, effective_from) violado na corrida (insert falha após o pré-check) => 409, não 500', async () => {
    fake.failNext('employee_commission_rule_versions',
      'duplicate key value violates unique constraint "employee_commission_rule_versions_plan_id_effective_from_key"', { op: 'insert' })
    const r = await newVersion('pA', '2027-02-01', [rule(['c1'])])
    expect(r.status).toBe(409)
  })
})

describe('EF handlers: commissions/index.post (plano novo com versão inicial)', () => {
  beforeEach(() => seed({ versions: [] }))

  it('EF-V07: effectiveFrom com dia != 1 => 400 e nenhum plano é criado', async () => {
    const before = fake.tables.employee_commission_plans!.length
    const r = await post(CREATE, {}, { name: 'Novo', effectiveFrom: '2026-03-15', rules: [rule(['c1'])] })
    expect(r.status).toBe(400)
    expect(fake.tables.employee_commission_plans!.length).toBe(before)
    expect(fake.tables.employee_commission_rule_versions!).toHaveLength(0)
  })

  it('EF-V08: effectiveFrom inválido => 400', async () => {
    expect((await post(CREATE, {}, { name: 'Novo', effectiveFrom: 'abc', rules: [rule(['c1'])] })).status).toBe(400)
  })

  it('EF-V09: dia 1 passado/futuro é aceito', async () => {
    expect((await post(CREATE, {}, { name: 'Passado', effectiveFrom: '2026-01-01', rules: [rule(['c1'])] })).status).toBe(200)
    expect((await post(CREATE, {}, { name: 'Futuro', effectiveFrom: '2027-01-01', rules: [rule(['c1'])] })).status).toBe(200)
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe('EF handlers: conflito por período ao criar versão (findCommissionConflicts nos pontos de mudança)', () => {
  // e1 está nos planos pA (c1) e pB (c2). pA ganha versão futura em 2027-03 cobrindo c3.
  const base = (): VerSeed[] => [
    { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] },
    { plan: 'pA', id: 'vA2', from: '2027-03-01', rules: [{ id: 'rA2', cats: ['c1', 'c3'] }] },
    { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c2'] }] }
  ]
  beforeEach(() => seed({ versions: base(), assignments: [['pA', 'e1'], ['pB', 'e1']] }))

  it('EF-C01: nova versão de pB cobrindo c1 (já coberta por pA hoje) => 409', async () => {
    const r = await newVersion('pB', '2026-12-01', [rule(['c1'])])
    expect(r.status).toBe(409)
    expect(versionsOf('pB')).toHaveLength(1)
  })

  it('EF-C02: nova versão de pB sem sobreposição em nenhum ponto => 200', async () => {
    const r = await newVersion('pB', '2026-12-01', [rule(['c2'], 12)])
    expect(r.status).toBe(200)
  })

  it('EF-C03: colide só DEPOIS (pA passa a cobrir c3 em 2027-03) => 409 apesar de não haver conflito no effectiveFrom', async () => {
    const r = await newVersion('pB', '2026-12-01', [rule(['c3'])])
    expect(r.status).toBe(409)
    expect(versionsOf('pB')).toHaveLength(1)
  })

  it('EF-C04: versão de pB futura (2027-06) cobrindo c3: pA já cobre c3 a partir de 2027-03 => 409', async () => {
    expect((await newVersion('pB', '2027-06-01', [rule(['c3'])])).status).toBe(409)
  })

  it('EF-C05: versão de pB ANTES da cobertura de c3 e que a deixa de cobrir depois não conflita (pontos futuros usam a regra de pB vigente em cada ponto)', async () => {
    // pB v 2026-12 cobre c3 (ok até 2027-03), mas em 2027-03 pA cobre c3 => ainda conflita. Para não conflitar, pB precisa trocar antes.
    const ok = await newVersion('pB', '2027-03-01', [rule(['c2'])]) // em 2027-03 pB volta a c2: sem sobreposição com pA(c1,c3)
    expect(ok.status).toBe(200)
  })

  it('EF-C06: retroativo (2026-02) conflitante também é barrado (ponto = effectiveFrom novo)', async () => {
    expect((await newVersion('pB', '2026-02-01', [rule(['c1'])])).status).toBe(409)
  })

  it('EF-C07: duas regras padrão (catch-all) ao mesmo tempo para o mesmo funcionário => 409', async () => {
    seed({
      versions: [
        { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', def: true }] },
        { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c2'] }] }
      ],
      assignments: [['pA', 'e1'], ['pB', 'e1']]
    })
    expect((await newVersion('pB', '2026-12-01', [defRule()])).status).toBe(409)
  })

  it('EF-C08: plano sem funcionário atribuído não tem o que conflitar => 200', async () => {
    seed({ versions: base() , assignments: [['pA', 'e1']] }) // pB sem atribuídos
    expect((await newVersion('pB', '2026-12-01', [rule(['c1'])])).status).toBe(200)
  })

  it('EF-C09: conflito afeta só quem está nos dois planos (e2 só em pB não bloqueia)', async () => {
    seed({ versions: base(), assignments: [['pA', 'e1'], ['pB', 'e2']] })
    expect((await newVersion('pB', '2026-12-01', [rule(['c1'])])).status).toBe(200)
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe('EF handlers: assignments.post (D1: vale de hoje em diante, incluindo mudanças futuras)', () => {
  const assign = (plan: string, employeeId = 'e1') => post(ASSIGN, { id: plan }, { employeeId })
  const active = (plan: string) => fake.tables.employee_commission_plan_assignments!.filter(a => a.plan_id === plan && a.active)

  it('EF-A01: sem conflito em nenhuma data => 200 (mantido)', async () => {
    seed({
      versions: [
        { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] },
        { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c2'] }] }
      ],
      assignments: [['pA', 'e1']]
    })
    expect((await assign('pB')).status).toBe(200)
  })

  it('EF-A02: sem conflito hoje, mas pA passa a cobrir c2 em 2027-02 => 409 e nada atribuído', async () => {
    seed({
      versions: [
        { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] },
        { plan: 'pA', id: 'vA2', from: '2027-02-01', rules: [{ id: 'rA2', cats: ['c1', 'c2'] }] },
        { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c2'] }] }
      ],
      assignments: [['pA', 'e1']]
    })
    const r = await assign('pB')
    expect(r.status).toBe(409)
    expect(active('pB')).toHaveLength(0)
  })

  it('EF-A03: versão FUTURA do plano candidato colide com o plano atual do funcionário => 409', async () => {
    seed({
      versions: [
        { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] },
        { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c3'] }] },
        { plan: 'pB', id: 'vB2', from: '2027-01-01', rules: [{ id: 'rB2', cats: ['c1'] }] }
      ],
      assignments: [['pA', 'e1']]
    })
    expect((await assign('pB')).status).toBe(409)
  })

  it('EF-A04 (D1): conflito apenas no PASSADO não bloqueia a atribuição', async () => {
    seed({
      versions: [
        { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] },
        { plan: 'pA', id: 'vA2', from: '2026-06-01', rules: [{ id: 'rA2', cats: ['c3'] }] }, // c1 só até 2026-05
        { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c1'] }] }
      ],
      assignments: [['pA', 'e1']]
    })
    // pB cobre c1 desde 2026-01; pA cobria c1 até 2026-05 (conflito passado), hoje pA cobre c3.
    expect((await assign('pB')).status).toBe(200)
  })

  it('EF-A05: conflito hoje continua barrando (mantido)', async () => {
    seed({
      versions: [
        { plan: 'pA', id: 'vA1', from: '2026-01-01', rules: [{ id: 'rA1', cats: ['c1'] }] },
        { plan: 'pB', id: 'vB1', from: '2026-01-01', rules: [{ id: 'rB1', cats: ['c1'] }] }
      ],
      assignments: [['pA', 'e1']]
    })
    expect((await assign('pB')).status).toBe(409)
  })
})
