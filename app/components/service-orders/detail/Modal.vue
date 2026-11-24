<script setup lang="ts">
import { createReusableTemplate } from '@vueuse/core'
import type { ServiceOrder, ServiceOrderDetailFull, ServiceOrderRaw } from '~/types/service-orders'
import { computeServiceOrderCommissionBreakdown, isServiceOrderDeletable } from '~/utils/service-orders'
import { PLAN_LICENSES, type PlanKey } from '~/composables/usePlans'
import { getActiveOverridePlanIds } from '../../../../lib/utils/employee-commission-engine'

const props = defineProps<{
  open: boolean
  order: ServiceOrder | null
  /** Formato página (rota /app/service-orders/[id]): renderiza o mesmo conteúdo sem o invólucro de modal. */
  inline?: boolean
  canUpdate?: boolean
  /** receber dinheiro (parcela, entrada, extra): exige orders.pay (D4) */
  canReceive?: boolean
  canCancel?: boolean
  canDelete?: boolean
  canCreate?: boolean
  canDeleteInstallment?: boolean
  /** orders.history: sem a permissão nada do histórico existe no DOM nem na rede */
  canViewHistory?: boolean
}>()

const emit = defineEmits<{
  'update:open': [v: boolean]
  'updated': []
  'deleted': []
  'quote': [orderId: string]
  'pdf': [orderId: string]
  'edit': [order: ServiceOrderRaw, clientLabel: string | null, vehicleLabel: string | null]
  /** 2º argumento: dados da OS já carregados, para quem hospeda o modal de emissão não precisar buscar de novo. */
  'issue-nfse': [orderId: string, order?: ServiceOrder | null]
  'completed': [orderId: string]
}>()

// ─── Data ──────────────────────────────────────────────────────────────────────

const toast = useToast()
const detail = ref<ServiceOrderDetailFull | null>(null)
const isLoading = ref(false)

// Painel de histórico (só com canViewHistory). refreshKey faz o painel acompanhar o loadDetail.
const historyOpen = ref(false)
const historyRefreshKey = ref(0)
// Corpo do detalhe reutilizado nos dois layouts (com/sem painel) sem duplicar o markup.
const [DefineBody, ReuseBody] = createReusableTemplate()
const [DefineHeader, ReuseHeader] = createReusableTemplate()
const [DefineLayout, ReuseLayout] = createReusableTemplate()

// Recarregamento "silencioso": mantém o detalhe na tela e só escurece os cards financeiros
// enquanto os dados novos chegam (em vez de trocar o modal inteiro por skeleton).
const isRefreshing = ref(false)
let loadSeq = 0

async function loadDetail(options: { silent?: boolean } = {}) {
  if (!props.order) return
  const silent = !!options.silent && !!detail.value
  const seq = ++loadSeq
  if (silent) {
    isRefreshing.value = true
  } else {
    detail.value = null
    isLoading.value = true
  }
  try {
    const res = await $fetch<{ data: ServiceOrderDetailFull }>(`/api/service-orders/${props.order.id}`)
    if (seq !== loadSeq) return // resposta antiga: uma carga mais nova já está em curso
    detail.value = res.data
    historyRefreshKey.value++
  } catch {
    if (seq !== loadSeq) return
    toast.add({ title: 'Erro ao carregar detalhes', color: 'error' })
    // Falha numa atualização silenciosa não derruba o modal: os dados anteriores continuam visíveis.
    if (!silent) emit('update:open', false)
  } finally {
    if (seq === loadSeq) {
      isLoading.value = false
      isRefreshing.value = false
    }
  }
}

const refreshDetail = () => loadDetail({ silent: true })

// Ação que pode alterar o que a listagem mostra (pagamento, comissão, status): atualiza o detalhe
// em silêncio e avisa a página para fazer o soft-update das linhas.
function refreshDetailAndList() {
  void refreshDetail()
  emit('updated')
}

