<script setup lang="ts">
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
// Rótulos de KPI cujo popover tem comissões (link para o relatório, mesmo período).
const COMMISSION_KPIS = ['Custo bruto', 'Custo estimado', 'Custo total previsto']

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
  estimatedByStatus: StatusRow[]
  costs: {
    paidExpenses: number
    paidExpensesCount: number
    itemsCost: number
    itemsCostOrders: number
    completedWithoutCompletionDate: number
    pendingExpenses: number
    pendingExpensesCount: number
    estimatedItemsCost: number
    estimatedItemsCostOrders: number
    commissions: {
      paid: number
      paidCount: number
      pending: number
      pendingCount: number
      unlaunched: number
      unlaunchedOrders: number
      unlaunchedCompleted: number
      unlaunchedCompletedReleasable: number
      unlaunchedCompletedAwaiting: number
      unlaunchedCompletedOrders: number
      unlaunchedInProgress: number
      unlaunchedInProgressOrders: number
    } | null
    paidGroups: CostGroup[]
    pendingGroups: CostGroup[]
    paidOutsideResult: number
    paidOutsideResultCount: number
    pendingOutsideResult: number
    pendingOutsideResultCount: number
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
  estimatedRevenue: number
  projectedRevenue: number
  totalCosts: number
  estimatedCosts: number
  projectedCosts: number
  estimatedProfit: number
  projectedProfit: number
  projectedProfitMargin: number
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

interface KpiDetail { label: string, value: string, note?: string, sub?: boolean }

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
  const mergeGroups = (...lists: CostGroup[][]): CostGroup[] => {
    const map = new Map<string, CostGroup>()
    for (const g of lists.flat()) {
      const cur = map.get(g.group) ?? { ...g, count: 0, amount: 0 }
      cur.count += g.count
      cur.amount += g.amount
      map.set(g.group, cur)
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount)
  }
  const groupLines = (groups: CostGroup[]): KpiDetail[] => groups.map(g => ({
    label: g.label,
    note: plural(g.count, 'registro', 'registros'),
    value: formatCurrency(g.amount),
    sub: true
  }))
  const cm = c?.commissions
  const costLines = (orders: number, ordersCount: number, expenses: number, expensesCount: number, groups: CostGroup[], ordersLabel: string, expensesLabel: string, extra: KpiDetail[] = []): KpiDetail[] => [
    { label: ordersLabel, note: plural(ordersCount, 'ordem', 'ordens'), value: formatCurrency(orders) },
    { label: expensesLabel, note: plural(expensesCount, 'registro', 'registros'), value: formatCurrency(expenses) },
    ...groupLines(groups.filter(g => g.inResult)),
    ...extra
  ]
  // Comissões pagas já estão nas despesas pagas (grupo Pessoal): sem linha própria. Pendentes e a lançar somam no estimado.
  const estimatedCommissionLines: KpiDetail[] = cm
    ? [
        { label: 'Comissões pendentes', note: plural(cm.pendingCount, 'registro', 'registros'), value: formatCurrency(cm.pending) },
        { label: 'Comissões a lançar · OS concluídas', note: plural(cm.unlaunchedCompletedOrders, 'ordem', 'ordens'), value: formatCurrency(cm.unlaunchedCompleted) },
        { label: 'Comissões a lançar · OS em andamento', note: plural(cm.unlaunchedInProgressOrders, 'ordem', 'ordens'), value: formatCurrency(cm.unlaunchedInProgress) }
      ]
    : [{ label: 'Comissões', note: 'indisponível no momento', value: '-' }]
  return {
    ...paymentDetails.value,
    'Receita bruta': [
      ...statusDetails(b?.completedByStatus),
      ...((c?.completedWithoutCompletionDate ?? 0) > 0
        ? [{ label: 'OS sem data de conclusão (usada a entrada)', note: plural(c!.completedWithoutCompletionDate, 'ordem', 'ordens'), value: '', sub: true }]
        : [])
    ],
    'Receita estimada': statusDetails(b?.estimatedByStatus),
    'Receita total prevista': statusDetails([...(b?.completedByStatus ?? []), ...(b?.estimatedByStatus ?? [])]),
    'Custo bruto': costLines(c?.itemsCost ?? 0, c?.itemsCostOrders ?? 0, c?.paidExpenses ?? 0, c?.paidExpensesCount ?? 0, c?.paidGroups ?? [], 'Peças das OS finalizadas', 'Financeiro'),
    'Custo estimado': costLines(c?.estimatedItemsCost ?? 0, c?.estimatedItemsCostOrders ?? 0, c?.pendingExpenses ?? 0, c?.pendingExpensesCount ?? 0, c?.pendingGroups ?? [], 'Peças das OS em andamento', 'Financeiro', estimatedCommissionLines),
    'Custo total previsto': costLines(
      (c?.itemsCost ?? 0) + (c?.estimatedItemsCost ?? 0),
      (c?.itemsCostOrders ?? 0) + (c?.estimatedItemsCostOrders ?? 0),
      (c?.paidExpenses ?? 0) + (c?.pendingExpenses ?? 0),
      (c?.paidExpensesCount ?? 0) + (c?.pendingExpensesCount ?? 0),
      mergeGroups(c?.paidGroups ?? [], c?.pendingGroups ?? []),
      'Peças das OS',
      'Financeiro',
      estimatedCommissionLines
    )
  }
})

