// Fase 0 (matriz 3.10, 3.11, 3.13 comissões/funcionários): comissões, relatório de funcionário e seus exports.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { getData, callPost, decodeCsv, brl, cookies } from '../../support/reports-test-kit'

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

describe('3.10 commissions', () => {
  it('[ATUAL] recordType=commission: pago 100 (r1), pendente 70 (r2 30 + r6 40), total 170; cancelada r5 fora', async () => {
    const { summary } = await getData('commissions', { recordType: 'commission' })
    expect(summary).toMatchObject({ paid: 100, pending: 70, total: 170 })
  })
  it('[ATUAL] bônus fora do total mesmo com recordType=all; gráfico por funcionário soma 170', async () => {
    const { summary, charts } = await getData('commissions')
    expect(summary).toMatchObject({ paid: 100, pending: 70, total: 170 })
    expect(charts.byEmployee.reduce((s: number, e: any) => s + e.total, 0)).toBe(170)
  })
  it('[ATUAL] recordType=bonus: 2 linhas (r4, r8) mas o resumo de comissão é 0 (a matriz esperava paid 20 / pend 40)', async () => {
    const { summary, items } = await getData('commissions', { recordType: 'bonus' })
    expect(items.map((i: any) => i.id).sort()).toEqual(['r4', 'r8'])
    expect(summary).toMatchObject({ paid: 0, pending: 0, total: 0, count: 2 })
  })
  it('[ATUAL] employeeId=e2&status=pending => 30 / 0', async () => {
    const { summary } = await getData('commissions', { employeeId: 'e2', status: 'pending' })
    expect(summary).toMatchObject({ pending: 30, paid: 0 })
  })
  it('[ATUAL] paymentMethods=no_payment_method + commission lista só r6 (OS I sem forma de pagamento)', async () => {
    const { items } = await getData('commissions', { recordType: 'commission', paymentMethods: 'no_payment_method' })
    expect(items.map((i: any) => i.id)).toEqual(['r6'])
  })
  it('[ATUAL] paginação (pageSize 2) não perde nem repete', async () => {
    const all = (await getData('commissions', { pageSize: 100 })).items.map((i: any) => i.id)
    const seen: string[] = []
    for (const page of [1, 2, 3]) seen.push(...(await getData('commissions', { page, pageSize: 2 })).items.map((i: any) => i.id))
    expect(seen.sort()).toEqual([...all].sort())
    expect(new Set(seen).size).toBe(seen.length)
  })
  it('[ATUAL] isolamento: comissão 5000 e funcionário e3 da org B não aparecem', async () => {
    const d = await getData('commissions', { pageSize: 100 })
    expect(JSON.stringify(d)).not.toMatch(/5000|Carlos|rb1/)
  })
  it('[ATUAL] commissions/[id] de funcionário da org B não devolve dados dele', async () => {
    const r = await callHandler('server/api/reports/commissions/[id].get.ts', fakeEvent({ cookies, params: { id: 'e3' }, query: { dateFrom: '2026-03-01', dateTo: '2026-03-31' } }))
    expect(JSON.stringify(r.body ?? r.error)).not.toMatch(/5000|Carlos|123456/)
  })
  it.fails('[FAIL KF-32] comissão pendente de OS excluída (r3, 99) não some em silêncio', async () => {
    const { summary } = await getData('commissions', { recordType: 'commission' })
    expect(summary.pending).toBe(70 + 99)
  })
  it('[BL BL-14] status=[paid,cancelled] com commission => só r1 e r5 (count 2, paid 100, pending 0)', async () => {
    const { summary } = await getData('commissions', { recordType: 'commission', status: ['paid', 'cancelled'] })
    expect(summary).toMatchObject({ count: 2, paid: 100, pending: 0 })
  })
  it.todo('BL-24/D8: regra de total com comissões canceladas')
  it.todo('BL-43: comissão x bônus no resumo')
})

