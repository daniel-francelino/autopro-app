import { describe, it, expect } from 'vitest'
import {
  resolveOrderRevenueDate, isRevenueOrder, calcRevenue,
  resolveCashDate, isCashEntry, calcCash, calcResult
} from '../../../server/utils/report-revenue-base'

const JUN = { from: '2026-06-01', to: '2026-06-30' }
const JUL = { from: '2026-07-01', to: '2026-07-31' }

describe('report-revenue-base: receita por competencia', () => {
  it('OS aberta em junho e concluida em julho cai so em julho', () => {
    const o = { status: 'completed', entry_date: '2026-06-20', completion_date: '2026-07-02', total_amount: 100 }
    expect(calcRevenue([o], JUN).revenue).toBe(0)
    expect(calcRevenue([o], JUN).excludedByReason.out_of_period).toBe(1)
    expect(calcRevenue([o], JUL).revenue).toBe(100)
  })

  it('legada sem completion_date usa entry_date e conta no basis', () => {
    const o = { status: 'delivered', entry_date: '2026-06-10', completion_date: null, total_amount: 50 }
    expect(resolveOrderRevenueDate(o)).toEqual({ day: '2026-06-10', usedFallback: true })
    const r = calcRevenue([o], JUN)
    expect(r.revenue).toBe(50)
    expect(r.basis).toEqual({ completionDate: 0, entryDateFallback: 1 })
  })

  it('cancelada, orcamento e aberta excluidas por motivo', () => {
    const base = { entry_date: '2026-06-10', completion_date: '2026-06-11', total_amount: 10 }
    const r = calcRevenue([
      { ...base, status: 'cancelled' }, { ...base, status: 'quote' }, { ...base, status: 'in_progress' },
      { ...base, status: 'invoiced' }, { status: 'completed', total_amount: 5 }
    ], JUN)
    expect(isRevenueOrder({ status: 'quote' })).toBe(false)
    expect(r.count).toBe(1)
    expect(r.revenue).toBe(10)
    expect(r.excludedByReason).toEqual({ status: 3, no_date: 1, out_of_period: 0 })
    expect(r.excludedCount).toBe(4)
  })

  it('desconto e imposto em linhas a parte; net = revenue - taxes', () => {
    const r = calcRevenue([
      { status: 'completed', completion_date: '2026-06-05', total_amount: 100.1, discount: 5, total_taxes_amount: 3.3 },
      { status: 'completed', completion_date: '2026-06-06', total_amount: 200.2, discount: 0, total_taxes_amount: 6.6 }
    ], JUN)
    expect(r).toMatchObject({ revenue: 300.3, discount: 5, taxes: 9.9, net: 290.4, count: 2 })
  })

  it('dia civil BRT: instante 02:00Z de 1/jul ainda e 30/jun em Brasilia', () => {
    const o = { status: 'completed', completion_date: '2026-07-01T02:00:00Z', total_amount: 1 }
    expect(calcRevenue([o], JUN).count).toBe(1)
    expect(calcRevenue([o], JUL).count).toBe(0)
  })
})

describe('report-revenue-base: caixa', () => {
  it('lancamento legado sem payment_date usa due_date', () => {
    const e = { type: 'income', status: 'paid', payment_date: null, due_date: '2026-06-15', amount: 40 }
    expect(resolveCashDate(e)).toEqual({ day: '2026-06-15', usedFallback: true })
    const c = calcCash([e], JUN)
    expect(c.income).toBe(40)
    expect(c.basis).toEqual({ paymentDate: 0, dueDateFallback: 1 })
  })

  it('payment_date diferente de due_date manda no periodo', () => {
    const e = { type: 'expense', status: 'paid', payment_date: '2026-07-03', due_date: '2026-06-28', amount: 70 }
    expect(calcCash([e], JUN).expense).toBe(0)
    expect(calcCash([e], JUL).expense).toBe(70)
  })

  it('pendentes ficam a parte e nao entram no caixa', () => {
    const c = calcCash([
      { type: 'income', status: 'pending', due_date: '2026-06-20', amount: 30 },
      { type: 'expense', status: 'pending', due_date: '2026-06-21', amount: 12 },
      { type: 'income', status: 'paid', payment_date: '2026-06-02', amount: 10 }
    ], JUN)
    expect(isCashEntry({ status: 'pending' })).toBe(false)
    expect(c).toMatchObject({ income: 10, expense: 0, net: 10, pendingIncome: 30, pendingExpense: 12 })
  })
})

describe('report-revenue-base: resultado', () => {
  const orders = [
    { status: 'completed', completion_date: '2026-06-05', total_amount: 1000, total_cost_amount: 300, total_taxes_amount: 50, commission_amount: 100 },
    { status: 'completed', completion_date: '2026-06-09', total_amount: 500.55, total_cost_amount: 100.2, total_taxes_amount: 0, commission_amount: 20.1 }
  ]
  const entries = [
    { type: 'expense', status: 'paid', payment_date: '2026-06-10', amount: 80, category: 'Aluguel' },
    { type: 'expense', status: 'paid', payment_date: '2026-06-11', amount: 200, category: 'Investimento' },
    { type: 'expense', status: 'paid', payment_date: '2026-06-12', amount: 150, category: 'Retirada' },
    { type: 'expense', status: 'paid', payment_date: '2026-06-13', amount: 120, category: 'Salários', id: 'comm-1' },
    { type: 'income', status: 'paid', payment_date: '2026-06-14', amount: 999, category: 'Venda' }
  ]

  it('Investimento/Retirada fora via categorias; comissao paga fora via predicado; soma das linhas = total', () => {
    const rev = calcRevenue(orders, JUN)
    const cash = calcCash(entries, JUN)
    const r = calcResult(rev, cash, {
      excludedCategories: ['investimento', 'RETIRADA'],
      excludeExpense: e => (e as { id?: string }).id === 'comm-1'
    })
    expect(r).toMatchObject({ revenue: 1500.55, costs: 400.2, taxes: 50, commission: 120.1, expenses: 80 })
    expect(r.excludedExpenses).toMatchObject({ byCategory: 350, byPredicate: 120, byCategoryCount: 2, byPredicateCount: 1 })
    expect(r.result).toBe(Math.round((r.revenue - r.costs - r.taxes - r.commission - r.expenses) * 100) / 100)
    expect(r.result).toBe(850.25)
    // no Caixa Investimento e Retirada continuam
    expect(cash.expense).toBe(550)
  })

  it('sem parametros nenhuma despesa e excluida; includeTaxes=false omite imposto', () => {
    const rev = calcRevenue(orders, JUN)
    const cash = calcCash(entries, JUN)
    const r = calcResult(rev, cash, { includeTaxes: false })
    expect(r.expenses).toBe(550)
    expect(r.taxes).toBe(0)
    expect(r.excludedExpenses.byCategoryCount).toBe(0)
  })

  it('soma das linhas = total ao centavo com valores fracionados', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      status: 'completed', completion_date: '2026-06-10', total_amount: 0.1 + i * 0.01, total_cost_amount: 0.07, total_taxes_amount: 0.03, commission_amount: 0.01
    }))
    const rev = calcRevenue(many, JUN)
    const lines = many.reduce((a, o) => a + o.total_amount, 0)
    expect(rev.revenue).toBe(Math.round(lines * 100) / 100)
    const r = calcResult(rev, calcCash([], JUN))
    expect(r.result).toBe(Math.round((r.revenue - r.costs - r.taxes - r.commission) * 100) / 100)
  })
})
