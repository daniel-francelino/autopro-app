<script setup lang="ts">
import type { ServiceOrderRaw, ServiceOrderDetailFull, ServiceOrderEmployee, ServiceOrderInstallment } from '~/types/service-orders'
import {
  STATUS_COLOR,
  STATUS_LABEL,
  STATUS_ICON,
  ADVANCE_STATUS_MAP,
  canEditServiceOrder,
  getNextStatus
} from '~/utils/service-orders'
import { canReceiveRemaining } from '~/utils/service-order-receivable'

const props = defineProps<{
  order: ServiceOrderRaw
  /** parcelas do detalhe: necessárias para saber se há plano e qual o saldo (D1) */
  installments?: ServiceOrderInstallment[]
  client?: ServiceOrderDetailFull['client']
  responsibleNames?: ServiceOrderDetailFull['responsibleNames']
  employees?: ServiceOrderEmployee[]
  canUpdate?: boolean
  /** receber dinheiro (parcela, entrada, extra): exige orders.pay (D4) */
  canReceive?: boolean
  canCancel?: boolean
  canDelete?: boolean
  canCreate?: boolean
  isAdvancing?: boolean
  isCancellingPayment?: boolean
  /** recarga silenciosa do detalhe em curso: bloqueia ações financeiras para evitar duplo clique */
  isRefreshing?: boolean
  /** orders.history: o botão só existe no DOM com a permissão (sem disabled/tooltip) */
  canViewHistory?: boolean
  historyOpen?: boolean
  /** Na página de detalhe não há o que fechar: o botão X some (a navegação é o "Voltar" da página). */
  hideClose?: boolean
  /** Página de detalhe: botão (só ícone) de voltar, à esquerda do título. */
  showBack?: boolean
}>()

const emit = defineEmits<{
  'close': []
  'back': []
  'pay': []
  'down-payment': []
  'extra-payment': []
  'cancel-payment': []
  'advance-status': []
  'cancel': []
  'delete': []
  'duplicate': []
  'quote': []
  'pdf': []
  'edit': []
  'toggle-history': []
}>()

const nextStatus = computed(() => getNextStatus(props.order.status))
const advanceInfo = computed(() => nextStatus.value ? ADVANCE_STATUS_MAP[props.order.status] : null)

const isCancelled = computed(() => props.order.status === 'cancelled')
const isEstimate = computed(() => props.order.status === 'estimate')

const canPay = computed(() => canReceiveRemaining({
  canUpdate: props.canUpdate,
  canReceive: props.canReceive,
  status: props.order.status,
  paymentStatus: props.order.payment_status,
  totalAmount: props.order.total_amount,
  installments: props.installments ?? [],
  isInstallment: props.order.is_installment,
  installmentCount: props.order.installment_count
}))

// Estornar pagamento exige orders.cancel (D5, V6): mesmo código do servidor.
const canCancelPayment = computed(() =>
  props.canCancel
  && (props.order.payment_status === 'paid' || props.order.payment_status === 'partial')
  && !isCancelled.value
)

const canReceiveDownPayment = computed(() =>
  props.canUpdate
  && props.canReceive
  && ['open', 'in_progress', 'waiting_for_part'].includes(props.order.status)
)

// Este recebimento é fora do plano: não faz sentido oferecê-lo quando a OS já está quitada.
const canReceiveExtraPayment = computed(() =>
  props.canUpdate
  && props.canReceive
  && props.order.status === 'completed'
  && props.order.payment_status !== 'paid'
)

const canAdvance = computed(() =>
  props.canUpdate && !!advanceInfo.value && !isCancelled.value
)

const canEdit = computed(() =>
  props.canUpdate && canEditServiceOrder(props.order.status, props.order.payment_status)
)
</script>

