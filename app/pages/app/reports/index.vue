<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { ActionCode } from '~/constants/action-codes'

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.REPORTS_VIEW
})
useSeoMeta({ title: 'Relatórios - Visão Geral' })

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server
  ? useRequestHeaders(['cookie'])
  : undefined

const { dateFrom, dateTo } = useReportDateRange()
const { can } = useWorkshopPermissions()
const canSeeCommissions = computed(() => can(ActionCode.REPORTS_COMMISSIONS))
// Chaves de KPI cujo popover tem comissões (link para o relatório, mesmo período).
const COMMISSION_KPIS = ['cost']
// Com mouse o detalhe abre ao passar o cursor; em tela de toque, ao tocar no card.
const canHover = useMediaQuery('(hover: hover)')

interface ChartPoint {
  name: string
  revenue: number
  cost: number
}
interface TopItem {
  name: string
  count: number
}
interface CostGroup {
  group: string
  label: string
  inResult: boolean
  count: number
  amount: number
}
interface StatusRow {
  status: string
  count: number
  revenue: number
  cost: number
}
interface Breakdown {
  completedByStatus: StatusRow[]
  costs: {
    paidExpenses: number
    paidExpensesCount: number
    itemsCost: number
    itemsCostOrders: number
    completedWithoutCompletionDate: number
    paidGroups: CostGroup[]
    paidOutsideResult: number
    paidOutsideResultCount: number
  }
}
interface PaymentsSummary {
  receivedCompleted: number
  pendingCompleted: number
  ordersPaid: number
  ordersPartial: number
  ordersUnpaid: number
  advancesInProgress: number
  advanceOrders: number
}
interface Overview {
  payments: PaymentsSummary | null
  grossRevenue: number
  totalCosts: number
  netProfit: number
  profitMargin: number
  averageTicket: number
  activeClients: number
  totalOrders: number
  newClients: number
  breakdown: Breakdown
  chartData: ChartPoint[]
  monthlyChart: ChartPoint[]
  topItems: TopItem[]
}

const { data, status } = await useAsyncData(
  () => `report-overview-${dateFrom.value}-${dateTo.value}`,
  () =>
    requestFetch<{ data: { overview: Overview } }>('/api/reports/overview', {
      headers: requestHeaders,
      query: { dateFrom: dateFrom.value, dateTo: dateTo.value }
    }),
  { watch: [dateFrom, dateTo] }
)

const overview = computed(() => data.value?.data?.overview)
// Gráfico: últimos 12 meses (independe do período dos filtros).
const chartData = computed(() => overview.value?.monthlyChart ?? [])
const topItems = computed(() => overview.value?.topItems ?? [])

const barCategories = computed(() => chartData.value.map(d => d.name))
const barSeries = computed(() => [
  { name: 'Faturamento', data: chartData.value.map(d => d.revenue) },
  { name: 'Custo', data: chartData.value.map(d => d.cost) }
])

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  })
}
// Valor dos cards de pagamento: "-" quando a consulta complementar não respondeu.
function paymentsValue(v?: number) {
  return overview.value?.payments ? formatCurrency(v ?? 0) : '-'
}
function formatPercent(v: number) {
  return `${parseFloat(String(v || 0)).toFixed(1)}%`
}

const STATUS_LABELS: Record<string, string> = {
  completed: 'Concluída',
  invoiced: 'Faturada',
  delivered: 'Entregue',
  open: 'Aberta',
  in_progress: 'Em andamento',
  waiting_for_part: 'Aguardando peça'
}

interface KpiDetail { label: string, value: string, note?: string, sub?: boolean, muted?: boolean }

function statusDetails(rows: StatusRow[] = []): KpiDetail[] {
  return rows.map(r => ({
    label: STATUS_LABELS[r.status] ?? r.status,
    note: `${r.count} ${r.count === 1 ? 'ordem' : 'ordens'}`,
    value: formatCurrency(r.revenue)
  }))
}

