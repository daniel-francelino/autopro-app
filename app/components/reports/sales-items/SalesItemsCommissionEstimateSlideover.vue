<script setup lang="ts">
import {
  classifyCommissionEstimateRow,
  commissionEstimateDifference,
  COMMISSION_ESTIMATE_KIND_COLOR,
  COMMISSION_ESTIMATE_KIND_ICON,
  COMMISSION_ESTIMATE_KIND_LABEL,
  type CommissionEstimateData,
  type CommissionEstimateRow,
  type CommissionEstimateRowKind
} from '../../../../lib/utils/commission-estimate'

const props = defineProps<{
  open: boolean
  rows: CommissionEstimateRow[]
  estimate: CommissionEstimateData | null
  truncated?: boolean
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

type KindFilter = 'diff' | CommissionEstimateRowKind

const PAGE_SIZE = 50
const kindFilter = ref<KindFilter>('diff')
const search = ref('')
const visibleCount = ref(PAGE_SIZE)

function formatCurrency(v: number) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatSigned(v: number) {
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${formatCurrency(Math.abs(v))}`
}

function formatDate(v: string | null) {
  if (!v) return '—'
  const [year, month, day] = v.split('-')
  return year && month && day ? `${day}/${month}/${year}` : '—'
}

// O número da OS já costuma vir com o prefixo ("OS5043").
function orderLabel(number: string | null) {
  const value = String(number ?? '').trim()
  if (!value) return '—'
  return /^os/i.test(value) ? value : `OS ${value}`
}

function getInitials(name: string) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '?').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

function normalizeText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

// Títulos curtos; a explicação fica no popover (passar o mouse ou focar).
const summaryTiles = computed(() => {
  const e = props.estimate
  if (!e) return []
  const balanced = e.difference === 0
  return [
    {
      key: 'entitled',
      label: 'Estimado',
      value: formatCurrency(e.entitled),
      icon: 'i-lucide-calculator',
      iconBg: 'bg-info/10',
      iconColor: 'text-info',
      valueClass: 'text-highlighted',
      hint: 'Comissão calculada pelas regras vigentes sobre os itens de cada OS concluída no período, por funcionário.'
    },
    {
      key: 'launched',
      label: 'Lançado',
      value: formatCurrency(e.launched),
      icon: 'i-lucide-wallet',
      iconBg: 'bg-primary/10',
      iconColor: 'text-primary',
      valueClass: 'text-highlighted',
      hint: 'Comissão já lançada para essas OS (pago + pendente). Lançamentos cancelados ficam de fora.'
    },
    {
      key: 'difference',
      label: 'Diferença',
      value: formatSigned(e.difference),
      icon: balanced ? 'i-lucide-circle-check' : 'i-lucide-arrow-left-right',
      iconBg: balanced ? 'bg-success/10' : 'bg-warning/10',
      iconColor: balanced ? 'text-success' : 'text-warning',
      valueClass: balanced ? 'text-success' : 'text-warning',
      hint: 'Lançado − Estimado. Positivo = lançado a mais; negativo = ainda falta lançar (parte pode estar só aguardando o recebimento da OS).'
    }
  ]
})

const classified = computed(() => props.rows.map(row => ({
  row,
  kind: classifyCommissionEstimateRow(row),
  difference: commissionEstimateDifference(row)
})))

const counts = computed(() => {
  const result: Record<CommissionEstimateRowKind, number> = { ok: 0, to_launch: 0, awaiting: 0, over: 0, no_rule: 0 }
  for (const entry of classified.value) result[entry.kind] += 1
  return result
})

const diffCount = computed(() => classified.value.length - counts.value.ok)

const filterOptions = computed<Array<{ value: KindFilter, label: string, count: number, icon: string }>>(() => [
  { value: 'diff', label: 'Com diferença', count: diffCount.value, icon: 'i-lucide-list-filter' },
  { value: 'to_launch', label: COMMISSION_ESTIMATE_KIND_LABEL.to_launch, count: counts.value.to_launch, icon: COMMISSION_ESTIMATE_KIND_ICON.to_launch },
  { value: 'over', label: COMMISSION_ESTIMATE_KIND_LABEL.over, count: counts.value.over, icon: COMMISSION_ESTIMATE_KIND_ICON.over },
  { value: 'no_rule', label: COMMISSION_ESTIMATE_KIND_LABEL.no_rule, count: counts.value.no_rule, icon: COMMISSION_ESTIMATE_KIND_ICON.no_rule },
  { value: 'awaiting', label: COMMISSION_ESTIMATE_KIND_LABEL.awaiting, count: counts.value.awaiting, icon: COMMISSION_ESTIMATE_KIND_ICON.awaiting },
  { value: 'ok', label: COMMISSION_ESTIMATE_KIND_LABEL.ok, count: counts.value.ok, icon: COMMISSION_ESTIMATE_KIND_ICON.ok }
])

const filtered = computed(() => {
  const term = normalizeText(search.value)
  return classified.value.filter((entry) => {
    if (kindFilter.value === 'diff' ? entry.kind === 'ok' : entry.kind !== kindFilter.value) return false
    if (!term) return true
    return normalizeText(`${entry.row.orderNumber ?? ''} ${entry.row.employeeName}`).includes(term)
  })
})

interface OrderGroup {
  orderId: string
  orderNumber: string | null
  completionDate: string | null
  entries: typeof classified.value
  entitled: number
  launched: number
  difference: number
  kind: CommissionEstimateRowKind
}

// Prioridade para o selo da OS: o pior caso entre os funcionários (o que mais pede conferência primeiro).
const KIND_PRIORITY: CommissionEstimateRowKind[] = ['over', 'no_rule', 'to_launch', 'awaiting', 'ok']

// Uma linha por OS, com os funcionários dentro. A ordem segue a maior diferença (em valor absoluto) da OS.
const groups = computed<OrderGroup[]>(() => {
  const byOrder = new Map<string, OrderGroup>()
  for (const entry of filtered.value) {
    const key = entry.row.orderId
    let group = byOrder.get(key)
    if (!group) {
      group = {
        orderId: key,
        orderNumber: entry.row.orderNumber,
        completionDate: entry.row.completionDate,
        entries: [],
        entitled: 0,
        launched: 0,
        difference: 0,
        kind: 'ok'
      }
      byOrder.set(key, group)
    }
    group.entries.push(entry)
  }
  const result = [...byOrder.values()]
  for (const group of result) {
    group.entitled = group.entries.reduce((sum, e) => sum + Math.round(e.row.entitled * 100), 0) / 100
    group.launched = group.entries.reduce((sum, e) => sum + Math.round(e.row.launched * 100), 0) / 100
    group.difference = commissionEstimateDifference({ entitled: group.entitled, launched: group.launched })
    group.kind = KIND_PRIORITY.find(kind => group.entries.some(e => e.kind === kind)) ?? 'ok'
    group.entries.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.row.employeeName.localeCompare(b.row.employeeName, 'pt-BR'))
  }
  return result.sort((a, b) =>
    Math.max(...b.entries.map(e => Math.abs(e.difference))) - Math.max(...a.entries.map(e => Math.abs(e.difference)))
    || String(a.orderNumber ?? '').localeCompare(String(b.orderNumber ?? ''), 'pt-BR', { numeric: true })
  )
})

const shown = computed(() => groups.value.slice(0, visibleCount.value))

watch([kindFilter, search], () => {
  visibleCount.value = PAGE_SIZE
})

watch(() => props.open, (open) => {
  if (open) {
    kindFilter.value = 'diff'
    search.value = ''
    visibleCount.value = PAGE_SIZE
  }
})
</script>

<template>
  <USlideover
    :open="props.open"
    side="right"
    :ui="{ content: 'max-w-3xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #header>
      <div class="flex w-full items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-3">
          <div class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-info/10">
            <UIcon name="i-lucide-scale" class="size-5 text-info" />
          </div>
          <div class="min-w-0">
            <h2 class="text-base font-bold text-highlighted">
              Comissão estimada x lançada
            </h2>
            <p class="mt-0.5 text-xs text-muted">
              OS concluídas no período · por OS e funcionário
            </p>
          </div>
        </div>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          class="shrink-0"
          aria-label="Fechar"
          @click="$emit('update:open', false)"
        />
      </div>
    </template>

    <template #body>
      <div class="space-y-4 p-4">
        <div v-if="summaryTiles.length" class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <UPopover
            v-for="tile in summaryTiles"
            :key="tile.key"
            mode="hover"
            :open-delay="150"
            :content="{ side: 'bottom' }"
            :ui="{ content: 'max-w-xs' }"
          >
            <div
              tabindex="0"
              class="flex cursor-help items-center gap-3 rounded-xl border border-default bg-elevated/20 p-3"
              :aria-label="`${tile.label}: ${tile.value}. ${tile.hint}`"
            >
              <div class="flex size-9 shrink-0 items-center justify-center rounded-xl" :class="tile.iconBg">
                <UIcon :name="tile.icon" class="size-4" :class="tile.iconColor" />
              </div>
              <div class="min-w-0">
                <p class="text-xs text-muted">
                  {{ tile.label }}
                </p>
                <p class="mt-0.5 text-base font-bold tabular-nums" :class="tile.valueClass">
                  {{ tile.value }}
                </p>
              </div>
            </div>

            <template #content>
              <div class="space-y-1 p-3 text-sm">
                <p class="font-semibold">
                  {{ tile.label }}
                </p>
                <p class="text-xs text-muted">
                  {{ tile.hint }}
                </p>
              </div>
            </template>
          </UPopover>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            v-for="option in filterOptions"
            :key="option.value"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition"
            :class="kindFilter === option.value
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-default text-muted hover:bg-elevated'"
            :aria-pressed="kindFilter === option.value"
            @click="kindFilter = option.value"
          >
            <UIcon :name="option.icon" class="size-3.5 shrink-0" />
            {{ option.label }}
            <span class="tabular-nums opacity-70">{{ option.count }}</span>
          </button>
        </div>

        <UInput
          v-model="search"
          icon="i-lucide-search"
          placeholder="Buscar por OS ou funcionário"
          class="w-full"
        />

        <UAlert
          v-if="props.truncated"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="Lista parcial"
          description="O período tem mais linhas do que o limite do servidor. Os totais acima consideram todas; estreite o período para ver as demais."
        />

        <p v-if="groups.length === 0" class="rounded-xl border border-dashed border-default px-4 py-8 text-center text-sm text-muted">
          Nenhuma OS nesse filtro.
        </p>

        <ul v-else class="space-y-3">
          <li
            v-for="group in shown"
            :key="group.orderId"
            class="overflow-hidden rounded-xl border border-default"
          >
            <div class="flex flex-wrap items-center justify-between gap-2 bg-elevated/30 px-4 py-3">
              <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <NuxtLink
                  :to="`/app/service-orders/${group.orderId}`"
                  target="_blank"
                  rel="noopener"
                  :aria-label="`Abrir ${orderLabel(group.orderNumber)} em nova aba`"
                  class="inline-flex items-center gap-1.5 text-sm font-semibold text-highlighted hover:text-primary"
                >
                  <UIcon name="i-lucide-clipboard-list" class="size-4 text-primary" />
                  {{ orderLabel(group.orderNumber) }}
                  <UIcon name="i-lucide-external-link" class="size-3.5" />
                </NuxtLink>
                <span class="inline-flex items-center gap-1 text-xs text-muted">
                  <UIcon name="i-lucide-calendar-check" class="size-3.5" />
                  Concluída em {{ formatDate(group.completionDate) }}
                </span>
              </div>
              <UBadge
                :color="COMMISSION_ESTIMATE_KIND_COLOR[group.kind]"
                variant="subtle"
                :label="COMMISSION_ESTIMATE_KIND_LABEL[group.kind]"
                :leading-icon="COMMISSION_ESTIMATE_KIND_ICON[group.kind]"
                size="sm"
                class="px-2.5 py-1"
              />
            </div>

            <dl class="grid grid-cols-3 gap-3 border-t border-default/70 px-4 py-2.5 text-sm">
              <div class="min-w-0">
                <dt class="inline-flex items-center gap-1 text-[11px] text-muted">
                  <UIcon name="i-lucide-calculator" class="size-3" />
                  Estimado da OS
                </dt>
                <dd class="mt-0.5 font-semibold tabular-nums text-highlighted">
                  {{ formatCurrency(group.entitled) }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="inline-flex items-center gap-1 text-[11px] text-muted">
                  <UIcon name="i-lucide-wallet" class="size-3" />
                  Lançado
                </dt>
                <dd class="mt-0.5 font-semibold tabular-nums text-highlighted">
                  {{ formatCurrency(group.launched) }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="inline-flex items-center gap-1 text-[11px] text-muted">
                  <UIcon name="i-lucide-arrow-left-right" class="size-3" />
                  Diferença
                </dt>
                <dd
                  class="mt-0.5 font-bold tabular-nums"
                  :class="group.difference === 0 ? 'text-success' : group.difference > 0 ? 'text-error' : 'text-warning'"
                >
                  {{ formatSigned(group.difference) }}
                </dd>
              </div>
            </dl>

            <ul class="divide-y divide-default/70 border-t border-default/70">
              <li
                v-for="entry in group.entries"
                :key="`${entry.row.orderId}|${entry.row.employeeId}`"
                class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm"
              >
                <div class="flex min-w-0 flex-1 basis-48 items-center gap-2">
                  <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    {{ getInitials(entry.row.employeeName) }}
                  </span>
                  <span class="min-w-0 truncate text-highlighted">{{ entry.row.employeeName }}</span>
                </div>
                <div class="grid grid-cols-3 gap-4 text-right tabular-nums">
                  <div>
                    <p class="text-[10px] text-muted">
                      Estimado
                    </p>
                    <p class="text-muted">
                      {{ formatCurrency(entry.row.entitled) }}
                    </p>
                  </div>
                  <div>
                    <p class="text-[10px] text-muted">
                      Lançado
                    </p>
                    <p class="text-highlighted">
                      {{ formatCurrency(entry.row.launched) }}
                    </p>
                  </div>
                  <div>
                    <p class="text-[10px] text-muted">
                      Diferença
                    </p>
                    <p
                      class="font-semibold"
                      :class="entry.difference === 0 ? 'text-success' : entry.difference > 0 ? 'text-error' : 'text-warning'"
                    >
                      {{ formatSigned(entry.difference) }}
                    </p>
                  </div>
                </div>
                <UBadge
                  :color="COMMISSION_ESTIMATE_KIND_COLOR[entry.kind]"
                  variant="subtle"
                  :label="COMMISSION_ESTIMATE_KIND_LABEL[entry.kind]"
                  :leading-icon="COMMISSION_ESTIMATE_KIND_ICON[entry.kind]"
                  size="sm"
                  class="px-2.5 py-1"
                />
              </li>
            </ul>
          </li>
        </ul>

        <div v-if="groups.length > shown.length" class="flex justify-center">
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            :label="`Mostrar mais (${groups.length - shown.length} OS)`"
            @click="visibleCount += PAGE_SIZE"
          />
        </div>

        <p class="flex gap-2 text-xs text-muted">
          <UIcon name="i-lucide-info" class="mt-0.5 size-3.5 shrink-0" />
          O estimado é calculado pelas regras de comissão sobre os itens de cada OS, por funcionário. Falta lançar o que ainda
          aguarda recebimento é esperado; lançado a mais ou sem regra calculada pede conferência (regra alterada depois do
          lançamento, ajuste manual, funcionário inativo).
        </p>
      </div>
    </template>
  </USlideover>
</template>
