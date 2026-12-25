// Visão anual de Itens vendidos: agregação mensal (função pura).
import { describe, expect, it } from 'vitest'
import { buildSalesItemsAnnual, type SalesItemsAnnualRow } from '../../../server/utils/sales-items-annual'

const row = (date: string, o: Partial<SalesItemsAnnualRow> = {}): SalesItemsAnnualRow =>
  ({ orderId: 'o1', date, quantity: 1, totalValue: 100, totalCost: 40, commissionCost: 10, ...o })

describe('buildSalesItemsAnnual', () => {
  it('separa na virada do mês e conta cada OS uma vez', () => {
    const { months } = buildSalesItemsAnnual(2026, [row('2026-01-31'), row('2026-01-31'), row('2026-02-01', { orderId: 'o2' })], '2026-03-25')
    expect(months[0]).toMatchObject({ status: 'realized', orderCount: 1, quantity: 2, revenue: 200, cost: 80, grossGain: 120, commission: 20, netGain: 100, margin: 50 })
    expect(months[1]).toMatchObject({ orderCount: 1, revenue: 100 })
  })

  it('mês corrente é parcial e mês futuro é null, nunca zero', () => {
    const { months } = buildSalesItemsAnnual(2026, [], '2026-03-25')
    expect(months).toHaveLength(12)
    expect(months[2]).toMatchObject({ status: 'partial', revenue: 0, margin: null })
    expect(months[3]).toMatchObject({ status: 'future', orderCount: null, revenue: null, netGain: null, margin: null })
  })

  it('soma dos meses = total ao centavo; margem do total é razão das somas', () => {
    const rows = [row('2025-01-10', { totalValue: 0.1 }), row('2025-02-10', { totalValue: 0.2 }), row('2025-03-10', { totalValue: 1000, orderId: 'o2' })]
    const { months, totals } = buildSalesItemsAnnual(2025, rows, '2026-03-25')
    expect(months.reduce((acc, m) => acc + Math.round((m.revenue ?? 0) * 100), 0)).toBe(Math.round(totals.revenue * 100))
    expect(totals).toMatchObject({ revenue: 1000.3, cost: 120, commission: 30, netGain: 850.3, orderCount: 2 })
    expect(totals.margin).toBeCloseTo((850.3 / 1000.3) * 100, 6)
  })
})