// Pagamentos das OS finalizadas: o que a Receita bruta já virou dinheiro e o que ainda falta receber.
const paymentDetails = computed<Record<string, KpiDetail[]>>(() => {
  const p = overview.value?.payments
  if (!p) return {}
  const orders = p.ordersPaid + p.ordersPartial + p.ordersUnpaid
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const gross = overview.value?.grossRevenue ?? 0
  return {
    'Recebido das OS': [
      { label: 'Receita bruta', value: formatCurrency(gross), note: plural(orders, 'ordem', 'ordens') },
      { label: 'Já recebido', value: formatCurrency(p.receivedCompleted) },
      { label: 'Falta receber', value: formatCurrency(p.pendingCompleted) }
    ],
    'A receber das OS': [
      { label: 'Ordens com pagamento parcial', value: String(p.ordersPartial) },
      { label: 'Ordens sem nenhum pagamento', value: String(p.ordersUnpaid) }
    ],
    'OS quitadas': [
      { label: 'Quitadas', value: String(p.ordersPaid) },
      { label: 'Pagamento parcial', value: String(p.ordersPartial) },
      { label: 'Sem pagamento', value: String(p.ordersUnpaid) }
    ],
    'Adiantamentos em andamento': [
      { label: 'OS com valor já recebido', value: String(p.advanceOrders) }
    ]
  }
})

