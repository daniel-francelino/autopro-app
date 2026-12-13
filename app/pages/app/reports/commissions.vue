<script setup lang="ts">
import type { SortingState } from '@tanstack/vue-table'
import type { CommissionDetailData } from '~/components/reports/commissions/CommissionsDetailSlideover.vue'
import type { PayConfirmTarget } from '~/components/reports/commissions/CommissionsPayConfirmModal.vue'
import type { BulkDateStrategy } from '~/components/reports/commissions/CommissionsBulkPayModal.vue'
import type { CommissionReportItem } from '~/composables/useCommissionsReportList'
import CommissionsBulkResultModal from '~/components/reports/commissions/CommissionsBulkResultModal.vue'
import CommissionStatusChip from '~/components/reports/commissions/CommissionStatusChip.vue'
import CommissionDueDateModal from '~/components/reports/commissions/CommissionDueDateModal.vue'
import { formatPaymentDate } from '~/utils/payment-date'
import { ActionCode } from '~/constants/action-codes'
import { normalizeCommissionView, type CommissionView } from '../../../../lib/utils/commission-view'
import { commissionDaysPending, isOldCommissionReference } from '../../../../lib/utils/commission-aging'
import { getCommissionPayErrorMessage } from '../../../../lib/utils/commission-pay-error-message'
import {
  summarizeCommissionBulkResult,
  nextCommissionSelection,
  type CommissionBulkSummary
} from '../../../../lib/utils/commission-bulk-result'

const daysSince = (dateIso: string) => commissionDaysPending(dateIso)
const isOldCommission = (referenceDate: string) => isOldCommissionReference(referenceDate)

interface BankAccountItem {
  id: string
  account_name?: string
  bank_name?: string
}

interface CommissionDetailResponse {
  data?: {
    detail?: CommissionDetailData
  }
}

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.REPORTS_COMMISSIONS
})
useSeoMeta({ title: 'Relatório de Comissões' })

const { can } = useWorkshopPermissions()
const toast = useToast()
const canExport = computed(() => can(ActionCode.REPORTS_COMMISSIONS))

const { dateFrom, dateTo, selectedEmployees } = useReportDateRange()

// Visão do relatório: 'completion' (Por conclusão da OS, padrão) ou 'payment'. Valor inválido cai em 'payment'.
// persist: false — não lembra a última aba no localStorage (a chave 'view' também é usada por outros relatórios);
// ao abrir o relatório a aba é sempre "Por conclusão da OS", salvo link com ?view=payment.
const viewParam = useReportQueryParam<string>('view', 'completion', { persist: false })
const view = computed<CommissionView>({
  get: () => normalizeCommissionView(viewParam.value),
  set: (value) => { viewParam.value = normalizeCommissionView(value) }
})
const viewItems = [
  { label: 'Por conclusão da OS', value: 'completion' as const, icon: 'i-lucide-clipboard-check' },
  { label: 'Por pagamento', value: 'payment' as const, icon: 'i-lucide-credit-card' },
  { label: 'Personalizado', value: 'custom' as const, icon: 'i-lucide-sliders-horizontal' }
]

// Visão "Personalizado": mesma lista de "Por pagamento" + base de data à escolha, filtros da OS e busca.
// Chaves de URL próprias (cuDateField, cuOrderStatus, cuOsPayment, cuOsMethod; as de "Por conclusão" são cOs*) para não contaminar "Por pagamento" via localStorage.
const isCustom = computed(() => view.value === 'custom')
const customDateField = useReportQueryParam<string>('cuDateField', 'due')
const customOrderStatus = useReportQueryParam('cuOrderStatus', [] as string[])
const customOrderPayment = useReportQueryParam('cuOsPayment', [] as string[])
const customOrderMethod = useReportQueryParam('cuOsMethod', [] as string[])
const customSearch = ref('')
const debouncedCustomSearch = refDebounced(customSearch, 400)

// Fora do Personalizado, a lista volta ao comportamento de "Por pagamento" (vigência, sem filtros da OS).
const NO_VALUES: string[] = []
const effectiveDateField = computed(() => isCustom.value ? customDateField.value : 'due')
const effectiveOrderStatus = computed(() => isCustom.value ? customOrderStatus.value : NO_VALUES)
const effectiveOrderPayment = computed(() => isCustom.value ? customOrderPayment.value : NO_VALUES)
const effectiveOrderMethod = computed(() => isCustom.value ? customOrderMethod.value : NO_VALUES)
const effectiveSearch = computed(() => isCustom.value ? debouncedCustomSearch.value : '')

