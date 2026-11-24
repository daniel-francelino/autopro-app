import { describe, expect, it } from 'vitest'
import {
  buildCommissionRecordTotalsByOrder,
  isActiveCommissionRecord,
  reconcileItemCommissionsToRecords
} from '../../../server/utils/sales-item-commissions'

const sum = (m: Map<string, number>) => Math.round([...m.values()].reduce((a, b) => a + b, 0) * 100) / 100

describe('isActiveCommissionRecord', () => {
  it('ignora cancelado, valor zero e outros tipos', () => {
    expect(isActiveCommissionRecord({ record_type: 'commission', amount: 10, status: 'pending' })).toBe(true)
    expect(isActiveCommissionRecord({ record_type: 'commission', amount: 10, status: 'paid' })).toBe(true)
    expect(isActiveCommissionRecord({ record_type: 'commission', amount: 10, status: 'cancelled' })).toBe(false)
    expect(isActiveCommissionRecord({ record_type: 'commission', amount: 0 })).toBe(false)
    expect(isActiveCommissionRecord({ record_type: 'bonus', amount: 10 })).toBe(false)
  })
})

describe('reconcileItemCommissionsToRecords', () => {
  const items = [{ key: 'a', totalValue: 100 }, { key: 'b', totalValue: 300 }]
  const totals = buildCommissionRecordTotalsByOrder([
    { service_order_id: 'o1', employee_id: 'e1', amount: 30, record_type: 'commission' },
    { service_order_id: 'o1', employee_id: 'e2', amount: 10, record_type: 'commission' }
  ]).get('o1')

  it('fecha a soma da OS com o lançado, mantendo a proporção calculada', () => {
    const result = reconcileItemCommissionsToRecords(new Map([['a', 5], ['b', 15]]), items, totals, new Set())
    expect(sum(result)).toBe(40)
    expect(result.get('a')).toBe(10)
    expect(result.get('b')).toBe(30)
  })

  it('sem comissão calculada rateia pelo valor do item', () => {
    const result = reconcileItemCommissionsToRecords(new Map([['a', 0], ['b', 0]]), items, totals, new Set())
    expect(result.get('a')).toBe(10)
    expect(result.get('b')).toBe(30)
  })

  it('filtro de funcionário usa só o lançado dele', () => {
    const result = reconcileItemCommissionsToRecords(new Map([['a', 1], ['b', 1]]), items, totals, new Set(['e2']))
    expect(sum(result)).toBe(10)
  })

  it('OS sem lançamento permanece como está', () => {
    const base = new Map([['a', 0], ['b', 0]])
    expect(reconcileItemCommissionsToRecords(base, items, undefined, new Set())).toBe(base)
  })
})
