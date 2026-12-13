// Comissões — releaseServiceOrderCommissions (server/utils/service-order-commissions.ts)
// Cenários C-xx documentados em docs/testing/financial-core-test-analysis.md.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { releaseServiceOrderCommissions, previewCommissionRecalculation } from '../../../server/utils/service-order-commissions'

const ORG = 'org-a'
const rules = vi.hoisted(() => ({ byEmployee: new Map<string, unknown[]>(), byPlan: new Map<string, unknown[]>() }))

vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) =>
    new Map(ids.filter(id => rules.byEmployee.has(id)).map(id => [id, rules.byEmployee.get(id)!]))),
  resolveCommissionPlanRules: vi.fn(async (_s: unknown, _o: string, planId: string) => rules.byPlan.get(planId) ?? []),
  fetchCommissionPlan: vi.fn(async (_s: unknown, _o: string, planId: string) =>
    planId === 'plan-x' ? { id: 'plan-x', name: 'Plano X', active: true } : planId === 'plan-off' ? { id: 'plan-off', name: 'Off', active: false } : null)
}))

const pct = (amount: number, base = 'revenue', extra: Record<string, unknown> = {}) => ({
  id: `rule-${amount}-${base}`, plan_id: 'plan-1', version_id: 'v1', name: `${amount}%`,
  commission_type: 'percentage', commission_amount: amount, commission_base: base, category_ids: [], is_default: true, ...extra
})

let fake: FakeSupabase

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o1', organization_id: ORG, number: '100', status: 'completed', entry_date: '2026-03-10',
    total_amount: 1000, discount: 0, total_taxes_amount: 0, deleted_at: null,
    commission_release_mode: null, commission_manual_adjustments_log: [],
    responsible_employees: [{ employee_id: 'e1' }],
    items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1, category_id: null }],
    ...overrides
  }
}

function seed(o: Record<string, unknown> = {}, installments: Array<Record<string, unknown>> = [], records: Array<Record<string, unknown>> = []) {
  fake = createFakeSupabase({
    service_orders: [order(o)],
    employees: [
      { id: 'e1', organization_id: ORG, name: 'Ana', deleted_at: null },
      { id: 'e2', organization_id: ORG, name: 'Bruno', deleted_at: null },
      { id: 'e-del', organization_id: ORG, name: 'Removido', deleted_at: '2026-01-01' }
    ],
    service_order_installments: installments.map((i, n) => ({ id: `i${n}`, organization_id: ORG, service_order_id: 'o1', deleted_at: null, ...i })),
    employee_financial_records: records.map((r, n) => ({
      id: `r${n}`, organization_id: ORG, service_order_id: 'o1', employee_id: 'e1', record_type: 'commission',
      created_at: `2026-03-1${n}T10:00:00Z`, ...r
    }))
  })
}

const run = (extra: Record<string, unknown> = {}) =>
  releaseServiceOrderCommissions({ supabase: fake.client, organizationId: ORG, orderId: 'o1', userEmail: 'u@x.com', ...extra } as never)
const records = (employee = 'e1') => fake.tables.employee_financial_records!.filter(r => r.employee_id === employee)
const sum = (rows: Array<Record<string, unknown>>) => Number(rows.reduce((s, r) => s + Number(r.amount), 0).toFixed(2))

beforeEach(() => {
  rules.byEmployee = new Map([['e1', [pct(10)]], ['e2', [pct(5)]]])
  rules.byPlan = new Map()
})

