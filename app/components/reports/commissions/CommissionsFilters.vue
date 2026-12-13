<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'
import { STATUS_COLOR, STATUS_ICON, STATUS_LABEL, PAYMENT_STATUS_COLOR, PAYMENT_STATUS_ICON, PAYMENT_STATUS_LABEL } from '~/utils/service-orders'

export interface CommissionsFiltersProps {
  employees: Array<{ value: string, label: string }>
  dateLabel?: string
  employeesLabel?: string
  commissionStatusLabel?: string
  recordTypeLabel?: string
  /** Visão "Personalizado": base de data à escolha e filtros da OS (status, pagamento e forma de pagamento). */
  advanced?: boolean
}

const props = withDefaults(defineProps<CommissionsFiltersProps>(), {
  dateLabel: 'Vigência da comissão',
  employeesLabel: 'Funcionários',
  commissionStatusLabel: 'Status comissão',
  recordTypeLabel: 'Tipo'
})

const dateFrom = defineModel<string>('dateFrom')
const dateTo = defineModel<string>('dateTo')
const selectedEmployees = defineModel<string[]>('selectedEmployees', { default: () => [] })
const commissionStatus = defineModel<string[]>('commissionStatus', { default: () => [] })
const recordType = defineModel<string[]>('recordType', { default: () => [] })
const dateField = defineModel<string>('dateField', { default: 'due' })
const orderStatus = defineModel<string[]>('orderStatus', { default: () => [] })
const orderPaymentStatus = defineModel<string[]>('orderPaymentStatus', { default: () => [] })
const orderPaymentMethod = defineModel<string[]>('orderPaymentMethod', { default: () => [] })

// Bases de data aceitas pelo servidor (commission-date-filter.ts). A descrição explica o recorte.
const dateFieldItems = [
  { label: 'Vigência da comissão', value: 'due' },
  { label: 'Pagamento da comissão', value: 'payment' },
  { label: 'Conclusão da OS', value: 'completion' },
  { label: 'Entrada da OS', value: 'entry' }
]
const dateFieldHint = computed(() => ({
  due: 'Data de vigência gravada na comissão (sem ela, a data de referência).',
  payment: 'Pagas: dia do pagamento. Pendentes: conclusão da OS (sem ela, a entrada).',
  completion: 'Conclusão da OS (legado sem conclusão e OS não finalizadas usam a entrada).',
  entry: 'Data de entrada da OS.'
} as Record<string, string>)[dateField.value] ?? '')
const effectiveDateLabel = computed(() => props.advanced
  ? (dateFieldItems.find(item => item.value === dateField.value)?.label ?? props.dateLabel)
  : props.dateLabel)

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

const sortedEmployees = computed(() =>
  [...props.employees]
    .filter(employee => employee?.label)
    .sort((employeeA, employeeB) => employeeA.label.localeCompare(employeeB.label, 'pt-BR'))
)

const commissionStatusOptions: TagFilterOption[] = [
  { value: 'paid', label: 'Pagas', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'pending', label: 'Pendentes', color: 'warning', icon: 'i-lucide-clock' }
]

// Só os status que fazem sentido para comissão (orçamento não gera comissão).
const orderStatusOptions: TagFilterOption[] = ['open', 'in_progress', 'waiting_for_part', 'completed', 'invoiced', 'delivered', 'cancelled'].map(value => ({
  value,
  label: STATUS_LABEL[value] ?? value,
  color: STATUS_COLOR[value] ?? 'neutral',
  icon: STATUS_ICON[value]
}))

const orderPaymentStatusOptions: TagFilterOption[] = ['paid', 'pending'].map(value => ({
  value,
  label: PAYMENT_STATUS_LABEL[value] ?? value,
  color: PAYMENT_STATUS_COLOR[value] ?? 'neutral',
  icon: PAYMENT_STATUS_ICON[value]
}))

const orderPaymentMethodOptions: TagFilterOption[] = [
  { value: 'pix', label: 'Pix', color: 'success', icon: 'i-lucide-zap' },
  { value: 'cash', label: 'Dinheiro', color: 'neutral', icon: 'i-lucide-banknote' },
  { value: 'credit_card', label: 'Cartão crédito', color: 'primary', icon: 'i-lucide-credit-card' },
  { value: 'debit_card', label: 'Cartão débito', color: 'info', icon: 'i-lucide-credit-card' },
  { value: 'bank_transfer', label: 'Transferência', color: 'neutral', icon: 'i-lucide-landmark' },
  { value: 'no_payment', label: 'Sem pagamento', color: 'error', icon: 'i-lucide-ban' }
]

const recordTypeOptions: TagFilterOption[] = [
  { value: 'commission', label: 'Comissões', color: 'primary', icon: 'i-lucide-badge-percent' },
  { value: 'bonus', label: 'Bônus', color: 'info', icon: 'i-lucide-gift' }
]
</script>

<template>
  <UCard :ui="{ body: 'p-3' }">
    <div class="space-y-3 grid grid-cols-2 gap-3">
      <div class="flex items-center gap-2 text-muted col-span-2">
        <UIcon name="i-lucide-filter" class="size-4" />
        <span class="text-sm font-medium">Filtros</span>
      </div>

      <!-- Row 1: (avançado) base da data + período -->
      <div v-if="props.advanced" class="col-span-2 sm:col-span-1">
        <p class="mb-1 text-xs font-medium text-muted">
          Base da data
        </p>
        <USelect
          v-model="dateField"
          :items="dateFieldItems"
          value-key="value"
          class="w-full"
          :ui="{ base: 'h-9' }"
        />
        <p class="mt-1 text-[11px] leading-tight text-muted">
          {{ dateFieldHint }}
        </p>
      </div>
      <div class="col-span-2 sm:col-span-1">
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.advanced ? `Período (${effectiveDateLabel})` : props.dateLabel }}
        </p>
        <UiDateRangePicker
          v-model:from="dateFrom"
          v-model:to="dateTo"
          class="w-full"
        />
      </div>

      <!-- Row 2: employee + commission status + record type -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3 col-span-2">
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.employeesLabel }}
          </p>
          <UiTagFilter
            v-model="selectedEmployees"
            :options="sortedEmployees.map(employee => ({
              value: employee.value,
              label: employee.label,
              color: 'neutral' as const,
              initials: getInitials(employee.label)
            }))"
            placeholder="Selecionar"
            class="w-full"
          />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.commissionStatusLabel }}
          </p>
          <UiTagFilter
            v-model="commissionStatus"
            :options="commissionStatusOptions"
            placeholder="Todos"
            class="w-full"
          />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.recordTypeLabel }}
          </p>
          <UiTagFilter
            v-model="recordType"
            :options="recordTypeOptions"
            placeholder="Todos"
            class="w-full"
          />
        </div>
      </div>

      <!-- Row 3 (avançado): filtros da OS da comissão -->
      <div v-if="props.advanced" class="grid grid-cols-1 gap-3 sm:grid-cols-3 col-span-2">
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Status da OS
          </p>
          <UiTagFilter
            v-model="orderStatus"
            :options="orderStatusOptions"
            placeholder="Todos"
            class="w-full"
          />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Pagamento da OS
          </p>
          <UiTagFilter
            v-model="orderPaymentStatus"
            :options="orderPaymentStatusOptions"
            placeholder="Todos"
            class="w-full"
          />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Forma de pagamento da OS
          </p>
          <UiTagFilter
            v-model="orderPaymentMethod"
            :options="orderPaymentMethodOptions"
            placeholder="Todas"
            class="w-full"
          />
        </div>
      </div>
    </div>
  </UCard>
</template>
