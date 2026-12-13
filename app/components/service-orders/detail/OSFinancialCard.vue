<script setup lang="ts">
import type { ServiceOrderRaw } from '~/types/service-orders'
import { formatCurrency, getItemsSubtotal } from '~/utils/service-orders'

const props = defineProps<{
  order: ServiceOrderRaw
  calculatedCommissionAmount?: number | null
}>()

const subtotal = computed(() => getItemsSubtotal(props.order.items))

const totalCost = computed(() => Number(props.order.total_cost_amount ?? 0))
const totalTaxesAmount = computed(() => Number(props.order.total_taxes_amount ?? 0))
const totalCommissionAmount = computed(() => Number(props.calculatedCommissionAmount ?? props.order.commission_amount ?? 0))
const discountAmount = computed(() => Number(props.order.discount ?? 0))

const estimatedProfit = computed(() =>
  Number(props.order.total_amount ?? 0)
  - totalCost.value
  - totalTaxesAmount.value
  - totalCommissionAmount.value
)

type SummaryTile = { icon: string, label: string, value: number, valueClass: string }

// Ordem: o que compõe o valor (subtotal, desconto) e depois o que sai dele (custo, impostos, comissão) até a margem.
const summaryTiles = computed<SummaryTile[]>(() => [
  { icon: 'i-lucide-receipt', label: 'Subtotal', value: subtotal.value, valueClass: 'text-highlighted' },
  { icon: 'i-lucide-badge-percent', label: 'Desconto', value: discountAmount.value, valueClass: 'text-highlighted' },
  { icon: 'i-lucide-badge-dollar-sign', label: 'Custo', value: totalCost.value, valueClass: 'text-error' },
  { icon: 'i-lucide-percent', label: 'Impostos', value: totalTaxesAmount.value, valueClass: 'text-warning' },
  { icon: 'i-lucide-wallet-cards', label: 'Comissão', value: totalCommissionAmount.value, valueClass: 'text-info' },
  {
    icon: 'i-lucide-chart-column-big',
    label: 'Margem estimada',
    value: estimatedProfit.value,
    valueClass: estimatedProfit.value >= 0 ? 'text-success' : 'text-error'
  }
])
</script>

<template>
  <UCard variant="subtle">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-lucide-dollar-sign" class="size-4 text-primary" />
        <h3 class="font-semibold text-highlighted">
          Resumo Financeiro
        </h3>
      </div>
    </template>

    <div class="@container space-y-4">
      <div class="rounded-2xl bg-primary/8 p-4 text-center">
        <p class="flex items-center justify-center gap-1.5 text-sm text-muted">
          <UIcon
            name="i-lucide-circle-dollar-sign"
            class="size-4 text-primary"
          />
          Valor previsto para o cliente
        </p>
        <p class="mt-1 text-3xl font-bold text-highlighted">
          {{ formatCurrency(props.order.total_amount) }}
        </p>
      </div>

      <div class="grid grid-cols-2 gap-3 text-center @xl:grid-cols-3 @4xl:grid-cols-6">
        <div
          v-for="tile in summaryTiles"
          :key="tile.label"
          class="rounded-xl bg-elevated/70 p-3"
        >
          <p class="flex items-center justify-center gap-1.5 text-xs uppercase tracking-wide text-muted">
            <UIcon :name="tile.icon" class="size-3.5" />
            {{ tile.label }}
          </p>
          <p class="mt-1 font-semibold" :class="tile.valueClass">
            {{ formatCurrency(tile.value) }}
          </p>
        </div>
      </div>
    </div>
  </UCard>
</template>