describe('C1–C6: release proportional to amount received', () => {
  it('C1: nothing received → no commission', async () => {
    seed({}, [{ status: 'pending', amount: 1000 }])
    const r = await run()
    expect(r.commissions).toHaveLength(0)
    expect(records()).toHaveLength(0)
    expect(r.totalCommission).toBe(100) // o direito total é calculado mesmo sem recebimento
  })
  it('C2: 50% received → 50% of commission', async () => {
    seed({}, [{ status: 'paid', amount: 500 }, { status: 'pending', amount: 500 }])
    await run()
    expect(sum(records())).toBe(50)
  })
  it('C3: 100% received → full commission', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(100)
  })
  it('C4: received above total (ratio capped at 1) never pays more than the entitlement', async () => {
    seed({}, [{ status: 'paid', amount: 1500 }])
    await run()
    expect(sum(records())).toBe(100)
  })
  // Regra do dono (ajuste do C5 antigo "full libera tudo sem recebimento"): em 'full' a comissão é ZERO até o plano
  // existir; 100% quando existe linha `installment` ativa OU as linhas PAGAS cobrem o total. Adiantamento/avulso
  // pagos antes do plano não geram comissão. O 100% depende só do estado lido na liberação (sem parâmetro do chamador).
  it('C5: "full" without plan and without paid lines: zero commission', async () => {
    seed({ commission_release_mode: 'full' }, [{ status: 'pending', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(0)
  })
  it('C5b: "full" with a paid down payment only (no plan, not covering the total): zero, not 30 and not 100', async () => {
    seed({ commission_release_mode: 'full' }, [{ kind: 'down_payment', status: 'paid', amount: 300 }])
    await run()
    expect(sum(records())).toBe(0)
  })
  it('C5e: "full" with PAID lines covering the total (zero-balance completion): 100%', async () => {
    seed({ commission_release_mode: 'full' }, [{ kind: 'down_payment', status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(100)
  })
  it('C5c: "full" with a plan already created (installment line) keeps 100% on later calls', async () => {
    seed({ commission_release_mode: 'full' }, [{ kind: 'installment', status: 'pending', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(100)
  })
  it('C5d: proportional mode unchanged (300 of 1000 received = 30)', async () => {
    seed({ commission_release_mode: 'proportional' }, [{ kind: 'down_payment', status: 'paid', amount: 300 }])
    await run()
    expect(sum(records())).toBe(30)
  })
  it('C6: OS with total 0 generates no commission and no NaN', async () => {
    seed({ total_amount: 0, items: [{ id: 'it1', total_price: 0, quantity: 1 }] }, [{ status: 'paid', amount: 0 }])
    const r = await run()
    expect(records()).toHaveLength(0)
    expect(Number.isNaN(r.totalCommission)).toBe(false)
  })
})

describe('D4: comissão só é liberada com OS concluída', () => {
  it.each(['open', 'in_progress'])('automático em OS %s: nada liberado, estimada segue em commission_amount', async (status) => {
    seed({ status }, [{ status: 'paid', amount: 1000 }])
    const r = await run()
    expect(r.commissions).toHaveLength(0)
    expect(records()).toHaveLength(0)
    expect(r.totalCommission).toBe(100)
    expect(r.warnings.join(' ')).toMatch(/não está concluída/)
    expect(fake.tables.service_orders![0]!.commission_amount).toBe(100)
  })
  it('modo "full" em OS aberta: nada liberado', async () => {
    seed({ status: 'in_progress', commission_release_mode: 'full' }, [{ status: 'pending', amount: 1000 }])
    await run()
    expect(records()).toHaveLength(0)
  })
  it('modo "full" em OS concluída: libera o total quando as linhas pagas cobrem o total (ou há plano)', async () => {
    seed({ commission_release_mode: 'full' }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(100)
  })
  it('OS concluída: libera normalmente (guard não bloqueia chamadas legítimas)', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await run({ triggeringInstallmentId: 'i0' })
    expect(sum(records())).toBe(100)
  })
  it('OS aberta: comissão já liberada (paga) não é alterada; estorno de pendente segue permitido', async () => {
    seed({ status: 'open' }, [{ status: 'paid', amount: 500 }, { status: 'pending', amount: 500 }], [{ status: 'paid', amount: 50 }, { status: 'pending', amount: 20 }])
    await run()
    expect(records().map(r => [r.status, r.amount])).toEqual([['paid', 50]])
  })
  it.each(['invoiced', 'delivered'])('OS %s: pagar parcela libera a comissão proporcional', async (status) => {
    seed({ status }, [{ status: 'paid', amount: 500 }, { status: 'pending', amount: 500 }])
    const r = await run({ triggeringInstallmentId: 'i0' })
    expect(sum(records())).toBe(50)
    expect(r.warnings.join(' ')).not.toMatch(/não está concluída/)
  })
  it.each(['invoiced', 'delivered'])('recálculo manual e preview em OS %s: ok', async (status) => {
    seed({ status }, [{ status: 'paid', amount: 1000 }])
    await expect(previewCommissionRecalculation({ supabase: fake.client, organizationId: ORG, orderId: 'o1' })).resolves.toBeTruthy()
    await run({ recalculateAll: true, reason: 'conferir' })
    expect(sum(records())).toBe(100)
  })
  it('OS cancelled: automático não libera; manual e preview 409', async () => {
    seed({ status: 'cancelled' }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(records()).toHaveLength(0)
    await expect(run({ recalculateAll: true, reason: 'x' })).rejects.toMatchObject({ statusCode: 409 })
    await expect(previewCommissionRecalculation({ supabase: fake.client, organizationId: ORG, orderId: 'o1' })).rejects.toMatchObject({ statusCode: 409 })
  })
  it('P2: OS reaberta (completed -> open) com pendente e delta > 0: pendente inalterada e warning', async () => {
    seed({ status: 'open' }, [{ status: 'paid', amount: 1000 }], [{ status: 'pending', amount: 40 }])
    const r = await run()
    expect(records().map(x => [x.status, x.amount])).toEqual([['pending', 40]])
    expect(r.commissions).toHaveLength(0)
    expect(r.warnings.join(' ')).toMatch(/não está concluída/)
  })
  it('OS aberta: sem recebimento, registros existentes intactos', async () => {
    seed({ status: 'in_progress' }, [{ status: 'paid', amount: 1000 }], [{ status: 'paid', amount: 100 }])
    await run()
    expect(records().map(r => [r.status, r.amount])).toEqual([['paid', 100]])
  })
  it.each(['open', 'in_progress'])('recálculo manual (generate-commissions) em OS %s: 409 sem escrever', async (status) => {
    seed({ status }, [{ status: 'paid', amount: 1000 }])
    await expect(run({ recalculateAll: true, reason: 'conferir' })).rejects.toMatchObject({ statusCode: 409 })
    await expect(run({ employeeId: 'e1', reason: 'conferir' })).rejects.toMatchObject({ statusCode: 409 })
    expect(records()).toHaveLength(0)
    expect(fake.writes.filter(w => w.op !== 'select')).toHaveLength(0)
  })
  it('recálculo manual em OS concluída: ok', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await run({ recalculateAll: true, reason: 'conferir' })
    expect(sum(records())).toBe(100)
  })
  it.each(['open', 'in_progress'])('preview em OS %s: 409', async (status) => {
    seed({ status }, [{ status: 'paid', amount: 1000 }])
    await expect(previewCommissionRecalculation({ supabase: fake.client, organizationId: ORG, orderId: 'o1' })).rejects.toMatchObject({ statusCode: 409 })
  })
  it('preview em OS concluída: ok', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await expect(previewCommissionRecalculation({ supabase: fake.client, organizationId: ORG, orderId: 'o1' })).resolves.toBeTruthy()
  })
})

describe('D5: recálculo automático após edição da OS (KF-38)', () => {
  it('total reduzido: pendente reduzida, paga intacta, sem aviso', async () => {
    seed({ total_amount: 250, items: [{ id: 'it1', total_price: 250, cost_price: 0, quantity: 1, category_id: null }] },
      [{ status: 'paid', amount: 500 }], [{ status: 'pending', amount: 30 }, { status: 'paid', amount: 20 }])
    const r = await run()
    expect(r.warnings).toEqual([])
    expect(records().find(x => x.status === 'paid')!.amount).toBe(20)
    expect(sum(records().filter(x => x.status === 'pending'))).toBe(5)
  })
  it('total reduzido abaixo do já pago: pendente recolhida, paga intacta, aviso de reconciliação', async () => {
    seed({ total_amount: 100, items: [{ id: 'it1', total_price: 100, cost_price: 0, quantity: 1, category_id: null }] },
      [{ status: 'paid', amount: 500 }], [{ status: 'pending', amount: 30 }, { status: 'paid', amount: 20 }])
    const r = await run()
    expect(records()).toHaveLength(1)
    expect(records()[0]).toMatchObject({ status: 'paid', amount: 20 })
    expect(r.reconciliationRequired).toBe(true)
    expect(r.reconciliationEmployees).toEqual([{ employeeId: 'e1', name: 'Ana' }])
  })
})

describe('C7–C12: top-ups, idempotence and rounding', () => {
  it('C7: second paid installment tops up only the difference (never duplicates)', async () => {
    seed({}, [{ status: 'paid', amount: 500 }, { status: 'pending', amount: 500 }])
    await run()
    fake.tables.service_order_installments![1]!.status = 'paid'
    await run()
    expect(records()).toHaveLength(2)
    expect(sum(records())).toBe(100)
  })
  it('C8: calling twice with no change is idempotent', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await run()
    await run()
    expect(records()).toHaveLength(1)
    expect(sum(records())).toBe(100)
  })
  it('C9: 3 installments of 333,33/333,33/333,34 sum EXACTLY the commission (no cent lost)', async () => {
    seed({ total_amount: 1000 }, [{ status: 'paid', amount: 333.33 }, { status: 'pending', amount: 333.33 }, { status: 'pending', amount: 333.34 }])
    await run()
    fake.tables.service_order_installments![1]!.status = 'paid'
    await run()
    fake.tables.service_order_installments![2]!.status = 'paid'
    await run()
    expect(sum(records())).toBe(100)
  })
  it('C10: commission with cents (7% of 333,33) closes at 2 decimals without accumulating error', async () => {
    rules.byEmployee.set('e1', [pct(7)])
    seed({ total_amount: 333.33, items: [{ id: 'it1', total_price: 333.33, quantity: 1 }] }, [{ status: 'paid', amount: 333.33 }])
    await run()
    expect(sum(records())).toBe(23.33)
  })
  it('C11: two responsibles each receive their own rule', async () => {
    seed({ responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }] }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records('e1'))).toBe(100)
    expect(sum(records('e2'))).toBe(50)
  })
  it('C12: responsible without rule / deleted employee receives nothing', async () => {
    rules.byEmployee.delete('e2')
    seed({ responsible_employees: [{ employee_id: 'e2' }, { employee_id: 'e-del' }] }, [{ status: 'paid', amount: 1000 }])
    const r = await run()
    expect(fake.tables.employee_financial_records).toHaveLength(0)
    expect(r.warnings.length).toBeGreaterThan(0)
  })
})

describe('C13–C18: reversal (reverted receipts)', () => {
  it('C13: reversed receipt removes the corresponding pending commission', async () => {
    seed({}, [{ status: 'pending', amount: 1000 }], [{ amount: 100, status: 'pending' }])
    await run()
    expect(sum(records())).toBe(0)
  })
  it('C14: partial reversal reduces the last pending record', async () => {
    seed({}, [{ status: 'paid', amount: 500 }], [{ amount: 100, status: 'pending' }])
    await run()
    expect(sum(records())).toBe(50)
  })
  it('C15: commission ALREADY PAID is never deleted; excess becomes a reconciliation warning', async () => {
    seed({}, [{ status: 'pending', amount: 1000 }], [{ amount: 100, status: 'paid' }])
    const r = await run()
    expect(records()).toHaveLength(1)
    expect(records()[0]!.status).toBe('paid')
    expect(r.warnings.join(' ')).toMatch(/reconcilia/i)
  })
  it('C16: pending is consumed first; paid stays intact', async () => {
    seed({}, [{ status: 'paid', amount: 500 }], [{ amount: 50, status: 'paid' }, { amount: 50, status: 'pending' }])
    await run()
    expect(records().map(r => r.status)).toEqual(['paid'])
  })
  it('C17: OS from another organization/deleted → 404', async () => {
    seed({ deleted_at: '2026-01-01' })
    await expect(run()).rejects.toMatchObject({ statusCode: 404 })
  })
  it('C18: commission records from ANOTHER organization are not counted', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending', organization_id: 'org-b' }])
    await run()
    expect(fake.tables.employee_financial_records!.filter(r => r.organization_id === ORG)).toHaveLength(1)
  })
})

describe('C19–C26: calculation base, discount and items', () => {
  it('C19: discount reduces the commission base over revenue', async () => {
    seed({ total_amount: 900, discount: 100 }, [{ status: 'paid', amount: 900 }])
    await run()
    expect(sum(records())).toBe(90)
  })
  it('C20: profit base (revenue - cost)', async () => {
    rules.byEmployee.set('e1', [pct(10, 'profit')])
    seed({ items: [{ id: 'it1', total_price: 1000, cost_price: 400, quantity: 1 }] }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(60)
  })
  it('C21: cost greater than sale does not generate negative commission', async () => {
    rules.byEmployee.set('e1', [pct(10, 'profit')])
    seed({ items: [{ id: 'it1', total_price: 100, cost_price: 500, quantity: 1 }], total_amount: 100 }, [{ status: 'paid', amount: 100 }])
    await run()
    expect(records().every(r => Number(r.amount) >= 0)).toBe(true)
  })
  it('C22: OS without items generates no commission', async () => {
    seed({ items: [] }, [{ status: 'paid', amount: 1000 }])
    const r = await run()
    expect(r.commissions).toHaveLength(0)
  })
  it('C23: category rule only applies to items of the category', async () => {
    rules.byEmployee.set('e1', [pct(20, 'revenue', { id: 'cat', category_ids: ['c1'], is_default: false })])
    seed({ items: [{ id: 'a', total_price: 600, category_id: 'c1', quantity: 1 }, { id: 'b', total_price: 400, category_id: 'c2', quantity: 1 }] }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(120)
  })
  it('C24: fixed amount is per unit', async () => {
    rules.byEmployee.set('e1', [{ ...pct(0), commission_type: 'fixed_amount', commission_amount: 15 }])
    seed({ items: [{ id: 'a', total_price: 1000, quantity: 3 }] }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(45)
  })
  it('C25: stores the OS snapshot (commission_amount) with the full entitlement', async () => {
    seed({}, [{ status: 'pending', amount: 1000 }])
    await run()
    expect(fake.tables.service_orders![0]!.commission_amount).toBe(100)
  })
  it('C26: reference date comes from entry_date (month of the rule in force)', async () => {
    seed({ entry_date: '2026-03-31' }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(records()[0]!.reference_date).toBe('2026-03-31')
  })
})

describe('C27–C34: manual recalculation and override', () => {
  it('C27: manual recalculation requires a reason', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await expect(run({ employeeId: 'e1' })).rejects.toMatchObject({ statusCode: 400 })
  })
  it('C28: manual recalculation for someone who already has PAID commission is blocked', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'paid' }])
    await expect(run({ employeeId: 'e1', reason: 'teste' })).rejects.toMatchObject({ statusCode: 409 }) // PR-8: 400 -> 409
  })
  it('C29: manual recalculation consolidates pending items into a single line and logs it', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 30, status: 'pending' }, { amount: 20, status: 'pending' }])
    await run({ employeeId: 'e1', reason: 'ajuste', userName: 'Admin' })
    expect(records()).toHaveLength(1)
    expect(sum(records())).toBe(100)
    const log = fake.tables.service_orders![0]!.commission_manual_adjustments_log as Array<Record<string, unknown>>
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ employee_id: 'e1', previous_amount: 50, new_amount: 100, reason: 'ajuste' })
  })
  it('C30: manual recalculation of one employee does not touch the one of another employee', async () => {
    seed({ responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }] }, [{ status: 'paid', amount: 1000 }], [{ amount: 10, status: 'pending', employee_id: 'e2' }])
    await run({ employeeId: 'e1', reason: 'x' })
    expect(sum(records('e2'))).toBe(10)
  })
  it('C31: override without employeeId → 400; without plan → 400; inactive/nonexistent plan → 400', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await expect(run({ overrideAction: 'apply' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(run({ employeeId: 'e1', reason: 'x', overrideAction: 'apply' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(run({ employeeId: 'e1', reason: 'x', overrideAction: 'apply', overrideCommissionPlanId: 'plan-off' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(run({ employeeId: 'e1', reason: 'x', overrideAction: 'apply', overrideCommissionPlanId: 'nope' })).rejects.toMatchObject({ statusCode: 400 })
  })
  it('C32: override applies the rules of the chosen plan and persists for future payments', async () => {
    rules.byPlan.set('plan-x', [pct(30)])
    seed({}, [{ status: 'paid', amount: 500 }, { status: 'pending', amount: 500 }])
    await run({ employeeId: 'e1', reason: 'acordo', overrideAction: 'apply', overrideCommissionPlanId: 'plan-x' })
    expect(sum(records())).toBe(150)
    fake.tables.service_order_installments![1]!.status = 'paid'
    await run() // pagamento posterior continua usando o override
    expect(sum(records())).toBe(300)
  })
  it('C33: removing override without an active override → 400', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }])
    await expect(run({ employeeId: 'e1', reason: 'x', overrideAction: 'remove' })).rejects.toMatchObject({ statusCode: 400 })
  })
  it('C34: no responsibles → empty response with warning, no error', async () => {
    seed({ responsible_employees: [] }, [{ status: 'paid', amount: 1000 }])
    const r = await run()
    expect(r.commissions).toEqual([])
    expect(r.warnings).toHaveLength(1)
  })
})

describe('C35–C36: real incidents (docs/finance/auditoria-arredondamento-comissoes-2026-09-10.md)', () => {
  it('C35: per-item rounding drifts at most 1 cent per item (3 × 33,33 at 10%)', async () => {
    seed({ total_amount: 99.99, items: [1, 2, 3].map(n => ({ id: `i${n}`, total_price: 33.33, quantity: 1 })) }, [{ status: 'paid', amount: 99.99 }])
    await run()
    const exact = 99.99 * 0.1
    expect(Math.abs(sum(records()) - exact)).toBeLessThanOrEqual(0.03 + 1e-9)
  })
  // KF-36 / COM-14 (decisão): incidente de 10/09/2026 — o recálculo manual de quem ficou sem regra aplicável zerou
  // R$ 7.130,99 de pendentes sem aviso. Decisão: regra zero APAGA os pendentes, mas só depois do preview que avisa
  // (zeroCommission + recordsToRemove) e da confirmação na tela; o recálculo exige motivo e fica no log da OS.
  it('KF-36: preview warns zero commission and lists the pending records that will be removed', async () => {
    rules.byEmployee.delete('e1')
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending' }])
    const preview = await previewCommissionRecalculation({ supabase: fake.client, organizationId: ORG, orderId: 'o1', employeeId: 'e1' })
    const entry = preview.employees.find(e => e.employeeId === 'e1')!
    expect(entry).toMatchObject({ zeroCommission: true, zeroReason: 'no_plan_on_date', recalculable: true, newRecord: null })
    expect(entry.recordsToRemove).toMatchObject([{ id: 'r0', amount: 100, status: 'pending' }])
    expect(sum(records())).toBe(100) // preview não escreve
  })
  it('KF-36: manual recalculation without applicable rule needs a reason (no silent deletion)', async () => {
    rules.byEmployee.delete('e1')
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending' }])
    await expect(run({ employeeId: 'e1' })).rejects.toMatchObject({ statusCode: 400 })
    expect(sum(records())).toBe(100)
  })
  it('KF-36: confirmed manual recalculation without applicable rule removes the pending and logs the reason', async () => {
    rules.byEmployee.delete('e1')
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending' }])
    await run({ employeeId: 'e1', reason: 'conferência', userName: 'Admin' })
    expect(sum(records())).toBe(0)
    const log = fake.tables.service_orders![0]!.commission_manual_adjustments_log as Array<Record<string, unknown>>
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ employee_id: 'e1', previous_amount: 100, new_amount: 0, reason: 'conferência' })
  })
  it('KF-36: with a PAID record the manual recalculation is blocked (409) and nothing is removed', async () => {
    rules.byEmployee.delete('e1')
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 40, status: 'paid' }, { amount: 60, status: 'pending' }])
    await expect(run({ employeeId: 'e1', reason: 'x' })).rejects.toMatchObject({ statusCode: 409 })
    expect(sum(records())).toBe(100)
  })
})

