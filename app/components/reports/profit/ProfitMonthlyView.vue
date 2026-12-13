<script setup lang="ts">
// Aba "Mensal" do Lucro (docs/product/profit-report-spec.md). Mesma definição de lucro da Visão Geral com período = um mês.
import type { Monthly } from '~/types/profit-period'

const props = defineProps<{ month: string, target: number, invalidMonth?: boolean }>()
const target = computed(() => props.target)

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

// A chave muda com o mês: resposta antiga não sobrescreve a atual.
const { data, status, error, refresh } = useAsyncData(
  () => `report-profit-monthly-${props.month}`,
  () => requestFetch<{ data: { monthly: Monthly } }>('/api/reports/profit-monthly', {
    headers: requestHeaders,
    query: { month: props.month }
  }),
  { watch: [() => props.month] }
)
const monthly = computed(() => data.value?.data?.monthly)
const loading = computed(() => status.value === 'pending')
const failed = computed(() => !loading.value && !!error.value)

const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
function monthTitle(m: string) {
  return `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`
}
const EMPTY = '—'
const brl = (v: number | null | undefined) => v === null || v === undefined ? EMPTY : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dayLabel = (key?: string) => key ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : ''

const isPartial = computed(() => monthly.value?.status === 'partial')
const isFuture = computed(() => monthly.value?.status === 'future')

// Pagas + a pagar por grupo. Resultado: grupos que debitam do lucro, sem comissões (soma = E + E_p, AC-M3.2).
type GroupLine = { group: string, label: string, paid: number, pending: number }
function mergeGroups(paid: { group: string, label: string, amount: number }[], pending: { group: string, label: string, amount: number }[]): GroupLine[] {
  const map = new Map<string, GroupLine>()
  for (const g of paid) map.set(g.group, { group: g.group, label: g.label, paid: g.amount, pending: 0 })
  for (const g of pending) {
    const cur = map.get(g.group)
    if (cur) cur.pending = g.amount
    else map.set(g.group, { group: g.group, label: g.label, paid: 0, pending: g.amount })
  }
  return [...map.values()].sort((a, b) => (b.paid + b.pending) - (a.paid + a.pending) || a.label.localeCompare(b.label))
}
// Despesas separadas em fixas e variáveis (comportamento da categoria); "sem classificação" só aparece se houver valor.
const BEHAVIOR_TITLES = { fixed: 'Despesas fixas', variable: 'Despesas variáveis', unclassified: 'Sem classificação' } as const
// Comissões: linha própria (variável). Pagas = comissões das OS concluídas no mês; a pagar = pendentes e a lançar do previsto.
const commissionLine = computed<GroupLine[]>(() => {
  const m = monthly.value
  const paid = m?.realized?.commissions ?? 0
  const pending = m?.forecast?.commissions ?? 0
  return paid || pending ? [{ group: 'commissions', label: 'Comissões', paid, pending }] : []
})
const byTotal = (a: GroupLine, b: GroupLine) => (b.paid + b.pending) - (a.paid + a.pending) || a.label.localeCompare(b.label)
const behaviorSections = computed(() => {
  const g = monthly.value?.groupsByBehavior
  if (!g) return null
  return (['fixed', 'variable', 'unclassified'] as const)
    .map((key) => {
      const rows = [...mergeGroups(g[key].paid, g[key].pending), ...(key === 'variable' ? commissionLine.value : [])].sort(byTotal)
      return { key, title: BEHAVIOR_TITLES[key], rows, paid: rows.reduce((a, r) => a + r.paid, 0), pending: rows.reduce((a, r) => a + r.pending, 0) }
    })
    .filter(s => s.key !== 'unclassified' || s.rows.length > 0)
})
const groupTable = computed(() => monthly.value ? [...mergeGroups(monthly.value.groups.paid, monthly.value.groups.pending), ...commissionLine.value].sort(byTotal) : [])
// Fora do lucro: investimento, dívidas e retirada. "Peças e materiais" fica de fora (o custo já entra pelas OS).
const outsideTable = computed(() => {
  const o = monthly.value?.outsideResult
  if (!o) return []
  const rows = o.groups.filter(g => g.group !== 'parts_materials')
  return mergeGroups(rows.filter(g => g.status === 'paid'), rows.filter(g => g.status === 'pending'))
})
</script>

