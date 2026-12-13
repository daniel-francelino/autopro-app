<script setup lang="ts">
import type { BadgeColor } from '~/types/ui'
import { orderStatusColor, orderStatusIcon } from '~/utils/report-debtors'
import { PAYMENT_STATUS_COLOR, PAYMENT_STATUS_ICON, PAYMENT_STATUS_LABEL } from '~/utils/service-orders'
/**
 * Report content for a single employee inside one accordion item on the
 * Employees report page. Mounted lazily by ReportsEmployeesAccordion (only
 * once its item is expanded for the first time), so the fetch below only
 * ever runs for employees the user actually opened — not for every employee
 * selected in the filter.
 */

type ViewMode = 'orders' | 'commissions' | 'items'

interface EmployeeOrderRow {
  id: string
  number: string
  entryDate: string | null
  clientName: string
  status: string | null
  paymentStatus: 'paid' | 'pending' | 'partial' | 'cancelled' | null
  baseDate: string | null
  responsibleCount: number
  responsibles?: Array<{ id: string, name: string }>
  totalAmount: number
  totalCostAmount: number
  employeeCommission: number
  otherEmployeesCommission: number
  netAmount: number
}

interface EmployeeCommissionRow {
  id: string
  referenceDate: string | null
  dueDate?: string | null
  dueDateIsStored?: boolean
  paymentDate?: string | null
  description: string | null
  orderId: string | null
  orderNumber: string | null
  orderStatus: string | null
  orderPaymentStatus: 'paid' | 'pending' | 'partial' | 'cancelled' | null
  amount: number
  status: 'paid' | 'pending' | 'cancelled'
  recordType: string | null
}

interface EmployeeItemRow {
  id: string
  orderId: string
  orderNumber: string
  date: string | null
  itemDescription: string
  categoryName: string
  quantity: number
  totalValue: number
  totalCost: number
  commissionCost: number
  otherEmployeesCommissionCost: number
  profit: number
}

interface EmployeeReportSummary {
  grossSales: number
  osExpenses: number
  totalCommissions: number
  otherEmployeesCommissions: number
  netSales: number
  netAfterCommission: number
  paidCommissions: number
  pendingCommissions: number
  orderCount: number
  averageTicket: number
  unlaunched?: { total: number, orders: number, releasableNow: number, awaitingReceipt: number } | null
  unlaunchedUnavailable?: boolean
}

interface EmployeeReportResponse {
  data?: {
    summary?: EmployeeReportSummary | null
    ordersView?: EmployeeOrderRow[]
    commissionsView?: EmployeeCommissionRow[]
    itemsView?: EmployeeItemRow[]
  }
}

const props = defineProps<{
  employeeId: string
  employeeName: string
  dateFrom?: string
  dateTo?: string
  orderStatusFilters: string[]
  paymentStatusFilters: string[]
  paymentMethods: string[]
  commissionStatus: string[]
  viewMode: 'completed' | 'custom'
}>()

const toast = useToast()

const summary = ref<EmployeeReportSummary | null>(null)
const ordersView = ref<EmployeeOrderRow[]>([])
const commissionsView = ref<EmployeeCommissionRow[]>([])
const itemsView = ref<EmployeeItemRow[]>([])
const isLoading = ref(false)
const loadError = ref<string | null>(null)

// Só a última requisição vale: uma resposta antiga (filtro mudou no meio) é cancelada e ignorada.
let currentRequest: AbortController | null = null
let requestSeq = 0

function errorMessageFrom(err: unknown) {
  const e = err as { statusCode?: number, data?: { statusMessage?: string }, statusMessage?: string } | null
  if (e?.statusCode === 400) {
    const detail = e.data?.statusMessage || e.statusMessage
    return detail ? `Período ou filtros inválidos: ${detail}` : 'Período ou filtros inválidos. Revise os filtros.'
  }
  return 'Não foi possível carregar o relatório deste funcionário.'
}

