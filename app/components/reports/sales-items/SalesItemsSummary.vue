<script setup lang="ts">
import { buildCommissionEstimateCard, type CommissionEstimateData } from '../../../../lib/utils/commission-estimate'

const props = defineProps<{
  summary: {
    totalQuantity?: number
    totalRevenue?: number
    totalCost?: number
    totalCommissionCost?: number
    totalProfit?: number
    itemCount?: number
    orderCount?: number
  }
  viewMode: 'item' | 'os'
  scope?: 'completed' | 'custom'
  loading?: boolean
  dateFrom?: string
  dateTo?: string
  employeeIds?: string[]
}>()

// Card "Comissão estimada": só na visão "Por OS concluída" (mesma base da tela de Comissões "Por conclusão da OS").
const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined
const estimateEnabled = computed(() => props.scope !== 'custom' && !!props.dateFrom && !!props.dateTo)
const { data: estimateData, status: estimateStatus, error: estimateError } = useAsyncData(
  () => `sales-items-commission-estimate-${props.dateFrom}-${props.dateTo}-${(props.employeeIds ?? []).join(',')}-${estimateEnabled.value}`,
  async () => {
    if (!estimateEnabled.value) return null
    const res = await requestFetch<{ data?: { estimate: CommissionEstimateData } }>('/api/reports/sales-items-commission-estimate', {
      headers: requestHeaders,
      query: {
        dateFrom: props.dateFrom,
        dateTo: props.dateTo,
        employeeIds: props.employeeIds?.length ? props.employeeIds : undefined
      }
    })
    return res.data?.estimate ?? null
  },
  { watch: [() => props.dateFrom, () => props.dateTo, () => props.employeeIds, estimateEnabled], default: () => null }
)
const estimateCard = computed(() => estimateData.value ? buildCommissionEstimateCard(estimateData.value) : null)

function formatCurrency(v: number | string) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const formatNumber = (v: number) => Number(v || 0).toLocaleString('pt-BR')

// Mesma terminologia da Visão Geral / Funcionários: Venda bruta − Custos das peças = Ganho sobre peças;
// Ganho sobre peças − Comissão = Ganho líquido (já calculado no servidor em `totalProfit`).
const revenue = computed(() => props.summary.totalRevenue ?? 0)
const cost = computed(() => props.summary.totalCost ?? 0)
const commission = computed(() => props.summary.totalCommissionCost ?? 0)

const periodNote = computed(() => props.scope === 'custom'
  ? 'pela data de entrada da OS, com os filtros de status escolhidos'
  : 'das OS finalizadas (concluída, faturada ou entregue), pela data de conclusão')

const sections = computed(() => [
  {
    key: 'sales',
    title: 'Vendas',
    icon: 'i-lucide-shopping-cart',
    cards: [
      {
        key: 'gross',
        label: 'Venda bruta',
        sub: 'valor das OS no período',
        value: formatCurrency(revenue.value),
        icon: 'i-lucide-banknote',
        color: 'text-primary',
        hint: `Soma do valor dos itens ${periodNote.value}, já com o desconto da OS rateado entre os itens. Com o mesmo período e sem outros filtros, bate com o Faturamento da Visão Geral.`
      },
      {
        key: 'expenses',
        label: 'Custos das peças',
        sub: 'soma do custo dos itens',
        value: formatCurrency(cost.value),
        icon: 'i-lucide-wallet-cards',
        color: 'text-error',
        hint: 'Soma do custo das peças dos itens (custo gravado no item; sem ele, o custo do cadastro do produto). Não inclui comissão.'
      },
      {
        key: 'orders',
        label: 'OS no período',
        sub: `${formatNumber(props.summary.itemCount ?? 0)} ${(props.summary.itemCount ?? 0) === 1 ? 'item' : 'itens'}`,
        value: formatNumber(props.summary.orderCount ?? 0),
        icon: 'i-lucide-clipboard-list',
        color: 'text-primary',
        hint: `Ordens com itens vendidos dentro dos filtros ${periodNote.value}.`
      },
      {
        key: 'quantity',
        label: 'Quantidade vendida',
        value: formatNumber(props.summary.totalQuantity ?? 0),
        icon: 'i-lucide-package',
        color: 'text-primary',
        hint: 'Soma das quantidades de todos os itens listados, respeitando os filtros aplicados.'
      }
    ]
  },
  {
    key: 'result',
    title: 'Comissão e resultado',
    icon: 'i-lucide-hand-coins',
    cards: [
      {
        key: 'commission',
        label: 'Comissão lançada',
        sub: 'pagas + pendentes',
        value: formatCurrency(commission.value),
        icon: 'i-lucide-wallet',
        color: 'text-warning',
        hint: 'Comissão já lançada para os itens listados. Itens sem comissão lançada contam como R$ 0,00.'
      },
      ...(estimateEnabled.value
        ? [{
            key: 'estimate',
            label: estimateCard.value?.label ?? 'Comissão estimada',
            sub: estimateCard.value?.description ?? (estimateError.value ? 'não foi possível calcular' : ''),
            value: estimateCard.value?.value ?? '-',
            icon: 'i-lucide-scale',
            color: estimateCard.value?.tone === 'warn' ? 'text-amber-500' : 'text-success',
            hint: estimateCard.value?.hint ?? 'Cálculo de conferência pelas regras de comissão sobre os itens das OS concluídas do período.',
            details: estimateCard.value?.details ?? [],
            loading: estimateStatus.value === 'pending'
          }]
        : [])
    ]
  }
])
</script>

<template>
  <div class="space-y-4">
    <section v-for="section in sections" :key="section.key" class="space-y-2">
      <div class="flex items-center gap-2 text-muted">
        <UIcon :name="section.icon" class="size-4 shrink-0" />
        <h3 class="text-xs font-semibold uppercase tracking-wide">
          {{ section.title }}
        </h3>
      </div>
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-5">
        <UPopover
          v-for="card in section.cards"
          :key="card.key"
          mode="hover"
          :open-delay="150"
          :content="{ side: 'bottom' }"
          :ui="{ content: 'max-w-sm' }"
        >
          <UCard
            tabindex="0"
            class="cursor-default"
            :aria-label="loading ? `${card.label}: carregando` : `${card.label}: ${card.value}. ${card.hint}`"
            :ui="{ body: 'p-3 sm:p-4' }"
          >
            <div class="flex items-center gap-3">
              <div class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-elevated">
                <UIcon :name="card.icon" class="size-5" :class="card.color" />
              </div>
              <div class="min-w-0">
                <USkeleton v-if="loading || ('loading' in card && card.loading)" class="h-5 w-20" />
                <p v-else class="truncate text-base font-bold leading-tight" :class="card.color">
                  {{ card.value }}
                </p>
                <p class="text-xs font-medium leading-tight">
                  {{ card.label }}
                </p>
                <p v-if="card.sub" class="line-clamp-2 text-[11px] leading-tight text-muted">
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
              <ul v-if="'details' in card && card.details?.length" class="divide-y divide-default">
                <li
                  v-for="(d, idx) in card.details"
                  :key="`${idx}-${d.label}`"
                  class="flex items-baseline justify-between gap-4 py-1"
                  :class="d.sub ? 'pl-4 text-xs text-muted' : ''"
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
