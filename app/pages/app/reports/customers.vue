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

const { dateFrom, dateTo, orderStatusFilters, paymentStatusFilters } = useReportDateRange()
const search = useReportQueryParam('q', '')
const debouncedSearch = refDebounced(search, 400)
const page = useReportQueryParam('page', 1)
const pageSize = 20
// Filtros de lista (não alteram os cards do resumo). 'true' = ligado; não persistem entre visitas.
const onlyPendingParam = useReportQueryParam<string>('pending', '', { persist: false })
const onlyInactiveParam = useReportQueryParam<string>('inactive', '', { persist: false })
const onlyPending = computed(() => onlyPendingParam.value === 'true')
const onlyInactive = computed(() => onlyInactiveParam.value === 'true')
const INACTIVE_DAYS = 90
watch(debouncedSearch, () => { page.value = 1 })
watch([onlyPending, onlyInactive], () => { page.value = 1 })

function togglePending() {
  onlyPendingParam.value = onlyPending.value ? '' : 'true'
}
function toggleInactive() {
  onlyInactiveParam.value = onlyInactive.value ? '' : 'true'
}

// Sorting
const sortByParam = useReportQueryParam<string>('sortBy', 'totalSpent')
const sortOrderParam = useReportQueryParam<string>('sortOrder', 'desc')
const sorting = computed<SortingState>({
  get: () => [{ id: sortByParam.value, desc: sortOrderParam.value !== 'asc' }],
  set: (val) => {
    sortByParam.value = val[0]?.id ?? 'totalSpent'
    sortOrderParam.value = val[0]?.desc === false ? 'asc' : 'desc'
    page.value = 1
  }
})
const sortBy = computed(() => sortByParam.value)
const sortOrder = computed(() => sortOrderParam.value)

const isDetailOpen = ref(false)
const detailLoading = ref(false)
const detailData = ref<CustomerDetailData | null>(null)
const toast = useToast()

const { data, status } = await useAsyncData(
  () => `report-customers-${dateFrom.value}-${dateTo.value}-${page.value}-${debouncedSearch.value}-${orderStatusFilters.value.join(',')}-${paymentStatusFilters.value.join(',')}-${sortBy.value}-${sortOrder.value}-${onlyPending.value}-${onlyInactive.value}`,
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
        onlyPending: onlyPending.value ? 'true' : undefined,
        onlyInactive: onlyInactive.value ? 'true' : undefined
      }
    }),
  {
    watch: [dateFrom, dateTo, page, debouncedSearch, orderStatusFilters, paymentStatusFilters, sortBy, sortOrder, onlyPending, onlyInactive]
  }
)

const items = computed(
  () => (data.value as { data?: { items?: unknown[] } })?.data?.items ?? []
)
const summary = computed(
  () => (data.value as { data?: { summary?: Record<string, number> } })?.data?.summary ?? {}
)
const previousSummary = computed(
  () => (data.value as { data?: { previousSummary?: Record<string, unknown> | null } })?.data?.previousSummary ?? null
)

const exporting = ref<'csv' | 'pdf' | null>(null)
const exportItems = computed(() => [[
  { label: 'Exportar CSV', icon: 'i-lucide-file-spreadsheet', disabled: exporting.value !== null, onSelect: () => exportReport('csv') },
  { label: 'Exportar PDF', icon: 'i-lucide-file-text', disabled: exporting.value !== null, onSelect: () => exportReport('pdf') }
]])

