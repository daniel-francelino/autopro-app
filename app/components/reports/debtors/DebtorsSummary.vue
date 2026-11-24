<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { formatDaysOverdue, percentOf } from '~/utils/report-debtors'

interface Bucket { amount: number, count: number }
interface Detail { label: string, value: string }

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
  summary?: {
    overdueByAge?: { d1_30?: Bucket, d31_60?: Bucket, d61_90?: Bucket, d90plus?: Bucket }
    topDebtor?: { clientId: string, clientName: string, totalOwed: number } | null
    oldestOverdueDays?: number
  } | null
  loading?: boolean
}>()

// Com mouse o detalhe abre ao passar o cursor; em tela de toque, ao tocar no card.
const canHover = useMediaQuery('(hover: hover)')

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const total = computed(() => props.totals.total ?? 0)
const overdue = computed(() => props.totals.overdue ?? 0)
const current = computed(() => props.totals.current ?? 0)

const sections = computed(() => {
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
      title: 'Pendências a receber',
      icon: 'i-lucide-badge-dollar-sign',
      cards: [
        {
          key: 'total',
          label: 'Total a receber',
          sub: `${plural(clients, 'cliente', 'clientes')} · ${orders} OS`,
          value: formatCurrency(total.value),
          icon: 'i-lucide-badge-dollar-sign',
          color: 'text-primary',
          details: [
            { label: 'Em atraso', value: formatCurrency(overdue.value) },
            { label: 'Em dia', value: formatCurrency(current.value) },
            { label: 'Total', value: formatCurrency(total.value) }
          ],
          hint: 'Soma de tudo que está pendente nas parcelas e nas OS sem parcela, dentro do período de vencimento e dos filtros. Parcelas parcialmente pagas contam só o que falta. Igual a Em atraso + Em dia.'
        },
        {
          key: 'overdue',
          label: 'Em atraso',
          sub: `${percentOf(overdue.value, total.value)}% do total`,
          value: formatCurrency(overdue.value),
          icon: 'i-lucide-triangle-alert',
          color: 'text-error',
          details: [],
          hint: 'Parcelas com vencimento anterior a hoje. A classificação é por parcela, não pelo pior item do cliente.'
        },
        {
          key: 'current',
          label: 'Em dia',
          sub: `${percentOf(current.value, total.value)}% do total`,
          value: formatCurrency(current.value),
          icon: 'i-lucide-calendar-check-2',
          color: 'text-success',
          details: [],
          hint: 'Parcelas que vencem hoje ou depois.'
        },
        {
          key: 'cancelled',
          label: 'Cancelado',
          sub: 'fora do total',
          value: formatCurrency(props.totals.cancelled ?? 0),
          icon: 'i-lucide-ban',
          color: 'text-muted',
          details: [],
          hint: 'Parcelas canceladas dentro dos mesmos filtros. É informativo: não entra em Total a receber, Em atraso nem Em dia.'
        }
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
      hint: `Valor em atraso com ${label.toLowerCase()} de vencimento, por parcela. As quatro faixas somam o valor de Em atraso.`
    })
    result.push({
      key: 'age',
      title: 'Atraso por faixa',
      icon: 'i-lucide-hourglass',
      cards: [
        bucketCard('d1_30', '1 a 30 dias', b.d1_30),
        bucketCard('d31_60', '31 a 60 dias', b.d31_60),
        bucketCard('d61_90', '61 a 90 dias', b.d61_90),
        bucketCard('d90plus', 'Mais de 90 dias', b.d90plus)
      ]
    })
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
          label: 'Maior devedor',
          sub: top ? `${top.clientName} · ${percentOf(top.totalOwed, total.value)}% do total` : 'sem devedores',
          value: top ? formatCurrency(top.totalOwed) : '—',
          icon: 'i-lucide-user-round',
          color: 'text-primary',
          details: [],
          hint: 'Cliente com o maior valor pendente (em atraso + em dia) dentro dos filtros atuais.'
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
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <UPopover
          v-for="card in section.cards"
          :key="card.key"
          :mode="canHover ? 'hover' : 'click'"
          :open-delay="150"
          :content="{ side: 'bottom' }"
          :ui="{ content: 'max-w-sm' }"
        >
          <UCard tabindex="0" class="cursor-help" :ui="{ body: 'p-3 sm:p-4' }">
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
            </div>
          </template>
        </UPopover>
      </div>
    </section>
  </div>
</template>
