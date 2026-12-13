<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'

interface Amount { amount: number, count: number }
interface GroupRow { group: string, label: string, inResult: boolean, count: number, amount: number }
interface Detail { label: string, value: string, note?: string, sub?: boolean }

const props = defineProps<{
  summary: {
    totalCosts?: number
    parts?: Amount | null
    paid?: Amount
    paidExpenses?: Amount
    paidCommissions?: Amount
    paidByBehavior?: Record<'fixed' | 'variable' | 'unclassified', Amount>
    paidOutside?: Amount
    pending?: Amount
    pendingExpenses?: Amount
    pendingCommissions?: Amount
  }
  paidGroups?: GroupRow[]
  pendingGroups?: GroupRow[]
}>()

// Com mouse o detalhe abre ao passar o cursor; em tela de toque, ao tocar no card.
const canHover = useMediaQuery('(hover: hover)')

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function groupLines(rows: GroupRow[]): Detail[] {
  return rows.map(g => ({ label: g.label, note: plural(g.count, 'lançamento', 'lançamentos'), value: formatCurrency(g.amount), sub: true }))
}

const partsAmount = computed(() => props.summary.parts?.amount ?? 0)
const hasParts = computed(() => props.summary.parts != null)
const totalPaidCost = computed(() => partsAmount.value + (props.summary.paid?.amount ?? 0))

// Grupos de despesa pagos que entram no custo (sem as comissões, que têm card próprio).
const paidExpenseGroups = computed(() => (props.paidGroups ?? []).filter(g => g.inResult && g.group !== 'commissions'))
const paidOutsideGroups = computed(() => (props.paidGroups ?? []).filter(g => !g.inResult))

// "A pagar" sem comissões (elas têm card próprio): total pendente menos as comissões pendentes.
const pendingExpensesOnly = computed(() => ({
  amount: Math.max(0, (props.summary.pending?.amount ?? 0) - (props.summary.pendingCommissions?.amount ?? 0)),
  count: Math.max(0, (props.summary.pending?.count ?? 0) - (props.summary.pendingCommissions?.count ?? 0))
}))

// Fixas x variáveis: as mesmas "Despesas pagas" do card ao lado (sem comissões), pelo comportamento da categoria.
const behaviorShare = (amount: number) => {
  const total = props.summary.paidExpenses?.amount ?? 0
  return total > 0 ? ` · ${((amount / total) * 100).toFixed(1).replace('.', ',')}% das despesas` : ''
}

