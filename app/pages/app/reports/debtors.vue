<script setup lang="ts">
import { ActionCode } from '~/constants/action-codes'
import type { RowSelectionState, SortingState } from '@tanstack/vue-table'
import type { DebtorDetailData, DebtorPendingItem } from '~/components/reports/debtors/DebtorsDetailSlideover.vue'
import { useMediaQuery } from '@vueuse/core'
import {
  debtorStatusColor,
  debtorStatusIcon,
  formatDaysOverdue,
  formatDebtorStatusLabel,
  formatOrderStatusLabel,
  formatPaymentMethodLabel,
  orderStatusColor,
  orderStatusIcon,
  paymentMethodColor,
  paymentMethodIcon
} from '~/utils/report-debtors'

interface DebtorClient {
  id?: string
  name?: string | null
  phone?: string | null
  email?: string | null
}

type DebtorReportItem = {
  clientId: string
  clientName: string
  phone: string | null
  email: string | null
  totalOwed: number
  pendingItems: DebtorPendingItem[]
  daysOverdue: number
  earliestDue: string | null
  status: string
  overdueAmount?: number
  client?: DebtorClient | null
}

type DebtorOrderRow = {
  rowId: string
  orderId: string | null
  orderNumber: string | null
  clientId: string
  clientName: string
  phone: string | null
  email: string | null
  totalOwed: number
  pendingItems: DebtorPendingItem[]
  daysOverdue: number
  earliestDue: string | null
  status: string
  overdueAmount?: number
}

interface DebtorsTotals {
  total?: number
  overdue?: number
  current?: number
  cancelled?: number
}

interface DebtorsSummaryData {
  overdueByAge?: Record<'d1_30' | 'd31_60' | 'd61_90' | 'd90plus', { amount: number, count: number }>
  topDebtor?: { clientId: string, clientName: string, totalOwed: number, overdueAmount: number } | null
  oldestOverdueDays?: number
  byKind?: Record<'launched' | 'notLaunched' | 'planResidual', { amount: number, count: number, overdue: number, current: number }>
  received?: { amount: number, count: number, orders: number }
}

interface DebtorsPagination {
  totalItems?: number
}

interface DebtorsFilters {
  availableClients?: Array<{ value: string, label: string }>
}

interface DebtorsReportResponse {
  data?: {
    debtorsReport?: {
      filters?: DebtorsFilters
      items?: DebtorReportItem[]
      orderItems?: DebtorOrderRow[]
      totals?: DebtorsTotals
      summary?: DebtorsSummaryData
      counts?: { clients?: number, orders?: number }
      pagination?: DebtorsPagination | null
      sort?: { sortBy?: string, sortOrder?: string }
    }
  }
}

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.REPORTS_DEBTORS
})
useSeoMeta({ title: 'Relatório de Devedores' })

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

const { dateFrom: orderDateFrom, dateTo: orderDateTo, paymentMethodFilters, clientIds } = useReportDateRange()
const search = useReportQueryParam('q', '')
const debouncedSearch = refDebounced(search, 400)
const pageSize = 20
const viewMode = useReportQueryParam('debtorsView', 'orders' as 'clients' | 'orders' | 'custom')

// Por pagamento: vencimento, sem período por padrão (dívida antiga continua aparecendo). Por OS: conclusão da OS, com o período padrão dos relatórios.
const debtorFrom = useReportQueryParam('debtorFrom', '')
const debtorTo = useReportQueryParam('debtorTo', '')
// Personalizado: vencimento com período próprio (padrão vazio = sem corte), independente de "Por pagamento".
const customFrom = useReportQueryParam('customFrom', '')
const customTo = useReportQueryParam('customTo', '')
// Status da OS livre, só da aba Personalizado (chave própria para não vazar o 'orderStatus' de outros relatórios).
const customOrderStatus = useReportQueryParam('debtorOrderStatus', [] as string[])
const dateFrom = computed<string | undefined>({
  get: () => (viewMode.value === 'orders' ? orderDateFrom.value : viewMode.value === 'custom' ? customFrom.value : debtorFrom.value) || undefined,
  set: (v) => {
    const target = viewMode.value === 'orders' ? orderDateFrom : viewMode.value === 'custom' ? customFrom : debtorFrom
    target.value = v ?? ''
  }
})
const dateTo = computed<string | undefined>({
  get: () => (viewMode.value === 'orders' ? orderDateTo.value : viewMode.value === 'custom' ? customTo.value : debtorTo.value) || undefined,
  set: (v) => {
    const target = viewMode.value === 'orders' ? orderDateTo : viewMode.value === 'custom' ? customTo : debtorTo
    target.value = v ?? ''
  }
})