// Filter state
const commissionStatus = useReportQueryParam('commissionStatus', [] as string[])
const recordType = useReportQueryParam('recordType', [] as string[])

// Card "Vencidas há +45 dias": alterna a lista entre só pendentes e o filtro de status anterior.
const pendingOnlyActive = computed(() => commissionStatus.value.length === 1 && commissionStatus.value[0] === 'pending')
function togglePendingOnly() {
  commissionStatus.value = pendingOnlyActive.value ? [] : ['pending']
}

// Pagination / sorting
const sortByParam = useReportQueryParam<string>('sortBy', 'due_date')
const sortOrderParam = useReportQueryParam<string>('sortOrder', 'desc')
const sorting = computed<SortingState>({
  get: () => [{ id: sortByParam.value, desc: sortOrderParam.value !== 'asc' }],
  set: (val) => {
    sortByParam.value = val[0]?.id ?? 'due_date'
    sortOrderParam.value = val[0]?.desc === false ? 'asc' : 'desc'
  }
})

const sortByMap: Record<string, string> = {
  employee_name: 'employee',
  order_number: 'order',
  due_date: 'date',
  reference_date: 'date',
  amount: 'amount',
  status_col: 'status'
}
const sortBy = computed(() => sortByMap[sortByParam.value] ?? 'date')
const sortOrder = computed(() => sortOrderParam.value)

// Selection for bulk pay
const selectedIds = ref<string[]>([])
const bulkPayOpen = ref(false)
const resultOpen = ref(false)
const bulkResultSummary = ref<CommissionBulkSummary | null>(null)
const bankAccounts = ref<BankAccountItem[]>([])
const bulkPayLoading = ref(false)
const detailOpen = ref(false)
const detailLoading = ref(false)
const detailData = ref<CommissionDetailData | null>(null)
const detailError = ref(false)
const detailRequestedId = ref<string | null>(null)
const payConfirmOpen = ref(false)
const payConfirmTarget = ref<PayConfirmTarget | null>(null)
const payConfirmLoading = ref(false)

interface CommissionDeleteTarget {
  id: string
  employeeName: string
  amount: number
  referenceDate: string
  orderNumber: string | null
  status: string
}

// Delete confirm
const deleteTarget = ref<CommissionDeleteTarget | null>(null)
const deleteLoading = ref(false)
const deleteReason = ref('')

// Bulk delete
const bulkDeleteOpen = ref(false)
const bulkDeleteLoading = ref(false)
const bulkDeleteReason = ref('')
// Registro pago exige motivo (estorno do pagamento); só pendentes não exigem.
const bulkDeleteHasPaid = computed(() =>
  accumulatedItems.value.some(item => selectedIds.value.includes(item.id) && item.status === 'paid')
)

// Export
const exporting = ref<'csv' | 'pdf' | null>(null)
const hasSelection = computed(() => selectedIds.value.length > 0)
const hasPendingSelection = computed(() => bulkPayItems.value.length > 0)

const exportItems = computed(() => [[
  {
    label: 'Exportar CSV',
    icon: 'i-lucide-file-spreadsheet',
    disabled: exporting.value !== null,
    onSelect: () => exportReport('csv')
  },
  {
    label: 'Exportar PDF',
    icon: 'i-lucide-file-text',
    disabled: exporting.value !== null,
    onSelect: () => exportReport('pdf')
  }
]])

const {
  items: accumulatedItems,
  total: totalFromServer,
  hasMore,
  isLoading,
  isLoadingMore,
  load: loadCommissions,
  loadMore,
  softRefresh,
  summary,
  charts,
  employees
} = useCommissionsReportList({
  dateFrom, dateTo, selectedEmployees, commissionStatus, recordType,
  sortBy, sortOrder,
  dateField: effectiveDateField,
  orderStatus: effectiveOrderStatus,
  orderPaymentStatus: effectiveOrderPayment,
  orderPaymentMethod: effectiveOrderMethod,
  searchTerm: effectiveSearch
})

await loadCommissions()

// The composable already resets the list itself for these same dependencies —
// this only clears the row selection, which is page-level UI state it doesn't know about.
watch(
  [dateFrom, dateTo, selectedEmployees, commissionStatus, recordType, sortBy, sortOrder,
    effectiveDateField, effectiveOrderStatus, effectiveOrderPayment, effectiveOrderMethod, effectiveSearch],
  () => { selectedIds.value = [] }
)

// Columns
const canUpdate = computed(() => can(ActionCode.FINANCIAL_UPDATE))
const canDelete = computed(() => can(ActionCode.FINANCIAL_DELETE))

