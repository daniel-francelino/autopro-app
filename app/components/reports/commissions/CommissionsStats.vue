<script setup lang="ts">
interface Detail { label: string, value: string, note?: string, sub?: boolean }

const props = defineProps<{
  summary: {
    totalCommissions?: number
    totalPaid?: number
    totalPending?: number
    employeeCount?: number
    employeeCountWithCommission?: number
    paidCount?: number
    pendingCount?: number
    pendingOverdue?: { count: number, total: number }
    // Pendentes só de OS concluídas (base do card "Pendentes"); ausente se o banco ainda não tem a migration 123.
    pendingCompleted?: { total: number, count: number, overdue: { count: number, total: number } } | null
  }
  byEmployee?: Array<{ name: string, total: number, paid: number, pending: number, pendingCompleted?: number }>
  // true quando a lista já está filtrada só por pendentes (card "Pendentes vencidas" ativo).
  pendingFilterActive?: boolean
}>()

const emit = defineEmits<{ 'toggle-pending-filter': [] }>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const employeeCount = computed(() => props.summary.employeeCount ?? 0)
// Média só sobre funcionários com total > 0 (fallback: employeeCount para respostas antigas).
const averageBase = computed(() => props.summary.employeeCountWithCommission ?? employeeCount.value)
const averagePerEmployee = computed(() =>
  averageBase.value > 0 ? (props.summary.totalCommissions ?? 0) / averageBase.value : 0
)
const overdue = computed(() => props.summary.pendingOverdue ?? { count: 0, total: 0 })
const paidCount = computed(() => props.summary.paidCount ?? 0)
const pendingCount = computed(() => props.summary.pendingCount ?? 0)
const employees = computed(() => props.byEmployee ?? [])
// Top 5 funcionários por coluna (o gráfico já vem ordenado por total).
function topEmployees(field: 'total' | 'paid' | 'pending'): Detail[] {
  return [...employees.value]
    .map(e => ({ name: e.name, value: field === 'pending' ? e.pending : e[field] }))
    .filter(e => e.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 5)
    .map(e => ({ label: e.name, value: formatCurrency(e.value), sub: true }))
}

// Card "Pendentes" (Visão 1, por pagamento): TODOS os pendentes pela vigência da comissão (decisão D2, 2026-11-22).
const pendingCard = computed(() => ({ total: props.summary.totalPending ?? 0, count: pendingCount.value, overdue: overdue.value }))

const stats = computed(() => {
  const pendingNoOverdue = Math.max(0, pendingCard.value.total - pendingCard.value.overdue.total)
  return [
    {
      label: 'Total das comissões', value: formatCurrency(props.summary.totalCommissions ?? 0), icon: 'i-lucide-wallet', color: 'text-primary',
      description: plural(paidCount.value + pendingCount.value, 'comissão', 'comissões'),
      hint: 'Soma das comissões pagas e pendentes com vigência (prazo de pagamento) dentro do período filtrado (sem bônus; canceladas ficam fora).',
      details: [
        { label: 'Pagas', note: plural(paidCount.value, 'comissão', 'comissões'), value: formatCurrency(props.summary.totalPaid ?? 0) },
        { label: 'Pendentes', note: plural(pendingCount.value, 'comissão', 'comissões'), value: formatCurrency(pendingCard.value.total) },
        ...topEmployees('total')
      ] as Detail[]
    },
    {
      label: 'Pagas no período', value: formatCurrency(props.summary.totalPaid ?? 0), icon: 'i-lucide-circle-check', color: 'text-green-600',
      description: plural(paidCount.value, 'comissão', 'comissões'),
      hint: 'Comissões já pagas cuja vigência (prazo de pagamento) está dentro do período filtrado (sem bônus; canceladas ficam fora).',
      details: [
        { label: 'Quantidade', value: String(paidCount.value) },
        ...topEmployees('paid')
      ] as Detail[]
    },
    {
      label: 'Pendentes a pagar', value: formatCurrency(pendingCard.value.total), icon: 'i-lucide-clock', color: 'text-amber-500',
      clickable: true,
      description: plural(pendingCard.value.count, 'comissão', 'comissões'),
      hint: 'Comissões já lançadas e ainda não pagas, com vigência (prazo de pagamento) dentro do período filtrado.',
      details: [
        { label: 'Quantidade', value: String(pendingCard.value.count) },
        { label: 'Vencidas', note: plural(pendingCard.value.overdue.count, 'comissão', 'comissões'), value: formatCurrency(pendingCard.value.overdue.total) },
        { label: 'A vencer', value: formatCurrency(pendingNoOverdue) },
        ...topEmployees('pending')
      ] as Detail[]
    },
    {
      label: 'Funcionários', value: employeeCount.value, icon: 'i-lucide-users', color: 'text-primary',
      description: `média ${formatCurrency(averagePerEmployee.value)} por funcionário`,
      hint: 'Funcionários com comissão no período. Média = total de comissões ÷ funcionários com comissão > 0.',
      details: [
        { label: 'Total comissões', value: formatCurrency(props.summary.totalCommissions ?? 0) },
        { label: 'Funcionários na média', value: String(averageBase.value) },
        { label: 'Média por funcionário', value: formatCurrency(averagePerEmployee.value) },
        ...topEmployees('total').map(d => ({ ...d, sub: false }))
      ] as Detail[]
    }
  ]
})
</script>

