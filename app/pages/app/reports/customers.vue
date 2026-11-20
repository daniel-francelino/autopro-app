<script setup lang="ts">
import { ActionCode } from '~/constants/action-codes'
import type { SortingState } from '@tanstack/vue-table'
import type { CustomerDetailData } from '~/components/reports/customers/CustomersDetailSlideover.vue'

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.REPORTS_CUSTOMERS
})
useSeoMeta({ title: 'Relatório de Clientes' })

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server
  ? useRequestHeaders(['cookie'])
  : undefined
const toast = useToast()
const workshop = useWorkshopPermissions()
const canExport = computed(() => workshop.can(ActionCode.REPORTS_CUSTOMERS))

type CustomersFocus = 'pending' | 'inactive' | 'new' | 'top10' | ''
const INACTIVE_DAYS = 90

const { dateFrom, dateTo, orderStatusFilters, paymentStatusFilters } = useReportDateRange()
const search = useReportQueryParam('q', '')
const debouncedSearch = refDebounced(search, 400)
const pageSize = 20

// Card selecionado = recorte da tabela (um por vez; não altera os cards). Não persiste entre visitas.
const focusParam = useReportQueryParam<string>('focus', '', { persist: false })
const focus = computed<CustomersFocus>({
  get: () => (['pending', 'inactive', 'new', 'top10'].includes(focusParam.value) ? focusParam.value as CustomersFocus : ''),
  set: (value) => {
    focusParam.value = value
  }
})

// Rolagem infinita: acumula as páginas e reinicia quando algum filtro muda.
const page = ref(1)
const accumulatedItems = ref<Array<Record<string, unknown>>>([])
const totalFromServer = ref(0)

// Sorting
const sortByParam = useReportQueryParam<string>('sortBy', 'totalSpent')
const sortOrderParam = useReportQueryParam<string>('sortOrder', 'desc')
const sorting = computed<SortingState>({
  get: () => [{ id: sortByParam.value, desc: sortOrderParam.value !== 'asc' }],
  set: (val) => {
    sortByParam.value = val[0]?.id ?? 'totalSpent'
    sortOrderParam.value = val[0]?.desc === false ? 'asc' : 'desc'
  }
})
const sortBy = computed(() => sortByParam.value)
const sortOrder = computed(() => sortOrderParam.value)

watch(
  [dateFrom, dateTo, debouncedSearch, orderStatusFilters, paymentStatusFilters, sortBy, sortOrder, focus],
  () => {
    accumulatedItems.value = []
    page.value = 1
  }
)

const isDetailOpen = ref(false)
const detailLoading = ref(false)
const detailData = ref<CustomerDetailData | null>(null)

const { data, status } = await useAsyncData(
  () => `report-customers-${dateFrom.value}-${dateTo.value}-${page.value}-${debouncedSearch.value}-${orderStatusFilters.value.join(',')}-${paymentStatusFilters.value.join(',')}-${sortBy.value}-${sortOrder.value}-${focus.value}`,
  () =>
    requestFetch<{ data: unknown }>('/api/reports/customers', {
      headers: requestHeaders,
      query: {
        dateFrom: dateFrom.value,
        dateTo: dateTo.value,
        page: page.value,
        pageSize,
        searchTerm: debouncedSearch.value || undefined,
        orderStatusFilters: orderStatusFilters.value.length ? orderStatusFilters.value : undefined,
        paymentStatusFilters: paymentStatusFilters.value.length ? paymentStatusFilters.value : undefined,
        sortBy: sortBy.value,
        sortOrder: sortOrder.value,
        focus: focus.value || undefined
      }
    }),
  {
    watch: [dateFrom, dateTo, page, debouncedSearch, orderStatusFilters, paymentStatusFilters, sortBy, sortOrder, focus]
  }
)

const summary = computed(
  () => (data.value as { data?: { summary?: Record<string, unknown> } })?.data?.summary ?? {}
)
const previousSummary = computed(
  () => (data.value as { data?: { previousSummary?: Record<string, unknown> | null } })?.data?.previousSummary ?? null
)

watch(data, (newData) => {
  const payload = (newData as { data?: { items?: Array<Record<string, unknown>>, pagination?: { totalItems: number } } } | null)?.data
  const newItems = payload?.items ?? []
  totalFromServer.value = payload?.pagination?.totalItems ?? 0
  accumulatedItems.value = page.value === 1 ? newItems : [...accumulatedItems.value, ...newItems]
}, { immediate: true })

const hasMore = computed(() => accumulatedItems.value.length < totalFromServer.value)
const loadingMore = computed(() => status.value === 'pending' && page.value > 1)

function loadMore() {
  if (hasMore.value && status.value !== 'pending') {
    page.value++
  }
}

const exporting = ref<'csv' | 'pdf' | null>(null)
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

// Exporta a lista completa (sem paginação) com os mesmos filtros, busca, ordenação e card selecionado.
async function exportReport(format: 'csv' | 'pdf') {
  exporting.value = format
  try {
    const response = await $fetch<{ success: boolean, data: { fileName: string, contentType: string, base64: string } }>(
      '/api/reports/export-customers',
      {
        method: 'POST',
        body: {
          format,
          dateFrom: dateFrom.value,
          dateTo: dateTo.value,
          searchTerm: debouncedSearch.value || undefined,
          orderStatusFilters: orderStatusFilters.value.length ? orderStatusFilters.value : undefined,
          paymentStatusFilters: paymentStatusFilters.value.length ? paymentStatusFilters.value : undefined,
          sortBy: sortBy.value,
          sortOrder: sortOrder.value,
          focus: focus.value || undefined
        }
      }
    )

    if (response.data?.base64) {
      const binaryString = atob(response.data.base64)
      const bytes = new Uint8Array(binaryString.length)
      for (let index = 0; index < binaryString.length; index++) bytes[index] = binaryString.charCodeAt(index)
      const blob = new Blob([bytes], { type: response.data.contentType })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = response.data.fileName
      anchor.click()
      URL.revokeObjectURL(url)
    }
  } catch {
    toast.add({ title: 'Erro ao exportar relatório', color: 'error' })
  } finally {
    exporting.value = null
  }
}