<template>
  <div class="relative flex w-full justify-between gap-4 p-4 pr-14 lg:px-6 lg:py-5 lg:pr-16">
    <UButton
      v-if="showBack"
      icon="i-lucide-arrow-left"
      color="neutral"
      variant="ghost"
      size="sm"
      square
      aria-label="Voltar"
      class="shrink-0 self-start"
      @click="emit('back')"
    />

    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      <p class="font-semibold uppercase tracking-[0.22em] text-primary/80">
        Detalhes da Ordem de Serviço
      </p>

      <!-- 2ª linha: número + status à esquerda, ações à direita (se não couberem, descem alinhadas à esquerda) -->
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="text-xl font-bold leading-tight text-highlighted lg:text-2xl">
            #{{ order.number ?? '—' }}
          </h1>
          <UBadge
            :color="STATUS_COLOR[order.status] ?? 'neutral'"
            :label="STATUS_LABEL[order.status] ?? order.status"
            :leading-icon="STATUS_ICON[order.status]"
            variant="subtle"
            class="px-3 py-1"
          />
        </div>

        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <!-- Receber pagamento -->
          <UButton
            v-if="canPay"
            label="Receber"
            icon="i-lucide-credit-card"
            color="success"
            size="sm"
            :disabled="isRefreshing"
            @click="emit('pay')"
          />

          <!-- Receber adiantamento -->
          <UButton
            v-if="canReceiveDownPayment"
            label="Receber adiantamento"
            icon="i-lucide-hand-coins"
            color="info"
            variant="outline"
            size="sm"
            :disabled="isRefreshing"
            @click="emit('down-payment')"
          />

          <!-- Receber valor fora do plano -->
          <UButton
            v-if="canReceiveExtraPayment"
            label="Receber valor fora do plano"
            icon="i-lucide-banknote"
            color="info"
            variant="outline"
            size="sm"
            :disabled="isRefreshing"
            @click="emit('extra-payment')"
          />

          <!-- Cancelar pagamento -->
          <UButton
            v-if="canCancelPayment"
            label="Cancelar pagamento"
            icon="i-lucide-credit-card"
            color="error"
            variant="outline"
            size="sm"
            :loading="isCancellingPayment"
            :disabled="isRefreshing"
            @click="emit('cancel-payment')"
          />

          <!-- Botão de histórico (logo à direita de "Cancelar pagamento") -->
          <UButton
            v-if="canViewHistory"
            id="os-history-toggle"
            label="Histórico"
            icon="i-lucide-history"
            color="neutral"
            :variant="historyOpen ? 'soft' : 'outline'"
            size="sm"
            aria-controls="os-history-panel"
            :aria-expanded="historyOpen ? 'true' : 'false'"
            @click="emit('toggle-history')"
          />

          <!-- Avançar status -->
          <UButton
            v-if="canAdvance && advanceInfo"
            :label="advanceInfo.label"
            :icon="advanceInfo.icon"
            :color="advanceInfo.color"
            variant="outline"
            size="sm"
            :loading="isAdvancing"
            @click="emit('advance-status')"
          />

          <USeparator
            v-if="canEdit || canCreate || (canCancel && !isCancelled) || canDelete"
            orientation="vertical"
            class="hidden h-5 xl:block"
          />

          <UButton
            v-if="canEdit"
            label="Editar"
            icon="i-lucide-pencil"
            color="info"
            variant="outline"
            size="sm"
            @click="emit('edit')"
          />

          <!-- Exportar orçamento (OS em orçamento) ou PDF da OS (mesmo da listagem) -->
          <UTooltip v-if="isEstimate" text="Exportar orçamento">
            <UButton
              icon="i-lucide-file-check-corner"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Exportar orçamento"
              @click="emit('quote')"
            />
          </UTooltip>

          <UTooltip v-if="!isEstimate" text="Exportar OS">
            <UButton
              icon="i-lucide-file-down"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Exportar OS"
              @click="emit('pdf')"
            />
          </UTooltip>

          <!-- Duplicar -->
          <UTooltip v-if="canCreate" text="Duplicar OS">
            <UButton
              icon="i-lucide-copy"
              color="neutral"
              variant="ghost"
              size="sm"
              @click="emit('duplicate')"
            />
          </UTooltip>

          <!-- Cancelar OS -->
          <UTooltip v-if="canCancel && !isCancelled" text="Cancelar OS">
            <UButton
              icon="i-lucide-ban"
              color="warning"
              variant="ghost"
              size="sm"
              @click="emit('cancel')"
            />
          </UTooltip>

          <!-- Excluir OS -->
          <UTooltip v-if="canDelete" text="Excluir OS">
            <UButton
              icon="i-lucide-trash-2"
              color="error"
              variant="ghost"
              size="sm"
              @click="emit('delete')"
            />
          </UTooltip>
        </div>
      </div>
    </div>

    <UButton
      v-if="!hideClose"
      icon="i-lucide-x"
      color="neutral"
      variant="ghost"
      size="sm"
      square
      aria-label="Fechar"
      class="absolute right-3 top-4 lg:right-4 lg:top-5"
      @click="emit('close')"
    />
  </div>
</template>
