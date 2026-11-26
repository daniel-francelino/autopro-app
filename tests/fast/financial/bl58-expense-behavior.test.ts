// BL-58 (parte "Comportamento"): categorias de despesa ganham expense_behavior (fixed | variable | unclassified).
// POST valida/força; PUT altera em personalizada e, na padrão, SÓ o comportamento (outros campos seguem 409); defaults nascem 'unclassified'.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS } from '../../support/phase3-guard-fixture'
import { DEFAULT_FINANCIAL_CATEGORIES, ensureDefaultFinancialCategories } from '../../../server/utils/financial-category-defaults'
import { EXPENSE_BEHAVIORS, expenseBehaviorLabel, isExpenseBehaviorKey } from '../../../lib/utils/expense-behavior'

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
  is_default: false, expense_group: 'unclassified', expense_behavior: 'unclassified', deleted_at: null, ...over
})
const rows = () => fake.tables.financial_categories as Row[]

beforeEach(() => {
  auth.refreshSession.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('BL-58 Comportamento: lista compartilhada', () => {
  it('tem fixa, variável e sem classificação; validação e rótulo', () => {
    expect(EXPENSE_BEHAVIORS.map(b => b.key)).toEqual(['fixed', 'variable', 'unclassified'])
    expect(isExpenseBehaviorKey('fixed')).toBe(true)
    expect(isExpenseBehaviorKey('semi')).toBe(false)
    expect(expenseBehaviorLabel('fixed')).toBe('Fixa')
    expect(expenseBehaviorLabel(undefined)).toBe('Sem classificação')
  })
})

describe('BL-58 Comportamento: POST /api/financial/categories', () => {
  it('despesa com comportamento válido grava', async () => {
    seed()
    const res = await post({ name: 'Contador', type: 'expense', expense_behavior: 'fixed' })
    expect(res.status).toBe(200)
    expect(rows()[0]).toMatchObject({ name: 'Contador', expense_behavior: 'fixed' })
  })

  it('inválido: 400 em pt-BR e nada gravado', async () => {
    seed()
    const res = await post({ name: 'X', type: 'expense', expense_behavior: 'semi' })
    expect(res.status).toBe(400)
    expect(res.error?.statusMessage).toMatch(/expense_behavior.*inválido/i)
    expect(rows()).toHaveLength(0)
  })

  it('ausente: unclassified; income força unclassified', async () => {
    seed()
    await post({ name: 'Y', type: 'expense' })
    await post({ name: 'Receita', type: 'income', expense_behavior: 'fixed' })
    expect(rows().map(r => r.expense_behavior)).toEqual(['unclassified', 'unclassified'])
  })
})

describe('BL-58 Comportamento: PUT /api/financial/categories/:id', () => {
  it('altera o comportamento de categoria personalizada', async () => {
    seed([cat('c1')])
    expect((await put('c1', { expense_behavior: 'variable' })).status).toBe(200)
    expect(rows()[0]!.expense_behavior).toBe('variable')
  })

  it('inválido: 400 e valor preservado', async () => {
    seed([cat('c1', { expense_behavior: 'fixed' })])
    const res = await put('c1', { expense_behavior: 'nope' })
    expect(res.status).toBe(400)
    expect(rows()[0]!.expense_behavior).toBe('fixed')
  })

  it('income: ignorado (segue unclassified)', async () => {
    seed([cat('c1', { type: 'income' })])
    expect((await put('c1', { expense_behavior: 'fixed' })).status).toBe(200)
    expect(rows()[0]!.expense_behavior).toBe('unclassified')
  })

  it('categoria padrão: aceita SÓ o comportamento', async () => {
    seed([cat('d1', { is_default: true, name: 'Aluguel', expense_group: 'facilities_utilities' })])
    expect((await put('d1', { expense_behavior: 'fixed' })).status).toBe(200)
    expect(rows()[0]).toMatchObject({ expense_behavior: 'fixed', name: 'Aluguel', expense_group: 'facilities_utilities' })
  })

  it('categoria padrão: qualquer outro campo continua 409 e nada muda', async () => {
    seed([cat('d1', { is_default: true, name: 'Aluguel', expense_group: 'facilities_utilities' })])
    for (const body of [{ name: 'Outro' }, { expense_group: 'other' }, { expense_behavior: 'fixed', color: '#ff0000' }]) {
      const res = await put('d1', body)
      expect(res.status).toBe(409)
    }
    expect(rows()[0]).toMatchObject({ name: 'Aluguel', expense_group: 'facilities_utilities', expense_behavior: 'unclassified' })
  })
})

describe('BL-58 Comportamento: defaults semeados', () => {
  it('todos nascem unclassified (a classificação é do dono)', async () => {
    expect(DEFAULT_FINANCIAL_CATEGORIES.every(c => c.expense_behavior === 'unclassified')).toBe(true)
    seed()
    await ensureDefaultFinancialCategories(fake.client as any, 'org-a', 'test')
    expect(rows()).toHaveLength(9)
    expect(rows().every(r => r.expense_behavior === 'unclassified')).toBe(true)
  })
})

describe('Entra no lucro (counts_in_result): categoria decide o que sai do lucro', () => {
  it('POST: padrão vem do grupo; o dono pode sobrescrever; income = true; valor não booleano = 400', async () => {
    seed()
    await post({ name: 'Retirada', type: 'expense', expense_group: 'owner_withdrawal' })
    await post({ name: 'Pró-labore como custo', type: 'expense', expense_group: 'owner_withdrawal', counts_in_result: true })
    await post({ name: 'Aluguel loja', type: 'expense', expense_group: 'facilities_utilities' })
    await post({ name: 'Receita', type: 'income', counts_in_result: false })
    expect(rows().map(r => r.counts_in_result)).toEqual([false, true, true, true])
    seed()
    const bad = await post({ name: 'X', type: 'expense', counts_in_result: 'sim' })
    expect(bad.status).toBe(400)
    expect(rows()).toHaveLength(0)
  })

  it('PUT: altera na personalizada; trocar o grupo sem o campo segue o padrão do novo grupo; com o campo, vale o do dono', async () => {
    seed([cat('c1')])
    expect((await put('c1', { counts_in_result: false })).status).toBe(200)
    expect(rows()[0]!.counts_in_result).toBe(false)
    await put('c1', { expense_group: 'facilities_utilities' })
    expect(rows()[0]!.counts_in_result).toBe(true)
    await put('c1', { expense_group: 'debt_financing', counts_in_result: true })
    expect(rows()[0]).toMatchObject({ expense_group: 'debt_financing', counts_in_result: true })
    expect((await put('c1', { counts_in_result: 'x' })).status).toBe(400)
  })

  it('categoria padrão: aceita counts_in_result (e comportamento), nada além disso', async () => {
    seed([cat('d1', { is_default: true, name: 'Fornecedores', expense_group: 'parts_materials', counts_in_result: false })])
    expect((await put('d1', { counts_in_result: true, expense_behavior: 'variable' })).status).toBe(200)
    expect(rows()[0]).toMatchObject({ counts_in_result: true, expense_behavior: 'variable' })
    expect((await put('d1', { counts_in_result: false, name: 'Outro' })).status).toBe(409)
    expect(rows()[0]!.counts_in_result).toBe(true)
  })

  it('defaults semeados: só Fornecedores (peças) nasce fora do lucro', () => {
    const out = DEFAULT_FINANCIAL_CATEGORIES.filter(c => c.type === 'expense' && !c.counts_in_result).map(c => c.name)
    expect(out).toEqual(['Fornecedores'])
    expect(DEFAULT_FINANCIAL_CATEGORIES.filter(c => c.type === 'income').every(c => c.counts_in_result)).toBe(true)
  })
})
