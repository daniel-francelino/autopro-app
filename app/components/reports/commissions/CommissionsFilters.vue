<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'

export interface CommissionsFiltersProps {
  employees: Array<{ value: string, label: string }>
  dateLabel?: string
  employeesLabel?: string
  commissionStatusLabel?: string
  recordTypeLabel?: string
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

      <!-- Row 1: date range -->
      <div class="col-span-2 sm:col-span-1">
        <p class="mb-1 text-xs font-medium text-muted">
          {{ props.dateLabel }}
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
    </div>
  </UCard>
</template>
