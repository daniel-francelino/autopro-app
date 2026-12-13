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
    unlaunched?: { total: number, orders: number, releasableNow: number, awaitingReceipt: number, inProgress?: { total: number, orders: number } } | null
    unlaunchedUnavailable?: boolean
  } | null
  loading?: boolean
  /** 'completed' = OS finalizadas pela conclusão; 'custom' = OS pela data de entrada. */
  viewMode?: 'completed' | 'custom'
}>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

type SummaryProp = NonNullable<typeof props.summary>

// Ganho sobre peças = venda bruta − despesas (custo de peças), antes da comissão. Arredonda em centavos.
function partsProfit(s: SummaryProp | null) {
  return Math.round(((s?.grossSales ?? 0) - (s?.osExpenses ?? 0)) * 100) / 100
}

interface Detail { label: string, value: string }
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// "Sem comissão lançada": OS concluídas do período com comissão ainda não lançada (estimativa, mesma base da tela de Comissões).
function unlaunchedCards(s: SummaryProp | null) {
  if (s?.unlaunchedUnavailable) {
    return [{
      key: 'unlaunched',
      label: 'Sem comissão lançada',
      sub: 'indisponível no momento',
      value: '—',
      icon: 'i-lucide-alert-triangle',
      color: 'text-amber-500',
      details: [] as Detail[],
      hint: 'Não foi possível calcular agora a comissão ainda não lançada das OS concluídas. Tente novamente.'
    }]
  }
  const u = s?.unlaunched
  if (!u) return []
  const custom = !!u.inProgress
  // "Liberável agora"/"Aguardando recebimento" não aparecem: são dois modos de liberação e a empresa usa só um.
  // Por OS concluída: só o total. Personalizado: concluídas x em andamento.
  const details: Detail[] = u.inProgress
    ? [
        { label: `Concluídas · ${plural(Math.max(u.orders - u.inProgress.orders, 0), 'OS', 'OS')}`, value: formatCurrency(Math.max(u.total - u.inProgress.total, 0)) },
        { label: `Em andamento · ${plural(u.inProgress.orders, 'OS', 'OS')}`, value: formatCurrency(u.inProgress.total) }
      ]
    : []
  return [{
    key: 'unlaunched',
    label: 'Sem comissão lançada',
    sub: `${plural(u.orders, custom ? 'OS' : 'OS concluída', custom ? 'OS' : 'OS concluídas')} com restante a lançar`,
    value: formatCurrency(u.total),
    icon: 'i-lucide-alert-triangle',
    color: 'text-amber-500',
    details,
    hint: custom
      ? 'OS do período e dos status escolhidos (concluídas e ainda em andamento) com comissão deste funcionário ainda a lançar. O valor é estimado: o direito calculado pelas regras vigentes menos o já lançado; muda se a OS ou o plano mudar. As OS ainda em andamento aparecem separadas das concluídas.'
      : 'OS concluídas no período com comissão deste funcionário ainda a lançar. O valor é estimado: o direito calculado pelas regras vigentes menos o já lançado; muda se a OS ou o plano mudar.'
  }]
}

