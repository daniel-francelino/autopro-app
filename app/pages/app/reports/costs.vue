<script setup lang="ts">
import { ActionCode } from '~/constants/action-codes'
import type { CostCategoryDetailData } from '~/components/reports/costs/CostsCategoryDetailsSlideover.vue'
import { DEFAULT_CATEGORY_COLOR, DEFAULT_CATEGORY_ICON, formatCategoryName } from '~/utils/financial-category-options'

type CategoryRow = {
  categoryKey: string
  category: string
  icon: string
  color: string
  group?: string
  groupLabel?: string
  inResult?: boolean
  amount: number
  paid?: number
  pending?: number
  percentage: number
}

interface CategoryOption {
  id: string
  name: string
  icon: string
  color: string
}

interface EvolutionPoint {
  name: string
  label: string
  paid: number
  pending: number
  outside: number
}

interface CostsSummary {
  totalCosts?: number
  paid?: { amount: number, count: number }
  pending?: { amount: number, count: number }
  outsideResult?: { amount: number, count: number }
  paidWithoutPaymentDate?: number
}

interface ExpenseGroupRow {
  group: string
  label: string
  inResult: boolean
  count: number
  amount: number
}

interface CostsReportResponse {
  data?: {
    costsReport?: {
      availableCategories?: CategoryOption[]
      expensesByGroup?: { paid?: ExpenseGroupRow[], pending?: ExpenseGroupRow[] }
      summary?: CostsSummary
      charts?: {
        categories?: CategoryRow[]
        evolution?: EvolutionPoint[]
      }
    }
    costsCategoryDetails?: CostCategoryDetailData | null
  }
}

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.REPORTS_COSTS
})
useSeoMeta({ title: 'Relatório de Custos' })

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined
const toast = useToast()

const { dateFrom, dateTo } = useReportDateRange()
const search = useReportQueryParam('q', '')
const debouncedSearch = refDebounced(search, 400)
const selectedCategories = useReportQueryParam('categories', [] as string[])
const statusFilters = useReportQueryParam('status', [] as string[])
const detailOpen = ref(false)
const detailLoading = ref(false)
const detailData = ref<CostCategoryDetailData | null>(null)
const selectedCategory = ref('')

// Ordenação das categorias (a lista é pequena: o servidor devolve todas, sem paginação).
const sortByParam = useReportQueryParam<string>('sortBy', 'amount')
const sortOrderParam = useReportQueryParam<string>('sortOrder', 'desc')
const SORT_OPTIONS = [
  { label: 'Maior valor total', value: 'amount:desc' },
  { label: 'Menor valor total', value: 'amount:asc' },
  { label: 'Maior valor pago', value: 'paid:desc' },
  { label: 'Maior valor a pagar', value: 'pending:desc' },
  { label: 'Nome (A a Z)', value: 'category:asc' }
]
const sortKey = computed<string>({
  get: () => {
    const current = `${sortByParam.value}:${sortOrderParam.value}`
    return SORT_OPTIONS.some(o => o.value === current) ? current : 'amount:desc'
  },
  set: (val) => {
    const [by, order] = val.split(':')
    sortByParam.value = by ?? 'amount'
    sortOrderParam.value = order ?? 'desc'
  }
})

const queryKey = computed(() =>
  `report-costs-${dateFrom.value}-${dateTo.value}-${debouncedSearch.value}-${selectedCategories.value.join(',')}-${statusFilters.value.join(',')}-${sortByParam.value}-${sortOrderParam.value}`
)

const { data, status } = await useAsyncData(
  () => queryKey.value,
  () => requestFetch<CostsReportResponse>('/api/reports/costs-profit', {
    headers: requestHeaders,
    query: {
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
      categoryIds: selectedCategories.value.length ? selectedCategories.value : undefined,
      status: statusFilters.value.length ? statusFilters.value : undefined,
      searchTerm: debouncedSearch.value || undefined,
      sortBy: sortByParam.value,
      sortOrder: sortOrderParam.value,
      page: 1,
      pageSize: 100
    }
  }),
  { watch: [queryKey] }
)

const costsReport = computed(() => data.value?.data?.costsReport)
const summary = computed<CostsSummary>(() => costsReport.value?.summary ?? {})
const categories = computed<CategoryRow[]>(() => costsReport.value?.charts?.categories ?? [])
const evolution = computed<EvolutionPoint[]>(() => costsReport.value?.charts?.evolution ?? [])
const availableCategories = computed<CategoryOption[]>(() => costsReport.value?.availableCategories ?? [])
const paidGroups = computed<ExpenseGroupRow[]>(() => costsReport.value?.expensesByGroup?.paid ?? [])
const pendingGroups = computed<ExpenseGroupRow[]>(() => costsReport.value?.expensesByGroup?.pending ?? [])

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatPercent(v: number | string) {
  return `${parseFloat(String(v || 0)).toFixed(1)}%`
}

// Barra do card: quanto do total da categoria já foi pago e quanto ainda falta pagar.
function paidShare(row: CategoryRow) {
  return row.amount > 0 ? Math.min(100, ((row.paid ?? 0) / row.amount) * 100) : 0
}
function pendingShare(row: CategoryRow) {
  return row.amount > 0 ? Math.min(100 - paidShare(row), ((row.pending ?? 0) / row.amount) * 100) : 0
}