// Detalhes exibidos no popover de cada card (por status da OS e por origem do custo).
const kpiDetails = computed<Record<string, KpiDetail[]>>(() => {
  const b = overview.value?.breakdown
  const c = b?.costs
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const groupLines = (groups: CostGroup[]): KpiDetail[] => groups.map(g => ({
    label: g.label,
    note: plural(g.count, 'registro', 'registros'),
    value: formatCurrency(g.amount),
    sub: true
  }))
  const costLines = (orders: number, ordersCount: number, expenses: number, expensesCount: number, groups: CostGroup[], ordersLabel: string, expensesLabel: string): KpiDetail[] => {
    const lines: KpiDetail[] = [
      { label: ordersLabel, note: plural(ordersCount, 'ordem', 'ordens'), value: formatCurrency(orders) },
      { label: expensesLabel, note: plural(expensesCount, 'registro', 'registros'), value: formatCurrency(expenses) },
      ...groupLines(groups.filter(g => g.inResult))
    ]
    // Pagos que NÃO entram no lucro (investimento, dívidas, retirada do sócio, compra de peças): só informativo,
    // para o dono não achar que esse dinheiro sumiu.
    const outside = groups.filter(g => !g.inResult)
    if (outside.length) {
      lines.push(
        {
          label: 'Pago, mas fora do lucro',
          note: plural(outside.reduce((a, g) => a + g.count, 0), 'registro', 'registros'),
          value: formatCurrency(outside.reduce((a, g) => a + g.amount, 0)),
          muted: true
        },
        ...groupLines(outside).map(l => ({ ...l, muted: true }))
      )
    }
    return lines
  }
  return {
    ...paymentDetails.value,
    revenue: statusDetails(b?.completedByStatus),
    cost: costLines(c?.itemsCost ?? 0, c?.itemsCostOrders ?? 0, c?.paidExpenses ?? 0, c?.paidExpensesCount ?? 0, c?.paidGroups ?? [], 'Peças das ordens concluídas', 'Despesas pagas (Financeiro)')
  }
})

// Pagamentos das ordens concluídas: quanto do faturamento já virou dinheiro e quanto ainda falta receber.
const paymentDetails = computed<Record<string, KpiDetail[]>>(() => {
  const p = overview.value?.payments
  if (!p) return {}
  const orders = p.ordersPaid + p.ordersPartial + p.ordersUnpaid
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const gross = overview.value?.grossRevenue ?? 0
  return {
    received: [
      { label: 'Faturamento do período', value: formatCurrency(gross), note: plural(orders, 'ordem', 'ordens') },
      { label: 'Já recebido', value: formatCurrency(p.receivedCompleted) },
      { label: 'Falta receber', value: formatCurrency(p.pendingCompleted) }
    ],
    toReceive: [
      { label: 'Ordens com pagamento parcial', value: String(p.ordersPartial) },
      { label: 'Ordens sem nenhum pagamento', value: String(p.ordersUnpaid) }
    ],
    paidOrders: [
      { label: 'Pagas por completo', value: String(p.ordersPaid) },
      { label: 'Pagamento parcial', value: String(p.ordersPartial) },
      { label: 'Sem pagamento', value: String(p.ordersUnpaid) }
    ],
    advances: [
      { label: 'Ordens com valor já recebido', value: String(p.advanceOrders) }
    ]
  }
})

