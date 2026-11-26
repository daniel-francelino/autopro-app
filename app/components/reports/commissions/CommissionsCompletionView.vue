<script setup lang="ts">
// Visão 2 do relatório de Comissões ("Por conclusão da OS"): conferência do que falta lançar.
// Autocontida: filtros, cards e tabela. Ver docs/architecture/comissoes-duas-visoes-plano.md (4.2).
// Período e funcionários são compartilhados com a Visão 1 (useReportDateRange); os filtros que mudam de semântica
// usam chaves de URL PRÓPRIAS (launchState, cOsPayment, cOsMethod, cSortBy, cSortOrder) para não
// contaminar a Visão 1 via localStorage.
import type { SortingState } from '@tanstack/vue-table'
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'
import type { CompletionReportItem } from '~/composables/useCommissionsCompletionReport'
import { ActionCode } from '~/constants/action-codes'
import { buildCommissionEstimateCard, EMPTY_COMMISSION_ESTIMATE } from '../../../../lib/utils/commission-estimate'
import { PAYMENT_STATUS_COLOR, PAYMENT_STATUS_ICON, PAYMENT_STATUS_LABEL } from '~/utils/service-orders'
import {
  COMPLETION_PAYMENT_METHOD_VALUES,
  COMPLETION_PAYMENT_STATUS_VALUES,
  buildCompletionQuery,
  normalizeCompletionLaunchState,
  normalizeCompletionSort,
  normalizeCompletionSortOrder,
  pickAllowed,
  type CompletionLaunchStateValue
} from '../../../../lib/utils/commission-completion-filters'

interface Detail { label: string, value: string, note?: string, sub?: boolean }

const toast = useToast()
const { can } = useWorkshopPermissions()
// Mesmo gate da exportação da Visão 1.
const canExport = computed(() => can(ActionCode.REPORTS_COMMISSIONS))

const { dateFrom, selectedEmployees, dateTo } = useReportDateRange()

// Filtros próprios (chaves de URL próprias; valores validados contra a lista permitida).
const osPaymentParam = useReportQueryParam('cOsPayment', [] as string[])
const osMethodParam = useReportQueryParam('cOsMethod', [] as string[])
const launchStateParam = useReportQueryParam<string>('launchState', 'all')
const sortByParam = useReportQueryParam<string>('cSortBy', 'completion')
const sortOrderParam = useReportQueryParam<string>('cSortOrder', 'desc')

const paymentStatus = computed<string[]>({
  get: () => pickAllowed(osPaymentParam.value, COMPLETION_PAYMENT_STATUS_VALUES),
  set: (v) => { osPaymentParam.value = pickAllowed(v, COMPLETION_PAYMENT_STATUS_VALUES) }
})
const paymentMethods = computed<string[]>({
  get: () => pickAllowed(osMethodParam.value, COMPLETION_PAYMENT_METHOD_VALUES),
  set: (v) => { osMethodParam.value = pickAllowed(v, COMPLETION_PAYMENT_METHOD_VALUES) }
})
const launchState = computed<CompletionLaunchStateValue>({
  get: () => normalizeCompletionLaunchState(launchStateParam.value),
  set: (v) => { launchStateParam.value = normalizeCompletionLaunchState(v) }
})
const sortBy = computed(() => normalizeCompletionSort(sortByParam.value))
const sortOrder = computed(() => normalizeCompletionSortOrder(sortOrderParam.value))

// Busca: só em memória (não vai para a URL nem para o localStorage).
const search = ref('')
const debouncedSearch = refDebounced(search, 400)

const {
  summary, items, employees, truncated, isLoading, error, load
} = useCommissionsCompletionReport({
  dateFrom, dateTo, selectedEmployees,
  paymentStatus, paymentMethods, launchState,
  searchTerm: debouncedSearch, sortBy, sortOrder
})

onMounted(load)

