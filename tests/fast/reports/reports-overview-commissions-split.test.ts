// Visão Geral: despesa de comissão paga sai no grupo sintético 'commissions' e NÃO duplica em Pessoal.
// Espelha o SQL da RPC report_overview (migration 117); o total do Custo bruto não pode mudar.
import { describe, expect, it } from 'vitest'
import { reportOverviewReference } from '../../support/report-overview-reference'

const ORG = 'org-1'
const args = { p_organization_id: ORG, p_from: '2026-11-01', p_to: '2026-11-30', p_excluded_groups: ['owner_withdrawal'] }

const tx = (id: string, amount: number, category_id: string, extra: Record<string, unknown> = {}) => ({
  id, organization_id: ORG, type: 'expense', status: 'paid', due_date: '2026-11-10', amount, category_id, deleted_at: null, ...extra
})
const rec = (id: string, financial_transaction_id: string, record_type: string, extra: Record<string, unknown> = {}) => ({
  id, organization_id: ORG, financial_transaction_id, record_type, deleted_at: null, ...extra
})

const tables = {
  financial_categories: [
    { id: 'sal', expense_group: 'personnel' },
    { id: 'ret', expense_group: 'owner_withdrawal' },
    { id: 'adm', expense_group: 'administrative' }
  ],
  financial_transactions: [
    tx('t-comm-1', 100, 'sal'),
    tx('t-comm-2', 50, 'sal'),
    tx('t-bonus', 30, 'sal'),
    tx('t-avulso', 200, 'sal'),
    tx('t-comm-deleted-rec', 25, 'sal'),
    tx('t-comm-pending', 40, 'sal', { status: 'pending' }),
    tx('t-comm-ret', 70, 'ret'),
    tx('t-adm', 10, 'adm')
  ],
  employee_financial_records: [
    rec('r1', 't-comm-1', 'commission'),
    rec('r2', 't-comm-2', 'commission'),
    rec('r3', 't-bonus', 'bonus'),
    rec('r4', 't-comm-deleted-rec', 'commission', { deleted_at: '2026-11-11T00:00:00Z' }),
    rec('r5', 't-comm-pending', 'commission'),
    rec('r6', 't-comm-ret', 'commission')
  ]
}

const group = (res: ReturnType<typeof reportOverviewReference>, status: string, key: string) =>
  res.expensesByGroup.find(g => g.status === status && g.group === key)

describe('report_overview: Pessoal x Comissões', () => {
  const res = reportOverviewReference(tables, args)

  it('comissão paga ligada a registro vai para "commissions"', () => {
    expect(group(res, 'paid', 'commissions')).toMatchObject({ count: 2, amount: 150, inResult: true })
  })

  it('Pessoal fica sem as comissões: bônus, avulso e registro de comissão excluído continuam nele', () => {
    expect(group(res, 'paid', 'personnel')).toMatchObject({ count: 3, amount: 255, inResult: true })
  })

  it('comissão pendente também sai de Pessoal', () => {
    expect(group(res, 'pending', 'commissions')).toMatchObject({ count: 1, amount: 40 })
    expect(group(res, 'pending', 'personnel')).toBeUndefined()
  })

  it('comissões + Pessoal = Pessoal anterior (sem duplicar, mesmo total)', () => {
    const personnelBefore = 100 + 50 + 30 + 200 + 25
    expect(group(res, 'paid', 'commissions')!.amount + group(res, 'paid', 'personnel')!.amount).toBe(personnelBefore)
  })

  it('o total pago (Custo bruto) não muda e respeita o grupo ORIGINAL excluído', () => {
    // Pessoal+comissões 405 + administrativo 10; a comissão lançada em "Retirada do sócio" (70) segue fora do resultado.
    expect(res.paidExpenses).toBe(415)
    expect(res.paidExpensesCount).toBe(6)
    expect(group(res, 'paid', 'owner_withdrawal')).toMatchObject({ amount: 70, inResult: false })
    expect(group(res, 'paid', 'commissions')!.amount).toBe(150)
  })
})
