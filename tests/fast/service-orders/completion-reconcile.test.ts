// D7 (plano recebimento OS, 2.6): reconciliação automática ao concluir a OS (POST /api/service-orders, transição -> completed).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) =>
    new Map(ids.map(id => [id, [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true }]]))),
  resolveCommissionPlanRules: vi.fn(async () => []),
  fetchCommissionPlan: vi.fn(async () => null)
}))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const SAVE = 'server/api/service-orders/index.post.ts'
const PROCESS = 'server/api/service-orders/[id]/process-payment.post.ts'
const item = (total: number) => ({ id: 'it1', description: 'Serviço', quantity: 1, unit_price: total, total_price: total, cost_price: 0 })

function seed(over: Record<string, unknown> = {}, installments: Array<Record<string, unknown>> = []) {
  fake = createFakeSupabase({
    organizations: [{ id: 'org-a', commission_release_mode: 'full' }],
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: [
      { id: 'a1', code: 'orders.pay', deleted_at: null },
      { id: 'a2', code: 'orders.update', deleted_at: null }
    ],
    role_actions: ['a1', 'a2'].map(action_id => ({ role_id: 'r', action_id, is_granted: true })),
    service_orders: [{
      id: 'o1', organization_id: 'org-a', number: 'OS100', status: 'in_progress', entry_date: '2026-03-10', total_amount: 1000,
      discount: 0, total_taxes_amount: 0, payment_status: 'pending', deleted_at: null, commission_release_mode: 'proportional',
      commission_manual_adjustments_log: [], responsible_employees: [{ employee_id: 'e1' }], items: [item(1000)], ...over
    }],
    employees: [{ id: 'e1', organization_id: 'org-a', name: 'Ana', deleted_at: null }],
    service_order_installments: installments.map((i, n) => ({ id: `i${n}`, organization_id: 'org-a', service_order_id: 'o1', deleted_at: null, ...i })),
    bank_accounts: [{ id: 'acc-a', organization_id: 'org-a', current_balance: 0 }],
    bank_account_statements: [],
    financial_transactions: [],
    financial_categories: [],
    employee_financial_records: [],
    service_order_events: [],
    appointments: []
  })
  // Sinal pago = transação paga vinculada (é o que o recálculo de payment_status soma).
  for (const [n, i] of installments.entries()) {
    if (i.status === 'paid') fake.tables.financial_transactions!.push({ id: `t${n}`, organization_id: 'org-a', service_order_installment_id: `i${n}`, amount: i.amount, type: 'income', status: 'paid', deleted_at: null })
  }
}

const save = (orderData: Record<string, unknown>) => callHandler(SAVE, fakeEvent({ method: 'POST', cookies, body: { orderId: 'o1', orderData } }))
const order = () => fake.tables.service_orders!.find(o => o.id === 'o1')!
const commission = () => Number(fake.tables.employee_financial_records!.reduce((s, r) => s + Number(r.amount), 0).toFixed(2))
const reconEvents = () => fake.tables.service_order_events!.filter(e => e.event_type === 'payment.plan_reconciled_on_completion')
const down = (amount: number) => ({ kind: 'down_payment', installment_number: 1, amount, status: 'paid' })

