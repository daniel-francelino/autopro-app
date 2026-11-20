<script setup lang="ts">
interface CustomersSummaryData {
  totalRevenue?: number
  estimatedRevenue?: number
  estimatedOrders?: number
  totalActiveClients?: number
  totalOrders?: number
  totalPending?: number
  newClients?: number
  recurringClients?: number
  inactiveClients?: number
  topTenShare?: number | null
}

const props = defineProps<{
  summary: CustomersSummaryData
  previousSummary?: (CustomersSummaryData & { period?: { from: string, to: string } }) | null
  inactiveDays?: number
  inactiveActive?: boolean
}>()

const emit = defineEmits<{
  'toggle-inactive': []
}>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  })
}

function formatDay(v?: string) {
  if (!v) return ''
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}

type Delta = { text: string, color: string, icon: string } | null

// Variação contra o período anterior equivalente. Sem base (anterior zerado) mostra "sem base", não um % enganoso.
function delta(current = 0, previous?: number): Delta {
  if (!props.previousSummary || previous === undefined) return null
  if (previous === 0 && current === 0) return { text: 'igual ao anterior', color: 'text-muted', icon: 'i-lucide-minus' }
  if (previous === 0) return { text: 'sem base anterior', color: 'text-muted', icon: 'i-lucide-sparkles' }
  const pct = ((current - previous) / Math.abs(previous)) * 100
  if (Math.abs(pct) < 0.05) return { text: 'igual ao anterior', color: 'text-muted', icon: 'i-lucide-minus' }
  return pct > 0
    ? { text: `+${pct.toFixed(1).replace('.', ',')}% vs anterior`, color: 'text-success', icon: 'i-lucide-trending-up' }
    : { text: `${pct.toFixed(1).replace('.', ',')}% vs anterior`, color: 'text-error', icon: 'i-lucide-trending-down' }
}

const previousLabel = computed(() => {
  const p = props.previousSummary?.period
  return p ? `Comparado a ${formatDay(p.from)} – ${formatDay(p.to)}` : ''
})

const mainCards = computed(() => [
  {
    label: 'Receita total',
    value: formatCurrency(props.summary.totalRevenue ?? 0),
    icon: 'i-lucide-trending-up',
    color: 'text-success',
    bg: 'bg-success/10',
    description: 'OS concluídas no período',
    delta: delta(props.summary.totalRevenue, props.previousSummary?.totalRevenue)
  },
  {
    label: 'Receita estimada',
    value: formatCurrency(props.summary.estimatedRevenue ?? 0),
    icon: 'i-lucide-hourglass',
    color: 'text-warning',
    bg: 'bg-warning/10',
    description: `${props.summary.estimatedOrders ?? 0} OS em aberto/andamento`,
    delta: delta(props.summary.estimatedRevenue, props.previousSummary?.estimatedRevenue)
  },
  {
    label: 'Clientes ativos',
    value: props.summary.totalActiveClients ?? 0,
    icon: 'i-lucide-users',
    color: 'text-primary',
    bg: 'bg-primary/10',
    description: 'com movimentação',
    delta: delta(props.summary.totalActiveClients, props.previousSummary?.totalActiveClients)
  },
  {
    label: 'Total de OS',
    value: props.summary.totalOrders ?? 0,
    icon: 'i-lucide-clipboard-list',
    color: 'text-info',
    bg: 'bg-info/10',
    description: 'concluídas no período',
    delta: delta(props.summary.totalOrders, props.previousSummary?.totalOrders)
  }
])
</script>

<template>
  <div class="space-y-3">
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <UCard
        v-for="stat in mainCards"
        :key="stat.label"
        :ui="{ body: 'p-3 sm:p-4' }"
      >
        <div class="flex items-start gap-3">
          <div :class="[stat.bg, 'rounded-xl p-2 shrink-0']">
            <UIcon :name="stat.icon" :class="[stat.color, 'size-5']" />
          </div>
          <div class="min-w-0">
            <p class="text-lg font-bold leading-tight">
              {{ stat.value }}
            </p>
            <p class="text-xs font-medium text-highlighted">
              {{ stat.label }}
            </p>
            <p class="text-xs text-muted">
              {{ stat.description }}
            </p>
            <p
              v-if="stat.delta"
              class="mt-1 flex items-center gap-1 text-xs font-medium"
              :class="stat.delta.color"
            >
              <UIcon :name="stat.delta.icon" class="size-3.5" />
              {{ stat.delta.text }}
            </p>
          </div>
        </div>
      </UCard>
    </div>
    <p v-if="previousLabel" class="text-xs text-muted">
      {{ previousLabel }}
    </p>

    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <UCard :ui="{ body: 'p-3' }">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-clock" class="size-4 shrink-0 text-warning" />
          <div class="min-w-0">
            <p class="text-sm font-bold leading-tight">
              {{ formatCurrency(summary.totalPending ?? 0) }}
            </p>
            <p class="text-xs text-muted">
              A receber das OS concluídas
            </p>
          </div>
        </div>
      </UCard>
      <UCard :ui="{ body: 'p-3' }">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-user-plus" class="size-4 shrink-0 text-info" />
          <div class="min-w-0">
            <p class="text-sm font-bold leading-tight">
              {{ summary.newClients ?? 0 }} novos · {{ summary.recurringClients ?? 0 }} recorrentes
            </p>
            <p class="text-xs text-muted">
              Novo = primeira OS no período
            </p>
          </div>
        </div>
      </UCard>
      <UCard
        :ui="{ body: 'p-3' }"
        :class="['cursor-pointer transition-colors hover:bg-elevated/50', inactiveActive ? 'ring-2 ring-error/50' : '']"
        role="button"
        tabindex="0"
        :aria-pressed="inactiveActive ? 'true' : 'false'"
        @click="emit('toggle-inactive')"
        @keydown.enter.prevent="emit('toggle-inactive')"
        @keydown.space.prevent="emit('toggle-inactive')"
      >
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-user-x" class="size-4 shrink-0 text-error" />
          <div class="min-w-0">
            <p class="text-sm font-bold leading-tight">
              {{ summary.inactiveClients ?? 0 }} em risco
            </p>
            <p class="text-xs text-muted">
              {{ inactiveDays ?? 90 }}+ dias sem visita · clique para listar
            </p>
          </div>
        </div>
      </UCard>
      <UCard :ui="{ body: 'p-3' }">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-pie-chart" class="size-4 shrink-0 text-primary" />
          <div class="min-w-0">
            <p class="text-sm font-bold leading-tight">
              {{ summary.topTenShare == null ? '—' : `${String(summary.topTenShare).replace('.', ',')}%` }}
            </p>
            <p class="text-xs text-muted">
              da receita nos 10 maiores clientes
            </p>
          </div>
        </div>
      </UCard>
    </div>
  </div>
</template>
