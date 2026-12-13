// PR-10: utilitário de notificações (P10-18, P10-19, P10-20). RED: server/utils/notifications.ts não existe.
// API proposta (a confirmar com o developer):
//   createNotifications(supabase, { organizationId, userIds, body, linkPath, category, source })
//   getCommissionStaleRecipients(supabase, organizationId): Promise<string[]> (user_ids; admin + financial.update ativos)
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installNitroGlobals, installServerUtilsGlobals } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'

let fake: FakeSupabase
vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))

installNitroGlobals()
await installServerUtilsGlobals()

const load = () => import('../../../server/utils/notifications') as Promise<{
  createNotifications: (s: unknown, input: Record<string, unknown>) => Promise<unknown>
  getCommissionStaleRecipients: (s: unknown, organizationId: string) => Promise<string[]>
}>
const profile = (user_id: string, organization_id: string, role_id: string, extra: Record<string, unknown> = {}) =>
  ({ id: `p-${user_id}`, user_id, organization_id, role_id, is_owner: false, is_active: true, ...extra })
const input = (over: Record<string, unknown> = {}) => ({
  organizationId: 'org-a', userIds: ['u1', 'u2', 'u3'], body: 'As comissões da OS #100 podem estar desatualizadas após a edição. Revise e recalcule.',
  linkPath: '/app/service-orders?id=o1', category: 'commissions', source: 'service_order', ...over
})

beforeEach(() => {
  fake = createFakeSupabase({
    user_profiles: [
      profile('u-admin', 'org-a', 'r-admin'),
      profile('u-fin1', 'org-a', 'r-fin'),
      profile('u-fin2', 'org-a', 'r-fin'),
      profile('u-fin-off', 'org-a', 'r-fin', { is_active: false }),
      profile('u-att', 'org-a', 'r-att'),
      profile('u-b-admin', 'org-b', 'r-admin'),
      profile('u-b-fin', 'org-b', 'r-fin')
    ],
    roles: [
      { id: 'r-admin', name: 'admin', is_system_role: true },
      { id: 'r-fin', name: 'financeiro', is_system_role: false },
      { id: 'r-att', name: 'atendente', is_system_role: false }
    ],
    actions: [{ id: 'a-fu', code: 'financial.update', deleted_at: null }, { id: 'a-ou', code: 'orders.update', deleted_at: null }],
    role_actions: [
      { role_id: 'r-admin', action_id: 'a-fu', is_granted: true }, // admin também tem a permissão: sem duplicata
      { role_id: 'r-fin', action_id: 'a-fu', is_granted: true },
      { role_id: 'r-att', action_id: 'a-ou', is_granted: true }
    ],
    notifications: []
  })
})

describe('P10-18: createNotifications', () => {
  it('lista vazia: nenhum insert', async () => {
    const { createNotifications } = await load()
    await createNotifications(fake.client, input({ userIds: [] }))
    expect(fake.writes.filter(w => w.table === 'notifications')).toHaveLength(0)
  })
  it('3 destinatários: um único insert com 3 linhas completas', async () => {
    const { createNotifications } = await load()
    await createNotifications(fake.client, input())
    const inserts = fake.writes.filter(w => w.table === 'notifications' && w.op === 'insert')
    expect(inserts).toHaveLength(1)
    const rows = fake.tables.notifications!
    expect(rows.map(r => r.user_id)).toEqual(['u1', 'u2', 'u3'])
    for (const r of rows) {
      expect(r).toMatchObject({ organization_id: 'org-a', type: 'system', category: 'commissions', source: 'service_order', link_path: '/app/service-orders?id=o1' })
      expect(r.read_at ?? null).toBeNull()
      expect(String(r.link_path).startsWith('/')).toBe(true)
      expect(String(r.body).length).toBeGreaterThan(0)
    }
  })
  it('body vazio: não grava notificação', async () => {
    const { createNotifications } = await load()
    await createNotifications(fake.client, input({ body: '' })).catch(() => {})
    expect(fake.tables.notifications).toHaveLength(0)
  })
})

describe('P10-19: createNotifications sem organization_id', () => {
  it('recusa criar notificação sem organização', async () => {
    const { createNotifications } = await load()
    await createNotifications(fake.client, input({ organizationId: undefined })).catch(() => {})
    await createNotifications(fake.client, input({ organizationId: '' })).catch(() => {})
    expect(fake.tables.notifications).toHaveLength(0)
  })
})

describe('P10-20: getCommissionStaleRecipients', () => {
  it('retorna exatamente admin + financeiros ativos da org, sem duplicatas', async () => {
    const { getCommissionStaleRecipients } = await load()
    const r = await getCommissionStaleRecipients(fake.client, 'org-a')
    expect([...r].sort()).toEqual(['u-admin', 'u-fin1', 'u-fin2'])
  })
})
