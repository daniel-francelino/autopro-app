// Regra de exclusão/cancelamento de OS:
//  - excluir só OS "limpa" (não concluída, sem pagamento, sem parcela, sem recebimento, sem comissão paga);
//  - OS concluída/cancelada ou com pagamento só se cancela (cancelando o pagamento antes);
//  - motivo obrigatório ao cancelar e ao excluir, gravado no histórico e na auditoria.
// NFS-e fica fora da regra por decisão do produto (revisão fiscal à parte).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeEvent, installNitroGlobals, installServerUtilsGlobals, callHandler } from '../../support/handler-harness'
import { createFakeSupabase, type FakeSupabase } from '../../support/fake-supabase'
import { guardSeed, USERS } from '../../support/phase3-guard-fixture'
import { seedOrganizations } from '../../support/organizations-fixture'
import {
  getServiceOrderDeletionBlock,
  isServiceOrderDeletable,
  SERVICE_ORDER_DELETION_BLOCK_MESSAGES
} from '../../../lib/utils/service-order-deletion'
import { renderOsEvent } from '../../../server/utils/os-history/render'

let fake: FakeSupabase
const auth = { getUser: vi.fn(), refreshSession: vi.fn() }

vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))
vi.mock('../../../server/utils/supabase-anon', () => ({ getSupabaseAnonClient: () => ({ auth }) }))
vi.mock('stripe', () => ({ default: class {} }))

installNitroGlobals()
await installServerUtilsGlobals()

type Row = Record<string, unknown>
const cookies = { 'sb-access-token': 'tok' }
const CANCEL = 'server/api/service-orders/[id]/cancel.post.ts'
const DELETE_OS = 'server/api/service-orders/[id].delete.ts'
const REASON = 'Criada por engano'

describe('regra pura: getServiceOrderDeletionBlock', () => {
  it.each(['estimate', 'open', 'in_progress', 'waiting_for_part'])('status %s, sem pagamento: pode excluir', (status) => {
    expect(getServiceOrderDeletionBlock({ status, payment_status: 'pending' })).toBeNull()
    expect(isServiceOrderDeletable({ status, payment_status: 'pending' })).toBe(true)
  })

  it.each(['completed', 'invoiced', 'delivered'])('status %s (concluída): não pode excluir, só cancelar', (status) => {
    expect(getServiceOrderDeletionBlock({ status, payment_status: 'pending' })).toEqual({ code: 'concluded', message: SERVICE_ORDER_DELETION_BLOCK_MESSAGES.concluded })
  })

  it('cancelada: não pode excluir (o registro do cancelamento é mantido)', () => {
    expect(getServiceOrderDeletionBlock({ status: 'cancelled', payment_status: 'pending' })?.code).toBe('cancelled')
  })

  it.each(['paid', 'partial'])('pagamento %s: não pode excluir mesmo com OS aberta', (payment_status) => {
    expect(getServiceOrderDeletionBlock({ status: 'open', payment_status })?.code).toBe('has_payment')
  })

  it('OS aberta com plano de parcelas (a listagem já sabe): não pode excluir', () => {
    expect(getServiceOrderDeletionBlock({ status: 'open', payment_status: 'pending', is_installment: true })?.code).toBe('has_payment')
    expect(getServiceOrderDeletionBlock({ status: 'open', payment_status: 'pending', installments_progress: { paid: 0, total: 3 } })?.code).toBe('has_payment')
  })

  it('payment_status ausente conta como pendente; status ausente não bloqueia por si só', () => {
    expect(getServiceOrderDeletionBlock({ status: 'open', payment_status: null })).toBeNull()
    expect(getServiceOrderDeletionBlock({})).toBeNull()
  })

  it('concluída E paga: a mensagem manda cancelar (status vem antes do pagamento)', () => {
    expect(getServiceOrderDeletionBlock({ status: 'completed', payment_status: 'paid' })?.message).toMatch(/Cancele a OS/)
  })
})

function seed(order: Row = {}, extra: Record<string, Row[]> = {}) {
  const codes = ['orders.cancel', 'orders.delete']
  fake = createFakeSupabase(guardSeed(codes, {
    organizations: seedOrganizations('full'),
    service_orders: [{ id: 'o1', organization_id: 'org-a', number: 'OS1', status: 'open', payment_status: 'pending', total_amount: 100, discount: 0, total_taxes_amount: 0, items: [], responsible_employees: [], deleted_at: null, ...order }],
    service_order_installments: [],
    financial_transactions: [],
    employee_financial_records: [],
    bank_account_statements: [],
    bank_accounts: [],
    employees: [],
    service_order_events: [],
    ...extra
  }))
  const u = USERS.com
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: u.id, email: u.email } }, error: null })
}

const call = (file: string, method: string, body?: unknown) => {
  const e = fakeEvent({ method, cookies, params: { id: 'o1' }, body })
  const ctx: { audit: Record<string, any> } = { audit: {} }
  Object.assign(e, { context: ctx })
  return callHandler(file, e).then(res => ({ res, audit: ctx.audit }))
}
const order = () => (fake.tables.service_orders as Row[])[0]!
const events = (type?: string): Row[] => ((fake.tables.service_order_events ?? []) as Row[]).filter(e => !type || e.event_type === type)
const noDestructiveWrites = () => fake.writes.filter(w => w.op !== 'select' && w.table !== 'service_order_events' && w.table !== 'audit_logs')

