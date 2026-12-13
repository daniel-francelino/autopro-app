import { describe, expect, it } from 'vitest'
import {
  canReceiveRemaining,
  getReceivableBalance,
  type CanReceiveRemainingInput,
  type ReceivableInstallment
} from '../../../app/utils/service-order-receivable'
import { buildInstallmentsProgress } from '../../../server/utils/service-order-installments-progress'

const base: CanReceiveRemainingInput = {
  canUpdate: true,
  canReceive: true,
  status: 'completed',
  paymentStatus: 'pending',
  totalAmount: 1000,
  installments: []
}
const row = (kind: string, amount: number, status = 'paid'): ReceivableInstallment => ({ kind, status, amount })
const down = (amount: number, status = 'paid') => row('down_payment', amount, status)
const extra = (amount: number, status = 'paid') => row('extra', amount, status)
const inst = (amount: number, status = 'pending') => row('installment', amount, status)

describe('D1 canReceiveRemaining (detalhe)', () => {
  it('pending sem plano: mostra', () => {
    expect(canReceiveRemaining(base)).toBe(true)
  })

  it('partial com só adiantamento: mostra, saldo 700', () => {
    const installments = [down(300)]
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments })).toBe(true)
    expect(getReceivableBalance(1000, installments)).toBe(700)
  })

  it('extra pago não é plano e entra no saldo (saldo 700)', () => {
    const installments = [extra(300)]
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments })).toBe(true)
    expect(getReceivableBalance(1000, installments)).toBe(700)
  })

  it('partial com plano (kind installment): esconde', () => {
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments: [down(300), inst(700)] })).toBe(false)
  })

  it('saldo 0 ou negativo: esconde', () => {
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments: [down(1000)] })).toBe(false)
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments: [down(1200)] })).toBe(false)
    expect(canReceiveRemaining({ ...base, paymentStatus: 'paid' })).toBe(false)
  })

  it('linha pendente (após estorno) conta no saldo, como no servidor', () => {
    expect(canReceiveRemaining({ ...base, installments: [down(1000, 'pending')] })).toBe(false)
    expect(getReceivableBalance(1000, [down(300, 'pending')])).toBe(700)
    expect(canReceiveRemaining({ ...base, installments: [down(300, 'pending')] })).toBe(true)
  })

  it('status da parcela em maiúsculas não muda o saldo', () => {
    expect(getReceivableBalance(1000, [down(300, 'PAID')])).toBe(700)
  })

  it('com linhas, flags não decidem: [down 300] + flags de plano ainda mostra', () => {
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments: [down(300)], installmentCount: 1, isInstallment: true })).toBe(true)
  })

  it('com linhas, plano real esconde mesmo com flags zeradas', () => {
    expect(canReceiveRemaining({ ...base, paymentStatus: 'partial', installments: [down(300), inst(700)], installmentCount: 0, isInstallment: false })).toBe(false)
  })

  it('nao completed: esconde', () => {
    expect(canReceiveRemaining({ ...base, status: 'in_progress' })).toBe(false)
  })

  it('sem permissão: esconde', () => {
    expect(canReceiveRemaining({ ...base, canUpdate: false })).toBe(false)
    expect(canReceiveRemaining({ ...base, canReceive: false })).toBe(false)
  })
})

describe('paridade card x detalhe (progresso gerado pela MESMA agregação do index.get.ts)', () => {
  type R = { kind: string, status: string, amount: number }
  const progressOf = (rows: R[]) => buildInstallmentsProgress(rows.map(r => ({ ...r, service_order_id: 'o1' }))).get('o1') ?? null
  const cases: Array<[string, number, R[], boolean]> = [
    ['1000 pendente (estornado) = total: sem Receber', 1000, [{ kind: 'down_payment', status: 'pending', amount: 1000 }], false],
    ['400 pago + 600 pendente = total: sem Receber', 1000, [{ kind: 'down_payment', status: 'paid', amount: 400 }, { kind: 'down_payment', status: 'pending', amount: 600 }], false],
    ['300 pendente + total 1000: Receber (700)', 1000, [{ kind: 'down_payment', status: 'pending', amount: 300 }], true],
    ['300 pago + total 1000: Receber', 1000, [{ kind: 'down_payment', status: 'paid', amount: 300 }], true],
    ['plano pendente: sem Receber', 1000, [{ kind: 'down_payment', status: 'paid', amount: 300 }, { kind: 'installment', status: 'pending', amount: 700 }], false],
    ['[extra 300 pendente, installment 700 paga], partial: sem Receber (plano existe)', 1000, [{ kind: 'extra', status: 'pending', amount: 300 }, { kind: 'installment', status: 'paid', amount: 700 }], false],
    ['plano todo pago + total aumentado: sem Receber (plano existe)', 1500, [{ kind: 'down_payment', status: 'paid', amount: 300 }, { kind: 'installment', status: 'paid', amount: 700 }], false]
  ]
  it.each(cases)('%s', (_name, total, rows, expected) => {
    const detail = { ...base, paymentStatus: 'partial', totalAmount: total, installments: rows }
    const card = { ...base, paymentStatus: 'partial', totalAmount: total, installments: undefined, installmentsProgress: progressOf(rows) }
    expect(canReceiveRemaining(detail)).toBe(expected)
    expect(canReceiveRemaining(card)).toBe(expected)
  })
})

