<script setup lang="ts">
import {
  formatSalesCostSourceLabel,
  formatSalesOrderStatusLabel,
  formatSalesPaymentMethodLabel,
  formatSalesPaymentStatusLabel,
  salesCostSourceColor,
  salesOrderStatusColor,
  salesOrderStatusIcon,
  salesPaymentMethodColor,
  salesPaymentMethodIcon,
  salesPaymentStatusColor
} from '~/utils/report-sales-items'
import { PAYMENT_STATUS_ICON } from '~/utils/service-orders'
import type { BadgeColor } from '~/types/ui'

export interface SalesItemsDetailRow {
  id: string
  orderId: string
  orderNumber: string
  itemDescription: string
  categoryName: string
  costSource: string
  quantity: number
  unitCost: number
  totalCost: number
  commissionCost: number
  totalValue: number
  profit: number
  responsible: string
}

export interface SalesItemsDetailData {
  mode: 'item' | 'os'
  id: string
  orderId: string
  currentItemId: string | null
  orderNumber: string
  client: string
  responsible: string
  status: string
  paymentStatus: string
  paymentMethod: string
  date: string
  categoryName: string
  costSource: string
  itemDescription: string
  quantity: number
  unitCost: number
  totalCost: number
  commissionCost: number
  totalCostWithCommission: number
  totalValue: number
  profit: number
  itemCount: number
  items: SalesItemsDetailRow[]
}

const props = defineProps<{
  open: boolean
  loading: boolean
  data: SalesItemsDetailData | null
  dateLabel?: string
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

// O número da OS já costuma vir com o prefixo ("OS5043"): não repetir nem usar "#".
const orderLabel = computed(() => {
  const number = String(props.data?.orderNumber ?? '').trim()
  if (!number) return '—'
  return /^os/i.test(number) ? number : `OS ${number}`
})

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(v: string | null) {
  if (!v) return '—'
  const [year, month, day] = v.split('-')
  if (!year || !month || !day) return '—'
  return `${day}/${month}/${year}`
}

function getInitials(name: string) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '?').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

function getResponsibleNames(value: string | null | undefined) {
  if (!value) return []

  return Array.from(
    new Set(
      value
        .split(',')
        .map(name => name.trim())
        .filter(Boolean)
    )
  )
}

function getCostSourceValues(value: string | null | undefined) {
  if (!value) return []

  return Array.from(
    new Set(
      value
        .split(',')
        .map(source => source.trim())
        .filter(Boolean)
    )
  )
}

function formatCostSourceSummary(value: string | null | undefined) {
  const sources = getCostSourceValues(value)
  if (sources.length === 0) return '—'
  if (sources.length === 1) return formatSalesCostSourceLabel(sources[0] || '')
  return 'Múltiplas origens'
}

