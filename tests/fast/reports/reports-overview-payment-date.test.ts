// Visão Geral: despesa PAGA conta pela data de pagamento (legado sem ela cai no vencimento); pendente, pelo vencimento.
// Espelha as RPCs report_overview (117) e report_overview_monthly (122).
import { describe, expect, it } from 'vitest'
import { reportOverviewReference } from '../../support/report-overview-reference'

const ORG = 'org-1'
const tx = (id: string, amount: number, over: Record<string, unknown> = {}) => ({
  id, organization_id: ORG, type: 'expense', status: 'paid', amount, due_date: '2026-11-10', deleted_at: null, category_id: null, ...over
})
const tables = {
  financial_categories: [],
  financial_transactions: [
    tx('a', 100), // sem data de pagamento: cai no vencimento (novembro)
    tx('b', 200, { due_date: '2026-10-20', payment_date: '2026-11-03' }), // vence em outubro, paga em novembro
    tx('c', 400, { due_date: '2026-11-15', payment_date: '2026-12-02' }), // vence em novembro, paga em dezembro
    tx('d', 50, { status: 'pending', due_date: '2026-11-25', payment_date: '2026-12-30' }) // pendente: só o vencimento
  ]
}
const run = (from: string, to: string) => reportOverviewReference(tables, { p_organization_id: ORG, p_from: from, p_to: to })

describe('Visão Geral: despesa paga pela data de pagamento', () => {
  it('novembro: soma a (sem data) e b (paga em nov); não soma c (paga em dez); pendente d pelo vencimento', () => {
    const r = run('2026-11-01', '2026-11-30')
    expect(r.paidExpenses).toBe(300)
    expect(r.pendingExpenses).toBe(50)
    expect(r.paidWithoutPaymentDate).toBe(1)
  })
  it('dezembro: só c', () => {
    expect(run('2026-12-01', '2026-12-31').paidExpenses).toBe(400)
  })
  it('a série diária usa o dia do pagamento', () => {
    const r = run('2026-11-01', '2026-12-31')
    expect(r.daily['2026-11-03']!.cost).toBe(200)
    expect(r.daily['2026-12-02']!.cost).toBe(400)
  })
})
