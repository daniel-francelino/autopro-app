import { readBody, createError } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { buildReportDownloadData, defineReportExportHandler } from '../../utils/report-export'
import { assertValidDateRange, formatCurrency, formatOptionalDate, formatStatusLabel, qArr, toNumber } from '../../utils/report-helpers'
import {
  buildCommissionCompletionReport,
  normalizeCompletionOrderStatuses,
  normalizeCompletionSortBy,
  normalizeLaunchState,
  type CompletionItem
} from '../../utils/commission-unlaunched-list'
import { commissionEffectiveDue } from '../../utils/commission-date-filter'
import { parseCommissionFilters, buildReportCommissionsArgs } from '../../utils/commission-report-filters'
import { normalizeCommissionView } from '../../../lib/utils/commission-view'
import { OVERDUE_COMMISSION_DAYS } from '../../../lib/utils/commission-aging'
import { BUSINESS_TIME_ZONE } from '../../../lib/utils/brazil-time'

// Itens por chamada da RPC report_commissions na exportação (a tela usa 10-100; aqui paginamos até esgotar).
const EXPORT_PAGE_SIZE = 500
// Trava de segurança contra loop infinito (500 x 200 = 100 mil linhas).
const EXPORT_MAX_PAGES = 200

interface OrganizationRecord {
  name?: string | null
}

// Item devolvido pela RPC report_commissions (já normalizado: status, vigência efetiva, dados da OS e do funcionário).
interface ExportCommissionRecord {
  id: string
  reference_date?: string | null
  payment_date?: string | null
  due_date?: string | null
  amount?: number | string | null
  status?: string | null
  record_type?: string | null
  employee_name?: string | null
  order_number?: string | number | null
  order_status?: string | null
  order_payment_status?: string | null
  order_entry_date?: string | null
  order_completion_date?: string | null
}

interface CommissionsRpcPage {
  items?: ExportCommissionRecord[]
  pagination?: { totalPages?: number }
}

function formatDateTime(value: Date) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: BUSINESS_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(value)
}

// Visão 2: teto da exportação (a tela usa COMPLETION_ROWS_LIMIT = 1000). Acima disso o arquivo avisa que foi cortado.
const COMPLETION_EXPORT_LIMIT = 5000
const COMPLETION_STATE_LABELS: Record<CompletionItem['state'], string> = { launched: 'Lançada', partial: 'Parcial', unlaunched: 'Não lançada' }

const VIEW_LABELS = { payment: 'Por pagamento', completion: 'Por conclusão da OS', custom: 'Personalizado' } as const

async function exportCompletionView(ctx: { body: Record<string, unknown>, format: 'csv' | 'pdf', supabase: ReturnType<typeof getSupabaseAdminClient>, organizationId: string }) {
  const { body, format, supabase, organizationId } = ctx
  const fromKey = String(body.dateFrom ?? '').trim()
  const toKey = String(body.dateTo ?? '').trim()
  // Período obrigatório, como no GET: sem ele a consulta varreria a organização inteira.
  if (!fromKey || !toKey) throw createError({ statusCode: 400, statusMessage: 'Informe o período (dateFrom e dateTo).' })
  assertValidDateRange(fromKey, toKey)

  const list = (v: unknown) => qArr(v as string | string[] | undefined).flatMap(x => String(x).split(',')).map(x => x.trim()).filter(Boolean)
  const report = await buildCommissionCompletionReport(supabase, organizationId, {
    fromKey,
    toKey,
    sortBy: normalizeCompletionSortBy(body.sortBy),
    sortOrder: body.sortOrder === 'asc' ? 'asc' : 'desc',
    limit: COMPLETION_EXPORT_LIMIT,
    filters: {
      employeeIds: list(body.employeeIds),
      orderStatuses: normalizeCompletionOrderStatuses(list(body.orderStatus)),
      paymentStatusFilters: list(body.paymentStatusFilters),
      paymentMethods: list(body.paymentMethods),
      launchState: normalizeLaunchState(body.launchState),
      searchTerm: String(body.searchTerm || '').trim().toLowerCase()
    }
  })

  const organizationResult = await supabase.from('organizations').select('name').eq('id', organizationId).maybeSingle()
  const organization = (organizationResult.data ?? null) as OrganizationRecord | null

  const columns = [
    { header: 'OS', widthRatio: 0.09 },
    { header: 'ST. OS', widthRatio: 0.1 },
    { header: 'FUNC.', widthRatio: 0.18 },
    { header: 'CONCLUSÃO', widthRatio: 0.1 },
    { header: 'DIREITO', widthRatio: 0.12, align: 'right' as const },
    { header: 'LANÇADO', widthRatio: 0.12, align: 'right' as const },
    { header: 'RESTANTE', widthRatio: 0.12, align: 'right' as const },
    { header: 'SITUAÇÃO', widthRatio: 0.17 }
  ]
  const dataRows = report.items.map(item => [
    item.orderNumber ? String(item.orderNumber) : '-',
    formatStatusLabel(item.orderStatus),
    item.employeeName,
    formatOptionalDate(item.completionDate),
    item.noEntitlement ? 'Sem direito calculado' : formatCurrency(item.entitled),
    formatCurrency(item.launched),
    formatCurrency(item.remaining),
    COMPLETION_STATE_LABELS[item.state]
  ])

  // Totais do cabeçalho de cards = conjunto completo (summary), mesmo quando as linhas foram cortadas.
  const footerRows = [
    { label: 'Total de Linhas', value: String(report.items.length) },
    { label: 'OS no período', value: String(report.summary.orders) },
    { label: 'Total Lançado', value: formatCurrency(report.summary.launchedTotal) },
    { label: 'Restante a lançar (estimado)', value: formatCurrency(report.summary.unlaunched.total) }
  ]
  if (report.truncated) {
    footerRows.unshift({ label: 'AVISO', value: `Arquivo limitado às primeiras ${COMPLETION_EXPORT_LIMIT} linhas; estreite o período para ver as demais. Os totais abaixo consideram todas as linhas.` })
  }

  const data = await buildReportDownloadData({
    format,
    title: 'Relatório de Comissões',
    subtitle: `Visão: ${VIEW_LABELS.completion} | Data de conclusão da OS: ${formatOptionalDate(fromKey)} a ${formatOptionalDate(toKey)}`,
    fileNameBase: 'relatorio_comissoes_por_conclusao',
    columns,
    rows: dataRows,
    footerRows,
    footerMetaRows: [{ left: `Gerado em: ${formatDateTime(new Date())}`, right: organization?.name || '' }]
  })
  return { success: true, data }
}