// View "Personalizado": base = OS com entrada no período, nos status escolhidos (sem filtro = todos).
function buildCustomSections(s: SummaryProp | null, orderCount: number) {
  return [
    {
      key: 'sales',
      title: 'Vendas (OS com entrada no período)',
      icon: 'i-lucide-banknote',
      cards: [
        {
          key: 'orders',
          label: 'OS no período',
          sub: 'entrada no período · status filtrados',
          value: String(orderCount),
          icon: 'i-lucide-clipboard-list',
          color: 'text-primary',
          hint: 'Quantidade de OS em que este funcionário é responsável, pela data de entrada da OS e pelos status selecionados (sem filtro de status, todas, inclusive abertas, canceladas e orçamentos). Uma OS com mais de um responsável aparece em cada um deles.'
        },
        {
          key: 'gross',
          label: 'Venda bruta',
          sub: 'itens vendidos · crédito integral',
          value: formatCurrency(s?.grossSales ?? 0),
          icon: 'i-lucide-banknote',
          color: 'text-primary',
          hint: 'Soma do valor dos itens atribuídos a este funcionário nas OS com entrada no período (sem desconto da OS). Uma OS com N responsáveis aparece inteira em cada um: não some os funcionários entre si.'
        },
        {
          key: 'expenses',
          label: 'Despesas',
          sub: 'custo de peças',
          value: formatCurrency(s?.osExpenses ?? 0),
          icon: 'i-lucide-wallet-cards',
          color: 'text-error',
          hint: 'Soma do custo das peças dos mesmos itens atribuídos a este funcionário no período.'
        },
        {
          key: 'partsProfit',
          label: 'Ganho sobre peças',
          sub: 'venda bruta − despesas',
          value: formatCurrency(partsProfit(s)),
          icon: 'i-lucide-trending-up',
          color: partsProfit(s) < 0 ? 'text-error' : 'text-success',
          hint: 'Venda bruta menos Despesas (custo das peças), antes de descontar a comissão. Fica negativo quando o custo das peças supera a venda.'
        },
        {
          key: 'ticket',
          label: 'Ticket médio',
          sub: 'venda bruta ÷ OS',
          value: formatCurrency(s?.averageTicket ?? 0),
          icon: 'i-lucide-receipt',
          color: 'text-primary',
          hint: 'Venda bruta dividida pelo número de OS do período. Sem OS, mostra R$ 0,00.'
        }
      ]
    },
    {
      key: 'commission',
      title: 'Comissões (OS com entrada no período)',
      icon: 'i-lucide-hand-coins',
      cards: [
        {
          key: 'commission',
          label: 'Total das comissões',
          sub: 'pagas + pendentes',
          value: formatCurrency(s?.totalCommissions ?? 0),
          icon: 'i-lucide-wallet',
          color: 'text-primary',
          hint: 'Comissões pagas mais pendentes das OS com entrada no período e nos status escolhidos (canceladas ficam fora; bônus não entra). A base é a entrada da OS, não a vigência nem a conclusão.'
        },
        {
          key: 'paid',
          label: 'Pagas',
          sub: 'das OS do período',
          value: formatCurrency(s?.paidCommissions ?? 0),
          icon: 'i-lucide-circle-check',
          color: 'text-green-600',
          hint: 'Comissão já paga ao funcionário, entre as OS com entrada no período (a base é a entrada da OS, não a data do pagamento).'
        },
        {
          key: 'pending',
          label: 'Pendentes a pagar',
          sub: 'das OS do período',
          value: formatCurrency(s?.pendingCommissions ?? 0),
          icon: 'i-lucide-clock',
          color: 'text-amber-500',
          hint: 'Comissão ainda pendente, entre as OS com entrada no período (a base é a entrada da OS, não o vencimento).'
        },
        ...unlaunchedCards(s)
      ]
    }
  ]
}

const sections = computed(() => {
  const s = props.summary
  const orderCount = s?.orderCount ?? 0
  if (props.viewMode === 'custom') return buildCustomSections(s, orderCount)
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
          key: 'expenses',
          label: 'Despesas',
          sub: 'custo de peças',
          value: formatCurrency(s?.osExpenses ?? 0),
          icon: 'i-lucide-wallet-cards',
          color: 'text-error',
          hint: 'Soma do custo das peças dos mesmos itens atribuídos a este funcionário no período.'
        },
        {
          key: 'partsProfit',
          label: 'Ganho sobre peças',
          sub: 'venda bruta − despesas',
          value: formatCurrency(partsProfit(s)),
          icon: 'i-lucide-trending-up',
          color: partsProfit(s) < 0 ? 'text-error' : 'text-success',
          hint: 'Venda bruta menos Despesas (custo das peças), antes de descontar a comissão. Fica negativo quando o custo das peças supera a venda.'
        },
        {
          key: 'ticket',
          label: 'Ticket médio',
          sub: 'venda bruta ÷ OS',
          value: formatCurrency(s?.averageTicket ?? 0),
          icon: 'i-lucide-receipt',
          color: 'text-primary',
          hint: 'Venda bruta dividida pelo número de OS do período. Sem OS, mostra R$ 0,00.'
        }
      ]
    },
    {
      key: 'commission',
      title: 'Comissões (OS concluídas no período)',
      icon: 'i-lucide-hand-coins',
      cards: [
        {
          key: 'commission',
          label: 'Total das comissões',
          sub: 'pagas + pendentes',
          value: formatCurrency(s?.totalCommissions ?? 0),
          icon: 'i-lucide-wallet',
          color: 'text-primary',
          hint: 'Comissões pagas mais pendentes das OS concluídas no período (canceladas ficam fora; bônus não entra). A base é a conclusão da OS; na tela de Comissões "Por pagamento" o período é a vigência.'
        },
        {
          key: 'paid',
          label: 'Pagas',
          sub: 'das OS concluídas no período',
          value: formatCurrency(s?.paidCommissions ?? 0),
          icon: 'i-lucide-circle-check',
          color: 'text-green-600',
          hint: 'Comissão já paga ao funcionário, entre as OS concluídas no período (a base é a conclusão da OS, não a data do pagamento).'
        },
        {
          key: 'pending',
          label: 'Pendentes a pagar',
          sub: 'lançadas e ainda não pagas',
          value: formatCurrency(s?.pendingCommissions ?? 0),
          icon: 'i-lucide-clock',
          color: 'text-amber-500',
          hint: 'Comissão já lançada e ainda não paga, entre as OS concluídas no período (a base é a conclusão da OS, não o vencimento). Não inclui a comissão ainda não lançada (card ao lado).'
        },
        ...unlaunchedCards(s)
      ]
    }
  ]
})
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

    <p class="text-xs text-muted">
      Crédito integral: uma OS com mais de um responsável aparece inteira em cada um. Não some os valores entre funcionários.
    </p>
  </div>
</template>