describe('3.11 employees', () => {
  const emp = async (q: Record<string, unknown>) => getData('employees', q)
  it('[ATUAL] e2: comissão cancelada continua listada (2 linhas), mas fora do total', async () => {
    const d = await emp({ employeeId: 'e2' })
    expect(d.commissionsView).toHaveLength(2)
    expect(d.summary.totalCommissions).toBe(30)
  })
  it('e1: card pela conclusão da OS = 140 (r1 + r6); a tabela passou a listar pela vigência, como a tela de Comissões "Por pagamento"', async () => {
    const d = await emp({ employeeId: 'e1' })
    expect(d.summary.totalCommissions).toBe(140)
    // Mesmos registros da tela de Comissões (RPC report_commissions, dateField due): comissões r1 100 + r6 40 + r3 99 (OS
    // excluída: a RPC mantém o registro, sem OS) e bônus r4 40 + r8 20 = 299. Os cards (sem bônus) vêm do mesmo conjunto.
    expect(d.commissionsView.reduce((s: number, r: any) => s + r.amount, 0)).toBe(299)
    expect(d.commissionsView.map((r: any) => r.id).sort()).toEqual(['r1', 'r3', 'r4', 'r6', 'r8'])
    expect(d.summary.commissionByDue.total).toBe(239) // 100 + 40 + 99, sem bônus
  })
  it('[ATUAL] isolamento: e3 (org B) => sem OS nem comissões', async () => {
    const d = await emp({ employeeId: 'e3' })
    expect(d.ordersView).toEqual([])
    expect(d.commissionsView).toEqual([])
    expect(d.employees.map((e: any) => e.value)).not.toContain('e3')
  })
  it('[BL BL-10] e2: total de comissões exclui a cancelada (alvo 30)', async () => {
    expect((await emp({ employeeId: 'e2' })).summary.totalCommissions).toBe(30)
  })
  it('[BL BL-10] e2: comissão da OS C (só cancelada) é 0 no líquido por OS', async () => {
    const d = await emp({ employeeId: 'e2' })
    expect(d.ordersView.find((o: any) => o.number === '3').employeeCommission).toBe(0)
  })
  it('[BL BL-10] e2: rodapé do export de comissões = 30', async () => {
    const { footer } = decodeCsv(await callPost('export-employees', { employeeId: 'e2', view: 'commissions' }))
    expect(brl(footer['Total de Comissões'])).toBe(30)
  })
  it('[ATUAL] export-employees e2 comissões: 2 linhas listadas, rodapé 30 (igual à tela)', async () => {
    const { footer } = decodeCsv(await callPost('export-employees', { employeeId: 'e2', view: 'commissions' }))
    expect(footer['Total de Linhas']).toBe('2')
    expect(brl(footer['Total de Comissões'])).toBe(30)
  })
  it('[BL BL-13] paymentMethods=[no_payment_method] devolve a OS I (sem forma de pagamento) para e1', async () => {
    const d = await emp({ employeeId: 'e1', paymentMethods: 'no_payment_method' })
    expect(d.ordersView.map((o: any) => o.number)).toEqual(['9'])
  })
  it.todo('BL-23/D7=C: período com uma só data')
  it.todo('BL-29: funcionário desligado (e4) com comissão paga 10 aparece no seletor')
})

describe('3.13 export-commissions', () => {
  it('[ATUAL] rodapé = resumo da tela (170) com 4 linhas (bônus sem OS e r3 ficam fora do export)', async () => {
    const { rows, footer } = decodeCsv(await callPost('export-commissions'))
    const { summary } = await getData('commissions')
    expect(rows).toHaveLength(4)
    expect(footer['Total de Linhas']).toBe('4')
    expect(brl(footer['Total da Comissão'])).toBe(summary.total)
  })
  it('[ATUAL] isolamento: nada da org B', async () => {
    expect(decodeCsv(await callPost('export-commissions')).text).not.toMatch(/Carlos|5\.000/)
  })
  it.todo('BL-22/BL-39: rodapé do export com bônus (cenário não reproduzido: o export descarta bônus sem OS)')
})

describe('F1 (onda 1): otherEmployeesCommissions usa o mesmo predicado do funcionário selecionado', () => {
  it('OS A: comissão paga de e1; e2 pending 30 + cancelled 25 + bônus 40 => outros = só os 30 pending', async () => {
    const recs = fake.tables.employee_financial_records!
    recs.push(
      { id: 'f1a', organization_id: 'org-a', employee_id: 'e2', service_order_id: 'A', record_type: 'commission', amount: 30, status: 'pending', reference_date: '2026-03-05' },
      { id: 'f1b', organization_id: 'org-a', employee_id: 'e2', service_order_id: 'A', record_type: 'commission', amount: 25, status: 'cancelled', reference_date: '2026-03-05' },
      { id: 'f1c', organization_id: 'org-a', employee_id: 'e2', service_order_id: 'A', record_type: 'bonus', amount: 40, status: 'pending', reference_date: '2026-03-05' }
    )
    const d = await getData('employees', { employeeId: 'e1' })
    expect(d.summary.otherEmployeesCommissions).toBe(30)
    expect(d.ordersView.find((o: any) => o.number === '1').otherEmployeesCommission).toBe(30)
  })
})
