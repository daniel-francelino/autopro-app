<script setup lang="ts">
import { formatCategoryName } from '~/utils/financial-category-options'

interface CategoryRow {
  categoryKey: string
  category: string
  icon: string
  color: string
  amount: number
  percentage: number
}

interface EvolutionPoint {
  name: string
  label: string
  paid: number
  pending: number
  outside: number
}

const props = defineProps<{
  categories: CategoryRow[]
  evolution: EvolutionPoint[]
}>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// Com muitas categorias a rosca fica ilegível: mostra as 6 maiores e junta o resto em "Outras".
const DONUT_TOP = 6
const donutRows = computed(() => {
  const sorted = [...props.categories].sort((a, b) => Number(b.amount ?? 0) - Number(a.amount ?? 0))
  if (sorted.length <= DONUT_TOP + 1) {
    return sorted.map(c => ({ label: formatCategoryName(c.category), value: Number(c.amount ?? 0), color: c.color }))
  }
  const top = sorted.slice(0, DONUT_TOP)
  const rest = sorted.slice(DONUT_TOP)
  return [
    ...top.map(c => ({ label: formatCategoryName(c.category), value: Number(c.amount ?? 0), color: c.color })),
    { label: `Outras (${rest.length})`, value: rest.reduce((a, c) => a + Number(c.amount ?? 0), 0), color: '#94a3b8' }
  ]
})
const donutLabels = computed(() => donutRows.value.map(r => r.label))
const donutSeries = computed(() => donutRows.value.map(r => r.value))
const donutColors = computed(() => donutRows.value.map(r => r.color))

const hasEvolution = computed(() => props.evolution.some(p => p.paid + p.pending + p.outside > 0))
const evolutionCategories = computed(() => props.evolution.map(point => point.label))
const evolutionSeries = computed(() => [
  { name: 'Pagos', data: props.evolution.map(point => Number(point.paid ?? 0)) },
  { name: 'A pagar', data: props.evolution.map(point => Number(point.pending ?? 0)) },
  { name: 'Outras saídas', data: props.evolution.map(point => Number(point.outside ?? 0)) }
])
</script>

<template>
  <div v-if="categories.length > 0 || hasEvolution" class="grid grid-cols-1 gap-4 xl:grid-cols-3">
    <UCard v-if="categories.length > 0" :ui="{ body: 'p-4' }">
      <div class="mb-4 flex items-center gap-2">
        <UIcon name="i-lucide-pie-chart" class="size-4 text-primary" />
        <p class="text-sm font-semibold text-highlighted">
          Custos por categoria
        </p>
      </div>
      <ChartsDonut
        :labels="donutLabels"
        :series="donutSeries"
        :colors="donutColors"
        :height="300"
        :format-value="formatCurrency"
      />
    </UCard>

    <UCard v-if="hasEvolution" :ui="{ body: 'p-4' }" :class="categories.length > 0 ? 'xl:col-span-2' : 'xl:col-span-3'">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-trending-down" class="size-4 text-primary" />
          <p class="text-sm font-semibold text-highlighted">
            Evolução dos custos
          </p>
        </div>
        <p class="text-xs text-muted">
          Últimos 12 meses, independente do período. Segue os filtros de categoria, status e busca.
        </p>
      </div>
      <ChartsBar
        :categories="evolutionCategories"
        :series="evolutionSeries"
        :height="300"
        :colors="['#ef4444', '#f59e0b', '#94a3b8']"
        :format-value="formatCurrency"
        stacked
      />
    </UCard>
  </div>
</template>