async function loadCategoryDetails() {
  if (!selectedCategory.value) return

  detailLoading.value = true
  try {
    const res = await $fetch<CostsReportResponse>('/api/reports/costs-profit', {
      query: {
        dateFrom: dateFrom.value,
        dateTo: dateTo.value,
        categoryIds: selectedCategories.value.length ? selectedCategories.value : undefined,
        status: statusFilters.value.length ? statusFilters.value : undefined,
        searchTerm: debouncedSearch.value || undefined,
        includeCategoryDetails: 'true',
        selectedCategory: selectedCategory.value
      }
    })
    detailData.value = res.data?.costsCategoryDetails ?? null
  } catch {
    toast.add({ title: 'Erro ao carregar detalhes da categoria', color: 'error' })
    detailOpen.value = false
  } finally {
    detailLoading.value = false
  }
}

async function openCategoryDetails(categoryKey: string) {
  selectedCategory.value = categoryKey
  detailData.value = null
  detailOpen.value = true
  await loadCategoryDetails()
}

watch([dateFrom, dateTo, debouncedSearch, selectedCategories, statusFilters], async () => {
  if (detailOpen.value && selectedCategory.value) {
    await loadCategoryDetails()
  }
})
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <AppPageHeader title="Relatório de Custos" />
    </template>

    <template #body>
      <div class="space-y-4 p-4">
        <ReportsCostsFilters
          v-model:date-from="dateFrom"
          v-model:date-to="dateTo"
          v-model:selected-categories="selectedCategories"
          v-model:status-filters="statusFilters"
          :categories="availableCategories"
        />

        <ReportsCostsSummary
          :summary="summary"
          :paid-groups="paidGroups"
          :pending-groups="pendingGroups"
        />

        <ReportsCostsCharts
          :categories="categories"
          :evolution="evolution"
        />

        <section class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-layers" class="size-4 text-muted" />
              <h2 class="text-sm font-semibold text-highlighted">
                Categorias
              </h2>
              <span class="text-xs text-muted">
                {{ categories.length }} {{ categories.length === 1 ? 'categoria' : 'categorias' }}
              </span>
            </div>
            <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <UInput
                v-model="search"
                icon="i-lucide-search"
                placeholder="Buscar categoria ou descrição..."
                class="w-full sm:w-72"
              />
              <USelect
                v-model="sortKey"
                :items="SORT_OPTIONS"
                value-key="value"
                class="w-full sm:w-52"
              />
            </div>
          </div>

          <div v-if="status === 'pending' && !categories.length" class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <USkeleton v-for="i in 6" :key="i" class="h-36 rounded-xl" />
          </div>

          <div v-else-if="!categories.length" class="rounded-xl border border-default p-10 text-center">
            <UIcon name="i-lucide-wallet-cards" class="mx-auto mb-3 size-8 text-muted" />
            <p class="text-sm font-semibold text-highlighted">
              Nenhum custo encontrado
            </p>
            <p class="mt-1 text-sm text-muted">
              Não há categorias de custo para o período e filtros selecionados.
            </p>
          </div>

          <div v-else class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <button
              v-for="row in categories"
              :key="row.categoryKey"
              type="button"
              class="group flex flex-col gap-3 rounded-xl border border-default bg-default p-4 text-left shadow-sm transition hover:border-primary/50 hover:shadow-md focus-visible:outline-2 focus-visible:outline-primary"
              @click="openCategoryDetails(row.categoryKey)"
            >
              <div class="flex items-start gap-3">
                <div
                  class="flex size-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                  :style="{ backgroundColor: row.color || DEFAULT_CATEGORY_COLOR }"
                >
                  <UIcon :name="row.icon || DEFAULT_CATEGORY_ICON" class="size-5" />
                </div>
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold text-highlighted">
                    {{ formatCategoryName(row.category) }}
                  </p>
                  <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <UBadge
                      :label="row.groupLabel"
                      color="neutral"
                      variant="subtle"
                      size="xs"
                    />
                    <UBadge
                      v-if="row.inResult === false"
                      label="fora do resultado"
                      color="neutral"
                      variant="outline"
                      size="xs"
                    />
                  </div>
                </div>
                <UIcon name="i-lucide-chevron-right" class="mt-1 size-4 shrink-0 text-muted transition group-hover:text-primary" />
              </div>

              <div class="flex items-end justify-between gap-2">
                <p class="text-xl font-bold leading-none text-highlighted">
                  {{ formatCurrency(row.amount) }}
                </p>
                <p class="text-xs font-medium text-muted">
                  {{ formatPercent(row.percentage) }} do total
                </p>
              </div>

              <div class="space-y-1.5">
                <div class="flex h-2 w-full overflow-hidden rounded-full bg-elevated" role="img" :aria-label="`Pago ${formatCurrency(row.paid ?? 0)}, a pagar ${formatCurrency(row.pending ?? 0)}`">
                  <div class="h-full bg-red-500" :style="{ width: `${paidShare(row)}%` }" />
                  <div class="h-full bg-amber-500" :style="{ width: `${pendingShare(row)}%` }" />
                </div>
                <div class="flex items-center justify-between text-xs">
                  <span class="inline-flex items-center gap-1.5 text-muted">
                    <span class="size-2 rounded-full bg-red-500" />
                    Pago <span class="font-medium text-highlighted">{{ formatCurrency(row.paid ?? 0) }}</span>
                  </span>
                  <span class="inline-flex items-center gap-1.5 text-muted">
                    <span class="size-2 rounded-full bg-amber-500" />
                    A pagar <span class="font-medium text-highlighted">{{ formatCurrency(row.pending ?? 0) }}</span>
                  </span>
                </div>
              </div>
            </button>
          </div>
        </section>
      </div>

      <ReportsCostsCategoryDetailsSlideover
        :open="detailOpen"
        :loading="detailLoading"
        :data="detailData"
        @update:open="detailOpen = $event"
      />
    </template>
  </UDashboardPanel>
</template>
