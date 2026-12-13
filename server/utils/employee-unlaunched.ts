import type { SupabaseClient } from '@supabase/supabase-js'
import { parseCommissionFilters } from './commission-report-filters'
import { computeUnlaunchedCommissions, fetchCommissionOrdersByIds, loadCommissionBase } from './report-overview-commissions'
import { roundMoney } from './report-helpers'
import type { EmployeeReportResult } from './employee-report'

export interface EmployeeUnlaunchedParams {
  dateFrom?: unknown
  dateTo?: unknown
  viewMode: 'completed' | 'custom'
  orderStatusFilters: string[]
  paymentStatusFilters: string[]
  paymentMethods: string[]
  commissionStatus: string[]
  recordType: string[]
}

/**
 * "Sem comissão lançada" do funcionário: OS do período cujo direito de comissão ainda não foi lançado
 * (direito pelas regras vigentes menos o já lançado). Mesma base e mesma função da tela de Comissões e da Visão geral,
 * restrita ao funcionário selecionado. View "Por OS concluída": só OS finalizadas. View "Personalizado": finalizadas + em
 * andamento, nos status escolhidos. Não se aplica quando os filtros a descaracterizam (status de comissão sem pendente,
 * tipo sem comissão, filtros de pagamento da OS). Complementar: se falhar, o card fica indisponível.
 */
export async function applyEmployeeUnlaunched(
  supabase: SupabaseClient,
  organizationId: string,
  result: EmployeeReportResult,
  params: EmployeeUnlaunchedParams
): Promise<void> {
  const summary = result.summary
  const employeeId = result.employee?.id
  if (!summary || !employeeId) return
  summary.unlaunched = null
  summary.unlaunchedUnavailable = false

  // Vale nas duas views: "Por OS concluída" só conta OS finalizadas; "Personalizado" também conta as ainda em andamento
  // (nos status escolhidos, sem filtro = todos os status ativos), pois a base é livre.
  const applies = (params.recordType.length === 0 || params.recordType.includes('commission'))
    && (params.commissionStatus.length === 0 || params.commissionStatus.includes('pending'))
    && params.paymentStatusFilters.length === 0
    && params.paymentMethods.length === 0
  if (!applies) return
  const { fromKey, toKey } = parseCommissionFilters({ dateFrom: params.dateFrom, dateTo: params.dateTo })
  if (!fromKey || !toKey) return

  try {
    const base = await loadCommissionBase(supabase, organizationId, fromKey, toKey, params.orderStatusFilters)
    const u = await computeUnlaunchedCommissions(supabase, organizationId, {
      orders: await fetchCommissionOrdersByIds(supabase, organizationId, base.orderIds),
      launched: base.launched,
      orderStates: base.orderStates,
      activeEmployeeIds: new Set([...result.employees.map(e => String(e.value)), employeeId]),
      employeeFilter: new Set([employeeId])
    })
    summary.unlaunched = params.viewMode === 'custom'
      ? {
          total: roundMoney(u.unlaunched),
          orders: u.unlaunchedOrders,
          releasableNow: roundMoney(u.completed.releasableNow),
          awaitingReceipt: roundMoney(u.completed.awaitingReceipt),
          inProgress: { total: roundMoney(u.inProgress.total), orders: u.inProgress.orders }
        }
      : {
          total: roundMoney(u.completed.total),
          orders: u.completed.orders,
          releasableNow: roundMoney(u.completed.releasableNow),
          awaitingReceipt: roundMoney(u.completed.awaitingReceipt)
        }
  } catch (err) {
    summary.unlaunchedUnavailable = true
    console.error('[employees] a lançar falhou:', err instanceof Error ? err.message : err)
  }
}
