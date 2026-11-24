// Relatório Funcionários, passos 2-4 (docs/product/reports-employees-decisions-2026-11-24.md):
// base por conclusão (BRT), só OS finalizadas, consistência card = linhas = export, Parcial, cards novos, tenant.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld, order } from '../../support/reports-world'
import { getData, callGet, callPost, decodeCsv, brl } from '../../support/reports-test-kit'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-25T12:00:00') }) })
afterAll(() => { vi.useRealTimers() })
beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

const emp = (q: Record<string, unknown>) => getData('employees', q)
const numbers = (d: any) => d.ordersView.map((o: any) => o.number).sort()
const sum = (rows: any[], key: string) => Math.round(rows.reduce((s, r) => s + r[key], 0) * 100) / 100
const addOrder = (id: string, o: Record<string, unknown>) =>
  fake.tables.service_orders!.push(order(id, { employee_responsible_id: 'e1', total_amount: 100, items: [{ description: id, quantity: 1, unit_price: 100, total_amount: 100, cost_amount: 10 }], ...o }))

describe('Passo 2: base por conclusão e status (Q1, Q2)', () => {
  it('entrada em fevereiro e conclusão em março entra em março e não em fevereiro', async () => {
    addOrder('Z1', { number: '101', status: 'completed', entry_date: '2026-02-20', completion_date: '2026-03-03' })
    expect(numbers(await emp({ employeeId: 'e1' }))).toContain('101')
    expect(numbers(await emp({ employeeId: 'e1', dateFrom: '2026-02-01', dateTo: '2026-02-28' }))).not.toContain('101')
  })

  it('legado sem conclusão cai na entrada', async () => {
    addOrder('Z2', { number: '102', status: 'delivered', entry_date: '2026-03-10', completion_date: null })
    expect(numbers(await emp({ employeeId: 'e1' }))).toContain('102')
  })

  it('fronteira: dia inicial e final incluídos; 31/03 e 01/04 separados', async () => {
    addOrder('Z3', { number: '103', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-03-31' })
    addOrder('Z4', { number: '104', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-04-01' })
    addOrder('Z5', { number: '105', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-03-01' })
    const march = numbers(await emp({ employeeId: 'e1' }))
    expect(march).toEqual(expect.arrayContaining(['103', '105']))
    expect(march).not.toContain('104')
    const lastDay = numbers(await emp({ employeeId: 'e1', dateFrom: '2026-03-31', dateTo: '2026-03-31' }))
    expect(lastDay).toContain('103')
    expect(lastDay).not.toContain('104')
    const april = numbers(await emp({ employeeId: 'e1', dateFrom: '2026-04-01', dateTo: '2026-04-30' }))
    expect(april).toEqual(['104'])
  })

  it('virada de mês em BRT: conclusão 2026-04-01T01:00Z é 31/03 22:00 em Brasília (março)', async () => {
    addOrder('Z6', { number: '106', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-04-01T01:00:00Z' })
    expect(numbers(await emp({ employeeId: 'e1' }))).toContain('106')
    expect(numbers(await emp({ employeeId: 'e1', dateFrom: '2026-04-01', dateTo: '2026-04-30' }))).not.toContain('106')
  })

  it('só dateFrom vira dia único (EMP-10), não período aberto', async () => {
    addOrder('Z7', { number: '107', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-03-20' })
    addOrder('Z8', { number: '108', status: 'completed', entry_date: '2026-03-01', completion_date: '2026-03-21' })
    expect(numbers(await emp({ employeeId: 'e1', dateFrom: '2026-03-20', dateTo: undefined }))).toEqual(['107'])
  })

  it('cancelada, orçamento e em andamento ficam fora do total e da contagem', async () => {
    const before = await emp({ employeeId: 'e1' })
    addOrder('Z9', { number: '109', status: 'cancelled', entry_date: '2026-03-10' })
    addOrder('Z10', { number: '110', status: 'estimate', entry_date: '2026-03-10' })
    addOrder('Z11', { number: '111', status: 'in_progress', entry_date: '2026-03-10' })
    const after = await emp({ employeeId: 'e1' })
    expect(numbers(after)).toEqual(numbers(before))
    expect(after.summary.orderCount).toBe(before.summary.orderCount)
    expect(after.summary.grossSales).toBe(before.summary.grossSales)
    // Pedir explicitamente um status não finalizado não os traz de volta.
    expect(numbers(await emp({ employeeId: 'e1', orderStatusFilters: ['cancelled', 'in_progress'] }))).toEqual(numbers(before))
  })

  it('filtro de status restringe entre os finalizados', async () => {
    expect(numbers(await emp({ employeeId: 'e1', orderStatusFilters: ['invoiced'] }))).toEqual(['9'])
  })

  it('paridade com a Visão geral para 1 responsável (e2): venda = soma do total das OS finalizadas do período', async () => {
    const d = await emp({ employeeId: 'e2' })
    const expected = (fake.tables.service_orders as any[])
      .filter(o => o.organization_id === 'org-a' && !o.deleted_at && o.employee_responsible_id === 'e2'
        && ['completed', 'invoiced', 'delivered'].includes(o.status)
        && String(o.completion_date ?? o.entry_date) >= '2026-03-01' && String(o.completion_date ?? o.entry_date) <= '2026-03-31')
      .reduce((s, o) => s + o.total_amount, 0)
    expect(expected).toBe(1100)
    expect(d.summary.grossSales).toBe(expected)
  })
})

describe('Passo 3: consistência (Q3, Q4, Q9)', () => {
  it('Parcial é status próprio; Pendente é só pending', async () => {
    expect(numbers(await emp({ employeeId: 'e2', paymentStatusFilters: ['partial'] }))).toEqual(['2'])
    expect(numbers(await emp({ employeeId: 'e2', paymentStatusFilters: ['pending'] }))).toEqual(['3'])
    const d = await emp({ employeeId: 'e2' })
    expect(d.ordersView.find((o: any) => o.number === '2').paymentStatus).toBe('partial')
  })

  it('comissão só cancelada não vira comissão do item pelo JSON do item (EMP-07)', async () => {
    addOrder('Y1', {
      number: '120', status: 'completed', entry_date: '2026-03-10', completion_date: '2026-03-10',
      items: [{ description: 'Serviço', quantity: 1, unit_price: 100, total_amount: 100, cost_amount: 0, commission_total: 30, commissions: [{ employee_id: 'e1', amount: 30 }] }]
    })
    fake.tables.employee_financial_records!.push({ id: 'y1c', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'Y1', record_type: 'commission', amount: 30, status: 'cancelled', reference_date: '2026-03-10' })
    const d = await emp({ employeeId: 'e1' })
    expect(d.itemsView.find((i: any) => i.orderNumber === '120').commissionCost).toBe(0)
    expect(d.ordersView.find((o: any) => o.number === '120').employeeCommission).toBe(0)
  })

  it('OS com 2 responsáveis, desconto e item sem comissão: soma das linhas = card = rodapé do export', async () => {
    addOrder('Y2', {
      number: '121', status: 'completed', entry_date: '2026-03-12', completion_date: '2026-03-12',
      employee_responsible_id: null, responsible_employees: [{ employee_id: 'e1' }, { employee_id: 'e2' }],
      total_amount: 450, discount: 50, total_cost_amount: 60,
      items: [
        { description: 'Peça', quantity: 2, unit_price: 100, total_amount: 200, cost_amount: 30 },
        { description: 'Mão de obra', quantity: 1, unit_price: 300, total_amount: 300, cost_amount: 0 }
      ]
    })
    fake.tables.employee_financial_records!.push({ id: 'y2c', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'Y2', record_type: 'commission', amount: 45, status: 'paid', reference_date: '2026-03-12' })
    const d = await emp({ employeeId: 'e1' })
    const row = d.ordersView.find((o: any) => o.number === '121')
    expect(row.responsibleCount).toBe(2)
    expect(row.totalAmount).toBe(500)
    expect(row.totalCostAmount).toBe(60)
    expect(sum(d.ordersView, 'totalAmount')).toBe(d.summary.grossSales)
    expect(sum(d.ordersView, 'totalCostAmount')).toBe(d.summary.osExpenses)
    expect(sum(d.ordersView, 'employeeCommission')).toBe(d.summary.totalCommissions)
    expect(sum(d.ordersView, 'netAmount')).toBe(d.summary.netAfterCommission)
    expect(d.summary.netSales).toBe(d.summary.grossSales - d.summary.osExpenses)

    const { footer, rows } = decodeCsv(await callPost('export-employees', { employeeId: 'e1', view: 'orders' }))
    expect(rows).toHaveLength(d.ordersView.length)
    expect(brl(footer['Venda Bruta'])).toBe(d.summary.grossSales)
    expect(brl(footer['Despesas'])).toBe(d.summary.osExpenses)
    expect(brl(footer['Comissão'])).toBe(d.summary.totalCommissions)
    expect(brl(footer['Líquido após comissão'])).toBe(d.summary.netAfterCommission)
  })

  it('export da aba OS mostra o status Faturada em português', async () => {
    const { text } = decodeCsv(await callPost('export-employees', { employeeId: 'e1', view: 'orders' }))
    expect(text).toContain('Faturada')
  })
})

describe('Passo 4: cards novos (Q5, Q6)', () => {
  it('e1: nº de OS, ticket médio e comissão paga / a pagar por conclusão', async () => {
    const { summary } = await emp({ employeeId: 'e1' })
    // OS A (1000, sem itens: vale o total da OS) e OS I (400, itens); r3 está numa OS excluída.
    expect(summary).toMatchObject({ orderCount: 2, grossSales: 1400, averageTicket: 700, paidCommissions: 100, pendingCommissions: 40, totalCommissions: 140 })
    expect(summary.paidCommissions + summary.pendingCommissions).toBe(summary.totalCommissions)
  })

  it('sem OS no período: ticket médio 0 (sem divisão por zero)', async () => {
    const { summary } = await emp({ employeeId: 'e1', dateFrom: '2025-01-01', dateTo: '2025-01-31' })
    expect(summary).toMatchObject({ orderCount: 0, averageTicket: 0, grossSales: 0 })
  })

  it('comissão cancelada fica fora de paga e a pagar', async () => {
    const { summary } = await emp({ employeeId: 'e2' })
    expect(summary).toMatchObject({ paidCommissions: 0, pendingCommissions: 30, totalCommissions: 30 })
  })
})

describe('Tenant', () => {
  it('funcionário da org B não devolve dado (card zerado, sem OS/comissão)', async () => {
    const d = await emp({ employeeId: 'e3' })
    expect(JSON.stringify(d)).not.toMatch(/123456|5000|Carlos|777/)
    expect(d.summary).toMatchObject({ orderCount: 0, grossSales: 0, totalCommissions: 0 })
  })

  it('dateFrom inválido continua 400 (erro, não lista vazia)', async () => {
    const r = await callGet('employees', { employeeId: 'e1', dateFrom: '2026-13-40' })
    expect(r.status).toBe(400)
  })
})

describe('Comissões do funcionário (OS concluídas no período)', () => {
  it('a tabela Comissões é consistente com os cards: pendentes e pagas listadas somam pendingCommissions e paidCommissions; vigência presente', async () => {
    const r = await emp({ employeeId: 'e1', recordType: 'commission' })
    const sumBy = (st: string) => Math.round(r.commissionsView.filter((x: any) => x.status === st).reduce((s: number, x: any) => s + x.amount, 0) * 100) / 100
    expect(sumBy('pending')).toBe(r.summary.pendingCommissions)
    expect(sumBy('paid')).toBe(r.summary.paidCommissions)
    expect(r.commissionsView.every((x: any) => x.dueDate)).toBe(true)
  })
})

describe('View Personalizado (viewMode=custom): entrada da OS, status livre', () => {
  const custom = (q: Record<string, unknown> = {}) => emp({ employeeId: 'e1', viewMode: 'custom', ...q })

  it('completed explícito e viewMode inválido/ausente dão exatamente o mesmo resultado', async () => {
    addOrder('V1', { number: '201', status: 'cancelled', entry_date: '2026-03-10' })
    const base = await emp({ employeeId: 'e1' })
    expect(await emp({ employeeId: 'e1', viewMode: 'completed' })).toEqual(base)
    expect(await emp({ employeeId: 'e1', viewMode: 'banana' })).toEqual(base)
    expect(numbers(base)).not.toContain('201')
  })

  it('usa a data de entrada (BRT), não a conclusão', async () => {
    addOrder('V2', { number: '202', status: 'completed', entry_date: '2026-02-20', completion_date: '2026-03-03' })
    expect(numbers(await custom())).not.toContain('202')
    expect(numbers(await custom({ dateFrom: '2026-02-01', dateTo: '2026-02-28' }))).toContain('202')
    const row = (await custom({ dateFrom: '2026-02-01', dateTo: '2026-02-28' })).ordersView.find((o: any) => o.number === '202')
    expect(row.baseDate).toBe('2026-02-20')
  })

  it('sem filtro de status traz todos os status (cancelada, orçamento, em andamento, aberta)', async () => {
    const before = await custom()
    addOrder('V3', { number: '203', status: 'cancelled', entry_date: '2026-03-10' })
    addOrder('V4', { number: '204', status: 'estimate', entry_date: '2026-03-10' })
    addOrder('V5', { number: '205', status: 'in_progress', entry_date: '2026-03-10' })
    addOrder('V6', { number: '206', status: 'open', entry_date: '2026-03-10' })
    const after = await custom()
    expect(numbers(after)).toEqual(expect.arrayContaining(['203', '204', '205', '206']))
    expect(after.summary.orderCount).toBe(before.summary.orderCount + 4)
  })

  it('filtro de status é livre: cancelada e orçamento quando selecionados; os demais ficam fora', async () => {
    addOrder('V7', { number: '207', status: 'cancelled', entry_date: '2026-03-10' })
    addOrder('V8', { number: '208', status: 'estimate', entry_date: '2026-03-10' })
    addOrder('V9', { number: '209', status: 'in_progress', entry_date: '2026-03-10' })
    expect(numbers(await custom({ orderStatusFilters: ['cancelled', 'estimate'] }))).toEqual(['207', '208'])
    expect(numbers(await custom({ orderStatusFilters: ['in_progress'] }))).toEqual(['209'])
  })

  it('comissão cancelada continua fora do total e do líquido em custom', async () => {
    addOrder('V10', { number: '210', status: 'completed', entry_date: '2026-03-10', total_amount: 100 })
    fake.tables.employee_financial_records!.push(
      { id: 'rv1', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'V10', record_type: 'commission', amount: 50, status: 'cancelled', reference_date: '2026-03-10' },
      { id: 'rv2', organization_id: 'org-a', employee_id: 'e1', service_order_id: 'V10', record_type: 'commission', amount: 7, status: 'pending', reference_date: '2026-03-10' }
    )
    const d = await custom()
    const row = d.ordersView.find((o: any) => o.number === '210')
    expect(row.employeeCommission).toBe(7)
    expect(row.netAmount).toBe(100 - 10 - 7)
    expect(sum(d.ordersView, 'employeeCommission')).toBe(d.summary.totalCommissions)
  })

  it('tenant: funcionário da org B segue zerado em custom', async () => {
    const d = await emp({ employeeId: 'e3', viewMode: 'custom' })
    expect(JSON.stringify(d)).not.toMatch(/123456|5000|Carlos|777/)
    expect(d.summary).toMatchObject({ orderCount: 0, grossSales: 0, totalCommissions: 0 })
  })

  it('export respeita a view: cabeçalho ENTRADA em custom, CONCLUSÃO em completed', async () => {
    const csv = async (viewMode?: string) => decodeCsv(await callPost('export-employees', { format: 'csv', view: 'orders', employeeId: 'e1', viewMode })).text
    expect(await csv('custom')).toContain('ENTRADA')
    expect(await csv()).toContain('CONCLUSÃO')
  })
})

describe('Sem comissão lançada do funcionário', () => {
  it('summary.unlaunched bate com a tela de Comissões (mesma base) para o funcionário; no Personalizado inclui OS em andamento; some com filtro que a descaracteriza', async () => {
    const r = await emp({ employeeId: 'e1' })
    expect(r.summary.unlaunchedUnavailable).toBe(false)
    const com = (await getData('commissions', { employeeIds: ['e1'], dateField: 'completion', dateFrom: '2026-03-01', dateTo: '2026-03-31', recordType: 'commission' })).summary.unlaunched
    expect(r.summary.unlaunched).toMatchObject({ total: com.completed.total, orders: com.completed.orders, releasableNow: com.completed.releasableNow, awaitingReceipt: com.completed.awaitingReceipt })
    // Personalizado: base livre, o card também soma as OS em andamento (concluídas + em andamento = total da tela de Comissões).
    const custom = (await emp({ employeeId: 'e1', viewMode: 'custom' })).summary.unlaunched
    expect(custom).toMatchObject({
      total: com.total,
      releasableNow: com.completed.releasableNow,
      awaitingReceipt: com.completed.awaitingReceipt,
      inProgress: { total: com.inProgress.total, orders: com.inProgress.orders }
    })
    expect(custom.total).toBeCloseTo(com.completed.total + com.inProgress.total, 2)
    expect((await emp({ employeeId: 'e1', commissionStatus: 'paid' })).summary.unlaunched).toBeNull()
    expect((await emp({ employeeId: 'e1', paymentMethods: 'pix' })).summary.unlaunched).toBeNull()
  })
})
