<script setup lang="ts">
type MonthStatus = 'realized' | 'partial' | 'future'
interface AnnualMonth {
  month: number
  status: MonthStatus
  orderCount: number | null
  revenue: number | null
  itemsCost: number | null
  commissions: number | null
  paidExpenses: number | null
  subtotal: number | null
  netProfit: number | null
  totalCosts: number | null
  profitMargin: number | null
  ordersWithoutCompletionDate: number | null
  accumulated: { revenue: number, netProfit: number, profitMargin: number | null } | null
}
interface AnnualTotals {
  orderCount: number
  revenue: number
  itemsCost: number
  commissions: number
  paidExpenses: number
  subtotal: number
  netProfit: number
  totalCosts: number
  profitMargin: number | null
  ordersWithoutCompletionDate: number
}
interface AnnualProjection {
  projectedRevenue: number
  projectedProfit: number
  projectedProfitMargin: number
  pendingExpenses: number
  estimatedRevenue: number
  commissionsIncluded: boolean
}
interface AnnualReport {
  year: number
  asOf: string
  currentMonth: number | null
  target: number
  hasData: boolean
  months: AnnualMonth[]
  totals: AnnualTotals
  projection: AnnualProjection | null
  excludedGroupsNote: string
  currentMonthForecast?: { month: number, forecast: { revenue: number, totalCosts: number, profit: number } | null } | null
}

const emit = defineEmits<{ 'open-month': [month: string] }>()

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

// Ano corrente em Brasília (não no fuso do navegador).
function currentYearBRT() {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date()))
}
const thisYear = currentYearBRT()
const year = ref(thisYear)
// Ano corrente e 4 anteriores (D-11).
const yearOptions = Array.from({ length: 5 }, (_, i) => ({ label: String(thisYear - i), value: thisYear - i }))

// Meta de margem: só na sessão (D-10). Volta a 35% ao recarregar.
const DEFAULT_TARGET = 35
const target = ref(DEFAULT_TARGET)
const targetInput = ref(String(DEFAULT_TARGET))
const targetError = ref('')
function applyTarget() {
  const raw = targetInput.value.trim().replace(',', '.')
  const n = Number(raw)
  if (raw === '' || !Number.isFinite(n) || n < 0 || n > 100) {
    targetError.value = 'Informe uma meta entre 0 e 100.'
    return
  }
  targetError.value = ''
  target.value = Math.round(n * 10) / 10
  targetInput.value = String(target.value)
}

// useAsyncData descarta respostas antigas ao trocar a chave (AC-10.4).
const { data, status, error, refresh } = useAsyncData(
  () => `report-annual-${year.value}`,
  () => requestFetch<{ data: { annual: AnnualReport } }>('/api/reports/annual', {
    headers: requestHeaders,
    query: { year: year.value }
  }),
  { watch: [year] }
)
const annual = computed(() => data.value?.data?.annual)
const loading = computed(() => status.value === 'pending')
const failed = computed(() => !loading.value && !!error.value)

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

const EMPTY = '—'
const brl = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : `${v.toFixed(1).replace('.', ',')}%`
const count = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : String(v)
// Diferença em pontos percentuais (pp), com sinal.
function pp(margin: number | null | undefined) {
  if (margin === null || margin === undefined) return EMPTY
  const d = margin - target.value
  return `${d > 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')} pp`
}
// Cor sempre acompanhada de texto (rótulo). Mês parcial: neutro.
function deltaView(margin: number | null | undefined, partial = false) {
  if (margin === null || margin === undefined) return { cls: 'text-muted', label: '' }
  if (partial) return { cls: 'text-muted', label: 'parcial' }
  const d = margin - target.value
  if (d < 0) return { cls: 'text-red-600 dark:text-red-400', label: 'abaixo da meta' }
  return d === 0
    ? { cls: 'text-green-600 dark:text-green-400', label: 'na meta' }
    : { cls: 'text-green-600 dark:text-green-400', label: 'acima da meta' }
}

function asOfLabel(asOf?: string) {
  return asOf ? `${asOf.slice(8, 10)}/${asOf.slice(5, 7)}` : ''
}

const months = computed(() => annual.value?.months ?? [])
const currentPartial = computed(() => months.value.find(m => m.status === 'partial'))
const isFutureYear = computed(() => months.value.length > 0 && months.value.every(m => m.status === 'future'))