const columns = computed(() => [
  ...(canUpdate.value ? [{ id: 'select', header: '', enableSorting: false }] : []),
  { accessorKey: 'due_date', header: 'Vigência' },
  { accessorKey: 'order_number', header: 'OS', meta: { class: { th: 'min-w-[150px]', td: 'min-w-[150px] whitespace-nowrap' } } },
  { id: 'order_status_col', header: 'Status da OS', enableSorting: false },
  { accessorKey: 'amount', header: 'Comissão' },
  { id: 'status_col', header: 'Status Com.' },
  { accessorKey: 'payment_date', header: 'Pagamento', enableSorting: false },
  { id: 'actions', header: '', enableSorting: false }
])

// Helpers
// Data da OS exibida sob o número: conclusão (fallback entrada se a OS não tem conclusão ou não está finalizada).
function orderDateShown(item: { order_entry_date: string | null, order_completion_date?: string | null, order_status?: string | null }) {
  const finished = ['completed', 'invoiced', 'delivered'].includes(String(item.order_status || ''))
  return finished ? (item.order_completion_date || item.order_entry_date) : item.order_entry_date
}
function getInitials(name: string): string {
  const parts = (name ?? '').trim().split(/\s+/)
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '?').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(v: string) {
  if (!v) return '—'
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}

function rowItem(row: { original: unknown }): CommissionReportItem {
  return row.original as CommissionReportItem
}

// Selection
const allSelected = computed(
  () => accumulatedItems.value.length > 0 && accumulatedItems.value.every(item => selectedIds.value.includes(item.id))
)

function toggleSelectAll() {
  if (allSelected.value) {
    selectedIds.value = []
  } else {
    selectedIds.value = accumulatedItems.value.map(item => item.id)
  }
}

function toggleSelectRow(id: string) {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter(v => v !== id)
  } else {
    selectedIds.value = [...selectedIds.value, id]
  }
}

// Bulk pay — only pending commissions from selection are sent to backend
const bulkPayItems = computed(() =>
  accumulatedItems.value
    .filter(item => selectedIds.value.includes(item.id) && item.status === 'pending')
    .map(item => ({
      id: item.id,
      employeeName: item.employee_name,
      osLabel: item.order_number ? `#${item.order_number}` : null,
      dateLabel: formatDate(item.due_date || item.reference_date),
      amount: item.amount,
      isOld: isOldCommission(item.due_date || item.reference_date)
    }))
)

const selectedSummary = computed(() => {
  const selected = accumulatedItems.value.filter(item => selectedIds.value.includes(item.id))
  const sum = (items: CommissionReportItem[]) => items.reduce((acc, item) => acc + (parseFloat(String(item.amount || 0)) || 0), 0)
  return {
    count: selectedIds.value.length,
    loadedCount: selected.length,
    total: sum(selected),
    pending: sum(selected.filter(item => item.status === 'pending'))
  }
})

const bulkPayTotal = computed(() =>
  bulkPayItems.value.reduce((sum, item) => sum + parseFloat(String(item.amount || 0)), 0)
)

async function ensureBankAccounts() {
  if (bankAccounts.value.length) return
  const res = await $fetch<{ items: BankAccountItem[] }>('/api/bank-accounts', { query: { is_active: 'true' } })
  bankAccounts.value = res.items ?? []
}

async function openBulkPay() {
  await ensureBankAccounts()
  bulkPayOpen.value = true
}

async function openDetail(row: { id: string }) {
  detailOpen.value = true
  detailLoading.value = true
  detailError.value = false
  detailData.value = null
  detailRequestedId.value = row.id

  try {
    const response = await $fetch<CommissionDetailResponse>(`/api/reports/commissions/${row.id}`)
    if (detailRequestedId.value !== row.id) return
    if (!response.data?.detail)
      throw new Error('Commission detail not found')
    detailData.value = response.data.detail
  } catch {
    if (detailRequestedId.value !== row.id) return
    detailError.value = true
    toast.add({ title: 'Erro ao carregar detalhes da comissão', color: 'error' })
  } finally {
    if (detailRequestedId.value === row.id) detailLoading.value = false
  }
}

// Vigência editada no painel: recarrega o detalhe aberto e a lista (sem valor antigo na tela).
async function onDueDateSaved(id: string) {
  await Promise.all([openDetail({ id }), refreshListSafe()])
}

function closeDetail() {
  detailOpen.value = false
  detailData.value = null
  detailError.value = false
  detailRequestedId.value = null
}