// immediate: em formato página o componente pode nascer já "aberto" (a página só liga `open` ao montar, e o
// conteúdo do painel pode montar depois disso); sem isso o watch nunca dispara e a tela fica vazia.
// Só no navegador: no servidor não há sessão para buscar a OS.
watch(
  () => props.open,
  (opened) => {
    if (opened) {
      if (import.meta.client) void loadDetail()
    } else {
      loadSeq++ // descarta respostas em voo
      detail.value = null
      isRefreshing.value = false
      historyOpen.value = false
    }
  },
  { immediate: true }
)

// PR-10: edição de OS com comissão liberada devolve commissionsStale; o aviso leva ao modal de recálculo.
const commissionsStale = ref(false)
const commissionsWarnings = ref<string[]>([])
const recalcOpen = ref(false)

function onRecalcDone() {
  commissionsStale.value = false
  refreshDetailAndList()
}

function close() {
  commissionsStale.value = false
  emit('update:open', false)
}

function requestEdit() {
  if (!detail.value) return
  const vehicle = detail.value.vehicle
  const vehicleLabel = vehicle
    ? [vehicle.brand, vehicle.model, vehicle.license_plate].filter(Boolean).join(' - ') || null
    : null
  emit('edit', detail.value.order, detail.value.client?.name ?? null, vehicleLabel)
}

function requestPdf() {
  if (!detail.value) return
  emit('pdf', detail.value.order.id)
}

function requestQuote() {
  if (!detail.value) return
  emit('quote', detail.value.order.id)
}

// ─── Advance status ────────────────────────────────────────────────────────────

const isAdvancing = ref(false)

function getNextStatus(status: string): string | null {
  if (status === 'estimate') return 'open'
  if (status === 'open') return 'in_progress'
  if (status === 'in_progress') return 'completed'
  return null
}

async function advanceStatus() {
  if (!detail.value || isAdvancing.value) return
  const nextStatus = getNextStatus(detail.value.order.status)
  if (!nextStatus) return

  isAdvancing.value = true
  const orderId = detail.value.order.id
  try {
    const res = await $fetch<{ commissionsStale?: boolean, commissionsRecalculated?: boolean, warnings?: string[] }>('/api/service-orders', {
      method: 'POST',
      body: { orderId, orderData: { status: nextStatus } }
    })
    if (res?.commissionsStale) {
      commissionsStale.value = true
      commissionsWarnings.value = res.warnings ?? []
    }
    if (res?.commissionsRecalculated) toast.add({ title: 'Comissões pendentes recalculadas', color: 'info' })
    toast.add({ title: 'Status atualizado', color: 'success' })
    if (nextStatus === 'completed') {
      // A listagem precisa recarregar também neste caminho (o 'completed' só fecha o detalhe e abre o PDF).
      emit('updated')
      emit('completed', orderId)
      return
    }
    await refreshDetail()
    emit('updated')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao atualizar status',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    isAdvancing.value = false
  }
}

// ─── Payment ───────────────────────────────────────────────────────────────────

const showPaymentModal = ref(false)

function openPaymentModal() {
  showPaymentModal.value = true
}

function onPaymentDone() {
  showPaymentModal.value = false
  refreshDetail()
  emit('updated')
}

// ─── Down payment (adiantamento) ───────────────────────────────────────────────────────

const showDownPaymentModal = ref(false)

function openDownPaymentModal() {
  showDownPaymentModal.value = true
}

function onDownPaymentReceived() {
  showDownPaymentModal.value = false
  refreshDetail()
  emit('updated')
}

// ─── Extra payment (fora do plano) ─────────────────────────────────────────────────────

const showExtraPaymentModal = ref(false)

function openExtraPaymentModal() {
  showExtraPaymentModal.value = true
}

function onExtraPaymentReceived() {
  showExtraPaymentModal.value = false
  refreshDetail()
  emit('updated')
}

// ─── Cancel payment ────────────────────────────────────────────────────────────

const isCancellingPayment = ref(false)
const showCancelPaymentModal = ref(false)

async function confirmCancelPayment() {
  if (!detail.value || isCancellingPayment.value) return
  isCancellingPayment.value = true
  try {
    await $fetch(`/api/service-orders/${detail.value.order.id}/payment`, { method: 'DELETE' })
    toast.add({ title: 'Pagamento cancelado', color: 'success' })
    showCancelPaymentModal.value = false
    await refreshDetail()
    emit('updated')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao cancelar pagamento',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    isCancellingPayment.value = false
  }
}

