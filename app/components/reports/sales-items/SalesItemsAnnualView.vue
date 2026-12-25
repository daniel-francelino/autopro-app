<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'

interface AnnualValues {
  orderCount: number | null
  quantity: number | null
  revenue: number | null
  cost: number | null
  grossGain: number | null
  commission: number | null
  netGain: number | null
  margin: number | null
}
type AnnualMonth = AnnualValues & { month: number, status: 'realized' | 'partial' | 'future' }
interface SalesItemsAnnual {
  year: number
  asOf: string
  months: AnnualMonth[]
  totals: AnnualValues
  uncategorizedRevenue: number | null
  filters: {
    availableResponsibles: Array<{ value: string, label: string }>
    availableCategories: Array<{ value: string, label: string }>
  }
}

const emit = defineEmits<{ 'open-month': [range: { from: string, to: string }] }>()

const year = defineModel<number>('year', { required: true })
const responsibleIds = defineModel<string[]>('responsibleIds', { default: () => [] })
const categoryIds = defineModel<string[]>('categoryIds', { default: () => [] })

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

const { data, status, error, refresh } = useAsyncData(
  () => `report-sales-items-annual-${year.value}-${responsibleIds.value.join(',')}-${categoryIds.value.join(',')}`,
  () => requestFetch<{ data: { salesItemsAnnual: SalesItemsAnnual } }>('/api/reports/sales-items-annual', {
    headers: requestHeaders,
    query: {
      year: year.value,
      responsibleIds: responsibleIds.value.length ? responsibleIds.value : undefined,
      categoryIds: categoryIds.value.length ? categoryIds.value : undefined
    }
  }),
  { watch: [year, responsibleIds, categoryIds] }
)
const annual = computed(() => data.value?.data?.salesItemsAnnual)
const loading = computed(() => status.value === 'pending')
const failed = computed(() => !loading.value && !!error.value)

// Mantém as opções durante a recarga: os filtros não podem esvaziar a cada troca.
const options = ref<SalesItemsAnnual['filters']>({ availableResponsibles: [], availableCategories: [] })
watch(annual, (value) => {
  if (value) options.value = value.filters
}, { immediate: true })

function toTagOptions(values: Array<{ value: string, label: string }>): TagFilterOption[] {
  return values.map((option) => {
    const parts = option.label.trim().split(/\s+/).filter(part => part !== '(inativo)')
    const initials = `${parts[0]?.charAt(0) ?? '?'}${parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : ''}`.toUpperCase()
    return { value: option.value, label: option.label, color: 'neutral' as const, initials }
  })
}

const currentYear = new Date().getFullYear()
const yearItems = computed(() => {
  const years = Array.from({ length: 5 }, (_, i) => currentYear - i)
  if (!years.includes(year.value)) years.push(year.value)
  return years.map(value => ({ label: String(value), value }))
})

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

const EMPTY = '—'
const brl = (v: number | null) => v === null ? EMPTY : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number | null) => v === null ? EMPTY : `${v.toFixed(1).replace('.', ',')}%`
const num = (v: number | null) => v === null ? EMPTY : v.toLocaleString('pt-BR')

const months = computed(() => annual.value?.months ?? [])
const hasRealized = computed(() => months.value.some(m => m.status !== 'future'))
const hasData = computed(() => (annual.value?.totals.orderCount ?? 0) > 0)
const currentPartial = computed(() => months.value.find(m => m.status === 'partial'))
const chartRevenue = computed(() => months.value.map(m => m.revenue))
const chartNetGain = computed(() => months.value.map(m => m.netGain))

const cards = computed(() => {
  const totals = annual.value?.totals
  if (!totals) return []
  const value = (v: string) => hasRealized.value ? v : EMPTY
  return [
    { label: 'Venda', value: value(brl(totals.revenue)), icon: 'i-lucide-circle-dollar-sign' },
    { label: 'Custo das peças', value: value(brl(totals.cost)), icon: 'i-lucide-package' },
    { label: 'Comissão lançada', value: value(brl(totals.commission)), icon: 'i-lucide-hand-coins' },
    { label: 'Ganho líquido', value: value(brl(totals.netGain)), icon: 'i-lucide-trending-up' },
    { label: 'Nº de OS', value: value(num(totals.orderCount)), icon: 'i-lucide-file-text' }
  ]
})

type ColumnKey = keyof AnnualValues
const columns: Array<{ key: ColumnKey, label: string, hint: string, format: (v: number | null) => string }> = [
  { key: 'orderCount', label: 'Nº OS', hint: 'OS concluídas, faturadas ou entregues no mês com itens nos filtros.', format: num },
  { key: 'quantity', label: 'Qtd. itens', hint: 'Soma das quantidades dos itens.', format: num },
  { key: 'revenue', label: 'Venda', hint: 'Total da OS rateado entre os itens (desconto incluído), por data de conclusão. Não é o recebido.', format: brl },
  { key: 'cost', label: 'Custo das peças', hint: 'Custo informado no item ou, sem ele, o do cadastro do produto.', format: brl },
  { key: 'grossGain', label: 'Ganho sobre peças', hint: 'Venda − Custo das peças.', format: brl },
  { key: 'commission', label: 'Comissão lançada', hint: 'Comissão paga e pendente. A aba Anual do Lucro considera só a paga, por isso os valores podem ser diferentes.', format: brl },
  { key: 'netGain', label: 'Ganho líquido', hint: 'Ganho sobre peças − Comissão. Não é lucro: despesas fixas e variáveis não entram.', format: brl },
  { key: 'margin', label: 'Margem %', hint: 'Ganho líquido sobre a venda. "—" quando não há venda.', format: pct }
]