const page = ref(1)
const accumulatedItems = ref<Array<DebtorReportItem | DebtorOrderRow>>([])
const totalFromServer = ref(0)
const statusFilters = useReportQueryParam('debtorStatus', [] as string[])
// Foco vindo dos cards de resumo: '' | d1_30 | d31_60 | over60 | oldest.
const focus = useReportQueryParam('debtorFocus', '')
const detailOpen = ref(false)
const detailData = ref<DebtorDetailData | null>(null)

const rowSelection = ref<RowSelectionState>({})
function getRowId(row: Record<string, unknown>) {
  return String(viewMode.value === 'clients' ? row.clientId : row.rowId)
}

// Personalizado: árvore por cliente (linha-pai = cliente; filhas = itens pendentes). Mesmo padrão de CommissionsCompletionView.
type CustomRow = DebtorReportItem & {
  rowId: string
  rowKind: 'client' | 'item'
  expanded: boolean
  isLast: boolean
  item?: DebtorPendingItem
}
const expandedClients = ref(new Set<string>())
function toggleClient(clientId: string) {
  const next = new Set(expandedClients.value)
  if (!next.delete(clientId)) next.add(clientId)
  expandedClients.value = next
}
const customClients = computed(() => (viewMode.value === 'custom' ? accumulatedItems.value as DebtorReportItem[] : []))
const allExpanded = computed(() => customClients.value.length > 0 && customClients.value.every(c => expandedClients.value.has(c.clientId)))
function toggleAll() {
  expandedClients.value = allExpanded.value ? new Set() : new Set(customClients.value.map(c => c.clientId))
}
const customRows = computed<CustomRow[]>(() => {
  const out: CustomRow[] = []
  for (const c of customClients.value) {
    const expanded = expandedClients.value.has(c.clientId)
    out.push({ ...c, rowId: `c:${c.clientId}`, rowKind: 'client', expanded, isLast: false })
    if (!expanded) continue
    const items = [...c.pendingItems].sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')))
    items.forEach((item, i) => {
      out.push({ ...c, rowId: `c:${c.clientId}:${item.type}:${item.id}:${i}`, rowKind: 'item', expanded: false, isLast: i === items.length - 1, item })
    })
  }
  return out
})
const tableData = computed(() => (viewMode.value === 'custom' ? customRows.value : accumulatedItems.value) as unknown as Record<string, unknown>[])
function cr(row: { original: unknown }) {
  return row.original as CustomRow
}
const isItemRow = (row: { original: unknown }) => cr(row).rowKind === 'item'
const selectedIds = computed(() =>
  Object.entries(rowSelection.value).filter(([, v]) => v).map(([id]) => id)
)
const selectedCount = computed(() => selectedIds.value.length)
const selectedEntries = computed(() =>
  accumulatedItems.value.filter(item => selectedIds.value.includes(getRowId(item as Record<string, unknown>)))
)
const selectionSummary = computed(() => {
  let total = 0
  let overdue = 0
  let current = 0
  for (const item of selectedEntries.value) {
    const owed = Number(item.totalOwed || 0)
    total += owed
    if (item.status === 'overdue') overdue += owed
    else current += owed
  }
  return { total, overdue, current }
})

const sortByParam = useReportQueryParam<string>('sortBy', 'earliestDue')
const sortOrderParam = useReportQueryParam<string>('sortOrder', 'asc')
const sorting = computed<SortingState>({
  get: () => [{ id: sortByParam.value, desc: sortOrderParam.value !== 'asc' }],
  set: (val) => {
    sortByParam.value = val[0]?.id ?? 'earliestDue'
    sortOrderParam.value = val[0]?.desc === false ? 'asc' : 'desc'
    accumulatedItems.value = []
    page.value = 1
  }
})

