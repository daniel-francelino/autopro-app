<script setup lang="ts">
import { OLD_COMMISSION_THRESHOLD_DAYS } from '../../../../lib/utils/commission-aging'

const props = defineProps<{
  summary: {
    totalCommissions?: number
    totalPaid?: number
    totalPending?: number
    employeeCount?: number
    employeeCountWithCommission?: number
    count?: number
    pendingOverdue?: { count: number, total: number }
  }
}>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const count = computed(() => props.summary.count ?? 0)
const employeeCount = computed(() => props.summary.employeeCount ?? 0)
// Média só sobre funcionários com total > 0 (fallback: employeeCount para respostas antigas).
const averageBase = computed(() => props.summary.employeeCountWithCommission ?? employeeCount.value)
const averagePerEmployee = computed(() =>
  averageBase.value > 0 ? (props.summary.totalCommissions ?? 0) / averageBase.value : 0
)
const overdue = computed(() => props.summary.pendingOverdue ?? { count: 0, total: 0 })

const stats = computed(() => [
  { label: 'Total comissões', value: formatCurrency(props.summary.totalCommissions ?? 0), icon: 'i-lucide-trending-up', color: 'text-primary', bg: 'bg-primary/10', description: `${count.value} ${count.value === 1 ? 'registro' : 'registros'} no período` },
  { label: 'Pagas', value: formatCurrency(props.summary.totalPaid ?? 0), icon: 'i-lucide-circle-check', color: 'text-success', bg: 'bg-success/10', description: 'já quitado' },
  { label: 'Pendentes', value: formatCurrency(props.summary.totalPending ?? 0), icon: 'i-lucide-clock', color: 'text-warning', bg: 'bg-warning/10', description: 'a pagar' },
  { label: `Pendentes há +${OLD_COMMISSION_THRESHOLD_DAYS} dias`, value: formatCurrency(overdue.value.total), icon: 'i-lucide-alarm-clock', color: 'text-error', bg: 'bg-error/10', description: `${overdue.value.count} ${overdue.value.count === 1 ? 'comissão' : 'comissões'}` },
  { label: 'Funcionários', value: employeeCount.value, icon: 'i-lucide-users', color: 'text-info', bg: 'bg-info/10', description: 'com comissão' },
  { label: 'Média por funcionário', value: formatCurrency(averagePerEmployee.value), icon: 'i-lucide-scale', color: 'text-info', bg: 'bg-info/10', description: 'total ÷ funcionários' }
])
</script>

<template>
  <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
    <UCard
      v-for="stat in stats"
      :key="stat.label"
      :ui="{ body: 'p-3 sm:p-4' }"
    >
      <div class="flex items-start gap-3">
        <div :class="[stat.bg, 'rounded-xl p-2 shrink-0']">
          <UIcon :name="stat.icon" :class="[stat.color, 'size-5']" />
        </div>
        <div>
          <p class="text-lg font-bold leading-tight">
            {{ stat.value }}
          </p>
          <p class="text-xs font-medium text-highlighted">
            {{ stat.label }}
          </p>
          <p class="text-xs text-muted">
            {{ stat.description }}
          </p>
        </div>
      </div>
    </UCard>
  </div>
</template>