<template>
  <div class="space-y-4 min-w-0">
    <UAlert
      v-if="invalidMonth"
      color="neutral"
      variant="subtle"
      icon="i-lucide-info"
      title="Mês inválido na URL; mostrando o mês corrente."
    />

    <!-- Carregando -->
    <div v-if="loading" class="space-y-4">
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <USkeleton v-for="i in 3" :key="i" class="h-32 rounded-xl" />
      </div>
      <USkeleton class="h-72 rounded-xl" />
      <USkeleton class="h-64 rounded-xl" />
    </div>

    <!-- Erro: nunca "sem dados" nem R$ 0,00 falso -->
    <UAlert
      v-else-if="failed || !monthly"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="Não foi possível carregar o lucro do mês."
      description="Verifique sua conexão e tente novamente."
      :actions="[{ label: 'Tentar novamente', color: 'error', variant: 'outline', onClick: () => refresh() }]"
    />

    <template v-else>
      <UAlert
        v-if="isPartial"
        color="warning"
        variant="subtle"
        icon="i-lucide-clock"
        :title="`Parcial até ${dayLabel(monthly.asOf)}`"
        description="Despesas do mês podem ainda não estar pagas; o lucro é parcial."
      />
      <UAlert
        v-if="!monthly.hasData"
        color="neutral"
        variant="subtle"
        icon="i-lucide-info"
        :title="`Nenhuma OS concluída, despesa paga ou prevista em ${monthTitle(monthly.month)}`"
      />
      <UAlert
        v-if="!monthly.forecastAvailable"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Previsto indisponível, tentar novamente."
        description="As comissões previstas não puderam ser calculadas. O realizado não é afetado."
        :actions="[{ label: 'Tentar novamente', color: 'warning', variant: 'outline', onClick: () => refresh() }]"
      />
      <UAlert
        v-if="isFuture"
        color="neutral"
        variant="subtle"
        icon="i-lucide-calendar-clock"
        title="Mês futuro"
        description="Realizado indisponível. O previsto mostra só o que já foi lançado (não é projeção)."
      />

      <ReportsProfitKpiGroups v-if="monthly.hasData" :monthly="monthly" />

      <!-- Margem vs meta (bullet) -->
      <UCard v-if="monthly.hasData">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-percent" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Margem vs meta
            </p>
          </div>
        </template>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <ReportsProfitBullet
            label="Margem realizada"
            :margin="monthly.realized?.margin ?? null"
            :target="target"
            :partial="isPartial"
          />
          <ReportsProfitBullet
            label="Margem projetada"
            :margin="monthly.projected?.margin ?? null"
            :target="target"
            :partial="isPartial"
          />
        </div>
      </UCard>

      <!-- Custos por grupo -->
      <UCard v-if="monthly.hasData" :ui="{ body: 'p-0 sm:p-0' }">
        <template #header>
          <div class="flex items-center gap-2">
            <UIcon name="i-lucide-receipt" class="size-4 text-primary shrink-0" />
            <p class="text-sm font-semibold">
              Despesas por grupo
            </p>
          </div>
          <p class="text-xs text-muted">
            Grupos que são debitados do lucro, com as comissões em linha própria (variável), separados em fixas e variáveis, seguidos dos que ficam fora do lucro.
          </p>
        </template>
        <div class="overflow-x-auto max-w-full">
          <table class="w-full min-w-[32rem] text-sm tabular-nums">
            <thead>
              <tr class="border-b border-default text-xs uppercase tracking-wide text-muted">
                <th class="px-3 py-2 text-left font-semibold">
                  Grupo
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Pagas
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Previsão a pagar
                </th>
                <th class="px-3 py-2 text-right font-semibold">
                  Total
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-default">
              <template v-for="s in behaviorSections ?? []" :key="s.key">
                <tr class="bg-elevated/50">
                  <td class="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    {{ s.title }}
                  </td>
                  <td class="px-3 py-2 text-right text-xs font-semibold text-muted">
                    {{ brl(s.paid) }}
                  </td>
                  <td class="px-3 py-2 text-right text-xs font-semibold text-muted">
                    {{ brl(s.pending) }}
                  </td>
                  <td class="px-3 py-2 text-right text-xs font-semibold text-muted">
                    {{ brl(s.paid + s.pending) }}
                  </td>
                </tr>
                <tr v-for="g in s.rows" :key="`${s.key}-${g.group}`">
                  <td class="px-3 py-2 pl-6">
                    {{ g.label }}
                  </td>
                  <td class="px-3 py-2 text-right">
                    {{ brl(g.paid) }}
                  </td>
                  <td class="px-3 py-2 text-right">
                    {{ brl(g.pending) }}
                  </td>
                  <td class="px-3 py-2 text-right font-medium">
                    {{ brl(g.paid + g.pending) }}
                  </td>
                </tr>
              </template>
              <tr v-for="g in behaviorSections ? [] : groupTable" :key="g.group">
                <td class="px-3 py-2">
                  {{ g.label }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(g.paid) }}
                </td>
                <td class="px-3 py-2 text-right">
                  {{ brl(g.pending) }}
                </td>
                <td class="px-3 py-2 text-right font-medium">
                  {{ brl(g.paid + g.pending) }}
                </td>
              </tr>
              <tr v-if="!groupTable.length && !behaviorSections">
                <td colspan="4" class="px-3 py-4 text-center text-muted">
                  Sem despesas no mês.
                </td>
              </tr>
              <template v-if="outsideTable.length">
                <tr class="bg-elevated/50">
                  <td colspan="4" class="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    Fora do lucro (não são debitados)
                  </td>
                </tr>
                <tr v-for="g in outsideTable" :key="`out-${g.group}`">
                  <td class="px-3 py-2">
                    {{ g.label }}
                  </td>
                  <td class="px-3 py-2 text-right">
                    {{ brl(g.paid) }}
                  </td>
                  <td class="px-3 py-2 text-right">
                    {{ brl(g.pending) }}
                  </td>
                  <td class="px-3 py-2 text-right font-medium">
                    {{ brl(g.paid + g.pending) }}
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </UCard>
    </template>
  </div>
</template>