// Exporta a lista completa (sem paginação) com os mesmos filtros, busca e ordenação da tela.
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
          onlyPending: onlyPending.value,
          onlyInactive: onlyInactive.value
        }
      }
    )
    if (response.data?.base64) {
      const binaryString = atob(response.data.base64)
      const bytes = new Uint8Array(binaryString.length)
      for (let index = 0; index < binaryString.length; index++) bytes[index] = binaryString.charCodeAt(index)
      const url = URL.createObjectURL(new Blob([bytes], { type: response.data.contentType }))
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
const pagination = computed(
  () => (data.value as { data?: { pagination?: { totalItems: number } } })?.data?.pagination ?? null
)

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
          skipList: 'true',
          dateFrom: dateFrom.value,
          dateTo: dateTo.value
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

const columns = [
  { accessorKey: 'name', header: 'Cliente' },
  { accessorKey: 'totalSpent', header: 'Receita total' },
  { accessorKey: 'estimatedRevenue', header: 'Receita estimada' },
  { accessorKey: 'totalPaid', header: 'Total pago' },
  { accessorKey: 'totalPending', header: 'Em aberto' },
  { accessorKey: 'totalOrders', header: 'OS' },
  { accessorKey: 'averageTicket', header: 'Ticket médio' },
  { accessorKey: 'lastVisit', header: 'Última visita' },
  { id: 'actions', header: '' }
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
          v-model:order-status-filters="orderStatusFilters"
          v-model:payment-status-filters="paymentStatusFilters"
        />

        <ReportsCustomersSummary
          :summary="summary"
          :previous-summary="previousSummary"
          :inactive-days="INACTIVE_DAYS"
          :inactive-active="onlyInactive"
          @toggle-inactive="toggleInactive"
        />

        <div class="flex flex-wrap items-center gap-2">
          <UButton
            icon="i-lucide-clock"
            size="sm"
            :color="onlyPending ? 'warning' : 'neutral'"
            :variant="onlyPending ? 'soft' : 'outline'"
            :aria-pressed="onlyPending ? 'true' : 'false'"
            label="Só com valor em aberto"
            @click="togglePending"
          />
          <UButton
            icon="i-lucide-user-x"
            size="sm"
            :color="onlyInactive ? 'error' : 'neutral'"
            :variant="onlyInactive ? 'soft' : 'outline'"
            :aria-pressed="onlyInactive ? 'true' : 'false'"
            :label="`Em risco (${INACTIVE_DAYS}+ dias sem visita)`"
            @click="toggleInactive"
          />
          <UDropdownMenu :items="exportItems">
            <UButton
              icon="i-lucide-download"
              size="sm"
              color="neutral"
              variant="outline"
              label="Exportar"
              :loading="exporting !== null"
            />
          </UDropdownMenu>
          <p v-if="onlyInactive" class="text-xs text-muted">
            Mostrando o histórico completo de clientes sem OS concluída há {{ INACTIVE_DAYS }}+ dias (ignora o período).
          </p>
        </div>

        <AppDataTable
          v-model:page="page"
          v-model:sorting="sorting"
          v-model:search-term="search"
          :columns="columns"
          :data="items as Record<string, unknown>[]"
          :loading="status === 'pending'"
          :page-size="pageSize"
          :total="pagination?.totalItems ?? items.length"
          :show-page-size-selector="false"
          show-search
          search-placeholder="Buscar cliente..."
          empty-icon="i-lucide-users"
          empty-title="Nenhum cliente encontrado"
          :empty-description="onlyInactive ? `Nenhum cliente está há ${INACTIVE_DAYS}+ dias sem visita.` : onlyPending ? 'Nenhum cliente com valor em aberto no período.' : 'Não há clientes com movimentação no período selecionado.'"
          @search-change="page = 1"
        >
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
          <template #name-cell="{ row }">
            <div class="flex items-center gap-2">
              <span class="font-medium text-highlighted">{{ row.original.name }}</span>
              <UBadge v-if="row.original.segment === 'new'" label="Novo" color="info" variant="subtle" size="xs" />
            </div>
          </template>
          <template #lastVisit-cell="{ row }">
            <div class="flex flex-wrap items-center gap-2">
              <span>{{ formatDate(row.original.lastVisit as string) }}</span>
              <UBadge
                v-if="row.original.isInactive"
                :label="`${row.original.daysSinceLastVisit} dias sem visita`"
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
        </AppDataTable>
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
