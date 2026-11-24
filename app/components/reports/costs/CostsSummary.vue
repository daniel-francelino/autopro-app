<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'

interface Amount { amount: number, count: number }
interface GroupRow { group: string, label: string, inResult: boolean, count: number, amount: number }
interface Detail { label: string, value: string, note?: string, sub?: boolean }

const props = defineProps<{
  summary: {
    totalCosts?: number
    paid?: Amount
    pending?: Amount
    outsideResult?: Amount
    paidWithoutPaymentDate?: number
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

const cards = computed(() => {
  const s = props.summary
  const paidRows = (props.paidGroups ?? []).filter(g => g.inResult)
  const pendingRows = (props.pendingGroups ?? []).filter(g => g.inResult)
  // Fora do resultado: pagas e pendentes juntas, por grupo.
  const outsideMap = new Map<string, GroupRow>()
  for (const g of [...(props.paidGroups ?? []), ...(props.pendingGroups ?? [])].filter(x => !x.inResult)) {
    const cur = outsideMap.get(g.group)
    outsideMap.set(g.group, cur ? { ...cur, count: cur.count + g.count, amount: cur.amount + g.amount } : { ...g })
  }
  const outsideRows = [...outsideMap.values()].sort((a, b) => b.amount - a.amount)
  return [
    {
      key: 'paid',
      label: 'Gastos pagos',
      sub: plural(s.paid?.count ?? 0, 'lançamento', 'lançamentos'),
      value: formatCurrency(s.paid?.amount ?? 0),
      icon: 'i-lucide-receipt',
      color: 'text-red-500',
      details: groupLines(paidRows),
      hint: 'Despesas com status Pago, pela data de pagamento dentro do período (as antigas sem data de pagamento usam o vencimento). Não inclui os grupos fora do resultado nem o custo das peças das ordens.'
    },
    {
      key: 'pending',
      label: 'A pagar',
      sub: plural(s.pending?.count ?? 0, 'lançamento', 'lançamentos'),
      value: formatCurrency(s.pending?.amount ?? 0),
      icon: 'i-lucide-clock',
      color: 'text-amber-500',
      details: groupLines(pendingRows),
      hint: 'Despesas ainda não pagas (pendentes, parciais ou vencidas), pelo vencimento dentro do período. Em despesa parcial conta o valor total do lançamento. Não inclui comissões pendentes ou a lançar.'
    },
    {
      key: 'outside',
      label: 'Fora do resultado',
      sub: 'investimento, dívidas, retirada e peças',
      value: formatCurrency(s.outsideResult?.amount ?? 0),
      icon: 'i-lucide-circle-slash',
      color: 'text-muted',
      details: groupLines(outsideRows),
      hint: 'Dinheiro que saiu (ou vai sair) mas não é custo do mês: investimentos, dívidas e financiamentos, retirada do sócio e compra de peças e materiais. As peças já entram pelo custo das ordens de serviço. Pagas e a pagar somadas.'
    },
    {
      key: 'total',
      label: 'Total lançado',
      sub: 'pagos, a pagar e fora do resultado',
      value: formatCurrency(s.totalCosts ?? 0),
      icon: 'i-lucide-wallet',
      color: 'text-primary',
      details: [
        { label: 'Gastos pagos', value: formatCurrency(s.paid?.amount ?? 0) },
        { label: 'A pagar', value: formatCurrency(s.pending?.amount ?? 0) },
        { label: 'Fora do resultado', value: formatCurrency(s.outsideResult?.amount ?? 0) }
      ] as Detail[],
      hint: 'Gastos pagos + A pagar + Fora do resultado: tudo o que os filtros mostram. Não inclui taxa de maquininha.'
    }
  ]
})
</script>

<template>
  <div class="space-y-2">
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <UPopover
        v-for="card in cards"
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
                :class="d.sub ? 'text-xs' : ''"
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
    <p v-if="(summary.paidWithoutPaymentDate ?? 0) > 0" class="text-xs text-muted">
      {{ plural(summary.paidWithoutPaymentDate ?? 0, 'despesa paga sem data de pagamento usou', 'despesas pagas sem data de pagamento usaram') }} o vencimento.
    </p>
  </div>
</template>