const kpiGroups = computed(() => [
  {
    title: 'Receitas',
    icon: 'i-lucide-wallet',
    items: [
      {
        label: 'Receita bruta',
        value: formatCurrency(overview.value?.grossRevenue ?? 0),
        icon: 'i-lucide-trending-up',
        color: 'text-green-600',
        hint: 'Soma do valor total das ordens de serviço finalizadas (status Concluída, Faturada ou Entregue) cuja data de conclusão está dentro do período selecionado.'
      },
      {
        label: 'Receita estimada',
        value: formatCurrency(overview.value?.estimatedRevenue ?? 0),
        icon: 'i-lucide-hourglass',
        color: 'text-amber-500',
        hint: 'Soma do valor total das ordens ainda em andamento (status Aberta, Em andamento ou Aguardando peça) com data de entrada no período. Não inclui orçamentos, ordens canceladas nem finalizadas (essas já estão na Receita bruta). É uma previsão e não entra no Lucro líquido.'
      },
      {
        label: 'Receita total prevista',
        value: formatCurrency(overview.value?.projectedRevenue ?? 0),
        icon: 'i-lucide-sigma',
        color: 'text-teal-600',
        hint: 'Receita bruta + Receita estimada: o que já foi faturado em ordens finalizadas somado ao que ainda deve entrar das ordens em andamento no período. Orçamentos e ordens canceladas não entram.'
      }
    ]
  },
  {
    title: 'Custos',
    icon: 'i-lucide-receipt',
    items: [
      {
        label: 'Custo bruto',
        value: formatCurrency(overview.value?.totalCosts ?? 0),
        icon: 'i-lucide-receipt',
        color: 'text-red-500',
        hint: 'Despesas pagas (lançamentos financeiros do tipo despesa com status Pago, com vencimento no período) + custo de peças/itens das ordens finalizadas (Concluída, Faturada ou Entregue, com data de conclusão no período). As comissões pagas já estão nas despesas pagas, e o vencimento de uma comissão paga pelo sistema é o dia do pagamento. Inclui também bônus, salários e adiantamentos pagos (grupo Pessoal), que o relatório de Comissões não soma.'
      },
      {
        label: 'Custo estimado',
        value: formatCurrency(overview.value?.estimatedCosts ?? 0),
        icon: 'i-lucide-clock-alert',
        color: 'text-orange-600',
        hint: 'Despesas ainda a pagar (status Pendente, Parcial ou Vencido, com vencimento no período) + custo de peças/itens das ordens em andamento (Aberta, Em andamento ou Aguardando peça, com data de entrada no período) + comissões ainda não pagas das OS do período (Concluída, Faturada ou Entregue pela data de conclusão; Aberta, Em andamento ou Aguardando peça pela data de entrada): as já lançadas como pendentes e o valor calculado das OS cuja comissão ainda não foi lançada. Não inclui OS canceladas nem orçamentos, nem bônus. Em despesas parciais, considera o valor total do lançamento.'
      },
      {
        label: 'Custo total previsto',
        value: formatCurrency(overview.value?.projectedCosts ?? 0),
        icon: 'i-lucide-sigma',
        color: 'text-rose-600',
        hint: 'Custo bruto + Custo estimado (Peças e materiais, Investimento, Retirada do sócio e Dívidas e financiamentos não entram; o custo das peças já vem das ordens de serviço).'
      }
    ]
  },
  {
    title: 'Lucro',
    icon: 'i-lucide-scale',
    items: [
      {
        label: 'Lucro líquido',
        value: formatCurrency(overview.value?.netProfit ?? 0),
        icon: 'i-lucide-circle-dollar-sign',
        color: 'text-blue-600',
        hint: 'Receita bruta − Custo bruto (despesas pagas + custo das OS finalizadas). Fica negativo quando os custos superam o faturamento das ordens finalizadas.'
      },
      {
        label: 'Lucro estimado',
        value: formatCurrency(overview.value?.estimatedProfit ?? 0),
        icon: 'i-lucide-hourglass',
        color: 'text-amber-500',
        hint: 'Receita estimada − Custo estimado: o resultado previsto das ordens em andamento e das despesas ainda a pagar no período.'
      },
      {
        label: 'Lucro total previsto',
        value: formatCurrency(overview.value?.projectedProfit ?? 0),
        icon: 'i-lucide-sigma',
        color: 'text-teal-600',
        hint: 'Lucro líquido + Lucro estimado, ou seja, Receita total prevista − Custo total previsto.'
      },
      {
        label: 'Margem de lucro previsto',
        value: (overview.value?.projectedRevenue ?? 0) > 0 ? formatPercent(overview.value?.projectedProfitMargin ?? 0) : '-',
        icon: 'i-lucide-percent',
        color: 'text-purple-600',
        hint: 'Lucro total previsto ÷ Receita total prevista × 100. Exibe "-" quando não há receita prevista no período.'
      }
    ]
  },
  {
    title: 'Pagamentos',
    icon: 'i-lucide-hand-coins',
    items: [
      {
        label: 'Recebido das OS',
        value: paymentsValue(overview.value?.payments?.receivedCompleted),
        icon: 'i-lucide-circle-check',
        color: 'text-green-600',
        hint: 'Quanto das ordens finalizadas (Concluída, Faturada ou Entregue, com data de conclusão no período) já foi pago pelos clientes. Soma os recebimentos registrados em cada OS (direto ou pelas parcelas), nunca acima do valor da OS.'
      },
      {
        label: 'A receber das OS',
        value: paymentsValue(overview.value?.payments?.pendingCompleted),
        icon: 'i-lucide-clock',
        color: 'text-amber-500',
        hint: 'Receita bruta − Recebido das OS: o que as ordens finalizadas do período já valem e ainda não foi pago. Inclui parcelas vencidas e a vencer. Não inclui ordens em andamento.'
      },
      {
        label: 'OS quitadas',
        value: overview.value?.payments
          ? `${overview.value.payments.ordersPaid} de ${overview.value.payments.ordersPaid + overview.value.payments.ordersPartial + overview.value.payments.ordersUnpaid}`
          : '-',
        icon: 'i-lucide-badge-check',
        color: 'text-primary',
        hint: 'Quantas ordens finalizadas do período estão totalmente pagas, em relação ao total de ordens finalizadas. As demais têm pagamento parcial ou nenhum pagamento (veja o detalhe).'
      },
      {
        label: 'Adiantamentos em andamento',
        value: paymentsValue(overview.value?.payments?.advancesInProgress),
        icon: 'i-lucide-piggy-bank',
        color: 'text-teal-600',
        hint: 'Valor já recebido (entrada ou adiantamento) em ordens que ainda estão em andamento (Aberta, Em andamento ou Aguardando peça). Informativo: não soma na Receita bruta nem no Lucro líquido, pois a ordem ainda não foi finalizada.'
      }
    ]
  },
  {
    title: 'Operação',
    icon: 'i-lucide-wrench',
    items: [
      {
        label: 'Ticket médio',
        value: formatCurrency(overview.value?.averageTicket ?? 0),
        icon: 'i-lucide-tag',
        color: 'text-orange-500',
        hint: 'Receita bruta ÷ número de ordens finalizadas no período.'
      },
      {
        label: 'Clientes ativos',
        value: String(overview.value?.activeClients ?? 0),
        icon: 'i-lucide-users',
        color: 'text-primary',
        hint: 'Quantidade de clientes distintos com pelo menos uma ordem finalizada no período.'
      },
      {
        label: 'Ordens finalizadas',
        value: String(overview.value?.totalOrders ?? 0),
        icon: 'i-lucide-check-circle-2',
        color: 'text-green-600',
        hint: 'Quantidade de ordens com status Concluída, Faturada ou Entregue e data de conclusão dentro do período.'
      },
      {
        label: 'Novos clientes',
        value: String(overview.value?.newClients ?? 0),
        icon: 'i-lucide-user-plus',
        color: 'text-primary',
        hint: 'Clientes cadastrados dentro do período selecionado.'
      }
    ]
  }
])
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
              :key="kpi.label"
              mode="hover"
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
                    <p class="text-xs text-muted truncate">
                      {{ kpi.label }}
                    </p>
                  </div>
                </div>
              </UCard>

              <template #content>
                <div class="p-3 space-y-2 text-sm">
                  <p class="font-semibold">
                    {{ kpi.label }}
                  </p>
                  <ul v-if="kpiDetails[kpi.label]?.length" class="divide-y divide-default">
                    <li
                      v-for="(d, idx) in kpiDetails[kpi.label]"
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
                    {{ kpi.hint }}
                  </p>
                  <NuxtLink
                    v-if="canSeeCommissions && COMMISSION_KPIS.includes(kpi.label)"
                    to="/app/reports/commissions"
                    class="text-xs text-primary hover:underline"
                  >
                    Ver comissões do período
                  </NuxtLink>
                </div>
              </template>
            </UPopover>
          </div>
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