// Após pagar/excluir pelo painel: fecha o painel se ele estava mostrando esse registro.
function closeDetailIfShowing(id: string) {
  if (detailOpen.value && detailRequestedId.value === id) closeDetail()
}

const bulkResultLabels = computed(() => Object.fromEntries(
  accumulatedItems.value.map(item => [item.id, item.order_number ? `${item.employee_name} · OS ${item.order_number}` : item.employee_name])
))

// Editar vigência (modal) direto da lista: mesmo gate do "Pagar" (financial.update); canceladas ficam de fora.
const dueDateTarget = ref<CommissionReportItem | null>(null)
const dueDateOpen = computed({
  get: () => dueDateTarget.value !== null,
  set: (value: boolean) => { if (!value) dueDateTarget.value = null }
})
function canEditDueDate(item: CommissionReportItem) {
  return canUpdate.value && item.status !== 'cancelled'
}
async function onListDueDateSaved() {
  await refreshListSafe()
  if (detailOpen.value && detailRequestedId.value) await openDetail({ id: detailRequestedId.value })
}

// Refresh pós-mutação: a operação já foi feita; falha ao recarregar só avisa, nunca vira "Erro ao ...".
async function refreshListSafe() {
  try {
    await softRefresh()
  } catch {
    toast.add({ title: 'Não foi possível atualizar a lista', description: 'A operação foi concluída. Recarregue a página para ver o estado atual.', color: 'warning' })
  }
}

async function handleBulkPay(accountId: string, dateStrategy: BulkDateStrategy, paymentDate: string) {
  bulkPayLoading.value = true
  const pendingIds = bulkPayItems.value.map(item => item.id)
  try {
    const res = await $fetch<{ data?: unknown }>('/api/financial/pay-commissions-bulk', withOrigin('commission_bulk', {
      method: 'POST',
      body: { registroIds: pendingIds, contaBancariaId: accountId, dateStrategy, dataPagamento: paymentDate || undefined }
    }))
    const summary = summarizeCommissionBulkResult('pay', res?.data, pendingIds)
    bulkPayOpen.value = false
    selectedIds.value = nextCommissionSelection(selectedIds.value, summary)
    if (summary.severity === 'success') {
      toast.add({ title: 'Comissões pagas com sucesso!', color: 'success' })
    } else {
      bulkResultSummary.value = summary
      resultOpen.value = true
    }
    await refreshListSafe()
  } catch (error) {
    // Resultado pode ser ambíguo (timeout/queda após o servidor processar): avisa e recarrega a lista.
    const serverMessage = deleteErrorMessage(error, '')
    toast.add({
      title: 'Erro ao pagar comissões',
      description: `${serverMessage ? `${serverMessage}. ` : ''}Confira a lista; alguns itens podem ter sido pagos.`,
      color: 'error'
    })
    await refreshListSafe()
  } finally {
    bulkPayLoading.value = false
  }
}

// Row actions
interface PaySource {
  id: string
  employeeName: string
  orderNumber: string | null
  referenceDate: string | null
  amount: number
}

async function payCommissionSource(source: PaySource) {
  // Todo pagamento unitário abre o modal (data + conta). Sem referência não há como medir antiguidade.
  const isOld = !!source.referenceDate && isOldCommission(source.referenceDate)
  try {
    await ensureBankAccounts()
  } catch {
    toast.add({ title: 'Erro ao carregar contas bancárias', color: 'error' })
    return
  }
  payConfirmTarget.value = {
    id: source.id,
    employeeName: source.employeeName,
    osLabel: source.orderNumber ? `#${source.orderNumber}` : null,
    referenceDateIso: source.referenceDate,
    referenceDateLabel: source.referenceDate ? formatDate(source.referenceDate) : '',
    daysPending: isOld ? daysSince(source.referenceDate!) : 0,
    isOld,
    amount: source.amount
  }
  payConfirmOpen.value = true
}

async function payCommission(id: string) {
  const item = accumulatedItems.value.find(candidate => candidate.id === id)
  if (!item) return
  await payCommissionSource({
    id: item.id,
    employeeName: item.employee_name,
    orderNumber: item.order_number ?? null,
    referenceDate: item.due_date || item.reference_date,
    amount: item.amount
  })
}

// Mesmo fluxo da tabela (inclui o modal de confirmação para comissão antiga).
async function payFromDetail(id: string) {
  const detail = detailData.value
  if (!detail || detail.id !== id) return
  await payCommissionSource({
    id: detail.id,
    employeeName: detail.employee.name,
    orderNumber: detail.order.number ?? null,
    referenceDate: detail.dueDate || detail.referenceDate,
    amount: detail.amount
  })
}

