<script setup lang="ts">
import { formatCurrency } from '~/utils/service-orders'
import { buildRegenerateBody, paidCommissionIdsToReverse } from '~/utils/commission-regenerate'
import type { ServiceOrderCommission } from '~/types/service-orders'

type RecalcEmployee = {
  employeeId: string
  employeeName: string | null
  currentAmount: number
  newAmount: number
  paidAmount: number
  recalculable: boolean
  hasPaid?: boolean
  notRecalculableReason: 'paid' | null
  recordsToRemove: Array<{ id: string, amount: number, status: string }>
  zeroCommission: boolean
}

type RecalcDiff = {
  employees: RecalcEmployee[]
  totalCurrent: number
  totalNew: number
  warnings: string[]
}

const REASON_MAX = 500

const props = defineProps<{
  open: boolean
  orderId: string
  /** Data de entrada da OS (YYYY-MM-DD): valor inicial e limite inferior da data de regeração. */
  entryDate?: string | null
  /** Quando informado, recalcula só este funcionário (ação por linha). */
  employeeId?: string | null
  /** 'regenerate' = "estornar e regerar": campo de data (referenceDate); comissão paga é estornada (com o motivo) antes de regerar. */
  mode?: 'recalculate' | 'regenerate'
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'done': []
}>()

const toast = useToast()

const diff = ref<RecalcDiff | null>(null)
const loadingPreview = ref(false)
const submitting = ref(false)
const errorMessage = ref<string | null>(null)
const reason = ref('')
const referenceDate = ref('')

const isRegenerate = computed(() => props.mode === 'regenerate')
const entry = computed(() => (props.entryDate ?? '').slice(0, 10))

/** +3 meses de calendário, com fim de mês ajustado (mesma regra do servidor). */
const maxReferenceDate = computed(() => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(entry.value)
  if (!m) return undefined
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const limitMonth = new Date(Date.UTC(y, mo - 1 + 3, 1))
  const lastDay = new Date(Date.UTC(limitMonth.getUTCFullYear(), limitMonth.getUTCMonth() + 1, 0)).getUTCDate()
  return `${limitMonth.getUTCFullYear()}-${String(limitMonth.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`
})

const reasonValid = computed(() => {
  const len = reason.value.trim().length
  return len > 0 && len <= REASON_MAX
})
const referenceDateValid = computed(() => {
  if (!isRegenerate.value) return true
  if (!referenceDate.value) return false
  if (entry.value && referenceDate.value < entry.value) return false
  if (maxReferenceDate.value && referenceDate.value > maxReferenceDate.value) return false
  return true
})
const hasRecalculable = computed(() => !!diff.value?.employees.some(e => e.recalculable))
const hasPaid = computed(() => !!diff.value?.employees.some(e => e.hasPaid || !e.recalculable))
// No modo regenerate o pago deixa de bloquear: é estornado antes.
const canProceed = computed(() => hasRecalculable.value || (isRegenerate.value && hasPaid.value))
const singlePaidBlocked = computed(() =>
  !isRegenerate.value && !!props.employeeId && !!diff.value && !diff.value.employees.some(e => e.recalculable)
)
const confirmDisabled = computed(() =>
  loadingPreview.value || !diff.value || !canProceed.value || !reasonValid.value || !referenceDateValid.value
)
const confirmLabel = computed(() => {
  if (!isRegenerate.value) return 'Recalcular'
  return hasPaid.value ? 'Estornar e regerar' : 'Regerar'
})

const PAID_TOOLTIP = 'Não será recalculado porque já está pago. Para alterar, estorne o pagamento primeiro.'

function messageFor(error: unknown, fallback: string) {
  const err = error as { statusCode?: number, status?: number, data?: { statusMessage?: string, message?: string } }
  const status = err?.statusCode ?? err?.status
  const server = err?.data?.statusMessage || err?.data?.message
  if (status === 409) return server || 'Há comissão já paga para este funcionário; ela não pode ser recalculada.'
  if (status === 400) return server || 'Dados inválidos. Confira o motivo (até 500 caracteres) e a data.'
  if (status && status >= 500) return 'Erro interno ao processar a comissão. Nada foi alterado; tente novamente.'
  return server || fallback
}