// ─── Cancel OS ────────────────────────────────────────────────────────────────

const isCancelling = ref(false)
const showCancelModal = ref(false)

async function confirmCancel(reason: string) {
  if (!detail.value || isCancelling.value) return
  isCancelling.value = true
  try {
    await $fetch(`/api/service-orders/${detail.value.order.id}/cancel`, { method: 'POST', body: { reason } })
    toast.add({ title: 'OS cancelada', color: 'success' })
    showCancelModal.value = false
    await refreshDetail()
    emit('updated')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao cancelar OS',
      description: err?.data?.statusMessage || 'Não foi possível cancelar.',
      color: 'error'
    })
  } finally {
    isCancelling.value = false
  }
}

// ─── Delete OS ────────────────────────────────────────────────────────────────

// Excluir é só para OS "limpa": não concluída, sem pagamento, sem parcela e sem comissão paga.
// Fora disso o botão nem aparece (o servidor recusa de qualquer forma); o caminho é cancelar.
const canDeleteOrder = computed(() => {
  const d = detail.value
  if (!props.canDelete || !d) return false
  const hasPaidCommission = (d.commissions ?? []).some(c => c.status === 'paid' || c.status === 'pago')
  return !hasPaidCommission && isServiceOrderDeletable({
    status: d.order.status,
    payment_status: d.order.payment_status,
    is_installment: (d.installments ?? []).length > 0
  })
})

const isDeleting = ref(false)
const showDeleteModal = ref(false)

async function confirmDelete(reason: string) {
  if (!detail.value || isDeleting.value) return
  isDeleting.value = true
  try {
    await $fetch(`/api/service-orders/${detail.value.order.id}`, { method: 'DELETE', body: { reason } })
    toast.add({ title: 'OS removida', color: 'success' })
    showDeleteModal.value = false
    close()
    emit('deleted')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao excluir OS',
      description: err?.data?.statusMessage || 'Não foi possível remover.',
      color: 'error'
    })
  } finally {
    isDeleting.value = false
  }
}

// ─── Duplicate ────────────────────────────────────────────────────────────────

const isDuplicating = ref(false)

async function duplicate() {
  if (!detail.value || isDuplicating.value) return
  isDuplicating.value = true
  try {
    const orig = detail.value.order
    await $fetch('/api/service-orders', {
      method: 'POST',
      body: {
        orderData: {
          client_id: orig.client_id ?? null,
          vehicle_id: orig.vehicle_id ?? null,
          master_product_id: orig.master_product_id ?? null,
          employee_responsible_id: orig.employee_responsible_id ?? null,
          responsible_employees: orig.responsible_employees ?? [],
          reported_defect: orig.reported_defect ?? null,
          diagnosis: orig.diagnosis ?? null,
          status: 'open',
          payment_status: 'pending',
          entry_date: new Date().toISOString().split('T')[0],
          items: orig.items ?? [],
          apply_taxes: orig.apply_taxes ?? false,
          // Snapshot das taxas: sem ele o servidor recalcula imposto 0 (COM-4 B4)
          selected_taxes: orig.selected_taxes ?? [],
          total_amount: orig.total_amount ?? 0,
          discount: orig.discount ?? 0,
          notes: orig.notes ?? null
        }
      }
    })
    toast.add({ title: 'OS duplicada com sucesso', color: 'success' })
    emit('updated')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao duplicar OS',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    isDuplicating.value = false
  }
}

// ─── Build ServiceOrder proxy for PaymentModal (needs ServiceOrder shape) ─────

const orderProxy = computed<ServiceOrder | null>(() => {
  if (!detail.value) return props.order
  const o = detail.value.order
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    payment_status: o.payment_status,
    is_installment: o.is_installment,
    client_id: o.client_id,
    client_name: detail.value.client?.name ?? null,
    vehicle_id: o.vehicle_id,
    vehicle_label: null,
    entry_date: o.entry_date,
    reported_defect: o.reported_defect,
    total_amount: o.total_amount,
    master_product_name: detail.value.masterProduct?.name ?? null,
    responsible_name: null,
    responsible_names: detail.value.responsibleNames.map(r => r.name).filter((n): n is string => n !== null),
    has_commissions: detail.value.commissions.length > 0,
    installments_progress: null,
    commission_release_mode: o.commission_release_mode ?? 'proportional'
  }
})

