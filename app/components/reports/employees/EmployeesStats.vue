<script setup lang="ts">
// Cards em seções com hint (mesmo padrão de CostsSummary/DebtorsSummary): popover ao passar o mouse,
// skeleton enquanto carrega e aria-label com valor e explicação (foco por teclado / toque).
const props = defineProps<{
  summary: {
    grossSales?: number
    osExpenses?: number
    totalCommissions?: number
    otherEmployeesCommissions?: number
    netSales?: number
    netAfterCommission?: number
    paidCommissions?: number
    pendingCommissions?: number
    orderCount?: number
    averageTicket?: number
    commissionByDue?: {
      total: number
      paid: number
      pending: number
      paidCount: number
      pendingCount: number
      pendingOverdue: { count: number, total: number }
    } | null
  } | null
  loading?: boolean
}>()

interface Detail { label: string, value: string, note?: string }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const sections = computed(() => {
  const s = props.summary
  const orderCount = s?.orderCount ?? 0
  return [
    {
      key: 'sales',
      title: 'Vendas (OS concluídas no período)',
      icon: 'i-lucide-banknote',
      cards: [
        {
          key: 'orders',
          label: 'OS no período',
          sub: 'concluídas, faturadas ou entregues',
          value: String(orderCount),
          icon: 'i-lucide-clipboard-list',
          color: 'text-primary',
          hint: 'Quantidade de OS finalizadas (concluída, faturada ou entregue) em que este funcionário é responsável, pela data de conclusão. Uma OS com mais de um responsável aparece em cada um deles.'
        },
        {
          key: 'gross',
          label: 'Venda bruta',
          sub: 'itens vendidos · crédito integral',
          value: formatCurrency(s?.grossSales ?? 0),
          icon: 'i-lucide-banknote',
          color: 'text-primary',
          hint: 'Soma do valor dos itens atribuídos a este funcionário nas OS finalizadas do período (sem desconto da OS). Uma OS com N responsáveis aparece inteira em cada um: não some os funcionários entre si.'
        },
        {
          key: 'ticket',
          label: 'Ticket médio',
          sub: 'venda bruta ÷ OS',
          value: formatCurrency(s?.averageTicket ?? 0),
          icon: 'i-lucide-receipt',
          color: 'text-primary',
          hint: 'Venda bruta dividida pelo número de OS do período. Sem OS, mostra R$ 0,00.'
        },
        {
          key: 'expenses',
          label: 'Despesas',
          sub: 'custo de peças',
          value: formatCurrency(s?.osExpenses ?? 0),
          icon: 'i-lucide-wallet-cards',
          color: 'text-error',
          hint: 'Soma do custo das peças dos mesmos itens atribuídos a este funcionário no período.'
        }
      ]
    },
    {
      key: 'commission',
      title: 'Comissões (por pagamento)',
      icon: 'i-lucide-hand-coins',
      cards: commissionCards(s)
    }
  ]
})

// Mesma base e mesmos rótulos da tela de Comissões "Por pagamento": período pela vigência (prazo de pagamento).
function commissionCards(s: typeof props.summary) {
  const c = s?.commissionByDue
  if (!c) {
    // RPC indisponível: cai nos valores pela conclusão da OS, avisando a base.
    return [
      { key: 'commission', label: 'Total das comissões', sub: 'pagas + pendentes', value: formatCurrency(s?.totalCommissions ?? 0), icon: 'i-lucide-wallet', color: 'text-primary', details: [] as Detail[], hint: 'Comissões pagas mais pendentes das OS concluídas no período (indisponível pela vigência no momento; canceladas ficam fora; bônus não entra).' },
      { key: 'paid', label: 'Pagas no período', sub: 'das OS concluídas no período', value: formatCurrency(s?.paidCommissions ?? 0), icon: 'i-lucide-circle-check', color: 'text-green-600', details: [] as Detail[], hint: 'Comissões já pagas das OS concluídas no período.' },
      { key: 'pending', label: 'Pendentes a pagar', sub: 'das OS concluídas no período', value: formatCurrency(s?.pendingCommissions ?? 0), icon: 'i-lucide-clock', color: 'text-amber-500', details: [] as Detail[], hint: 'Comissões ainda pendentes das OS concluídas no período.' }
    ]
  }
  const toExpire = Math.max(0, c.pending - c.pendingOverdue.total)
  return [
    {
      key: 'commission',
      label: 'Total das comissões',
      sub: plural(c.paidCount + c.pendingCount, 'comissão', 'comissões'),
      value: formatCurrency(c.total),
      icon: 'i-lucide-wallet',
      color: 'text-primary',
      details: [
        { label: 'Pagas', note: plural(c.paidCount, 'comissão', 'comissões'), value: formatCurrency(c.paid) },
        { label: 'Pendentes', note: plural(c.pendingCount, 'comissão', 'comissões'), value: formatCurrency(c.pending) }
      ] as Detail[],
      hint: 'Soma das comissões pagas e pendentes com vigência (prazo de pagamento) dentro do período filtrado (sem bônus; canceladas ficam fora). Mesma base da tela de Comissões, por pagamento.'
    },
    {
      key: 'paid',
      label: 'Pagas no período',
      sub: plural(c.paidCount, 'comissão', 'comissões'),
      value: formatCurrency(c.paid),
      icon: 'i-lucide-circle-check',
      color: 'text-green-600',
      details: [{ label: 'Quantidade', value: String(c.paidCount) }] as Detail[],
      hint: 'Comissões já pagas cuja vigência (prazo de pagamento) está dentro do período filtrado (sem bônus; canceladas ficam fora).'
    },
    {
      key: 'pending',
      label: 'Pendentes a pagar',
      sub: plural(c.pendingCount, 'comissão', 'comissões'),
      value: formatCurrency(c.pending),
      icon: 'i-lucide-clock',
      color: 'text-amber-500',
      details: [
        { label: 'Quantidade', value: String(c.pendingCount) },
        { label: 'Vencidas', note: plural(c.pendingOverdue.count, 'comissão', 'comissões'), value: formatCurrency(c.pendingOverdue.total) },
        { label: 'A vencer', value: formatCurrency(toExpire) }
      ] as Detail[],
      hint: 'Comissões já lançadas e ainda não pagas, com vigência (prazo de pagamento) dentro do período filtrado.'
    }
  ]
}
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
              <ul v-if="'details' in card && card.details?.length" class="divide-y divide-default">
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
            </div>
          </template>
        </UPopover>
      </div>
    </section>

    <p class="text-xs text-muted">
      Crédito integral: uma OS com mais de um responsável aparece inteira em cada um. Não some os valores entre funcionários.
    </p>
  </div>
</template>
