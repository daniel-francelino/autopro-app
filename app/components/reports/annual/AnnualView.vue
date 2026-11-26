<script setup lang="ts">
import type { Monthly } from '~/types/profit-period'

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
interface AnnualReport {
  year: number
  asOf: string
  currentMonth: number | null
  target: number
  hasData: boolean
  months: AnnualMonth[]
  totals: AnnualTotals
  period: Monthly | null
  excludedGroupsNote: string
}

const emit = defineEmits<{ 'open-month': [month: string] }>()

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

// Ano e meta de margem vêm do card de filtros da página (meta só na sessão).
const props = defineProps<{ year: number, target: number }>()
const year = computed(() => props.year)
const target = computed(() => props.target)

// useAsyncData descarta respostas antigas ao trocar a chave (AC-10.4).
const { data, status, error, refresh } = useAsyncData(
  () => `report-annual-${year.value}`,
  () => requestFetch<{ data: { annual: AnnualReport } }>('/api/reports/annual', {
    headers: requestHeaders,
    query: { year: year.value }
  }),
  { watch: [() => props.year] }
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
  { key: 'commissions', label: 'Comissões', hint: 'Comissões pagas das OS concluídas no mês, mesmo que pagas depois. Pendentes não entram.' },
  { key: 'subtotal', label: 'Subtotal', hint: 'Venda menos custo das OS e comissões pagas.' },
  { key: 'paidExpenses', label: 'Despesas pagas', hint: 'Despesas pagas no mês, sem nenhuma despesa de comissão e sem grupos fora do resultado (peças, dívidas, investimento, retirada). Não é o "fixo" da planilha.' },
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

      <!-- Cartões do ano: os mesmos da aba Mensal (Realizado, Previsto, Projetado, Pagamentos), com o período = ano -->
      <ReportsProfitKpiGroups v-if="annual.period?.hasData" :monthly="annual.period" period-word="ano" />
      <UAlert
        v-else-if="!annual.period"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Cartões do ano indisponíveis."
        description="A tabela e o gráfico abaixo não são afetados."
        :actions="[{ label: 'Tentar novamente', color: 'warning', variant: 'outline', onClick: () => refresh() }]"
      />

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

      <UCard v-if="plotted.some(Boolean)">
        <template #header>
          <p class="text-sm font-semibold">
            Margem do ano vs meta
          </p>
        </template>
        <ReportsProfitBullet label="Margem do ano" :margin="annual.totals.profitMargin" :target="target" />
      </UCard>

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
      <!-- Notas de definição -->
      <div class="text-xs text-muted space-y-1">
        <p>Ano civil. Venda e comissões por data de conclusão da OS (a comissão é a paga das OS concluídas no mês); despesas por data de pagamento, sem comissões. Mesmas definições da aba Mensal e da Visão Geral.</p>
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
