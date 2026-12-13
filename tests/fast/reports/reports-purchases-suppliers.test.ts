// Fase 0 (matriz 3.6, 3.7, 3.13 compras): compras, fornecedores e export de compras.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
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

const ids = (items: any[]) => items.map(i => i.id).sort()

describe('3.6 purchases', () => {
  it('[ATUAL] resumo: 1350 comprado, 850 pago, 500 pendente, 4 compras (P5, P6 e org B fora)', async () => {
    const { summary, items } = await getData('purchases')
    expect(summary).toEqual({ totalPurchased: 1350, totalReturned: 100, netPurchased: 1250, totalPaid: 850, totalPending: 500, count: 4 })
    expect(ids(items)).toEqual(['P1', 'P2', 'P3', 'P4'])
  })
  it('[ATUAL] status: overdue só P2; pending só P3; paid P1 e P4', async () => {
    expect(ids((await getData('purchases', { status: 'overdue' })).items)).toEqual(['P2'])
    expect(ids((await getData('purchases', { status: 'pending' })).items)).toEqual(['P3'])
    expect(ids((await getData('purchases', { status: 'paid' })).items)).toEqual(['P1', 'P4'])
  })
  it('[ATUAL] por fornecedor: Alfa 1000, Beta 200, Sem fornecedor 150; por dia soma 1350', async () => {
    const { charts } = await getData('purchases')
    expect(Object.fromEntries(charts.bySupplier.map((s: any) => [s.name, s.total]))).toEqual({ 'Auto Peças Alfa': 1000, 'Beta': 200, 'Sem fornecedor': 150 })
    expect(charts.byDay.reduce((s: number, d: any) => s + d.total, 0)).toBe(1350)
  })
  it('[ATUAL] KF-43: devoluções (R1 100 completed) são ignoradas; total bruto', async () => {
    expect((await getData('purchases')).summary.totalPurchased).toBe(1350)
  })
  it('[ATUAL] isolamento: fornecedor e compra da org B não aparecem', async () => {
    const d = await getData('purchases')
    expect(JSON.stringify(d)).not.toMatch(/5555|Fornecedor B|s-b/)
    expect((await getData('purchases', { supplierIds: 's-b' })).items).toEqual([])
  })
  it('D9 C/BL-34: bruto 1350 inalterado, devolvido 100 (R2 cancelled e org B fora), líquido 1250', async () => {
    const { summary, items } = await getData('purchases')
    expect(summary).toMatchObject({ totalPurchased: 1350, totalReturned: 100, netPurchased: 1250 })
    expect(items.find((i: any) => i.id === 'P1')).toMatchObject({ total_amount: 700, totalReturned: 100, netPurchased: 600 })
    expect(items.find((i: any) => i.id === 'P3')).toMatchObject({ total_amount: 200, totalReturned: 0, netPurchased: 200 })
  })
  it('D9 C/BL-34: devolução excluída (deleted_at) ou de status fora de pending/completed nunca abate', async () => {
    const org = { organization_id: 'org-a' }
    fake.tables.purchase_returns!.push(
      { id: 'RX', ...org, deleted_at: '2026-03-20T00:00:00Z', purchase_id: 'P1', supplier_id: 's1', total_returned_amount: 40, status: 'completed' },
      { id: 'RY', ...org, deleted_at: null, purchase_id: 'P2', supplier_id: 's1', total_returned_amount: 25, status: 'pending' }
    )
    expect((await getData('purchases')).summary).toMatchObject({ totalPurchased: 1350, totalReturned: 125, netPurchased: 1225 })
  })
  it('BL-15: compra que vence hoje (due 03-25) é pendente, não vencida; 03-24 é vencida', async () => {
    const org = { organization_id: 'org-a', deleted_at: null }
    fake.tables.purchases!.push(
      { id: 'PH', ...org, supplier_id: 's1', purchase_date: '2026-03-20', total_amount: 10, payment_status: 'pending', due_date: '2026-03-25', invoice_number: 'NF-H', items: [] },
      { id: 'PY', ...org, supplier_id: 's1', purchase_date: '2026-03-20', total_amount: 20, payment_status: 'pending', due_date: '2026-03-24', invoice_number: 'NF-Y', items: [] }
    )
    expect(ids((await getData('purchases', { status: 'overdue' })).items)).toEqual(['P2', 'PY'])
    expect(ids((await getData('purchases', { status: 'pending' })).items)).toEqual(['P3', 'PH'])
  })
  it.todo('BL-33: compra paga entra em custos/caixa (KF-43, decisão PO)')
})

