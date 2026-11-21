<script setup lang="ts">
import { OLD_COMMISSION_THRESHOLD_DAYS } from '../../../../lib/utils/commission-aging'

interface Detail { label: string, value: string, note?: string, sub?: boolean }

const props = defineProps<{
  summary: {
    totalCommissions?: number
    totalPaid?: number
    totalPending?: number
    employeeCount?: number
    employeeCountWithCommission?: number
    count?: number
    paidCount?: number
    pendingCount?: number
    pendingOverdue?: { count: number, total: number }
    unlaunched?: {
      total: number
      orders: number
      completed: {
        total: number
        releasableNow: number
        awaitingReceipt: number
        orders: number
        ordersByMode: { full: number, proportional: number }
      }
      inProgress: { total: number, orders: number }
    } | null
    unlaunchedUnavailable?: boolean
  }
  byEmployee?: Array<{ name: string, total: number, paid: number, pending: number }>
  dateField?: string
  // true quando a lista já está filtrada só por pendentes (card "+45 dias" ativo).
  pendingFilterActive?: boolean
}>()

const emit = defineEmits<{ 'toggle-pending-filter': [] }>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const count = computed(() => props.summary.count ?? 0)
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
// Estimativa de comissão das OS ainda sem comissão lançada; null quando os filtros não se aplicam (ex.: filtro por pagamento).
const unlaunched = computed(() => props.summary.unlaunched ?? null)

// Base de data que define o "Pago" (rótulo visível no KPI).
const PAID_BASE_LABELS: Record<string, string> = {
  completion: 'pago de OS concluídas no período (conclusão da OS)',
  entry: 'pago de OS com entrada no período (entrada da OS)',
  generation: 'pago de comissões com referência no período',
  payment: 'pago no período selecionado'
}
const paidBaseLabel = computed(() => PAID_BASE_LABELS[props.dateField ?? 'payment'] ?? PAID_BASE_LABELS.payment)
const isPaymentMode = computed(() => (props.dateField ?? 'payment') === 'payment')

// Top 5 funcionários por coluna (o gráfico já vem ordenado por total).
function topEmployees(field: 'total' | 'paid' | 'pending'): Detail[] {
  return [...employees.value]
    .filter(e => e[field] > 0)
    .sort((a, b) => b[field] - a[field])
    .slice(0, 5)
    .map(e => ({ label: e.name, value: formatCurrency(e[field]), sub: true }))
}