// Opções dos filtros
// Mesmos rótulos, cores e ícones da página de Ordens de Serviço.
const paymentStatusOptions: TagFilterOption[] = COMPLETION_PAYMENT_STATUS_VALUES.map(value => ({
  value,
  label: PAYMENT_STATUS_LABEL[value] ?? value,
  color: PAYMENT_STATUS_COLOR[value] ?? 'neutral',
  icon: PAYMENT_STATUS_ICON[value]
}))
const paymentMethodOptions: TagFilterOption[] = [
  { value: 'cash', label: 'Dinheiro', color: 'neutral', icon: 'i-lucide-banknote' },
  { value: 'pix', label: 'Pix', color: 'success', icon: 'i-lucide-zap' },
  { value: 'credit_card', label: 'Cartão Crédito', color: 'primary', icon: 'i-lucide-credit-card' },
  { value: 'debit_card', label: 'Cartão Débito', color: 'info', icon: 'i-lucide-credit-card' },
  { value: 'bank_transfer', label: 'Transferência', color: 'neutral', icon: 'i-lucide-landmark' },
  { value: 'no_payment_method', label: 'Sem pagamento', color: 'error', icon: 'i-lucide-ban' }
]
// O servidor filtra por "com algo lançado" (lançada + parcial) e "com restante a lançar" (parcial + não lançada).
const launchStateItems = [
  { label: 'Todas', value: 'all' },
  { label: 'Com comissão lançada', value: 'launched' },
  { label: 'Com restante a lançar', value: 'unlaunched' }
]

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}
const employeeOptions = computed<TagFilterOption[]>(() =>
  [...employees.value]
    .filter(e => e?.label)
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    .map(e => ({ value: e.value, label: e.label, color: 'neutral' as const, initials: getInitials(e.label) }))
)

