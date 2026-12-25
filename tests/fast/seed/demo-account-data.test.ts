import { describe, expect, it } from 'vitest'
import { DEFAULT_FINANCIAL_CATEGORIES } from '../../../server/utils/financial-category-defaults'
import { buildDemoData, DEMO_ORG_ID } from '../../../scripts/seed/demo-account-data.mjs'

const data = buildDemoData(DEFAULT_FINANCIAL_CATEGORIES, new Date('2026-12-23T12:00:00-03:00'))
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

describe('dados da conta demo', () => {
  it('pertencem só à oficina demo e têm ids únicos', () => {
    const rows = [data.subscription, data.bankAccount, ...data.financialCategories, ...data.productCategories,
      ...data.products, ...data.clients, ...data.vehicles, ...data.employees, ...data.serviceOrders,
      ...data.installments, ...data.transactions, ...data.statements]
    expect(rows.every(r => r.organization_id === DEMO_ORG_ID)).toBe(true)
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length)
  })

  it('saldo da conta fecha com o extrato encadeado', () => {
    let balance = data.bankAccount.initial_balance
    for (const s of data.statements) {
      expect(s.previous_balance).toBe(balance)
      balance += s.transaction_type === 'income' ? s.amount : -s.amount
      expect(s.balance_after).toBe(balance)
    }
    expect(data.bankAccount.current_balance).toBe(balance)
    expect(balance).toBeGreaterThan(data.bankAccount.initial_balance)
  })

  it('cada OS concluída tem parcela coerente com o total e o pagamento', () => {
    for (const order of data.serviceOrders) {
      expect(order.total_amount).toBe(sum(order.items.map(i => i.total_amount)))
      const rows = data.installments.filter(i => i.service_order_id === order.id)
      expect(rows.length).toBe(order.status === 'completed' ? 1 : 0)
      const [row] = rows
      if (!row) continue
      expect(row.amount).toBe(order.total_amount)
      expect(row.status).toBe(order.payment_status)
      const transaction = data.transactions.find(t => t.service_order_id === order.id)
      expect(transaction?.id ?? null).toBe(row.financial_transaction_id)
      if (transaction) expect(transaction.amount).toBe(order.total_amount)
    }
  })
})
