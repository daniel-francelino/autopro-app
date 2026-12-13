import { describe, expect, it } from 'vitest'
import { summarizeCommissionEstimate } from '../../../server/utils/commission-unlaunched-list'
import { buildCommissionEstimateCard, classifyCommissionEstimateRow, commissionEstimateDifference, type CommissionEstimateRow } from '../../../lib/utils/commission-estimate'
import type { UnlaunchedRow } from '../../../server/utils/report-overview-commissions'

const row = (o: Partial<UnlaunchedRow> & { entitled: number, launched: number }): UnlaunchedRow => {
  const remaining = Math.max(0, o.entitled - o.launched)
  return {
    order: {} as UnlaunchedRow['order'],
    orderId: 'o',
    employeeId: 'e',
    remaining,
    releasable: 0,
    finished: true,
    releaseMode: 'proportional',
    hasEntitlement: true,
    ...o
  } as UnlaunchedRow
}

describe('summarizeCommissionEstimate', () => {
  it('estimado = lançado: sem diferença nem pendências', () => {
    const e = summarizeCommissionEstimate([row({ entitled: 100, launched: 100 }), row({ entitled: 50, launched: 50 })])
    expect(e).toMatchObject({ entitled: 150, launched: 150, difference: 0 })
    expect(e.underLaunched.total).toBe(0)
    expect(e.overLaunched.total).toBe(0)
    expect(buildCommissionEstimateCard(e).tone).toBe('ok')
  })

  it('separa o que falta lançar entre liberável agora e aguardando recebimento', () => {
    const e = summarizeCommissionEstimate([row({ entitled: 100, launched: 40, releasable: 20 })])
    expect(e.underLaunched).toEqual({ total: 60, releasableNow: 20, awaitingReceipt: 40, rows: 1 })
    expect(e.difference).toBe(-60)
    expect(buildCommissionEstimateCard(e).tone).toBe('warn')
  })

  it('só aguardando recebimento é esperado (tom ok)', () => {
    const e = summarizeCommissionEstimate([row({ entitled: 100, launched: 40, releasable: 0 })])
    expect(e.underLaunched.awaitingReceipt).toBe(60)
    expect(buildCommissionEstimateCard(e).tone).toBe('ok')
  })

  it('lançado acima do estimado e lançado sem regra viram alerta', () => {
    const e = summarizeCommissionEstimate([
      row({ entitled: 100, launched: 130 }),
      row({ entitled: 0, launched: 25, hasEntitlement: false })
    ])
    expect(e.overLaunched).toEqual({ total: 30, rows: 1 })
    expect(e.noEntitlement).toEqual({ total: 25, rows: 1 })
    expect(e.difference).toBe(55)
    expect(buildCommissionEstimateCard(e).tone).toBe('warn')
  })

  it('identidade: diferença = acima + sem regra − falta lançar', () => {
    const e = summarizeCommissionEstimate([
      row({ entitled: 100, launched: 70 }),
      row({ entitled: 80, launched: 95 }),
      row({ entitled: 0, launched: 10, hasEntitlement: false })
    ])
    expect(e.difference).toBe(Math.round((e.overLaunched.total + e.noEntitlement.total - e.underLaunched.total) * 100) / 100)
  })
})

describe('classifyCommissionEstimateRow', () => {
  const base: CommissionEstimateRow = {
    orderId: 'o', orderNumber: 'OS1', orderStatus: 'completed', completionDate: '2026-10-01',
    employeeId: 'e', employeeName: 'Fulano', entitled: 100, launched: 100, remaining: 0, releasableNow: 0, noEntitlement: false
  }

  it('classifica cada situação', () => {
    expect(classifyCommissionEstimateRow(base)).toBe('ok')
    expect(classifyCommissionEstimateRow({ ...base, launched: 130 })).toBe('over')
    expect(classifyCommissionEstimateRow({ ...base, launched: 40, remaining: 60, releasableNow: 20 })).toBe('to_launch')
    expect(classifyCommissionEstimateRow({ ...base, launched: 40, remaining: 60, releasableNow: 0 })).toBe('awaiting')
    expect(classifyCommissionEstimateRow({ ...base, entitled: 0, launched: 25, noEntitlement: true })).toBe('no_rule')
  })

  it('diferença em reais sem ruído de ponto flutuante', () => {
    expect(commissionEstimateDifference({ entitled: 0.1 + 0.2, launched: 0.3 })).toBe(0)
    expect(commissionEstimateDifference({ entitled: 100, launched: 130.5 })).toBe(30.5)
  })
})
