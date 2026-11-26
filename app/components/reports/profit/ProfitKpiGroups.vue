<script setup lang="ts">
// Cartões Realizado / Previsto / Projetado / Pagamentos do Lucro. Usado pelas abas Mensal (um mês) e Anual (o ano inteiro):
// mesmo cálculo e mesmos cartões; só muda o período dos números (periodWord ajusta o texto: "mês" ou "ano").
import type { Monthly } from '~/types/profit-period'

const props = defineProps<{ monthly: Monthly, periodWord?: 'mês' | 'ano' }>()
const monthly = computed(() => props.monthly)
const t = (text?: string) => !text ? '' : props.periodWord === 'ano' ? text.replace(/\bno mês\b/g, 'no ano').replace(/\bdo mês\b/g, 'do ano').replace(/\bdo mesmo mês\b/g, 'do mesmo ano') : text

const EMPTY = '—'
const brl = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : `${v.toFixed(1).replace('.', ',')}%`
const dayLabel = (key?: string) => key ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : ''
const isPartial = computed(() => monthly.value.status === 'partial')
const isFuture = computed(() => monthly.value.status === 'future')

// KPIs agrupados como na Visão Geral: cada grupo é uma seção com cartões; o detalhe abre em popover.
const canHover = useMediaQuery('(hover: hover)')
interface KpiDetail { label: string, value: string, heading?: boolean }
interface Kpi { key: string, label: string, value: string, color: string, icon: string, hint: string, sub?: string, details: KpiDetail[] }
interface KpiGroup { key: string, title: string, icon: string, iconColor: string, note?: string, items: Kpi[] }
const profitColor = (v: number | null | undefined) => v === null || v === undefined ? '' : v < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'

const kpiGroups = computed<KpiGroup[]>(() => {
  const m = monthly.value
  if (!m || !m.hasData) return []
  const r = m.realized
  const f = m.forecast
  const p = m.projected
  const groups: KpiGroup[] = []

  if (r) {
    groups.push({
      key: 'realized',
      title: 'Realizado',
      icon: 'i-lucide-circle-check',
      iconColor: 'text-success',
      note: isPartial.value ? `Parcial até ${dayLabel(m.asOf)}: despesas do mês podem ainda não estar pagas.` : undefined,
      items: [
        { key: 'r-revenue', label: 'Receita', value: brl(r.revenue), color: 'text-primary', icon: 'i-lucide-banknote', sub: `${r.orderCount} OS concluídas`, hint: 'OS concluídas, faturadas ou entregues no mês, por data de conclusão. Não é recebimento em caixa.', details: [] },
        {
          key: 'r-costs',
          label: 'Custos',
          value: brl(r.totalCosts),
          color: 'text-orange-500',
          icon: 'i-lucide-receipt',
          hint: 'Peças das OS + comissões pagas das OS concluídas no mês (mesmo que pagas depois) + despesas pagas no mês (data de pagamento, sem comissões). Exclui grupos fora do resultado.',
          details: [
            { label: 'Peças das OS', value: brl(r.itemsCost) },
            { label: 'Comissões pagas (OS concluídas)', value: brl(r.commissions) },
            ...(r.expensesByBehavior
              ? [
                  { label: 'Despesas fixas pagas', value: brl(r.expensesByBehavior.fixed.amount) },
                  { label: 'Despesas variáveis pagas', value: brl(r.expensesByBehavior.variable.amount) },
                  ...(r.expensesByBehavior.unclassified.amount > 0 ? [{ label: 'Despesas sem classificação', value: brl(r.expensesByBehavior.unclassified.amount) }] : [])
                ]
              : [{ label: 'Despesas pagas (sem comissões)', value: brl(r.expenses) }])
          ]
        },
        { key: 'r-profit', label: 'Lucro realizado', value: brl(r.netProfit), color: profitColor(r.netProfit), icon: 'i-lucide-trophy', hint: 'Receita menos peças, comissões e despesas. A comissão conta no mês da conclusão da OS (igual à Visão Geral). Não inclui orçamentos, OS canceladas nem grupos fora do resultado.', details: [] },
        { key: 'r-margin', label: 'Margem realizada', value: pct(r.margin), color: profitColor(r.margin), icon: 'i-lucide-percent', hint: 'Lucro ÷ receita. Aparece "—" quando não há receita no mês.', details: [] }
      ]
    })
  }

  groups.push({
    key: 'forecast',
    title: isFuture.value ? 'Previsto (lançado)' : 'Previsto',
    icon: 'i-lucide-calendar-clock',
    iconColor: 'text-warning',
    items: f
      ? [
          { key: 'f-revenue', label: 'Receita (OS em andamento)', value: brl(f.revenue), color: 'text-primary', icon: 'i-lucide-banknote', hint: 'OS em andamento do mês. Estimativa; não é recebimento.', details: [] },
          {
            key: 'f-costs',
            label: 'Custos previstos',
            value: brl(f.totalCosts),
            color: 'text-orange-500',
            icon: 'i-lucide-receipt',
            hint: 'OS concluídas no mês (comissões lançadas pendentes + a lançar) + OS em andamento com entrada no mês (peças + comissões pendentes + a lançar) + despesas a pagar com vencimento no mês.',
            details: [
              { label: 'OS concluídas', value: '', heading: true },
              { label: 'Comissões pendentes (lançadas)', value: brl(f.completedOrders.pendingCommissions) },
              { label: 'Comissões a lançar', value: brl(f.completedOrders.unlaunchedCommissions) },
              { label: 'OS em andamento', value: '', heading: true },
              { label: 'Peças das OS', value: brl(f.inProgressOrders.itemsCost) },
              { label: 'Comissões pendentes (lançadas)', value: brl(f.inProgressOrders.pendingCommissions) },
              { label: 'Comissões a lançar', value: brl(f.inProgressOrders.unlaunchedCommissions) },
              { label: 'Despesas', value: '', heading: true },
              { label: 'Despesas a pagar', value: brl(f.expenses) }
            ]
          },
          { key: 'f-profit', label: 'Lucro previsto', value: brl(f.profit), color: profitColor(f.profit), icon: 'i-lucide-trophy', hint: 'Receita prevista menos custos previstos.', details: [] }
        ]
      : [{ key: 'f-na', label: 'Previsto', value: 'Indisponível', color: 'text-muted', icon: 'i-lucide-triangle-alert', hint: 'As comissões previstas não puderam ser calculadas. Use "Tentar novamente" acima. O realizado não é afetado.', details: [] }]
  })

  if (p) {
    groups.push({
      key: 'projected',
      title: 'Projetado (realizado + previsto)',
      icon: 'i-lucide-telescope',
      iconColor: 'text-primary',
      items: [
        { key: 'p-revenue', label: 'Receita', value: brl(p.revenue), color: 'text-primary', icon: 'i-lucide-banknote', hint: 'Receita realizada + receita prevista.', details: [] },
        { key: 'p-costs', label: 'Custos', value: brl(p.totalCosts), color: 'text-orange-500', icon: 'i-lucide-receipt', hint: 'Custos realizados + custos previstos.', details: [] },
        { key: 'p-profit', label: 'Lucro projetado', value: brl(p.profit), color: profitColor(p.profit), icon: 'i-lucide-trophy', hint: 'Estimativa de fechamento do mês: lucro realizado + lucro previsto.', details: [] },
        { key: 'p-margin', label: 'Margem projetada', value: pct(p.margin), color: profitColor(p.margin), icon: 'i-lucide-percent', hint: 'Lucro projetado ÷ receita projetada.', details: [] }
      ]
    })
  }

  const pay = m.payments
  if (pay) {
    groups.push({
      key: 'payments',
      title: 'Pagamentos (OS concluídas no mês)',
      icon: 'i-lucide-hand-coins',
      iconColor: 'text-success',
      items: [
        { key: 'r-received', label: 'Recebido', value: brl(pay.received), color: 'text-emerald-600 dark:text-emerald-400', icon: 'i-lucide-hand-coins', sub: `${pay.ordersPaid} quitadas · ${pay.ordersPartial} parciais · ${pay.ordersUnpaid} sem pagamento`, hint: 'Quanto já foi recebido das OS concluídas no mês (qualquer data de recebimento). Informativo: não altera o lucro.', details: [] },
        { key: 'r-receivable', label: 'A receber', value: brl(pay.pending), color: 'text-amber-600 dark:text-amber-400', icon: 'i-lucide-hourglass', hint: 'Falta receber das OS concluídas no mês (total da OS − recebido). Informativo: o lucro e a margem continuam por competência.', details: [] }
      ]
    })
  }
  return groups
})
</script>

