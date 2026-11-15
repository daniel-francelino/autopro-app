<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import type { ServiceOrderInstallment, ServiceOrderInstallmentReceipt } from '~/types/service-orders'
import { formatCurrency, formatDate, PAYMENT_STATUS_ICON } from '~/utils/service-orders'
import type { BankAccountItem, PaymentMethod, PaymentTerminalItem } from '~/types/financial'
import type { BadgeColor } from '~/types/ui'
import { dayKeyBRT } from '../../../../lib/utils/brazil-time'

const props = defineProps<{
  installments: ServiceOrderInstallment[]
  orderId: string
  canUpdate?: boolean
  /** receber dinheiro (parcela, entrada, extra): exige orders.pay (D4) */
  canReceive?: boolean
  canCancel?: boolean
  canDeleteInstallment?: boolean
}>()

const emit = defineEmits<{ changed: [] }>()

const toast = useToast()

const installmentStatusColor: Record<string, BadgeColor> = {
  paid: 'success',
  partial: 'info',
  pending: 'warning',
  overdue: 'error'
}

// Mesmos ícones do status de pagamento da OS (detalhe e listagem); atrasada ganha o seu.
const installmentStatusIcon: Record<string, string> = {
  ...PAYMENT_STATUS_ICON,
  overdue: 'i-lucide-circle-alert'
}

const installmentStatusLabel: Record<string, string> = {
  paid: 'Pago',
  partial: 'Parcial',
  pending: 'Pendente',
  overdue: 'Atrasado'
}

const paymentMethodLabel: Record<string, string> = {
  pix: 'Pix',
  cash: 'Dinheiro',
  credit_card: 'Cartão de crédito',
  debit_card: 'Cartão de débito',
  bank_slip: 'Boleto',
  transfer: 'Transferência',
  check: 'Cheque'
}

const PAYMENT_METHOD_OPTIONS: { label: string, value: PaymentMethod }[] = [
  { label: 'Pix', value: 'pix' },
  { label: 'Dinheiro', value: 'cash' },
  { label: 'Cartão de crédito', value: 'credit_card' },
  { label: 'Cartão de débito', value: 'debit_card' },
  { label: 'Boleto', value: 'bank_slip' },
  { label: 'Transferência', value: 'transfer' },
  { label: 'Cheque', value: 'check' }
]

const downPaymentTotal = computed(() =>
  props.installments
    .filter(installment => installment.kind === 'down_payment')
    .reduce((sum, installment) => sum + Number(installment.amount || 0), 0)
)

// Total de parcelas numeradas do plano (para "Parcela 1 de 2"): o maior entre a contagem e o maior número.
const numberedInstallmentsTotal = computed(() => {
  const numbered = props.installments.filter(i => i.kind !== 'down_payment' && i.kind !== 'extra')
  const highest = numbered.reduce((max, i) => Math.max(max, Number(i.installment_number || 0)), 0)
  return Math.max(numbered.length, highest)
})

function installmentLabel(installment: ServiceOrderInstallment) {
  if (installment.kind === 'down_payment') return 'Entrada'
  if (installment.kind === 'extra') return 'Avulso'
  if (!installment.installment_number) return 'Parcela'
  return `Parcela ${installment.installment_number} de ${numberedInstallmentsTotal.value}`
}

/** Texto do círculo sobreposto à faixa: "01", "02"... (entrada e avulso usam ícone). */
function installmentCircleText(installment: ServiceOrderInstallment) {
  if (installment.kind === 'down_payment' || installment.kind === 'extra' || !installment.installment_number) return undefined
  return String(installment.installment_number).padStart(2, '0')
}

function installmentCircleIcon(installment: ServiceOrderInstallment) {
  if (installment.kind === 'down_payment') return 'i-lucide-hand-coins'
  if (installment.kind === 'extra') return 'i-lucide-banknote'
  return installment.installment_number ? undefined : 'i-lucide-hash'
}

const todayKey = computed(() => dayKeyBRT(new Date()))

function dueDateText(installment: ServiceOrderInstallment) {
  const due = installment.due_date ? dayKeyBRT(installment.due_date) : null
  const verb = due && todayKey.value && due < todayKey.value ? 'Venceu em' : 'Vence em'
  return `${verb} ${formatDate(installment.due_date)}`
}