describe('COM-8 / COM-14: automatic branch after reversal (characterization)', () => {
  // COM-8 (decisão: intencional): estornado (soft delete) não conta como existente; novo recebimento gera NOVO pendente.
  it('COM-8: receipt after a reversed (soft-deleted) commission generates a NEW pending record', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'paid', deleted_at: '2026-03-20T10:00:00Z' }])
    await run()
    const active = records().filter(r => !r.deleted_at)
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({ status: 'pending', amount: 100 })
    expect(records()).toHaveLength(2) // o estornado segue no histórico
  })
  it('COM-8: reversed record is not duplicated nor revived on a second run (idempotent)', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'paid', deleted_at: '2026-03-20T10:00:00Z' }])
    await run()
    await run()
    expect(records().filter(r => !r.deleted_at)).toHaveLength(1)
    expect(sum(records().filter(r => !r.deleted_at))).toBe(100)
  })
  it('COM-8: an ACTIVE paid record plus a reversed one counts only the active (no double release)', async () => {
    seed({}, [{ status: 'paid', amount: 1000 }], [
      { amount: 100, status: 'paid' },
      { amount: 100, status: 'paid', deleted_at: '2026-03-20T10:00:00Z' }
    ])
    await run()
    expect(records().filter(r => !r.deleted_at)).toHaveLength(1)
  })
})