async function loadReport() {
  currentRequest?.abort()
  const controller = new AbortController()
  currentRequest = controller
  const seq = ++requestSeq
  isLoading.value = true
  loadError.value = null
  try {
    const res = await $fetch<EmployeeReportResponse>('/api/reports/employees', {
      signal: controller.signal,
      query: {
        dateFrom: props.dateFrom,
        dateTo: props.dateTo,
        employeeId: props.employeeId,
        viewMode: props.viewMode,
        orderStatusFilters: props.orderStatusFilters.length ? props.orderStatusFilters : undefined,
        paymentStatusFilters: props.paymentStatusFilters.length ? props.paymentStatusFilters : undefined,
        paymentMethods: props.paymentMethods.length ? props.paymentMethods : undefined,
        commissionStatus: props.commissionStatus.length ? props.commissionStatus : undefined
      }
    })
    if (seq !== requestSeq) return
    summary.value = res.data?.summary ?? null
    ordersView.value = res.data?.ordersView ?? []
    commissionsView.value = res.data?.commissionsView ?? []
    itemsView.value = res.data?.itemsView ?? []
  } catch (err) {
    if (seq !== requestSeq) return
    summary.value = null
    ordersView.value = []
    commissionsView.value = []
    itemsView.value = []
    loadError.value = errorMessageFrom(err)
  } finally {
    if (seq === requestSeq) isLoading.value = false
  }
}

onBeforeUnmount(() => currentRequest?.abort())

onMounted(loadReport)

// Refetch only for panels that are already mounted (i.e. the accordion item
// has been opened before) — collapsed-and-never-opened items skip filter
// changes entirely since they haven't mounted yet.
watch(
  [
    () => props.dateFrom, () => props.dateTo, () => props.orderStatusFilters,
    () => props.paymentStatusFilters, () => props.paymentMethods,
    () => props.commissionStatus, () => props.viewMode
  ],
  loadReport,
  { deep: true }
)

const view = ref<ViewMode>('orders')

const activeData = computed<Record<string, unknown>[]>(() => {
  if (view.value === 'commissions') return commissionsView.value as unknown as Record<string, unknown>[]
  if (view.value === 'items') return itemsView.value as unknown as Record<string, unknown>[]
  return ordersView.value as unknown as Record<string, unknown>[]
})

const viewItems = [
  { label: 'OS trabalhadas', value: 'orders' as const, icon: 'i-lucide-clipboard-list' },
  { label: 'Comissões', value: 'commissions' as const, icon: 'i-lucide-hand-coins' },
  { label: 'Itens vendidos', value: 'items' as const, icon: 'i-lucide-package-search' }
]

// Every column gets a view-prefixed `id` (Vue disallows two <template #slot>
// blocks with the same slot name in one element, even guarded by different
// v-if branches, so the 3 views can't share slot names like "orderNumber").
// Data-base das linhas: conclusão em "Por OS concluída"; entrada em "Personalizado".
const baseDateHeader = computed(() => props.viewMode === 'custom' ? 'Entrada' : 'Conclusão')

// Colunas compactas: dados relacionados dividem a célula (duas linhas) e o cabeçalho traz os dois nomes ("A / B").
const columnsByView = computed<Record<ViewMode, { accessorKey?: string, id: string, header: string, enableSorting?: boolean, meta?: { class?: { th?: string } } }[]>>(() => ({
  orders: [
    { id: 'o_number', accessorKey: 'baseDate', header: `OS / ${baseDateHeader.value}` },
    { id: 'o_clientName', accessorKey: 'clientName', header: 'Cliente' },
    { id: 'o_status', header: 'Status / Pagamento', meta: { class: { th: 'text-left' } } },
    { id: 'o_totalAmount', accessorKey: 'totalAmount', header: 'Venda bruta (itens)' },
    { id: 'o_totalCostAmount', accessorKey: 'totalCostAmount', header: 'Despesas' },
    { id: 'o_employeeCommission', accessorKey: 'employeeCommission', header: 'Comissão' },
    { id: 'o_netAmount', accessorKey: 'netAmount', header: 'Ganho líquido' },
    { id: 'actions', header: '', enableSorting: false }
  ],
  commissions: [
    { id: 'c_dueDate', accessorKey: 'dueDate', header: 'Vigência' },
    { id: 'c_orderNumber', accessorKey: 'orderNumber', header: 'OS' },
    { id: 'c_orderStatus', header: 'Status OS / Pagamento', meta: { class: { th: 'text-left' } } },
    { id: 'c_amount', accessorKey: 'amount', header: 'Valor' },
    { id: 'c_status', header: 'Status comissão' },
    { id: 'actions', header: '', enableSorting: false }
  ],
  items: [
    { id: 'i_orderNumber', accessorKey: 'date', header: `OS / ${baseDateHeader.value}` },
    { id: 'i_itemDescription', accessorKey: 'itemDescription', header: 'Item / Categoria' },
    { id: 'i_quantity', accessorKey: 'quantity', header: 'Qtd' },
    { id: 'i_totalValue', accessorKey: 'totalValue', header: 'Valor' },
    { id: 'i_totalCost', accessorKey: 'totalCost', header: 'Custo' },
    { id: 'i_commissionCost', accessorKey: 'commissionCost', header: 'Comissão' },
    { id: 'i_profit', accessorKey: 'profit', header: 'Ganho líquido' },
    { id: 'actions', header: '', enableSorting: false }
  ]
}))