function canPayInstallment(installment: ServiceOrderInstallment) {
  return !!props.canUpdate && !!props.canReceive && installment.status !== 'paid'
}

// Editar só enquanto pendente; excluir exige permissão própria (qualquer status).
function getInstallmentActions(installment: ServiceOrderInstallment): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = []
  if (props.canUpdate && installment.status === 'pending') {
    items.push({ label: 'Editar parcela', icon: 'i-lucide-pencil', onSelect: () => requestEdit(installment) })
  }
  if (props.canDeleteInstallment) {
    items.push({ label: 'Excluir parcela', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => requestDelete(installment) })
  }
  return items
}

const receiptsAccordionItems = [{ label: 'Recebimentos', value: 'receipts' }]

function remainingBalance(installment: ServiceOrderInstallment) {
  return installment.remaining_amount ?? Number(installment.amount || 0)
}

// ─── Pay (full or partial) ──────────────────────────────────────────────────────

const confirmingInstallment = ref<ServiceOrderInstallment | null>(null)
const payAmount = ref(0)
const payBankAccountId = ref('')
const payPaymentMethod = ref<PaymentMethod>('pix')
const payPaymentTerminalId = ref('')
const payingId = ref<string | null>(null)

const bankAccounts = ref<BankAccountItem[]>([])
const paymentTerminals = ref<PaymentTerminalItem[]>([])
const isLoadingPayOptions = ref(false)
let payOptionsLoaded = false

const showTerminalField = computed(() => ['credit_card', 'debit_card'].includes(payPaymentMethod.value))
const bankAccountOptions = computed(() =>
  bankAccounts.value.map(account => ({
    label: `${account.account_name}${account.bank_name ? ` — ${account.bank_name}` : ''}`,
    value: account.id
  }))
)
const paymentTerminalOptions = computed(() =>
  paymentTerminals.value.map(terminal => ({
    label: `${terminal.terminal_name}${terminal.provider_company ? ` — ${terminal.provider_company}` : ''}`,
    value: terminal.id
  }))
)

async function loadPayOptions() {
  if (payOptionsLoaded) return
  isLoadingPayOptions.value = true
  try {
    const [accountsResponse, terminalsResponse] = await Promise.all([
      $fetch<{ items: BankAccountItem[] }>('/api/bank-accounts', { query: { page_size: 100, is_active: true } }),
      $fetch<{ items: PaymentTerminalItem[] }>('/api/payment-terminals', { query: { page_size: 100 } })
    ])
    bankAccounts.value = accountsResponse.items ?? []
    paymentTerminals.value = terminalsResponse.items ?? []
    payOptionsLoaded = true
  } catch {
    toast.add({ title: 'Erro ao carregar contas e maquininhas', color: 'error' })
  } finally {
    isLoadingPayOptions.value = false
  }
}

function requestPay(installment: ServiceOrderInstallment) {
  confirmingInstallment.value = installment
  payAmount.value = remainingBalance(installment)
  payBankAccountId.value = installment.bank_account_id || ''
  payPaymentMethod.value = (installment.payment_method as PaymentMethod) || 'pix'
  payPaymentTerminalId.value = installment.payment_terminal_id || ''
  loadPayOptions()
}

async function confirmPay() {
  if (!confirmingInstallment.value) return
  const installment = confirmingInstallment.value
  const amount = payAmount.value
  payingId.value = installment.id
  confirmingInstallment.value = null

  try {
    await $fetch(
      `/api/service-orders/${props.orderId}/installments/${installment.id}/pay`,
      {
        method: 'POST',
        body: {
          amount,
          bank_account_id: payBankAccountId.value || undefined,
          payment_method: payPaymentMethod.value || undefined,
          payment_terminal_id: payPaymentTerminalId.value || undefined
        }
      }
    )
    toast.add({ title: 'Pagamento registrado com sucesso', color: 'success' })
    emit('changed')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao pagar parcela',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    payingId.value = null
  }
}

// ─── Edit a pending line (reschedule / renegotiate) ─────────────────────────────

const editingInstallment = ref<ServiceOrderInstallment | null>(null)
const editDueDate = ref('')
const editAmount = ref(0)
const isSavingEdit = ref(false)

