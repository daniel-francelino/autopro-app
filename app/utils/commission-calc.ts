import { formatCurrency } from '~/utils/service-orders'
import type { ServiceOrderItemCommission } from '~/utils/service-orders'

/**
 * Números por trás da comissão de UM item para UM funcionário, prontos para exibir
 * (popover e PDF). Informativo: o valor da comissão continua vindo do motor
 * (lib/utils/employee-commission-engine.ts); aqui só se descreve como ele chegou lá.
 */
export type CommissionLineCalc = {
  quantity: number
  itemTotal: number
  discount: number
  taxes: number
  revenue: number
  cost: number
  profit: number
  ruleName: string | null
  ruleKind: 'percentage' | 'fixed_amount'
  /** Percentual (ruleKind 'percentage') ou valor fixo por unidade em R$ (ruleKind 'fixed_amount'). */
  ruleValue: number
  /** Base do percentual; null em regra de valor fixo. */
  baseKind: 'revenue' | 'profit' | null
  baseValue: number | null
}

export type CommissionCalcRow = {
  label: string
  value: number
  /** Linha de resultado intermediário (receita, lucro). */
  strong?: boolean
}

const EPSILON = 0.005

export function toCommissionLineCalc(c: ServiceOrderItemCommission): CommissionLineCalc | null {
  const calc = c.calc
  if (!calc) return null

  const isFixed = c.commission_type === 'fixed_amount'
  const baseKind = isFixed ? null : (c.commission_base === 'profit' ? 'profit' : 'revenue')

  return {
    quantity: calc.quantity,
    itemTotal: calc.itemTotal,
    discount: calc.discount,
    taxes: calc.taxes,
    revenue: calc.revenue,
    cost: calc.itemCost,
    profit: calc.profit,
    ruleName: c.rule_name ?? null,
    ruleKind: isFixed ? 'fixed_amount' : 'percentage',
    ruleValue: isFixed ? Number(c.rule_fixed_amount ?? 0) : Number(c.commission_percentage ?? 0),
    baseKind,
    baseValue: baseKind === 'profit' ? calc.profit : baseKind === 'revenue' ? calc.revenue : null
  }
}

/** Passos até a base de cálculo (valor do item → receita → lucro). Regra de valor fixo não depende de base. */
export function getCommissionCalcRows(calc: CommissionLineCalc): CommissionCalcRow[] {
  if (calc.ruleKind === 'fixed_amount') return []

  const rows: CommissionCalcRow[] = [
    { label: `Valor do item (qtd. ${formatQuantity(calc.quantity)})`, value: calc.itemTotal }
  ]
  if (calc.discount > EPSILON) rows.push({ label: '(-) Desconto rateado', value: -calc.discount })
  rows.push({ label: '(=) Receita líquida', value: calc.revenue, strong: true })

  if (calc.baseKind === 'profit') {
    rows.push({ label: '(-) Custo do item', value: -calc.cost })
    if (calc.taxes > EPSILON) rows.push({ label: '(-) Impostos rateados', value: -calc.taxes })
    rows.push({ label: '(=) Lucro (mínimo R$ 0,00)', value: calc.profit, strong: true })
  }
  return rows
}

/** Ex.: "Lucro R$ 300,00 × 10% = R$ 30,00"  ou  "R$ 20,00 × 3 un. = R$ 60,00". */
export function formatCommissionFormula(calc: CommissionLineCalc, amount: number): string {
  if (calc.ruleKind === 'fixed_amount') {
    return `${formatCurrency(calc.ruleValue)} × ${formatQuantity(calc.quantity)} un. = ${formatCurrency(amount)}`
  }
  const baseLabel = calc.baseKind === 'profit' ? 'Lucro' : 'Receita líquida'
  const pct = String(calc.ruleValue).replace('.', ',')
  return `${baseLabel} ${formatCurrency(calc.baseValue ?? 0)} × ${pct}% = ${formatCurrency(amount)}`
}

function formatQuantity(quantity: number) {
  return Number.isInteger(quantity) ? String(quantity) : String(quantity).replace('.', ',')
}
