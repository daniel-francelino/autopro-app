<script setup lang="ts">
import type {
  ServiceOrderCommission,
  ServiceOrderEmployee
} from '~/types/service-orders'
import { formatCurrency } from '~/utils/service-orders'
import { formatPaymentDate } from '~/utils/payment-date'
import CommissionDueDateEditor from '~/components/reports/commissions/CommissionDueDateEditor.vue'
import { ActionCode } from '~/constants/action-codes'
import { summarizeCommissionBulkResult } from '../../../../lib/utils/commission-bulk-result'

/**
 * Lista de comissões lançadas (employee_financial_records) com status e ação de pagar.
 * Fica dentro do accordion do card de cada responsável (OSResponsiblesCard); sem o cabeçalho/UCard
 * de antes. `showEmployeeName` só é usado para comissões de quem não é mais responsável da OS.
 */
const props = defineProps<{
  commissions: ServiceOrderCommission[]
  employees?: ServiceOrderEmployee[]
  showEmployeeName?: boolean
  canUpdate?: boolean
}>()

const emit = defineEmits<{ paid: [] }>()

const toast = useToast()
const workshop = useWorkshopPermissions()
// Pagar comissão move saldo bancário: exige financial.update além de orders.update (D12/V1).
const canPay = computed(() => !!props.canUpdate && workshop.can(ActionCode.FINANCIAL_UPDATE))

const employeeNameById = computed(
  () => new Map((props.employees ?? []).map(e => [e.id, e.name]))
)

function getEmployeeName(employeeId: string | null) {
  if (!employeeId) return 'Funcionário não encontrado'
  return employeeNameById.value.get(employeeId) ?? 'Funcionário não encontrado'
}

// Editar vigência: mesmo gate do "Pagar" (orders.update + financial.update; o endpoint exige financial.update);
// a lista já traz só record_type 'commission' (sem bônus); canceladas ficam de fora.
function canEditDueDate(commission: ServiceOrderCommission) {
  return canPay.value && commission.status !== 'cancelled' && commission.status !== 'cancelado'
}

function isPending(commission: ServiceOrderCommission) {
  const s = commission.status ?? ''
  return s !== 'pago' && s !== 'paid'
}

// ─── Pay single ────────────────────────────────────────────────────────────────

const confirmingId = ref<string | null>(null)
const payingId = ref<string | null>(null)

// Conta bancária que paga a comissão: abre na conta padrão (a mesma que o servidor usaria sem escolha:
// preferencial da organização, senão a 1ª ativa por nome) e pode ser trocada antes de confirmar.
type PayAccountOption = { id: string, account_name?: string | null, bank_name?: string | null }
const payAccounts = ref<PayAccountOption[]>([])
const defaultPayAccountId = ref<string | undefined>(undefined)
const selectedAccountId = ref<string | undefined>(undefined)
const accountsLoading = ref(false)
const accountsLoadFailed = ref(false)

const accountOptions = computed(() =>
  payAccounts.value.map(a => ({
    value: a.id,
    label: [a.account_name, a.bank_name].filter(Boolean).join(' — ') || 'Conta'
  }))
)

async function loadPayAccounts() {
  if (payAccounts.value.length || accountsLoading.value) return
  accountsLoading.value = true
  accountsLoadFailed.value = false
  try {
    const [list, defaultAccount] = await Promise.all([
      $fetch<{ items: PayAccountOption[] }>('/api/bank-accounts', { query: { is_active: 'true', page_size: 100 } }),
      $fetch<{ data?: PayAccountOption }>('/api/financial/commission-pay-account').catch(() => null)
    ])
    payAccounts.value = list.items ?? []
    const defaultId = defaultAccount?.data?.id
    defaultPayAccountId.value = defaultId && payAccounts.value.some(a => a.id === defaultId)
      ? defaultId
      : payAccounts.value[0]?.id
    // Só preenche se o usuário ainda não escolheu outra enquanto carregava.
    if (!selectedAccountId.value) selectedAccountId.value = defaultPayAccountId.value
  } catch {
    accountsLoadFailed.value = true
  } finally {
    accountsLoading.value = false
  }
}

function requestPay(id: string) {
  confirmingId.value = id
  selectedAccountId.value = defaultPayAccountId.value
  void loadPayAccounts()
}