function deleteFromDetail(id: string) {
  const detail = detailData.value
  if (!detail || detail.id !== id) return
  deleteReason.value = ''
  deleteTarget.value = {
    id: detail.id,
    employeeName: detail.employee.name,
    amount: detail.amount,
    referenceDate: detail.referenceDate ?? '',
    orderNumber: detail.order.number ?? null,
    status: detail.status
  }
}

async function confirmPayFromModal(paymentDate: string, bankAccountId: string) {
  if (!payConfirmTarget.value) return
  const id = payConfirmTarget.value.id
  payConfirmLoading.value = true
  try {
    await $fetch(`/api/reports/commissions/${id}/pay`, { method: 'POST', body: { paymentDate, bankAccountId } })
    toast.add({ title: 'Comissão marcada como paga!', color: 'success' })
    payConfirmOpen.value = false
    payConfirmTarget.value = null
    selectedIds.value = selectedIds.value.filter(v => v !== id)
    closeDetailIfShowing(id)
    await softRefresh()
  } catch (error) {
    toast.add({ title: getCommissionPayErrorMessage(error), color: 'error' })
  } finally {
    payConfirmLoading.value = false
  }
}

async function confirmDelete() {
  if (!deleteTarget.value) return
  deleteLoading.value = true
  const targetId = deleteTarget.value.id
  try {
    await $fetch(`/api/reports/commissions/${targetId}`, { method: 'DELETE', body: { reason: deleteReason.value.trim() } })
    toast.add({ title: 'Comissão excluída', color: 'success' })
    deleteTarget.value = null
    deleteReason.value = ''
    selectedIds.value = selectedIds.value.filter(v => v !== targetId)
    closeDetailIfShowing(targetId)
    await refreshListSafe()
  } catch (error) {
    toast.add({ title: deleteErrorMessage(error, 'Erro ao excluir comissão'), color: 'error' })
  } finally {
    deleteLoading.value = false
  }
}

function deleteErrorMessage(error: unknown, fallback: string) {
  const e = error as { data?: { statusMessage?: string, message?: string } } | null
  return e?.data?.statusMessage || e?.data?.message || fallback
}

function setDeleteTarget(row: CommissionReportItem) {
  deleteReason.value = ''
  deleteTarget.value = {
    id: row.id,
    employeeName: row.employee_name,
    amount: row.amount,
    referenceDate: row.reference_date,
    orderNumber: row.order_number ?? null,
    status: row.status
  }
}

async function handleBulkDelete() {
  bulkDeleteLoading.value = true
  const idsToDelete = [...selectedIds.value]
  try {
    const res = await $fetch<{ data?: unknown }>(
      '/api/reports/commissions/bulk-delete',
      { method: 'POST', body: { registroIds: idsToDelete, reason: bulkDeleteReason.value.trim() } }
    )
    const summary = summarizeCommissionBulkResult('delete', res?.data, idsToDelete)
    bulkDeleteOpen.value = false
    bulkDeleteReason.value = ''
    selectedIds.value = nextCommissionSelection(selectedIds.value, summary)
    if (summary.severity === 'success') {
      toast.add({ title: summary.okCount === 1 ? '1 comissão excluída' : `${summary.okCount} comissões excluídas`, color: 'success' })
    } else {
      bulkResultSummary.value = summary
      resultOpen.value = true
    }
    await refreshListSafe()
  } catch (error) {
    toast.add({ title: deleteErrorMessage(error, 'Erro ao excluir comissões'), color: 'error' })
  } finally {
    bulkDeleteLoading.value = false
  }
}

