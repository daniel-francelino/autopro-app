<script setup lang="ts">
type CustomersFocus = 'pending' | 'inactive' | 'new' | 'top10' | ''

interface CustomersSummaryData {
  totalRevenue?: number
  estimatedRevenue?: number
  estimatedOrders?: number
  totalActiveClients?: number
  totalOrders?: number
  totalPending?: number
  pendingClients?: number
  topPending?: Array<{ name: string, value: number }>
  newClients?: number
  recurringClients?: number
  newClientsRevenue?: number
  recurringClientsRevenue?: number
  inactiveClients?: number
  longestInactive?: Array<{ name: string, days: number }>
  topTenShare?: number | null
  topTenRevenue?: number
}

const props = defineProps<{
  summary: CustomersSummaryData
  previousSummary?: (CustomersSummaryData & { period?: { from: string, to: string } }) | null
  inactiveDays?: number
  /** Card selecionado (filtra a tabela). Clicar de novo remove a seleção. */
  focus?: CustomersFocus
}>()

const emit = defineEmits<{
  'update:focus': [value: CustomersFocus]
}>()

const days = computed(() => props.inactiveDays ?? 90)

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  })
}

function formatDay(v?: string) {
  if (!v) return ''
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}

type Delta = { text: string, color: string, icon: string } | null

// Variação contra o período anterior equivalente. Sem base (anterior zerado) mostra "sem base", não um % enganoso.
function delta(current = 0, previous?: number): Delta {
  if (!props.previousSummary || previous === undefined) return null
  if (previous === 0 && current === 0) return { text: 'igual ao anterior', color: 'text-muted', icon: 'i-lucide-minus' }
  if (previous === 0) return { text: 'sem base anterior', color: 'text-muted', icon: 'i-lucide-sparkles' }
  const pct = ((current - previous) / Math.abs(previous)) * 100
  if (Math.abs(pct) < 0.05) return { text: 'igual ao anterior', color: 'text-muted', icon: 'i-lucide-minus' }
  return pct > 0
    ? { text: `+${pct.toFixed(1).replace('.', ',')}% vs anterior`, color: 'text-success', icon: 'i-lucide-trending-up' }
    : { text: `${pct.toFixed(1).replace('.', ',')}% vs anterior`, color: 'text-error', icon: 'i-lucide-trending-down' }
}

const previousLabel = computed(() => {
  const p = props.previousSummary?.period
  return p ? `Variação comparada a ${formatDay(p.from)} – ${formatDay(p.to)}` : ''
})

interface Detail { label: string, value: string, note?: string }
interface Card {
  label: string
  value: string | number
  icon: string
  color: string
  hint: string
  details?: Detail[]
  delta?: Delta
  /** Preenchido nos cards que filtram a tabela. */
  focusKey?: Exclude<CustomersFocus, ''>
  focusHint?: string
}

const s = computed(() => props.summary)

const revenueCards = computed<Card[]>(() => [
  {
    label: 'Receita total',
    value: formatCurrency(s.value.totalRevenue ?? 0),
    icon: 'i-lucide-trending-up',
    color: 'text-success',
    hint: 'Soma do valor das ordens de serviço concluídas (Concluída, Faturada ou Entregue) com data de conclusão dentro do período (OS antigas sem data de conclusão usam a data de entrada). Não é dinheiro recebido: veja "Em aberto". Orçamentos e ordens canceladas não entram.',
    details: [
      { label: 'Ordens concluídas', value: String(s.value.totalOrders ?? 0) },
      { label: 'Em aberto', value: formatCurrency(s.value.totalPending ?? 0), note: 'ainda a receber' }
    ],
    delta: delta(s.value.totalRevenue, props.previousSummary?.totalRevenue)
  },
  {
    label: 'Receita estimada',
    value: formatCurrency(s.value.estimatedRevenue ?? 0),
    icon: 'i-lucide-hourglass',
    color: 'text-warning',
    hint: 'Soma das ordens ainda em andamento (Aberta, Em andamento ou Aguardando peça) com data de entrada no período. É uma previsão: ainda pode mudar. Não inclui orçamentos nem canceladas.',
    // Sem comparação com o período anterior: é previsão, não faz sentido compará-la.
    details: [{ label: 'Ordens em andamento', value: String(s.value.estimatedOrders ?? 0) }]
  },
  {
    label: 'Clientes ativos',
    value: s.value.totalActiveClients ?? 0,
    icon: 'i-lucide-users',
    color: 'text-primary',
    hint: 'Clientes que tiveram pelo menos uma ordem (concluída ou em andamento) dentro do período e dos filtros.',
    details: [
      { label: 'Novos', value: String(s.value.newClients ?? 0), note: 'primeira OS no período' },
      { label: 'Recorrentes', value: String(s.value.recurringClients ?? 0), note: 'já tinham OS antes' }
    ],
    delta: delta(s.value.totalActiveClients, props.previousSummary?.totalActiveClients)
  },
  {
    label: 'Total de OS',
    value: s.value.totalOrders ?? 0,
    icon: 'i-lucide-clipboard-list',
    color: 'text-info',
    hint: 'Quantidade de ordens de serviço concluídas no período. As ordens em andamento não entram nessa conta.',
    delta: delta(s.value.totalOrders, props.previousSummary?.totalOrders)
  }
])

