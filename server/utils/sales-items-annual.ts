// Visão "Anual" de Itens vendidos (docs/product/sales-items-annual-view-spec.md): agregação pura, sem banco.
// Entrada: as linhas de item da visão "Por OS concluída" (mesmo cálculo da lista). Não cria regra financeira nova.
import { roundMoney } from './report-helpers'
import { marginPct, monthStatus, type AnnualMonthStatus } from './report-annual'

export interface SalesItemsAnnualRow {
  orderId: string
  /** Dia-base 'YYYY-MM-DD' (conclusão em Brasília, com fallback na entrada). */
  date: string
  quantity: number
  totalValue: number
  totalCost: number
  commissionCost: number
}

export interface SalesItemsAnnualTotals {
  orderCount: number
  quantity: number
  revenue: number
  cost: number
  /** Venda − Custo das peças. */
  grossGain: number
  commission: number
  /** Ganho sobre peças − Comissão. Não é lucro: despesas fixas e variáveis não entram. */
  netGain: number
  /** Ganho líquido ÷ Venda × 100 (razão das somas); null sem venda. */
  margin: number | null
}

/** Mês futuro: todos os valores são null (a tela mostra "—", nunca R$ 0,00). */
export type SalesItemsAnnualMonth = { month: number, status: AnnualMonthStatus } & {
  [K in keyof SalesItemsAnnualTotals]: number | null
}

function summarize(rows: SalesItemsAnnualRow[]): SalesItemsAnnualTotals {
  const sum = (pick: (row: SalesItemsAnnualRow) => number) => roundMoney(rows.reduce((acc, row) => acc + pick(row), 0))
  const revenue = sum(row => row.totalValue)
  const cost = sum(row => row.totalCost)
  const commission = sum(row => row.commissionCost)
  const grossGain = roundMoney(revenue - cost)
  const netGain = roundMoney(grossGain - commission)
  return {
    orderCount: new Set(rows.map(row => row.orderId)).size,
    quantity: sum(row => row.quantity),
    revenue,
    cost,
    grossGain,
    commission,
    netGain,
    margin: marginPct(netGain, revenue)
  }
}

export function buildSalesItemsAnnual(year: number, rows: SalesItemsAnnualRow[], todayKey: string): {
  months: SalesItemsAnnualMonth[]
  totals: SalesItemsAnnualTotals
} {
  const realized: SalesItemsAnnualRow[] = []

  const months = Array.from({ length: 12 }, (_, index): SalesItemsAnnualMonth => {
    const month = index + 1
    const status = monthStatus(year, month, todayKey)
    if (status === 'future') {
      return { month, status, orderCount: null, quantity: null, revenue: null, cost: null, grossGain: null, commission: null, netGain: null, margin: null }
    }

    const prefix = `${year}-${String(month).padStart(2, '0')}-`
    const monthRows = rows.filter(row => row.date.startsWith(prefix))
    realized.push(...monthRows)
    return { month, status, ...summarize(monthRows) }
  })

  return { months, totals: summarize(realized) }
}
