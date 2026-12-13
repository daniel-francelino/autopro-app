// BL-06: o detalhe da comissão não pode ler cliente/veículo de outra organização (tenant isolation).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals, callHandler, fakeEvent } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { buildWorld } from '../../support/reports-world'
import { cookies } from '../../support/reports-test-kit'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
installNitroGlobals()
await installServerUtilsGlobals()

const FILE = 'server/api/reports/commissions/[id].get.ts'
const detail = async () => {
  const r = await callHandler(FILE, fakeEvent({ cookies, params: { id: 'r1' } }))
  expect(r.status, JSON.stringify(r.error ?? '')).toBe(200)
  return (r.body as { data: { detail: any } }).data.detail
}

beforeEach(() => {
  fake = createFakeSupabase(buildWorld({ orgB: true }))
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  fake.tables.vehicles!.push(
    { id: 'va', organization_id: 'org-a', deleted_at: null, brand: 'Fiat', model: 'Uno', license_plate: 'AAA1A11' },
    { id: 'vb', organization_id: 'org-b', deleted_at: null, brand: 'Ford', model: 'Ka', license_plate: 'BBB2B22' }
  )
})

describe('BL-06 commissions/[id] isolamento de organização', () => {
  it('cliente e veículo da própria org aparecem', async () => {
    fake.tables.service_orders!.find(o => o.id === 'A')!.vehicle_id = 'va'
    const { order } = await detail()
    expect(order.clientName).toBe('Cliente 1')
    expect(order.vehicleLabel).toContain('AAA1A11')
  })
  it('client_id/vehicle_id apontando para a org B não vazam dados da org B', async () => {
    const os = fake.tables.service_orders!.find(o => o.id === 'A')!
    os.client_id = 'cb'
    os.vehicle_id = 'vb'
    const { order } = await detail()
    expect(order.clientName).not.toBe('Cliente B')
    expect(order.vehicleLabel).toBeNull()
    expect(JSON.stringify(order)).not.toContain('BBB2B22')
  })
})
