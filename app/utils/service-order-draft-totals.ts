// Totais do rascunho da OS no front (COM-4 B3): um único ponto de cálculo, delegando ao motor
// compartilhado com o servidor (lib/utils/service-order-totals.ts). Sem Vue/Nuxt, testável em unit.
import {
  computeServiceOrderTotals,
  type ServiceOrderTotals
} from '../../lib/utils/service-order-totals'

export interface DraftTotalsItemInput {
  id?: string
  name: string
  description: string
  quantity: number | string
  unit_price: number | string
  cost_price: number | string
  product_id?: string | null
  category_id?: string | null
  category_name?: string | null
}

export interface DraftTotalsTaxCatalogEntry {
  id: string
  name: string
  type: string
  rate: number | string
}

export interface DraftTotalsInput {
  items: DraftTotalsItemInput[]
  discount: number | string | null | undefined
  applyTaxes: boolean
  selectedTaxIds: string[]
  taxesCatalog: DraftTotalsTaxCatalogEntry[]
}

export function computeDraftServiceOrderTotals(input: DraftTotalsInput): ServiceOrderTotals {
  const taxes = input.taxesCatalog
    .filter(tax => input.selectedTaxIds.includes(tax.id))
    .map(tax => ({ tax_id: tax.id, name: tax.name, type: tax.type, rate: tax.rate }))

  return computeServiceOrderTotals({
    items: input.items.map(item => ({
      id: item.id,
      name: item.name.trim(),
      description: item.description.trim(),
      quantity: item.quantity,
      unit_price: item.unit_price,
      cost_price: item.cost_price,
      product_id: item.product_id || null,
      category_id: item.category_id || null,
      category_name: item.category_name || null
    })),
    discount: input.discount,
    apply_taxes: input.applyTaxes,
    taxes
  })
}
