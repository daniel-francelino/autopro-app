<script setup lang="ts">
type CustomersFocus = 'pending' | 'inactive' | 'new' | 'top10' | ''

interface CustomersSummaryData {
  totalRevenue?: number
  totalActiveClients?: number
  totalOrders?: number
  totalPaid?: number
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

interface Detail { label: string, value: string, note?: string }
interface Card {
  label: string
  value: string | number
  icon: string
  color: string
  hint: string
  /** Base do número, em uma linha abaixo do nome (como na Visão Geral). */
  sub?: string
  details?: Detail[]
  /** Preenchido nos cards que filtram a tabela. */
  focusKey?: Exclude<CustomersFocus, ''>
  focusHint?: string
}

const s = computed(() => props.summary)

const revenueCards = computed<Card[]>(() => [
  {
    label: 'Faturamento do período',
    sub: 'ordens concluídas',
    value: formatCurrency(s.value.totalRevenue ?? 0),
    icon: 'i-lucide-trending-up',
    color: 'text-green-600',
    hint: 'Soma do valor das ordens de serviço concluídas (Concluída, Faturada ou Entregue) com data de conclusão dentro do período. Orçamentos e ordens canceladas não entram.',
    details: [
      { label: 'Ordens concluídas', value: String(s.value.totalOrders ?? 0) },
      { label: 'Falta receber', value: formatCurrency(s.value.totalPending ?? 0) }
    ]
  },
  {
    label: 'Já recebido',
    sub: 'das ordens concluídas',
    value: formatCurrency(s.value.totalPaid ?? 0),
    icon: 'i-lucide-circle-check',
    color: 'text-green-600',
    hint: 'Quanto das ordens concluídas no período já foi pago pelos clientes. Soma os recebimentos registrados em cada OS (nunca acima do valor da OS).'
  },
  {
    label: 'Falta receber',
    sub: 'das ordens concluídas',
    value: formatCurrency(s.value.totalPending ?? 0),
    icon: 'i-lucide-clock',
    color: 'text-amber-500',
    focusKey: 'pending',
    focusHint: 'Clique para listar só os clientes com valor em aberto.',
    hint: 'O que as ordens concluídas já valem e ainda não foi pago: Faturamento do período − Já recebido. O pago vem dos recebimentos registrados em cada OS (nunca acima do valor da OS).',
    details: [
      { label: 'Clientes devendo', value: String(s.value.pendingClients ?? 0) },
      ...(s.value.topPending ?? []).map(t => ({ label: t.name, value: formatCurrency(t.value) }))
    ]
  },
  {
    label: 'Ordens finalizadas',
    value: s.value.totalOrders ?? 0,
    icon: 'i-lucide-clipboard-list',
    color: 'text-green-600',
    hint: 'Quantidade de ordens de serviço concluídas no período. As ordens em andamento não entram nessa conta.'
  }
])

const portfolioCards = computed<Card[]>(() => [
  {
    label: 'Clientes ativos',
    sub: 'com ordem no período',
    value: s.value.totalActiveClients ?? 0,
    icon: 'i-lucide-users',
    color: 'text-primary',
    hint: 'Clientes que tiveram pelo menos uma ordem (concluída ou em andamento) dentro do período e dos filtros.',
    details: [
      { label: 'Novos', value: String(s.value.newClients ?? 0), note: 'primeira OS no período' },
      { label: 'Recorrentes', value: String(s.value.recurringClients ?? 0), note: 'já tinham OS antes' }
    ]
  },
  {
    label: 'Novos clientes',
    sub: 'primeira OS no período',
    value: s.value.newClients ?? 0,
    icon: 'i-lucide-user-plus',
    color: 'text-primary',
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
    sub: `sem ordem há ${days.value}+ dias`,
    value: s.value.inactiveClients ?? 0,
    icon: 'i-lucide-user-x',
    color: 'text-red-500',
    focusKey: 'inactive',
    focusHint: 'Clique para listar os inativos (ignora o período).',
    hint: `Clientes cuja última ordem concluída foi há ${days.value} dias ou mais. Considera o histórico inteiro, não só o período, por isso a lista ignora as datas. É a base para contatar quem parou de voltar.`,
    details: (s.value.longestInactive ?? []).map(l => ({ label: l.name, value: `${l.days} dias` }))
  },
  {
    label: 'Top 10 clientes',
    sub: 'do faturamento',
    value: s.value.topTenShare == null ? '—' : `${String(s.value.topTenShare).replace('.', ',')}%`,
    icon: 'i-lucide-crown',
    color: 'text-primary',
    focusKey: 'top10',
    focusHint: 'Clique para listar os 10 maiores clientes.',
    hint: 'Parte do faturamento que vem dos 10 clientes que mais geraram receita no período. Percentual alto indica dependência de poucos clientes.',
    details: [{ label: 'Receita dos 10 maiores', value: formatCurrency(s.value.topTenRevenue ?? 0) }]
  }
])

const groups = computed(() => [
  { title: 'Faturamento no período', icon: 'i-lucide-banknote', cards: revenueCards.value },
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
                <p class="text-xs font-medium leading-tight">
                  {{ card.label }}
                </p>
                <p v-if="card.sub" class="text-[11px] text-muted leading-tight line-clamp-2">
                  {{ card.sub }}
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
  </div>
</template>
