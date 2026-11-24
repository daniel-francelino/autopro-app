import { toNumber, roundMoney } from './report-helpers'
import { parseCommissionFilters, buildReportCommissionsArgs } from './commission-report-filters'
import { OVERDUE_COMMISSION_DAYS } from '../../lib/utils/commission-aging'
import type { EmployeeReportResult } from './employee-report'

export interface SupabaseRpcClient {
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown, error: unknown }>
}

interface CommissionRpcItem {
  id: string
  service_order_id?: string | null
  reference_date?: string | null
  due_date?: string | null
  due_date_is_stored?: boolean
  payment_date?: string | null
  description?: string | null
  amount?: number | string | null
  status?: string | null
  record_type?: string | null
  order_number?: string | null
  order_status?: string | null
  order_payment_status?: string | null
}

export interface CommissionsByDueParams {
  dateFrom?: unknown
  dateTo?: unknown
  recordType?: unknown
  commissionStatus?: unknown
}

/**
 * Comissões do funcionário pela VIGÊNCIA (prazo de pagamento) no período: mesma base e mesma RPC (report_commissions)
 * da tela de Comissões "Por pagamento". Preenche `summary.commissionByDue` (cards: só comissão, sem bônus, canceladas fora)
 * e `commissionsView` (tabela: respeita status e tipo da tela; sem tipo = todos, como em Comissões), para cards e tabela
 * mostrarem os mesmos registros. Complementar: se a RPC falhar, mantém os valores pela conclusão da OS e `commissionByDue = null`.
 */
export async function applyCommissionsByDue(
  supabase: SupabaseRpcClient,
  organizationId: string,
  result: EmployeeReportResult,
  params: CommissionsByDueParams
): Promise<void> {
  if (!result.summary || !result.employee?.id) return
  try {
    const employeeIds = [result.employee.id]
    const cardFilters = parseCommissionFilters({
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      dateField: 'due',
      employeeIds,
      recordType: 'commission',
      status: params.commissionStatus
    })
    const { data: rpcData, error: rpcError } = await supabase.rpc('report_commissions', buildReportCommissionsArgs(cardFilters, organizationId, 1, 1, OVERDUE_COMMISSION_DAYS))
    if (rpcError) throw rpcError
    const rs = ((rpcData ?? {}) as { summary?: Record<string, unknown> }).summary ?? {}

    const listFilters = parseCommissionFilters({
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      dateField: 'due',
      employeeIds,
      recordType: params.recordType,
      status: params.commissionStatus
    })
    const rows: CommissionRpcItem[] = []
    const PAGE_SIZE = 500
    for (let pageNo = 1; pageNo <= 20; pageNo++) {
      const { data: pageData, error: pageError } = await supabase.rpc('report_commissions', buildReportCommissionsArgs(listFilters, organizationId, pageNo, PAGE_SIZE, OVERDUE_COMMISSION_DAYS))
      if (pageError) throw pageError
      const parsed = (pageData ?? {}) as { items?: CommissionRpcItem[], pagination?: { totalPages?: number } }
      rows.push(...(parsed.items ?? []))
      if (pageNo >= toNumber(parsed.pagination?.totalPages, 1)) break
    }

    const paid = roundMoney(toNumber(rs.paid, 0))
    const pending = roundMoney(toNumber(rs.pending, 0))
    const overdue = (rs.pendingOverdue ?? {}) as { count?: number, total?: number }
    result.commissionsView = rows.map(item => ({
      id: String(item.id),
      referenceDate: item.reference_date || null,
      dueDate: item.due_date || item.reference_date || null,
      dueDateIsStored: item.due_date_is_stored !== false,
      paymentDate: item.payment_date || null,
      description: item.description || null,
      orderId: item.service_order_id ? String(item.service_order_id) : null,
      orderNumber: item.order_number && item.order_number !== 'N/A' ? String(item.order_number) : null,
      orderStatus: item.order_status || null,
      orderPaymentStatus: (item.order_payment_status || null) as EmployeeReportResult['commissionsView'][number]['orderPaymentStatus'],
      amount: roundMoney(toNumber(item.amount, 0)),
      status: (item.status === 'paid' || item.status === 'cancelled' ? item.status : 'pending') as 'paid' | 'pending' | 'cancelled',
      recordType: item.record_type || null
    }))
    result.summary.commissionByDue = {
      total: roundMoney(paid + pending),
      paid,
      pending,
      paidCount: toNumber(rs.paidCount, 0),
      pendingCount: toNumber(rs.pendingCount, 0),
      pendingOverdue: { count: toNumber(overdue.count, 0), total: roundMoney(toNumber(overdue.total, 0)) }
    }
  } catch {
    result.summary.commissionByDue = null
  }
}