// Step 8 cutover (docs/finance/commissions-step8-engine-cutover.md §7.1).
const { rulesByEmployeeId, ensureRules } = useEmployeeCommissionRules()
// Manual commission override (docs/finance/commissions-manual-override.md) —
// without this, this card's total could disagree with
// OSResponsiblesCard.vue's own total (which does account for it) on the
// same page whenever an override is active.
const { rulesByPlanId, ensureRules: ensurePlanRules } = usePlanCommissionRules()

watch(
  () => detail.value,
  (value) => {
    if (!value) return
    const referenceDate = value.order.entry_date || new Date().toISOString().substring(0, 10)
    const responsibleEmployeeIds = (value.order.responsible_employees ?? []).map(r => r.employee_id)
    ensureRules(responsibleEmployeeIds, referenceDate)
    ensurePlanRules(getActiveOverridePlanIds(value.order.commission_manual_adjustments_log ?? []), referenceDate)
  },
  { immediate: true }
)

const estimatedCommissionAmount = computed(() => {
  if (!detail.value) return 0
  return computeServiceOrderCommissionBreakdown(detail.value.order, rulesByEmployeeId.value, rulesByPlanId.value).total
})

// ─── NFS-e ────────────────────────────────────────────────────────────────────

type NfseInfoCardRef = { refresh: () => void }
const nfseInfoCardRef = ref<NfseInfoCardRef | null>(null)

// O card de NFS-e só existe quando a empresa tem a nota fiscal configurada: plano com emissão
// de NFS-e + empresa sincronizada com o provedor fiscal (mesmo critério de Configurações > Empresa).
const workshopPlan = useWorkshopPermissions()
const planAllowsNfse = computed(() => {
  const planK = workshopPlan.planKey.value as PlanKey | null
  return !!(planK && PLAN_LICENSES[planK]?.nfseEmission)
})
const fiscalConfigured = ref(false)

async function loadFiscalConfigured() {
  if (!planAllowsNfse.value) {
    fiscalConfigured.value = false
    return
  }
  try {
    const res = await $fetch<{ is_synced?: boolean }>('/api/fiscal/company/sync-status')
    fiscalConfigured.value = res.is_synced === true
  } catch {
    fiscalConfigured.value = false
  }
}

watch(() => props.open, (isOpen) => {
  if (isOpen) loadFiscalConfigured()
}, { immediate: true })

function requestIssueNfse() {
  if (!detail.value) return
  emit('issue-nfse', detail.value.order.id, orderProxy.value)
}

function refreshNfseCard() {
  nfseInfoCardRef.value?.refresh()
}

defineExpose({ refreshNfseCard, refresh: refreshDetail })
</script>