export default defineReportExportHandler('export-commissions', async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.commissions', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const body = (await readBody(event)) || {}

  const view = normalizeCommissionView(body?.view)
  const format = body?.format === 'pdf' ? 'pdf' : 'csv'

  // Visão 2 (Por conclusão da OS): mesmo motor e mesmos filtros do GET /api/reports/commissions-by-completion.
  // Nunca cai no fluxo da Visão 1 (dados e colunas diferentes).
  if (view === 'completion') {
    return await exportCompletionView({ body, format, supabase, organizationId })
  }

  // Mesmo parse de filtros da tela (GET /api/reports/commissions).
  const filters = parseCommissionFilters(body)

  // Visão 1: MESMA RPC da tela, paginada. Os itens já vêm filtrados, ordenados e com os dados da OS/funcionário.
  const records: ExportCommissionRecord[] = []
  for (let page = 1; page <= EXPORT_MAX_PAGES; page++) {
    const { data, error } = await supabase.rpc('report_commissions', buildReportCommissionsArgs(filters, organizationId, page, EXPORT_PAGE_SIZE, OVERDUE_COMMISSION_DAYS))
    if (error) throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular o relatório de comissões' })
    const result = (data ?? {}) as CommissionsRpcPage
    records.push(...(result.items ?? []))
    // A RPC limita a página ao total de páginas: parar por totalPages, nunca por página vazia.
    if (page >= (result.pagination?.totalPages ?? 1)) break
  }

  const organizationResult = await supabase
    .from('organizations')
    .select('name')
    .eq('id', organizationId)
    .maybeSingle()
  const organization = (organizationResult.data ?? null) as OrganizationRecord | null

  // PENDÊNCIA (decisão do usuário não tomada): a tela mostra bônus sem OS, mas o ARQUIVO sempre os excluiu.
  // Mantido aqui, isolado, só para não mudar o comportamento da exportação silenciosamente. Remover esta linha
  // faz o arquivo bater 100% com a tela. Ver docs/architecture/comissoes-duas-visoes-plano.md seção 5 (item 2).
  const items = records.filter(record => !(String(record.record_type || '') === 'bonus' && !record.order_entry_date))

  const totalRows = items.length
  // COM-12 / D8: total = pago + pendente (canceladas fora), igual à tela.
  const totalCommission = items
    .filter(record => record.status === 'paid' || record.status === 'pending')
    .reduce((sum, record) => sum + toNumber(record.amount, 0), 0)
  const generatedAt = formatDateTime(new Date())
  const columns = [
    { header: 'FUNC.', widthRatio: 0.17 },
    { header: 'OS', widthRatio: 0.16 },
    { header: 'VIGÊNCIA', widthRatio: 0.1 },
    { header: 'ST. OS', widthRatio: 0.09 },
    { header: 'ENT. OS', widthRatio: 0.09 },
    { header: 'VALOR', widthRatio: 0.09, align: 'right' as const },
    { header: 'PGTO OS', widthRatio: 0.1 },
    { header: 'ST. COM.', widthRatio: 0.1 },
    { header: 'DT. PGTO', widthRatio: 0.1 }
  ]

  const dataRows = items.map(record => [
    // A RPC devolve 'Unknown' para funcionário removido; o arquivo sempre usou 'Desconhecido'.
    !record.employee_name || record.employee_name === 'Unknown' ? 'Desconhecido' : String(record.employee_name),
    // A RPC devolve 'N/A' quando não há OS; o arquivo sempre usou '-'.
    record.order_number && record.order_number !== 'N/A' ? String(record.order_number) : '-',
    formatOptionalDate(commissionEffectiveDue(record)),
    formatStatusLabel(record.order_status),
    formatOptionalDate(record.order_entry_date || record.reference_date),
    formatCurrency(record.amount),
    formatStatusLabel(record.order_payment_status),
    formatStatusLabel(record.status),
    formatOptionalDate(record.payment_date)
  ])

  const data = await buildReportDownloadData({
    format,
    title: 'Relatório de Comissões',
    subtitle: `Visão: ${VIEW_LABELS[view]} | Período: ${body?.dateFrom ? formatOptionalDate(body.dateFrom) : '-'} a ${body?.dateTo ? formatOptionalDate(body.dateTo) : '-'}`,
    fileNameBase: 'relatorio_comissoes',
    columns,
    rows: dataRows,
    footerRows: [
      { label: 'Total de Linhas', value: String(totalRows) },
      { label: 'Total da Comissão', value: formatCurrency(totalCommission) }
    ],
    footerMetaRows: [
      {
        left: `Gerado em: ${generatedAt}`,
        right: organization?.name || ''
      }
    ].filter(Boolean)
  })

  return { success: true, data }
})