<template>
  <div class="space-y-4 min-w-0">
    <!-- KPIs: Realizado / Previsto / Projetado (mesmo padrão da Visão Geral) -->
    <section
      v-for="group in kpiGroups"
      :key="group.key"
      class="space-y-2"
    >
      <div class="flex items-center gap-2 text-muted">
        <UIcon :name="group.icon" class="size-4 shrink-0" :class="group.iconColor" />
        <h2 class="text-xs font-semibold uppercase tracking-wide">
          {{ t(group.title) }}
        </h2>
      </div>
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <UPopover
          v-for="kpi in group.items"
          :key="kpi.key"
          :mode="canHover ? 'hover' : 'click'"
          :open-delay="150"
          :content="{ side: 'bottom' }"
          :ui="{ content: 'max-w-sm' }"
        >
          <UCard tabindex="0" class="cursor-help">
            <div class="flex items-center gap-3">
              <div class="size-9 rounded-xl flex items-center justify-center bg-elevated shrink-0">
                <UIcon :name="kpi.icon" class="size-5" :class="kpi.color" />
              </div>
              <div class="min-w-0">
                <p class="text-base font-bold leading-tight tabular-nums" :class="kpi.color">
                  {{ kpi.value }}
                </p>
                <p class="text-xs font-medium leading-tight">
                  {{ t(kpi.label) }}
                </p>
                <p v-if="kpi.sub" class="text-[11px] text-muted leading-tight line-clamp-2">
                  {{ t(kpi.sub) }}
                </p>
              </div>
            </div>
          </UCard>

          <template #content>
            <div class="p-3 space-y-2 text-sm">
              <p class="font-semibold">
                {{ t(kpi.label) }}
              </p>
              <ul v-if="kpi.details.length" class="divide-y divide-default">
                <li
                  v-for="d in kpi.details"
                  :key="d.label"
                  class="flex items-baseline justify-between gap-4 py-1"
                  :class="d.heading ? 'pt-2 text-xs font-semibold uppercase tracking-wide text-muted' : ''"
                >
                  <span>{{ t(d.label) }}</span>
                  <span v-if="!d.heading" class="font-medium tabular-nums">{{ d.value }}</span>
                </li>
              </ul>
              <p class="text-xs text-muted">
                {{ t(kpi.hint) }}
              </p>
            </div>
          </template>
        </UPopover>
      </div>
      <p v-if="group.note" class="text-xs text-muted">
        {{ t(group.note) }}
      </p>
    </section>
  </div>
</template>
