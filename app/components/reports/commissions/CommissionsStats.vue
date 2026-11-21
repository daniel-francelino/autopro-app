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
    pendingWithoutDate?: { count: number, total: number }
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
}>()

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
const undated = computed(() => props.summary.pendingWithoutDate ?? { count: 0, total: 0 })
const paidCount = computed(() => props.summary.paidCount ?? 0)
const pendingCount = computed(() => props.summary.pendingCount ?? 0)
const employees = computed(() => props.byEmployee ?? [])
// Estimativa de comissão das OS ainda sem comissão lançada; null quando os filtros não se aplicam (ex.: filtro por pagamento).
const unlaunched = computed(() => props.summary.unlaunched ?? null)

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
      label: 'Total comissões', value: formatCurrency(props.summary.totalCommissions ?? 0), icon: 'i-lucide-trending-up', color: 'text-primary', bg: 'bg-primary/10',
      description: `${count.value} ${count.value === 1 ? 'registro' : 'registros'} no período`,
      hint: 'Pagas + pendentes (comissões de OS, sem bônus; canceladas ficam fora).',
      details: [
        { label: 'Pagas', note: plural(paidCount.value, 'comissão', 'comissões'), value: formatCurrency(props.summary.totalPaid ?? 0) },
        { label: 'Pendentes', note: plural(pendingCount.value, 'comissão', 'comissões'), value: formatCurrency(props.summary.totalPending ?? 0) }
      ] as Detail[]
    },
    {
      label: 'Pagas', value: formatCurrency(props.summary.totalPaid ?? 0), icon: 'i-lucide-circle-check', color: 'text-success', bg: 'bg-success/10',
      description: 'já quitado',
      hint: 'Comissões já pagas no período filtrado.',
      details: [
        { label: 'Quantidade', value: String(paidCount.value) },
        ...topEmployees('paid')
      ] as Detail[]
    },
    {
      label: 'Pendentes', value: formatCurrency(props.summary.totalPending ?? 0), icon: 'i-lucide-clock', color: 'text-warning', bg: 'bg-warning/10',
      description: 'a pagar',
      hint: 'Comissões ainda não pagas no período filtrado.',
      details: [
        { label: 'Quantidade', value: String(pendingCount.value) },
        { label: `Há +${OLD_COMMISSION_THRESHOLD_DAYS} dias`, note: plural(overdue.value.count, 'comissão', 'comissões'), value: formatCurrency(overdue.value.total) },
        { label: 'Recentes', value: formatCurrency(pendingNoOverdue) },
        ...(undated.value.count > 0 ? [{ label: 'Sem data de pagamento', note: plural(undated.value.count, 'comissão', 'comissões'), value: formatCurrency(undated.value.total) }] : []),
        ...topEmployees('pending')
      ] as Detail[]
    },
    ...(unlaunched.value
      ? [
          {
            label: 'A lançar · OS concluídas', value: formatCurrency(unlaunched.value.completed.total), icon: 'i-lucide-hourglass', color: 'text-amber-500', bg: 'bg-amber-500/10',
            description: `${plural(unlaunched.value.completed.orders, 'OS', 'OS')} · ${formatCurrency(unlaunched.value.completed.releasableNow)} liberável agora`,
            hint: 'Comissão das OS já concluídas (Concluída, Faturada ou Entregue) que ainda não foi lançada. "Liberável agora" é o que o modo de liberação da OS já permite lançar: no modo integral, quando há plano de parcelas ou o pago cobre a OS; no modo proporcional, a parte já recebida do cliente. O restante aguarda recebimento. Previsão: não entra no Total comissões; a Visão Geral soma em "Custo estimado".',
            details: [
              { label: 'Liberável agora', note: 'pode ser lançada', value: formatCurrency(unlaunched.value.completed.releasableNow) },
              { label: 'Aguardando recebimento', note: 'depende do cliente', value: formatCurrency(unlaunched.value.completed.awaitingReceipt) },
              { label: 'OS no modo integral', value: String(unlaunched.value.completed.ordersByMode.full), sub: true },
              { label: 'OS no modo proporcional', value: String(unlaunched.value.completed.ordersByMode.proportional), sub: true },
              { label: 'Pendentes (já lançadas)', value: formatCurrency(props.summary.totalPending ?? 0) }
            ] as Detail[]
          },
          {
            label: 'A lançar · OS em andamento', value: formatCurrency(unlaunched.value.inProgress.total), icon: 'i-lucide-wrench', color: 'text-amber-500', bg: 'bg-amber-500/10',
            description: `${plural(unlaunched.value.inProgress.orders, 'OS', 'OS')} ainda não concluídas`,
            hint: 'Comissão estimada das OS ainda em andamento (Aberta, Em andamento ou Aguardando peça). Só pode ser lançada depois que a OS for concluída, e os itens ainda podem mudar. Não inclui orçamentos nem OS canceladas. A Visão Geral soma em "Custo estimado".',
            details: [
              { label: 'OS em andamento com comissão', value: String(unlaunched.value.inProgress.orders) },
              { label: 'Estimativa total', value: formatCurrency(unlaunched.value.inProgress.total) }
            ] as Detail[]
          }
        ]
      : props.summary.unlaunchedUnavailable
        ? [{
            label: 'A lançar (estimativa)', value: '-', icon: 'i-lucide-hourglass', color: 'text-amber-500', bg: 'bg-amber-500/10',
            description: 'indisponível no momento',
            hint: 'Não foi possível calcular a comissão das OS ainda sem comissão lançada. Tente novamente; os demais valores não são afetados.',
            details: [] as Detail[]
          }]
        : []),
    {
      label: `Pendentes há +${OLD_COMMISSION_THRESHOLD_DAYS} dias`, value: formatCurrency(overdue.value.total), icon: 'i-lucide-alarm-clock', color: 'text-error', bg: 'bg-error/10',
      description: plural(overdue.value.count, 'comissão', 'comissões'),
      hint: `Comissões pendentes com data de referência há mais de ${OLD_COMMISSION_THRESHOLD_DAYS} dias.`,
      details: [
        { label: 'Quantidade', value: String(overdue.value.count) },
        { label: 'Total pendente', value: formatCurrency(props.summary.totalPending ?? 0) }
      ] as Detail[]
    },
    {
      label: 'Funcionários', value: employeeCount.value, icon: 'i-lucide-users', color: 'text-info', bg: 'bg-info/10',
      description: 'com comissão',
      hint: 'Maiores totais de comissão no período.',
      details: topEmployees('total').map(d => ({ ...d, sub: false })) as Detail[]
    },
    {
      label: 'Média por funcionário', value: formatCurrency(averagePerEmployee.value), icon: 'i-lucide-scale', color: 'text-info', bg: 'bg-info/10',
      description: 'total ÷ funcionários',
      hint: 'Total de comissões dividido pelos funcionários com comissão > 0.',
      details: [
        { label: 'Total comissões', value: formatCurrency(props.summary.totalCommissions ?? 0) },
        { label: 'Funcionários na base', value: String(averageBase.value) }
      ] as Detail[]
    }
  ]
})
</script>

<template>
  <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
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
        class="cursor-help"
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

      <template #content>
        <div class="p-3 space-y-2 text-sm">
          <p class="font-semibold">
            {{ stat.label }}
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