const sortByMap: Record<string, string> = {
  clientName: 'client_name',
  totalOwed: 'total_owed',
  daysOverdue: 'days_overdue',
  overdueAmount: 'overdue_amount',
  earliestDue: 'earliest_due',
  status_col: 'status',
  orderNumber: 'order_number'
}

const sortBy = computed(() => sortByMap[sortByParam.value] ?? 'earliest_due')
const sortOrder = computed(() => sortOrderParam.value)

watch([dateFrom, dateTo, focus, debouncedSearch, clientIds, statusFilters, paymentMethodFilters, customOrderStatus, viewMode, sortBy, sortOrder], () => {
  accumulatedItems.value = []
  page.value = 1
  rowSelection.value = {}
  expandedClients.value = new Set()
})

// O foco dos cards (ex.: "Em atraso") não vale entre abas: evita um filtro oculto ao trocar de aba.
watch(viewMode, () => {
  focus.value = ''
})

// "Por pagamento" só usa período e clientes; status/forma valem em "Por conclusão da OS" e "Personalizado";
// o status da OS só no "Personalizado". Valores de uma aba não são enviados às outras.
const orderFilters = computed(() => {
  const withExtra = viewMode.value === 'orders' || viewMode.value === 'custom'
  return {
    statusFilters: withExtra ? statusFilters.value : [] as string[],
    paymentMethodFilters: withExtra ? paymentMethodFilters.value : [] as string[],
    orderStatusFilters: viewMode.value === 'custom' ? customOrderStatus.value : [] as string[]
  }
})

const queryKey = computed(() =>
  `report-debtors-${viewMode.value}-${page.value}-${debouncedSearch.value}-${dateFrom.value}-${dateTo.value}-${clientIds.value.join(',')}-${orderFilters.value.statusFilters.join(',')}-${orderFilters.value.paymentMethodFilters.join(',')}-${orderFilters.value.orderStatusFilters.join(',')}-${sortBy.value}-${sortOrder.value}-${focus.value}`
)

const { data, status, error, refresh } = await useAsyncData(
  () => queryKey.value,
  () => requestFetch<DebtorsReportResponse>('/api/reports/debtors', {
    headers: requestHeaders,
    query: {
      viewMode: viewMode.value,
      page: page.value,
      pageSize,
      searchTerm: debouncedSearch.value || undefined,
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
      clientIds: clientIds.value.length ? clientIds.value : undefined,
      statusFilters: orderFilters.value.statusFilters.length ? orderFilters.value.statusFilters : undefined,
      paymentMethodFilters: orderFilters.value.paymentMethodFilters.length ? orderFilters.value.paymentMethodFilters : undefined,
      orderStatusFilters: orderFilters.value.orderStatusFilters.length ? orderFilters.value.orderStatusFilters : undefined,
      focus: focus.value || undefined,
      sortBy: sortBy.value,
      sortOrder: sortOrder.value
    }
  }),
  { watch: [queryKey] }
)

const report = computed(() => data.value?.data?.debtorsReport)
const totals = computed<DebtorsTotals>(() => report.value?.totals ?? {})
const summary = computed(() => report.value?.summary ?? null)
const counts = computed(() => report.value?.counts ?? { clients: 0, orders: 0 })
const availableClients = computed(() => report.value?.filters?.availableClients ?? [])

const errorMessage = computed(() => {
  const err = error.value as { statusCode?: number, statusMessage?: string, data?: { statusMessage?: string } } | null
  if (!err) return ''
  if (err.statusCode === 400) {
    const detail = err.data?.statusMessage || err.statusMessage
    return detail ? `Período ou filtros inválidos: ${detail}` : 'Período ou filtros inválidos. Revise o vencimento no período.'
  }
  return 'Não foi possível carregar o relatório de devedores.'
})