// Export
async function exportReport(format: 'csv' | 'pdf') {
  // A exportação da Visão 2 fica no próprio CommissionsCompletionView (filtros próprios); aqui é só a Visão 1.
  if (view.value === 'completion') return
  exporting.value = format
  try {
    const res = await $fetch<{ success: boolean, data: { fileName: string, contentType: string, base64: string } }>(
      '/api/reports/export-commissions',
      {
        method: 'POST',
        body: {
          format,
          view: view.value,
          dateField: effectiveDateField.value,
          dateFrom: dateFrom.value,
          dateTo: dateTo.value,
          employeeIds: selectedEmployees.value.length ? selectedEmployees.value : undefined,
          status: commissionStatus.value.length ? commissionStatus.value : undefined,
          recordType: recordType.value.length ? recordType.value : undefined,
          orderStatusFilters: effectiveOrderStatus.value.length ? effectiveOrderStatus.value : undefined,
          paymentStatusFilters: effectiveOrderPayment.value.length ? effectiveOrderPayment.value : undefined,
          paymentMethods: effectiveOrderMethod.value.length ? effectiveOrderMethod.value : undefined,
          searchTerm: effectiveSearch.value || undefined,
          sortBy: sortBy.value,
          sortOrder: sortOrder.value
        }
      }
    )
    if (res.data?.base64) {
      const bstr = atob(res.data.base64)
      const bytes = new Uint8Array(bstr.length)
      for (let i = 0; i < bstr.length; i++) bytes[i] = bstr.charCodeAt(i)!
      const blob = new Blob([bytes], { type: res.data.contentType })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = res.data.fileName
      a.click()
      URL.revokeObjectURL(url)
    }
  } catch {
    toast.add({ title: 'Erro ao exportar relatório', color: 'error' })
  } finally {
    exporting.value = null
  }
}
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <AppPageHeader title="Relatório de Comissões" />
    </template>

    <template #body>
      <div class="space-y-4">
        <div>
          <UTabs
            v-model="view"
            :items="viewItems"
            :content="false"
            variant="link"
            class="min-w-0 flex-1"
          />
        </div>

        <ReportsCommissionsCompletionView v-if="view === 'completion'" />

        <template v-else>
          <ReportsCommissionsFilters
            v-model:date-from="dateFrom"
            v-model:date-to="dateTo"
            v-model:selected-employees="selectedEmployees"
            v-model:commission-status="commissionStatus"
            v-model:record-type="recordType"
            v-model:date-field="customDateField"
            v-model:order-status="customOrderStatus"
            v-model:order-payment-status="customOrderPayment"
            v-model:order-payment-method="customOrderMethod"
            :advanced="isCustom"
            :employees="employees"
          />

          <ReportsCommissionsStats
            :summary="summary"
            :by-employee="charts.byEmployee"
            :pending-filter-active="pendingOnlyActive"
            @toggle-pending-filter="togglePendingOnly"
          />

          <ReportsCommissionsCharts
            :by-employee="charts.byEmployee"
            :status-distribution="charts.statusDistribution"
          />

          <div
            v-if="hasSelection"
            class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm"
          >
            <span class="font-medium text-highlighted">
              {{ selectedSummary.count }} {{ selectedSummary.count === 1 ? 'selecionada' : 'selecionadas' }}
            </span>
            <span class="text-muted">Total: <span class="font-semibold text-highlighted">{{ formatCurrency(selectedSummary.total) }}</span></span>
            <span class="text-muted">A pagar (pendentes): <span class="font-semibold text-warning">{{ formatCurrency(selectedSummary.pending) }}</span></span>
            <span v-if="selectedSummary.loadedCount !== selectedSummary.count" class="text-xs text-muted">
              (soma das {{ selectedSummary.loadedCount }} linhas carregadas)
            </span>
            <UButton
              label="Limpar seleção"
              color="neutral"
              variant="link"
              size="xs"
              class="ml-auto"
              @click="selectedIds = []"
            />
          </div>

          <AppDataTableInfinite
            v-model:sorting="sorting"
            v-model:search-term="customSearch"
            :show-search="isCustom"
            :columns="columns"
            :data="accumulatedItems as unknown as Record<string, unknown>[]"
            :loading="isLoading"
            :loading-more="isLoadingMore"
            :has-more="hasMore"
            :total="totalFromServer"
            empty-icon="i-lucide-badge-percent"
            empty-title="Nenhuma comissão encontrada"
            :empty-description="isCustom ? 'Nenhuma comissão encontrada com os filtros escolhidos.' : 'Não há comissões registradas para o período selecionado.'"
            @load-more="loadMore"
          >
            <template #toolbar-right>
              <UButton
                v-if="canUpdate"
                label="Pagar"
                color="success"
                icon="i-lucide-credit-card"
                size="sm"
                :disabled="!hasPendingSelection"
                @click="openBulkPay"
              />
              <UButton
                v-if="canDelete"
                label="Excluir"
                color="error"
                icon="i-lucide-trash-2"
                size="sm"
                :disabled="!hasSelection"
                @click="bulkDeleteOpen = true"
              />
              <UTooltip v-if="canExport" text="Exportar relatório">
                <UDropdownMenu
                  :items="exportItems"
                  :content="{ align: 'end' }"
                  :ui="{ content: 'min-w-44' }"
                >
                  <UButton
                    icon="i-lucide-download"
                    color="neutral"
                    variant="outline"
                    size="sm"
                    square
                    :loading="exporting !== null"
                  />
                </UDropdownMenu>
              </UTooltip>
            </template>

            <!-- Select all header -->
            <template #select-header>
              <UCheckbox
                :model-value="allSelected"
                :disabled="accumulatedItems.length === 0"
                @update:model-value="toggleSelectAll"
              />
            </template>

            <!-- Select row cell -->
            <template #select-cell="{ row }">
              <UCheckbox
                :model-value="selectedIds.includes(rowItem(row).id)"
                @update:model-value="toggleSelectRow(rowItem(row).id)"
              />
            </template>

            <template #order_number-cell="{ row }">
              <div class="flex items-center gap-2">
                <UTooltip :text="rowItem(row).employee_name">
                  <div
                    class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10"
                    :aria-label="rowItem(row).employee_name"
                  >
                    <span class="text-xs font-bold text-primary">
                      {{ getInitials(rowItem(row).employee_name ?? '') }}
                    </span>
                  </div>
                </UTooltip>
                <div class="flex flex-col leading-tight">
                  <span v-if="rowItem(row).order_number" class="font-mono text-sm text-muted">
                    #{{ rowItem(row).order_number }}
                  </span>
                  <span v-else class="text-muted">—</span>
                  <span
                    v-if="orderDateShown(rowItem(row))"
                    class="text-xs text-muted"
                    title="Data de conclusão da OS (entrada, se ainda não concluída)"
                  >
                    {{ formatDate(orderDateShown(rowItem(row)) || '') }}
                  </span>
                </div>
              </div>
            </template>

            <template #due_date-cell="{ row }">
              <span
                :title="rowItem(row).due_date_is_stored === false ? 'Sem vigência gravada; mostrando a data de referência' : undefined"
                :class="rowItem(row).due_date_is_stored === false ? 'cursor-help underline decoration-dotted decoration-muted underline-offset-4' : ''"
              >
                {{ formatDate(rowItem(row).due_date || rowItem(row).reference_date) }}
              </span>
            </template>

            <template #payment_date-cell="{ row }">
              {{ formatPaymentDate(rowItem(row).payment_date) }}
            </template>

            <template #order_status_col-cell="{ row }">
              <ReportsCommissionsOrderStatusChips
                :status="rowItem(row).order_status"
                :payment-status="rowItem(row).order_payment_status"
              />
            </template>

            <template #amount-cell="{ row }">
              <span class="font-bold text-success">{{ formatCurrency(rowItem(row).amount) }}</span>
            </template>

            <template #status_col-cell="{ row }">
              <CommissionStatusChip :status="rowItem(row).status" />
            </template>

            <template #actions-cell="{ row }">
              <div class="flex items-center justify-end gap-1">
                <UTooltip v-if="canUpdate && rowItem(row).status === 'pending'" text="Marcar como pago">
                  <UButton
                    icon="i-lucide-circle-check"
                    color="success"
                    variant="ghost"
                    size="xs"
                    @click="payCommission(rowItem(row).id)"
                  />
                </UTooltip>
                <!-- Reserva o espaço do botão Pagar nas linhas sem ele, para Detalhes ficar alinhado entre as linhas. -->
                <span v-else-if="canUpdate" class="size-6 shrink-0" aria-hidden="true" />
                <UTooltip v-if="canEditDueDate(rowItem(row))" text="Editar vigência">
                  <UButton
                    icon="i-lucide-pencil"
                    aria-label="Editar vigência"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    @click="dueDateTarget = rowItem(row)"
                  />
                </UTooltip>
                <UTooltip text="Ver detalhes">
                  <UButton
                    icon="i-lucide-eye"
                    aria-label="Ver detalhes"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    @click="openDetail(rowItem(row))"
                  />
                </UTooltip>
                <UTooltip v-if="canDelete" text="Excluir comissão">
                  <UButton
                    icon="i-lucide-trash-2"
                    color="error"
                    variant="ghost"
                    size="xs"
                    @click="setDeleteTarget(rowItem(row))"
                  />
                </UTooltip>
              </div>
            </template>
          </AppDataTableInfinite>
        </template>
      </div>
    </template>
  </UDashboardPanel>

  <CommissionDueDateModal
    v-model:open="dueDateOpen"
    :commission-id="dueDateTarget?.id ?? ''"
    :due-date="dueDateTarget?.due_date_is_stored === false ? null : dueDateTarget?.due_date"
    :reference-date="dueDateTarget?.reference_date"
    @saved="onListDueDateSaved"
  />

  <ReportsCommissionsDetailSlideover
    :open="detailOpen"
    :loading="detailLoading"
    :data="detailData"
    :error="detailError"
    :can-update="canUpdate"
    :can-delete="canDelete"
    :action-loading="payConfirmLoading || deleteLoading"
    @update:open="value => { if (value) detailOpen = true; else closeDetail() }"
    @pay="payFromDetail"
    @delete="deleteFromDetail"
    @open-detail="id => openDetail({ id })"
    @due-date-saved="onDueDateSaved"
    @retry="detailRequestedId && openDetail({ id: detailRequestedId })"
  />

  <!-- Bulk pay modal -->
  <ReportsCommissionsBulkPayModal
    v-model:open="bulkPayOpen"
    :items="bulkPayItems"
    :total="bulkPayTotal"
    :accounts="bankAccounts"
    :loading="bulkPayLoading"
    @confirm="handleBulkPay"
  />

  <!-- Resultado do lote (pagar/excluir) -->
  <CommissionsBulkResultModal
    v-model:open="resultOpen"
    :summary="bulkResultSummary"
    :labels="bulkResultLabels"
  />

  <!-- Single pay confirm modal (old commissions) -->
  <ReportsCommissionsPayConfirmModal
    v-model:open="payConfirmOpen"
    :target="payConfirmTarget"
    :accounts="bankAccounts"
    :loading="payConfirmLoading"
    @confirm="confirmPayFromModal"
  />

  <!-- Delete confirm modal -->
  <AppConfirmModal
    :open="deleteTarget !== null"
    title="Excluir comissão"
    confirm-label="Excluir"
    confirm-color="error"
    :loading="deleteLoading"
    :confirm-disabled="deleteTarget?.status === 'paid' && !deleteReason.trim()"
    @update:open="v => !v && (deleteTarget = null)"
    @confirm="confirmDelete"
  >
    <template #description>
      <div class="space-y-3">
        <p class="text-sm text-muted">
          Esta ação não pode ser desfeita.
        </p>
        <div class="rounded-lg bg-elevated p-3 space-y-1.5 text-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted">Funcionário</span>
            <span class="font-medium text-highlighted">{{ deleteTarget?.employeeName }}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted">Referência</span>
            <span class="font-medium">{{ deleteTarget ? formatDate(deleteTarget.referenceDate) : '—' }}</span>
          </div>
          <div v-if="deleteTarget?.orderNumber" class="flex items-center justify-between gap-2">
            <span class="text-muted">OS</span>
            <span class="font-mono font-medium">#{{ deleteTarget.orderNumber }}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted">Valor</span>
            <span class="font-bold text-error">{{ deleteTarget ? formatCurrency(deleteTarget.amount) : '—' }}</span>
          </div>
        </div>
        <UFormField
          v-if="deleteTarget?.status === 'paid'"
          label="Motivo da exclusão"
          required
          help="Esta comissão já foi paga: o pagamento será estornado (o valor volta ao saldo da conta)."
        >
          <UTextarea
            v-model="deleteReason"
            :rows="3"
            :maxlength="500"
            class="w-full"
            placeholder="Ex.: pagamento em duplicidade"
          />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>

  <!-- Bulk delete confirm modal -->
  <AppConfirmModal
    :open="bulkDeleteOpen"
    title="Excluir comissões selecionadas"
    confirm-label="Excluir tudo"
    confirm-color="error"
    :loading="bulkDeleteLoading"
    :confirm-disabled="bulkDeleteHasPaid && !bulkDeleteReason.trim()"
    @update:open="v => !v && (bulkDeleteOpen = false)"
    @confirm="handleBulkDelete"
  >
    <template #description>
      <div class="space-y-2">
        <p class="text-sm text-muted">
          Esta ação não pode ser desfeita.
        </p>
        <p class="text-sm font-medium text-highlighted">
          {{ selectedIds.length }} comissão{{ selectedIds.length !== 1 ? 'ões' : '' }} serão excluídas.
        </p>
        <UFormField
          v-if="bulkDeleteHasPaid"
          label="Motivo da exclusão"
          required
          help="A seleção tem comissões já pagas: os pagamentos serão estornados (o valor volta ao saldo da conta)."
        >
          <UTextarea
            v-model="bulkDeleteReason"
            :rows="3"
            :maxlength="500"
            class="w-full"
            placeholder="Ex.: pagamento em duplicidade"
          />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>
</template>
