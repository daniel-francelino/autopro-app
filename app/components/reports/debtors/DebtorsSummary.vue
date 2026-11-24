<script setup lang="ts">
import { formatDaysOverdue, percentOf } from '~/utils/report-debtors'

interface Bucket { amount: number, count: number }
interface Detail { label: string, value: string }

const emit = defineEmits<{ select: [key: string] }>()

const props = defineProps<{
  totals: {
    total?: number
    overdue?: number
    current?: number
    cancelled?: number
  }
  counts: {
    clients?: number
    orders?: number
  }
  viewMode?: 'clients' | 'orders' | 'custom'
  /** Card de foco ativo na lista (d1_30, d31_60, over60, oldest) e cliente filtrado (maior valor em atraso). */
  activeFocus?: string | null
  activeClientIds?: string[]
  summary?: {
    overdueByAge?: { d1_30?: Bucket, d31_60?: Bucket, d61_90?: Bucket, d90plus?: Bucket }
    topDebtor?: { clientId: string, clientName: string, totalOwed: number, overdueAmount: number } | null
    oldestOverdueDays?: number
    received?: { amount: number, count: number, orders: number }
    byKind?: Record<'launched' | 'notLaunched' | 'planResidual', (Bucket & { overdue?: number, current?: number }) | undefined>
  } | null
  loading?: boolean
}>()

function isActive(key: string) {
  const topId = props.summary?.topDebtor?.clientId
  const clientFiltered = (props.activeClientIds?.length ?? 0) > 0
  if (key === 'received') return false
  if (key === 'total') return !props.activeFocus && !clientFiltered
  if (key === 'topDebtor') return Boolean(topId) && props.activeClientIds?.length === 1 && props.activeClientIds[0] === topId
  return props.activeFocus === key
}

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const roundCents = (v: number) => Math.round(v * 100) / 100
const overdue = computed(() => props.totals.overdue ?? 0)

// Detalhe do card: quanto do valor está em dia e quanto está em atraso.
function kindDetails(kind?: (Bucket & { overdue?: number, current?: number }) | null): Detail[] {
  const amount = kind?.amount ?? 0
  return [
    { label: 'Em dia', note: `${percentOf(kind?.current ?? 0, amount)}%`, value: formatCurrency(kind?.current ?? 0) },
    { label: 'Em atraso', note: `${percentOf(kind?.overdue ?? 0, amount)}%`, value: formatCurrency(kind?.overdue ?? 0) }
  ]
}

// Aba Personalizado: só Total a receber, Em atraso e Em dia (sem faixas de atraso nem prioridade de cobrança).
const customSections = computed(() => {
  const total = props.totals.total ?? 0
  const current = props.totals.current ?? 0
  const clients = props.counts.clients ?? 0
  const orders = props.counts.orders ?? 0
  return [{
    key: 'receivable',
    title: 'Pendências a receber',
    icon: 'i-lucide-badge-dollar-sign',
    cards: [
      {
        key: 'total',
        label: 'Total a receber',
        sub: `${plural(clients, 'cliente', 'clientes')} · ${plural(orders, 'OS', 'OS')}`,
        value: formatCurrency(total),
        icon: 'i-lucide-wallet',
        color: 'text-primary',
        details: [] as Detail[],
        hint: 'Soma das parcelas lançadas pendentes (vencidas e a vencer) e das OS sem parcela, dentro dos filtros atuais. Parcelas parcialmente pagas contam só o que falta.'
      },
      {
        key: 'overdue',
        label: 'Em atraso',
        sub: `${percentOf(overdue.value, total)}% do total`,
        value: formatCurrency(overdue.value),
        icon: 'i-lucide-triangle-alert',
        color: 'text-error',
        details: [] as Detail[],
        hint: 'Parte do total cujo vencimento já passou.'
      },
      {
        key: 'current',
        label: 'Em dia',
        sub: `${percentOf(current, total)}% do total`,
        value: formatCurrency(current),
        icon: 'i-lucide-calendar-check-2',
        color: 'text-success',
        details: [] as Detail[],
        hint: 'Parte do total que ainda não venceu (vence hoje ou depois).'
      }
    ]
  }]
})

