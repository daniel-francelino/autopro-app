<script setup lang="ts">
// Aba "Mensal" do Lucro (docs/product/profit-report-spec.md). Mesma definição de lucro da Visão Geral com período = um mês.
interface WaterfallStep { label: string, value: number, kind: 'total' | 'delta' }
type MonthStatus = 'realized' | 'partial' | 'future'
interface GroupRow { group: string, label: string, count: number, amount: number }
interface Monthly {
  month: string
  from: string
  to: string
  asOf: string
  status: MonthStatus
  hasData: boolean
  realized: null | { revenue: number, itemsCost: number, commissions: number, expenses: number, totalCosts: number, netProfit: number, margin: number | null, orderCount: number }
  forecast: null | { revenue: number, itemsCost: number, commissions: number, expenses: number, totalCosts: number, profit: number }
  forecastAvailable: boolean
  projected: null | { revenue: number, totalCosts: number, profit: number, margin: number | null }
  groups: { paid: GroupRow[], pending: GroupRow[] }
  outsideResult: { paid: number, paidCount: number, pending: number, pendingCount: number, groups: Array<GroupRow & { status: 'paid' | 'pending' }> }
  daily: Array<{ day: string, revenue: number, cost: number, accRevenue: number, accCost: number }>
  info: null | {
    orderTaxes: number
    previousPendingExpenses: { count: number, amount: number }
    previousOpenOrders: { count: number, amount: number }
  }
  legacy: { ordersWithoutCompletionDate: number, paidWithoutPaymentDate: number }
}

const props = defineProps<{ month: string, target: number, invalidMonth?: boolean }>()
const target = computed(() => props.target)

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

// A chave muda com o mês: resposta antiga não sobrescreve a atual.
const { data, status, error, refresh } = useAsyncData(
  () => `report-profit-monthly-${props.month}`,
  () => requestFetch<{ data: { monthly: Monthly } }>('/api/reports/profit-monthly', {
    headers: requestHeaders,
    query: { month: props.month }
  }),
  { watch: [() => props.month] }
)
const monthly = computed(() => data.value?.data?.monthly)
const loading = computed(() => status.value === 'pending')
const failed = computed(() => !loading.value && !!error.value)

const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
function monthTitle(m: string) {
  return `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`
}
const EMPTY = '—'
const brl = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : `${v.toFixed(1).replace('.', ',')}%`
const dayLabel = (key?: string) => key ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : ''
const neg = (v: number | null | undefined) => v !== null && v !== undefined && v < 0 ? 'text-red-600 dark:text-red-400' : ''

const isPartial = computed(() => monthly.value?.status === 'partial')
const isFuture = computed(() => monthly.value?.status === 'future')

