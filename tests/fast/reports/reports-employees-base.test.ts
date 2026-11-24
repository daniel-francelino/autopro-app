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

describe('Comissões do funcionário pela vigência (mesma base da tela de Comissões "Por pagamento")', () => {
  it('summary.commissionByDue = total pago + pendente e bate com a tela de Comissões (dateField due) para o mesmo funcionário e período', async () => {
    const r = await emp({ employeeId: 'e1' })
    const c = r.summary.commissionByDue
    expect(c).not.toBeNull()
    expect(Math.round((c.paid + c.pending) * 100) / 100).toBe(c.total)
    const com = (await getData('commissions', { employeeIds: ['e1'], dateField: 'due', recordType: 'commission', dateFrom: '2026-03-01', dateTo: '2026-03-31' })).summary
    expect(c.paid).toBe(com.totalPaid)
    expect(c.pending).toBe(com.totalPending)
    expect(c.paidCount).toBe(com.paidCount)
    expect(c.pendingCount).toBe(com.pendingCount)
  })

  it('tabela Comissões = mesmos registros dos cards (vigência): linhas pendentes batem com pendingCount e trazem dueDate', async () => {
    const r = await emp({ employeeId: 'e1', recordType: 'commission' })
    const rows = r.commissionsView
    const c = r.summary.commissionByDue
    expect(rows.filter((x: any) => x.status === 'pending')).toHaveLength(c.pendingCount)
    expect(rows.filter((x: any) => x.status === 'paid')).toHaveLength(c.paidCount)
    expect(rows.every((x: any) => x.dueDate)).toBe(true)
  })
})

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
