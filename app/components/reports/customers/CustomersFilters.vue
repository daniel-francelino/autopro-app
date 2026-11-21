<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'
import {
  STATUS_COLOR,
  STATUS_ICON,
  STATUS_LABEL,
  PAYMENT_STATUS_COLOR,
  PAYMENT_STATUS_ICON,
  PAYMENT_STATUS_LABEL
} from '~/utils/service-orders'

const props = withDefaults(
  defineProps<{
    dateLabel?: string
    orderStatusLabel?: string
    paymentStatusLabel?: string
  }>(),
  {
    dateLabel: 'Período',
    orderStatusLabel: 'Status da OS',
    paymentStatusLabel: 'Pagamento'
  }
)

const dateFrom = defineModel<string>('dateFrom')
const dateTo = defineModel<string>('dateTo')
const searchTerm = defineModel<string>('searchTerm', { default: '' })
const orderStatusFilters = defineModel<string[]>('orderStatusFilters', {
  default: () => []
})
const paymentStatusFilters = defineModel<string[]>('paymentStatusFilters', {
  default: () => []
})

// Mesmos rótulos, cores e ícones da listagem de Ordens de Serviço.
const orderStatusOptions: TagFilterOption[] = [
  'open', 'in_progress', 'waiting_for_part', 'completed', 'invoiced', 'delivered'
].map(value => ({ value, label: STATUS_LABEL[value]!, color: STATUS_COLOR[value]!, icon: STATUS_ICON[value]! }))

const paymentStatusOptions: TagFilterOption[] = [
  'pending', 'paid', 'partial'
].map(value => ({ value, label: PAYMENT_STATUS_LABEL[value]!, color: PAYMENT_STATUS_COLOR[value]!, icon: PAYMENT_STATUS_ICON[value]! }))
</script>

<template>
  <UCard :ui="{ body: 'p-3' }">
    <div class="space-y-3 grid grid-cols-2 gap-3">
      <div class="flex items-center gap-2 text-muted col-span-2">
        <UIcon name="i-lucide-filter" class="size-4" />
        <span class="text-sm font-medium">Filtros</span>
      </div>
      <UiDateRangePicker
        v-model:from="dateFrom"
        v-model:to="dateTo"
        :label="props.dateLabel"
      />
      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          Cliente
        </p>
        <UInput
          v-model="searchTerm"
          icon="i-lucide-search"
          placeholder="Buscar cliente pelo nome..."
          class="w-full"
          aria-label="Buscar cliente pelo nome"
          :ui="{ trailing: 'pe-1' }"
        >
          <template v-if="searchTerm" #trailing>
            <UButton
              color="neutral"
              variant="link"
              size="sm"
              icon="i-lucide-circle-x"
              aria-label="Limpar busca"
              @click="searchTerm = ''"
            />
          </template>
        </UInput>
      </div>
      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.orderStatusLabel }}
        </p>
        <UiTagFilter
          v-model="orderStatusFilters"
          :options="orderStatusOptions"
          placeholder="Todos"
          class="w-full"
        />
      </div>
      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.paymentStatusLabel }}
        </p>
        <UiTagFilter
          v-model="paymentStatusFilters"
          :options="paymentStatusOptions"
          placeholder="Todos"
          class="w-full"
        />
      </div>
    </div>
  </UCard>
</template>
