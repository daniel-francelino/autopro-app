// PR-14 (US-08): trilha de auditoria de comissoes com antes/depois POR REGISTRO.
// Fonte: docs/architecture/comissoes-us08-p24-desenho.md parte A. Escritos ANTES do codigo (red).
//
// CONTRATO ADOTADO (PROPOSTO; ver "decisoes em aberto" na resposta):
//   Helper novo: server/utils/audit/commission-changes.ts
//     recordCommissionRecordChanges(event, changes[]) -> MESCLA em changes.extra (nao sobrescreve o extra do handler):
//       extra.commission_records            = [{ id, employee_id, service_order_id?, op, before?:{status,amount}, after?:{status,amount} }]
//       extra.commission_records_total      = total real de mudancas
//       extra.commission_records_truncated  = true se total > MAX_COMMISSION_RECORDS (so entao; omitido/false caso contrario)
//     op: 'create' | 'update' | 'delete' (pendente removida) | 'reverse' (paga estornada/removida).
//     So chaves da whitelist (sem nome de funcionario, D4). Nunca lanca. Lista vazia = nao grava nada.
//     MAX_COMMISSION_RECORDS exportado (desenho sugere 200).
//   Utils aditivos: releaseServiceOrderCommissions devolve `commissionChanges` (mesma forma do input do helper).
//   Handlers P1 chamam o helper: pay-commissions-bulk, reports/commissions/bulk-delete, process-payment,
//     installments/:id/pay, installments/:id DELETE, payment.delete.
//   P2/P3 (cancel, delete OS, financial-transactions DELETE, down-payment, receive-extra-payment, edicao de OS,
//     reports/commissions/:id DELETE after): it.todo no fim.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { seedOrganizations } from '../../support/organizations-fixture'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))
vi.mock('../../../server/utils/employee-commission-plans', () => ({
  resolveEmployeeCommissionRulesForEmployees: vi.fn(async (_s: unknown, _o: string, ids: string[]) =>
    new Map(ids.map(id => [id, [{ id: 'r10', plan_id: 'p1', version_id: 'v1', name: '10%', commission_type: 'percentage', commission_amount: 10, commission_base: 'revenue', category_ids: [], is_default: true }]]))),
  resolveCommissionPlanRules: vi.fn(async () => []),
  fetchCommissionPlan: vi.fn(async () => null)
}))

installNitroGlobals()
await installServerUtilsGlobals()

const cookies = { 'sb-access-token': 'tok' }
const HELPER = '../../../server/utils/audit/commission-changes'
const F = {
  bulkPay: 'server/api/financial/pay-commissions-bulk.post.ts',
  bulkDel: 'server/api/reports/commissions/bulk-delete.post.ts',
  process: 'server/api/service-orders/[id]/process-payment.post.ts',
  instPay: 'server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts',
  instDel: 'server/api/service-orders/[id]/installments/[installmentId].delete.ts',
  undo: 'server/api/service-orders/[id]/payment.delete.ts'
}
const org = (organization_id: string) => ({ organization_id, deleted_at: null })
type Row = Record<string, any>

// ---------------------------------------------------------------- unitario do helper
async function loadHelper() {
  return await import(/* @vite-ignore */ HELPER) as {
    recordCommissionRecordChanges: (event: unknown, changes: Row[]) => void
    MAX_COMMISSION_RECORDS: number
  }
}
const auditEvent = () => ({ context: { audit: { requestId: 'r', startedAt: 0 } as Row } }) as any
const change = (i: number, extra: Row = {}) => ({
  id: `c${i}`, employee_id: 'e1', service_order_id: 'o1', op: 'update',
  before: { status: 'pending', amount: 10 }, after: { status: 'paid', amount: 10 }, ...extra
})

