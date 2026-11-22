<script setup lang="ts">
import { dayKeyBRT } from '../../../../lib/utils/brazil-time'

export interface PayConfirmTarget {
  id: string
  employeeName: string
  osLabel: string | null
  referenceDateIso: string | null
  referenceDateLabel: string
  daysPending: number
  isOld: boolean
  amount: number
}

export interface PayConfirmAccount {
  id: string
  account_name?: string
  bank_name?: string
}

const props = defineProps<{
  open: boolean
  target: PayConfirmTarget | null
  accounts: PayConfirmAccount[]
  loading?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'confirm': [paymentDate: string, accountId: string]
}>()

const todayBrt = dayKeyBRT(new Date())!
const paymentDate = ref<string | undefined>(todayBrt)
const selectedAccountId = ref('')

function formatCurrency(v: number) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const accountOptions = computed(() =>
  props.accounts.map(a => ({
    value: a.id,
    label: [a.account_name, a.bank_name].filter(Boolean).join(' — ') || 'Conta'
  }))
)

// Padrão a cada abertura: data de hoje e primeira conta da lista.
watch(() => [props.open, props.target?.id], () => {
  if (!props.open) return
  paymentDate.value = todayBrt
  selectedAccountId.value = props.accounts[0]?.id ?? ''
}, { immediate: true })

watch(() => props.accounts, (accounts) => {
  if (accounts.length > 0 && !selectedAccountId.value) selectedAccountId.value = accounts[0]!.id
})

const canUseReferenceDate = computed(() => !!props.target?.referenceDateIso)
const isValid = computed(() => !!paymentDate.value && !!selectedAccountId.value)

function confirm() {
  if (!isValid.value) return
  // Hoje = vazio: o servidor decide o instante atual (comportamento anterior).
  emit('confirm', paymentDate.value === todayBrt ? '' : paymentDate.value!, selectedAccountId.value)
}
</script>

<template>
  <UModal
    :open="open"
    title="Pagar comissão"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div v-if="target" class="space-y-4">
        <div v-if="target.isOld" class="flex items-start gap-2 rounded-xl bg-warning/10 px-3 py-2.5 text-sm text-warning">
          <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0" />
          <span>
            Esta comissão tem vigência em <strong>{{ target.referenceDateLabel }}</strong>,
            pendente há <strong>{{ target.daysPending }} dias</strong>.
          </span>
        </div>

        <div class="rounded-lg bg-elevated p-3 space-y-1.5 text-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted">Funcionário</span>
            <span class="font-medium text-highlighted">{{ target.employeeName }}</span>
          </div>
          <div v-if="target.osLabel" class="flex items-center justify-between gap-2">
            <span class="text-muted">OS</span>
            <span class="font-mono font-medium">{{ target.osLabel }}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-muted">Valor</span>
            <span class="font-bold text-success">{{ formatCurrency(target.amount) }}</span>
          </div>
        </div>

        <div>
          <p class="text-sm font-medium text-highlighted mb-1.5">
            Data do pagamento
          </p>
          <UiDatePicker v-model="paymentDate" class="w-full" />
          <div v-if="target.isOld && canUseReferenceDate" class="mt-1.5">
            <UButton
              size="xs"
              variant="link"
              :label="`Usar data de vigência (${target.referenceDateLabel})`"
              @click="paymentDate = dayKeyBRT(target.referenceDateIso!) ?? todayBrt"
            />
          </div>
        </div>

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
            :disabled="!isValid"
            @click="confirm"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
