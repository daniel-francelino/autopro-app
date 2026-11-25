<script setup lang="ts">
import type { TagFilterOption } from '~/components/ui/TagFilter.vue'

const props = withDefaults(
  defineProps<{
    dateLabel?: string
    statusLabel?: string
    compareLabel?: string
    orderStatusLabel?: string
    orderPaymentStatusLabel?: string
  }>(),
  {
    dateLabel: 'Período',
    statusLabel: 'Status do pagamento',
    compareLabel: 'Comparação',
    orderStatusLabel: 'Status da OS',
    orderPaymentStatusLabel: 'Status do pagamento'
  }
)

const dateFrom = defineModel<string>('dateFrom')
const dateTo = defineModel<string>('dateTo')
const statusFilters = defineModel<string[]>('statusFilters', { default: () => ['paid'] })
const compareMode = defineModel<string>('compareMode', { default: 'no_compare' })
type ProfitMode = 'monthly' | 'annual' | 'cash_flow' | 'by_order'
const mode = defineModel<ProfitMode>('mode', { default: 'monthly' })
const orderStatusFilters = defineModel<string[]>('orderStatusFilters', { default: () => ['completed', 'invoiced', 'delivered'] })
const orderPaymentStatusFilters = defineModel<string[]>('orderPaymentStatusFilters', { default: () => [] })

// Mês (aba Mensal), ano (aba Anual) e meta de margem (só na sessão) ficam neste mesmo card de filtros.
const month = defineModel<string>('month', { default: '' })
const year = defineModel<number>('year', { default: new Date().getFullYear() })
const target = defineModel<number>('target', { default: 35 })