const stats = computed(() => {
  const pendingNoOverdue = Math.max(0, (props.summary.totalPending ?? 0) - overdue.value.total)
  return [
    {
      group: 'Resultado do período', label: 'Total comissões', value: formatCurrency(props.summary.totalCommissions ?? 0), icon: 'i-lucide-trending-up', color: 'text-primary', bg: 'bg-primary/10',
      description: `${count.value} ${count.value === 1 ? 'registro' : 'registros'} no período`,
      hint: 'Pagas + pendentes (comissões de OS, sem bônus; canceladas ficam fora).',
      details: [
        { label: 'Pagas', note: plural(paidCount.value, 'comissão', 'comissões'), value: formatCurrency(props.summary.totalPaid ?? 0) },
        { label: 'Pendentes', note: plural(pendingCount.value, 'comissão', 'comissões'), value: formatCurrency(props.summary.totalPending ?? 0) }
      ] as Detail[]
    },
    {
      group: 'Resultado do período', label: 'Pagas', value: formatCurrency(props.summary.totalPaid ?? 0), icon: 'i-lucide-circle-check', color: 'text-success', bg: 'bg-success/10',
      description: paidBaseLabel.value,
      hint: `Comissões já pagas: ${paidBaseLabel.value}.`,
      details: [
        { label: 'Quantidade', value: String(paidCount.value) },
        ...topEmployees('paid')
      ] as Detail[]
    },
    {
      group: 'Resultado do período', label: 'Pendentes', value: formatCurrency(props.summary.totalPending ?? 0), icon: 'i-lucide-clock', color: 'text-warning', bg: 'bg-warning/10',
      description: isPaymentMode.value ? 'a pagar · por conclusão da OS' : 'a pagar',
      hint: isPaymentMode.value
        ? 'Comissões já lançadas e ainda não pagas, de OS concluídas no período (conclusão da OS; entrada, se ainda não concluída).'
        : 'Comissões já lançadas e ainda não pagas, dentro do período filtrado.',
      details: [
        { label: 'Quantidade', value: String(pendingCount.value) },
        { label: `Há +${OLD_COMMISSION_THRESHOLD_DAYS} dias`, note: plural(overdue.value.count, 'comissão', 'comissões'), value: formatCurrency(overdue.value.total) },
        { label: 'Recentes', value: formatCurrency(pendingNoOverdue) },
        ...topEmployees('pending')
      ] as Detail[]
    },
    ...(unlaunched.value
      ? [
          {
            group: 'A lançar (estimativa)', label: 'A lançar · OS concluídas', value: formatCurrency(unlaunched.value.completed.total), icon: 'i-lucide-hourglass', color: 'text-amber-500', bg: 'bg-amber-500/10',
            description: `${plural(unlaunched.value.completed.orders, 'OS', 'OS')} concluídas sem comissão`,
            hint: 'Comissão das OS já concluídas (Concluída, Faturada ou Entregue) que ainda não foi lançada, calculada pelo plano de comissão. Previsão: não entra no Total comissões;',
            details: [
              { label: 'OS concluídas sem comissão', value: String(unlaunched.value.completed.orders) },
              { label: 'Estimativa total', value: formatCurrency(unlaunched.value.completed.total) }
            ] as Detail[]
          },
          {
            group: 'A lançar (estimativa)', label: 'A lançar · OS em andamento', value: formatCurrency(unlaunched.value.inProgress.total), icon: 'i-lucide-wrench', color: 'text-amber-500', bg: 'bg-amber-500/10',
            description: `${plural(unlaunched.value.inProgress.orders, 'OS', 'OS')} ainda não concluídas`,
            hint: 'Comissão estimada das OS ainda em andamento (Aberta, Em andamento ou Aguardando peça). Só pode ser lançada depois que a OS for concluída, e os itens ainda podem mudar. Não inclui orçamentos nem OS canceladas.',
            details: [
              { label: 'OS em andamento com comissão', value: String(unlaunched.value.inProgress.orders) },
              { label: 'Estimativa total', value: formatCurrency(unlaunched.value.inProgress.total) }
            ] as Detail[]
          }
        ]
      : props.summary.unlaunchedUnavailable
        ? [{
            group: 'A lançar (estimativa)', label: 'A lançar (estimativa)', value: '-', icon: 'i-lucide-hourglass', color: 'text-amber-500', bg: 'bg-amber-500/10',
            description: 'indisponível no momento',
            hint: 'Não foi possível calcular a comissão das OS ainda sem comissão lançada. Tente novamente; os demais valores não são afetados.',
            details: [] as Detail[]
          }]
        : []),
    {
      group: 'A lançar (estimativa)', clickable: true, label: `Pendentes há +${OLD_COMMISSION_THRESHOLD_DAYS} dias`, value: formatCurrency(overdue.value.total), icon: 'i-lucide-alarm-clock', color: 'text-error', bg: 'bg-error/10',
      description: plural(overdue.value.count, 'comissão', 'comissões'),
      hint: `Parte dos pendentes do período com data de referência há mais de ${OLD_COMMISSION_THRESHOLD_DAYS} dias. Clique para listar só as pendentes na tabela (clique de novo para limpar).`,
      details: [
        { label: 'Quantidade', value: String(overdue.value.count) },
        { label: 'Total pendente do período', value: formatCurrency(props.summary.totalPending ?? 0) }
      ] as Detail[]
    },
    {
      group: 'Equipe', label: 'Funcionários', value: employeeCount.value, icon: 'i-lucide-users', color: 'text-info', bg: 'bg-info/10',
      description: 'com comissão',
      hint: 'Maiores totais de comissão no período.',
      details: topEmployees('total').map(d => ({ ...d, sub: false })) as Detail[]
    },
    {
      group: 'Equipe', label: 'Média por funcionário', value: formatCurrency(averagePerEmployee.value), icon: 'i-lucide-scale', color: 'text-info', bg: 'bg-info/10',
      description: 'total ÷ funcionários',
      hint: 'Total de comissões dividido pelos funcionários com comissão > 0.',
      details: [
        { label: 'Total comissões', value: formatCurrency(props.summary.totalCommissions ?? 0) },
        { label: 'Funcionários na base', value: String(averageBase.value) }
      ] as Detail[]
    }
  ]
})

const GROUP_ICONS: Record<string, string> = {
  'Resultado do período': 'i-lucide-badge-percent',
  'A lançar (estimativa)': 'i-lucide-hourglass',
  'Equipe': 'i-lucide-users'
}
const statGroups = computed(() => {
  const groups: Array<{ title: string, icon: string, items: typeof stats.value }> = []
  for (const stat of stats.value) {
    let g = groups.find(x => x.title === stat.group)
    if (!g) {
      g = { title: stat.group, icon: GROUP_ICONS[stat.group] ?? 'i-lucide-layout-grid', items: [] }
      groups.push(g)
    }
    g.items.push(stat)
  }
  return groups
})
</script>

<template>
  <div class="space-y-4">
    <section
      v-for="group in statGroups"
      :key="group.title"
      class="space-y-2"
    >
      <div class="flex items-center gap-2 text-muted">
        <UIcon :name="group.icon" class="size-4 shrink-0" />
        <h2 class="text-xs font-semibold uppercase tracking-wide">
          {{ group.title }}
        </h2>
      </div>
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <UPopover
          v-for="stat in group.items"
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
                <p class="text-xs text-muted truncate">
                  {{ stat.label }}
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
    </section>
  </div>
</template>