describe('D1 canReceiveRemaining (card, sem linhas)', () => {
  const list = { ...base, installments: undefined, paymentStatus: 'partial' }

  it('adiantamento/avulso todo pago ({paid:1,total:1}): mostra', () => {
    expect(canReceiveRemaining({ ...list, installmentsProgress: { paid: 1, total: 1 } })).toBe(true)
  })

  it('parcela pendente: esconde (com ou sem flags)', () => {
    expect(canReceiveRemaining({ ...list, installmentsProgress: { paid: 1, total: 3 } })).toBe(false)
    expect(canReceiveRemaining({ ...list, isInstallment: true, installmentCount: 3, installmentsProgress: { paid: 1, total: 3 } })).toBe(false)
  })

  it('flags de plano SEM parcela pendente (D7 seta com só o adiantamento pago; reabrir não zera): mostra', () => {
    expect(canReceiveRemaining({ ...list, isInstallment: true, installmentCount: 1, installmentsProgress: { paid: 1, total: 1 } })).toBe(true)
    expect(canReceiveRemaining({ ...list, isInstallment: true, installmentCount: 1 })).toBe(true)
  })

  it('reabrir + aumentar total + concluir: card e detalhe concordam (flag órfã, só down_payment pago)', () => {
    const detail = { ...base, paymentStatus: 'partial', totalAmount: 1500, installments: [down(1000)], isInstallment: true, installmentCount: 1 }
    const card = { ...base, paymentStatus: 'partial', totalAmount: 1500, installments: undefined, isInstallment: true, installmentCount: 1, installmentsProgress: { paid: 1, total: 1 } }
    expect(canReceiveRemaining(detail)).toBe(true)
    expect(canReceiveRemaining(card)).toBe(true)
  })

  it('totalAmount nulo ou 0: esconde', () => {
    expect(canReceiveRemaining({ ...list, totalAmount: null })).toBe(false)
    expect(canReceiveRemaining({ ...list, totalAmount: 0 })).toBe(false)
  })

  it('paymentStatus nulo: esconde', () => {
    expect(canReceiveRemaining({ ...list, paymentStatus: null })).toBe(false)
  })
})

// Espelho puro das regras de estado de process-payment.post.ts (linhas ~126-164):
// 409 se não concluída, 409 se há installment, 409 se saldo < -0.01; saldo <= 0.01 reconcilia (sem erro);
// senão exige linhas que somem o saldo (o modal sempre as monta).
function serverStateError(order: { status: string, total: number }, rows: ReceivableInstallment[]): 409 | null {
  if (order.status !== 'completed') return 409
  if (rows.some(r => r.kind === 'installment')) return 409
  const prior = Number(rows.filter(r => r.kind === 'down_payment' || r.kind === 'extra').reduce((s, r) => s + Number(r.amount || 0), 0).toFixed(2))
  const balanceDue = Number((order.total - prior).toFixed(2))
  if (balanceDue < -0.01) return 409
  // Alocado cobre o total mas as linhas PAGAS não: 409 ("linha pendente ou parcial"); sem Receber nesse estado.
  const paid = Number(rows.filter(r => (r.kind === 'down_payment' || r.kind === 'extra') && r.status === 'paid').reduce((s, r) => s + Number(r.amount || 0), 0).toFixed(2))
  if (balanceDue <= 0.01 && Number((order.total - paid).toFixed(2)) > 0.01) return 409
  return null
}

describe('D1 paridade botão x process-payment', () => {
  const cases: { name: string, status: string, paymentStatus: string, total: number, rows: ReceivableInstallment[] }[] = [
    { name: 'pending sem linhas', status: 'completed', paymentStatus: 'pending', total: 1000, rows: [] },
    { name: 'partial com adiantamento', status: 'completed', paymentStatus: 'partial', total: 1000, rows: [down(300)] },
    { name: 'partial com avulso', status: 'completed', paymentStatus: 'partial', total: 1000, rows: [extra(300)] },
    { name: 'adiantamento pendente (estorno)', status: 'completed', paymentStatus: 'pending', total: 1000, rows: [down(300, 'pending')] },
    { name: 'adiantamento = total', status: 'completed', paymentStatus: 'partial', total: 1000, rows: [down(1000)] },
    { name: 'adiantamento > total', status: 'completed', paymentStatus: 'partial', total: 500, rows: [down(800)] },
    { name: 'plano existente', status: 'completed', paymentStatus: 'partial', total: 1000, rows: [down(300), inst(700)] },
    { name: 'extra + plano', status: 'completed', paymentStatus: 'partial', total: 1000, rows: [extra(300), inst(700, 'paid')] },
    { name: 'em andamento', status: 'in_progress', paymentStatus: 'partial', total: 1000, rows: [down(300)] },
    { name: 'quitada', status: 'completed', paymentStatus: 'paid', total: 1000, rows: [inst(1000, 'paid')] }
  ]

  it.each(cases)('botão visível => servidor sem 409 e com saldo a receber: $name', ({ status, paymentStatus, total, rows }) => {
    const visible = canReceiveRemaining({ ...base, status, paymentStatus, totalAmount: total, installments: rows })
    if (visible) {
      expect(serverStateError({ status, total }, rows)).toBeNull()
      expect(getReceivableBalance(total, rows)).toBeGreaterThan(0.01)
    }
  })

  it('visibilidade esperada por caso', () => {
    const visibles = cases.map(c => canReceiveRemaining({ ...base, status: c.status, paymentStatus: c.paymentStatus, totalAmount: c.total, installments: c.rows }))
    expect(visibles).toEqual([true, true, true, true, false, false, false, false, false, false])
  })
})
