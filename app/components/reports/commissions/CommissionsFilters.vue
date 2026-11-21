<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'

export interface CommissionsFiltersProps {
  employees: Array<{ value: string, label: string }>
  dateLabel?: string
  employeesLabel?: string
  commissionStatusLabel?: string
  recordTypeLabel?: string
  orderStatusLabel?: string
  paymentStatusLabel?: string
  paymentMethodLabel?: string
}

const props = withDefaults(defineProps<CommissionsFiltersProps>(), {
  dateLabel: 'Período',
  employeesLabel: 'Funcionários',
  commissionStatusLabel: 'Status comissão',
  recordTypeLabel: 'Tipo',
  orderStatusLabel: 'Status da OS',
  paymentStatusLabel: 'Pagamento da OS',
  paymentMethodLabel: 'Forma de pagamento'
})

const dateFrom = defineModel<string>('dateFrom')
const dateTo = defineModel<string>('dateTo')
const dateField = defineModel<string>('dateField', { default: 'payment' })
const selectedEmployees = defineModel<string[]>('selectedEmployees', { default: () => [] })
const commissionStatus = defineModel<string[]>('commissionStatus', { default: () => [] })
const recordType = defineModel<string[]>('recordType', { default: () => [] })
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

// Opções do "Filtrar por": Pagamento (padrão), Conclusão da OS (sem conclusão usa a entrada), Entrada da OS e Referência da comissão.
const dateFieldOptions = [
  { value: 'payment', label: 'Pagamento' },
  { value: 'completion', label: 'Conclusão da OS' },
  { value: 'entry', label: 'Entrada da OS' },
  { value: 'generation', label: 'Referência' }
]
const dateFieldHints: Record<string, string> = {
  completion: 'Usa a data de conclusão da OS; se a OS não tem conclusão, usa a data de entrada. É a mesma base da Receita bruta da Visão Geral. Com Pagamento, "A lançar" também é exibido (usa a mesma base de conclusão da OS).',
  entry: 'Usa a data de entrada da OS.',
  generation: 'Usa a data de referência da comissão; destaca a coluna "Referência".',
  payment: 'Padrão. Pagas pela data de pagamento; pendentes pela data de conclusão da OS (entrada, se ainda não concluída). Comparável ao Custo bruto da Visão Geral só no que foi pago.'
}
const dateFieldHint = computed(() => dateFieldHints[dateField.value] ?? dateFieldHints.payment)
const dateFieldLabel = computed(() => dateFieldOptions.find(option => option.value === dateField.value)?.label ?? 'Pagamento')

const commissionStatusOptions: TagFilterOption[] = [
  { value: 'paid', label: 'Pagas', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'pending', label: 'Pendentes', color: 'warning', icon: 'i-lucide-clock' }
]

const recordTypeOptions: TagFilterOption[] = [
  { value: 'commission', label: 'Comissões', color: 'primary', icon: 'i-lucide-badge-percent' },
  { value: 'bonus', label: 'Bônus', color: 'info', icon: 'i-lucide-gift' }
]

const orderStatusOptions: TagFilterOption[] = [
  { value: 'open', label: 'Aberta', color: 'info', icon: 'i-lucide-circle-dot' },
  { value: 'in_progress', label: 'Em andamento', color: 'warning', icon: 'i-lucide-wrench' },
  { value: 'waiting_for_part', label: 'Aguard. peça', color: 'warning', icon: 'i-lucide-package-search' },
  { value: 'completed', label: 'Concluída', color: 'success', icon: 'i-lucide-check-circle-2' },
  { value: 'invoiced', label: 'Faturada', color: 'primary', icon: 'i-lucide-receipt' },
  { value: 'delivered', label: 'Entregue', color: 'success', icon: 'i-lucide-truck' }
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
  { value: 'transfer', label: 'Transferência', color: 'neutral', icon: 'i-lucide-landmark' },
  { value: 'bank_slip', label: 'Boleto', color: 'neutral', icon: 'i-lucide-file-text' },
  { value: 'check', label: 'Cheque', color: 'neutral', icon: 'i-lucide-receipt' },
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

      <!-- Row 1: date range -->
      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.dateLabel }} ({{ dateFieldLabel }})
        </p>
        <UiDateRangePicker
          v-model:from="dateFrom"
          v-model:to="dateTo"
          class="w-full"
        />
      </div>

      <div>
        <p class="mb-1 flex items-center gap-1 text-xs font-medium text-muted">
          Filtrar por
          <UTooltip :text="dateFieldHint" :content="{ side: 'top' }">
            <span
              tabindex="0"
              role="img"
              aria-label="Como funciona o filtro por data"
              class="inline-flex cursor-help text-dimmed hover:text-muted focus-visible:text-muted"
            >
              <UIcon name="i-lucide-info" class="size-3.5" />
            </span>
          </UTooltip>
        </p>
        <USelect
          v-model="dateField"
          aria-label="Filtrar por"
          :items="dateFieldOptions"
          value-key="value"
          :ui="{ base: 'h-9' }"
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

      <!-- Row 3: OS status + payment status + payment method -->
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-3 col-span-2">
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