// Linhas da DRE: Realizado | Previsto | Total. Custos aparecem positivos; lucro = receita − custos.
interface DreRow { key: string, icon: string, label: string, hint: string, realized: number | null, forecast: number | null, total: number | null, strong?: boolean, money?: boolean, margin?: boolean }
const rows = computed<DreRow[]>(() => {
  const m = monthly.value
  if (!m) return []
  const r = m.realized
  const f = m.forecast
  const sum = (a: number | null | undefined, b: number | null | undefined) => (a === null || a === undefined || b === null || b === undefined ? null : Math.round((a + b) * 100) / 100)
  const line = (key: string, icon: string, label: string, hint: string, rv: number | undefined, fv: number | undefined, strong = false): DreRow => ({
    key, icon, label, hint, strong, money: true,
    realized: r ? (rv ?? 0) : null,
    forecast: f ? (fv ?? 0) : null,
    total: sum(r ? rv : null, f ? fv : null)
  })
  const out: DreRow[] = [
    line('revenue', 'i-lucide-banknote', 'Receita (OS concluídas)', 'Realizado: OS concluídas, faturadas ou entregues no mês, por data de conclusão. Previsto: OS em andamento do mês (estimativa; não é recebimento).', r?.revenue, f?.revenue),
    line('items', 'i-lucide-wrench', 'Peças das OS', 'Custo de peças das OS (realizado: concluídas; previsto: em andamento).', r?.itemsCost, f?.itemsCost),
    line('commissions', 'i-lucide-badge-dollar-sign', 'Comissões', 'Realizado: comissões pagas no mês do pagamento. Previsto: pendentes e a lançar do período. Cada comissão aparece uma vez.', r?.commissions, f?.commissions),
    line('expenses', 'i-lucide-wallet', 'Despesas', 'Realizado: despesas pagas no mês (data de pagamento), exceto comissões e grupos fora do resultado. Previsto: despesas a pagar com vencimento no mês.', r?.expenses, f?.expenses)
  ]
  const profitRow: DreRow = {
    key: 'profit', icon: 'i-lucide-trophy', label: 'Lucro', strong: true, money: true,
    hint: 'Receita menos peças, comissões e despesas. Realizado = Lucro da Visão Geral do mesmo mês. Base: venda por conclusão; despesas por pagamento. Não inclui orçamentos, OS canceladas nem grupos fora do resultado.',
    realized: r ? r.netProfit : null,
    forecast: f ? f.profit : null,
    total: m.projected ? m.projected.profit : null
  }
  const marginRow: DreRow = {
    key: 'margin', icon: 'i-lucide-percent', label: 'Margem', margin: true,
    hint: 'Lucro ÷ receita. "—" quando não há receita.',
    realized: r ? r.margin : null,
    forecast: f && f.revenue > 0 ? (f.profit / f.revenue) * 100 : null,
    total: m.projected ? m.projected.margin : null
  }
  return [...out, profitRow, marginRow]
})
function cell(row: DreRow, v: number | null) {
  return row.margin ? pct(v) : brl(v)
}

const steps = computed<WaterfallStep[]>(() => {
  const m = monthly.value
  if (!m?.realized) return []
  const r = m.realized
  const list: WaterfallStep[] = [
    { label: 'Receita', value: r.revenue, kind: 'total' },
    { label: 'Peças', value: -r.itemsCost, kind: 'delta' },
    { label: 'Comissões pagas', value: -r.commissions, kind: 'delta' },
    { label: 'Despesas pagas', value: -r.expenses, kind: 'delta' },
    { label: 'Lucro realizado', value: r.netProfit, kind: 'total' }
  ]
  if (m.forecast && m.projected) {
    list.push(
      { label: 'Receita prevista', value: m.forecast.revenue, kind: 'delta' },
      { label: 'Custos previstos', value: -m.forecast.totalCosts, kind: 'delta' },
      { label: 'Lucro projetado', value: m.projected.profit, kind: 'total' }
    )
  }
  return list
})

// KPIs agrupados como na Visão Geral: cada grupo é uma seção com cartões; o detalhe abre em popover.
const canHover = useMediaQuery('(hover: hover)')
interface KpiDetail { label: string, value: string }
interface Kpi { key: string, label: string, value: string, color: string, icon: string, hint: string, sub?: string, details: KpiDetail[] }
interface KpiGroup { key: string, title: string, icon: string, iconColor: string, note?: string, items: Kpi[] }
const profitColor = (v: number | null | undefined) => v === null || v === undefined ? '' : v < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'