const sections = computed(() => {
  if (props.viewMode === 'custom') return customSections.value
  const clients = props.counts.clients ?? 0
  const orders = props.counts.orders ?? 0
  const result: Array<{
    key: string
    title: string
    icon: string
    cards: Array<{ key: string, label: string, sub: string, value: string, icon: string, color: string, details: Detail[], hint: string }>
  }> = [
    {
      key: 'receivable',
      title: props.viewMode === 'orders' ? 'OS concluídas no período' : 'Pendências a receber',
      icon: 'i-lucide-badge-dollar-sign',
      cards: [
        ...(props.viewMode === 'orders'
          ? [
              {
                key: 'received',
                label: 'Recebido',
                sub: `${plural(props.summary?.received?.count ?? 0, 'OS', 'OS')} com recebimento`,
                value: formatCurrency(props.summary?.received?.amount ?? 0),
                icon: 'i-lucide-hand-coins',
                color: 'text-success',
                details: [] as Detail[],
                hint: 'Pagamentos já recebidos das OS concluídas no período (inclusive de OS quitadas, que não têm pendência), independente da data em que foram pagos.'
              },
              {
                key: 'launched',
                label: 'Lançado pendente',
                sub: plural(props.summary?.byKind?.launched?.count ?? 0, 'parcela', 'parcelas'),
                value: formatCurrency(props.summary?.byKind?.launched?.amount ?? 0),
                icon: 'i-lucide-receipt-text',
                color: 'text-primary',
                details: kindDetails(props.summary?.byKind?.launched),
                hint: 'Parcelas já lançadas das OS concluídas no período e ainda não pagas (em dia + em atraso). Parcelas parcialmente pagas contam só o que falta.'
              },
              {
                key: 'notLaunched',
                label: 'Não lançado',
                sub: plural(props.summary?.byKind?.notLaunched?.count ?? 0, 'OS', 'OS'),
                value: formatCurrency(props.summary?.byKind?.notLaunched?.amount ?? 0),
                icon: 'i-lucide-file-question',
                color: 'text-warning',
                details: kindDetails(props.summary?.byKind?.notLaunched),
                hint: 'OS concluídas no período que não têm nenhuma parcela lançada. Vencimento pelo prazo de pagamento da OS, ou pela entrada se não houver.'
              }
            ]
          : [
              {
                key: 'total',
                label: 'Total em atraso',
                sub: `${plural(clients, 'cliente', 'clientes')} · ${plural(orders, 'OS', 'OS')}`,
                value: formatCurrency(overdue.value),
                icon: 'i-lucide-triangle-alert',
                color: 'text-error',
                details: [] as Detail[],
                hint: 'Parcelas lançadas que já venceram e ainda não foram pagas, no período de vencimento escolhido (sem período, todas). Parcelas parcialmente pagas contam só o que falta.'
              }
            ])
      ]
    }
  ]

  const s = props.summary
  if (s?.overdueByAge) {
    const b = s.overdueByAge
    const bucketCard = (key: string, label: string, bucket: Bucket | undefined) => ({
      key,
      label,
      sub: plural(bucket?.count ?? 0, 'parcela', 'parcelas'),
      value: formatCurrency(bucket?.amount ?? 0),
      icon: 'i-lucide-hourglass',
      color: 'text-error',
      details: [] as Detail[],
      hint: `Valor em atraso com ${label.toLowerCase()} de vencimento, por parcela. As três faixas somam o valor em atraso.`
    })
    // Mesma linha do Total a receber: 1 a 30, 31 a 60 e mais de 60 dias (61-90 + 90+).
    const over60: Bucket = {
      amount: roundCents((b.d61_90?.amount ?? 0) + (b.d90plus?.amount ?? 0)),
      count: (b.d61_90?.count ?? 0) + (b.d90plus?.count ?? 0)
    }
    const ageCards = [
      bucketCard('d1_30', '1 a 30 dias', b.d1_30),
      bucketCard('d31_60', '31 a 60 dias', b.d31_60),
      bucketCard('over60', 'Mais de 60 dias', over60)
    ]
    if (props.viewMode === 'orders') {
      result.push({ key: 'age', title: 'Atraso por faixa', icon: 'i-lucide-hourglass', cards: ageCards })
    } else {
      result[0]!.cards.push(...ageCards)
    }
  }

  if (s) {
    const top = s.topDebtor
    result.push({
      key: 'priority',
      title: 'Prioridade de cobrança',
      icon: 'i-lucide-user-round-search',
      cards: [
        {
          key: 'topDebtor',
          label: 'Maior valor em atraso',
          sub: top ? `${top.clientName} · ${percentOf(top.overdueAmount, overdue.value)}% do atraso` : 'sem atrasos',
          value: top ? formatCurrency(top.overdueAmount) : '—',
          icon: 'i-lucide-user-round',
          color: 'text-primary',
          details: [],
          hint: 'Cliente com o maior valor em atraso dentro dos filtros atuais. A porcentagem é sobre o total em atraso.'
        },
        {
          key: 'oldest',
          label: 'Mais antigo em atraso',
          sub: 'parcela vencida há mais tempo',
          value: (s.oldestOverdueDays ?? 0) > 0 ? formatDaysOverdue(s.oldestOverdueDays ?? 0) : '—',
          icon: 'i-lucide-calendar-clock',
          color: 'text-error',
          details: [],
          hint: 'Há quantos dias venceu a parcela em atraso mais antiga, dentro dos filtros atuais.'
        }
      ]
    })
  }

  return result
})
</script>