// Melhor e pior mês de margem entre meses realizados com venda (mês parcial fora: margem incompleta).
const ranked = computed(() => months.value.filter(m => m.status === 'realized' && m.profitMargin !== null))
const bestMonth = computed(() => ranked.value.reduce<AnnualMonth | null>((b, m) => (!b || m.profitMargin! > b.profitMargin! ? m : b), null))
const worstMonth = computed(() => ranked.value.reduce<AnnualMonth | null>((w, m) => (!w || m.profitMargin! < w.profitMargin! ? m : w), null))

// Custos empilhados por mês (Custo OS, Comissões, Despesas); futuros não plotados.
const stackItems = computed(() => months.value.map(m => m.status === 'future' ? null : m.itemsCost))
const stackCommissions = computed(() => months.value.map(m => m.status === 'future' ? null : m.commissions))
const stackExpenses = computed(() => months.value.map(m => m.status === 'future' ? null : m.paidExpenses))
// Cascata do ano: venda -> peças -> comissões -> despesas -> lucro (meses realizados + parcial).
const yearSteps = computed(() => {
  const t = annual.value?.totals
  if (!t) return []
  return [
    { label: 'Venda do ano', value: t.revenue, kind: 'total' as const },
    { label: 'Peças', value: -t.itemsCost, kind: 'delta' as const },
    { label: 'Comissões', value: -t.commissions, kind: 'delta' as const },
    { label: 'Despesas', value: -t.paidExpenses, kind: 'delta' as const },
    { label: 'Lucro do ano', value: t.netProfit, kind: 'total' as const }
  ]
})
const forecastCurrent = computed(() => annual.value?.currentMonthForecast ?? null)
function openMonth(m: AnnualMonth) {
  if (m.status === 'future' || !annual.value) return
  emit('open-month', `${annual.value.year}-${String(m.month).padStart(2, '0')}`)
}

const chartCategories = MONTH_SHORT
const plotted = computed(() => months.value.map(m => m.status !== 'future'))
const chartRevenue = computed(() => months.value.map(m => m.status === 'future' ? null : m.revenue))
const chartCosts = computed(() => months.value.map(m => m.status === 'future' ? null : m.totalCosts))
const chartMargin = computed(() => months.value.map(m => m.status === 'future' ? null : m.profitMargin))

interface Col { key: string, label: string, hint: string, align?: 'left' | 'right' }
const columns: Col[] = [
  { key: 'month', label: 'Mês', hint: 'Mês civil. "Parcial" é o mês corrente (realizado até hoje); "Futuro" ainda não ocorreu.', align: 'left' },
  { key: 'orders', label: 'Nº OS', hint: 'Quantidade de OS concluídas, faturadas ou entregues no mês.' },
  { key: 'revenue', label: 'Venda total', hint: 'Faturamento por data de conclusão da OS. Não é o recebido.' },
  { key: 'itemsCost', label: 'Custo OS', hint: 'Custo de peças das OS do mês.' },
  { key: 'commissions', label: 'Comissões', hint: 'Comissões pagas no mês do pagamento. Pendentes não entram.' },
  { key: 'subtotal', label: 'Subtotal', hint: 'Venda menos custo das OS e comissões pagas.' },
  { key: 'paidExpenses', label: 'Despesas pagas', hint: 'Despesas pagas no mês, exceto comissões e grupos fora do resultado (peças, dívidas, investimento, retirada). Não é o "fixo" da planilha.' },
  { key: 'netProfit', label: 'Líquido', hint: 'Igual ao Lucro da Visão Geral do mesmo período (Subtotal − Despesas pagas).' },
  { key: 'margin', label: 'Margem %', hint: 'Líquido sobre venda. No mês parcial é parcial. "—" quando não há venda.' },
  { key: 'delta', label: 'Δ meta (pp)', hint: 'Margem menos a meta, em pontos percentuais. "—" se a margem for "—".' },
  { key: 'accMargin', label: 'Margem acum.', hint: 'Margem acumulada de janeiro até o mês: soma do líquido ÷ soma da venda (razão das somas, não média das margens).' }
]

function monthLabel(m: AnnualMonth) {
  return MONTH_NAMES[m.month - 1]
}
</script>

