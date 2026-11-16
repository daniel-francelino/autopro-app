// D3 (extensão, plano-implementacao-recebimento-os.md 2.1): GET /api/service-orders (lista) e
// GET /api/service-orders/:id/edit-data exigem `orders.read`.
// (i) sem o código -> 403 sem ler tabelas de dados; (ii) com o código -> 200; (iii) OS de outra org -> 404 (edit-data);
// (iv) admin e owner (role_actions vazio) -> 200. Usa o requireOrgPermission real.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS, type Persona } from '../../support/phase3-guard-fixture'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const LIST = 'server/api/service-orders/index.get.ts'
const EDIT = 'server/api/service-orders/[id]/edit-data.get.ts'
const DATA_TABLES = ['service_orders', 'clients', 'vehicles', 'master_products', 'employees', 'service_order_installments', 'employee_financial_records', 'products', 'product_categories', 'taxes', 'payment_terminals']

const TABLES = {
  organizations: seedOrganizations('proportional'),
  service_orders: [
    { id: 'o1', organization_id: 'org-a', number: 'OS1', status: 'completed', client_id: null, vehicle_id: null, master_product_id: null, responsible_employees: [], created_at: '2026-01-01', deleted_at: null },
    { id: 'o-b', organization_id: 'org-b', number: 'OSB', status: 'completed', client_id: null, vehicle_id: null, master_product_id: null, responsible_employees: [], created_at: '2026-01-02', deleted_at: null }
  ],
  clients: [],
  vehicles: [],
  master_products: [],
  employees: [],
  products: [],
  product_categories: [],
  taxes: [],
  payment_terminals: [],
  service_order_installments: [],
  employee_financial_records: []
}

const seed = () => createFakeSupabase(guardSeed(['orders.read'], structuredClone(TABLES)))

function login(persona: Persona) {
  const u = USERS[persona]
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: u.id, email: u.email } }, error: null })
}

function trackReads() {
  const read: string[] = []
  const original = fake.client.from.bind(fake.client)
  ;(fake.client as unknown as { from: (t: string) => unknown }).from = (t: string) => {
    read.push(t)
    return original(t)
  }
  return read
}

const runList = () => callHandler(LIST, fakeEvent({ method: 'GET', cookies, query: {} }))
const runEdit = (id: string) => callHandler(EDIT, fakeEvent({ method: 'GET', cookies, params: { id } }))

beforeEach(() => {
  auth.refreshSession.mockReset()
})

describe('GET service-orders (lista) exige orders.read', () => {
  it('role sem o código -> 403 sem ler tabelas de dados', async () => {
    fake = seed()
    fake.tables.role_actions!.length = 0
    const read = trackReads()
    login('sem')
    const res = await runList()
    expect(res.status).toBe(403)
    expect(read.filter(t => DATA_TABLES.includes(t))).toEqual([])
    expect(fake.writes).toHaveLength(0)
  })

  it('role com orders.read -> 200 só com OS da própria org', async () => {
    fake = seed()
    login('com')
    const res = await runList()
    expect(res.status).toBe(200)
    const ids = (res.body as { data: { items: { id: string }[] } }).data.items.map(i => i.id)
    expect(ids).toEqual(['o1'])
  })

  it.each(['admin', 'owner'] as const)('%s passa sem concessão em role_actions', async (persona) => {
    fake = seed()
    fake.tables.role_actions!.length = 0
    login(persona)
    expect((await runList()).status).toBe(200)
  })
})

describe('GET service-orders/:id/edit-data exige orders.read', () => {
  it('role sem o código -> 403 sem ler tabelas de dados', async () => {
    fake = seed()
    fake.tables.role_actions!.length = 0
    const read = trackReads()
    login('sem')
    const res = await runEdit('o1')
    expect(res.status).toBe(403)
    expect(read.filter(t => DATA_TABLES.includes(t))).toEqual([])
    expect(fake.writes).toHaveLength(0)
  })

  it('role com orders.read -> 200 com a OS', async () => {
    fake = seed()
    login('com')
    const res = await runEdit('o1')
    expect(res.status).toBe(200)
    expect((res.body as { data: { order: { id: string } } }).data.order.id).toBe('o1')
  })

  it('OS de outra organização -> 404', async () => {
    fake = seed()
    login('com')
    expect((await runEdit('o-b')).status).toBe(404)
  })

  it.each(['admin', 'owner'] as const)('%s passa sem concessão em role_actions', async (persona) => {
    fake = seed()
    fake.tables.role_actions!.length = 0
    login(persona)
    expect((await runEdit('o1')).status).toBe(200)
  })
})