const portfolioCards = computed<Card[]>(() => [
  {
    label: 'Em aberto',
    value: formatCurrency(s.value.totalPending ?? 0),
    icon: 'i-lucide-clock',
    color: 'text-warning',
    focusKey: 'pending',
    focusHint: 'Clique para listar só os clientes com valor em aberto.',
    hint: 'O que as ordens concluídas já valem e ainda não foi pago: Receita total − Total pago. O pago vem dos recebimentos registrados em cada OS (nunca acima do valor da OS). Para ver vencimentos e parcelas, use o relatório Devedores.',
    details: [
      { label: 'Clientes devendo', value: String(s.value.pendingClients ?? 0) },
      ...(s.value.topPending ?? []).map(t => ({ label: t.name, value: formatCurrency(t.value) }))
    ]
  },
  {
    label: 'Clientes novos',
    value: s.value.newClients ?? 0,
    icon: 'i-lucide-user-plus',
    color: 'text-info',
    focusKey: 'new',
    focusHint: 'Clique para listar só os clientes novos.',
    hint: 'Cliente novo é aquele cuja primeira ordem de serviço (em qualquer data) caiu dentro do período. Mostra quanto da receita vem de gente nova e quanto de quem volta.',
    details: [
      { label: 'Receita dos novos', value: formatCurrency(s.value.newClientsRevenue ?? 0) },
      { label: 'Receita dos recorrentes', value: formatCurrency(s.value.recurringClientsRevenue ?? 0), note: `${s.value.recurringClients ?? 0} clientes` }
    ]
  },
  {
    label: 'Clientes inativos',
    value: s.value.inactiveClients ?? 0,
    icon: 'i-lucide-user-x',
    color: 'text-error',
    focusKey: 'inactive',
    focusHint: 'Clique para listar os inativos (ignora o período).',
    hint: `Clientes cuja última ordem concluída foi há ${days.value} dias ou mais. Considera o histórico inteiro, não só o período, por isso a lista ignora as datas. É a base para contatar quem parou de voltar.`,
    details: (s.value.longestInactive ?? []).map(l => ({ label: l.name, value: `${l.days} dias` }))
  },
  {
    label: 'Top 10 clientes',
    value: s.value.topTenShare == null ? '—' : `${String(s.value.topTenShare).replace('.', ',')}%`,
    icon: 'i-lucide-crown',
    color: 'text-primary',
    focusKey: 'top10',
    focusHint: 'Clique para listar os 10 maiores clientes.',
    hint: 'Parte da receita total que vem dos 10 clientes que mais geraram receita no período. Percentual alto indica dependência de poucos clientes.',
    details: [{ label: 'Receita dos 10 maiores', value: formatCurrency(s.value.topTenRevenue ?? 0) }]
  }
])

const groups = computed(() => [
  { title: 'Receita no período', icon: 'i-lucide-banknote', cards: revenueCards.value },
  { title: 'Carteira de clientes', icon: 'i-lucide-contact', cards: portfolioCards.value }
])

function toggle(card: Card) {
  if (!card.focusKey) return
  emit('update:focus', props.focus === card.focusKey ? '' : card.focusKey)
}
</script>

<template>
  <div class="space-y-4">
    <section v-for="group in groups" :key="group.title" class="space-y-2">
      <div class="flex items-center gap-2 text-muted">
        <UIcon :name="group.icon" class="size-4 shrink-0" />
        <h2 class="text-xs font-semibold uppercase tracking-wide">
          {{ group.title }}
        </h2>
      </div>
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <UPopover
          v-for="card in group.cards"
          :key="card.label"
          mode="hover"
          :open-delay="150"
          :content="{ side: 'bottom' }"
          :ui="{ content: 'max-w-sm' }"
        >
          <UCard
            tabindex="0"
            :class="[
              card.focusKey ? 'cursor-pointer transition-colors hover:bg-elevated/50' : 'cursor-help',
              card.focusKey && focus === card.focusKey ? 'ring-2 ring-primary' : ''
            ]"
            :role="card.focusKey ? 'button' : undefined"
            :aria-pressed="card.focusKey ? (focus === card.focusKey ? 'true' : 'false') : undefined"
            @click="toggle(card)"
            @keydown.enter.prevent="toggle(card)"
            @keydown.space.prevent="toggle(card)"
          >
            <div class="flex items-center gap-3">
              <div class="size-9 rounded-xl flex items-center justify-center bg-elevated shrink-0">
                <UIcon :name="card.icon" class="size-5" :class="card.color" />
              </div>
              <div class="min-w-0">
                <p class="text-base font-bold leading-tight" :class="card.color">
                  {{ card.value }}
                </p>
                <p class="text-xs text-muted truncate">
                  {{ card.label }}
                </p>
                <p
                  v-if="card.delta"
                  class="mt-0.5 flex items-center gap-1 text-xs font-medium"
                  :class="card.delta.color"
                >
                  <UIcon :name="card.delta.icon" class="size-3.5 shrink-0" />
                  <span class="truncate">{{ card.delta.text }}</span>
                </p>
              </div>
            </div>
          </UCard>

          <template #content>
            <div class="p-3 space-y-2 text-sm">
              <p class="font-semibold">
                {{ card.label }}
              </p>
              <ul v-if="card.details?.length" class="divide-y divide-default">
                <li
                  v-for="(d, idx) in card.details"
                  :key="`${idx}-${d.label}`"
                  class="flex items-baseline justify-between gap-4 py-1"
                >
                  <span>
                    {{ d.label }}
                    <span v-if="d.note" class="text-xs text-muted">· {{ d.note }}</span>
                  </span>
                  <span class="font-medium tabular-nums">{{ d.value }}</span>
                </li>
              </ul>
              <p class="text-xs text-muted">
                {{ card.hint }}
              </p>
              <p v-if="card.focusHint" class="text-xs font-medium text-primary">
                {{ focus === card.focusKey ? 'Filtro ativo: clique para remover.' : card.focusHint }}
              </p>
            </div>
          </template>
        </UPopover>
      </div>
    </section>
    <p v-if="previousLabel" class="text-xs text-muted">
      {{ previousLabel }}
    </p>
  </div>
</template>