const columns = computed(() => columnsByView.value[view.value])

const emptyStateByView: Record<ViewMode, { icon: string, title: string, description: string }> = {
  orders: { icon: 'i-lucide-clipboard-list', title: 'Nenhuma OS encontrada', description: 'Não há ordens de serviço para esse funcionário no período selecionado.' },
  commissions: { icon: 'i-lucide-hand-coins', title: 'Nenhuma comissão encontrada', description: 'Não há comissões registradas para esse funcionário no período selecionado.' },
  items: { icon: 'i-lucide-package-search', title: 'Nenhum item encontrado', description: 'Não há itens vendidos por esse funcionário no período selecionado.' }
}
const emptyState = computed(() => emptyStateByView[view.value])

// Status maps (mesmo padrão do card de OS: ícone + cor + px-2.5 py-1)
const orderStatusLabelMap: Record<string, string> = {
  open: 'Aberta', in_progress: 'Em andamento', waiting_for_part: 'Aguard. peça',
  completed: 'Concluída', invoiced: 'Faturada', delivered: 'Entregue', estimate: 'Orçamento', cancelled: 'Cancelada'
}
const paymentStatusColorMap: Record<string, BadgeColor> = { ...PAYMENT_STATUS_COLOR, cancelled: 'error' }
const paymentStatusLabelMap: Record<string, string> = { ...PAYMENT_STATUS_LABEL, cancelled: 'Cancelado' }
const paymentStatusIconMap: Record<string, string> = { ...PAYMENT_STATUS_ICON, cancelled: 'i-lucide-x-circle' }
const commissionStatusColorMap: Record<string, BadgeColor> = { pending: 'warning', paid: 'success', cancelled: 'error' }
const commissionStatusLabelMap: Record<string, string> = { pending: 'Pendente', paid: 'Pago', cancelled: 'Cancelado' }
const commissionStatusIconMap: Record<string, string> = { pending: 'i-lucide-clock', paid: 'i-lucide-circle-check', cancelled: 'i-lucide-x-circle' }

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(v: string | null) {
  if (!v) return '—'
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}

function orderRow(row: { original: unknown }): EmployeeOrderRow {
  return row.original as EmployeeOrderRow
}
function commissionRow(row: { original: unknown }): EmployeeCommissionRow {
  return row.original as EmployeeCommissionRow
}
function itemRow(row: { original: unknown }): EmployeeItemRow {
  return row.original as EmployeeItemRow
}
function openOrderId(row: { original: unknown }): string | null {
  if (view.value === 'orders') return orderRow(row).id || null
  if (view.value === 'commissions') return commissionRow(row).orderId || null
  return itemRow(row).orderId || null
}

// Export
const exporting = ref<'csv' | 'pdf' | null>(null)

const exportItems = computed(() => [[
  {
    label: 'Exportar CSV',
    icon: 'i-lucide-file-spreadsheet',
    disabled: exporting.value !== null || activeData.value.length === 0,
    onSelect: () => exportReport('csv')
  },
  {
    label: 'Exportar PDF',
    icon: 'i-lucide-file-text',
    disabled: exporting.value !== null || activeData.value.length === 0,
    onSelect: () => exportReport('pdf')
  }
]])