// Formatação
function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
function formatDate(v: string | null) {
  if (!v) return '—'
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// Cards (4.2)
const stats = computed(() => {
  const s = summary.value
  const estimateCard = buildCommissionEstimateCard(s.estimate ?? EMPTY_COMMISSION_ESTIMATE)
  return [
    {
      label: 'Total lançado', value: formatCurrency(s.launchedTotal), icon: 'i-lucide-wallet', color: 'text-primary',
      filter: 'launched' as CompletionLaunchStateValue,
      description: plural(s.ordersLaunched, 'lançamento', 'lançamentos'),
      hint: 'Soma do que já foi lançado (pago + pendente; canceladas ficam fora) nas OS do período. Clique para filtrar a lista só com OS que têm comissão lançada.',
      details: [
        { label: 'OS × funcionário com lançamento', value: String(s.ordersLaunched) },
        { label: 'Valor lançado', value: formatCurrency(s.launchedTotal) },
        { label: 'Restante a lançar (estimado)', value: formatCurrency(s.unlaunched.total) }
      ] as Detail[]
    },
    {
      label: 'Comissões pagas', value: formatCurrency(s.launchedPaid), icon: 'i-lucide-hand-coins', color: 'text-green-600',
      description: 'das OS concluídas no período',
      hint: 'Parte do lançado nas OS concluídas no período que já foi paga ao funcionário, em qualquer data de pagamento.',
      details: [
        { label: 'Total lançado', value: formatCurrency(s.launchedTotal) },
        { label: 'Pago', value: formatCurrency(s.launchedPaid), sub: true },
        { label: 'Pendente de pagamento', value: formatCurrency(s.launchedPending), sub: true }
      ] as Detail[]
    },
    {
      label: 'Comissões pendentes de pagamento', value: formatCurrency(s.launchedPending), icon: 'i-lucide-hourglass', color: 'text-amber-500',
      description: 'das OS concluídas no período',
      hint: 'Parte do lançado nas OS concluídas no período que ainda não foi paga ao funcionário (canceladas ficam fora).',
      details: [
        { label: 'Total lançado', value: formatCurrency(s.launchedTotal) },
        { label: 'Pendente de pagamento', value: formatCurrency(s.launchedPending), sub: true },
        { label: 'Já pago', value: formatCurrency(s.launchedPaid), sub: true }
      ] as Detail[]
    },
    {
      label: 'Sem comissão lançada', value: formatCurrency(s.unlaunched.total), icon: 'i-lucide-alert-triangle', color: 'text-amber-500',
      filter: 'unlaunched' as CompletionLaunchStateValue,
      description: `${plural(s.unlaunched.orders, 'OS', 'OS')} · valor estimado`,
      hint: 'OS com valor de comissão ainda a lançar. O valor estimado é o direito calculado pelas regras vigentes menos o já lançado; muda se a OS ou o plano mudar. Esta tela não altera a regra de liberação.',
      details: [
        { label: 'OS com restante a lançar', value: String(s.unlaunched.orders) },
        { label: 'Valor estimado', value: formatCurrency(s.unlaunched.total) },
        { label: 'Liberável agora', value: formatCurrency(s.unlaunched.releasableNow), sub: true },
        { label: 'Aguardando recebimento', value: formatCurrency(s.unlaunched.awaitingReceipt), sub: true }
      ] as Detail[]
    },
    {
      label: 'OS concluídas no período', value: String(s.orders), icon: 'i-lucide-clipboard-check', color: 'text-green-600',
      description: 'com funcionário responsável',
      hint: 'OS concluídas, faturadas ou entregues, com conclusão dentro do período, que têm ao menos um funcionário com comissão a conferir.',
      details: [] as Detail[]
    },
    {
      label: estimateCard.label, value: estimateCard.value, icon: 'i-lucide-scale',
      color: estimateCard.tone === 'ok' ? 'text-green-600' : 'text-amber-500',
      description: estimateCard.description,
      hint: `${estimateCard.hint} Clique para listar as OS com diferença.`,
      details: estimateCard.details as Detail[],
      action: 'estimate' as const
    }
  ]
})

// Dois grupos: 3 em cima (lançado, pago e pendente) e 3 embaixo (sem comissão lançada, OS do período e estimado).
const statGroups = computed(() => [
  { key: 'launch', title: 'Lançamentos', icon: 'i-lucide-wallet', cards: stats.value.slice(0, 3) },
  { key: 'check', title: 'Conferência', icon: 'i-lucide-scale', cards: stats.value.slice(3) }
])

// Lista lateral (igual a Itens vendidos): OS x funcionário com diferença entre estimado e lançado.
const estimateListOpen = ref(false)

// Card clicável: aplica o filtro "Situação da comissão" correspondente (clicar de novo limpa).
function onStatClick(stat: { filter?: CompletionLaunchStateValue, action?: 'estimate' }) {
  if (stat.action === 'estimate') {
    estimateListOpen.value = true
    return
  }
  toggleStatFilter(stat.filter)
}
function toggleStatFilter(filter?: CompletionLaunchStateValue) {
  if (!filter) return
  launchState.value = launchState.value === filter ? 'all' : filter
}

// Tabela: ordenação no servidor (sortBy/sortOrder); paginação no cliente sobre o conjunto retornado.
const SORT_COLUMN_TO_KEY: Record<string, string> = {
  orderNumber: 'order',
  employeeName: 'employee',
  completionDate: 'completion',
  entitled: 'entitled'
}
const sorting = computed<SortingState>({
  get: () => {
    const column = Object.keys(SORT_COLUMN_TO_KEY).find(c => SORT_COLUMN_TO_KEY[c] === sortBy.value) ?? 'completionDate'
    return [{ id: column, desc: sortOrder.value !== 'asc' }]
  },
  set: (val) => {
    sortByParam.value = SORT_COLUMN_TO_KEY[val[0]?.id ?? ''] ?? 'completion'
    sortOrderParam.value = val[0]?.desc === false ? 'asc' : 'desc'
  }
})

// A ordem já vem do servidor; sortingFn neutro evita reordenar só a página no cliente.
const keepServerOrder = () => 0
const columns = [
  { accessorKey: 'orderNumber', header: 'OS', sortingFn: keepServerOrder, meta: { class: { th: 'min-w-[160px]', td: 'min-w-[160px]' } } },
  { accessorKey: 'employeeName', header: 'Funcionário', sortingFn: keepServerOrder },
  { accessorKey: 'completionDate', header: 'Concluída em', sortingFn: keepServerOrder },
  { accessorKey: 'entitled', header: 'Estimado', sortingFn: keepServerOrder },
  { id: 'launched', header: 'Lançado', enableSorting: false },
  { id: 'state', header: 'Situação', enableSorting: false },
  { id: 'actions', header: '', enableSorting: false }
]

// Árvore por OS: linha-pai (totais da OS) + linhas-filho (um funcionário cada). A ordem das OS segue a ordem
// do servidor (primeira aparição de cada OS). Valores do pai = soma dos filhos; não há regra nova aqui.
type TableRow = CompletionReportItem & { rowKind: 'order' | 'employee', childCount: number, expanded: boolean, isLast: boolean }

const groups = computed(() => {
  const map = new Map<string, CompletionReportItem[]>()
  for (const it of items.value) {
    const list = map.get(it.orderId)
    if (list) list.push(it)
    else map.set(it.orderId, [it])
  }
  return [...map.values()]
})

const expandedOrders = ref(new Set<string>())
function toggleOrder(orderId: string) {
  const next = new Set(expandedOrders.value)
  if (!next.delete(orderId)) next.add(orderId)
  expandedOrders.value = next
}
const allExpanded = computed(() => groups.value.length > 0 && groups.value.every(g => expandedOrders.value.has(g[0]!.orderId)))
function toggleAll() {
  expandedOrders.value = allExpanded.value ? new Set() : new Set(groups.value.map(g => g[0]!.orderId))
}

function aggregateState(children: CompletionReportItem[]): CompletionReportItem['state'] {
  if (children.every(c => c.state === 'launched')) return 'launched'
  if (children.every(c => c.state === 'unlaunched')) return 'unlaunched'
  return 'partial'
}
const sum = (list: CompletionReportItem[], f: (c: CompletionReportItem) => number) =>
  Math.round(list.reduce((a, c) => a + f(c), 0) * 100) / 100

// Scroll infinito no cliente: o servidor já devolve o conjunto todo; a tabela revela OS em lotes de PAGE_SIZE.
const PAGE_SIZE = 20
const visibleCount = ref(PAGE_SIZE)
const hasMore = computed(() => visibleCount.value < groups.value.length)
function loadMore() {
  if (hasMore.value) visibleCount.value += PAGE_SIZE
}
// Nova carga ou nova ordenação: volta ao primeiro lote.
watch(items, () => {
  visibleCount.value = PAGE_SIZE
})

const tableRows = computed<TableRow[]>(() => {
  const out: TableRow[] = []
  for (const children of groups.value.slice(0, visibleCount.value)) {
    const first = children[0]!
    const expanded = expandedOrders.value.has(first.orderId)
    out.push({
      ...first,
      rowKind: 'order',
      childCount: children.length,
      expanded,
      isLast: false,
      employeeName: plural(children.length, 'funcionário', 'funcionários'),
      entitled: sum(children, c => c.entitled),
      launched: sum(children, c => c.launched),
      remaining: sum(children, c => c.remaining),
      releasableNow: sum(children, c => c.releasableNow),
      state: aggregateState(children),
      noEntitlement: false
    })
    if (expanded) {
      children.forEach((c, i) => {
        out.push({ ...c, rowKind: 'employee', childCount: 0, expanded: false, isLast: i === children.length - 1 })
      })
    }
  }
  return out
})

function rowItem(row: { original: unknown }): TableRow {
  return row.original as TableRow
}
function rowId(row: Record<string, unknown>) {
  return row.rowKind === 'order' ? `o:${row.orderId}` : `${row.orderId}:${row.employeeId}`
}

const STATE_UI: Record<CompletionReportItem['state'], { label: string, color: 'success' | 'warning' | 'neutral', icon: string }> = {
  launched: { label: 'Lançada', color: 'success', icon: 'i-lucide-circle-check' },
  partial: { label: 'Parcial', color: 'warning', icon: 'i-lucide-circle-dashed' },
  unlaunched: { label: 'Não lançada', color: 'neutral', icon: 'i-lucide-circle-dot' }
}

// Exportação (mesmos filtros da tela; o servidor usa o mesmo motor, sem o teto da tela)
const exporting = ref<'csv' | 'pdf' | null>(null)
const exportItems = computed(() => [[
  { label: 'Exportar CSV', icon: 'i-lucide-file-spreadsheet', disabled: exporting.value !== null, onSelect: () => exportReport('csv') },
  { label: 'Exportar PDF', icon: 'i-lucide-file-text', disabled: exporting.value !== null, onSelect: () => exportReport('pdf') }
]])

async function exportReport(format: 'csv' | 'pdf') {
  exporting.value = format
  try {
    const res = await $fetch<{ success: boolean, data: { fileName: string, contentType: string, base64: string } }>(
      '/api/reports/export-commissions',
      {
        method: 'POST',
        body: {
          format,
          view: 'completion',
          ...buildCompletionQuery({
            dateFrom: dateFrom.value,
            dateTo: dateTo.value,
            employeeIds: selectedEmployees.value,
            paymentStatus: paymentStatus.value,
            paymentMethods: paymentMethods.value,
            launchState: launchState.value,
            searchTerm: debouncedSearch.value,
            sortBy: sortBy.value,
            sortOrder: sortOrder.value
          })
        }
      }
    )
    if (res.data?.base64) {
      const bstr = atob(res.data.base64)
      const bytes = new Uint8Array(bstr.length)
      for (let i = 0; i < bstr.length; i++) bytes[i] = bstr.charCodeAt(i)!
      const blob = new Blob([bytes], { type: res.data.contentType })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = res.data.fileName
      a.click()
      URL.revokeObjectURL(url)
    }
  } catch {
    toast.add({ title: 'Erro ao exportar relatório', color: 'error' })
  } finally {
    exporting.value = null
  }
}
</script>

<template>
  <div class="space-y-4">
    <UCard :ui="{ body: 'p-3' }">
      <div class="grid grid-cols-2 gap-3">
        <div class="col-span-2 flex items-center gap-2 text-muted">
          <UIcon name="i-lucide-filter" class="size-4" />
          <span class="text-sm font-medium">Filtros</span>
        </div>

        <div class="col-span-2 sm:col-span-1">
          <p class="mb-1 text-xs font-medium text-muted">
            Data de conclusão da OS
          </p>
          <UiDateRangePicker v-model:from="dateFrom" v-model:to="dateTo" class="w-full" />
        </div>
        <div class="col-span-2 sm:col-span-1">
          <p class="mb-1 text-xs font-medium text-muted">
            Buscar
          </p>
          <UInput
            v-model="search"
            icon="i-lucide-search"
            placeholder="Número da OS ou funcionário"
            class="w-full"
            :ui="{ base: 'h-9' }"
          />
        </div>

        <div class="col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p class="mb-1 text-xs font-medium text-muted">
              Funcionário
            </p>
            <UiTagFilter
              v-model="selectedEmployees"
              :options="employeeOptions"
              placeholder="Selecionar"
              class="w-full"
            />
          </div>
          <div>
            <p class="mb-1 text-xs font-medium text-muted">
              Pagamento da OS
            </p>
            <UiTagFilter
              v-model="paymentStatus"
              :options="paymentStatusOptions"
              placeholder="Todos"
              class="w-full"
            />
          </div>
          <div>
            <p class="mb-1 text-xs font-medium text-muted">
              Forma de pagamento da OS
            </p>
            <UiTagFilter
              v-model="paymentMethods"
              :options="paymentMethodOptions"
              placeholder="Todas"
              class="w-full"
            />
          </div>
          <div>
            <p class="mb-1 text-xs font-medium text-muted">
              Situação da comissão
            </p>
            <USelect
              v-model="launchState"
              :items="launchStateItems"
              value-key="value"
              class="w-full"
              :ui="{ base: 'h-9' }"
            />
          </div>
        </div>
      </div>
    </UCard>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Erro ao carregar o relatório"
      :description="error"
      :actions="[{ label: 'Tentar novamente', color: 'error', variant: 'outline', onClick: load }]"
    />

    <div class="space-y-4" :class="isLoading ? 'opacity-60' : ''">
      <section v-for="group in statGroups" :key="group.key" class="space-y-2">
        <div class="flex items-center gap-2 text-muted">
          <UIcon :name="group.icon" class="size-4 shrink-0" />
          <h3 class="text-xs font-semibold uppercase tracking-wide">
            {{ group.title }}
          </h3>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <UPopover
            v-for="stat in group.cards"
            :key="stat.label"
            mode="hover"
            :open-delay="150"
            :content="{ side: 'bottom' }"
            :ui="{ content: 'max-w-sm' }"
          >
            <UCard
              tabindex="0"
              :role="stat.filter || stat.action ? 'button' : undefined"
              :aria-pressed="stat.filter ? launchState === stat.filter : undefined"
              :class="[
                stat.filter || stat.action ? 'cursor-pointer transition hover:bg-elevated/50' : 'cursor-help',
                stat.filter && launchState === stat.filter ? 'ring-2 ring-primary' : ''
              ]"
              @click="onStatClick(stat)"
              @keydown.enter.prevent="onStatClick(stat)"
              @keydown.space.prevent="onStatClick(stat)"
            >
              <div class="flex items-center gap-3">
                <div class="size-9 shrink-0 rounded-xl flex items-center justify-center bg-elevated">
                  <UIcon :name="stat.icon" class="size-5" :class="stat.color" />
                </div>
                <div class="min-w-0">
                  <p class="text-base font-bold leading-tight" :class="stat.color">
                    {{ stat.value }}
                  </p>
                  <p class="text-xs font-medium leading-tight">
                    {{ stat.label }}
                  </p>
                  <p class="line-clamp-2 text-[11px] leading-tight text-muted">
                    {{ stat.description }}
                  </p>
                </div>
              </div>
            </UCard>

            <template #content>
              <div class="space-y-2 p-3 text-sm">
                <p class="font-semibold">
                  {{ stat.label }}
                  <span class="text-xs font-normal text-muted">· {{ stat.description }}</span>
                </p>
                <ul v-if="stat.details.length" class="divide-y divide-default">
                  <li
                    v-for="(d, idx) in stat.details"
                    :key="`${idx}-${d.label}`"
                    class="flex items-baseline justify-between gap-4 py-1"
                    :class="d.sub ? 'pl-4 text-xs text-muted' : ''"
                  >
                    <span>{{ d.label }}</span>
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

    <UAlert
      v-if="truncated && !error"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Lista parcial"
      :description="`Mostrando as primeiras ${items.length} linhas. Os cards consideram todas as linhas do período. Estreite o período ou use os filtros para ver as demais.`"
    />

    <AppDataTableInfinite
      v-model:sorting="sorting"
      :columns="columns"
      :data="tableRows as unknown as Record<string, unknown>[]"
      :total="groups.length"
      :has-more="hasMore"
      :loading="isLoading"
      :get-row-id="rowId"
      empty-icon="i-lucide-clipboard-check"
      empty-title="Nenhuma OS encontrada"
      empty-description="Não há OS concluídas com comissão a conferir para os filtros e o período selecionados."
      @load-more="loadMore"
    >
      <template #toolbar-right>
        <UButton
          :icon="allExpanded ? 'i-lucide-chevrons-down-up' : 'i-lucide-chevrons-up-down'"
          :label="allExpanded ? 'Recolher tudo' : 'Expandir tudo'"
          color="neutral"
          variant="outline"
          size="sm"
          :disabled="groups.length === 0"
          @click="toggleAll"
        />
        <UTooltip v-if="canExport" text="Exportar relatório">
          <UDropdownMenu :items="exportItems" :content="{ align: 'end' }" :ui="{ content: 'min-w-44' }">
            <UButton
              icon="i-lucide-download"
              aria-label="Exportar relatório"
              color="neutral"
              variant="outline"
              size="sm"
              square
              :loading="exporting !== null"
            />
          </UDropdownMenu>
        </UTooltip>
      </template>

      <template #orderNumber-cell="{ row }">
        <div v-if="rowItem(row).rowKind === 'order'" class="relative -my-3.5 flex items-start gap-2 py-3.5">
          <!-- Haste que desce do pai até os filhos -->
          <span v-if="rowItem(row).expanded" class="absolute bottom-0 left-3 top-10 border-l border-accented" aria-hidden="true" />
          <UButton
            :icon="rowItem(row).expanded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
            :aria-label="rowItem(row).expanded ? 'Recolher funcionários' : 'Expandir funcionários'"
            :aria-expanded="rowItem(row).expanded"
            color="neutral"
            variant="ghost"
            size="xs"
            square
            @click="toggleOrder(rowItem(row).orderId)"
          />
          <div class="flex flex-col gap-1 leading-tight">
            <span v-if="rowItem(row).orderNumber" class="font-mono text-sm text-muted">#{{ rowItem(row).orderNumber }}</span>
            <span v-else class="text-muted">—</span>
            <ReportsCommissionsOrderStatusChips
              :status="rowItem(row).orderStatus"
              :payment-status="rowItem(row).orderPaymentStatus"
            />
          </div>
        </div>
        <div v-else class="relative -my-3.5 h-12 pl-9" aria-hidden="true">
          <!-- Haste vertical (até o meio na última linha) + ramo horizontal até o funcionário -->
          <span
            class="absolute left-3 top-0 border-l border-accented"
            :class="rowItem(row).isLast ? 'h-1/2 rounded-bl-md' : 'bottom-0'"
          />
          <span class="absolute left-3 top-1/2 w-5 border-t border-accented" />
        </div>
      </template>

      <template #employeeName-cell="{ row }">
        <span v-if="rowItem(row).rowKind === 'order'" class="text-muted">{{ rowItem(row).employeeName }}</span>
        <span v-else class="text-highlighted">{{ rowItem(row).employeeName }}</span>
      </template>

      <template #completionDate-cell="{ row }">
        <template v-if="rowItem(row).rowKind === 'order'">
          {{ formatDate(rowItem(row).completionDate) }}
        </template>
      </template>

      <template #entitled-cell="{ row }">
        <div class="flex flex-col items-start gap-1">
          <span class="tabular-nums">{{ formatCurrency(rowItem(row).entitled) }}</span>
          <UTooltip
            v-if="rowItem(row).noEntitlement"
            text="Há comissão lançada para este funcionário, mas as regras vigentes não calculam direito (regra removida ou funcionário inativo)."
          >
            <UBadge
              color="warning"
              variant="subtle"
              size="sm"
              label="Sem direito calculado"
              leading-icon="i-lucide-triangle-alert"
            />
          </UTooltip>
        </div>
      </template>

      <template #launched-cell="{ row }">
        <span class="tabular-nums">{{ formatCurrency(rowItem(row).launched) }}</span>
      </template>

      <template #state-cell="{ row }">
        <UBadge
          :color="STATE_UI[rowItem(row).state].color"
          :label="STATE_UI[rowItem(row).state].label"
          :leading-icon="STATE_UI[rowItem(row).state].icon"
          variant="subtle"
          size="sm"
        />
      </template>

      <template #actions-cell="{ row }">
        <UTooltip v-if="rowItem(row).rowKind === 'order'" text="Abrir OS">
          <UButton
            :to="`/app/service-orders/${rowItem(row).orderId}`"
            target="_blank"
            icon="i-lucide-external-link"
            aria-label="Abrir OS"
            color="neutral"
            variant="ghost"
            size="xs"
          />
        </UTooltip>
      </template>
    </AppDataTableInfinite>

    <ReportsSalesItemsCommissionEstimateSlideover
      :open="estimateListOpen"
      :rows="items"
      :estimate="summary.estimate ?? null"
      :truncated="truncated"
      @update:open="estimateListOpen = $event"
    />
  </div>
</template>