function requestEdit(installment: ServiceOrderInstallment) {
  editingInstallment.value = installment
  editDueDate.value = installment.due_date || ''
  editAmount.value = Number(installment.amount || 0)
}

async function confirmEdit() {
  if (!editingInstallment.value || isSavingEdit.value) return
  isSavingEdit.value = true

  try {
    await $fetch(`/api/service-orders/${props.orderId}/installments/${editingInstallment.value.id}`, {
      method: 'PATCH',
      body: { due_date: editDueDate.value, amount: editAmount.value }
    })
    toast.add({ title: 'Parcela atualizada', color: 'success' })
    editingInstallment.value = null
    emit('changed')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao atualizar parcela',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    isSavingEdit.value = false
  }
}

// ─── Delete a line (any status) — always requires a reason ─────────────────────

const deletingInstallment = ref<ServiceOrderInstallment | null>(null)
const deletionReason = ref('')
const deletionReasonValid = computed(() => deletionReason.value.trim().length > 0)
const isDeletingInstallment = ref(false)

function requestDelete(installment: ServiceOrderInstallment) {
  deletingInstallment.value = installment
  deletionReason.value = ''
}

async function confirmDelete() {
  if (!deletingInstallment.value || isDeletingInstallment.value || !deletionReasonValid.value) return
  isDeletingInstallment.value = true

  try {
    await $fetch(`/api/service-orders/${props.orderId}/installments/${deletingInstallment.value.id}`, {
      method: 'DELETE',
      body: { reason: deletionReason.value.trim() }
    })
    toast.add({ title: 'Parcela excluída', color: 'success' })
    deletingInstallment.value = null
    deletionReason.value = ''
    emit('changed')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao excluir parcela',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    isDeletingInstallment.value = false
  }
}

// ─── Undo a specific receipt ─────────────────────────────────────────────────────

const undoingReceipt = ref<{ installment: ServiceOrderInstallment, receipt: ServiceOrderInstallmentReceipt } | null>(null)
const isUndoingReceipt = ref(false)

function requestUndoReceipt(installment: ServiceOrderInstallment, receipt: ServiceOrderInstallmentReceipt) {
  undoingReceipt.value = { installment, receipt }
}

async function confirmUndoReceipt() {
  if (!undoingReceipt.value || isUndoingReceipt.value) return
  const { receipt } = undoingReceipt.value
  isUndoingReceipt.value = true

  try {
    await $fetch(`/api/service-orders/${props.orderId}/financial-transactions/${receipt.id}`, {
      method: 'DELETE'
    })
    toast.add({ title: 'Recebimento cancelado', color: 'success' })
    undoingReceipt.value = null
    emit('changed')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao cancelar recebimento',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    isUndoingReceipt.value = false
  }
}
</script>