const kpiGroups = computed<KpiGroup[]>(() => {
  const m = monthly.value
  if (!m || !m.hasData) return []
  const r = m.realized
  const f = m.forecast
  const p = m.projected
  const groups: KpiGroup[] = []

  if (r) {
    groups.push({
      key: 'realized',
      title: 'Realizado',
      icon: 'i-lucide-circle-check',
      iconColor: 'text-success',
      note: isPartial.value ? `Parcial até ${dayLabel(m.asOf)}: despesas do mês podem ainda não estar pagas.` : undefined,
      items: [
        { key: 'r-revenue', label: 'Receita', value: brl(r.revenue), color: 'text-primary', icon: 'i-lucide-banknote', sub: `${r.orderCount} OS concluídas`, hint: 'OS concluídas, faturadas ou entregues no mês, por data de conclusão. Não é recebimento em caixa.', details: [] },
        {
          key: 'r-costs',
          label: 'Custos',
          value: brl(r.totalCosts),
          color: 'text-orange-500',
          icon: 'i-lucide-receipt',
          hint: 'Peças das OS + comissões pagas + despesas pagas no mês (data de pagamento). Exclui grupos fora do resultado.',
          details: [
            { label: 'Peças das OS', value: brl(r.itemsCost) },
            { label: 'Comissões pagas', value: brl(r.commissions) },
            { label: 'Despesas pagas', value: brl(r.expenses) }
          ]
        },
        { key: 'r-profit', label: 'Lucro realizado', value: brl(r.netProfit), color: profitColor(r.netProfit), icon: 'i-lucide-trophy', hint: 'Receita menos peças, comissões e despesas. Igual ao Lucro da Visão Geral do mesmo mês. Não inclui orçamentos, OS canceladas nem grupos fora do resultado.', details: [] },
        { key: 'r-margin', label: 'Margem realizada', value: pct(r.margin), color: profitColor(r.margin), icon: 'i-lucide-percent', hint: 'Lucro ÷ receita. Aparece "—" quando não há receita no mês.', details: [] }
      ]
    })
  }

  const fMargin = f && f.revenue > 0 ? (f.profit / f.revenue) * 100 : null
  groups.push({
    key: 'forecast',
    title: isFuture.value ? 'Previsto (lançado)' : 'Previsto',
    icon: 'i-lucide-calendar-clock',
    iconColor: 'text-warning',
    items: f
      ? [
          { key: 'f-revenue', label: 'Receita (OS em andamento)', value: brl(f.revenue), color: 'text-primary', icon: 'i-lucide-banknote', hint: 'OS em andamento do mês. Estimativa; não é recebimento.', details: [] },
          {
            key: 'f-costs',
            label: 'Custos previstos',
            value: brl(f.totalCosts),
            color: 'text-orange-500',
            icon: 'i-lucide-receipt',
            hint: 'Peças das OS em andamento + comissões pendentes e a lançar + despesas a pagar com vencimento no mês.',
            details: [
              { label: 'Peças das OS', value: brl(f.itemsCost) },
              { label: 'Comissões previstas', value: brl(f.commissions) },
              { label: 'Despesas a pagar', value: brl(f.expenses) }
            ]
          },
          { key: 'f-profit', label: 'Lucro previsto', value: brl(f.profit), color: profitColor(f.profit), icon: 'i-lucide-trophy', hint: 'Receita prevista menos custos previstos.', details: [] },
          { key: 'f-margin', label: 'Margem prevista', value: pct(fMargin), color: profitColor(fMargin), icon: 'i-lucide-percent', hint: 'Lucro previsto ÷ receita prevista. "—" quando não há receita prevista.', details: [] }
        ]
      : [{ key: 'f-na', label: 'Previsto', value: 'Indisponível', color: 'text-muted', icon: 'i-lucide-triangle-alert', hint: 'As comissões previstas não puderam ser calculadas. Use "Tentar novamente" acima. O realizado não é afetado.', details: [] }]
  })

  if (p) {
    groups.push({
      key: 'projected',
      title: 'Projetado (realizado + previsto)',
      icon: 'i-lucide-telescope',
      iconColor: 'text-primary',
      items: [
        { key: 'p-revenue', label: 'Receita', value: brl(p.revenue), color: 'text-primary', icon: 'i-lucide-banknote', hint: 'Receita realizada + receita prevista.', details: [] },
        { key: 'p-costs', label: 'Custos', value: brl(p.totalCosts), color: 'text-orange-500', icon: 'i-lucide-receipt', hint: 'Custos realizados + custos previstos.', details: [] },
        { key: 'p-profit', label: 'Lucro projetado', value: brl(p.profit), color: profitColor(p.profit), icon: 'i-lucide-trophy', hint: 'Estimativa de fechamento do mês: lucro realizado + lucro previsto.', details: [] },
        { key: 'p-margin', label: 'Margem projetada', value: pct(p.margin), color: profitColor(p.margin), icon: 'i-lucide-percent', hint: 'Lucro projetado ÷ receita projetada.', details: [] }
      ]
    })
  }
  return groups
})

