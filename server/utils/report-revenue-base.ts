// Fase 7 / L7.0: base unica de receita (competencia), caixa e resultado. Helper PURO (sem I/O).
// Nenhum relatorio usa este helper ainda; migracao um relatorio por vez (L7.1+).
// Desenho: docs/architecture/reports-phase7-revenue-base-design.md
import { dayKeyBRT } from '../../lib/utils/brazil-time'
import { roundMoney } from './report-helpers'

export const REVENUE_STATUSES = ['completed', 'invoiced', 'delivered'] as const

export type RevenueExclusionReason = 'status' | 'no_date' | 'out_of_period'

export interface RevenueOrderLike {
  status?: string | null
  completion_date?: string | Date | null
  entry_date?: string | Date | null
  total_amount?: number | string | null
  /** Coluna `discount` da OS. Linha informativa: nao e subtraida (nao provado se total_amount ja e liquido). */
  discount?: number | string | null
  total_taxes_amount?: number | string | null
  total_cost_amount?: number | string | null
  commission_amount?: number | string | null
}

export interface DayRange {
  /** 'YYYY-MM-DD' inclusivo */
  from: string
  /** 'YYYY-MM-DD' inclusivo */
  to: string
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function inRange(day: string, range: DayRange): boolean {
  return day >= range.from && day <= range.to
}

/** Data de competencia da OS: completion_date ?? entry_date (legado sem completion_date), em dia civil BRT. */
export function resolveOrderRevenueDate(order: RevenueOrderLike): { day: string | null, usedFallback: boolean } {
  const completion = dayKeyBRT(order.completion_date ?? null)
  if (completion) return { day: completion, usedFallback: false }
  return { day: dayKeyBRT(order.entry_date ?? null), usedFallback: true }
}

export function isRevenueOrder(order: RevenueOrderLike): boolean {
  return (REVENUE_STATUSES as readonly string[]).includes(String(order.status ?? '').toLowerCase())
}

export interface RevenueResult {
  revenue: number
  discount: number
  taxes: number
  /** revenue - taxes (desconto nao subtraido; ver RevenueOrderLike.discount) */
  net: number
  count: number
  excludedCount: number
  excludedByReason: Record<RevenueExclusionReason, number>
  basis: { completionDate: number, entryDateFallback: number }
  /** OS incluidas (para Resultado e paridade) */
  orders: RevenueOrderLike[]
}

export function calcRevenue(orders: RevenueOrderLike[], range: DayRange): RevenueResult {
  const excludedByReason: Record<RevenueExclusionReason, number> = { status: 0, no_date: 0, out_of_period: 0 }
  const basis = { completionDate: 0, entryDateFallback: 0 }
  const included: RevenueOrderLike[] = []
  let revenue = 0
  let discount = 0
  let taxes = 0
  for (const o of orders) {
    if (!isRevenueOrder(o)) { excludedByReason.status++; continue }
    const { day, usedFallback } = resolveOrderRevenueDate(o)
    if (!day) { excludedByReason.no_date++; continue }
    if (!inRange(day, range)) { excludedByReason.out_of_period++; continue }
    if (usedFallback) basis.entryDateFallback++
    else basis.completionDate++
    included.push(o)
    revenue += num(o.total_amount)
    discount += num(o.discount)
    taxes += num(o.total_taxes_amount)
  }
  const excludedCount = excludedByReason.status + excludedByReason.no_date + excludedByReason.out_of_period
  return {
    revenue: roundMoney(revenue),
    discount: roundMoney(discount),
    taxes: roundMoney(taxes),
    net: roundMoney(revenue - taxes),
    count: included.length,
    excludedCount,
    excludedByReason,
    basis,
    orders: included
  }
}

export interface CashEntryLike {
  type?: string | null
  status?: string | null
  payment_date?: string | Date | null
  due_date?: string | Date | null
  amount?: number | string | null
  category?: string | null
}

/** Data de caixa: payment_date ?? due_date (legado sem payment_date), em dia civil BRT. */
export function resolveCashDate(entry: CashEntryLike): { day: string | null, usedFallback: boolean } {
  const paid = dayKeyBRT(entry.payment_date ?? null)
  if (paid) return { day: paid, usedFallback: false }
  return { day: dayKeyBRT(entry.due_date ?? null), usedFallback: true }
}

/** Lancamento que entra no Caixa: pago (status 'paid'). Pendentes ficam a parte. */
export function isCashEntry(entry: CashEntryLike): boolean {
  return String(entry.status ?? '').toLowerCase() === 'paid'
}

export interface CashResult {
  income: number
  expense: number
  net: number
  incomeCount: number
  expenseCount: number
  pendingIncome: number
  pendingExpense: number
  pendingIncomeCount: number
  pendingExpenseCount: number
  basis: { paymentDate: number, dueDateFallback: number }
  /** Lancamentos pagos incluidos no periodo */
  entries: CashEntryLike[]
}

export function calcCash(entries: CashEntryLike[], range: DayRange): CashResult {
  const basis = { paymentDate: 0, dueDateFallback: 0 }
  const included: CashEntryLike[] = []
  let income = 0
  let expense = 0
  let incomeCount = 0
  let expenseCount = 0
  let pendingIncome = 0
  let pendingExpense = 0
  let pendingIncomeCount = 0
  let pendingExpenseCount = 0
  for (const e of entries) {
    const type = String(e.type ?? '').toLowerCase()
    if (type !== 'income' && type !== 'expense') continue
    const status = String(e.status ?? '').toLowerCase()
    if (isCashEntry(e)) {
      const { day, usedFallback } = resolveCashDate(e)
      if (!day || !inRange(day, range)) continue
      if (usedFallback) basis.dueDateFallback++
      else basis.paymentDate++
      included.push(e)
      if (type === 'income') { income += num(e.amount); incomeCount++ }
      else { expense += num(e.amount); expenseCount++ }
    } else if (status === 'pending') {
      // pendentes: por vencimento no periodo, a parte do Caixa
      const due = dayKeyBRT(e.due_date ?? null)
      if (!due || !inRange(due, range)) continue
      if (type === 'income') { pendingIncome += num(e.amount); pendingIncomeCount++ }
      else { pendingExpense += num(e.amount); pendingExpenseCount++ }
    }
  }
  return {
    income: roundMoney(income),
    expense: roundMoney(expense),
    net: roundMoney(income - expense),
    incomeCount,
    expenseCount,
    pendingIncome: roundMoney(pendingIncome),
    pendingExpense: roundMoney(pendingExpense),
    pendingIncomeCount,
    pendingExpenseCount,
    basis,
    entries: included
  }
}

export interface ResultOptions {
  /** Categorias de despesa fora do Resultado (ex.: 'Investimento', 'Retirada'); comparacao case-insensitive. */
  excludedCategories?: string[]
  /**
   * Predicado para despesas que ja estao no Resultado por outra via (ex.: comissao paga, ja subtraida via
   * commission_amount da OS). A forma de identificar NAO esta provada: o chamador decide.
   */
  excludeExpense?: (entry: CashEntryLike) => boolean
}

export interface ResultBreakdown {
  revenue: number
  costs: number
  taxes: number
  commission: number
  expenses: number
  result: number
  excludedExpenses: { byCategory: number, byPredicate: number, byCategoryCount: number, byPredicateCount: number }
}

/**
 * Resultado = Faturamento - custo das mesmas OS - impostos da OS - comissao da OS - despesas pagas (payment_date).
 * Compra paga nunca entra (nao esta em financial_transactions).
 * Imposto subtraido conforme proposta (b) do desenho (NAO decidido); passe includeTaxes=false para omitir.
 */
export function calcResult(
  revenue: RevenueResult,
  cash: CashResult,
  options: ResultOptions & { includeTaxes?: boolean } = {}
): ResultBreakdown {
  const excludedCats = new Set((options.excludedCategories ?? []).map(c => c.trim().toLowerCase()))
  const costs = revenue.orders.reduce((a, o) => a + num(o.total_cost_amount), 0)
  const commission = revenue.orders.reduce((a, o) => a + num(o.commission_amount), 0)
  const taxes = options.includeTaxes === false ? 0 : revenue.taxes

  let expenses = 0
  let byCategory = 0
  let byPredicate = 0
  let byCategoryCount = 0
  let byPredicateCount = 0
  for (const e of cash.entries) {
    if (String(e.type ?? '').toLowerCase() !== 'expense') continue
    const amount = num(e.amount)
    if (excludedCats.has(String(e.category ?? '').trim().toLowerCase())) {
      byCategory += amount; byCategoryCount++
      continue
    }
    if (options.excludeExpense?.(e)) {
      byPredicate += amount; byPredicateCount++
      continue
    }
    expenses += amount
  }
  const r = {
    revenue: revenue.revenue,
    costs: roundMoney(costs),
    taxes: roundMoney(taxes),
    commission: roundMoney(commission),
    expenses: roundMoney(expenses)
  }
  return {
    ...r,
    result: roundMoney(r.revenue - r.costs - r.taxes - r.commission - r.expenses),
    excludedExpenses: {
      byCategory: roundMoney(byCategory),
      byPredicate: roundMoney(byPredicate),
      byCategoryCount,
      byPredicateCount
    }
  }
}