<template>
  <!-- Cabeçalho, corpo e layout definidos uma vez e reaproveitados pelos dois formatos (modal e página). -->
  <DefineHeader>
    <!-- Loading header skeleton -->
    <div v-if="isLoading" class="flex items-center gap-4 p-4 lg:px-6 lg:py-5">
      <USkeleton class="size-8 rounded-lg" />
      <div class="space-y-1.5">
        <USkeleton class="h-5 w-32" />
        <USkeleton class="h-4 w-48" />
      </div>
    </div>

    <!-- Real header -->
    <ServiceOrdersDetailOSHeader
      v-else-if="detail"
      :order="detail.order"
      :installments="detail.installments"
      :client="detail.client"
      :responsible-names="detail.responsibleNames"
      :employees="detail.employees"
      :can-update="canUpdate"
      :can-receive="canReceive"
      :can-cancel="canCancel"
      :can-delete="canDeleteOrder"
      :can-create="canCreate"
      :is-advancing="isAdvancing"
      :is-cancelling-payment="isCancellingPayment"
      :is-refreshing="isRefreshing"
      :can-view-history="canViewHistory"
      :history-open="historyOpen"
      :hide-close="inline"
      :show-back="inline"
      @close="close"
      @pay="openPaymentModal"
      @down-payment="openDownPaymentModal"
      @extra-payment="openExtraPaymentModal"
      @cancel-payment="showCancelPaymentModal = true"
      @advance-status="advanceStatus"
      @cancel="showCancelModal = true"
      @delete="showDeleteModal = true"
      @duplicate="duplicate"
      @quote="requestQuote"
      @pdf="requestPdf"
      @edit="requestEdit"
      @toggle-history="historyOpen = !historyOpen"
      @back="emit('update:open', false)"
    />
  </DefineHeader>

  <DefineBody>
    <!-- Initial loading -->
    <div v-if="isLoading" class="space-y-4 p-6">
      <USkeleton class="h-28 w-full rounded-xl" />
      <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <USkeleton class="h-48 rounded-xl" />
        <USkeleton class="col-span-2 h-48 rounded-xl" />
      </div>
      <USkeleton class="h-40 w-full rounded-xl" />
      <USkeleton class="h-28 w-full rounded-xl" />
    </div>

    <!-- Content -->
    <div v-else-if="detail" class="space-y-6 p-4 lg:p-6">
      <!-- Cliente, veículo e dados da OS num único card -->
      <ServiceOrdersDetailOSInfoCard
        :order="detail.order"
        :client="detail.client"
        :vehicle="detail.vehicle"
        :master-product="detail.masterProduct"
      />

      <!-- Items -->
      <ServiceOrdersDetailOSItemsCard
        :order="detail.order"
        :employees="detail.employees"
      />

      <!-- Safety loading: só os blocos afetados por pagamento/comissão ficam em espera durante o refresh -->
      <div
        class="space-y-6 transition-opacity"
        :class="isRefreshing ? 'pointer-events-none opacity-50' : ''"
        :aria-busy="isRefreshing ? 'true' : 'false'"
      >
        <!-- Financial -->
        <ServiceOrdersDetailOSFinancialCard
          :order="detail.order"
          :calculated-commission-amount="estimatedCommissionAmount"
        />

        <!-- Installments -->
        <ServiceOrdersDetailOSInstallmentsCard
          :installments="detail.installments"
          :order-id="detail.order.id"
          :can-update="canUpdate"
          :can-receive="canReceive"
          :can-cancel="canCancel"
          :can-delete-installment="canDeleteInstallment"
          @changed="refreshDetailAndList"
        />
      </div>

      <!-- Aviso: comissões possivelmente desatualizadas após edição -->
      <UAlert
        v-if="commissionsStale && canUpdate"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Comissões possivelmente desatualizadas"
        :description="`A OS #${detail.order.number} tem comissão já paga que pode divergir do novo valor. Concilie manualmente (as comissões pendentes já foram recalculadas).${commissionsWarnings.length ? ' ' + commissionsWarnings.join(' ') : ''}`"
      />
      <ServiceOrdersOSCommissionsRecalcModal
        v-model:open="recalcOpen"
        :order-id="detail.order.id"
        :entry-date="detail.order.entry_date"
        @done="onRecalcDone"
      />

      <!-- Responsibles -->
      <div
        class="transition-opacity"
        :class="isRefreshing ? 'pointer-events-none opacity-50' : ''"
        :aria-busy="isRefreshing ? 'true' : 'false'"
      >
        <ServiceOrdersDetailOSResponsiblesCard
          :order-id="detail.order.id"
          :order="detail.order"
          :responsible-names="detail.responsibleNames"
          :commissions="detail.commissions"
          :employees="detail.employees"
          :can-update="canUpdate"
          @recalculated="refreshDetailAndList"
          @paid="refreshDetailAndList"
        />
      </div>

      <!-- NFS-e -->
      <ServiceOrdersNfseInfoCard
        v-if="fiscalConfigured"
        ref="nfseInfoCardRef"
        :order-id="detail.order.id"
        :order-status="detail.order.status"
        :can-create="canCreate"
        @issue-nfse="requestIssueNfse"
      />
    </div>
  </DefineBody>

  <DefineLayout>
    <template v-if="canViewHistory">
      <div class="min-w-0 flex-1 overflow-y-auto">
        <ReuseBody />
      </div>
      <ServiceOrdersDetailOSHistorySidebar
        :open="historyOpen && open"
        :order-id="open ? (order?.id ?? null) : null"
        :refresh-key="historyRefreshKey"
        @update:open="historyOpen = $event"
      />
    </template>
    <ReuseBody v-else />
  </DefineLayout>

  <UModal
    v-if="!inline"
    :open="open"
    :ui="{
      overlay: 'bg-default/90 backdrop-blur-sm',
      content: 'sm:max-h-[100dvh] max-h-[100dvh] max-w-none w-screen h-dvh rounded-none flex flex-col overflow-hidden',
      body: canViewHistory ? 'flex flex-1 min-h-0 overflow-hidden p-0' : 'flex-1 min-h-0 overflow-y-auto p-0',
      header: 'p-0 shrink-0 border-b border-default'
    }"
    @update:open="emit('update:open', $event)"
  >
    <template #header>
      <ReuseHeader />
    </template>

    <template #body>
      <ReuseLayout />
    </template>
  </UModal>

  <!-- Formato página (/app/service-orders/[id]): mesmo conteúdo e mesmas regras do modal, sem o invólucro. -->
  <div v-else class="flex min-h-0 flex-1 flex-col">
    <div class="shrink-0 border-b border-default">
      <ReuseHeader />
    </div>
    <div :class="canViewHistory ? 'flex min-h-0 flex-1 overflow-hidden' : 'min-h-0 flex-1 overflow-y-auto'">
      <ReuseLayout />
    </div>
  </div>

  <!-- Payment Modal -->
  <ServiceOrdersPaymentModal
    v-model:open="showPaymentModal"
    :order="orderProxy"
    @paid="onPaymentDone"
  />

  <!-- Down Payment (adiantamento) Modal -->
  <ServiceOrdersDownPaymentModal
    v-model:open="showDownPaymentModal"
    :order="orderProxy"
    @received="onDownPaymentReceived"
  />

  <!-- Extra Payment (fora do plano) Modal -->
  <ServiceOrdersExtraPaymentModal
    v-model:open="showExtraPaymentModal"
    :order="orderProxy"
    @received="onExtraPaymentReceived"
  />

  <!-- Cancel Payment Confirm -->
  <AppConfirmModal
    v-model:open="showCancelPaymentModal"
    title="Cancelar pagamento"
    confirm-label="Cancelar pagamento"
    confirm-color="error"
    :loading="isCancellingPayment"
    @confirm="confirmCancelPayment"
  >
    <template #description>
      <p class="text-sm text-muted">
        Tem certeza que deseja cancelar o pagamento da
        <strong class="text-highlighted">OS #{{ detail?.order.number ?? '' }}</strong>?
        Os registros financeiros relacionados serão removidos.
      </p>
    </template>
  </AppConfirmModal>

  <!-- Cancel OS Confirm -->
  <ServiceOrdersOrderReasonModal
    v-model:open="showCancelModal"
    title="Cancelar OS"
    confirm-label="Cancelar OS"
    confirm-color="warning"
    placeholder="Ex.: cliente desistiu do serviço"
    :loading="isCancelling"
    @confirm="confirmCancel"
  >
    Tem certeza que deseja cancelar a
    <strong class="text-highlighted">OS #{{ detail?.order.number ?? '' }}</strong>?
    Esta ação não pode ser desfeita.
  </ServiceOrdersOrderReasonModal>

  <!-- Delete OS Confirm -->
  <ServiceOrdersOrderReasonModal
    v-model:open="showDeleteModal"
    title="Excluir OS"
    confirm-label="Excluir OS"
    confirm-color="error"
    placeholder="Ex.: OS criada por engano"
    :loading="isDeleting"
    @confirm="confirmDelete"
  >
    Tem certeza que deseja excluir a
    <strong class="text-highlighted">OS #{{ detail?.order.number ?? '' }}</strong>?
    A exclusão é só para OS criada por engano, sem pagamento. Esta ação não pode ser desfeita.
  </ServiceOrdersOrderReasonModal>
</template>
