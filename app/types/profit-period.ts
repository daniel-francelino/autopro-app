// Resposta de /api/reports/profit-monthly (e `period` de /api/reports/annual): mesmo formato para um mês ou para o ano.
export type MonthStatus = 'realized' | 'partial' | 'future'
export type BehaviorKey = 'fixed' | 'variable' | 'unclassified'
export interface GroupRow { group: string, label: string, count: number, amount: number }
export interface Monthly {
  month: string
  from: string
  to: string
  asOf: string
  status: MonthStatus
  hasData: boolean
  realized: null | { revenue: number, itemsCost: number, commissions: number, expenses: number, expensesByBehavior: Record<BehaviorKey, { count: number, amount: number }> | null, totalCosts: number, netProfit: number, margin: number | null, orderCount: number }
  forecast: null | { revenue: number, itemsCost: number, commissions: number, expenses: number, totalCosts: number, profit: number, completedOrders: { pendingCommissions: number, unlaunchedCommissions: number, total: number }, inProgressOrders: { itemsCost: number, pendingCommissions: number, unlaunchedCommissions: number, total: number } }
  forecastAvailable: boolean
  projected: null | { revenue: number, totalCosts: number, profit: number, margin: number | null }
  groups: { paid: GroupRow[], pending: GroupRow[] }
  groupsByBehavior: Record<BehaviorKey, { paid: GroupRow[], pending: GroupRow[] }> | null
  outsideResult: { paid: number, paidCount: number, pending: number, pendingCount: number, groups: Array<GroupRow & { status: 'paid' | 'pending' }> }
  daily: Array<{ day: string, revenue: number, cost: number, accRevenue: number, accCost: number }>
  /** Recebimentos das OS concluídas no mês (informativo; não entra no lucro). null = indisponível. */
  payments: null | { received: number, pending: number, ordersPaid: number, ordersPartial: number, ordersUnpaid: number }
  info: null | {
    orderTaxes: number
    previousPendingExpenses: { count: number, amount: number }
    previousOpenOrders: { count: number, amount: number }
  }
  legacy: { ordersWithoutCompletionDate: number, paidWithoutPaymentDate: number }
}
