// COM-4 B3: totais do rascunho no front via motor compartilhado + leitor único de total_price.
import { describe, expect, it } from 'vitest'
import { computeDraftServiceOrderTotals } from '../../../app/utils/service-order-draft-totals'
import { getItemTotal, getItemsSubtotal } from '../../../app/utils/service-orders'

const item = (over: Record<string, unknown> = {}) => ({
  id: 'i1', name: 'Troca', description: 'Troca de óleo', quantity: 2, unit_price: 100, cost_price: 30, ...over
}) as Parameters<typeof computeDraftServiceOrderTotals>[0]['items'][number]

const catalog = [
  { id: 't1', name: 'ISS', type: 'service', rate: 5 },
  { id: 't2', name: 'ICMS', type: 'product', rate: '10' }
]

describe('computeDraftServiceOrderTotals', () => {
  it('mesmos números do modal antigo: itens, custo, desconto e impostos', () => {
    const r = computeDraftServiceOrderTotals({
      items: [item()], discount: 50, applyTaxes: true, selectedTaxIds: ['t1', 't2'], taxesCatalog: catalog
    })
    expect(r.subtotal).toBe(200)
    expect(r.total_amount).toBe(150)
    expect(r.total_cost_amount).toBe(60)
    expect(r.selected_taxes.map(t => t.calculated_amount)).toEqual([7.5, 15])
    expect(r.total_taxes_amount).toBe(22.5)
    expect(r.selected_taxes[0]).toMatchObject({ tax_id: 't1', name: 'ISS', type: 'service', rate: 5 })
  })

  it('apply_taxes false ignora taxas selecionadas', () => {
    const r = computeDraftServiceOrderTotals({
      items: [item()], discount: 0, applyTaxes: false, selectedTaxIds: ['t1'], taxesCatalog: catalog
    })
    expect(r.selected_taxes).toEqual([])
    expect(r.total_taxes_amount).toBe(0)
  })

  it('filtra itens sem descrição ou quantidade 0 e preserva id/product_id', () => {
    const r = computeDraftServiceOrderTotals({
      items: [item({ product_id: 'p1' }), item({ id: 'i2', description: ' ', name: '' }), item({ id: 'i3', quantity: 0 })],
      discount: '', applyTaxes: false, selectedTaxIds: [], taxesCatalog: []
    })
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ id: 'i1', product_id: 'p1', category_id: null, total_price: 200 })
  })

  it('divergência aprovada: desconto maior que o subtotal é limitado (total 0, sem imposto)', () => {
    const r = computeDraftServiceOrderTotals({
      items: [item()], discount: 999, applyTaxes: true, selectedTaxIds: ['t1'], taxesCatalog: catalog
    })
    expect(r.discount).toBe(200)
    expect(r.total_amount).toBe(0)
    expect(r.total_taxes_amount).toBe(0)
  })

  it('divergência aprovada: imposto arredondado a 2 casas (centavos)', () => {
    const r = computeDraftServiceOrderTotals({
      items: [item({ quantity: 1, unit_price: 33.33 })], discount: 0, applyTaxes: true,
      selectedTaxIds: ['t1'], taxesCatalog: catalog
    })
    expect(r.selected_taxes[0]!.calculated_amount).toBe(1.67)
  })
})

describe('leitor único de total_price', () => {
  it('getItemTotal: total_price, depois total_amount, depois unit*qty', () => {
    expect(getItemTotal({ quantity: 2, unit_price: 10, total_price: 25 })).toBe(25)
    expect(getItemTotal({ quantity: 2, unit_price: 10, total_amount: 22 })).toBe(22)
    expect(getItemTotal({ quantity: 2, unit_price: 10 })).toBe(20)
  })

  it('getItemsSubtotal soma com o mesmo critério e tolera vazio', () => {
    expect(getItemsSubtotal([{ quantity: 2, unit_price: 10 }, { quantity: 1, unit_price: 5, total_price: 7.5 }])).toBe(27.5)
    expect(getItemsSubtotal(null)).toBe(0)
  })
})
