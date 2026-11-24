<script setup lang="ts">
interface Amount { amount: number, count: number }

defineProps<{
  summary: {
    totalCosts?: number
    paid?: Amount
    pending?: Amount
    outsideResult?: Amount
    paidWithoutPaymentDate?: number
  }
}>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
</script>

<template>
  <div class="space-y-2">
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <UCard
        v-for="stat in [
          { label: 'Gastos pagos', value: formatCurrency(summary.paid?.amount ?? 0), icon: 'i-lucide-receipt', color: 'text-red-500', sub: plural(summary.paid?.count ?? 0, 'lançamento', 'lançamentos') },
          { label: 'A pagar', value: formatCurrency(summary.pending?.amount ?? 0), icon: 'i-lucide-clock', color: 'text-amber-500', sub: plural(summary.pending?.count ?? 0, 'lançamento', 'lançamentos') },
          { label: 'Fora do resultado', value: formatCurrency(summary.outsideResult?.amount ?? 0), icon: 'i-lucide-circle-slash', color: 'text-muted', sub: 'investimento, dívidas, retirada e peças' },
          { label: 'Total lançado', value: formatCurrency(summary.totalCosts ?? 0), icon: 'i-lucide-wallet', color: 'text-primary', sub: 'pagos, a pagar e fora do resultado' }
        ]"
        :key="stat.label"
        :ui="{ body: 'p-3 sm:p-4' }"
      >
        <div class="flex items-center gap-3">
          <div class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-elevated">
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
              {{ stat.sub }}
            </p>
          </div>
        </div>
      </UCard>
    </div>
    <p class="text-xs text-muted">
      As despesas pagas contam pela data de pagamento e as a pagar pelo vencimento. "Gastos pagos" e "A pagar" não incluem o que está fora do resultado.
      Não inclui o custo das peças das ordens, comissões pendentes ou a lançar, nem taxa de maquininha.
      <template v-if="(summary.paidWithoutPaymentDate ?? 0) > 0">
        {{ plural(summary.paidWithoutPaymentDate ?? 0, 'despesa paga sem data de pagamento usou', 'despesas pagas sem data de pagamento usaram') }} o vencimento.
      </template>
      O resultado (lucro) está na
      <NuxtLink to="/app/reports" class="text-primary hover:underline">
        Visão Geral
      </NuxtLink>.
    </p>
  </div>
</template>