function openMonth(month: number) {
  const mm = String(month).padStart(2, '0')
  const lastDay = new Date(year.value, month, 0).getDate()
  emit('open-month', { from: `${year.value}-${mm}-01`, to: `${year.value}-${mm}-${lastDay}` })
}
</script>

<template>
  <div class="space-y-4 min-w-0">
    <UCard :ui="{ body: 'p-3' }">
      <div class="grid grid-cols-1 gap-3 lg:grid-cols-[10rem_1fr_1fr]">
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Ano
          </p>
          <USelect v-model="year" :items="yearItems" class="w-full" />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Funcionário
          </p>
          <UiTagFilter
            v-model="responsibleIds"
            :options="toTagOptions(options.availableResponsibles)"
            placeholder="Todos os funcionários"
            class="w-full"
          />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Categoria
          </p>
          <UiTagFilter
            v-model="categoryIds"
            :options="toTagOptions(options.availableCategories)"
            placeholder="Todas as categorias"
            class="w-full"
          />
        </div>
      </div>
      <p v-if="responsibleIds.length" class="mt-2 text-xs text-muted">
        Venda dos itens em que o funcionário participou. Itens compartilhados contam para cada participante.
      </p>
    </UCard>

    <div v-if="loading" class="space-y-4">
      <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <USkeleton v-for="i in 5" :key="i" class="h-20 rounded-xl" />
      </div>
      <USkeleton class="h-72 rounded-xl" />
      <USkeleton class="h-80 rounded-xl" />
    </div>

    <UAlert
      v-else-if="failed || !annual"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Não foi possível carregar a visão anual."
      description="Verifique sua conexão e tente novamente."
      :actions="[{ label: 'Tentar novamente', color: 'error', variant: 'outline', onClick: () => refresh() }]"
    />

    <template v-else>
      <UAlert
        v-if="!hasData"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :title="`Nenhum item vendido em ${annual.year} para os filtros selecionados`"
      />

      <UAlert
        v-if="annual.uncategorizedRevenue"
        color="warning"
        variant="subtle"
        icon="i-lucide-tag"
        :title="`${brl(annual.uncategorizedRevenue)} em itens sem categoria ficaram de fora`"
        description="Cadastre a categoria nos produtos ou nos itens da OS para que entrem no filtro."
      />

      <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <UCard v-for="card in cards" :key="card.label" :ui="{ body: 'p-3 sm:p-3' }">
          <div class="flex items-center gap-2 text-muted">
            <UIcon :name="card.icon" class="size-4 shrink-0" />
            <p class="text-xs font-medium">
              {{ card.label }}
            </p>
          </div>
          <p class="mt-1 text-lg font-semibold tabular-nums text-highlighted">
            {{ card.value }}
          </p>
        </UCard>
      </div>

      <UCard>
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-bar-chart-2" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Venda e ganho líquido por mês ({{ annual.year }})
            </p>
          </div>
        </template>
        <ReportsSalesItemsAnnualChart
          v-if="hasRealized"
          :categories="MONTH_SHORT"
          :revenue="chartRevenue"
          :net-gain="chartNetGain"
        />
        <p v-else class="text-sm text-muted py-6 text-center">
          Sem meses realizados para exibir.
        </p>
      </UCard>

      <!-- Tabela (scroll horizontal só dentro do contêiner) -->
      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <div class="overflow-x-auto max-w-full">
          <table class="w-full min-w-[56rem] text-sm tabular-nums">
            <thead>
              <tr class="border-b border-default text-xs uppercase tracking-wide text-muted">
                <th class="px-3 py-2 text-left font-semibold">
                  Mês
                </th>
                <th v-for="c in columns" :key="c.key" class="px-3 py-2 text-right font-semibold whitespace-nowrap">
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
                    :title="`Ver os itens de ${MONTH_NAMES[m.month - 1]}`"
                    @click="openMonth(m.month)"
                  >
                    {{ MONTH_NAMES[m.month - 1] }}
                  </button>
                  <span v-else class="font-medium">{{ MONTH_NAMES[m.month - 1] }}</span>
                  <span v-if="m.status === 'partial'" class="text-xs text-muted"> (parcial)</span>
                </td>
                <td
                  v-for="c in columns"
                  :key="c.key"
                  class="px-3 py-2 text-right whitespace-nowrap"
                  :class="c.key === 'netGain' && (m.netGain ?? 0) < 0 ? 'text-error' : ''"
                >
                  {{ c.format(m[c.key]) }}
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="border-t-2 border-default font-semibold bg-elevated/50">
                <td class="px-3 py-2 whitespace-nowrap">
                  Total do ano
                </td>
                <td v-for="c in columns" :key="c.key" class="px-3 py-2 text-right whitespace-nowrap">
                  {{ hasRealized ? c.format(annual.totals[c.key]) : EMPTY }}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </UCard>

      <p v-if="currentPartial" class="text-xs text-muted">
        Ano parcial: dados até {{ annual.asOf.slice(8, 10) }}/{{ annual.asOf.slice(5, 7) }}.
      </p>
    </template>
  </div>
</template>
