// Motor puro dos totais da OS (COM-4, docs/architecture/os-motor-calculo-total-status.md seção 6).
// Sem Supabase, sem Nuxt. Usado pelo servidor (server/api/service-orders/index.post.ts) e, depois, pelo front.
// Aritmética em centavos inteiros ("meio para cima", um ponto de arredondamento por valor derivado).
// Nomes exportados específicos de propósito: server/utils tem auto-import global e já houve colisão de
// nomes genéricos (ver o comentário em employee-commission-engine.ts).

type MoneyLike = number | string | null | undefined

export interface ServiceOrderTotalsItemInput {
  quantity?: MoneyLike
  unit_price?: MoneyLike
  cost_price?: MoneyLike
  cost_amount?: MoneyLike
  description?: string | null
  name?: string | null
  [key: string]: unknown
}

export interface ServiceOrderTotalsTaxInput {
  tax_id?: string
  name?: string
  type?: string
  rate?: MoneyLike
  [key: string]: unknown
}

export interface ServiceOrderTotalsInput {
  items: ServiceOrderTotalsItemInput[]
  discount: MoneyLike
  apply_taxes: boolean
  /** Snapshot das taxas (rate gravada); o motor não consulta o cadastro. */
  taxes: ServiceOrderTotalsTaxInput[]
}

export interface ServiceOrderTotalsItem {
  [key: string]: unknown
  name: string
  description: string
  quantity: number
  unit_price: number
  cost_price: number
  total_price: number
  /** Espelhos de total_price/cost_price, lidos pelos relatórios de itens (FA-04). */
  total_amount: number
  cost_amount: number
}

export interface ServiceOrderTotalsTax {
  [key: string]: unknown
  rate: number
  calculated_amount: number
}

export interface ServiceOrderTotals {
  items: ServiceOrderTotalsItem[]
  subtotal: number
  /** Desconto efetivo (limitado ao subtotal). */
  discount: number
  total_amount: number
  total_cost_amount: number
  selected_taxes: ServiceOrderTotalsTax[]
  total_taxes_amount: number
}

function soTotalsToNumber(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Arredonda meio para cima em centavos; `toPrecision(15)` elimina ruído binário (ex.: 1.005 * 100). */
function soTotalsRoundCents(value: number): number {
  return Math.round(Number(value.toPrecision(15)))
}

function soTotalsToCents(value: number): number {
  return soTotalsRoundCents(value * 100)
}

function soTotalsFromCents(cents: number): number {
  return cents / 100
}

export function computeServiceOrderTotals(input: ServiceOrderTotalsInput): ServiceOrderTotals {
  const rawItems = Array.isArray(input.items) ? input.items : []

  const items: ServiceOrderTotalsItem[] = []
  let subtotalCents = 0
  let costSum = 0

  for (const item of rawItems) {
    const quantity = Math.max(soTotalsToNumber(item?.quantity), 0)
    const unitPrice = Math.max(soTotalsToNumber(item?.unit_price), 0)
    const costPrice = Math.max(soTotalsToNumber(item?.cost_price ?? item?.cost_amount), 0)
    const description = String(item?.description ?? '').trim() || String(item?.name ?? '').trim()
    if (!description || quantity <= 0) continue
    const name = String(item?.name ?? '').trim() || description
    const totalPriceCents = soTotalsToCents(quantity * unitPrice)

    subtotalCents += totalPriceCents
    costSum += costPrice * quantity
    items.push({
      ...item,
      name,
      description,
      quantity,
      unit_price: unitPrice,
      cost_price: costPrice,
      total_price: soTotalsFromCents(totalPriceCents),
      total_amount: soTotalsFromCents(totalPriceCents),
      cost_amount: costPrice
    })
  }

  const discountCents = Math.min(Math.max(soTotalsToCents(soTotalsToNumber(input.discount)), 0), subtotalCents)
  const totalCents = subtotalCents - discountCents

  let selectedTaxes: ServiceOrderTotalsTax[] = []
  let taxesCents = 0
  if (input.apply_taxes) {
    const taxes = Array.isArray(input.taxes) ? input.taxes : []
    selectedTaxes = taxes.map((tax) => {
      const rate = Math.max(soTotalsToNumber(tax?.rate), 0)
      const amountCents = soTotalsRoundCents((totalCents * rate) / 100)
      taxesCents += amountCents
      return { ...tax, rate, calculated_amount: soTotalsFromCents(amountCents) }
    })
  }

  return {
    items,
    subtotal: soTotalsFromCents(subtotalCents),
    discount: soTotalsFromCents(discountCents),
    total_amount: soTotalsFromCents(totalCents),
    total_cost_amount: soTotalsFromCents(soTotalsToCents(costSum)),
    selected_taxes: selectedTaxes,
    total_taxes_amount: soTotalsFromCents(taxesCents)
  }
}
