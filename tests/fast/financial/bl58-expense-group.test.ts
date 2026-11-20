// BL-58 (parte "Grupo"): categorias de despesa ganham expense_group.
// POST valida/forca o grupo, PUT altera so em personalizada (padrao segue 409), defaults nascem classificados.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS } from '../../support/phase3-guard-fixture'
import { DEFAULT_FINANCIAL_CATEGORIES, ensureDefaultFinancialCategories } from '../../../server/utils/financial-category-defaults'
import { EXPENSE_GROUPS } from '../../../lib/utils/expense-groups'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

const POST = 'server/api/financial/categories/index.post.ts'
const PUT = 'server/api/financial/categories/[id].put.ts'
type Row = Record<string, any>

function seed(categories: Row[] = []) {
  fake = createFakeSupabase(guardSeed(['financial.update'], { financial_categories: categories }))
  const u = USERS.admin
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: u.id, email: u.email } }, error: null })
}

const ctx = { audit: { requestId: '22222222-2222-4222-8222-222222222222', userId: USERS.admin.id, actorType: 'user' } }
const post = (body: unknown) => {
  const e = fakeEvent({ method: 'POST', cookies: { 'sb-access-token': 'tok' }, body })
  ;(e as any).context = ctx
  return callHandler(POST, e)
}
const put = (id: string, body: unknown) => {
  const e = fakeEvent({ method: 'PUT', cookies: { 'sb-access-token': 'tok' }, params: { id }, body })
  ;(e as any).context = ctx
  return callHandler(PUT, e)
}
const cat = (id: string, over: Row = {}): Row => ({
  id, organization_id: 'org-a', name: `Cat ${id}`, type: 'expense', icon: 'i-lucide-folder-open', color: '#64748b',
  is_default: false, expense_group: 'unclassified', deleted_at: null, ...over
})
const rows = () => fake.tables.financial_categories as Row[]

beforeEach(() => {
  auth.refreshSession.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('BL-58 Grupo: POST /api/financial/categories', () => {
  it('despesa com grupo valido grava o grupo', async () => {
    seed()
    const res = await post({ name: 'Combustível', type: 'expense', expense_group: 'operational' })
    expect(res.status).toBe(200)
    expect(rows()[0]).toMatchObject({ name: 'Combustível', expense_group: 'operational' })
  })

  it('grupo invalido: 400 em pt-BR e nada gravado', async () => {
    seed()
    const res = await post({ name: 'X', type: 'expense', expense_group: 'inventado' })
    expect(res.status).toBe(400)
    expect(res.error?.statusMessage).toMatch(/expense_group.*inválido/i)
    expect(rows()).toHaveLength(0)
  })

  it('grupo ausente: unclassified', async () => {
    seed()
    await post({ name: 'Y', type: 'expense' })
    expect(rows()[0]!.expense_group).toBe('unclassified')
  })

  it('income forca unclassified, mesmo com grupo informado', async () => {
    seed()
    await post({ name: 'Receita', type: 'income', expense_group: 'personnel' })
    expect(rows()[0]!.expense_group).toBe('unclassified')
  })
})

describe('BL-58 Grupo: PUT /api/financial/categories/:id', () => {
  it('altera o grupo de categoria personalizada de despesa', async () => {
    seed([cat('c1')])
    const res = await put('c1', { expense_group: 'marketing' })
    expect(res.status).toBe(200)
    expect(rows()[0]!.expense_group).toBe('marketing')
  })

  it('grupo invalido: 400 e grupo preservado', async () => {
    seed([cat('c1', { expense_group: 'personnel' })])
    const res = await put('c1', { expense_group: 'nope' })
    expect(res.status).toBe(400)
    expect(rows()[0]!.expense_group).toBe('personnel')
  })

  it('income: expense_group e ignorado (segue unclassified)', async () => {
    seed([cat('c1', { type: 'income' })])
    const res = await put('c1', { expense_group: 'personnel' })
    expect(res.status).toBe(200)
    expect(rows()[0]!.expense_group).toBe('unclassified')
  })

  it('categoria padrao continua 409 e sem alteracao', async () => {
    seed([cat('d1', { is_default: true, expense_group: 'personnel' })])
    const res = await put('d1', { expense_group: 'other' })
    expect(res.status).toBe(409)
    expect(rows()[0]!.expense_group).toBe('personnel')
  })
})

describe('BL-58 Grupo: defaults semeados', () => {
  it('mapa de grupos dos defaults e valido e correto', () => {
    const keys = new Set<string>(EXPENSE_GROUPS.map(g => g.key))
    for (const c of DEFAULT_FINANCIAL_CATEGORIES) expect(keys.has(c.expense_group)).toBe(true)
    const expense = Object.fromEntries(DEFAULT_FINANCIAL_CATEGORIES.filter(c => c.type === 'expense').map(c => [c.name, c.expense_group]))
    expect(expense).toEqual({
      Aluguel: 'facilities_utilities', Salários: 'personnel', Fornecedores: 'parts_materials',
      Impostos: 'taxes_fees', Marketing: 'marketing', Outros: 'other'
    })
    expect(DEFAULT_FINANCIAL_CATEGORIES.filter(c => c.type === 'income').every(c => c.expense_group === 'unclassified')).toBe(true)
  })

  it('ensureDefaultFinancialCategories grava o grupo em cada linha', async () => {
    seed()
    await ensureDefaultFinancialCategories(fake.client as any, 'org-a', 'test')
    expect(rows()).toHaveLength(9)
    const byKey = (n: string, t: string) => rows().find(r => r.name === n && r.type === t)!
    expect(byKey('Aluguel', 'expense').expense_group).toBe('facilities_utilities')
    expect(byKey('Outros', 'expense').expense_group).toBe('other')
    expect(byKey('Outros', 'income').expense_group).toBe('unclassified')
  })
})
