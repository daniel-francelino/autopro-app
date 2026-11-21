<script setup lang="ts">
import { dayKeyBRT } from '../../../../lib/utils/brazil-time'

export interface BankAccount {
  id: string
  account_name?: string
  bank_name?: string
}

export interface BulkPayItem {
  id: string
  employeeName: string
  osLabel: string | null
  dateLabel: string
  amount: number
  isOld: boolean
}

export type BulkDateStrategy = 'today' | 'reference_date'

const props = defineProps<{
  open: boolean
  items: BulkPayItem[]
  total: number
  accounts: BankAccount[]
  loading?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'confirm': [accountId: string, dateStrategy: BulkDateStrategy, paymentDate: string]
}>()

const todayBrt = dayKeyBRT(new Date())!
const selectedAccountId = ref('')
const paymentDate = ref<string | undefined>(todayBrt)
const dateStrategy = ref<BulkDateStrategy>('today')

function confirm() {
  // Hoje = vazio: o servidor decide o instante atual (comportamento anterior).
  emit('confirm', selectedAccountId.value, dateStrategy.value, paymentDate.value === todayBrt ? '' : (paymentDate.value ?? ''))
}

watch(() => props.accounts, (accounts) => {
  if (accounts.length > 0 && !selectedAccountId.value) {
    selectedAccountId.value = accounts[0]!.id
  }
}, { immediate: true })

watch(() => props.open, (open) => {
  if (!open) return
  dateStrategy.value = 'today'
  paymentDate.value = todayBrt
  selectedAccountId.value = props.accounts[0]?.id ?? selectedAccountId.value
})

function formatCurrency(v: number) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const accountOptions = computed(() =>
  props.accounts.map(a => ({
    value: a.id,
    label: [a.account_name, a.bank_name].filter(Boolean).join(' — ') || 'Conta'
  }))
)

const oldItems = computed(() => props.items.filter(item => item.isOld))

const dateStrategyOptions = computed(() => [
  {
    label: 'Pagar tudo com a data escolhida',
    description: 'Todas as despesas entram no fluxo de caixa e nos relatórios da data de pagamento informada.',
    value: 'today' as const
  },
  {
    label: 'Usar a data de referência nas comissões antigas',
    description: `As recentes continuam com a data escolhida. As ${oldItems.value.length} antigas retroagem para a respectiva data de referência.`,
    value: 'reference_date' as const
  }
])
</script>

<template>
  <UModal
    :open="open"
    title="Pagar comissões selecionadas"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div class="space-y-4">
        <!-- Account selector -->
        <div>
          <p class="text-sm font-medium text-highlighted mb-1.5">
            Conta bancária
          </p>
          <USelect
            v-model="selectedAccountId"
            :items="accountOptions"
            value-key="value"
            label-key="label"
            placeholder="Selecione a conta"
            class="w-full"
          />
        </div>

        <div>
          <p class="text-sm font-medium text-highlighted mb-1.5">
            Data do pagamento
          </p>
          <UiDatePicker v-model="paymentDate" class="w-full" />
        </div>

        <!-- Items list -->
        <div>
          <p class="text-sm font-medium text-highlighted mb-1.5">
            {{ items.length }} comissão{{ items.length !== 1 ? 'ões' : '' }} selecionada{{ items.length !== 1 ? 's' : '' }}
          </p>
          <div class="max-h-52 overflow-y-auto divide-y divide-default rounded-xl border border-default">
            <div
              v-for="item in items"
              :key="item.id"
              class="flex items-center gap-3 px-3 py-2.5 text-sm"
            >
              <div class="flex-1 min-w-0">
                <p class="font-medium text-highlighted truncate">
                  {{ item.employeeName }}
                </p>
                <p class="text-xs text-muted">
                  <span v-if="item.osLabel">{{ item.osLabel }} · </span>{{ item.dateLabel }}
                  <span v-if="item.isOld" class="text-warning">· pendente há bastante tempo</span>
                </p>
              </div>
              <span class="shrink-0 text-sm font-bold text-success">{{ formatCurrency(item.amount) }}</span>
            </div>
          </div>
        </div>

        <!-- Old items warning + date strategy -->
        <div v-if="oldItems.length > 0" class="space-y-2">
          <div class="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-warning">
            <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0" />
            <span>
              {{ oldItems.length }} de {{ items.length }} comissões selecionadas estão pendentes há bastante tempo.
              Escolha como registrar a data de pagamento delas.
            </span>
          </div>

          <URadioGroup
            v-model="dateStrategy"
            variant="card"
            :items="dateStrategyOptions"
          />
        </div>

        <!-- Total -->
        <div class="flex items-center justify-between rounded-xl bg-success/10 px-4 py-3">
          <span class="text-sm font-semibold text-highlighted">Total a pagar</span>
          <span class="text-base font-bold text-success">{{ formatCurrency(total) }}</span>
        </div>

        <div class="flex justify-between gap-3 w-full">
          <UButton
            label="Cancelar"
            color="neutral"
            variant="ghost"
            :disabled="loading"
            @click="emit('update:open', false)"
          />
          <UButton
            label="Confirmar pagamento"
            color="success"
            icon="i-lucide-credit-card"
            :loading="loading"
            :disabled="!selectedAccountId || !paymentDate || items.length === 0"
            @click="confirm"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