<template>
  <div class="space-y-4">
    <section v-for="section in sections" :key="section.key" class="space-y-2">
      <div class="flex items-center gap-2 text-muted">
        <UIcon :name="section.icon" class="size-4 shrink-0" />
        <h2 class="text-xs font-semibold uppercase tracking-wide">
          {{ section.title }}
        </h2>
      </div>
      <div class="grid grid-cols-2 gap-3" :class="section.cards.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'">
        <UPopover
          v-for="card in section.cards"
          :key="card.key"
          mode="hover"
          :open-delay="150"
          :content="{ side: 'bottom' }"
          :ui="{ content: 'max-w-sm' }"
        >
          <UCard
            role="button"
            tabindex="0"
            :aria-pressed="card.key === 'received' ? undefined : isActive(card.key)"
            class="transition-shadow"
            :class="[isActive(card.key) ? 'ring-2 ring-primary' : '', card.key === 'received' ? 'cursor-default' : 'cursor-pointer hover:shadow-md']"
            :ui="{ body: 'p-3 sm:p-4' }"
            @click="card.key !== 'received' && emit('select', card.key)"
            @keydown.enter.prevent="card.key !== 'received' && emit('select', card.key)"
            @keydown.space.prevent="card.key !== 'received' && emit('select', card.key)"
          >
            <div class="flex items-center gap-3">
              <div class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-elevated">
                <UIcon :name="card.icon" class="size-5" :class="card.color" />
              </div>
              <div class="min-w-0">
                <USkeleton v-if="loading" class="h-5 w-20" />
                <p v-else class="truncate text-base font-bold leading-tight" :class="card.color">
                  {{ card.value }}
                </p>
                <p class="text-xs font-medium leading-tight">
                  {{ card.label }}
                </p>
                <p class="line-clamp-2 text-[11px] leading-tight text-muted">
                  {{ card.sub }}
                </p>
              </div>
            </div>
          </UCard>

          <template #content>
            <div class="space-y-2 p-3 text-sm">
              <p class="font-semibold">
                {{ card.label }}
              </p>
              <ul v-if="card.details.length" class="divide-y divide-default">
                <li
                  v-for="(d, idx) in card.details"
                  :key="`${idx}-${d.label}`"
                  class="flex items-baseline justify-between gap-4 py-1"
                >
                  <span>{{ d.label }}</span>
                  <span class="font-medium tabular-nums">{{ d.value }}</span>
                </li>
              </ul>
              <p class="text-xs text-muted">
                {{ card.hint }}
              </p>
              <p class="text-xs font-medium text-primary">
                Clique para filtrar a lista por este card.
              </p>
            </div>
          </template>
        </UPopover>
      </div>
    </section>
  </div>
</template>