describe('3.7 suppliers', () => {
  it('[ATUAL] Alfa 1000/2 compras/7 itens/média 500/última 03-12/top Filtro 5, Óleo 2; Beta 200/1/2/200/03-18/Pastilha 2', async () => {
    const { suppliersReport } = await getData('suppliers')
    const [alfa, beta] = suppliersReport.items
    expect(alfa).toMatchObject({ id: 's1', totalPurchased: 1000, purchaseCount: 2, itemCount: 7, averagePurchase: 500, lastPurchase: '2026-03-12', topItems: [['Filtro', 5], ['Óleo', 2]] })
    expect(beta).toMatchObject({ id: 's2', totalPurchased: 200, purchaseCount: 1, itemCount: 2, averagePurchase: 200, lastPurchase: '2026-03-18', topItems: [['Pastilha', 2]] })
    expect(suppliersReport.summary.totalPurchased).toBe(1350)
  })
  it('D9 C/BL-34: Alfa bruto 1000, devolvido 100, líquido 900; Beta e Sem fornecedor sem devolução; resumo 1250', async () => {
    const r = (await getData('suppliers')).suppliersReport
    expect(r.items.find((i: any) => i.id === 's1')).toMatchObject({ totalPurchased: 1000, totalReturned: 100, netPurchased: 900 })
    expect(r.items.find((i: any) => i.id === 's2')).toMatchObject({ totalPurchased: 200, totalReturned: 0, netPurchased: 200 })
    expect(r.items.find((i: any) => i.isNoSupplier)).toMatchObject({ totalReturned: 0, netPurchased: 150 })
    expect(r.summary).toMatchObject({ totalPurchased: 1350, totalReturned: 100, netPurchased: 1250 })
  })
  it('D9 C/BL-34: devolução de compra sem fornecedor cai em Sem fornecedor; Compras x Fornecedores batem no líquido', async () => {
    fake.tables.purchase_returns!.push({ id: 'RN', organization_id: 'org-a', deleted_at: null, purchase_id: 'P4', supplier_id: 's1', total_returned_amount: 20, status: 'completed' })
    const r = (await getData('suppliers')).suppliersReport
    expect(r.items.find((i: any) => i.isNoSupplier)).toMatchObject({ totalReturned: 20, netPurchased: 130 })
    const p = (await getData('purchases')).summary
    expect(r.summary).toMatchObject({ totalReturned: p.totalReturned, netPurchased: p.netPurchased })
  })
  it('D9 A: compra P4 (150, sem fornecedor) aparece no grupo "Sem fornecedor"', async () => {
    const r = (await getData('suppliers')).suppliersReport
    const grupo = r.items.find((i: any) => i.isNoSupplier)
    expect(grupo).toMatchObject({ name: 'Sem fornecedor', totalPurchased: 150, purchaseCount: 1 })
    expect(r.summary.totalPurchased).toBe(1350)
    expect(r.summary.supplierCount).toBe(3)
  })
  it('paridade Compras x Fornecedores (D9 A: grupo "Sem fornecedor")', async () => {
    const p = (await getData('purchases')).summary.totalPurchased
    const s = (await getData('suppliers')).suppliersReport.summary.totalPurchased
    expect(s).toBe(p)
  })
  it('[ATUAL] filtros: supplierIds=s1 => 1000/2; s-b (org B) => vazio; busca "alfa"; ordem por total desc', async () => {
    const f = (await getData('suppliers', { supplierIds: 's1' })).suppliersReport
    expect(f.summary).toMatchObject({ totalPurchased: 1000, purchaseCount: 2 })
    expect((await getData('suppliers', { supplierIds: 's-b' })).suppliersReport.items).toEqual([])
    expect((await getData('suppliers', { searchTerm: 'alfa' })).suppliersReport.items.map((i: any) => i.id)).toEqual(['s1'])
    expect((await getData('suppliers')).suppliersReport.items.map((i: any) => i.id)).toEqual(['s1', 's2', '__no_supplier__'])
  })
  it('[ATUAL] selectedSupplierDaily de fornecedor da org B é vazio', async () => {
    const r = (await getData('suppliers', { selectedSupplierId: 's-b' })).suppliersReport
    expect(r.selectedSupplierDaily).toEqual([])
  })
})