<template>
  <UCard v-if="installments.length" variant="subtle">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-lucide-credit-card" class="size-4 text-primary" />
        <h3 class="font-semibold text-highlighted">
          Parcelas ({{ installments.length }})
        </h3>
      </div>
    </template>

    <div class="@container space-y-4">
      <div
        v-if="downPaymentTotal > 0"
        class="flex items-center gap-2 rounded-lg border border-info/30 bg-info/5 px-3 py-2 text-sm"
      >
        <UIcon name="i-lucide-hand-coins" class="size-4 shrink-0 text-info" />
        <span class="text-muted">Adiantamento recebido: <strong class="text-highlighted">{{ formatCurrency(downPaymentTotal) }}</strong></span>
      </div>

      <div class="grid grid-cols-1 items-start gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <article
          v-for="installment in installments"
          :key="installment.id"
          class="flex flex-col overflow-hidden rounded-xl border border-default bg-default shadow-xs"
        >
          <!-- Faixa: status à esquerda, menu de ações à direita -->
          <div class="relative h-14 bg-primary/15">
            <UBadge
              :color="installmentStatusColor[installment.status] ?? 'neutral'"
              :label="installmentStatusLabel[installment.status] ?? installment.status"
              :leading-icon="installmentStatusIcon[installment.status] ?? 'i-lucide-circle-dot'"
              variant="soft"
              size="md"
              class="absolute left-3 top-3"
            />
            <UDropdownMenu
              v-if="getInstallmentActions(installment).length"
              :items="[getInstallmentActions(installment)]"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-lucide-ellipsis-vertical"
                color="neutral"
                variant="ghost"
                size="sm"
                class="absolute right-2 top-2"
                aria-label="Ações da parcela"
              />
            </UDropdownMenu>
          </div>

          <!-- Número da parcela sobreposto à faixa -->
          <div class="-mt-8 flex flex-col items-center px-4 text-center">
            <div class="rounded-full bg-default p-1 shadow-sm">
              <UAvatar
                :text="installmentCircleText(installment)"
                :icon="installmentCircleIcon(installment)"
                size="xl"
                class="font-semibold text-primary"
                :style="{ backgroundColor: 'color-mix(in srgb, var(--ui-primary) 18%, var(--ui-bg))' }"
              />
            </div>

            <h4 class="mt-2 text-sm font-semibold text-highlighted">
              {{ installmentLabel(installment) }}
            </h4>
            <p class="mt-1 text-lg font-semibold text-highlighted">
              {{ formatCurrency(installment.amount) }}
            </p>

            <p v-if="installment.status === 'partial'" class="mt-1 text-xs text-info">
              Recebido {{ formatCurrency(installment.received_amount ?? 0) }} — falta {{ formatCurrency(remainingBalance(installment)) }}
            </p>

            <div class="mt-1.5 space-y-0.5 text-xs text-muted">
              <p>{{ dueDateText(installment) }}</p>
              <p v-if="installment.payment_date" class="text-success">
                Paga em {{ formatDate(installment.payment_date) }}
              </p>
            </div>
          </div>

          <!-- Rodapé: recebimentos (accordion) e/ou ação de pagar -->
          <div v-if="installment.receipts?.length || canPayInstallment(installment)" class="mt-3 px-4 pb-4">
            <div class="border-t border-default">
              <UAccordion
                v-if="installment.receipts?.length"
                :items="receiptsAccordionItems"
                :ui="{ trigger: 'text-sm', body: 'pb-1' }"
              >
                <template #default>
                  <span>Recebimentos</span>
                </template>
                <template #body>
                  <div class="space-y-2">
                    <div
                      v-for="receipt in installment.receipts"
                      :key="receipt.id"
                      class="flex items-center justify-between gap-3 rounded-xl border border-default bg-elevated/60 px-3 py-2.5"
                    >
                      <p class="min-w-0 flex-1 truncate text-sm font-semibold text-highlighted">
                        {{ formatDate(receipt.due_date) }} · {{ paymentMethodLabel[receipt.payment_method || ''] || receipt.payment_method || '—' }}
                      </p>
                      <div class="flex shrink-0 items-center gap-3">
                        <span class="text-sm font-semibold tabular-nums text-highlighted">
                          {{ formatCurrency(receipt.amount) }}
                        </span>
                        <UTooltip v-if="canCancel" text="Desfazer este recebimento">
                          <UButton
                            icon="i-lucide-undo-2"
                            color="error"
                            variant="ghost"
                            size="sm"
                            @click="requestUndoReceipt(installment, receipt)"
                          />
                        </UTooltip>
                      </div>
                    </div>
                  </div>
                </template>
              </UAccordion>

              <div v-if="canPayInstallment(installment)" class="flex justify-center pt-3">
                <UButton
                  size="sm"
                  color="success"
                  icon="i-lucide-check"
                  class="rounded-full"
                  :label="installment.status === 'partial' ? 'Receber restante' : 'Pagar parcela'"
                  :loading="payingId === installment.id"
                  :disabled="!!payingId"
                  @click="requestPay(installment)"
                />
              </div>
            </div>
          </div>
          <div v-else class="pb-4" />
        </article>
      </div>
    </div>
  </UCard>

  <!-- Pay (full or partial) -->
  <AppConfirmModal
    :open="!!confirmingInstallment"
    title="Confirmar pagamento"
    confirm-label="Confirmar"
    confirm-color="success"
    :loading="!!payingId"
    @update:open="confirmingInstallment = null"
    @confirm="confirmPay"
  >
    <template #description>
      <div v-if="confirmingInstallment" class="space-y-3">
        <p class="text-sm text-muted">
          Saldo restante desta linha: <strong class="text-highlighted">{{ formatCurrency(remainingBalance(confirmingInstallment)) }}</strong>.
          Informe quanto está sendo recebido agora — pode ser menos que o saldo, e o restante fica pendente pra depois.
        </p>

        <UFormField label="Valor recebido agora">
          <UiCurrencyInput v-model="payAmount" prefix="R$" class="w-full" />
        </UFormField>

        <!-- Texto só para leitores de tela/testes; visualmente o carregamento é o skeleton dos campos. -->
        <span v-if="isLoadingPayOptions" class="sr-only">Carregando contas e maquininhas...</span>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <UFormField label="Conta bancária">
            <USkeleton v-if="isLoadingPayOptions" class="h-8 w-full" />
            <USelectMenu
              v-else
              v-model="payBankAccountId"
              :items="bankAccountOptions"
              value-key="value"
              placeholder="Conta bancária"
              class="w-full"
            />
          </UFormField>

          <UFormField label="Forma de pagamento">
            <USelectMenu
              v-model="payPaymentMethod"
              :items="PAYMENT_METHOD_OPTIONS"
              value-key="value"
              label-key="label"
              class="w-full"
            />
          </UFormField>
        </div>

        <UFormField v-if="showTerminalField" label="Maquininha">
          <USkeleton v-if="isLoadingPayOptions" class="h-8 w-full" />
          <USelectMenu
            v-else
            v-model="payPaymentTerminalId"
            :items="paymentTerminalOptions"
            value-key="value"
            placeholder="Selecionar maquininha"
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>

  <!-- Edit a pending line -->
  <AppConfirmModal
    :open="!!editingInstallment"
    title="Editar parcela"
    confirm-label="Salvar"
    confirm-color="primary"
    :loading="isSavingEdit"
    @update:open="editingInstallment = null"
    @confirm="confirmEdit"
  >
    <template #description>
      <div v-if="editingInstallment" class="space-y-3">
        <p class="text-sm text-muted">
          Só dá pra editar enquanto a parcela ainda não recebeu nenhum pagamento.
        </p>
        <UFormField label="Vencimento">
          <UiDatePicker v-model="editDueDate" class="w-full" />
        </UFormField>
        <UFormField label="Valor esperado">
          <UiCurrencyInput v-model="editAmount" prefix="R$" class="w-full" />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>

  <!-- Delete a line (any status) — reason always required -->
  <AppConfirmModal
    :open="!!deletingInstallment"
    title="Excluir parcela"
    confirm-label="Excluir parcela"
    confirm-color="error"
    :loading="isDeletingInstallment"
    :confirm-disabled="!deletionReasonValid"
    @update:open="(v) => { if (!v && !isDeletingInstallment) { deletingInstallment = null; deletionReason = '' } }"
    @confirm="confirmDelete"
  >
    <template #description>
      <div v-if="deletingInstallment" class="space-y-3">
        <p class="text-sm text-muted">
          <template v-if="deletingInstallment.status === 'paid' || deletingInstallment.status === 'partial'">
            Isso reverte o(s) recebimento(s) ligados a esta parcela (o valor volta pro saldo da conta bancária) e remove a linha do plano de pagamento.
          </template>
          <template v-else>
            Remove esta linha do plano de pagamento.
          </template>
          Não pode ser desfeito.
        </p>
        <UFormField label="Motivo da exclusão" required>
          <UTextarea v-model="deletionReason" class="w-full" :rows="2" />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>

  <!-- Undo a specific receipt -->
  <AppConfirmModal
    :open="!!undoingReceipt"
    title="Cancelar recebimento"
    confirm-label="Cancelar recebimento"
    confirm-color="error"
    :loading="isUndoingReceipt"
    @update:open="undoingReceipt = null"
    @confirm="confirmUndoReceipt"
  >
    <template #description>
      <p v-if="undoingReceipt" class="text-sm text-muted">
        Desfaz o recebimento de <strong class="text-highlighted">{{ formatCurrency(undoingReceipt.receipt.amount) }}</strong> e devolve o valor pro saldo da conta bancária. Os outros recebimentos desta OS não são afetados.
      </p>
    </template>
  </AppConfirmModal>
</template>