describe('PR14-H: recordCommissionRecordChanges (helper)', () => {
  it('H1: grava tuplas compactas em changes.extra.commission_records (id, employee_id, op, before/after status+amount)', async () => {
    const { recordCommissionRecordChanges } = await loadHelper()
    const e = auditEvent()
    recordCommissionRecordChanges(e, [change(1), { id: 'c2', employee_id: 'e2', op: 'create', after: { status: 'pending', amount: 40 } }])
    expect(e.context.audit.changes.extra.commission_records).toEqual([
      { id: 'c1', employee_id: 'e1', service_order_id: 'o1', op: 'update', before: { status: 'pending', amount: 10 }, after: { status: 'paid', amount: 10 } },
      { id: 'c2', employee_id: 'e2', op: 'create', after: { status: 'pending', amount: 40 } }
    ])
  })

  it('H2: nunca grava nome de funcionario nem campos fora da whitelist (D4)', async () => {
    const { recordCommissionRecordChanges } = await loadHelper()
    const e = auditEvent()
    recordCommissionRecordChanges(e, [change(1, { employee_name: 'Ana Segredo', name: 'Ana Segredo', description: 'Comissao da Ana', before: { status: 'pending', amount: 10, employee_name: 'Ana Segredo' } })])
    const json = JSON.stringify(e.context.audit.changes)
    expect(json).not.toContain('Ana')
    expect(json).not.toContain('description')
    expect(e.context.audit.changes.extra.commission_records[0].before).toEqual({ status: 'pending', amount: 10 })
  })

  it('H3: amount sai numerico (aceita string do banco)', async () => {
    const { recordCommissionRecordChanges } = await loadHelper()
    const e = auditEvent()
    recordCommissionRecordChanges(e, [change(1, { before: { status: 'pending', amount: '12.50' } })])
    expect(e.context.audit.changes.extra.commission_records[0].before.amount).toBe(12.5)
  })

  it('H4: limite N: acima de MAX grava so MAX itens, com total real e truncated:true', async () => {
    const { recordCommissionRecordChanges, MAX_COMMISSION_RECORDS } = await loadHelper()
    const total = MAX_COMMISSION_RECORDS + 50
    const e = auditEvent()
    recordCommissionRecordChanges(e, Array.from({ length: total }, (_, i) => change(i)))
    const extra = e.context.audit.changes.extra
    expect(extra.commission_records).toHaveLength(MAX_COMMISSION_RECORDS)
    expect(extra.commission_records_total).toBe(total)
    expect(extra.commission_records_truncated).toBe(true)
    expect(extra.commission_records[0].id).toBe('c0') // mantem a ordem; descarta o excedente
  })

  it('H5: no limite exato nao trunca', async () => {
    const { recordCommissionRecordChanges, MAX_COMMISSION_RECORDS } = await loadHelper()
    const e = auditEvent()
    recordCommissionRecordChanges(e, Array.from({ length: MAX_COMMISSION_RECORDS }, (_, i) => change(i)))
    const extra = e.context.audit.changes.extra
    expect(extra.commission_records).toHaveLength(MAX_COMMISSION_RECORDS)
    expect(extra.commission_records_total).toBe(MAX_COMMISSION_RECORDS)
    expect(extra.commission_records_truncated ?? false).toBe(false)
  })

  it('H6: lote no limite cabe no teto de 32 KB (nao vira resumo truncado)', async () => {
    const { recordCommissionRecordChanges, MAX_COMMISSION_RECORDS } = await loadHelper()
    const { buildChanges } = await import('../../../server/utils/audit/record')
    const e = auditEvent()
    recordCommissionRecordChanges(e, Array.from({ length: MAX_COMMISSION_RECORDS }, (_, i) => change(i, { id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, employee_id: '11111111-1111-4111-8111-111111111111', service_order_id: '22222222-2222-4222-8222-222222222222' })))
    expect(JSON.stringify(e.context.audit.changes).length).toBeLessThan(32 * 1024)
    expect(buildChanges({ after: e.context.audit.changes })).toBeTruthy()
  })

  it('H7: mescla com o extra do handler em qualquer ordem (recordAudit depois e antes)', async () => {
    const { recordCommissionRecordChanges } = await loadHelper()
    const { recordAudit } = await import('../../../server/utils/audit/record')
    const a = auditEvent()
    recordCommissionRecordChanges(a, [change(1)])
    recordAudit(a, { extra: { paidCount: 1 } })
    const b = auditEvent()
    recordAudit(b, { extra: { paidCount: 1 } })
    recordCommissionRecordChanges(b, [change(1)])
    for (const e of [a, b]) {
      expect(e.context.audit.changes.extra.paidCount).toBe(1)
      expect(e.context.audit.changes.extra.commission_records).toHaveLength(1)
    }
  })

  it('H8: lista vazia nao grava nada; evento sem contexto de auditoria nao lanca', async () => {
    const { recordCommissionRecordChanges } = await loadHelper()
    const e = auditEvent()
    recordCommissionRecordChanges(e, [])
    expect(e.context.audit.changes?.extra?.commission_records).toBeUndefined()
    expect(() => recordCommissionRecordChanges({ context: {} } as any, [change(1)])).not.toThrow()
  })

  it('H9: entrada invalida/hostil nao lanca (gravacao nao bloqueante)', async () => {
    const { recordCommissionRecordChanges } = await loadHelper()
    const hostile = { get id(): string { throw new Error('boom') } }
    expect(() => recordCommissionRecordChanges(auditEvent(), [hostile as any, null as any, undefined as any])).not.toThrow()
    expect(() => recordCommissionRecordChanges(auditEvent(), undefined as any)).not.toThrow()
  })
})

