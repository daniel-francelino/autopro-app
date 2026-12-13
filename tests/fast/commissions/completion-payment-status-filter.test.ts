// "Pagamento da OS" na aba "Por conclusão da OS": mesmas três situações da página de Ordens de Serviço
// (Pendente, Parcial, Pago). Parcial NÃO é mais agrupado com Pendente.
import { describe, expect, it } from 'vitest'
import { filterCompletionRows, orderPaymentStatus, type UnlaunchedRow } from '../../../server/utils/commission-unlaunched-list'
import { COMPLETION_PAYMENT_STATUS_VALUES, buildCompletionQuery } from '../../../lib/utils/commission-completion-filters'

const row = (id: string, payment_status: string | null) => ({
  employeeId: 'e1', launched: 0, remaining: 10,
  order: { id, number: id, status: 'completed', payment_status, payment_method: 'pix' }
}) as unknown as UnlaunchedRow

const rows = [row('P', 'pending'), row('A', 'partial'), row('G', 'paid'), row('L', null), row('V', 'overdue')]
const filters = (paymentStatusFilters: string[]) => ({
  employeeIds: [], orderStatuses: [], paymentStatusFilters, paymentMethods: [], launchState: 'all' as const, searchTerm: ''
})
const ids = (f: string[]) => filterCompletionRows(rows, filters(f), () => '').map(r => (r.order as any).id)

describe('filtro Pagamento da OS (Visão 2 de comissões)', () => {
  it('oferece Pendente, Parcial e Pago', () => {
    expect([...COMPLETION_PAYMENT_STATUS_VALUES]).toEqual(['pending', 'partial', 'paid'])
  })

  it('Parcial filtra só as parciais; Pendente não traz as parciais', () => {
    expect(ids(['partial'])).toEqual(['A'])
    expect(ids(['pending'])).toEqual(['P', 'L', 'V']) // nulo e legado (overdue) contam como pendente
    expect(ids(['paid'])).toEqual(['G'])
  })

  it('combina valores e, sem filtro, traz tudo', () => {
    expect(ids(['pending', 'partial'])).toEqual(['P', 'A', 'L', 'V'])
    expect(ids([])).toEqual(['P', 'A', 'G', 'L', 'V'])
  })

  it('orderPaymentStatus normaliza como a página de OS', () => {
    expect(['paid', 'PARTIAL', ' pending ', null, undefined, 'overdue', 'cancelled'].map(orderPaymentStatus))
      .toEqual(['paid', 'partial', 'pending', 'pending', 'pending', 'pending', 'cancelled'])
  })

  it('a query do GET aceita partial e descarta valores inválidos', () => {
    const q = buildCompletionQuery({ dateFrom: '2026-03-01', dateTo: '2026-03-31', employeeIds: [], paymentStatus: ['partial', 'x'], paymentMethods: [], launchState: 'all', searchTerm: '', sortBy: 'completion', sortOrder: 'desc' })
    expect(q.paymentStatusFilters).toEqual(['partial'])
  })
})