async function confirmPaySingle() {
  if (!confirmingId.value) return
  const id = confirmingId.value
  const accountId = selectedAccountId.value
  if (!accountId) return
  payingId.value = id
  confirmingId.value = null

  try {
    const res = await $fetch<{ data?: unknown }>('/api/financial/pay-commissions-bulk', withOrigin('os_detail', {
      method: 'POST',
      body: { registroIds: [id], contaBancariaId: accountId }
    }))
    const summary = summarizeCommissionBulkResult('pay', res?.data, [id])
    if (summary.severity === 'success') {
      toast.add({ title: 'Comissão paga com sucesso', color: 'success' })
    } else {
      const row = summary.failedRows[0] ?? summary.ineligibleRows[0]
      toast.add({
        title: summary.hasCritical ? 'Possível inconsistência financeira' : 'Comissão não foi paga',
        description: row?.text ?? 'Não foi possível confirmar o pagamento. Atualize a página e confira.',
        color: summary.hasCritical ? 'error' : 'warning'
      })
    }
    emit('paid')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao pagar comissão',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    payingId.value = null
  }
}
</script>

<template>
  <div class="space-y-2">
    <div
      v-for="commission in commissions"
      :key="commission.id"
      class="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5"
      :class="
        !isPending(commission)
          ? 'border-success/30 bg-success/5'
          : 'border-default bg-elevated/60'
      "
    >
      <!-- Info -->
      <div class="min-w-0 flex-1">
        <p
          v-if="showEmployeeName"
          class="truncate text-sm font-semibold text-highlighted"
        >
          {{ getEmployeeName(commission.employee_id) }}
        </p>
        <p
          v-if="commission.description"
          class="truncate text-sm"
          :class="showEmployeeName ? 'text-xs text-muted' : 'font-semibold text-highlighted'"
        >
          {{ commission.description }}
        </p>
        <CommissionDueDateEditor
          v-if="commission.due_date || canEditDueDate(commission)"
          :commission-id="commission.id"
          :due-date="commission.due_date"
          :reference-date="commission.reference_date"
          :can-edit="canEditDueDate(commission)"
          origin="os_detail"
          @saved="emit('paid')"
        />
        <p v-if="commission.payment_date" class="text-xs text-muted">
          Pago em: {{ formatPaymentDate(commission.payment_date) }}
        </p>
      </div>

      <!-- Status + valor + ação -->
      <div class="flex shrink-0 items-center gap-3">
        <UBadge
          :color="!isPending(commission) ? 'success' : 'warning'"
          :label="!isPending(commission) ? 'Pago' : 'Pendente'"
          variant="soft"
          size="sm"
        />
        <span class="text-sm font-semibold tabular-nums text-highlighted">
          {{ formatCurrency(commission.amount) }}
        </span>
        <UButton
          v-if="canPay && isPending(commission)"
          size="sm"
          color="success"
          icon="i-lucide-check"
          label="Pagar"
          class="rounded-full"
          :loading="payingId === commission.id"
          :disabled="!!payingId"
          @click="requestPay(commission.id)"
        />
      </div>
    </div>

    <!-- Confirm single pay -->
    <AppConfirmModal
      :open="!!confirmingId"
      title="Confirmar pagamento"
      confirm-label="Pagar comissão"
      confirm-color="success"
      :confirm-disabled="accountsLoading || !selectedAccountId"
      @update:open="confirmingId = null"
      @confirm="confirmPaySingle"
    >
      <template #description>
        <div class="space-y-3">
          <p class="text-sm text-muted">
            Deseja registrar o pagamento desta comissão? O valor será debitado da
            conta bancária selecionada abaixo.
          </p>
          <UFormField label="Conta bancária">
            <USkeleton v-if="accountsLoading" class="h-8 w-full" />
            <USelect
              v-else
              v-model="selectedAccountId"
              :items="accountOptions"
              value-key="value"
              label-key="label"
              placeholder="Selecione a conta"
              :loading="accountsLoading"
              :disabled="accountsLoading || !accountOptions.length"
              class="w-full"
            />
          </UFormField>
          <p v-if="accountsLoadFailed" class="text-xs text-error">
            Não foi possível carregar as contas bancárias. Feche e tente novamente.
          </p>
          <p v-else-if="!accountsLoading && !accountOptions.length" class="text-xs text-error">
            Nenhuma conta bancária ativa encontrada. Configure uma conta antes de pagar comissões.
          </p>
        </div>
      </template>
    </AppConfirmModal>
  </div>
</template>
