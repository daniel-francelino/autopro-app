// BL-02 / D4: o Painel omite faturamento e total das OS sem reports.view nem financial.read.
// Contadores operacionais seguem para todo membro. Usa o requireOrgPermission real.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS, type Persona } from '../../support/phase3-guard-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const FILE = 'server/api/reports/dashboard-stats.get.ts'
const today = new Date().toISOString().slice(0, 10)

const TABLES = {
  subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
  clients: [{ id: 'c1', organization_id: 'org-a', deleted_at: null, name: 'Cliente' }],
  service_orders: [
    { id: 'o1', organization_id: 'org-a', deleted_at: null, number: 1, status: 'open', entry_date: today, total_amount: 1234, client_id: 'c1', vehicle_id: null, created_at: `${today}T10:00:00Z` }
  ]
}

function login(persona: Persona) {
  const u = USERS[persona]
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: u.id, email: u.email } }, error: null })
}
const run = () => callHandler(FILE, fakeEvent({ method: 'GET', cookies }))

beforeEach(() => auth.refreshSession.mockReset())

describe('dashboard-stats: valores financeiros (BL-02)', () => {
  it('sem reports.view nem financial.read -> 200, sem grossRevenue e sem total_amount, com contadores', async () => {
    fake = createFakeSupabase(guardSeed(['reports.commissions'], TABLES))
    login('sem')
    const res = await run()
    expect(res.status).toBe(200)
    const body = res.body as Record<string, unknown> & { recentOrders: Record<string, unknown>[] }
    expect('grossRevenue' in body).toBe(false)
    expect(body.openOrdersCount).toBe(1)
    expect(body.totalClients).toBe(1)
    expect(body.recentOrders).toHaveLength(1)
    expect('total_amount' in body.recentOrders[0]!).toBe(false)
  })

  it.each(['reports.view', 'financial.read'])('com %s -> inclui grossRevenue e total_amount', async (code) => {
    fake = createFakeSupabase(guardSeed([code], TABLES))
    login('com')
    const res = await run()
    expect(res.status).toBe(200)
    const body = res.body as { grossRevenue?: number, recentOrders: { total_amount?: number }[] }
    expect(typeof body.grossRevenue).toBe('number')
    expect(body.recentOrders[0]!.total_amount).toBe(1234)
  })

  it.each(['admin', 'owner'] as const)('%s ve valores sem concessao em role_actions', async (persona) => {
    fake = createFakeSupabase(guardSeed(['reports.view'], TABLES))
    fake.tables.role_actions!.length = 0
    login(persona)
    const res = await run()
    expect(res.status).toBe(200)
    expect(typeof (res.body as { grossRevenue?: number }).grossRevenue).toBe('number')
  })
})
