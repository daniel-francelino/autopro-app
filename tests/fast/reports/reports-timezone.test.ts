// Fase 3 (BL-15): "hoje"/vencido/período dos relatórios no dia civil de Brasília, independente do TZ do processo.
// Instante de referência: 2026-03-26T01:00:00Z = 25/03 22h em Brasília (em UTC já é dia 26).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { getData, callPost, decodeCsv } from '../../support/reports-test-kit'
import { PROCESS_TIME_ZONES, useProcessTimeZone, processOffsetMinutes } from '../../support/tz'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()
const { getPurchasePaymentStatus, todayKeyBRT, diffDayKeys } = await import('../../../server/utils/report-helpers')

const DONE = ['completed', 'invoiced', 'delivered']
const org = { organization_id: 'org-a', deleted_at: null }

describe.each(PROCESS_TIME_ZONES)('BL-15 dia civil BRT [TZ=%s]', (tz) => {
  useProcessTimeZone(tz)
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-03-26T01:00:00Z'))
    fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
    auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  })

  it('sanity: o processo realmente está no fuso esperado', () => {
    expect(processOffsetMinutes()).toBe(tz === 'UTC' ? 0 : -180)
  })

  it('helpers: hoje = 2026-03-25; diffDayKeys sem Date local', () => {
    expect(todayKeyBRT()).toBe('2026-03-25')
    expect(todayKeyBRT(new Date('2026-03-26T03:00:00Z'))).toBe('2026-03-26')
    expect(diffDayKeys('2026-03-24', '2026-03-25')).toBe(1)
    expect(diffDayKeys('2026-02-28', '2026-03-01')).toBe(1)
  })

  it('getPurchasePaymentStatus: vence hoje (03-25) é pending; 03-24 é overdue; paga nunca vence', () => {
    expect(getPurchasePaymentStatus({ payment_status: 'pending', due_date: '2026-03-25' })).toBe('pending')
    expect(getPurchasePaymentStatus({ payment_status: 'pending', due_date: '2026-03-24' })).toBe('overdue')
    expect(getPurchasePaymentStatus({ payment_status: 'paid', due_date: '2026-03-01' })).toBe('paid')
    expect(getPurchasePaymentStatus({ payment_status: 'pending', due_date: null })).toBe('pending')
  })

  it('purchases.get e export-purchases: compra que vence hoje não é vencida', async () => {
    fake.tables.purchases!.push(
      { id: 'PH', ...org, supplier_id: 's1', purchase_date: '2026-03-20', total_amount: 10, payment_status: 'pending', due_date: '2026-03-25', invoice_number: 'NF-H', items: [] },
      { id: 'PY', ...org, supplier_id: 's1', purchase_date: '2026-03-20', total_amount: 20, payment_status: 'pending', due_date: '2026-03-24', invoice_number: 'NF-Y', items: [] }
    )
    const overdue = (await getData('purchases', { status: 'overdue' })).items.map((i: any) => i.id).sort()
    expect(overdue).toEqual(['P2', 'PY'])
    const pending = (await getData('purchases', { status: 'pending' })).items.map((i: any) => i.id).sort()
    expect(pending).toEqual(['P3', 'PH'])
    const csv = decodeCsv(await callPost('export-purchases', { status: ['overdue'] }))
    const text = csv.text
    expect(text).toContain('NF-Y')
    expect(text).not.toContain('NF-H')
  })

  // viewMode 'custom' = regra ampla (vencidas e a vencer); a visão padrão 'clients' só traz parcelas já vencidas.
  it('debtors: parcela que vence hoje (03-25) é a vencer; 03-24 vencida com 1 dia', async () => {
    fake.tables.clients!.push({ id: 'c9', ...org, name: 'Fuso', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push({ id: 'Z1', ...org, client_id: 'c9', number: '90', status: 'completed', entry_date: '2026-03-01', total_amount: 300, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    fake.tables.service_order_installments!.push(
      { id: 'z1', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 1, amount: 100, status: 'pending', due_date: '2026-03-24' },
      { id: 'z2', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 2, amount: 200, status: 'pending', due_date: '2026-03-25' }
    )
    const r = (await getData('debtors', { orderStatusFilters: DONE, clientIds: ['c9'], pageSize: 100, viewMode: 'custom' })).debtorsReport
    const byDue = Object.fromEntries(r.items[0].pendingItems.map((p: any) => [p.dueDate, p]))
    expect(byDue['2026-03-24']).toMatchObject({ status: 'overdue', daysOverdue: 1, amount: 100 })
    expect(byDue['2026-03-25']).toMatchObject({ status: 'current', daysOverdue: 0, amount: 200 })
    expect(r.totals).toMatchObject({ overdue: 100, current: 200, total: 300 })
  })

  it('debtors: filtro de período por dia civil inclui o dia final', async () => {
    fake.tables.clients!.push({ id: 'c9', ...org, name: 'Fuso', created_at: '2026-03-02T10:00:00Z' })
    fake.tables.service_orders!.push({ id: 'Z1', ...org, client_id: 'c9', number: '90', status: 'completed', entry_date: '2026-03-01', total_amount: 100, total_cost_amount: 0, commission_amount: 0, payment_status: 'pending', payment_method: 'pix', is_installment: true, items: [] })
    fake.tables.service_order_installments!.push({ id: 'z1', ...org, service_order_id: 'Z1', kind: 'installment', installment_number: 1, amount: 100, status: 'pending', due_date: '2026-03-25' })
    const r = (await getData('debtors', { orderStatusFilters: DONE, clientIds: ['c9'], dateFrom: '2026-03-25', dateTo: '2026-03-25', viewMode: 'custom' }, false)).debtorsReport
    expect(r.totals.total).toBe(100)
  })

  it('overview: período default é o mês corrente de Brasília e "novos clientes" usa o dia BRT', async () => {
    // 2026-04-01T02:00Z = 31/03 23h BRT (entra em março); 2026-03-01T02:00Z = 28/02 23h BRT (fora).
    fake.tables.clients!.push(
      { id: 'cN1', ...org, name: 'N1', created_at: '2026-04-01T02:00:00Z' },
      { id: 'cN2', ...org, name: 'N2', created_at: '2026-03-01T02:00:00Z' }
    )
    const { overview } = await getData('overview', {}, false)
    // c1 (03-02) e c3 (03-03) do mundo base + cN1.
    expect(overview.newClients).toBe(3)
    expect(overview.chartData).toHaveLength(31)
  })
})

describe('BL-15 virada de mês em UTC', () => {
  useProcessTimeZone('UTC')
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
  afterAll(() => { vi.useRealTimers() })
  beforeEach(() => {
    // 2026-04-01T01:00Z = 31/03 22h BRT: ainda é março em Brasília.
    vi.setSystemTime(new Date('2026-04-01T01:00:00Z'))
    fake = createFakeSupabase(buildWorld({ extended: true, orgB: true }))
    auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  })
  it('overview default continua em março (31 dias)', async () => {
    const { overview } = await getData('overview', {}, false)
    expect(overview.chartData).toHaveLength(31)
  })
})
