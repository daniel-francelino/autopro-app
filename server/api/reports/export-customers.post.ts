import { readBody } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { buildReportDownloadData, defineReportExportHandler } from '../../utils/report-export'
import { enforceReportAccess } from '../../utils/license'
import { assertValidDateRange, qArr, formatCurrency, formatOptionalDate } from '../../utils/report-helpers'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { CUSTOMER_SORT_KEYS, INACTIVE_DAYS, loadCustomersReport } from '../../utils/report-customers'

// Exporta a lista COMPLETA (sem paginação) com os mesmos filtros, busca e ordenação da tela.
export default defineReportExportHandler('export-customers', async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.customers', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'customers')

  const body = (await readBody(event)) || {}
  assertValidDateRange(body?.dateFrom, body?.dateTo)
  const format = body?.format === 'pdf' ? 'pdf' : 'csv'
  const sortBy = CUSTOMER_SORT_KEYS.includes(body?.sortBy) ? String(body.sortBy) : 'totalSpent'
  const sortOrder: 'asc' | 'desc' = body?.sortOrder === 'asc' ? 'asc' : 'desc'
  const onlyInactive = body?.onlyInactive === true || body?.onlyInactive === 'true'

  const { items } = await loadCustomersReport(supabase, {
    organizationId,
    dateFrom: dayKeyBRT(body?.dateFrom),
    dateTo: dayKeyBRT(body?.dateTo),
    orderStatuses: qArr(body?.orderStatusFilters),
    paymentStatuses: qArr(body?.paymentStatusFilters),
    searchTerm: String(body?.searchTerm || '').trim().toLowerCase(),
    onlyPending: body?.onlyPending === true || body?.onlyPending === 'true',
    onlyInactive,
    sortBy,
    sortOrder
  })

  const data = await buildReportDownloadData({
    format,
    title: onlyInactive ? `Clientes em risco (${INACTIVE_DAYS}+ dias sem visita)` : 'Relatório de Clientes',
    subtitle: onlyInactive
      ? 'Histórico completo (ignora o período)'
      : `Período: ${body?.dateFrom ? formatOptionalDate(body.dateFrom) : '-'} a ${body?.dateTo ? formatOptionalDate(body.dateTo) : '-'}`,
    fileNameBase: onlyInactive ? 'relatorio_clientes_em_risco' : 'relatorio_clientes',
    columns: [
      { header: 'CLIENTE', widthRatio: 0.24 },
      { header: 'RECEITA TOTAL', widthRatio: 0.12, align: 'right' as const },
      { header: 'RECEITA ESTIMADA', widthRatio: 0.12, align: 'right' as const },
      { header: 'TOTAL PAGO', widthRatio: 0.11, align: 'right' as const },
      { header: 'EM ABERTO', widthRatio: 0.11, align: 'right' as const },
      { header: 'OS', widthRatio: 0.05, align: 'right' as const },
      { header: 'TICKET MÉDIO', widthRatio: 0.11, align: 'right' as const },
      { header: 'ÚLTIMA VISITA', widthRatio: 0.14 }
    ],
    rows: items.map(i => [
      i.name,
      formatCurrency(i.totalSpent),
      formatCurrency(i.estimatedRevenue),
      formatCurrency(i.totalPaid),
      formatCurrency(i.totalPending),
      String(i.totalOrders),
      formatCurrency(i.averageTicket),
      i.lastVisit ? formatOptionalDate(i.lastVisit) : '-'
    ]),
    footerRows: [
      { label: 'Total de Clientes', value: String(items.length) },
      { label: 'Receita Total', value: formatCurrency(items.reduce((s, i) => s + i.totalSpent, 0)) },
      { label: 'Em Aberto', value: formatCurrency(items.reduce((s, i) => s + i.totalPending, 0)) }
    ]
  })

  return { success: true, data }
})
