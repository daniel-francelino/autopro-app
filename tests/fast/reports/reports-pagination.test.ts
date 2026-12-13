// Paginação de relatórios: (1) erro de banco não vaza ao cliente; (2) multi-página sem perder/repetir linhas (BL-36).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { baseWorld } from '../../support/reports-world'
import { fetchAllOrganizationRows } from '../../../server/utils/supabase-pagination'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

beforeEach(() => {
  fake = createFakeSupabase(baseWorld())
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
})

describe('fetchAllOrganizationRows: erro de banco', () => {
  it('GET de relatório não vaza mensagem do banco nem nome da tabela', async () => {
    const secret = 'relation "financial_transactions" permission denied SECRET-DB-DETAIL'
    fake.failNext('financial_transactions', secret)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await callHandler('server/api/reports/costs-profit.get.ts', fakeEvent({
      cookies: { 'sb-access-token': 'tok' },
      query: { dateFrom: '2026-03-01', dateTo: '2026-03-31' }
    }))
    expect(r.status).toBe(500)
    expect(r.error?.statusMessage).toBe('Erro ao carregar dados do relatório.')
    expect(JSON.stringify(r.error)).not.toContain('SECRET-DB-DETAIL')
    expect(JSON.stringify(r.error)).not.toContain('financial_transactions')
    // o detalhe fica no log do servidor
    expect(spy.mock.calls.flat().join(' ')).toContain('SECRET-DB-DETAIL')
    spy.mockRestore()
  })
})

describe('fetchAllOrganizationRows: multi-página (BL-36)', () => {
  it('sem perder nem repetir linhas com created_at repetido (desempate por id)', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      id: `r-${String(i).padStart(3, '0')}`,
      organization_id: 'org-a',
      created_at: `2026-03-0${(i % 3) + 1}` // muitos empates na chave de ordenação
    }))
    const f = createFakeSupabase({ some_table: [...rows].reverse() })
    const out = await fetchAllOrganizationRows<{ id: string }>(f.client, {
      table: 'some_table',
      organizationId: 'org-a',
      order: { column: 'created_at' },
      pageSize: 7
    })
    const ids = out.map(r => r.id)
    expect(ids).toHaveLength(25)
    expect(new Set(ids).size).toBe(25)
    expect([...ids].sort()).toEqual(rows.map(r => r.id).sort())
  })

  it('mais de uma página de 1000 linhas (pageSize padrão)', async () => {
    const rows = Array.from({ length: 2300 }, (_, i) => ({ id: `r-${String(i).padStart(5, '0')}`, organization_id: 'org-a' }))
    const f = createFakeSupabase({ some_table: rows })
    const out = await fetchAllOrganizationRows<{ id: string }>(f.client, { table: 'some_table', organizationId: 'org-a' })
    expect(out).toHaveLength(2300)
    expect(new Set(out.map(r => r.id)).size).toBe(2300)
  })
})
