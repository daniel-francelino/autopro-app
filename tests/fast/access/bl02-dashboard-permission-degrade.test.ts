// Erro nao-403 na checagem de permissao financeira degrada para "sem acesso financeiro" (sem 5xx).
import { describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase } from '../../support/fake-supabase'

const fake = createFakeSupabase({
  subscriptions: [{ id: 's1', organization_id: 'org-a', plan_key: 'pro', status: 'active', deleted_at: null }],
  clients: [{ id: 'c1', organization_id: 'org-a', deleted_at: null, name: 'Cliente' }],
  service_orders: [{ id: 'o1', organization_id: 'org-a', deleted_at: null, number: 1, status: 'open', entry_date: '2026-11-01', total_amount: 99, client_id: 'c1', vehicle_id: null, created_at: '2026-11-01T10:00:00Z' }]
})
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/require-auth', () => ({ requireAuthUser: async () => ({ id: 'u1' }) }))
vi.mock('../../../server/utils/organization', () => ({ resolveOrganizationId: async () => 'org-a' }))
vi.mock('../../../server/utils/require-org-permission', () => ({
  requireOrgPermission: async () => { throw Object.assign(new Error('db down'), { statusCode: 503 }) }
}))

installNitroGlobals()
await installServerUtilsGlobals()

describe('dashboard-stats: falha nao-403 na permissao', () => {
  it('responde 200 sem valores financeiros e registra console.error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await callHandler('server/api/reports/dashboard-stats.get.ts', fakeEvent({ method: 'GET' }))
    expect(res.status).toBe(200)
    const body = res.body as Record<string, unknown> & { recentOrders: Record<string, unknown>[] }
    expect('grossRevenue' in body).toBe(false)
    expect('total_amount' in body.recentOrders[0]!).toBe(false)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })
})
