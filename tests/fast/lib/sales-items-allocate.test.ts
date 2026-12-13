import { describe, expect, it } from 'vitest'
import { allocateOrderTotalAcrossItems } from '../../../server/utils/sales-items-scope'

describe('allocateOrderTotalAcrossItems', () => {
  const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100

  it('sem desconto devolve os valores brutos', () => {
    expect(allocateOrderTotalAcrossItems([100, 50], 150)).toEqual([100, 50])
  })

  it('rateia o desconto proporcionalmente e soma exatamente o total da OS', () => {
    const result = allocateOrderTotalAcrossItems([100, 50], 135)
    expect(result).toEqual([90, 45])
    expect(sum(result)).toBe(135)
  })

  it('distribui as sobras de centavos mantendo a soma exata', () => {
    const result = allocateOrderTotalAcrossItems([10, 10, 10], 20)
    expect(sum(result)).toBe(20)
  })

  it('item de valor zero continua zero', () => {
    expect(allocateOrderTotalAcrossItems([0, 100], 80)).toEqual([0, 80])
  })

  it('sem total válido ou sem valor bruto não altera', () => {
    expect(allocateOrderTotalAcrossItems([100], undefined)).toEqual([100])
    expect(allocateOrderTotalAcrossItems([100], '')).toEqual([100])
    expect(allocateOrderTotalAcrossItems([0, 0], 50)).toEqual([0, 0])
  })
})