<template>
  <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
    <UPopover
      v-for="stat in stats"
      :key="stat.label"
      mode="hover"
      :open-delay="150"
      :content="{ side: 'bottom' }"
      :ui="{ content: 'max-w-sm' }"
    >
      <UCard
        tabindex="0"
        :role="stat.clickable ? 'button' : undefined"
        :aria-pressed="stat.clickable ? pendingFilterActive : undefined"
        :class="[
          stat.clickable ? 'cursor-pointer transition hover:ring-2 hover:ring-primary/40' : 'cursor-help',
          stat.clickable && pendingFilterActive ? 'ring-2 ring-primary' : ''
        ]"
        @click="stat.clickable && emit('toggle-pending-filter')"
        @keydown.enter.prevent="stat.clickable && emit('toggle-pending-filter')"
        @keydown.space.prevent="stat.clickable && emit('toggle-pending-filter')"
      >
        <div class="flex items-center gap-3">
          <div class="size-9 rounded-xl flex items-center justify-center bg-elevated shrink-0">
            <UIcon :name="stat.icon" class="size-5" :class="stat.color" />
          </div>
          <div class="min-w-0">
            <p class="text-base font-bold leading-tight" :class="stat.color">
              {{ stat.value }}
            </p>
            <p class="text-xs font-medium leading-tight">
              {{ stat.label }}
            </p>
            <p class="text-[11px] text-muted leading-tight line-clamp-2">
              {{ stat.description }}
            </p>
          </div>
        </div>
      </UCard>

      <template #content>
        <div class="p-3 space-y-2 text-sm">
          <p class="font-semibold">
            {{ stat.label }}
            <span class="text-xs font-normal text-muted">· {{ stat.description }}</span>
          </p>
          <ul v-if="stat.details.length" class="divide-y divide-default">
            <li
              v-for="(d, idx) in stat.details"
              :key="`${idx}-${d.label}`"
              class="flex items-baseline justify-between gap-4 py-1"
              :class="d.sub ? 'pl-4 text-muted text-xs' : ''"
            >
              <span>
                {{ d.label }}
                <span v-if="d.note" class="text-xs text-muted">· {{ d.note }}</span>
              </span>
              <span class="font-medium tabular-nums">{{ d.value }}</span>
            </li>
          </ul>
          <p class="text-xs text-muted">
            {{ stat.hint }}
          </p>
        </div>
      </template>
    </UPopover>
  </div>
</template>
