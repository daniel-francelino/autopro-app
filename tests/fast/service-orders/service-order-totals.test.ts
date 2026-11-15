// Motor puro dos totais da OS (COM-4 B1). Cenários dourados do CreateModal + regras aprovadas
// (centavos, desconto limitado ao subtotal, imposto sobre snapshot, 2 casas).
import { describe, expect, it } from 'vitest'
import { computeServiceOrderTotals } from '../../../lib/utils/service-order-totals'

const base = { discount: 0, apply_taxes: false, taxes: [] as Array<Record<string, unknown>> }
const line = (quantity: number, unit_price: number, cost_price = 0, description = 'Item') => ({ description, quantity, unit_price, cost_price })

describe('computeServiceOrderTotals', () => {
  it('itens, subtotal e custo', () => {
    const r = computeServiceOrderTotals({ ...base, items: [line(2, 100, 30), line(1, 50.5, 10)] })
    expect(r).toMatchObject({ subtotal: 250.5, total_amount: 250.5, discount: 0, total_cost_amount: 70, total_taxes_amount: 0 })
    expect(r.items.map(i => i.total_price)).toEqual([200, 50.5])
  })
  it('FA-03: item só com cost_amount usa o custo legado; cost_price tem precedência', () => {
    const r = computeServiceOrderTotals({ ...base, items: [
      { description: 'Legado', quantity: 2, unit_price: 100, cost_amount: 30 },
      { description: 'Novo', quantity: 1, unit_price: 50, cost_price: 10, cost_amount: 99 }
    ] })
    expect(r.total_cost_amount).toBe(70)
    expect(r.items.map(i => i.cost_price)).toEqual([30, 10])
  })
  it('FA-04: total_amount/cost_amount dos itens espelham total_price/cost_price recalculados', () => {
    const r = computeServiceOrderTotals({ ...base, items: [
      { description: 'X', quantity: 2, unit_price: 100, cost_price: 30, total_amount: 1, cost_amount: 999 }
    ] })
    expect(r.items[0]).toMatchObject({ total_price: 200, total_amount: 200, cost_price: 30, cost_amount: 30 })
  })
  it('desconto abate do total', () => {
    expect(computeServiceOrderTotals({ ...base, items: [line(1, 300)], discount: 50 })).toMatchObject({ discount: 50, total_amount: 250 })
  })
  it('desconto maior que o subtotal é limitado ao subtotal (total 0)', () => {
    expect(computeServiceOrderTotals({ ...base, items: [line(1, 100)], discount: 500 })).toMatchObject({ discount: 100, total_amount: 0 })
  })
  it('desconto negativo ou inválido vira 0', () => {
    expect(computeServiceOrderTotals({ ...base, items: [line(1, 100)], discount: -5 }).discount).toBe(0)
    expect(computeServiceOrderTotals({ ...base, items: [line(1, 100)], discount: 'abc' }).total_amount).toBe(100)
  })
  it('imposto incide sobre o total já com desconto, por taxa arredondada a 2 casas, e soma os arredondados', () => {
    const taxes = [{ tax_id: 'a', name: 'ISS', type: 'percentage', rate: 3.33 }, { tax_id: 'b', name: 'PIS', type: 'percentage', rate: 0.65 }]
    const r = computeServiceOrderTotals({ items: [line(1, 333.33)], discount: 33.33, apply_taxes: true, taxes })
    // total 300,00 -> 9,99 e 1,95
    expect(r.total_amount).toBe(300)
    expect(r.selected_taxes.map(t => t.calculated_amount)).toEqual([9.99, 1.95])
    expect(r.total_taxes_amount).toBe(11.94)
  })
  it('apply_taxes=false zera impostos e não grava snapshot', () => {
    const r = computeServiceOrderTotals({ items: [line(1, 100)], discount: 0, apply_taxes: false, taxes: [{ tax_id: 'a', rate: 10 }] })
    expect(r.selected_taxes).toEqual([])
    expect(r.total_taxes_amount).toBe(0)
  })
  it('preserva campos do snapshot da taxa e normaliza rate; ignora calculated_amount do cliente', () => {
    const r = computeServiceOrderTotals({ items: [line(1, 100)], discount: 0, apply_taxes: true, taxes: [{ tax_id: 'a', name: 'X', type: 'percentage', rate: '5', calculated_amount: 999 }] })
    expect(r.selected_taxes[0]).toEqual({ tax_id: 'a', name: 'X', type: 'percentage', rate: 5, calculated_amount: 5 })
  })
  it('arredondamento meio para cima por item (1.005 * 1 => 1.01; 3 x 0.335 => 1.01)', () => {
    expect(computeServiceOrderTotals({ ...base, items: [line(1, 1.005)] }).items[0]!.total_price).toBe(1.01)
    expect(computeServiceOrderTotals({ ...base, items: [line(3, 0.335)] }).total_amount).toBe(1.01)
  })
  it('evita deriva de ponto flutuante (10 x 0.10 = 1; 0.1 + 0.2 em itens)', () => {
    expect(computeServiceOrderTotals({ ...base, items: [line(10, 0.1)] }).total_amount).toBe(1)
    expect(computeServiceOrderTotals({ ...base, items: [line(1, 0.1, 0, 'a'), line(1, 0.2, 0, 'b')] }).total_amount).toBe(0.3)
  })
  it('descarta item sem descrição ou quantidade <= 0; usa name quando não há description; clampa negativos', () => {
    const r = computeServiceOrderTotals({
      ...base,
      items: [
        { description: '  ', name: '', quantity: 1, unit_price: 10 },
        { description: 'ok', quantity: 0, unit_price: 10 },
        { name: 'Só nome', quantity: 1, unit_price: -5, cost_price: -1 }
      ]
    })
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ name: 'Só nome', description: 'Só nome', unit_price: 0, cost_price: 0, total_price: 0 })
  })
  it('preserva campos extras do item (category_id, id)', () => {
    const r = computeServiceOrderTotals({ ...base, items: [{ id: 'x', category_id: 'c1', description: 'd', quantity: 1, unit_price: 5 }] })
    expect(r.items[0]).toMatchObject({ id: 'x', category_id: 'c1' })
  })
  it('entradas vazias ou inválidas não quebram', () => {
    expect(computeServiceOrderTotals({ items: undefined as never, discount: null, apply_taxes: true, taxes: undefined as never })).toMatchObject({ subtotal: 0, total_amount: 0, total_taxes_amount: 0 })
  })
})