describe('COM-9: pending created before the plan existed (rule validity by OS date)', () => {
  // Sem regra vigente na data da OS (plano posterior), o fluxo automático recolhe o pendente; o pago nunca é tocado.
  it('COM-9: pending of a responsible with no rule in force on the OS date is collected by the automatic flow', async () => {
    rules.byEmployee.delete('e1')
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending' }])
    await run()
    expect(sum(records())).toBe(0)
  })
  it('COM-9: paid stays intact; only the pending of the employee without rule is collected; others untouched', async () => {
    rules.byEmployee.delete('e1')
    seed({ responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }] }, [{ status: 'paid', amount: 1000 }], [
      { amount: 40, status: 'paid' },
      { amount: 60, status: 'pending' },
      { amount: 50, status: 'pending', employee_id: 'e2' }
    ])
    await run()
    expect(records('e1').map(r => r.status)).toEqual(['paid'])
    expect(sum(records('e1'))).toBe(40)
    expect(sum(records('e2'))).toBe(50)
  })
  it('COM-9: employee WITH a rule in force on the OS date keeps receiving the commission', async () => {
    seed({ entry_date: '2026-03-10' }, [{ status: 'paid', amount: 1000 }])
    await run()
    expect(sum(records())).toBe(100)
  })
})