async function loadPreview() {
  loadingPreview.value = true
  errorMessage.value = null
  diff.value = null
  try {
    const res = await $fetch<{ data: RecalcDiff }>(`/api/service-orders/${props.orderId}/generate-commissions/preview`, {
      method: 'POST',
      body: props.employeeId ? { employeeId: props.employeeId } : {}
    })
    diff.value = res.data
  } catch (error: unknown) {
    errorMessage.value = messageFor(error, 'Não foi possível carregar a prévia do recálculo.')
  } finally {
    loadingPreview.value = false
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    reason.value = ''
    referenceDate.value = entry.value
    loadPreview()
  },
  { immediate: true }
)

function close() {
  if (submitting.value) return
  emit('update:open', false)
}

async function confirm() {
  if (confirmDisabled.value) return
  submitting.value = true
  errorMessage.value = null
  try {
    let reversedCount = 0
    let body: { reason: string, employeeId?: string, referenceDate?: string } = { reason: reason.value.trim() }
    if (props.employeeId) body.employeeId = props.employeeId
    if (isRegenerate.value) {
      body = buildRegenerateBody({ reason: reason.value, referenceDate: referenceDate.value, employeeId: props.employeeId })
      // Estorna antes (com o motivo) cada comissão paga do escopo; falha interrompe sem regerar.
      const order = await $fetch<{ data: { commissions?: ServiceOrderCommission[] } }>(`/api/service-orders/${props.orderId}`)
      const paidIds = paidCommissionIdsToReverse(order.data?.commissions, props.employeeId)
      for (const id of paidIds) {
        try {
          await $fetch(`/api/reports/commissions/${id}`, { method: 'DELETE', body: { reason: body.reason } })
        } catch (error: unknown) {
          errorMessage.value = `${messageFor(error, 'Falha ao estornar o pagamento da comissão.')} Nada foi regerado.`
            + (paidIds.indexOf(id) > 0 ? ` ${paidIds.indexOf(id)} estorno(s) já concluído(s); confira a OS.` : '')
          return
        }
        reversedCount++
      }
    }
    try {
      await $fetch(`/api/service-orders/${props.orderId}/generate-commissions`, { method: 'POST', body })
    } catch (error: unknown) {
      if (reversedCount > 0) {
        errorMessage.value = `${reversedCount} estorno(s) já foram feitos, mas a comissão não foi regerada. ${messageFor(error, 'Falha ao regerar a comissão.')} Confira a OS e use "Regerar" novamente.`
        emit('done')
        return
      }
      throw error
    }
    toast.add({
      title: isRegenerate.value ? 'Comissão estornada e regerada com sucesso' : 'Comissão recalculada com sucesso',
      color: 'success'
    })
    emit('update:open', false)
    emit('done')
  } catch (error: unknown) {
    errorMessage.value = messageFor(error, 'Erro ao recalcular comissão. Tente novamente.')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    :title="isRegenerate ? 'Estornar e regerar comissão' : 'Recalcular comissão'"
    :ui="{ overlay: 'z-30', content: 'z-40' }"
    @update:open="(value: boolean) => !value && close()"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-muted">
          Confira a diferença entre o valor atual e o novo valor antes de confirmar.
          <template v-if="isRegenerate">
            Comissões já pagas serão estornadas (com o motivo informado) antes de gerar a nova comissão pendente.
          </template>
          <template v-else>
            Registros já pagos não são recalculados.
          </template>
        </p>

        <div v-if="loadingPreview" class="flex items-center gap-2 text-sm text-muted">
          <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
          Calculando prévia...
        </div>

        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          :description="errorMessage"
        />

        <div v-if="diff" class="space-y-2">
          <div
            v-for="emp in diff.employees"
            :key="emp.employeeId"
            class="rounded-xl border border-default p-3 text-sm"
            :class="emp.recalculable || isRegenerate ? 'bg-default' : 'bg-elevated/60 opacity-70'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-medium text-highlighted">{{ emp.employeeName ?? 'Funcionário' }}</span>
              <UTooltip v-if="!emp.recalculable && !isRegenerate" :text="PAID_TOOLTIP" :ui="{ content: 'h-auto max-w-64 py-1.5', text: 'whitespace-normal' }">
                <UBadge
                  color="neutral"
                  variant="subtle"
                  leading-icon="i-lucide-lock"
                  label="Já pago"
                />
              </UTooltip>
            </div>
            <div class="mt-1 flex flex-wrap items-center gap-2">
              <span class="text-muted">Atual: {{ formatCurrency(emp.currentAmount) }}</span>
              <UIcon name="i-lucide-arrow-right" class="size-4 text-dimmed" />
              <span v-if="emp.recalculable || isRegenerate" class="font-medium text-highlighted">Novo: {{ formatCurrency(emp.newAmount) }}</span>
              <span v-else class="text-muted">
                Não será recalculado porque já está pago ({{ formatCurrency(emp.paidAmount) }} pago)
              </span>
            </div>
            <p v-if="!emp.recalculable && isRegenerate" class="mt-1 text-xs text-warning">
              Pago ({{ formatCurrency(emp.paidAmount) }}): será estornado antes de regerar.
            </p>
            <p v-if="emp.recalculable" class="mt-1 text-xs text-muted">
              <template v-if="emp.recordsToRemove.length">
                Registros a remover: {{ emp.recordsToRemove.length }}
                ({{ formatCurrency(emp.recordsToRemove.reduce((s, r) => s + r.amount, 0)) }})
              </template>
              <template v-else>
                Nenhum registro a remover.
              </template>
              <template v-if="emp.zeroCommission">
                — comissão zerada (sem plano vigente na data da OS).
              </template>
            </p>
          </div>
          <p v-if="!diff.employees.length" class="text-sm text-muted">
            Nenhum responsável com comissão nesta OS.
          </p>
          <p v-if="diff.employees.length" class="text-sm text-muted">
            Total: {{ formatCurrency(diff.totalCurrent) }} → {{ formatCurrency(diff.totalNew) }}
          </p>
        </div>

        <UFormField v-if="isRegenerate" label="Data de referência da regeração" required>
          <template #hint>
            <UTooltip
              text="Data de referência do novo registro de comissão. Ela NÃO altera a vigência (prazo de pagamento), que segue a regra da empresa e a conclusão da OS. Padrão: data de entrada da OS; no máximo 3 meses depois."
              :ui="{ content: 'h-auto max-w-64 py-1.5', text: 'whitespace-normal' }"
            >
              <UIcon name="i-lucide-circle-help" class="size-4 text-dimmed" />
            </UTooltip>
          </template>
          <UInput
            v-model="referenceDate"
            type="date"
            class="w-full"
            :min="entry || undefined"
            :max="maxReferenceDate"
          />
        </UFormField>

        <UFormField label="Motivo" required :hint="`${reason.length}/${REASON_MAX}`">
          <UTextarea
            v-model="reason"
            class="w-full"
            :rows="2"
            :maxlength="REASON_MAX"
            placeholder="Ex.: percentual de comissão do funcionário foi alterado"
          />
        </UFormField>

        <div class="flex justify-between gap-3 w-full">
          <UButton
            label="Cancelar"
            color="neutral"
            variant="ghost"
            :disabled="submitting"
            @click="close"
          />
          <UTooltip
            :text="singlePaidBlocked ? PAID_TOOLTIP : ''"
            :disabled="!singlePaidBlocked"
            :ui="{ content: 'h-auto max-w-64 py-1.5', text: 'whitespace-normal' }"
          >
            <UButton
              :label="confirmLabel"
              color="primary"
              :loading="submitting"
              :disabled="confirmDisabled"
              @click="confirm"
            />
          </UTooltip>
        </div>
      </div>
    </template>
  </UModal>
</template>