const sections = computed(() => {
  const s = props.summary
  const behavior = s.paidByBehavior
  return [
    {
      key: 'costs',
      title: 'Custos pagos no período',
      icon: 'i-lucide-receipt',
      cards: [
        {
          key: 'parts',
          label: 'Peças das ordens',
          sub: hasParts.value ? plural(s.parts?.count ?? 0, 'ordem concluída', 'ordens concluídas') : 'indisponível com filtros',
          value: hasParts.value ? formatCurrency(partsAmount.value) : '—',
          icon: 'i-lucide-package',
          color: 'text-red-500',
          details: [] as Detail[],
          hint: 'Custo das peças e itens de todas as ordens de serviço concluídas, faturadas ou entregues com data de conclusão dentro do período (as antigas sem data de conclusão usam a data de entrada).'
        },
        {
          key: 'expenses',
          label: 'Despesas pagas',
          sub: plural(s.paidExpenses?.count ?? 0, 'lançamento', 'lançamentos'),
          value: formatCurrency(s.paidExpenses?.amount ?? 0),
          icon: 'i-lucide-wallet',
          color: 'text-red-500',
          details: groupLines(paidExpenseGroups.value),
          hint: 'Despesas do Financeiro com status Pago, pela data de pagamento dentro do período (as antigas sem data de pagamento usam o vencimento). Não inclui comissões nem as saídas que não são custo da oficina.'
        },
        {
          key: 'commissions',
          label: 'Comissões pagas',
          sub: plural(s.paidCommissions?.count ?? 0, 'comissão', 'comissões'),
          value: formatCurrency(s.paidCommissions?.amount ?? 0),
          icon: 'i-lucide-hand-coins',
          color: 'text-red-500',
          details: [] as Detail[],
          hint: 'Comissões já pagas aos funcionários. O pagamento vira uma despesa, então conta como custo na data em que foi pago.'
        },
        {
          key: 'total',
          label: 'Custo total pago',
          sub: hasParts.value ? 'peças + despesas + comissões' : 'despesas + comissões',
          value: formatCurrency(totalPaidCost.value),
          icon: 'i-lucide-calculator',
          color: 'text-primary',
          details: [
            ...(hasParts.value ? [{ label: 'Peças das ordens', value: formatCurrency(partsAmount.value) }] : []),
            { label: 'Despesas pagas', value: formatCurrency(s.paidExpenses?.amount ?? 0) },
            { label: 'Comissões pagas', value: formatCurrency(s.paidCommissions?.amount ?? 0) }
          ] as Detail[],
          hint: 'Soma dos três cards ao lado. É o mesmo valor de "Gastos pagos" na Visão Geral, para o mesmo período.'
        }
      ]
    },
    ...(behavior
      ? [{
          key: 'behavior',
          title: 'Despesas pagas: fixas x variáveis',
          icon: 'i-lucide-scale',
          cards: [
            {
              key: 'fixed',
              label: 'Despesas fixas pagas',
              sub: `${plural(behavior.fixed.count, 'lançamento', 'lançamentos')}${behaviorShare(behavior.fixed.amount)}`,
              value: formatCurrency(behavior.fixed.amount),
              icon: 'i-lucide-lock',
              color: 'text-red-500',
              details: [] as Detail[],
              hint: 'Despesas pagas no período em categorias marcadas como Fixa (valor parecido todo mês, como aluguel). É o que a oficina paga mesmo com pouco movimento. Sem comissões e sem as saídas que não são custo.'
            },
            {
              key: 'variable',
              label: 'Despesas variáveis pagas',
              sub: `${plural(behavior.variable.count, 'lançamento', 'lançamentos')}${behaviorShare(behavior.variable.amount)}`,
              value: formatCurrency(behavior.variable.amount),
              icon: 'i-lucide-trending-up',
              color: 'text-red-500',
              details: [] as Detail[],
              hint: 'Despesas pagas no período em categorias marcadas como Variável (mudam com o movimento). Sem comissões e sem as saídas que não são custo.'
            }
          ]
        }]
      : []),
    {
      key: 'other',
      title: 'A pagar e outras saídas',
      icon: 'i-lucide-arrow-left-right',
      cards: [
        {
          key: 'pending',
          label: 'Despesas a pagar',
          sub: plural(pendingExpensesOnly.value.count, 'lançamento', 'lançamentos'),
          value: formatCurrency(pendingExpensesOnly.value.amount),
          icon: 'i-lucide-clock',
          color: 'text-amber-500',
          details: [
            { label: 'Despesas', note: plural(s.pendingExpenses?.count ?? 0, 'lançamento', 'lançamentos'), value: formatCurrency(s.pendingExpenses?.amount ?? 0) },
            ...groupLines((props.pendingGroups ?? []).filter(g => g.group !== 'commissions'))
          ] as Detail[],
          hint: 'Despesas do Financeiro ainda não pagas que vencem (vigência) dentro do período, de qualquer grupo. Em despesa parcial conta o valor total. Não inclui comissões, que têm card próprio ao lado.'
        },
        {
          key: 'pendingCommissions',
          label: 'Comissões a pagar',
          sub: plural(s.pendingCommissions?.count ?? 0, 'comissão', 'comissões'),
          value: formatCurrency(s.pendingCommissions?.amount ?? 0),
          icon: 'i-lucide-hourglass',
          color: 'text-amber-500',
          details: [] as Detail[],
          hint: 'Comissões lançadas e ainda não pagas, pela data de vigência (prazo de pagamento) dentro do período. É o mesmo valor de "Pendentes a pagar" no relatório de Comissões.'
        },
        {
          key: 'outside',
          label: 'Outras saídas pagas',
          sub: 'retirada, investimento, dívidas e peças',
          value: formatCurrency(s.paidOutside?.amount ?? 0),
          icon: 'i-lucide-arrow-up-right',
          color: 'text-muted',
          details: groupLines(paidOutsideGroups.value),
          hint: 'Dinheiro que saiu da oficina no período, mas não é custo do serviço: retirada do sócio, investimentos, pagamento de dívidas e financiamentos e compra de peças e materiais. As peças compradas já entram pelo custo das ordens, então não são contadas de novo.'
        }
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
                <p class="text-base font-bold leading-tight" :class="card.color">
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
                  :class="d.sub ? 'pl-4 text-xs text-muted' : ''"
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
  </div>
</template>