// Detalhe = histórico completo do cliente (o servidor ignora período e filtros da lista).
async function openDetail(clientId: string) {
  isDetailOpen.value = true
  detailLoading.value = true
  detailData.value = null
  try {
    const res = await $fetch<{ data: { selectedCustomerDetail: CustomerDetailData } }>(
      '/api/reports/customers',
      {
        query: {
          selectedClientId: clientId,
          skipList: 'true'
        }
      }
    )
    detailData.value = res.data?.selectedCustomerDetail ?? null
  } catch {
    toast.add({ title: 'Erro ao carregar detalhes do cliente', color: 'error' })
    isDetailOpen.value = false
  } finally {
    detailLoading.value = false
  }
}

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  })
}

function formatDate(v: string) {
  if (!v) return '—'
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}

const emptyDescription = computed(() => {
  if (focus.value === 'inactive') return `Nenhum cliente está há ${INACTIVE_DAYS}+ dias sem retorno.`
  if (focus.value === 'pending') return 'Nenhum cliente com valor em aberto no período.'
  if (focus.value === 'new') return 'Nenhum cliente novo no período.'
  if (focus.value === 'top10') return 'Não há clientes com receita no período.'
  return 'Não há clientes com movimentação no período selecionado.'
})

const columns = [
  { accessorKey: 'name', header: 'Cliente' },
  { accessorKey: 'totalSpent', header: 'Receita total' },
  { accessorKey: 'estimatedRevenue', header: 'Receita estimada' },
  { accessorKey: 'totalPaid', header: 'Total pago' },
  { accessorKey: 'totalPending', header: 'Em aberto' },
  { accessorKey: 'totalOrders', header: 'OS' },
  { accessorKey: 'averageTicket', header: 'Ticket médio' },
  { accessorKey: 'lastVisit', header: 'Última visita' },
  { id: 'actions', header: '', enableSorting: false }
]
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <AppPageHeader title="Relatório de Clientes" />
    </template>

    <template #body>
      <div class="space-y-4 p-4">
        <ReportsCustomersFilters
          v-model:date-from="dateFrom"
          v-model:date-to="dateTo"
          v-model:search-term="search"
          v-model:order-status-filters="orderStatusFilters"
          v-model:payment-status-filters="paymentStatusFilters"
        />

        <ReportsCustomersSummary
          v-model:focus="focus"
          :summary="summary"
          :previous-summary="previousSummary"
          :inactive-days="INACTIVE_DAYS"
        />

        <AppDataTableInfinite
          v-model:sorting="sorting"
          :columns="columns"
          :data="accumulatedItems"
          :loading="status === 'pending' && page === 1"
          :loading-more="loadingMore"
          :has-more="hasMore"
          :total="totalFromServer"
          empty-icon="i-lucide-users"
          empty-title="Nenhum cliente encontrado"
          :empty-description="emptyDescription"
          @load-more="loadMore"
        >
          <template #toolbar-right>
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

          <template #name-cell="{ row }">
            <div class="flex items-center gap-2">
              <span class="font-medium text-highlighted">{{ row.original.name }}</span>
              <UBadge
                v-if="row.original.segment === 'new'"
                label="Novo"
                color="info"
                variant="subtle"
                size="xs"
              />
            </div>
          </template>
          <template #totalSpent-cell="{ row }">
            <span class="font-medium">{{ formatCurrency(row.original.totalSpent as number) }}</span>
          </template>
          <template #estimatedRevenue-cell="{ row }">
            <span class="text-warning">{{ formatCurrency((row.original.estimatedRevenue as number) ?? 0) }}</span>
          </template>
          <template #totalPaid-cell="{ row }">
            {{ formatCurrency(row.original.totalPaid as number) }}
          </template>
          <template #totalPending-cell="{ row }">
            <span :class="Number(row.original.totalPending) > 0 ? 'font-medium text-warning' : 'text-muted'">
              {{ formatCurrency((row.original.totalPending as number) ?? 0) }}
            </span>
          </template>
          <template #averageTicket-cell="{ row }">
            {{ formatCurrency((row.original.averageTicket as number) ?? 0) }}
          </template>
          <template #lastVisit-cell="{ row }">
            <div class="flex flex-wrap items-center gap-2">
              <span>{{ formatDate(row.original.lastVisit as string) }}</span>
              <UBadge
                v-if="row.original.isInactive"
                :label="`${row.original.daysSinceLastVisit} dias sem retorno`"
                color="error"
                variant="subtle"
                size="xs"
              />
            </div>
          </template>
          <template #actions-cell="{ row }">
            <UButton
              icon="i-lucide-eye"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="openDetail(row.original.id as string)"
            />
          </template>
        </AppDataTableInfinite>
      </div>

      <ReportsCustomersDetailSlideover
        :open="isDetailOpen"
        :loading="detailLoading"
        :data="detailData"
        @update:open="isDetailOpen = $event"
      />
    </template>
  </UDashboardPanel>
</template>