describe('3.13 export-purchases', () => {
  it('[ATUAL] paridade com a tela: 4 compras, 1350, 850, 500', async () => {
    const { footer, rows } = decodeCsv(await callPost('export-purchases'))
    expect(rows).toHaveLength(4)
    expect(footer['Total de Compras']).toBe('4')
    expect(brl(footer['Total Comprado'])).toBe(1350)
    expect(brl(footer['Total Pago'])).toBe(850)
    expect(brl(footer['Total Pendente'])).toBe(500)
    expect(brl(footer['Total Devolvido'])).toBe(100)
    expect(brl(footer['Total Líquido'])).toBe(1250)
  })
  it('[ATUAL] status=overdue => uma linha de 300', async () => {
    const { rows, footer } = decodeCsv(await callPost('export-purchases', { status: ['overdue'] }))
    expect(rows).toHaveLength(1)
    expect(brl(footer['Total Comprado'])).toBe(300)
  })
  it('[ATUAL] isolamento: nada da org B', async () => {
    expect(decodeCsv(await callPost('export-purchases')).text).not.toMatch(/Fornecedor B|5\.555/)
  })
  it('[BL-07] export sem dados => 400 com mensagem "Não há dados para exportar."', async () => {
    const r = await callPost('export-purchases', { supplierIds: ['s-b'] })
    expect(r.status).toBe(400)
    expect(r.error?.statusMessage).toBe('Não há dados para exportar.')
  })
  it('[BL-07] erro de banco => 500 genérico, sem vazar o detalhe interno (logado no servidor)', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    fake.failNext('purchases', 'relation secret_internal_detail exploded')
    const r = await callPost('export-purchases')
    expect(r.status).toBe(500)
    expect(JSON.stringify(r.error?.statusMessage) + String(r.error?.message)).not.toMatch(/secret_internal_detail|purchases/)
    expect(r.error?.statusMessage).toBe('Não foi possível gerar o relatório. Tente novamente.')
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe('BL-23 (parcial): validacao de periodo', () => {
  const msgOrder = 'A data inicial não pode ser maior que a data final.'
  it.each(['purchases', 'suppliers', 'customers', 'sales-items', 'costs-profit', 'overview', 'commissions', 'employees'])('GET %s: dateFrom > dateTo => 400', async (name) => {
    const r = await callGet(name, { dateFrom: '2026-03-30', dateTo: '2026-03-01' })
    expect(r.status).toBe(400)
    expect(r.error?.statusMessage).toBe(msgOrder)
  })
  it.each(['purchases', 'suppliers', 'sales-items'])('GET %s: data invalida => 400 (antes ignorada em silencio)', async (name) => {
    const r = await callGet(name, { dateFrom: 'abc' })
    expect(r.status).toBe(400)
    expect(r.error?.statusMessage).toBe('Data inicial inválida. Use o formato AAAA-MM-DD.')
    expect((await callGet(name, { dateTo: '2026-13-01' })).error?.statusMessage).toBe('Data final inválida. Use o formato AAAA-MM-DD.')
  })
  it.each(['export-purchases', 'export-commissions', 'export-sales-items', 'export-employees'])('POST %s: dateFrom > dateTo => 400', async (name) => {
    const r = await callPost(name, { dateFrom: '2026-03-30', dateTo: '2026-03-01' })
    expect(r.status).toBe(400)
    expect(r.error?.statusMessage).toBe(msgOrder)
  })
  it('periodo valido, so "de" ou so "ate" continuam aceitos (exigir as duas datas e pendencia)', async () => {
    expect((await callGet('purchases', { dateFrom: '2026-03-01', dateTo: undefined })).status).toBe(200)
    expect((await callGet('purchases', { dateFrom: undefined, dateTo: '2026-03-31' })).status).toBe(200)
  })
})