beforeEach(() => {
  auth.refreshSession.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('motivo obrigatório', () => {
  it.each([
    ['cancelar', CANCEL, 'POST'],
    ['excluir', DELETE_OS, 'DELETE']
  ] as const)('%s sem motivo: 400 e nenhuma escrita', async (_l, file, method) => {
    seed()
    for (const body of [undefined, {}, { reason: '' }, { reason: '   ' }, { reason: 123 }]) {
      const { res } = await call(file, method, body)
      expect(res.status, JSON.stringify(body)).toBe(400)
    }
    expect(order().status).toBe('open')
    expect(order().deleted_at).toBeNull()
    expect(noDestructiveWrites()).toHaveLength(0)
  })

  it.each([
    ['cancelar', CANCEL, 'POST'],
    ['excluir', DELETE_OS, 'DELETE']
  ] as const)('%s com motivo acima de 500 caracteres: 400', async (_l, file, method) => {
    seed()
    const { res } = await call(file, method, { reason: 'x'.repeat(501) })
    expect(res.status).toBe(400)
    expect(order().status).toBe('open')
  })

  it('o motivo é aparado nas pontas', async () => {
    seed()
    const { res, audit } = await call(DELETE_OS, 'DELETE', { reason: `  ${REASON}  ` })
    expect(res.status).toBe(200)
    expect(audit.changes?.extra?.reason).toBe(REASON)
  })
})

describe('excluir: só OS limpa', () => {
  it.each(['estimate', 'open', 'in_progress', 'waiting_for_part'])('OS %s sem pagamento: exclui (200), grava motivo no histórico e na auditoria', async (status) => {
    seed({ status })
    const { res, audit } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(200)
    expect(order().deleted_at).toBeTruthy()
    const e = events('order.deleted')
    expect(e).toHaveLength(1)
    expect((e[0]!.payload as Row).reason).toBe(REASON)
    expect(audit.changes?.extra?.reason).toBe(REASON)
    // o histórico mostra o motivo
    const text = renderOsEvent({ ...e[0]!, occurred_at: 'x', actor_name: 'Maria' } as any).description
    expect(text).toMatch(/Motivo: Criada por engano\./)
  })

  it.each(['completed', 'invoiced', 'delivered'])('OS %s (concluída): 409, nada é excluído, nenhum evento', async (status) => {
    seed({ status })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(409)
    expect(res.error?.statusMessage).toMatch(/Cancele a OS/)
    expect(order().deleted_at).toBeNull()
    expect(events()).toHaveLength(0)
    expect(noDestructiveWrites()).toHaveLength(0)
  })

  it('OS cancelada: 409 (o cancelamento fica registrado)', async () => {
    seed({ status: 'cancelled' })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(409)
    expect(order().deleted_at).toBeNull()
  })

  it.each(['paid', 'partial'])('OS aberta com pagamento %s: 409 e nada muda', async (payment_status) => {
    seed({ payment_status })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(409)
    expect(order().deleted_at).toBeNull()
    expect(noDestructiveWrites()).toHaveLength(0)
  })

  it('OS aberta com parcela (mesmo pendente): 409 e a parcela continua', async () => {
    seed({}, { service_order_installments: [{ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', status: 'pending', amount: 50, deleted_at: null }] })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(409)
    expect(order().deleted_at).toBeNull()
    expect((fake.tables.service_order_installments as Row[])).toHaveLength(1)
    expect(noDestructiveWrites()).toHaveLength(0)
  })

  it('parcela já removida (deleted_at) não conta como efeito financeiro', async () => {
    seed({}, { service_order_installments: [{ id: 'i1', organization_id: 'org-a', service_order_id: 'o1', status: 'pending', amount: 50, deleted_at: '2026-01-01T00:00:00Z' }] })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(200)
  })

  it('OS aberta com recebimento (entrada) ligado a ela: 409', async () => {
    seed({}, { financial_transactions: [{ id: 't1', organization_id: 'org-a', service_order_id: 'o1', type: 'income', status: 'paid', amount: 30, deleted_at: null }] })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(409)
    expect(order().deleted_at).toBeNull()
  })

  it('OS aberta com comissão paga: continua bloqueada pela regra de comissão', async () => {
    seed({}, { employee_financial_records: [{ id: 'c1', organization_id: 'org-a', service_order_id: 'o1', record_type: 'commission', amount: 10, status: 'paid', employee_id: 'e1', financial_transaction_id: null, deleted_at: null }] })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(409)
    expect(order().deleted_at).toBeNull()
  })

  it('OS de outra organização: 404 (o guarda não vaza existência)', async () => {
    seed({ organization_id: 'org-b' })
    const { res } = await call(DELETE_OS, 'DELETE', { reason: REASON })
    expect(res.status).toBe(404)
  })
})

describe('cancelar: motivo no histórico e na auditoria; regra de pagamento intacta', () => {
  it('cancela com motivo: order.cancelled leva o motivo e o histórico o exibe', async () => {
    seed({ status: 'in_progress' })
    const { res, audit } = await call(CANCEL, 'POST', { reason: 'Cliente desistiu' })
    expect(res.status).toBe(200)
    expect(order().status).toBe('cancelled')
    const e = events('order.cancelled')
    expect(e).toHaveLength(1)
    expect((e[0]!.payload as Row).reason).toBe('Cliente desistiu')
    expect(audit.changes?.extra?.reason).toBe('Cliente desistiu')
    const text = renderOsEvent({ ...e[0]!, occurred_at: 'x', actor_name: 'Maria' } as any).description
    expect(text).toMatch(/Motivo: Cliente desistiu\./)
  })

  it('OS paga continua sem poder ser cancelada direto (cancelar o pagamento antes)', async () => {
    seed({ status: 'completed', payment_status: 'paid' })
    const { res } = await call(CANCEL, 'POST', { reason: 'Cliente desistiu' })
    expect(res.status).toBe(409)
    expect(order().status).toBe('completed')
  })
})