// ---------------------------------------------------------------- endpoints P1
function seed(extraRecords: Row[] = []) {
  fake = createFakeSupabase({
    organizations: seedOrganizations('proportional'),
    user_profiles: [{ id: 'p1', user_id: 'u1', organization_id: 'org-a', role_id: 'r', is_owner: false, is_active: true, employee_id: null }],
    roles: [{ id: 'r', name: 'operador', is_system_role: false }],
    actions: ['financial.update', 'financial.delete', 'orders.pay', 'orders.update', 'orders.cancel'].map((code, i) => ({ id: `a${i}`, code, deleted_at: null })),
    role_actions: [0, 1, 2, 3, 4].map(i => ({ role_id: 'r', action_id: `a${i}`, is_granted: true })),
    bank_accounts: [
      { id: 'acc-a', organization_id: 'org-a', current_balance: 1000, is_active: true },
      { id: 'acc-b', organization_id: 'org-b', current_balance: 50, is_active: true }
    ],
    bank_account_statements: [], financial_transactions: [],
    financial_categories: [
      { id: 'cat-sal', ...org('org-a'), name: 'Salários', type: 'expense', is_default: true },
      { id: 'cat-srv', ...org('org-a'), name: 'Serviços', type: 'income', is_default: true }
    ],
    employees: [{ id: 'e1', ...org('org-a'), name: 'Ana Segredo' }, { id: 'eb', ...org('org-b'), name: 'Beto' }],
    employee_financial_records: [
      { id: 'cm1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 100, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' },
      { id: 'cm2', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-06' },
      { id: 'cm-b', ...org('org-b'), employee_id: 'eb', record_type: 'commission', amount: 70, status: 'pending', reference_date: '2026-03-05' },
      ...extraRecords
    ],
    service_orders: [{
      id: 'o1', ...org('org-a'), number: '100', status: 'completed', entry_date: '2026-03-10', total_amount: 1000, discount: 0,
      total_taxes_amount: 0, payment_status: 'pending', commission_release_mode: 'proportional', commission_manual_adjustments_log: [],
      responsible_employees: [{ employee_id: 'e1' }], items: [{ id: 'it1', total_price: 1000, cost_price: 0, quantity: 1 }]
    }],
    clients: [], vehicles: [], master_products: [], appointments: [],
    service_order_installments: [], service_order_events: []
  })
}

beforeEach(() => {
  seed()
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u1', email: 'a@a.com' } }, error: null })
  auth.refreshSession.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** Chama o handler com contexto de auditoria e devolve o que o plugin anexaria a linha. */
async function audited(file: string, o: { method?: string, params?: Record<string, string>, body?: unknown } = {}) {
  const e = fakeEvent({ method: o.method ?? 'POST', cookies, params: o.params, body: o.body ?? {} }) as any
  e.context = { audit: { requestId: 'req-1', userId: 'u1', actorType: 'user', startedAt: 0 } }
  const res = await callHandler(file, e)
  return { res, audit: e.context.audit as Row }
}
const records = (audit: Row): Row[] => audit.changes?.extra?.commission_records ?? []
const byId = (audit: Row, id: string) => records(audit).find(r => r.id === id)
const noNames = (audit: Row) => expect(JSON.stringify(audit.changes ?? {})).not.toMatch(/Ana Segredo|Beto/)

describe('PR14-P1: pay-commissions-bulk', () => {
  it('B1: cada comissao paga registra before pending / after paid com valor e funcionario; extra anterior preservado', async () => {
    const { res, audit } = await audited(F.bulkPay, { body: { registroIds: ['cm1', 'cm2'] } })
    expect(res.status).toBe(200)
    expect(byId(audit, 'cm1')).toMatchObject({ employee_id: 'e1', op: 'update', before: { status: 'pending', amount: 100 }, after: { status: 'paid', amount: 100 } })
    expect(byId(audit, 'cm2')).toMatchObject({ before: { status: 'pending', amount: 40 }, after: { status: 'paid', amount: 40 } })
    expect(audit.changes.extra).toMatchObject({ paidCount: 2 })
    noNames(audit)
  })

  it('B2: item que falha ou nao elegivel/outra org NAO entra como mudanca (isolamento)', async () => {
    fake.tables.employee_financial_records!.push({ id: 'adv1', ...org('org-a'), employee_id: 'e1', record_type: 'advance', amount: 10, status: 'pending', reference_date: '2026-03-06' })
    const { res, audit } = await audited(F.bulkPay, { body: { registroIds: ['cm1', 'adv1', 'cm-b', 'nope'] } })
    expect(res.status).toBe(200)
    expect((res.body as any).data).toMatchObject({ paidCount: 1 })
    expect(records(audit).map(r => r.id)).toEqual(['cm1'])
    // extra.results do handler lista cm-b como NOT_FOUND (preexistente); a trilha de comissao nao pode conte-lo.
    expect(JSON.stringify(audit.changes.extra.commission_records)).not.toContain('cm-b')
  })

  it('B3: falha de etapa com desfazer nao deixa registro como paid na trilha', async () => {
    fake.failNext('bank_account_statements', 'boom', { op: 'insert' })
    const { res, audit } = await audited(F.bulkPay, { body: { registroIds: ['cm1', 'cm2'] } })
    expect((res.body as any).data).toMatchObject({ paidCount: 1, failedCount: 1 })
    expect(records(audit).map(r => r.id)).toEqual(['cm2'])
  })
})

describe('PR14-P1: reports/commissions/bulk-delete', () => {
  const paid = () => [
    { id: 'cp1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', reference_date: '2026-03-07', financial_transaction_id: 'ftp', payment_date: '2026-03-08' }
  ]
  const withPaid = () => {
    seed(paid())
    fake.tables.financial_transactions!.push({ id: 'ftp', ...org('org-a'), type: 'expense', status: 'paid', amount: 60, bank_account_id: 'acc-a', employee_financial_record_id: 'cp1' })
    fake.tables.bank_account_statements!.push({ id: 'sp', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 'ftp', transaction_type: 'expense', amount: 60, previous_balance: 1060, balance_after: 1000 })
  }

  it('D1: pendente excluida: op delete, before pending com valor, sem after', async () => {
    const { res, audit } = await audited(F.bulkDel, { body: { registroIds: ['cm1', 'cm2'] } })
    expect(res.status).toBe(200)
    expect(byId(audit, 'cm1')).toMatchObject({ employee_id: 'e1', op: 'delete', before: { status: 'pending', amount: 100 } })
    expect(byId(audit, 'cm1')!.after).toBeUndefined()
    expect(byId(audit, 'cm2')).toMatchObject({ op: 'delete', before: { status: 'pending', amount: 40 } })
    expect(audit.changes.extra).toMatchObject({ deletedCount: 2 })
    noNames(audit)
  })

  it('D2: paga estornada: op reverse, before paid com valor', async () => {
    withPaid()
    const { res, audit } = await audited(F.bulkDel, { body: { registroIds: ['cp1'], reason: 'duplicidade' } })
    expect(res.status).toBe(200)
    expect(byId(audit, 'cp1')).toMatchObject({ employee_id: 'e1', op: 'reverse', before: { status: 'paid', amount: 60 } })
  })

  it('D3: item inexistente/outra org nao entra nas mudancas', async () => {
    const { res, audit } = await audited(F.bulkDel, { body: { registroIds: ['cm1', 'cm-b', 'nope'] } })
    expect((res.body as any).data).toMatchObject({ deletedCount: 1, failedCount: 2 })
    expect(records(audit).map(r => r.id)).toEqual(['cm1'])
  })
})

describe('PR14-S: tamanho de changes com lote de 200 ids (UUID) vs teto de 32 KB', () => {
  const uuid = (prefix: number, i: number) => `${String(prefix).padStart(8, '0')}-0000-4000-8000-${String(i).padStart(12, '0')}`
  const EMP = '11111111-1111-4111-8111-111111111111'
  const OS = '22222222-2222-4222-8222-222222222222'
  const bulk = () => Array.from({ length: 200 }, (_, i) => ({
    id: uuid(1, i), ...org('org-a'), employee_id: EMP, record_type: 'commission', amount: 123.45, status: 'pending',
    service_order_id: OS, reference_date: '2026-03-05'
  }))
  const size = (audit: Row) => Buffer.byteLength(JSON.stringify(audit.changes), 'utf8')

  // RISCO MEDIDO: o plugin so aplica o teto de 32 KB a before/after (buildChanges); `changes.extra` (results + commission_records)
  // e gravado via redact() SEM teto em build.ts. Entao o limite de 32 KB nao protege este payload. Ver numero no log do teste.
  it.fails('S1: pagamento em lote de 200 ids: changes serializado cabe em 32 KB', async () => {
    const rows = bulk()
    seed(rows)
    const { res, audit } = await audited(F.bulkPay, { body: { registroIds: rows.map(r => r.id) } })
    expect(res.status).toBe(200)
    const n = size(audit)
    console.info(`[PR14-S1] pay 200 ids: changes=${n} bytes; commission_records=${records(audit).length}; results=${audit.changes.extra.results.length}`)
    expect(n).toBeLessThan(32 * 1024)
  })

  it.fails('S2: exclusao em lote de 200 ids: changes serializado cabe em 32 KB', async () => {
    const rows = bulk()
    seed(rows)
    const { res, audit } = await audited(F.bulkDel, { body: { registroIds: rows.map(r => r.id) } })
    expect(res.status).toBe(200)
    const n = size(audit)
    console.info(`[PR14-S2] delete 200 ids: changes=${n} bytes; commission_records=${records(audit).length}; results=${audit.changes.extra.results.length}`)
    expect(n).toBeLessThan(32 * 1024)
  })
})

describe('PR14-P1: process-payment', () => {
  const payload = { paymentMethod: 'pix', bankAccountId: 'acc-a', installments: [{ amount: 400, status: 'paid' }, { amount: 600 }] }

  it('P1: comissao criada pelo recebimento aparece como create com after pending/valor; extra da OS preservado', async () => {
    seed(); fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1')
    const { res, audit } = await audited(F.process, { params: { id: 'o1' }, body: payload })
    expect(res.status).toBe(200)
    const created = records(audit).filter(r => r.op === 'create')
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ employee_id: 'e1', service_order_id: 'o1', after: { status: 'pending', amount: 40 } })
    expect(created[0].before).toBeUndefined()
    // totalCommission = direito total da OS (10% de 1000); 40 e so o valor liberado (400/1000), visto em after.amount.
    expect(audit.changes.extra).toMatchObject({ totalCommission: 100 })
    noNames(audit)
  })

  it('P2: comissao ja existente: o motor insere registro DELTA novo (create), sem alterar o existente', async () => {
    seed()
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1')
    fake.tables.employee_financial_records!.push({ id: 'cos', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 10, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' })
    const { res, audit } = await audited(F.process, { params: { id: 'o1' }, body: payload })
    expect(res.status).toBe(200)
    // Caminho automatico: released(40) - existente(10) = delta 30 em NOVO registro; 'cos' permanece intacto.
    // Decisao de produto em aberto: auditar tambem o total por funcionario (10 -> 40) em vez de so o delta.
    expect(byId(audit, 'cos')).toBeUndefined()
    const created = records(audit).filter(r => r.op === 'create')
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ employee_id: 'e1', service_order_id: 'o1', after: { status: 'pending', amount: 30 } })
    expect(created[0].before).toBeUndefined()
    expect(fake.tables.employee_financial_records!.find(r => r.id === 'cos')!.amount).toBe(10)
    noNames(audit)
  })
})

describe('PR14-P1: installments/:id/pay', () => {
  it('I1: recebimento da parcela gera registro DELTA (create) e nao altera a comissao existente', async () => {
    seed([{ id: 'cos', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' }])
    // O seed padrao ja traz cm1/cm2 pendentes na OS o1 (soma 180 > direito); isola so 'cos' como unica comissao existente.
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1' || r.id === 'cos')
    fake.tables.service_order_installments!.push(
      { id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 400, status: 'paid', payment_date: '2026-03-01' },
      { id: 'i2', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 2, amount: 600, status: 'pending', due_date: '2026-04-01' }
    )
    const { res, audit } = await audited(F.instPay, { params: { id: 'o1', installmentId: 'i2' }, body: { bankAccountId: 'acc-a', paymentMethod: 'pix' } })
    expect(res.status).toBe(200)
    // released(100) - existente(40) = delta 60 em NOVO registro. Agregado por funcionario (40 -> 100): decisao de produto em aberto.
    expect(byId(audit, 'cos')).toBeUndefined()
    const created = records(audit).filter(r => r.op === 'create')
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ employee_id: 'e1', service_order_id: 'o1', after: { status: 'pending', amount: 60 } })
    expect(created[0].before).toBeUndefined()
    expect(audit.changes.extra).toMatchObject({ installmentId: 'i2' })
    noNames(audit)
  })

  it('I2: a parcela tem `after` (status paid) alem do before', async () => {
    seed()
    fake.tables.service_order_installments!.push({ id: 'i2', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 1000, status: 'pending', due_date: '2026-04-01' })
    const { res, audit } = await audited(F.instPay, { params: { id: 'o1', installmentId: 'i2' }, body: { bankAccountId: 'acc-a', paymentMethod: 'pix' } })
    expect(res.status).toBe(200)
    expect(audit.changes.diff?.status).toEqual({ from: 'pending', to: 'paid' })
  })
})

describe('PR14-P1: installments/:id DELETE (estorno de parcela)', () => {
  it('E1: comissao pendente reduzida/removida pelo estorno aparece com before de valor', async () => {
    seed([{ id: 'cos', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 40, status: 'pending', service_order_id: 'o1', reference_date: '2026-03-05' }])
    fake.tables.service_order_installments!.push({ id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 400, status: 'pending', due_date: '2026-04-01' })
    fake.tables.service_orders![0]!.payment_status = 'partial'
    const { res, audit } = await audited(F.instDel, { method: 'DELETE', params: { id: 'o1', installmentId: 'i1' }, body: { reason: 'erro de lancamento' } })
    expect(res.status).toBe(200)
    const r = byId(audit, 'cos')
    expect(r).toMatchObject({ employee_id: 'e1', before: { status: 'pending', amount: 40 } })
    expect(['update', 'delete']).toContain(r!.op)
    expect(audit.changes.extra).toMatchObject({ installmentId: 'i1', reason: 'erro de lancamento' })
    noNames(audit)
  })
})

describe('PR14-P1: payment.delete (estorno de pagamento)', () => {
  it('U1: comissoes pendentes removidas: 1 registro por comissao com ids/valores; contagens antigas preservadas', async () => {
    const { res, audit } = await audited(F.undo, { method: 'DELETE', params: { id: 'o1' } })
    expect(res.status).toBe(200)
    expect(byId(audit, 'cm1')).toMatchObject({ employee_id: 'e1', op: 'delete', before: { status: 'pending', amount: 100 } })
    expect(byId(audit, 'cm2')).toMatchObject({ op: 'delete', before: { status: 'pending', amount: 40 } })
    expect(records(audit).map(r => r.id)).not.toContain('cm-b')
    expect(audit.changes.extra.deleted).toMatchObject({ commissions: 2 })
    noNames(audit)
  })

  it('U2: comissao paga ativa bloqueia (409) e nao grava mudancas de comissao', async () => {
    seed([{ id: 'cp1', ...org('org-a'), employee_id: 'e1', record_type: 'commission', amount: 60, status: 'paid', service_order_id: 'o1', reference_date: '2026-03-07' }])
    const { res, audit } = await audited(F.undo, { method: 'DELETE', params: { id: 'o1' } })
    expect(res.status).toBe(409)
    expect(records(audit)).toHaveLength(0)
  })
})

describe('PR14-U: utils devolvem a lista de mudancas (campo aditivo, API existente intacta)', () => {
  it('R1: releaseServiceOrderCommissions devolve commissionChanges e mantem commissions/warnings/totalCommission', async () => {
    seed()
    fake.tables.employee_financial_records = fake.tables.employee_financial_records!.filter(r => r.service_order_id !== 'o1')
    fake.tables.service_order_installments!.push({ id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 400, status: 'paid', payment_date: '2026-03-01' })
    const { releaseServiceOrderCommissions } = await import('../../../server/utils/service-order-commissions')
    const out = await releaseServiceOrderCommissions({ supabase: fake.client, organizationId: 'org-a', orderId: 'o1', userEmail: 'a@a.com' } as any) as Row
    expect(out).toHaveProperty('warnings')
    expect(out).toHaveProperty('totalCommission')
    expect(out.commissionChanges).toEqual([
      expect.objectContaining({ employee_id: 'e1', op: 'create', after: expect.objectContaining({ status: 'pending' }) })
    ])
    expect(JSON.stringify(out.commissionChanges)).not.toContain('Ana Segredo')
  })

  it('R2: reverseServiceOrderReceipt devolve commissionChanges (array) alem de orderId/warnings', async () => {
    seed()
    fake.tables.service_order_installments!.push({ id: 'i1', ...org('org-a'), service_order_id: 'o1', kind: 'installment', installment_number: 1, amount: 400, status: 'paid', financial_transaction_id: 't1', payment_date: '2026-03-01' })
    fake.tables.financial_transactions!.push({ id: 't1', ...org('org-a'), type: 'income', status: 'paid', amount: 400, service_order_id: 'o1', service_order_installment_id: 'i1', bank_account_id: 'acc-a' })
    fake.tables.bank_account_statements!.push({ id: 's1', ...org('org-a'), bank_account_id: 'acc-a', financial_transaction_id: 't1', transaction_type: 'income', amount: 400, previous_balance: 600, balance_after: 1000 })
    const { reverseServiceOrderReceipt } = await import('../../../server/utils/service-order-receipt-reversal')
    const out = await reverseServiceOrderReceipt({
      supabase: fake.client, organizationId: 'org-a', userEmail: 'a@a.com', reason: 'erro', source: 'service_orders.financial_transactions.delete',
      transaction: { id: 't1', type: 'income', service_order_id: 'o1', service_order_installment_id: 'i1' }
    } as any) as Row
    expect(out).toHaveProperty('orderId')
    expect(Array.isArray(out.commissionChanges)).toBe(true)
  })
})

describe('PR14-P2/P3 (fora do escopo desta PR; cobertura pendente)', () => {
  it.todo('P2: reports/commissions/:id DELETE grava after (status/estorno) alem do before')
  it.todo('P2: financial-transactions/:tx DELETE grava comissoes afetadas via commissionChanges')
  it.todo('P2: down-payment e receive-extra-payment gravam comissoes afetadas')
  it.todo('P2: cancel e DELETE service-orders/:id gravam comissoes canceladas/removidas por registro')
  it.todo('P2: POST service-orders (edicao de responsaveis/itens) grava comissoes afetadas')
  it.todo('P3: generate-commissions inclui id/status/valor por registro e zeroReason no extra')
  it.todo('guarda estatica: todo handler de escrita de comissao/OS chama recordAudit (anti-regressao)')
})