describe('Known loose ends (KF-24 to KF-26) — the test describes the correct behavior', () => {
  // KF-24: o recebido é somado só das parcelas 'paid'; o valor já recebido numa parcela 'partial' é ignorado.
  it.fails('KF-24: PARTIAL installment already received releases the proportional commission', async () => {
    seed({}, [{ status: 'partial', amount: 1000 }])
    fake.tables.financial_transactions = [
      { id: 't1', organization_id: ORG, service_order_installment_id: 'i0', type: 'income', status: 'paid', amount: 600, deleted_at: null }
    ]
    await run()
    expect(sum(records())).toBe(60)
  })
  // KF-25: funcionário que deixou de ser responsável pela OS mantém a comissão pendente antiga.
  // PR-12 (RM-01): convertido de it.fails para teste normal; vermelho até a implementação.
  it('KF-25: whoever left the responsibles list loses the still-pending commission', async () => {
    seed({ responsible_employees: [{ employee_id: 'e2' }] }, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending', employee_id: 'e1' }])
    await run()
    expect(sum(records('e1'))).toBe(0)
  })
  // KF-26: se a regra passa a render 0 (ex.: plano desativado), o pendente antigo não é recolhido no fluxo automático.
  // PR-12 (RM-02): convertido de it.fails para teste normal; vermelho até a implementação.
  it('KF-26: rule that now yields 0 reverts the pending commission (automatic flow)', async () => {
    rules.byEmployee.delete('e1')
    seed({}, [{ status: 'paid', amount: 1000 }], [{ amount: 100, status: 'pending' }])
    await run()
    expect(sum(records())).toBe(0)
  })
})

describe('DI-11-02: full sem plano não reduz comissão pendente em chamadas que só aumentam', () => {
  it('pendente legada (100%) com só 300 pago: run automático mantém; allowReduction (estorno/exclusão) reduz', async () => {
    seed({ commission_release_mode: 'full' }, [{ kind: 'down_payment', status: 'paid', amount: 300 }], [{ status: 'pending', amount: 100 }])
    await run()
    expect(sum(records())).toBe(100)
    await run({ allowReduction: true })
    expect(sum(records())).toBe(0)
  })
  it('proportional: o recálculo automático continua reduzindo (inalterado)', async () => {
    seed({ commission_release_mode: 'proportional' }, [{ kind: 'down_payment', status: 'paid', amount: 300 }], [{ status: 'pending', amount: 100 }])
    await run()
    expect(sum(records())).toBe(30)
  })
})
