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

const props = defineProps<{ month: string, invalidMonth?: boolean }>()
const emit = defineEmits<{ 'update:month': [value: string] }>()

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

// Meta de margem: só na sessão (decisão L). Volta a 35% ao recarregar.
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
function shiftMonth(delta: number) {
  const y = Number(props.month.slice(0, 4))
  const m = Number(props.month.slice(5, 7)) - 1 + delta
  const d = new Date(Date.UTC(y, m, 1))
  emit('update:month', `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
}
const monthInput = computed({
  get: () => props.month,
  set: (v: string) => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v) && Number(v.slice(0, 4)) >= 2000 && Number(v.slice(0, 4)) <= 2100) emit('update:month', v) }
})

const EMPTY = '—'
const brl = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : `${v.toFixed(1).replace('.', ',')}%`
const dayLabel = (key?: string) => key ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : ''
const neg = (v: number | null | undefined) => v !== null && v !== undefined && v < 0 ? 'text-red-600 dark:text-red-400' : ''

const isPartial = computed(() => monthly.value?.status === 'partial')
const isFuture = computed(() => monthly.value?.status === 'future')

// Linhas da DRE: Realizado | Previsto | Total. Custos aparecem positivos; lucro = receita − custos.
interface DreRow { key: string, label: string, hint: string, realized: number | null, forecast: number | null, total: number | null, strong?: boolean, money?: boolean, margin?: boolean }
const rows = computed<DreRow[]>(() => {
  const m = monthly.value
  if (!m) return []
  const r = m.realized
  const f = m.forecast
  const sum = (a: number | null | undefined, b: number | null | undefined) => (a === null || a === undefined || b === null || b === undefined ? null : Math.round((a + b) * 100) / 100)
  const line = (key: string, label: string, hint: string, rv: number | undefined, fv: number | undefined, strong = false): DreRow => ({
    key, label, hint, strong, money: true,
    realized: r ? (rv ?? 0) : null,
    forecast: f ? (fv ?? 0) : null,
    total: sum(r ? rv : null, f ? fv : null)
  })
  const out: DreRow[] = [
    line('revenue', 'Receita (OS concluídas)', 'Realizado: OS concluídas, faturadas ou entregues no mês, por data de conclusão. Previsto: OS em andamento do mês (estimativa; não é recebimento).', r?.revenue, f?.revenue),
    line('items', 'Peças das OS', 'Custo de peças das OS (realizado: concluídas; previsto: em andamento).', r?.itemsCost, f?.itemsCost),
    line('commissions', 'Comissões', 'Realizado: comissões pagas no mês do pagamento. Previsto: pendentes e a lançar do período. Cada comissão aparece uma vez.', r?.commissions, f?.commissions),
    line('expenses', 'Despesas', 'Realizado: despesas pagas no mês (data de pagamento), exceto comissões e grupos fora do resultado. Previsto: despesas a pagar com vencimento no mês.', r?.expenses, f?.expenses)
  ]
  const profitRow: DreRow = {
    key: 'profit', label: 'Lucro', strong: true, money: true,
    hint: 'Receita menos peças, comissões e despesas. Realizado = Lucro da Visão Geral do mesmo mês. Base: venda por conclusão; despesas por pagamento. Não inclui orçamentos, OS canceladas nem grupos fora do resultado.',
    realized: r ? r.netProfit : null,
    forecast: f ? f.profit : null,
    total: m.projected ? m.projected.profit : null
  }
  const marginRow: DreRow = {
    key: 'margin', label: 'Margem', margin: true,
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
const infoRemaining = computed(() => monthly.value?.status === 'realized' && monthly.value.forecast && monthly.value.forecast.expenses > 0 ? monthly.value.forecast.expenses : 0)
const previousHasItems = computed(() => {
  const i = monthly.value?.info
  return !!i && (i.previousPendingExpenses.count > 0 || i.previousOpenOrders.count > 0)
})
</script>

<template>
  <div class="space-y-4 min-w-0">
    <!-- Mês e meta -->
    <UCard :ui="{ body: 'p-3' }">
      <div class="flex flex-wrap items-end gap-4">
        <UFormField label="Mês">
          <div class="flex items-center gap-1">
            <UButton
              icon="i-lucide-chevron-left"
              color="neutral"
              variant="outline"
              aria-label="Mês anterior"
              :disabled="loading"
              @click="shiftMonth(-1)"
            />
            <UInput
              v-model="monthInput"
              type="month"
              class="w-44"
              :disabled="loading"
            />
            <UButton
              icon="i-lucide-chevron-right"
              color="neutral"
              variant="outline"
              aria-label="Próximo mês"
              :disabled="loading"
              @click="shiftMonth(1)"
            />
          </div>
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
        <div class="flex items-center gap-2 pb-1">
          <p class="text-sm font-semibold capitalize">
            {{ monthTitle(month) }}
          </p>
          <UBadge
            v-if="isPartial && monthly"
            size="xs"
            color="warning"
            variant="subtle"
            :label="`Parcial até ${dayLabel(monthly.asOf)}`"
          />
          <UBadge
            v-else-if="isFuture"
            size="xs"
            color="neutral"
            variant="subtle"
            label="Futuro"
          />
        </div>
      </div>
    </UCard>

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

      <!-- Cartões Realizado / Previsto / Projetado -->
      <div v-if="monthly.hasData" class="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <UCard>
          <p class="text-xs font-semibold uppercase tracking-wide text-muted">
            Realizado
          </p>
          <dl class="mt-2 space-y-1 text-sm tabular-nums">
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Receita
              </dt><dd>{{ brl(monthly.realized?.revenue) }}</dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Custos
              </dt><dd>{{ brl(monthly.realized?.totalCosts) }}</dd>
            </div>
            <div class="flex justify-between gap-2 font-semibold">
              <dt>Lucro realizado</dt><dd :class="neg(monthly.realized?.netProfit)">
                {{ brl(monthly.realized?.netProfit) }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Margem realizada
              </dt><dd>{{ pct(monthly.realized?.margin) }}</dd>
            </div>
          </dl>
        </UCard>
        <UCard>
          <p class="text-xs font-semibold uppercase tracking-wide text-muted">
            {{ isFuture ? 'Previsto (lançado)' : 'Previsto' }}
          </p>
          <dl v-if="monthly.forecast" class="mt-2 space-y-1 text-sm tabular-nums">
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                <UTooltip text="OS em andamento do mês. Estimativa; não é recebimento.">
                  <span class="cursor-help underline decoration-dotted underline-offset-4" tabindex="0">Receita (OS em andamento)</span>
                </UTooltip>
              </dt><dd>{{ brl(monthly.forecast.revenue) }}</dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Custos previstos
              </dt><dd>{{ brl(monthly.forecast.totalCosts) }}</dd>
            </div>
            <div class="flex justify-between gap-2 font-semibold">
              <dt>Lucro previsto</dt><dd :class="neg(monthly.forecast.profit)">
                {{ brl(monthly.forecast.profit) }}
              </dd>
            </div>
          </dl>
          <p v-else class="mt-2 text-sm text-muted">
            Indisponível, tentar novamente.
          </p>
        </UCard>
        <UCard>
          <p class="text-xs font-semibold uppercase tracking-wide text-muted">
            Projetado
          </p>
          <dl class="mt-2 space-y-1 text-sm tabular-nums">
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Receita
              </dt><dd>{{ brl(monthly.projected?.revenue) }}</dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Custos
              </dt><dd>{{ brl(monthly.projected?.totalCosts) }}</dd>
            </div>
            <div class="flex justify-between gap-2 font-semibold">
              <dt>Lucro projetado</dt><dd :class="neg(monthly.projected?.profit)">
                {{ brl(monthly.projected?.profit) }}
              </dd>
            </div>
            <div class="flex justify-between gap-2">
              <dt class="text-muted">
                Margem projetada
              </dt><dd>{{ pct(monthly.projected?.margin) }}</dd>
            </div>
          </dl>
        </UCard>
      </div>

      <UAlert
        v-if="infoRemaining > 0"
        color="neutral"
        variant="subtle"
        icon="i-lucide-hourglass"
        title="Pendências remanescentes"
        :description="`Despesas a pagar com vencimento neste mês: ${brl(infoRemaining)}.`"
      />

      <!-- Margem vs meta (bullet) -->
      <UCard v-if="monthly.hasData">
        <template #header>
          <p class="text-sm font-semibold">
            Margem vs meta
          </p>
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
                  <UTooltip :text="row.hint">
                    <span class="cursor-help underline decoration-dotted underline-offset-4" tabindex="0">{{ row.label }}</span>
                  </UTooltip>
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
          <p class="text-sm font-semibold">
            Despesas por grupo
          </p>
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
          <p class="text-sm font-semibold">
            Acumulado do mês (realizado)
          </p>
        </template>
        <ReportsProfitDailyChart :days="monthly.daily" />
      </UCard>

      <!-- Informativos -->
      <UCard v-if="monthly.hasData || previousHasItems">
        <template #header>
          <p class="text-sm font-semibold">
            Informativos (não entram no lucro)
          </p>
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