function costSourceSummaryColor(value: string | null | undefined): BadgeColor {
  const sources = getCostSourceValues(value)
  if (sources.length === 0) return 'neutral'
  if (sources.length === 1) return salesCostSourceColor(sources[0] || '') as BadgeColor
  return 'warning'
}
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
        <div v-if="props.loading" class="space-y-2">
          <USkeleton class="h-5 w-40" />
          <USkeleton class="h-4 w-28" />
        </div>
        <div v-else-if="props.data">
          <h2 class="text-base font-bold text-highlighted">
            {{ props.data.mode === 'os' ? orderLabel : props.data.itemDescription }}
          </h2>
          <p class="mt-0.5 text-xs text-muted">
            {{ props.data.client }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <UButton
            v-if="props.data?.orderId"
            label="Abrir OS"
            icon="i-lucide-external-link"
            color="neutral"
            variant="outline"
            size="sm"
            :to="`/app/service-orders/${props.data.orderId}`"
            target="_blank"
          />
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Fechar"
            @click="$emit('update:open', false)"
          />
        </div>
      </div>
    </template>

    <template #body>
      <div v-if="props.loading" class="space-y-4 p-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <USkeleton
            v-for="index in 3"
            :key="index"
            class="h-24 rounded-xl"
          />
        </div>
        <USkeleton class="h-48 rounded-xl" />
        <USkeleton class="h-48 rounded-xl" />
        <USkeleton class="h-72 rounded-xl" />
      </div>

      <div v-else-if="props.data" class="space-y-4 p-4">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div class="rounded-xl border border-default bg-gradient-to-b from-success/10 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-success/10">
              <UIcon name="i-lucide-badge-dollar-sign" class="size-4 text-success" />
            </div>
            <p class="text-sm font-bold text-highlighted">
              {{ formatCurrency(props.data.totalValue) }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Valor da venda
            </p>
          </div>

          <div class="rounded-xl border border-default bg-gradient-to-b from-error/10 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-error/10">
              <UIcon name="i-lucide-wallet-cards" class="size-4 text-error" />
            </div>
            <p class="text-sm font-bold text-highlighted">
              {{ formatCurrency(props.data.totalCost) }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Custos das peças
            </p>
          </div>

          <div class="rounded-xl border border-default bg-gradient-to-b from-warning/10 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-warning/10">
              <UIcon name="i-lucide-receipt-text" class="size-4 text-warning" />
            </div>
            <p class="text-sm font-bold text-highlighted">
              {{ formatCurrency(props.data.commissionCost) }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Comissão lançada
            </p>
          </div>
        </div>

        <UCard :ui="{ body: 'p-4' }">
          <div class="mb-4 flex items-center gap-2">
            <UIcon name="i-lucide-file-text" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Contexto da venda
            </p>
          </div>

          <div class="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,18rem)]">
            <dl class="grid grid-cols-2 content-start gap-x-6 gap-y-4 text-sm">
              <div class="min-w-0">
                <dt class="text-xs text-muted">
                  OS
                </dt>
                <dd class="mt-1 font-medium text-highlighted">
                  {{ orderLabel }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-xs text-muted">
                  {{ props.dateLabel ?? 'Data' }}
                </dt>
                <dd class="mt-1 font-medium text-highlighted">
                  {{ formatDate(props.data.date) }}
                </dd>
              </div>
              <div class="col-span-2 min-w-0">
                <dt class="text-xs text-muted">
                  Cliente
                </dt>
                <dd class="mt-1 break-words font-medium text-highlighted">
                  {{ props.data.client }}
                </dd>
              </div>
              <div class="col-span-2 min-w-0">
                <dt class="text-xs text-muted">
                  {{ props.data.mode === 'os' ? 'Itens na OS' : 'Item selecionado' }}
                </dt>
                <dd class="mt-1 break-words font-medium text-highlighted">
                  {{ props.data.mode === 'os' ? `${props.data.itemCount} item(ns)` : props.data.itemDescription }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-xs text-muted">
                  {{ props.data.mode === 'os' ? 'Quantidade total' : 'Quantidade' }}
                </dt>
                <dd class="mt-1 font-medium text-highlighted">
                  {{ props.data.quantity }}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="text-xs text-muted">
                  Origem do custo
                </dt>
                <dd class="mt-1">
                  <UBadge
                    :color="costSourceSummaryColor(props.data.costSource)"
                    variant="subtle"
                    size="sm"
                    class="px-2.5 py-1"
                  >
                    {{ formatCostSourceSummary(props.data.costSource) }}
                  </UBadge>
                </dd>
              </div>
            </dl>

            <div class="space-y-4 rounded-xl border border-default/70 bg-elevated/30 p-4">
              <div>
                <p class="text-xs font-medium uppercase tracking-wide text-muted">
                  Responsáveis
                </p>
                <ul
                  v-if="getResponsibleNames(props.data.responsible).length"
                  class="mt-3 space-y-2"
                >
                  <li
                    v-for="name in getResponsibleNames(props.data.responsible)"
                    :key="name"
                    class="flex items-center gap-2 text-sm"
                  >
                    <span class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                      {{ getInitials(name) }}
                    </span>
                    <span class="min-w-0 truncate text-highlighted">{{ name }}</span>
                  </li>
                </ul>
                <p v-else class="mt-3 text-sm text-muted">
                  —
                </p>
              </div>

              <div class="border-t border-default/70 pt-4">
                <p class="text-xs font-medium uppercase tracking-wide text-muted">
                  Situação da OS
                </p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <UBadge
                    :color="salesOrderStatusColor(props.data.status) as BadgeColor"
                    variant="subtle"
                    :label="formatSalesOrderStatusLabel(props.data.status)"
                    :leading-icon="salesOrderStatusIcon(props.data.status)"
                    size="sm"
                    class="px-2.5 py-1"
                  />
                  <UBadge
                    :color="salesPaymentStatusColor(props.data.paymentStatus) as BadgeColor"
                    variant="subtle"
                    :label="formatSalesPaymentStatusLabel(props.data.paymentStatus)"
                    :leading-icon="PAYMENT_STATUS_ICON[props.data.paymentStatus]"
                    size="sm"
                    class="px-2.5 py-1"
                  />
                  <UBadge
                    :color="salesPaymentMethodColor(props.data.paymentMethod) as BadgeColor"
                    variant="subtle"
                    :label="formatSalesPaymentMethodLabel(props.data.paymentMethod)"
                    :leading-icon="salesPaymentMethodIcon(props.data.paymentMethod)"
                    size="sm"
                    class="px-2.5 py-1"
                  />
                </div>
              </div>
            </div>
          </div>
        </UCard>

        <UCard v-if="props.data.items.length" :ui="{ body: 'p-0' }">
          <div class="flex items-center gap-2 border-b border-default px-4 py-3">
            <UIcon name="i-lucide-list" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              {{ props.data.mode === 'os' ? 'Itens da OS' : 'Contexto da OS' }}
            </p>
            <UBadge
              :label="String(props.data.items.length)"
              color="neutral"
              variant="subtle"
              size="sm"
              class="ml-auto px-2.5 py-1"
            />
          </div>

          <ul class="divide-y divide-default/70">
            <li
              v-for="item in props.data.items"
              :key="item.id"
              class="space-y-3 px-4 py-4"
              :class="props.data.currentItemId === item.id ? 'bg-primary/5' : ''"
            >
              <div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <p class="min-w-0 flex-1 break-words text-sm font-semibold text-highlighted">
                  {{ item.itemDescription }}
                </p>
                <UBadge
                  v-if="props.data.currentItemId === item.id"
                  color="primary"
                  variant="subtle"
                  label="Item atual"
                  leading-icon="i-lucide-map-pin"
                  size="sm"
                  class="shrink-0 px-2.5 py-1"
                />
              </div>

              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
                <span class="inline-flex items-center gap-1">
                  <UIcon name="i-lucide-tag" class="size-3.5" />
                  {{ item.categoryName || 'Sem categoria' }}
                </span>
                <span class="inline-flex items-center gap-1">
                  <UIcon name="i-lucide-package" class="size-3.5" />
                  {{ item.quantity }} un
                </span>
                <span class="inline-flex items-center gap-1">
                  <UIcon name="i-lucide-wallet-cards" class="size-3.5" />
                  custo unit. {{ formatCurrency(item.unitCost) }}
                </span>
                <UBadge
                  :color="salesCostSourceColor(item.costSource) as BadgeColor"
                  variant="subtle"
                  :label="formatSalesCostSourceLabel(item.costSource)"
                  size="sm"
                  class="px-2.5 py-1"
                />
              </div>

              <div
                v-if="getResponsibleNames(item.responsible).length"
                class="flex flex-wrap items-center gap-1.5"
              >
                <span
                  v-for="name in getResponsibleNames(item.responsible)"
                  :key="`${item.id}-${name}`"
                  class="inline-flex max-w-full items-center gap-1.5 rounded-full bg-primary/10 py-0.5 pl-0.5 pr-2.5 text-xs font-medium text-primary"
                >
                  <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[9px] font-bold">
                    {{ getInitials(name) }}
                  </span>
                  <span class="truncate">{{ name }}</span>
                </span>
              </div>

              <dl class="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-default/70 bg-elevated/20 px-3 py-2.5 text-sm sm:grid-cols-4">
                <div class="min-w-0">
                  <dt class="text-[11px] text-muted">
                    Valor da venda
                  </dt>
                  <dd class="mt-0.5 font-semibold tabular-nums text-highlighted">
                    {{ formatCurrency(item.totalValue) }}
                  </dd>
                </div>
                <div class="min-w-0">
                  <dt class="text-[11px] text-muted">
                    Custo das peças
                  </dt>
                  <dd class="mt-0.5 font-semibold tabular-nums text-highlighted">
                    {{ formatCurrency(item.totalCost) }}
                  </dd>
                </div>
                <div class="min-w-0">
                  <dt class="text-[11px] text-muted">
                    Comissão
                  </dt>
                  <dd class="mt-0.5 font-semibold tabular-nums text-highlighted">
                    {{ formatCurrency(item.commissionCost) }}
                  </dd>
                </div>
                <div class="min-w-0">
                  <dt class="text-[11px] text-muted">
                    Ganho líquido
                  </dt>
                  <dd class="mt-0.5 font-bold tabular-nums" :class="item.profit < 0 ? 'text-error' : 'text-success'">
                    {{ formatCurrency(item.profit) }}
                  </dd>
                </div>
              </dl>
            </li>
          </ul>
        </UCard>
      </div>
    </template>
  </USlideover>
</template>