beforeEach(() => {
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('D7: reconciliação ao concluir', () => {
  it.each(['full', 'proportional'] as const)('saldo zero (modo da org %s): comissão integral, flags, evento e payment_status paid', async (mode) => {
    seed({}, [down(1000)])
    fake.tables.organizations![0]!.commission_release_mode = mode
    const r = await save({ status: 'completed' })
    expect(r.status).toBe(200)
    expect(order()).toMatchObject({ status: 'completed', payment_status: 'paid', is_installment: true, installment_count: 1, commission_release_mode: mode })
    expect(fake.tables.service_order_installments).toHaveLength(1)
    expect(commission()).toBe(100)
    expect(reconEvents()).toHaveLength(1)
    expect(reconEvents()[0]!.payload).toMatchObject({ total_amount: 1000, received_total: 1000, installment_count: 1 })
  })

  it('saldo > 0: nada é reconciliado (sem flags, comissão ou evento)', async () => {
    seed({}, [down(400)])
    const r = await save({ status: 'completed' })
    expect(r.status).toBe(200)
    expect(order()).toMatchObject({ status: 'completed', payment_status: 'pending' })
    expect(Boolean(order().is_installment)).toBe(false)
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it('sem recebimento algum: nada', async () => {
    seed({}, [])
    await save({ status: 'completed' })
    expect(Boolean(order().is_installment)).toBe(false)
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it('saldo negativo: status muda, aviso, sem bloquear nem liberar', async () => {
    seed({}, [down(1200)])
    const r = await save({ status: 'completed' })
    expect(r.status).toBe(200)
    expect(order().status).toBe('completed')
    expect((r.body as { warnings: string[] }).warnings.join(' ')).toContain('maior que o valor final')
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it('concluir -> reabrir -> concluir: sem comissão nem evento duplicados', async () => {
    seed({}, [down(1000)])
    await save({ status: 'completed' })
    await save({ status: 'in_progress' })
    await save({ status: 'completed' })
    expect(order().status).toBe('completed')
    expect(commission()).toBe(100)
    expect(fake.tables.employee_financial_records).toHaveLength(1)
    expect(reconEvents()).toHaveLength(1)
  })

  it('edição que já estava concluída (status reenviado) não reconcilia', async () => {
    seed({ status: 'completed' }, [down(1000)])
    await save({ status: 'completed', notes: 'x' })
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it('paridade: mesma comissão e payment_status que o caminho manual (process-payment reconciliar)', async () => {
    seed({}, [down(1000)])
    await save({ status: 'completed' })
    const viaCompletion = { commission: commission(), payment: order().payment_status, records: fake.tables.employee_financial_records!.map(r => ({ e: r.employee_id, a: r.amount })) }

    seed({ status: 'completed' }, [down(1000)])
    const r = await callHandler(PROCESS, fakeEvent({ method: 'POST', cookies, params: { id: 'o1' }, body: {} }))
    expect(r.status).toBe(200)
    expect({ commission: commission(), payment: order().payment_status, records: fake.tables.employee_financial_records!.map(x => ({ e: x.employee_id, a: x.amount })) }).toEqual(viaCompletion)
  })

  it('falha na reconciliação: status muda e vira warning', async () => {
    seed({}, [down(1000)])
    const real = fake.client.from.bind(fake.client)
    ;(fake.client as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      if (t === 'service_order_installments') throw new Error('installments down')
      return real(t)
    }
    const r = await save({ status: 'completed' })
    expect(r.status).toBe(200)
    expect(order().status).toBe('completed')
    expect((r.body as { warnings: string[] }).warnings.join(' ')).toContain('Failed to reconcile payment on completion')
    expect(commission()).toBe(0)
  })

  it('conclusão que também muda insumo da comissão (D5): uma única liberação na requisição', async () => {
    seed({}, [down(1000)])
    const r = await save({ status: 'completed', items: [{ ...item(1000), cost_price: 100 }] })
    expect(r.status).toBe(200)
    expect(reconEvents()).toHaveLength(1)
    expect(fake.tables.employee_financial_records).toHaveLength(1)
    expect(fake.tables.service_order_events!.filter(e => e.event_type === 'commission.released')).toHaveLength(1)
    expect((r.body as { commissionsStale: boolean }).commissionsStale).toBe(false)
  })
})

describe('D7 (gates): recebido real, concorrência, salto de status, falha', () => {
  const reversed = (amount: number) => ({ kind: 'down_payment', installment_number: 1, amount, status: 'pending' }) // adiantamento estornado
  const warningsOf = (r: { body?: unknown }) => (r.body as { warnings: string[] }).warnings

  it.each(['full', 'proportional'] as const)('F1: adiantamento estornado (linha pendente) + concluir (modo %s): sem flags, comissão nem evento', async (mode) => {
    seed({}, [reversed(1000)])
    fake.tables.organizations![0]!.commission_release_mode = mode
    expect((await save({ status: 'completed' })).status).toBe(200)
    expect(order().status).toBe('completed')
    expect(Boolean(order().is_installment)).toBe(false)
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it.each(['full', 'proportional'] as const)('OS 1000, adiantamento 1000 estornado (linha pendente), concluir, Receber: 409 com a mensagem, sem comissão nem flags (%s)', async (mode) => {
    seed({}, [reversed(1000)])
    fake.tables.organizations![0]!.commission_release_mode = mode
    await save({ status: 'completed' })
    const r = await callHandler(PROCESS, fakeEvent({ method: 'POST', cookies, params: { id: 'o1' }, body: { paymentMethod: 'pix', bankAccountId: 'acc-a' } }))
    expect(r.status).toBe(409)
    expect(r.error?.statusMessage).toContain('O valor total já está lançado em uma linha pendente')
    expect(commission()).toBe(0)
    expect(Boolean(order().is_installment)).toBe(false)
    expect(reconEvents()).toHaveLength(0)
  })

  it('F1: adiantamento parcialmente estornado (600 pago + extra 400 pendente; ou linha parcial): não reconcilia', async () => {
    seed({}, [down(600), { kind: 'extra', installment_number: 2, amount: 400, status: 'pending' }])
    await save({ status: 'completed' })
    expect(Boolean(order().is_installment)).toBe(false)
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)

    seed({}, [{ kind: 'down_payment', installment_number: 1, amount: 1000, status: 'partial' }])
    await save({ status: 'completed' })
    expect(Boolean(order().is_installment)).toBe(false)
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it('extra pago + down_payment pago somando o total: reconcilia (2 linhas)', async () => {
    seed({}, [down(600), { kind: 'extra', installment_number: 2, amount: 400, status: 'paid' }])
    await save({ status: 'completed' })
    expect(order()).toMatchObject({ is_installment: true, installment_count: 2, payment_status: 'paid' })
    expect(commission()).toBe(100)
    expect(reconEvents()).toHaveLength(1)
  })

  it.each(['invoiced', 'delivered'] as const)('F4: salto in_progress -> %s com saldo zero reconcilia', async (status) => {
    seed({}, [down(1000)])
    expect((await save({ status })).status).toBe(200)
    expect(order()).toMatchObject({ status, is_installment: true, payment_status: 'paid' })
    expect(commission()).toBe(100)
    expect(reconEvents()).toHaveLength(1)
  })

  it('F4: completed -> invoiced (já liberável) não reconcilia de novo', async () => {
    seed({ status: 'completed' }, [down(1000)])
    await save({ status: 'invoiced' })
    expect(commission()).toBe(0)
    expect(reconEvents()).toHaveLength(0)
  })

  it('F2: a conclusão grava a auditoria das comissões criadas (uma vez só, mesmo com D5 na requisição)', async () => {
    seed({}, [down(1000)])
    const calls: unknown[] = []
    const mod = await import('../../../server/utils/audit/commission-changes')
    const spy = vi.spyOn(mod, 'recordCommissionRecordChanges').mockImplementation((_e: unknown, changes: unknown) => { calls.push(changes) })
    try {
      await save({ status: 'completed', items: [{ ...item(1000), cost_price: 100 }] })
    } finally { spy.mockRestore() }
    expect(calls.filter(c => Array.isArray(c) && c.length > 0)).toHaveLength(1)
  })

  it('F5: falha em reconcilePaidOrder -> status muda, warning e nenhum evento conciliado', async () => {
    seed({}, [down(1000)])
    fake.failNext('organizations', 'org down')
    const r = await save({ status: 'completed' })
    expect(r.status).toBe(200)
    expect(order().status).toBe('completed')
    expect(warningsOf(r).join(' ')).toContain('Failed to reconcile payment on completion')
    expect(reconEvents()).toHaveLength(0)
    expect(commission()).toBe(0)
  })

  it('evento: chave inclui total e recebido; plano refeito com outros valores gera evento próprio', async () => {
    seed({}, [down(1000)])
    await save({ status: 'completed' })
    await save({ status: 'in_progress' })
    await save({ status: 'completed' })
    expect(reconEvents()).toHaveLength(1)
    expect(String(reconEvents()[0]!.idempotency_key)).toBe('payment_plan_reconciled_on_completion:o1:100000:100000')
    await save({ status: 'in_progress' })
    await save({ items: [item(1500)] })
    fake.tables.service_order_installments!.push({ id: 'ix', organization_id: 'org-a', service_order_id: 'o1', kind: 'extra', installment_number: 2, amount: 500, status: 'paid', deleted_at: null })
    await save({ status: 'completed' })
    expect(reconEvents()).toHaveLength(2)
  })

  it('C: duas conclusões concorrentes: a segunda recebe 409 e há uma só comissão', async () => {
    seed({ updated_at: 'u0' }, [down(1000)])
    const real = fake.client.from.bind(fake.client)
    let fired = false
    ;(fake.client as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const b = real(t) as { maybeSingle: () => Promise<unknown> }
      if (t === 'service_orders' && !fired) {
        const ms = b.maybeSingle.bind(b)
        b.maybeSingle = async () => {
          const res = await ms() // a requisição B leu a OS ainda em andamento
          fired = true
          expect((await save({ status: 'completed' })).status).toBe(200) // a requisição A conclui primeiro
          order().updated_at = 'u1' // o trigger move updated_at
          return res
        }
      }
      return b
    }
    const second = await save({ status: 'completed' })
    expect(second.status).toBe(409)
    expect(second.error?.statusMessage).toContain('OS alterada')
    expect(order().status).toBe('completed')
    expect(fake.tables.employee_financial_records).toHaveLength(1)
    expect(reconEvents()).toHaveLength(1)
  })

  it('reabrir + aumentar total + concluir: saldo > 0, flag órfã não bloqueia o process-payment do restante', async () => {
    seed({}, [down(1000)])
    await save({ status: 'completed' })
    await save({ status: 'in_progress' })
    await save({ items: [item(1500)] })
    await save({ status: 'completed' })
    expect(order()).toMatchObject({ status: 'completed', total_amount: 1500, payment_status: 'partial', is_installment: true, installment_count: 1 })
    expect(reconEvents()).toHaveLength(1) // nada novo: saldo 500
    expect(fake.tables.service_order_installments!.every(i => i.kind === 'down_payment')).toBe(true)
    const r = await callHandler(PROCESS, fakeEvent({
      method: 'POST', cookies, params: { id: 'o1' },
      body: { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ kind: 'installment', amount: 500, status: 'paid', payment_method: 'pix' }] }
    }))
    expect(r.status).toBe(200)
    expect(order().payment_status).toBe('paid')
  })
})
