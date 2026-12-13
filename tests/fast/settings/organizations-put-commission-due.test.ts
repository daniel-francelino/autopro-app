// PUT /api/organizations: regra da vigência da comissão (commission_due_mode/day/days).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS } from '../../support/phase3-guard-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const FILE = 'server/api/organizations/index.put.ts'

beforeEach(() => {
  fake = createFakeSupabase(guardSeed(['settings.update'], {
    organizations: [{ id: 'org-a', name: 'A', commission_release_mode: 'full', commission_due_mode: 'next_month_day', commission_due_day: 5, commission_due_days: 30 }]
  }))
  const u = USERS.owner
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: u.id, email: u.email } }, error: null })
})

async function put(body: unknown) {
  const event = fakeEvent({ method: 'PUT', cookies: { 'sb-access-token': 'tok' }, body }) as ReturnType<typeof fakeEvent> & { context: { audit: Record<string, any> } }
  event.context = { audit: { requestId: 'req-1', startedAt: 0 } }
  const res = await callHandler(FILE, event)
  return { res, audit: event.context.audit }
}
const orgRow = () => fake.tables.organizations!.find(o => o.id === 'org-a')!
const orgWrites = () => fake.writes.filter(w => w.table === 'organizations')

describe('PUT organizations: regra de vigência da comissão', () => {
  it('persiste modo, dia e dias válidos e audita antes/depois', async () => {
    const { res, audit } = await put({ commission_due_mode: 'days_after', commission_due_day: 10, commission_due_days: 45 })
    expect(res.status).toBe(200)
    expect(orgRow()).toMatchObject({ commission_due_mode: 'days_after', commission_due_day: 10, commission_due_days: 45 })
    const changes = JSON.stringify(audit.changes)
    expect(changes).toContain('commission_due_mode')
    expect(changes).toContain('days_after')
    expect(changes).toContain('45')
  })

  it.each([['x'], [''], [null], [1], ['NEXT_MONTH_DAY']])('modo inválido %j -> 400 sem escrita', async (v) => {
    const { res } = await put({ commission_due_mode: v })
    expect(res.status).toBe(400)
    expect(orgWrites()).toHaveLength(0)
  })

  it.each([[0], [29], [-1], [1.5], ['5'], [null], [true]])('dia inválido %j -> 400 sem escrita', async (v) => {
    const { res } = await put({ commission_due_day: v })
    expect(res.status).toBe(400)
    expect(orgWrites()).toHaveLength(0)
  })

  it.each([[0], [-5], [366], [2.5], ['30'], [null]])('dias inválidos %j -> 400 sem escrita', async (v) => {
    const { res } = await put({ commission_due_days: v })
    expect(res.status).toBe(400)
    expect(orgWrites()).toHaveLength(0)
  })

  it('valores iguais -> 200 sem auditoria', async () => {
    const { res, audit } = await put({ commission_due_day: 5 })
    expect(res.status).toBe(200)
    expect(audit.changes).toBeUndefined()
  })
})