const targetInput = ref(String(target.value))
const targetError = ref('')
function applyTarget() {
  const raw = targetInput.value.trim().replace(',', '.')
  const n = Number(raw)
  if (raw === '' || !Number.isFinite(n) || n < 0 || n > 100) {
    targetError.value = 'Informe uma meta entre 0 e 100.'
    return
  }
  targetError.value = ''
  target.value = Math.round(n * 10) / 10
  targetInput.value = String(target.value)
}
function shiftMonth(delta: number) {
  const y = Number(month.value.slice(0, 4))
  const m = Number(month.value.slice(5, 7)) - 1 + delta
  const d = new Date(Date.UTC(y, m, 1))
  month.value = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
const thisYear = new Date().getFullYear()
const yearOptions = Array.from({ length: 5 }, (_, i) => ({ label: String(thisYear - i), value: thisYear - i }))

const statusOptions: TagFilterOption[] = [
  { value: 'paid', label: 'Pago', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'pending', label: 'Pendente', color: 'warning', icon: 'i-lucide-clock' }
]

const orderStatusOptions: TagFilterOption[] = [
  { value: 'open', label: 'Aberta', color: 'info', icon: 'i-lucide-circle-dot' },
  { value: 'in_progress', label: 'Em andamento', color: 'warning', icon: 'i-lucide-wrench' },
  { value: 'waiting_for_part', label: 'Aguard. peça', color: 'warning', icon: 'i-lucide-package-search' },
  { value: 'completed', label: 'Concluída', color: 'success', icon: 'i-lucide-check-circle-2' },
  { value: 'invoiced', label: 'Faturada', color: 'primary', icon: 'i-lucide-receipt' },
  { value: 'delivered', label: 'Entregue', color: 'success', icon: 'i-lucide-truck' },
  { value: 'estimate', label: 'Orçamento', color: 'neutral', icon: 'i-lucide-file-text' },
  { value: 'cancelled', label: 'Cancelada', color: 'error', icon: 'i-lucide-ban' }
]

const compareOptions = [
  { label: 'Não comparar', value: 'no_compare' },
  { label: 'Período anterior equivalente', value: 'previous_period' },
  { label: 'Mesmo período do ano anterior', value: 'same_period_last_year' },
  { label: 'Mês anterior', value: 'previous_month' },
  { label: 'Trimestre anterior', value: 'previous_quarter' }
]

const modeItems = [
  { label: 'Mensal', value: 'monthly' as const, slot: 'monthly' as const, icon: 'i-lucide-calendar-days' },
  { label: 'Anual', value: 'annual' as const, slot: 'annual' as const, icon: 'i-lucide-calendar-range' },
  { label: 'Entradas e saídas (caixa)', value: 'cash_flow' as const, slot: 'cash_flow' as const, icon: 'i-lucide-wallet' },
]

const modeDescription: Record<ProfitMode, string> = {
  monthly: '',
  annual: 'Lucro mês a mês no ano, com as mesmas contas da Visão Geral. Clique no mês para abrir o detalhe.',
  cash_flow: 'Entradas e saídas por data de vencimento. Não é o lucro do período; não use para avaliar o resultado.',
}
</script>

<template>
  <UCard :ui="{ body: 'p-3' }">
    <div class="space-y-3">
      <div class="flex items-center gap-2 text-muted">
        <UIcon name="i-lucide-filter" class="size-4" />
        <span class="text-sm font-medium">Filtros</span>
      </div>

      <div>
        <UTabs
          v-model="mode"
          :items="modeItems"
          variant="link"
          class="w-full"
        />
        <p v-if="modeDescription[mode]" class="mt-1 text-xs text-muted">
          {{ modeDescription[mode] }}
        </p>
      </div>

      <div v-if="mode === 'monthly' || mode === 'annual'" class="flex flex-wrap items-end gap-4">
        <div v-if="mode === 'monthly'">
          <p class="mb-1 text-xs font-medium text-muted">
            Mês
          </p>
          <div class="flex items-center gap-1">
            <UButton
              icon="i-lucide-chevron-left"
              color="neutral"
              variant="outline"
              aria-label="Mês anterior"
              @click="shiftMonth(-1)"
            />
            <UiMonthPicker v-model="month" />
            <UButton
              icon="i-lucide-chevron-right"
              color="neutral"
              variant="outline"
              aria-label="Próximo mês"
              @click="shiftMonth(1)"
            />
          </div>
        </div>
        <div v-else>
          <p class="mb-1 text-xs font-medium text-muted">
            Ano
          </p>
          <USelect
            v-model="year"
            :items="yearOptions"
            value-key="value"
            class="w-32"
          />
        </div>
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            Meta de margem (%)
          </p>
          <UInput
            v-model="targetInput"
            inputmode="decimal"
            class="w-32"
            :color="targetError ? 'error' : undefined"
            @blur="applyTarget"
            @keydown.enter.prevent="applyTarget"
          />
          <p v-if="targetError" class="mt-1 text-xs text-error">
            {{ targetError }}
          </p>
        </div>
      </div>

      <div v-if="mode === 'cash_flow' || mode === 'by_order'" class="grid grid-cols-2 gap-3 space-y-3">
        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.dateLabel }}
          </p>
          <UiDateRangePicker
            v-model:from="dateFrom"
            v-model:to="dateTo"
            class="w-full"
          />
        </div>

        <div>
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.compareLabel }}
          </p>
          <USelect
            :model-value="compareMode"
            :items="compareOptions"
            value-key="value"
            leading-icon="i-lucide-git-compare-arrows"
            class="w-full"
            @update:model-value="compareMode = String($event || 'no_compare')"
          />
        </div>

        <!-- Fluxo de Caixa: status de pagamento das transações financeiras -->
        <div v-if="mode === 'cash_flow'" class="col-span-2">
          <p class="mb-1 text-xs font-medium text-muted">
            {{ props.statusLabel }}
          </p>
          <UiTagFilter
            v-model="statusFilters"
            :options="statusOptions"
            placeholder="Todos"
            class="w-full"
          />
        </div>

        <!-- Pelas OS: status da OS e status de pagamento da própria OS, independentes -->
        <template v-else>
          <div>
            <p class="mb-1 text-xs font-medium text-muted">
              {{ props.orderStatusLabel }}
            </p>
            <UiTagFilter
              v-model="orderStatusFilters"
              :options="orderStatusOptions"
              placeholder="Todos"
              class="w-full"
            />
          </div>
          <div>
            <p class="mb-1 text-xs font-medium text-muted">
              {{ props.orderPaymentStatusLabel }}
            </p>
            <UiTagFilter
              v-model="orderPaymentStatusFilters"
              :options="statusOptions"
              placeholder="Todos"
              class="w-full"
            />
          </div>
        </template>
      </div>
    </div>
  </UCard>
</template>