// Pagas + a pagar por grupo (grupos do Resultado, sem comissões). Soma = E + E_p (AC-M3.2).
const groupTable = computed(() => {
  const m = monthly.value
  if (!m) return []
  const map = new Map<string, { group: string, label: string, paid: number, pending: number }>()
  for (const g of m.groups.paid) map.set(g.group, { group: g.group, label: g.label, paid: g.amount, pending: 0 })
  for (const g of m.groups.pending) {
    const cur = map.get(g.group)
    if (cur) cur.pending = g.amount
    else map.set(g.group, { group: g.group, label: g.label, paid: 0, pending: g.amount })
  }
  return [...map.values()].sort((a, b) => (b.paid + b.pending) - (a.paid + a.pending) || a.label.localeCompare(b.label))
})

const hasOutside = computed(() => !!monthly.value && (monthly.value.outsideResult.paid !== 0 || monthly.value.outsideResult.pending !== 0))
const previousHasItems = computed(() => {
  const i = monthly.value?.info
  return !!i && (i.previousPendingExpenses.count > 0 || i.previousOpenOrders.count > 0)
})
</script>

<template>
  <div class="space-y-4 min-w-0">
    <UAlert
      v-if="invalidMonth"
      color="neutral"
      variant="subtle"
      icon="i-lucide-info"
      title="Mês inválido na URL; mostrando o mês corrente."
    />

    <!-- Carregando -->
    <div v-if="loading" class="space-y-4">
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <USkeleton v-for="i in 3" :key="i" class="h-32 rounded-xl" />
      </div>
      <USkeleton class="h-72 rounded-xl" />
      <USkeleton class="h-64 rounded-xl" />
    </div>

    <!-- Erro: nunca "sem dados" nem R$ 0,00 falso -->
    <UAlert
      v-else-if="failed || !monthly"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Não foi possível carregar o lucro do mês."
      description="Verifique sua conexão e tente novamente."
      :actions="[{ label: 'Tentar novamente', color: 'error', variant: 'outline', onClick: () => refresh() }]"
    />

    <template v-else>
      <UAlert
        v-if="isPartial"
        color="warning"
        variant="subtle"
        icon="i-lucide-clock"
        :title="`Parcial até ${dayLabel(monthly.asOf)}`"
        description="Despesas do mês podem ainda não estar pagas; o lucro é parcial."
      />
      <UAlert
        v-if="!monthly.hasData"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :title="`Nenhuma OS concluída, despesa paga ou prevista em ${monthTitle(monthly.month)}`"
      />
      <UAlert
        v-if="!monthly.forecastAvailable"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Previsto indisponível, tentar novamente."
        description="As comissões previstas não puderam ser calculadas. O realizado não é afetado."
        :actions="[{ label: 'Tentar novamente', color: 'warning', variant: 'outline', onClick: () => refresh() }]"
      />
      <UAlert
        v-if="isFuture"
        color="neutral"
        variant="subtle"
        icon="i-lucide-calendar-clock"
        title="Mês futuro"
        description="Realizado indisponível. O previsto mostra só o que já foi lançado (não é projeção)."
      />

      <!-- KPIs: Realizado / Previsto / Projetado (mesmo padrão da Visão Geral) -->
      <section
        v-for="group in kpiGroups"
        :key="group.key"
        class="space-y-2"
      >
        <div class="flex items-center gap-2 text-muted">
          <UIcon :name="group.icon" class="size-4 shrink-0" :class="group.iconColor" />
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
                <div class="size-9 rounded-xl flex items-center justify-center bg-elevated shrink-0">
                  <UIcon :name="kpi.icon" class="size-5" :class="kpi.color" />
                </div>
                <div class="min-w-0">
                  <p class="text-base font-bold leading-tight tabular-nums" :class="kpi.color">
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
                <ul v-if="kpi.details.length" class="divide-y divide-default">
                  <li
                    v-for="d in kpi.details"
                    :key="d.label"
                    class="flex items-baseline justify-between gap-4 py-1"
                  >
                    <span>{{ d.label }}</span>
                    <span class="font-medium tabular-nums">{{ d.value }}</span>
                  </li>
                </ul>
                <p class="text-xs text-muted">
                  {{ kpi.hint }}
                </p>
              </div>
            </template>
          </UPopover>
        </div>
        <p v-if="group.note" class="text-xs text-muted">
          {{ group.note }}
        </p>
      </section>

      <!-- Margem vs meta (bullet) -->
      <UCard v-if="monthly.hasData">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-percent" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Margem vs meta
            </p>
          </div>
        </template>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <ReportsProfitBullet
            label="Margem realizada"
            :margin="monthly.realized?.margin ?? null"
            :target="target"
            :partial="isPartial"
          />
          <ReportsProfitBullet
            label="Margem projetada"
            :margin="monthly.projected?.margin ?? null"
            :target="target"
            :partial="isPartial"
          />
        </div>
      </UCard>

      <!-- Cascata -->
      <UCard v-if="monthly.hasData && steps.length">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-chart-no-axes-column" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Cascata do mês: da receita ao lucro
            </p>
          </div>
        </template>
        <ReportsProfitWaterfall :steps="steps" />
      </UCard>

      <!-- Tabela DRE -->
      <UCard v-if="monthly.hasData" :ui="{ body: 'p-0 sm:p-0' }">
        <div class="overflow-x-auto max-w-full">
          <table class="w-full min-w-[32rem] text-sm tabular-nums">
            <thead>
              <tr class="border-b border-default text-xs uppercase tracking-wide text-muted">
                <th class="px-3 py-2 text-left font-semibold">
                  Linha
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Realizado
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Previsto
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Total
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr v-for="row in rows" :key="row.key" :class="row.strong ? 'font-semibold bg-elevated/50' : ''">
                <td class="px-3 py-2">
                  <div class="flex items-center gap-2">
                    <UIcon :name="row.icon" class="size-4 text-muted shrink-0" />
                    <UTooltip :text="row.hint">
                      <span class="cursor-help underline decoration-dotted underline-offset-4" tabindex="0">{{ row.label }}</span>
                    </UTooltip>
                  </div>
                </td>
                <td class="px-3 py-2 text-right" :class="row.margin ? '' : neg(row.realized)">
                  {{ cell(row, row.realized) }}
                </td>
                <td class="px-3 py-2 text-right" :class="row.margin ? '' : neg(row.forecast)">
                  {{ monthly.forecast || row.realized === null ? cell(row, row.forecast) : 'indisponível' }}
                </td>
                <td class="px-3 py-2 text-right" :class="row.margin ? '' : neg(row.total)">
                  {{ cell(row, row.total) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>

      <!-- Custos por grupo -->
      <UCard v-if="monthly.hasData" :ui="{ body: 'p-0 sm:p-0' }">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-receipt" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Despesas por grupo
            </p>
          </div>
          <p class="text-xs text-muted">
            Grupos do resultado, sem comissões (que aparecem em linha própria acima).
          </p>
        </template>
        <div class="overflow-x-auto max-w-full">
          <table class="w-full min-w-[32rem] text-sm tabular-nums">
            <thead>
              <tr class="border-b border-default text-xs uppercase tracking-wide text-muted">
                <th class="px-3 py-2 text-left font-semibold">
                  Grupo
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Pagas
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  A pagar
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Total
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr v-for="g in groupTable" :key="g.group">
                <td class="px-3 py-2">
                  {{ g.label }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(g.paid) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(g.pending) }}
                </td>
                <td class="px-3 py-2 text-right font-medium">
                  {{ brl(g.paid + g.pending) }}
                </td>
              </tr>
              <tr v-if="!groupTable.length">
                <td colspan="4" class="px-3 py-4 text-center text-muted">
                  Sem despesas no mês.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </UCard>

      <!-- Acumulado diário (só realizado) -->
      <UCard v-if="monthly.hasData && monthly.daily.length">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-trending-up" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Acumulado do mês (realizado)
            </p>
          </div>
        </template>
        <ReportsProfitDailyChart :days="monthly.daily" />
      </UCard>

      <!-- Informativos -->
      <UCard v-if="monthly.hasData || previousHasItems">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-info" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Informativos (não entram no lucro)
            </p>
          </div>
        </template>
        <dl class="space-y-2 text-sm tabular-nums">
          <div class="flex flex-wrap justify-between gap-2">
            <dt class="text-muted">
              Fora do resultado (não entra no lucro)
            </dt>
            <dd v-if="hasOutside">
              pagas {{ brl(monthly.outsideResult.paid) }} · a pagar {{ brl(monthly.outsideResult.pending) }}
              <span class="text-xs text-muted">(investimento, dívidas, retirada e peças/materiais)</span>
            </dd>
            <dd v-else>
              {{ brl(0) }}
            </dd>
          </div>
          <div class="flex flex-wrap justify-between gap-2">
            <dt class="text-muted">
              Impostos das OS (não descontados no lucro)
            </dt>
            <dd>{{ monthly.info ? brl(monthly.info.orderTaxes) : 'indisponível' }}</dd>
          </div>
          <div class="flex flex-wrap justify-between gap-2">
            <dt class="text-muted">
              Pendências de meses anteriores (não somam no lucro projetado)
            </dt>
            <dd v-if="monthly.info">
              {{ monthly.info.previousPendingExpenses.count }} despesas ({{ brl(monthly.info.previousPendingExpenses.amount) }})
              · {{ monthly.info.previousOpenOrders.count }} OS em andamento ({{ brl(monthly.info.previousOpenOrders.amount) }})
            </dd>
            <dd v-else>
              indisponível
            </dd>
          </div>
        </dl>
      </UCard>

      <!-- Notas -->
      <div class="text-xs text-muted space-y-1">
        <p>Base: venda por data de conclusão da OS; despesas por data de pagamento; despesas a pagar por vencimento (mesmas definições da Visão Geral). Exclui orçamentos, OS canceladas e grupos fora do resultado.</p>
        <p>Impostos das OS e taxa de cartão não são descontados do lucro (mesma definição da Visão Geral). Previsto = OS em andamento + despesas a pagar + comissões pendentes e a lançar; parcelas a receber não entram.</p>
        <p>Valores de meses anteriores podem mudar após cancelamento ou estorno.</p>
        <p>Sem receita no mês, a margem aparece como "—" (a Visão Geral mostra 0%).</p>
        <p v-if="monthly.legacy.ordersWithoutCompletionDate > 0">
          OS sem data de conclusão: {{ monthly.legacy.ordersWithoutCompletionDate }} (entram pela data de entrada).
        </p>
        <p v-if="monthly.legacy.paidWithoutPaymentDate > 0">
          Despesas pagas sem data de pagamento: {{ monthly.legacy.paidWithoutPaymentDate }} (entram pelo vencimento).
        </p>
      </div>
    </template>
  </div>
</template>