// Cada card tem `key` estável (usada nos detalhes e no link de comissões), `sub` (a base do número, em uma linha),
// e `hint` (a explicação mostrada no detalhe do card).
const kpiGroups = computed(() => {
  const ov = overview.value
  const profit = ov?.netProfit ?? 0
  const margin = ov?.profitMargin ?? 0
  const hasRevenue = (ov?.grossRevenue ?? 0) > 0
  // Verde quando sobra dinheiro, vermelho quando falta.
  const profitColor = profit < 0 ? 'text-red-500' : 'text-green-600'
  return [
    {
      title: 'Resultado',
      icon: 'i-lucide-scale',
      items: [
        {
          key: 'revenue',
          label: 'Faturamento do período',
          sub: 'ordens concluídas',
          value: formatCurrency(ov?.grossRevenue ?? 0),
          icon: 'i-lucide-trending-up',
          color: 'text-green-600',
          hint: 'Soma do valor das ordens Concluídas, Faturadas ou Entregues com data de conclusão dentro do período.'
        },
        {
          key: 'cost',
          label: 'Gastos pagos',
          sub: 'despesas pagas + peças das ordens',
          value: formatCurrency(ov?.totalCosts ?? 0),
          icon: 'i-lucide-receipt',
          color: 'text-red-500',
          hint: 'Despesas pagas (tipo despesa, status Pago, pela data de pagamento no período; sem data, pelo vencimento) + custo das peças/itens das ordens finalizadas com conclusão no período.'
        },
        {
          key: 'profit',
          label: 'Lucro do período',
          sub: 'faturamento − gastos pagos',
          value: formatCurrency(profit),
          icon: 'i-lucide-circle-dollar-sign',
          color: profitColor,
          hint: 'Faturamento do período − Gastos pagos. Fica negativo quando os gastos superam o faturamento.'
        },
        {
          key: 'margin',
          label: 'Margem de lucro',
          value: hasRevenue ? formatPercent(margin) : '-',
          icon: 'i-lucide-percent',
          color: profitColor,
          hint: 'Lucro do período ÷ Faturamento do período × 100. Mostra "-" quando não há faturamento no período.'
        }
      ]
    },
    {
      title: 'Pagamentos',
      icon: 'i-lucide-hand-coins',
      items: [
        {
          key: 'received',
          label: 'Já recebido',
          sub: 'das ordens concluídas',
          value: paymentsValue(ov?.payments?.receivedCompleted),
          icon: 'i-lucide-circle-check',
          color: 'text-green-600',
          hint: 'Soma dos recebimentos registrados em cada ordem concluída do período (direto ou pelas parcelas), nunca acima do valor da ordem.'
        },
        {
          key: 'toReceive',
          label: 'Falta receber',
          sub: 'das ordens concluídas',
          value: paymentsValue(ov?.payments?.pendingCompleted),
          icon: 'i-lucide-clock',
          color: 'text-amber-500',
          hint: 'Faturamento do período − Já recebido. Não inclui ordens em andamento.'
        },
        {
          key: 'paidOrders',
          label: 'Ordens pagas por completo',
          sub: 'das ordens concluídas',
          value: ov?.payments
            ? `${ov.payments.ordersPaid} de ${ov.payments.ordersPaid + ov.payments.ordersPartial + ov.payments.ordersUnpaid}`
            : '-',
          icon: 'i-lucide-badge-check',
          color: 'text-primary',
          hint: 'Ordens concluídas do período com o valor total recebido ÷ total de ordens concluídas do período.'
        },
        {
          key: 'advances',
          label: 'Entradas de ordens abertas',
          sub: 'dinheiro recebido, fora do lucro',
          value: paymentsValue(ov?.payments?.advancesInProgress),
          icon: 'i-lucide-piggy-bank',
          color: 'text-teal-600',
          hint: 'Valor recebido em ordens Abertas, Em andamento ou Aguardando peça com entrada no período.'
        }
      ]
    },
    {
      title: 'Operação',
      icon: 'i-lucide-wrench',
      items: [
        {
          key: 'avgTicket',
          label: 'Valor médio por ordem',
          sub: 'por ordem concluída',
          value: formatCurrency(ov?.averageTicket ?? 0),
          icon: 'i-lucide-tag',
          color: 'text-orange-500',
          hint: 'Faturamento do período ÷ número de ordens concluídas no período.'
        },
        {
          key: 'activeClients',
          label: 'Clientes ativos',
          sub: 'com ordem concluída',
          value: String(ov?.activeClients ?? 0),
          icon: 'i-lucide-users',
          color: 'text-primary',
          hint: 'Clientes distintos com ao menos uma ordem Concluída, Faturada ou Entregue no período.'
        },
        {
          key: 'finishedOrders',
          label: 'Ordens finalizadas',
          sub: 'concluídas, faturadas ou entregues',
          value: String(ov?.totalOrders ?? 0),
          icon: 'i-lucide-check-circle-2',
          color: 'text-green-600',
          hint: 'Ordens com status Concluída, Faturada ou Entregue e data de conclusão dentro do período.'
        },
        {
          key: 'newClients',
          label: 'Novos clientes',
          sub: 'cadastrados no período',
          value: String(ov?.newClients ?? 0),
          icon: 'i-lucide-user-plus',
          color: 'text-primary',
          hint: 'Clientes com data de cadastro dentro do período selecionado.'
        }
      ]
    }
  ]
})
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <AppPageHeader title="Visão Geral" />
    </template>

    <template #body>
      <div class="p-4 pb-0">
        <UCard :ui="{ body: 'p-3' }">
          <div class="space-y-3 grid grid-cols-2">
            <div class="flex items-center gap-2 text-muted col-span-2">
              <UIcon name="i-lucide-filter" class="size-4" />
              <span class="text-sm font-medium">Filtros</span>
            </div>
            <UiDateRangePicker
              v-model:from="dateFrom"
              v-model:to="dateTo"
              label="Período"
              class="w-full sm:w-auto"
            />
          </div>
        </UCard>
      </div>
      <div v-if="status === 'pending'" class="p-6 space-y-4">
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
          <USkeleton v-for="i in 8" :key="i" class="h-20 rounded-xl" />
        </div>
        <USkeleton class="h-64 rounded-xl" />
        <USkeleton class="h-40 rounded-xl" />
      </div>

      <div v-else class="p-4 space-y-4 pt-0">
        <!-- KPI Cards -->
        <section
          v-for="group in kpiGroups"
          :key="group.title"
          class="space-y-2"
        >
          <div class="flex items-center gap-2 text-muted">
            <UIcon :name="group.icon" class="size-4 shrink-0" />
            <h2 class="text-xs font-semibold uppercase tracking-wide">
              {{ group.title }}
            </h2>
          </div>
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <UPopover
              v-for="kpi in group.items"
              :key="kpi.key"
              :mode="canHover ? 'hover' : 'click'"
              :open-delay="150"
              :content="{ side: 'bottom' }"
              :ui="{ content: 'max-w-sm' }"
            >
              <UCard tabindex="0" class="cursor-help">
                <div class="flex items-center gap-3">
                  <div
                    class="size-9 rounded-xl flex items-center justify-center bg-elevated shrink-0"
                  >
                    <UIcon :name="kpi.icon" class="size-5" :class="kpi.color" />
                  </div>
                  <div class="min-w-0">
                    <p class="text-base font-bold leading-tight" :class="kpi.color">
                      {{ kpi.value }}
                    </p>
                    <p class="text-xs font-medium leading-tight">
                      {{ kpi.label }}
                    </p>
                    <p v-if="kpi.sub" class="text-[11px] text-muted leading-tight line-clamp-2">
                      {{ kpi.sub }}
                    </p>
                  </div>
                </div>
              </UCard>

              <template #content>
                <div class="p-3 space-y-2 text-sm">
                  <p class="font-semibold">
                    {{ kpi.label }}
                  </p>
                  <ul v-if="kpiDetails[kpi.key]?.length" class="divide-y divide-default">
                    <li
                      v-for="(d, idx) in kpiDetails[kpi.key]"
                      :key="`${idx}-${d.label}`"
                      class="flex items-baseline justify-between gap-4 py-1"
                      :class="[d.sub ? 'pl-4 text-muted text-xs' : '', d.muted && !d.sub ? 'text-muted text-xs' : '']"
                    >
                      <span>
                        {{ d.label }}
                        <span v-if="d.note" class="text-xs text-muted">· {{ d.note }}</span>
                      </span>
                      <span class="font-medium tabular-nums">{{ d.value }}</span>
                    </li>
                  </ul>
                  <p class="text-xs text-muted">
                    {{ kpi.hint }}
                  </p>
                  <NuxtLink
                    v-if="canSeeCommissions && COMMISSION_KPIS.includes(kpi.key)"
                    to="/app/reports/commissions"
                    class="text-xs text-primary hover:underline"
                  >
                    Ver comissões do período
                  </NuxtLink>
                </div>
              </template>
            </UPopover>
          </div>
          <p v-if="group.note" class="text-xs text-muted">
            {{ group.note }}
          </p>
        </section>

        <div class="grid gap-4 grid-cols-1 md:grid-cols-6 items-stretch">
          <!-- Revenue vs Cost Chart -->
          <div class="md:col-span-4 flex flex-col">
            <UCard class="flex-1">
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon
                    name="i-lucide-bar-chart-2"
                    class="size-4 text-primary shrink-0"
                  />
                  <p class="text-sm font-semibold">
                    Faturamento vs Custo
                  </p>
                </div>
              </template>
              <ChartsBar
                :categories="barCategories"
                :series="barSeries"
                :height="240"
                :colors="['#22c55e', '#f87171']"
                :format-value="formatCurrency"
              />
            </UCard>
          </div>

          <!-- Top Items -->
          <div class="md:col-span-2 flex flex-col">
            <UCard v-if="topItems.length" class="flex-1">
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon
                    name="i-lucide-list-checks"
                    class="size-4 text-primary shrink-0"
                  />
                  <p class="text-sm font-semibold">
                    Itens mais vendidos
                  </p>
                </div>
              </template>
              <div class="divide-y divide-default">
                <div
                  v-for="(item, i) in topItems.slice(0, 10)"
                  :key="item.name"
                  class="flex items-center gap-3 py-2"
                >
                  <span
                    class="text-muted text-xs w-5 text-right shrink-0 font-medium"
                  >{{ i + 1 }}</span>
                  <span class="flex-1 text-sm truncate">{{ item.name }}</span>
                  <UBadge
                    :label="`${item.count}×`"
                    color="primary"
                    variant="subtle"
                    size="xs"
                  />
                </div>
              </div>
            </UCard>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