<template>
  <div class="space-y-4 min-w-0">
    <!-- Filtros: ano e meta de margem (meta só na sessão) -->
    <UCard :ui="{ body: 'p-3' }">
      <div class="flex flex-wrap items-end gap-4">
        <UFormField label="Ano">
          <USelect
            v-model="year"
            :items="yearOptions"
            value-key="value"
            class="w-32"
            :disabled="loading"
          />
        </UFormField>
        <UFormField label="Meta de margem (%)" :error="targetError || undefined" help="Vale só nesta sessão; volta a 35% ao recarregar.">
          <UInput
            v-model="targetInput"
            inputmode="decimal"
            class="w-32"
            @blur="applyTarget"
            @keydown.enter.prevent="applyTarget"
          />
        </UFormField>
      </div>
    </UCard>

    <!-- Loading -->
    <div v-if="loading" class="space-y-4">
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <USkeleton v-for="i in 4" :key="i" class="h-20 rounded-xl" />
      </div>
      <USkeleton class="h-72 rounded-xl" />
      <USkeleton class="h-80 rounded-xl" />
    </div>

    <!-- Erro: nunca mostra "sem dados" -->
    <UAlert
      v-else-if="failed || !annual"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Não foi possível carregar o acompanhamento anual."
      description="Verifique sua conexão e tente novamente."
      :actions="[{ label: 'Tentar novamente', color: 'error', variant: 'outline', onClick: () => refresh() }]"
    />

    <template v-else>
      <UAlert
        v-if="isFutureYear"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        title="Ano sem dados ainda"
      />
      <UAlert
        v-else-if="!annual.hasData"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :title="`Nenhuma OS concluída ou despesa paga em ${annual.year}`"
      />

      <!-- Cartões de topo -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <UTooltip text="Soma das vendas dos meses realizados (inclui o mês parcial). Meses futuros não somam.">
          <UCard class="cursor-help" tabindex="0">
            <p class="text-xs text-muted">
              Venda do ano (realizado)
            </p>
            <p class="text-lg font-bold">
              {{ isFutureYear ? EMPTY : brl(annual.totals.revenue) }}
            </p>
          </UCard>
        </UTooltip>
        <UTooltip text="Soma do líquido dos meses realizados. Igual ao Lucro da Visão Geral de 01/01 a 31/12 (até hoje).">
          <UCard class="cursor-help" tabindex="0">
            <p class="text-xs text-muted">
              Líquido do ano
            </p>
            <p class="text-lg font-bold" :class="annual.totals.netProfit < 0 ? 'text-red-600 dark:text-red-400' : ''">
              {{ isFutureYear ? EMPTY : brl(annual.totals.netProfit) }}
            </p>
          </UCard>
        </UTooltip>
        <UTooltip text="Soma do líquido ÷ soma da venda do ano (não é a média das margens mensais), comparada com a meta.">
          <UCard class="cursor-help" tabindex="0">
            <p class="text-xs text-muted">
              Margem do ano vs meta ({{ target.toLocaleString('pt-BR') }}%)
            </p>
            <p class="text-lg font-bold">
              {{ pct(annual.totals.profitMargin) }}
            </p>
            <p class="text-xs" :class="deltaView(annual.totals.profitMargin).cls">
              {{ pp(annual.totals.profitMargin) }} {{ deltaView(annual.totals.profitMargin).label }}
            </p>
          </UCard>
        </UTooltip>
        <UTooltip text="Melhor e pior margem entre os meses realizados com venda (o mês parcial não entra).">
          <UCard class="cursor-help" tabindex="0">
            <p class="text-xs text-muted">
              Melhor / pior mês (margem)
            </p>
            <p class="text-sm font-semibold">
              <span v-if="bestMonth">{{ monthLabel(bestMonth) }} · {{ pct(bestMonth.profitMargin) }}</span>
              <span v-else>{{ EMPTY }}</span>
            </p>
            <p class="text-sm font-semibold text-muted">
              <span v-if="worstMonth">{{ monthLabel(worstMonth) }} · {{ pct(worstMonth.profitMargin) }}</span>
              <span v-else>{{ EMPTY }}</span>
            </p>
          </UCard>
        </UTooltip>
      </div>

      <!-- Projeção do ano (Visão Geral), separada do realizado -->
      <UCard>
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-telescope" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Projeção do ano (Visão Geral)
            </p>
          </div>
        </template>
        <div v-if="annual.projection" class="space-y-2">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <p class="text-xs text-muted">
                Venda projetada
              </p>
              <p class="text-base font-bold">
                {{ brl(annual.projection.projectedRevenue) }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Lucro projetado
              </p>
              <p class="text-base font-bold">
                {{ brl(annual.projection.projectedProfit) }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Margem projetada
              </p>
              <p class="text-base font-bold">
                {{ pct(annual.projection.projectedProfitMargin) }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                A pagar (pendente)
              </p>
              <p class="text-base font-bold">
                {{ brl(annual.projection.pendingExpenses) }}
              </p>
            </div>
          </div>
          <p class="text-xs text-muted">
            Estimativa da Visão Geral (realizado + OS em andamento + pendências). Não é previsão mensal.
          </p>
          <p v-if="!annual.projection.commissionsIncluded" class="text-xs text-amber-600 dark:text-amber-400">
            Comissões pendentes e a lançar não puderam ser calculadas; a projeção as desconsidera.
          </p>
        </div>
        <p v-else class="text-sm text-muted">
          Projeção indisponível no momento. O realizado acima não é afetado.
        </p>
      </UCard>

      <!-- Gráfico -->
      <UCard>
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-bar-chart-2" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Venda x Custos e margem vs meta ({{ annual.year }})
            </p>
          </div>
        </template>
        <ReportsAnnualChart
          v-if="plotted.some(Boolean)"
          :categories="chartCategories"
          :revenue="chartRevenue"
          :costs="chartCosts"
          :margin="chartMargin"
          :target="target"
        />
        <p v-else class="text-sm text-muted py-6 text-center">
          Sem meses realizados para exibir.
        </p>
      </UCard>

      <!-- Custos empilhados por mês + margem vs meta -->
      <UCard>
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-chart-column-stacked" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Custos por mês e margem ({{ annual.year }})
            </p>
          </div>
        </template>
        <ReportsAnnualCostsChart
          v-if="plotted.some(Boolean)"
          :categories="chartCategories"
          :items-cost="stackItems"
          :commissions="stackCommissions"
          :expenses="stackExpenses"
          :margin="chartMargin"
          :target="target"
        />
        <p v-else class="text-sm text-muted py-6 text-center">
          Sem meses realizados para exibir.
        </p>
      </UCard>

      <div v-if="plotted.some(Boolean)" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <UCard>
          <template #header>
            <p class="text-sm font-semibold">
              Cascata do ano
            </p>
          </template>
          <ReportsProfitWaterfall :steps="yearSteps" :height="260" />
        </UCard>
        <UCard>
          <template #header>
            <p class="text-sm font-semibold">
              Margem do ano vs meta
            </p>
          </template>
          <ReportsProfitBullet label="Margem do ano" :margin="annual.totals.profitMargin" :target="target" />
        </UCard>
      </div>

      <!-- Tabela (scroll horizontal só dentro do contêiner) -->
      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <div class="overflow-x-auto max-w-full">
          <table class="w-full min-w-[56rem] text-sm tabular-nums">
            <thead>
              <tr class="border-b border-default text-xs uppercase tracking-wide text-muted">
                <th
                  v-for="c in columns"
                  :key="c.key"
                  class="px-3 py-2 font-semibold whitespace-nowrap"
                  :class="c.align === 'left' ? 'text-left' : 'text-right'"
                >
                  <UTooltip :text="c.hint">
                    <span class="cursor-help underline decoration-dotted underline-offset-4" tabindex="0">{{ c.label }}</span>
                  </UTooltip>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <tr v-for="m in months" :key="m.month" :class="m.status === 'future' ? 'text-muted' : ''">
                <td class="px-3 py-2 whitespace-nowrap">
                  <button
                    v-if="m.status !== 'future'"
                    type="button"
                    class="font-medium text-primary underline decoration-dotted underline-offset-4 cursor-pointer"
                    :title="`Abrir ${monthLabel(m)} na aba Mensal`"
                    @click="openMonth(m)"
                  >
                    {{ monthLabel(m) }}
                  </button>
                  <span v-else class="font-medium">{{ monthLabel(m) }}</span>
                  <UBadge
                    v-if="m.status === 'partial'"
                    class="ml-2"
                    size="xs"
                    color="warning"
                    variant="subtle"
                    :label="`Parcial até ${asOfLabel(annual.asOf)}`"
                  />
                  <UBadge
                    v-else-if="m.status === 'future'"
                    class="ml-2"
                    size="xs"
                    color="neutral"
                    variant="subtle"
                    label="Futuro"
                  />
                </td>
                <td class="px-3 py-2 text-right">
                  {{ count(m.orderCount) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(m.revenue) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(m.itemsCost) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(m.commissions) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(m.subtotal) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(m.paidExpenses) }}
                </td>
                <td class="px-3 py-2 text-right font-medium" :class="m.netProfit !== null && m.netProfit < 0 ? 'text-red-600 dark:text-red-400' : ''">
                  {{ brl(m.netProfit) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ pct(m.profitMargin) }}<span v-if="m.status === 'partial' && m.profitMargin !== null" class="text-xs text-muted"> (parcial)</span>
                </td>
                <td class="px-3 py-2 text-right whitespace-nowrap" :class="deltaView(m.profitMargin, m.status === 'partial').cls">
                  {{ pp(m.profitMargin) }}
                  <span v-if="deltaView(m.profitMargin, m.status === 'partial').label" class="block text-[11px]">{{ deltaView(m.profitMargin, m.status === 'partial').label }}</span>
                </td>
                <td class="px-3 py-2 text-right">
                  {{ pct(m.accumulated?.profitMargin) }}
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="border-t-2 border-default font-semibold bg-elevated/50">
                <td class="px-3 py-2">
                  Total do ano
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : annual.totals.orderCount }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : brl(annual.totals.revenue) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : brl(annual.totals.itemsCost) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : brl(annual.totals.commissions) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : brl(annual.totals.subtotal) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : brl(annual.totals.paidExpenses) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ isFutureYear ? EMPTY : brl(annual.totals.netProfit) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ pct(annual.totals.profitMargin) }}
                </td>
                <td class="px-3 py-2 text-right whitespace-nowrap" :class="deltaView(annual.totals.profitMargin).cls">
                  {{ pp(annual.totals.profitMargin) }}
                  <span v-if="deltaView(annual.totals.profitMargin).label" class="block text-[11px] font-normal">{{ deltaView(annual.totals.profitMargin).label }}</span>
                </td>
                <td class="px-3 py-2 text-right">
                  {{ pct(annual.totals.profitMargin) }}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </UCard>

      <UAlert
        v-if="currentPartial"
        color="warning"
        variant="subtle"
        icon="i-lucide-clock"
        :title="`Parcial até ${asOfLabel(annual.asOf)}`"
        description="Despesas do mês podem ainda não estar pagas; a margem é parcial."
      />
      <UAlert
        v-if="currentPartial && annual.currentMonthForecast !== undefined"
        color="neutral"
        variant="subtle"
        icon="i-lucide-telescope"
        :title="`Mês corrente: Realizado + Previsto (${monthLabel(currentPartial)})`"
        :description="forecastCurrent?.forecast
          ? `Previsto: receita ${brl(forecastCurrent.forecast.revenue)}, custos ${brl(forecastCurrent.forecast.totalCosts)}, lucro ${brl(forecastCurrent.forecast.profit)}. Mesmo cálculo da aba Mensal.`
          : 'Previsto indisponível no momento. O realizado não é afetado.'"
      />

      <!-- Notas de definição -->
      <div class="text-xs text-muted space-y-1">
        <p>Ano civil. Venda por data de conclusão da OS; custos e comissões por data de pagamento (mesmas definições da Visão Geral).</p>
        <p>Impostos das OS não são descontados (mesma definição da Visão Geral).</p>
        <p>{{ annual.excludedGroupsNote }}</p>
        <p v-if="annual.totals.ordersWithoutCompletionDate > 0">
          OS sem data de conclusão: {{ annual.totals.ordersWithoutCompletionDate }} (entram pela data de entrada).
        </p>
        <p>Este relatório não replica a planilha manual: segue as contas do sistema, e pode diferir dela.</p>
      </div>
    </template>
  </div>
</template>