const hasTagFilters = computed(() =>
  clientIds.value.length > 0
  || Boolean(focus.value)
  || orderFilters.value.statusFilters.length > 0
  || orderFilters.value.paymentMethodFilters.length > 0
  || orderFilters.value.orderStatusFilters.length > 0
)
const hasActiveFilters = computed(() => hasTagFilters.value || Boolean(debouncedSearch.value))

// Só os 4 filtros de tag; período e busca ficam (uma única requisição, pois o watch agrupa).
function clearTagFilters() {
  clientIds.value = []
  focus.value = ''
  if (viewMode.value === 'clients') return
  statusFilters.value = []
  paymentMethodFilters.value = []
  if (viewMode.value === 'custom') customOrderStatus.value = []
}

watch(data, (newData) => {
  const r = newData?.data?.debtorsReport
  const newItems = (viewMode.value === 'orders'
    ? (r?.orderItems ?? [])
    : (r?.items ?? [])) as Array<DebtorReportItem | DebtorOrderRow>
  totalFromServer.value = r?.pagination?.totalItems ?? 0
  if (page.value === 1) {
    accumulatedItems.value = newItems
  } else {
    accumulatedItems.value = [...accumulatedItems.value, ...newItems]
  }
}, { immediate: true })

// Falha na 1a pagina: nao manter itens antigos nem cair no estado "vazio".
watch(error, (err) => {
  if (err && page.value === 1) {
    accumulatedItems.value = []
    totalFromServer.value = 0
  }
})

const hasMore = computed(() => accumulatedItems.value.length < totalFromServer.value)
const loadingMore = computed(() => status.value === 'pending' && page.value > 1)

function loadMore() {
  if (hasMore.value && status.value !== 'pending') {
    page.value++
  }
}

const clientColumns = [
  { accessorKey: 'clientName', header: 'Cliente' },
  { id: 'pending_items', header: 'Parcelas', enableSorting: false },
  { accessorKey: 'earliestDue', header: 'Vencimento mais antigo' },
  { accessorKey: 'totalOwed', header: 'Total em atraso' },
  { accessorKey: 'daysOverdue', header: 'Dias em atraso' },
  { id: 'actions', header: '', enableSorting: false }
]

const customColumns = [
  { accessorKey: 'clientName', header: 'Cliente' },
  { id: 'pending_items', header: 'Itens', enableSorting: false },
  { accessorKey: 'earliestDue', header: 'Vencimento mais antigo' },
  { accessorKey: 'overdueAmount', header: 'Em atraso' },
  { accessorKey: 'totalOwed', header: 'Total devido' },
  { accessorKey: 'daysOverdue', header: 'Dias em atraso' },
  { id: 'actions', header: '', enableSorting: false }
]

const orderColumns = [
  { accessorKey: 'orderNumber', header: 'OS' },
  { accessorKey: 'clientName', header: 'Cliente' },
  { id: 'pending_items', header: 'Itens', enableSorting: false },
  { accessorKey: 'earliestDue', header: 'Vencimento' },
  { accessorKey: 'overdueAmount', header: 'Em atraso' },
  { accessorKey: 'totalOwed', header: 'Total devido' },
  { id: 'status_col', header: 'Status' },
  { accessorKey: 'daysOverdue', header: 'Dias em atraso' },
  { id: 'actions', header: '', enableSorting: false }
]

// Em telas estreitas (360 px) "Itens" sai primeiro (decisao Q7); a contagem continua no detalhe.
const isNarrow = useMediaQuery('(max-width: 639px)')
const columns = computed(() => {
  const base = viewMode.value === 'clients' ? clientColumns : viewMode.value === 'custom' ? customColumns : orderColumns
  return isNarrow.value ? base.filter(c => c.id !== 'pending_items') : base
})

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(v: string | null | undefined) {
  if (!v) return '—'
  const [year, month, day] = v.split('-')
  if (!year || !month || !day) return '—'
  return `${day}/${month}/${year}`
}

function formatPhone(phone: string | null | undefined) {
  if (!phone) return '—'
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 10) return digits.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3')
  if (digits.length === 11) return digits.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3')
  return phone
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '?').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

