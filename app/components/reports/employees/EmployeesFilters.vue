<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'

interface EmployeeOption {
  value: string
  label: string
}

export interface EmployeesFiltersProps {
  employees: EmployeeOption[]
  dateLabel?: string
  employeeLabel?: string
  commissionStatusLabel?: string
  orderStatusLabel?: string
  paymentStatusLabel?: string
  paymentMethodLabel?: string
  /** 'completed' esconde status da OS, status da comissão, pagamento e forma de pagamento (base fixa em OS finalizadas). */
  viewMode?: 'completed' | 'custom'
}

const props = withDefaults(defineProps<EmployeesFiltersProps>(), {
  dateLabel: 'Período',
  employeeLabel: 'Funcionários',
  commissionStatusLabel: 'Status comissão',
  orderStatusLabel: 'Status da OS',
  paymentStatusLabel: 'Pagamento da OS',
  paymentMethodLabel: 'Forma de pagamento',
  viewMode: 'completed'
})

const dateFrom = defineModel<string>('dateFrom')
const dateTo = defineModel<string>('dateTo')
const employeeIds = defineModel<string[]>('employeeIds', { default: () => [] })
const commissionStatus = defineModel<string[]>('commissionStatus', { default: () => [] })
const orderStatusFilters = defineModel<string[]>('orderStatusFilters', { default: () => [] })
const paymentStatusFilters = defineModel<string[]>('paymentStatusFilters', { default: () => [] })
const paymentMethods = defineModel<string[]>('paymentMethods', { default: () => [] })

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

const employeeOptions = computed<TagFilterOption[]>(() =>
  sortedEmployees.value.map(employee => ({
    value: employee.value,
    label: employee.label,
    color: 'neutral' as const,
    initials: getInitials(employee.label)
  }))
)

const commissionStatusOptions: TagFilterOption[] = [
  { value: 'paid', label: 'Pagas', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'pending', label: 'Pendentes', color: 'warning', icon: 'i-lucide-clock' }
]

// Só aparece na view "Personalizado": status livre; sem seleção = todos. Em "Por OS concluída" a base é fixa.
const orderStatusOptions: TagFilterOption[] = [
  { value: 'open', label: 'Aberta', color: 'neutral', icon: 'i-lucide-circle-dot' },
  { value: 'in_progress', label: 'Em andamento', color: 'info', icon: 'i-lucide-wrench' },
  { value: 'waiting_for_part', label: 'Aguardando peça', color: 'warning', icon: 'i-lucide-package-search' },
  { value: 'completed', label: 'Concluída', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'invoiced', label: 'Faturada', color: 'primary', icon: 'i-lucide-file-badge' },
  { value: 'delivered', label: 'Entregue', color: 'success', icon: 'i-lucide-truck' },
  { value: 'cancelled', label: 'Cancelada', color: 'error', icon: 'i-lucide-x-circle' },
  { value: 'estimate', label: 'Orçamento', color: 'neutral', icon: 'i-lucide-file-text' }
]

const paymentStatusOptions: TagFilterOption[] = [
  { value: 'pending', label: 'Pendente', color: 'warning', icon: 'i-lucide-clock' },
  { value: 'paid', label: 'Pago', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'partial', label: 'Parcial', color: 'info', icon: 'i-lucide-split' }
]

const paymentMethodOptions: TagFilterOption[] = [
  { value: 'cash', label: 'Dinheiro', color: 'neutral', icon: 'i-lucide-banknote' },
  { value: 'pix', label: 'Pix', color: 'success', icon: 'i-lucide-zap' },
  { value: 'credit_card', label: 'Cartão Crédito', color: 'primary', icon: 'i-lucide-credit-card' },
  { value: 'debit_card', label: 'Cartão Débito', color: 'info', icon: 'i-lucide-credit-card' },
  { value: 'bank_transfer', label: 'Transferência', color: 'neutral', icon: 'i-lucide-landmark' },
  { value: 'no_payment_method', label: 'Sem pagamento', color: 'error', icon: 'i-lucide-ban' }
]
</script>

<template>
  <UCard :ui="{ body: 'p-3' }">
    <div class="space-y-3 grid grid-cols-2 gap-3">
      <div class="flex items-center gap-2 text-muted col-span-2">
        <UIcon name="i-lucide-filter" class="size-4" />
        <span class="text-sm font-medium">Filtros</span>
      </div>

      <!-- Row 1: date range + employee -->
      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.dateLabel }}
        </p>
        <UiDateRangePicker
          v-model:from="dateFrom"
          v-model:to="dateTo"
          class="w-full"
        />
      </div>

      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.employeeLabel }}
        </p>
        <UiTagFilter
          v-model="employeeIds"
          :options="employeeOptions"
          placeholder="Selecione um ou mais funcionários"
          class="w-full"
        />
      </div>

      <!-- Row 2: commission status (só no Personalizado) -->
      <div v-if="props.viewMode === 'custom'" class="grid grid-cols-1 gap-3 col-span-2">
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
      </div>

      <!-- Row 3 (status da OS só no Personalizado): OS status + payment status + payment method -->
      <div v-if="props.viewMode === 'custom'" class="grid grid-cols-1 gap-3 col-span-2 sm:grid-cols-3">
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.orderStatusLabel }}
          </p>
          <UiTagFilter
            v-model="orderStatusFilters"
            :options="orderStatusOptions"
            placeholder="Todos os status"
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
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.paymentMethodLabel }}
          </p>
          <UiTagFilter
            v-model="paymentMethods"
            :options="paymentMethodOptions"
            placeholder="Todas"
            class="w-full"
          />
        </div>
      </div>
    </div>
  </UCard>
</template>
