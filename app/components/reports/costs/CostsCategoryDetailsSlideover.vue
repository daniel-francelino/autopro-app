<script setup lang="ts">
import { DEFAULT_CATEGORY_COLOR, formatCategoryName } from '~/utils/financial-category-options'

export interface CostCategoryDetailItem {
  id: string
  description: string
  category: string
  amount: number
  status: string
  type: string
  due_date: string | null
  payment_date?: string | null
  recurrence: string | null
  is_installment: boolean
  current_installment: number | null
  installment_count: number | null
  notes: string | null
}

export interface CostCategoryDetailData {
  categoryKey: string
  category: string
  icon: string
  color: string
  totalItems: number
  totalValue: number
  totalPaid?: number
  totalPending?: number
  percentage?: number
  groupLabel?: string | null
  inResult?: boolean
  items: CostCategoryDetailItem[]
}

const props = defineProps<{
  open: boolean
  loading: boolean
  data: CostCategoryDetailData | null
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

type Tab = 'all' | 'paid' | 'pending'
const tab = ref<Tab>('all')
watch(() => props.open, (isOpen) => {
  if (isOpen) tab.value = 'all'
})

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(v: string | null | undefined) {
  if (!v) return '—'
  const [year, month, day] = String(v).split('-')
  if (!year || !month || !day) return '—'
  return `${day}/${month}/${year}`
}

const recurrenceLabelMap: Record<string, string> = {
  daily: 'Diária',
  weekly: 'Semanal',
  biweekly: 'Quinzenal',
  monthly: 'Mensal',
  bimonthly: 'Bimestral',
  quarterly: 'Trimestral',
  semiannual: 'Semestral',
  yearly: 'Anual',
  annually: 'Anual'
}

function recurrenceLabel(value: string | null) {
  const normalized = String(value || '').trim().toLowerCase()
  if (!normalized || ['nao_recorrente', 'non_recurring', 'none', 'null'].includes(normalized)) return null
  return recurrenceLabelMap[normalized] ?? normalized.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

// Data que importa em cada lançamento: pago = quando foi pago; a pagar = quando vence.
function itemDate(item: CostCategoryDetailItem) {
  return item.status === 'paid' ? (item.payment_date ?? item.due_date) : item.due_date
}

const headerColor = computed(() => props.data?.color ?? DEFAULT_CATEGORY_COLOR)
const items = computed(() => props.data?.items ?? [])
const counts = computed(() => ({
  all: items.value.length,
  paid: items.value.filter(i => i.status === 'paid').length,
  pending: items.value.filter(i => i.status !== 'paid').length
}))
const visibleItems = computed(() => items.value.filter(i =>
  tab.value === 'all' || (tab.value === 'paid' ? i.status === 'paid' : i.status !== 'paid')
))
const tabs = computed(() => [
  { key: 'all' as Tab, label: 'Todos', count: counts.value.all },
  { key: 'paid' as Tab, label: 'Pagos', count: counts.value.paid },
  { key: 'pending' as Tab, label: 'A pagar', count: counts.value.pending }
])

const total = computed(() => props.data?.totalValue ?? 0)
const paidPct = computed(() => total.value > 0 ? Math.min(100, ((props.data?.totalPaid ?? 0) / total.value) * 100) : 0)
const pendingPct = computed(() => total.value > 0 ? Math.min(100 - paidPct.value, ((props.data?.totalPending ?? 0) / total.value) * 100) : 0)
</script>

<template>
  <USlideover
    :open="props.open"
    side="right"
    :ui="{ content: 'max-w-xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #header>
      <div class="flex w-full items-center justify-between gap-3">
        <div v-if="props.loading" class="flex items-center gap-3">
          <USkeleton class="h-10 w-10 shrink-0 rounded-xl" />
          <div class="space-y-1.5">
            <USkeleton class="h-5 w-40" />
            <USkeleton class="h-3.5 w-28" />
          </div>
        </div>
        <div v-else-if="props.data" class="flex min-w-0 items-center gap-3">
          <div
            class="flex size-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
            :style="{ backgroundColor: headerColor }"
          >
            <UIcon :name="props.data.icon" class="size-5" />
          </div>
          <div class="min-w-0">
            <h2 class="truncate text-base font-bold leading-tight text-highlighted">
              {{ formatCategoryName(props.data.category) }}
            </h2>
            <div class="mt-1 flex flex-wrap items-center gap-1.5">
              <UBadge
                v-if="props.data.groupLabel"
                :label="props.data.groupLabel"
                color="neutral"
                variant="subtle"
                size="xs"
              />
              <UBadge
                v-if="props.data.inResult === false"
                label="fora do resultado"
                color="neutral"
                variant="outline"
                size="xs"
              />
            </div>
          </div>
        </div>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          square
          aria-label="Fechar"
          class="shrink-0"
          @click="$emit('update:open', false)"
        />
      </div>
    </template>

    <template #body>
      <div v-if="props.loading" class="space-y-4 p-4">
        <USkeleton class="h-32 rounded-xl" />
        <USkeleton v-for="index in 4" :key="index" class="h-16 rounded-xl" />
      </div>

      <div v-else-if="props.data" class="space-y-4 p-4">
        <!-- Resumo da categoria -->
        <div class="space-y-3 rounded-xl border border-default bg-elevated/30 p-4">
          <div class="flex items-end justify-between gap-3">
            <div>
              <p class="text-xs text-muted">
                Total da categoria
              </p>
              <p class="text-2xl font-bold leading-tight text-highlighted">
                {{ formatCurrency(total) }}
              </p>
            </div>
            <p v-if="props.data.percentage != null" class="text-right text-xs text-muted">
              <span class="block text-base font-semibold text-highlighted">{{ props.data.percentage.toFixed(1) }}%</span>
              do total lançado
            </p>
          </div>

          <div class="flex h-2 w-full overflow-hidden rounded-full bg-elevated" role="img" :aria-label="`Pago ${formatCurrency(props.data.totalPaid ?? 0)}, a pagar ${formatCurrency(props.data.totalPending ?? 0)}`">
            <div class="h-full bg-red-500" :style="{ width: `${paidPct}%` }" />
            <div class="h-full bg-amber-500" :style="{ width: `${pendingPct}%` }" />
          </div>

          <div class="grid grid-cols-3 gap-3 text-sm">
            <div>
              <p class="inline-flex items-center gap-1.5 text-xs text-muted">
                <span class="size-2 rounded-full bg-red-500" /> Pago
              </p>
              <p class="font-semibold text-highlighted">
                {{ formatCurrency(props.data.totalPaid ?? 0) }}
              </p>
            </div>
            <div>
              <p class="inline-flex items-center gap-1.5 text-xs text-muted">
                <span class="size-2 rounded-full bg-amber-500" /> A pagar
              </p>
              <p class="font-semibold text-highlighted">
                {{ formatCurrency(props.data.totalPending ?? 0) }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Lançamentos
              </p>
              <p class="font-semibold text-highlighted">
                {{ props.data.totalItems }}
              </p>
            </div>
          </div>
        </div>

        <!-- Filtro rápido -->
        <div
          v-if="items.length"
          class="flex gap-1.5"
          role="tablist"
          aria-label="Filtrar lançamentos"
        >
          <button
            v-for="t in tabs"
            :key="t.key"
            type="button"
            role="tab"
            :aria-selected="tab === t.key"
            class="rounded-full border px-3 py-1 text-xs font-medium transition"
            :class="tab === t.key ? 'border-primary bg-primary/10 text-primary' : 'border-default text-muted hover:text-highlighted'"
            @click="tab = t.key"
          >
            {{ t.label }} · {{ t.count }}
          </button>
        </div>

        <!-- Lançamentos -->
        <ul v-if="visibleItems.length" class="divide-y divide-default rounded-xl border border-default">
          <li v-for="item in visibleItems" :key="item.id" class="flex items-start justify-between gap-3 p-3">
            <div class="min-w-0 space-y-1">
              <p class="break-words text-sm font-medium text-highlighted">
                {{ item.description || 'Sem descrição' }}
              </p>
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                <UBadge
                  :color="item.status === 'paid' ? 'success' : 'warning'"
                  variant="subtle"
                  :label="item.status === 'paid' ? 'Pago' : 'A pagar'"
                  size="xs"
                />
                <span class="inline-flex items-center gap-1">
                  <UIcon name="i-lucide-calendar-days" class="size-3.5" />
                  {{ item.status === 'paid' ? 'Pago em' : 'Vence em' }} {{ formatDate(itemDate(item)) }}
                </span>
                <UBadge
                  v-if="item.is_installment && item.current_installment && item.installment_count"
                  color="info"
                  variant="soft"
                  size="xs"
                >
                  {{ item.current_installment }}/{{ item.installment_count }}x
                </UBadge>
                <UBadge
                  v-if="recurrenceLabel(item.recurrence)"
                  color="neutral"
                  variant="outline"
                  size="xs"
                  icon="i-lucide-repeat"
                >
                  {{ recurrenceLabel(item.recurrence) }}
                </UBadge>
              </div>
              <p v-if="item.notes" class="break-words text-xs text-muted">
                {{ item.notes }}
              </p>
            </div>
            <p class="shrink-0 text-sm font-bold tabular-nums text-highlighted">
              {{ formatCurrency(item.amount) }}
            </p>
          </li>
        </ul>

        <div v-else class="py-12 text-center text-muted">
          <div class="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl border border-default/80 bg-elevated/60 text-primary">
            <UIcon name="i-lucide-receipt" class="size-5" />
          </div>
          <p class="text-sm font-semibold text-highlighted">
            Nenhum lançamento encontrado
          </p>
          <p class="mt-1 text-sm">
            {{ items.length ? 'Nenhum lançamento nesta situação.' : 'A categoria selecionada não possui lançamentos com os filtros atuais.' }}
          </p>
        </div>
      </div>
    </template>
  </USlideover>
</template>