async function exportReport(format: 'csv' | 'pdf') {
  exporting.value = format
  try {
    const res = await $fetch<{ success: boolean, data: { fileName: string, contentType: string, base64: string } }>(
      '/api/reports/export-employees',
      {
        method: 'POST',
        body: {
          format,
          view: view.value,
          dateFrom: props.dateFrom,
          dateTo: props.dateTo,
          employeeId: props.employeeId,
          viewMode: props.viewMode,
          orderStatusFilters: props.orderStatusFilters.length ? props.orderStatusFilters : undefined,
          paymentStatusFilters: props.paymentStatusFilters.length ? props.paymentStatusFilters : undefined,
          paymentMethods: props.paymentMethods.length ? props.paymentMethods : undefined,
          commissionStatus: props.commissionStatus.length ? props.commissionStatus : undefined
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
  <div class="space-y-4">
    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Erro ao carregar"
      :description="loadError"
      :actions="[{ label: 'Tentar novamente', icon: 'i-lucide-refresh-cw', color: 'neutral', variant: 'outline', onClick: () => loadReport() }]"
    />

    <template v-else>
      <ReportsEmployeesStats :summary="summary" :loading="isLoading && !summary" :view-mode="viewMode" />

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 max-w-full overflow-x-auto overflow-y-hidden">
          <UTabs
            v-model="view"
            :items="viewItems"
            :content="false"
            variant="link"
            class="w-auto"
          />
        </div>

        <UTooltip :text="`Exportar relatório de ${employeeName}`">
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
              aria-label="Exportar relatório"
              :loading="exporting !== null"
              :disabled="loadError !== null"
            />
          </UDropdownMenu>
        </UTooltip>
      </div>

      <AppDataTableInfinite
        :key="view"
        class="rounded-lg! border-0! shadow-none!"
        :columns="columns"
        :data="activeData"
        :loading="isLoading"
        :has-more="false"
        :total="activeData.length"
        :empty-icon="emptyState.icon"
        :empty-title="emptyState.title"
        :empty-description="emptyState.description"
      >
        <!-- Abrir a OS em nova aba (coluna de ações compartilhada pelas 3 views) -->
        <template #actions-cell="{ row }">
          <UTooltip v-if="openOrderId(row)" text="Abrir OS">
            <UButton
              :to="`/app/service-orders/${openOrderId(row)}`"
              target="_blank"
              icon="i-lucide-external-link"
              aria-label="Abrir OS"
              color="neutral"
              variant="ghost"
              size="xs"
            />
          </UTooltip>
        </template>
        <!-- OS trabalhadas -->
        <template #o_number-cell="{ row }">
          <div class="leading-tight">
            <p class="flex items-center gap-1.5 whitespace-nowrap">
              <span class="font-mono text-sm text-muted">#{{ orderRow(row).number }}</span>
              <span v-if="(orderRow(row).responsibles?.length ?? 0) > 1" class="flex -space-x-1.5">
                <UTooltip
                  v-for="responsible in orderRow(row).responsibles"
                  :key="responsible.id"
                  :text="responsible.name"
                >
                  <UAvatar :alt="responsible.name" size="2xs" class="ring-2 ring-default" />
                </UTooltip>
              </span>
            </p>
            <p class="text-xs text-muted">
              {{ formatDate(orderRow(row).baseDate) }}
            </p>
          </div>
        </template>
        <template #o_status-cell="{ row }">
          <div class="flex flex-nowrap items-center gap-1 whitespace-nowrap">
            <UBadge
              v-if="orderRow(row).status"
              :color="orderStatusColor(orderRow(row).status || '')"
              :leading-icon="orderStatusIcon(orderRow(row).status || '')"
              variant="subtle"
              :label="orderStatusLabelMap[orderRow(row).status || ''] ?? String(orderRow(row).status)"
              size="sm"
              class="px-2.5 py-1"
            />
            <UBadge
              v-if="orderRow(row).paymentStatus"
              :color="paymentStatusColorMap[orderRow(row).paymentStatus || ''] ?? 'neutral'"
              :leading-icon="paymentStatusIconMap[orderRow(row).paymentStatus || ''] ?? 'i-lucide-credit-card'"
              variant="subtle"
              :label="paymentStatusLabelMap[orderRow(row).paymentStatus || ''] ?? String(orderRow(row).paymentStatus)"
              size="sm"
              class="px-2.5 py-1"
            />
            <span v-if="!orderRow(row).status && !orderRow(row).paymentStatus" class="text-sm text-muted">—</span>
          </div>
        </template>
        <template #o_totalAmount-cell="{ row }">
          {{ formatCurrency(orderRow(row).totalAmount) }}
        </template>
        <template #o_totalCostAmount-cell="{ row }">
          <span class="text-error">{{ formatCurrency(orderRow(row).totalCostAmount) }}</span>
        </template>
        <template #o_employeeCommission-cell="{ row }">
          <span class="text-warning">{{ formatCurrency(orderRow(row).employeeCommission) }}</span>
        </template>
        <template #o_netAmount-cell="{ row }">
          <span class="font-bold" :class="orderRow(row).netAmount >= 0 ? 'text-success' : 'text-error'">
            {{ formatCurrency(orderRow(row).netAmount) }}
          </span>
        </template>

        <!-- Comissões -->
        <template #c_dueDate-cell="{ row }">
          <span
            :title="commissionRow(row).dueDateIsStored === false ? 'Sem vigência gravada; mostrando a data de referência' : undefined"
            :class="commissionRow(row).dueDateIsStored === false ? 'cursor-help underline decoration-dotted decoration-muted underline-offset-4' : ''"
          >
            {{ formatDate(commissionRow(row).dueDate || commissionRow(row).referenceDate) }}
          </span>
        </template>
        <template #c_orderNumber-cell="{ row }">
          <div class="min-w-0 leading-tight">
            <p v-if="commissionRow(row).orderNumber" class="font-mono text-sm text-muted">
              #{{ commissionRow(row).orderNumber }}
            </p>
            <!-- Sem OS (lançamento avulso): a descrição é a única identificação da linha. -->
            <p v-else class="max-w-64 truncate text-sm text-muted" :title="commissionRow(row).description || undefined">
              {{ commissionRow(row).description || '—' }}
            </p>
          </div>
        </template>
        <template #c_orderStatus-cell="{ row }">
          <div class="flex flex-nowrap items-center gap-1 whitespace-nowrap">
            <UBadge
              v-if="commissionRow(row).orderStatus"
              :color="orderStatusColor(commissionRow(row).orderStatus || '')"
              :leading-icon="orderStatusIcon(commissionRow(row).orderStatus || '')"
              variant="subtle"
              :label="orderStatusLabelMap[commissionRow(row).orderStatus || ''] ?? String(commissionRow(row).orderStatus)"
              size="sm"
              class="px-2.5 py-1"
            />
            <UBadge
              v-if="commissionRow(row).orderPaymentStatus"
              :color="paymentStatusColorMap[commissionRow(row).orderPaymentStatus || ''] ?? 'neutral'"
              :leading-icon="paymentStatusIconMap[commissionRow(row).orderPaymentStatus || ''] ?? 'i-lucide-credit-card'"
              variant="subtle"
              :label="paymentStatusLabelMap[commissionRow(row).orderPaymentStatus || ''] ?? String(commissionRow(row).orderPaymentStatus)"
              size="sm"
              class="px-2.5 py-1"
            />
            <span v-if="!commissionRow(row).orderStatus && !commissionRow(row).orderPaymentStatus" class="text-sm text-muted">—</span>
          </div>
        </template>
        <template #c_amount-cell="{ row }">
          <span class="font-bold text-success">{{ formatCurrency(commissionRow(row).amount) }}</span>
        </template>
        <template #c_status-cell="{ row }">
          <div class="flex justify-center">
            <UBadge
              :color="commissionStatusColorMap[commissionRow(row).status] ?? 'neutral'"
              :leading-icon="commissionStatusIconMap[commissionRow(row).status] ?? 'i-lucide-circle-dot'"
              variant="subtle"
              :label="commissionStatusLabelMap[commissionRow(row).status] ?? String(commissionRow(row).status)"
              size="sm"
              class="px-2.5 py-1"
            />
          </div>
        </template>

        <!-- Itens vendidos -->
        <template #i_orderNumber-cell="{ row }">
          <div class="leading-tight">
            <p class="font-mono text-sm text-muted">
              #{{ itemRow(row).orderNumber }}
            </p>
            <p class="text-xs text-muted">
              {{ formatDate(itemRow(row).date) }}
            </p>
          </div>
        </template>
        <template #i_itemDescription-cell="{ row }">
          <div class="min-w-0 space-y-1 leading-tight">
            <p class="truncate">
              {{ itemRow(row).itemDescription }}
            </p>
            <UBadge
              v-if="itemRow(row).categoryName"
              color="neutral"
              variant="subtle"
              size="sm"
              :label="itemRow(row).categoryName"
              class="max-w-full px-2.5 py-1"
            />
          </div>
        </template>
        <template #i_totalValue-cell="{ row }">
          {{ formatCurrency(itemRow(row).totalValue) }}
        </template>
        <template #i_totalCost-cell="{ row }">
          <span class="text-error">{{ formatCurrency(itemRow(row).totalCost) }}</span>
        </template>
        <template #i_commissionCost-cell="{ row }">
          <span class="text-warning">{{ formatCurrency(itemRow(row).commissionCost) }}</span>
        </template>
        <template #i_profit-cell="{ row }">
          <span class="font-bold" :class="itemRow(row).profit >= 0 ? 'text-success' : 'text-error'">
            {{ formatCurrency(itemRow(row).profit) }}
          </span>
        </template>
      </AppDataTableInfinite>
    </template>
  </div>
</template>