function openClientDetails(row: DebtorReportItem) {
  detailData.value = {
    mode: 'clients',
    clientId: row.clientId,
    clientName: row.clientName,
    phone: row.phone,
    email: row.email,
    status: row.status,
    daysOverdue: row.daysOverdue,
    totalOwed: row.totalOwed,
    earliestDue: row.earliestDue,
    pendingItems: row.pendingItems
  }
  detailOpen.value = true
}

function openOrderDetails(row: DebtorOrderRow) {
  detailData.value = {
    mode: 'orders',
    clientId: row.clientId,
    clientName: row.clientName,
    phone: row.phone,
    email: row.email,
    status: row.status,
    daysOverdue: row.daysOverdue,
    totalOwed: row.totalOwed,
    earliestDue: row.earliestDue,
    pendingItems: row.pendingItems,
    orderNumber: row.orderNumber,
    orderId: row.orderId
  }
  detailOpen.value = true
}

const viewItems = [
  { label: 'Por conclusão da OS', value: 'orders' as const, icon: 'i-lucide-file-text' },
  { label: 'Por pagamento', value: 'clients' as const, icon: 'i-lucide-credit-card' },
  { label: 'Personalizado', value: 'custom' as const, icon: 'i-lucide-sliders-horizontal' }
]

// Clique nos cards de resumo: filtra a lista (clicar de novo no mesmo card remove o filtro).
function onSummarySelect(key: string) {
  if (key === 'received') return
  if (key === 'total') {
    focus.value = ''
    clientIds.value = []
    return
  }
  if (key === 'topDebtor') {
    const id = summary.value?.topDebtor?.clientId
    if (!id) return
    const same = clientIds.value.length === 1 && clientIds.value[0] === id
    clientIds.value = same ? [] : [id]
    return
  }
  focus.value = focus.value === key ? '' : key
}

function handleOpenDetails(row: DebtorReportItem | DebtorOrderRow) {
  if (viewMode.value !== 'orders') {
    openClientDetails(row as DebtorReportItem)
  } else {
    openOrderDetails(row as DebtorOrderRow)
  }
}
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <AppPageHeader title="Relatório de Devedores" />
    </template>

    <template #body>
      <div class="space-y-4 p-4">
        <UTabs
          v-model="viewMode"
          :items="viewItems"
          :content="false"
          variant="link"
          class="min-w-0"
        />

        <ReportsDebtorsFilters
          v-model:date-from="dateFrom"
          v-model:date-to="dateTo"
          v-model:client-ids="clientIds"
          v-model:status-filters="statusFilters"
          v-model:payment-method-filters="paymentMethodFilters"
          v-model:order-status-filters="customOrderStatus"
          :clients="availableClients"
          :view-mode="viewMode"
        />

        <ReportsDebtorsSummary
          :totals="totals"
          :counts="counts"
          :summary="summary"
          :view-mode="viewMode"
          :active-focus="focus || null"
          :active-client-ids="clientIds"
          :loading="status === 'pending' && page === 1"
          @select="onSummarySelect"
        />

        <AppDataTableInfinite
          v-model:sorting="sorting"
          v-model:search-term="search"
          v-model:row-selection="rowSelection"
          :columns="columns"
          :data="tableData"
          :loading="status === 'pending' && page === 1"
          :loading-more="loadingMore"
          :has-more="hasMore"
          :total="totalFromServer"
          :selectable="viewMode !== 'custom'"
          :get-row-id="getRowId"
          show-search
          search-placeholder="Buscar por nome, telefone ou e-mail..."
          empty-icon="i-lucide-badge-alert"
          :empty-title="hasActiveFilters ? 'Nenhuma pendência encontrada' : 'Nenhum devedor encontrado'"
          :empty-description="hasActiveFilters ? 'Nenhuma pendência para os filtros selecionados.' : 'Não há pendências em aberto.'"
          @load-more="loadMore"
        >
          <template v-if="error" #empty>
            <div class="p-4">
              <UAlert
                color="error"
                variant="subtle"
                icon="i-lucide-circle-alert"
                title="Erro ao carregar"
                :description="errorMessage"
                :actions="[{ label: 'Tentar novamente', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'outline', onClick: () => refresh() }]"
              />
            </div>
          </template>
          <template v-else-if="hasTagFilters" #empty>
            <div class="flex min-h-48 flex-col items-center justify-center gap-3 p-10 text-center">
              <UIcon name="i-lucide-badge-alert" class="size-6 text-primary" />
              <p class="text-sm font-semibold text-highlighted">
                Nenhuma pendência encontrada
              </p>
              <p class="text-sm text-muted">
                Nenhuma pendência para os filtros selecionados.
              </p>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-x"
                label="Limpar filtros"
                @click="clearTagFilters"
              />
            </div>
          </template>

          <template #toolbar-right>
            <div class="flex flex-wrap items-center gap-2">
              <UButton
                v-if="viewMode === 'custom'"
                :icon="allExpanded ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down'"
                :label="allExpanded ? 'Recolher tudo' : 'Expandir tudo'"
                color="neutral"
                variant="outline"
                size="sm"
                :disabled="customClients.length === 0"
                @click="toggleAll"
              />
              <ReportsDebtorsSelectionSummaryPopover
                v-if="selectedCount > 0"
                :count="selectedCount"
                :total="selectionSummary.total"
                :overdue="selectionSummary.overdue"
                :current="selectionSummary.current"
              />
            </div>
          </template>

          <template #clientName-cell="{ row }">
            <div v-if="viewMode === 'custom' && isItemRow(row)" class="relative -my-3.5 flex min-h-12 items-center py-2 pl-9">
              <span
                class="absolute left-3 top-0 border-l border-accented"
                :class="cr(row).isLast ? 'h-1/2 rounded-bl-md' : 'bottom-0'"
                aria-hidden="true"
              />
              <span class="absolute left-3 top-1/2 w-5 border-t border-accented" aria-hidden="true" />
              <div class="flex flex-wrap items-center gap-2 pl-3">
                <span class="font-mono text-sm text-highlighted">#{{ cr(row).item?.orderNumber || '—' }}</span>
                <UBadge
                  :color="cr(row).item?.type === 'installment' ? 'info' : 'neutral'"
                  variant="subtle"
                  :label="cr(row).item?.installmentLabel || (cr(row).item?.type === 'installment' ? 'Parcela' : 'OS')"
                  :leading-icon="cr(row).item?.type === 'installment' ? 'i-lucide-layers' : 'i-lucide-file-text'"
                  size="sm"
                  class="px-2.5 py-1"
                />
                <UBadge
                  v-if="cr(row).item?.orderStatus"
                  :color="orderStatusColor(cr(row).item!.orderStatus!)"
                  variant="subtle"
                  :label="formatOrderStatusLabel(cr(row).item!.orderStatus!)"
                  :leading-icon="orderStatusIcon(cr(row).item!.orderStatus!)"
                  size="sm"
                  class="px-2.5 py-1"
                />
              </div>
            </div>
            <div v-else class="relative flex items-center gap-2" :class="viewMode === 'custom' ? '-my-3.5 py-3.5' : ''">
              <span
                v-if="viewMode === 'custom' && cr(row).expanded"
                class="absolute bottom-0 left-3 top-10 border-l border-accented"
                aria-hidden="true"
              />
              <UButton
                v-if="viewMode === 'custom'"
                :icon="cr(row).expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                :aria-label="cr(row).expanded ? 'Recolher itens' : 'Expandir itens'"
                :aria-expanded="cr(row).expanded"
                color="neutral"
                variant="ghost"
                size="xs"
                square
                @click="toggleClient(cr(row).clientId)"
              />
              <div class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                <span class="text-xs font-bold text-primary">
                  {{ getInitials(String(row.original.clientName ?? '')) }}
                </span>
              </div>
              <div class="min-w-0">
                <p class="truncate font-medium text-highlighted">
                  {{ row.original.clientName }}
                </p>
                <p v-if="row.original.phone || row.original.email" class="truncate text-xs text-muted">
                  {{ row.original.phone ? formatPhone(String(row.original.phone)) : row.original.email }}
                </p>
              </div>
            </div>
          </template>

          <template #orderNumber-cell="{ row }">
            <span class="font-mono text-sm text-highlighted">
              #{{ row.original.orderNumber || '—' }}
            </span>
          </template>

          <template #pending_items-cell="{ row }">
            <UBadge
              v-if="viewMode === 'custom' && isItemRow(row)"
              :color="paymentMethodColor(String(cr(row).item?.paymentMethod || 'no_payment'))"
              variant="subtle"
              :label="formatPaymentMethodLabel(String(cr(row).item?.paymentMethod || 'no_payment'))"
              :leading-icon="paymentMethodIcon(String(cr(row).item?.paymentMethod || 'no_payment'))"
              size="sm"
              class="px-2.5 py-1"
            />
            <span v-else class="tabular-nums">
              {{ (row.original.pendingItems as unknown[] | undefined)?.length ?? 0 }}
            </span>
          </template>

          <template #earliestDue-cell="{ row }">
            <template v-if="viewMode === 'custom' && isItemRow(row)">
              {{ formatDate(cr(row).item?.dueDate) }}
            </template>
            <template v-else>
              {{ formatDate(String(row.original.earliestDue ?? '')) }}
            </template>
          </template>

          <template #overdueAmount-cell="{ row }">
            <UBadge
              v-if="viewMode === 'custom' && isItemRow(row)"
              :color="debtorStatusColor(String(cr(row).item?.status ?? ''))"
              variant="subtle"
              :label="formatDebtorStatusLabel(String(cr(row).item?.status ?? ''))"
              :leading-icon="debtorStatusIcon(String(cr(row).item?.status ?? ''))"
              size="sm"
              class="px-2.5 py-1"
            />
            <span
              v-else-if="Number(row.original.overdueAmount ?? 0) > 0"
              class="font-medium text-error"
            >
              {{ formatCurrency(Number(row.original.overdueAmount)) }}
            </span>
            <span v-else class="text-muted">—</span>
          </template>

          <template #totalOwed-cell="{ row }">
            <span v-if="viewMode === 'custom' && isItemRow(row)" class="tabular-nums">{{ formatCurrency(Number(cr(row).item?.amount ?? 0)) }}</span>
            <span v-else class="font-medium">{{ formatCurrency(Number(row.original.totalOwed ?? 0)) }}</span>
          </template>

          <template #status_col-cell="{ row }">
            <UBadge
              :color="debtorStatusColor(String(row.original.status ?? ''))"
              variant="subtle"
              :label="formatDebtorStatusLabel(String(row.original.status ?? ''))"
              :leading-icon="debtorStatusIcon(String(row.original.status ?? ''))"
              size="sm"
              class="px-2.5 py-1"
            />
          </template>

          <template #daysOverdue-cell="{ row }">
            <span v-if="viewMode === 'custom' && isItemRow(row)" class="tabular-nums text-muted">
              {{ Number(cr(row).item?.daysOverdue ?? 0) > 0 ? formatDaysOverdue(Number(cr(row).item?.daysOverdue)) : '—' }}
            </span>
            <span v-else-if="Number(row.original.daysOverdue ?? 0) > 0" class="tabular-nums text-muted">
              {{ formatDaysOverdue(Number(row.original.daysOverdue)) }}
            </span>
            <span v-else class="text-muted">—</span>
          </template>

          <template #actions-cell="{ row }">
            <UButton
              v-if="!(viewMode === 'custom' && isItemRow(row))"
              icon="i-lucide-eye"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="viewMode !== 'orders' ? `Ver detalhes de ${row.original.clientName}` : `Ver detalhes da OS ${row.original.orderNumber ?? ''} de ${row.original.clientName}`"
              @click="handleOpenDetails(row.original as DebtorReportItem | DebtorOrderRow)"
            />
          </template>
        </AppDataTableInfinite>
      </div>

      <ReportsDebtorsDetailSlideover
        :open="detailOpen"
        :loading="false"
        :data="detailData"
        @update:open="detailOpen = $event"
      />
    </template>
  </UDashboardPanel>
</template>
