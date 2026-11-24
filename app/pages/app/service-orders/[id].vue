<script setup lang="ts">
// Detalhe de uma OS por link (/app/service-orders/<id>): usado por quem REDIRECIONA para uma OS (relatórios,
// histórico do cliente...). Mostra o mesmo conteúdo e aplica as mesmas regras do modal da lista
// (ServiceOrdersDetailModal em formato `inline`); na lista de OS o detalhe continua abrindo no modal.
import { ActionCode } from '~/constants/action-codes'
import type { ServiceOrder, ServiceOrderRaw } from '~/types/service-orders'

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.ORDERS_READ
})
useSeoMeta({ title: 'Ordem de Serviço' })

const route = useRoute()
const router = useRouter()
const workshop = useWorkshopPermissions()

const canRead = computed(() => workshop.can(ActionCode.ORDERS_READ))
const canCreate = computed(() => workshop.can(ActionCode.ORDERS_CREATE))
const canUpdate = computed(() => workshop.can(ActionCode.ORDERS_UPDATE))
const canReceive = computed(() => workshop.can(ActionCode.ORDERS_PAY))
const canDelete = computed(() => workshop.can(ActionCode.ORDERS_DELETE))
const canCancel = computed(() => workshop.can(ActionCode.ORDERS_CANCEL))
const canDeleteInstallment = computed(() => workshop.can(ActionCode.FINANCIAL_DELETE))
const canViewHistory = computed(() => workshop.can(ActionCode.ORDERS_HISTORY))
const canIssueNfse = computed(() => workshop.can(ActionCode.SERVICE_INVOICE_CREATE))

const orderId = computed(() => String(route.params.id ?? ''))
// O componente de detalhe só tem o id; ele mesmo busca a OS completa.
const order = computed(() => ({ id: orderId.value }) as ServiceOrder)

// O detalhe carrega no navegador quando "abre": só liga depois de montar (evita buscar no servidor sem sessão)
// e religa ao trocar de OS sem sair da página.
const ready = ref(false)
onMounted(() => {
  ready.value = true
})
watch(orderId, async () => {
  ready.value = false
  await nextTick()
  ready.value = true
})

// Voltar: para a tela de origem quando a navegação veio de dentro do app; em nova aba (sem histórico), para a lista.
function goBack() {
  if (import.meta.client && window.history.state?.back) router.back()
  else void navigateTo('/app/service-orders')
}

type DetailRef = { refresh: () => void, refreshNfseCard: () => void }
const detailRef = ref<DetailRef | null>(null)

// ─── Edição ────────────────────────────────────────────────────────────────────

const showCreateModal = ref(false)
const editingOrder = ref<ServiceOrderRaw | null>(null)
const editingOrderClientLabel = ref<string | null>(null)
const editingOrderVehicleLabel = ref<string | null>(null)

watch(showCreateModal, (opened) => {
  if (!opened) {
    editingOrder.value = null
    editingOrderClientLabel.value = null
    editingOrderVehicleLabel.value = null
  }
})

function openEdit(raw: ServiceOrderRaw, clientLabel: string | null, vehicleLabel: string | null) {
  editingOrder.value = raw
  editingOrderClientLabel.value = clientLabel
  editingOrderVehicleLabel.value = vehicleLabel
  showCreateModal.value = true
}

function onOrderSaved() {
  detailRef.value?.refresh()
}

// ─── Orçamento e PDF ───────────────────────────────────────────────────────────

const showQuoteModal = ref(false)
const quoteOrderId = ref<string | null>(null)
const showPdfModal = ref(false)
const pdfOrderId = ref<string | null>(null)

watch(showQuoteModal, (opened) => {
  if (!opened) quoteOrderId.value = null
})
watch(showPdfModal, (opened) => {
  if (!opened) pdfOrderId.value = null
})

function openQuote(id: string) {
  quoteOrderId.value = id
  showQuoteModal.value = true
}

function openPdf(id: string) {
  pdfOrderId.value = id
  showPdfModal.value = true
}

// ─── NFS-e ─────────────────────────────────────────────────────────────────────

const showNfseIssueModal = ref(false)
const nfseIssueOrder = ref<ServiceOrder | null>(null)

function requestIssueNfse(_id: string, loaded?: ServiceOrder | null) {
  nfseIssueOrder.value = loaded ?? order.value
  showNfseIssueModal.value = true
}

function onNfseIssued() {
  showNfseIssueModal.value = false
  nfseIssueOrder.value = null
  detailRef.value?.refresh()
  detailRef.value?.refreshNfseCard()
}
</script>

<template>
  <UDashboardPanel :ui="{ body: 'p-0 sm:p-0 gap-0 overflow-hidden' }">
    <template #header>
      <AppPageHeader title="Ordem de Serviço">
        <template #right>
          <UButton
            label="Voltar"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            @click="goBack"
          />
        </template>
      </AppPageHeader>
    </template>

    <template #body>
      <div v-if="!canRead" class="p-6">
        <p class="text-sm text-muted">
          Você não tem permissão para visualizar ordens de serviço.
        </p>
      </div>

      <div v-else class="flex h-full min-h-0 flex-1 flex-col">
        <ServiceOrdersDetailModal
          ref="detailRef"
          inline
          :open="ready"
          :order="order"
          :can-update="canUpdate"
          :can-receive="canReceive"
          :can-cancel="canCancel"
          :can-delete="canDelete"
          :can-create="canCreate"
          :can-delete-installment="canDeleteInstallment"
          :can-view-history="canViewHistory"
          @update:open="(v: boolean) => { if (!v) goBack() }"
          @quote="openQuote"
          @pdf="openPdf"
          @completed="openPdf"
          @edit="openEdit"
          @issue-nfse="requestIssueNfse"
        />
      </div>
    </template>
  </UDashboardPanel>

  <ServiceOrdersCreateModal
    v-model:open="showCreateModal"
    :order-to-edit="editingOrder"
    :order-to-edit-client-label="editingOrderClientLabel"
    :order-to-edit-vehicle-label="editingOrderVehicleLabel"
    @created="onOrderSaved"
    @updated="onOrderSaved"
  />

  <ServiceOrdersQuoteModal
    v-model:open="showQuoteModal"
    :order-id="quoteOrderId"
  />

  <ServiceOrdersQuoteModal
    v-model:open="showPdfModal"
    :order-id="pdfOrderId"
    :quote-mode="false"
  />

  <ServiceOrdersNfseIssueModal
    v-model:open="showNfseIssueModal"
    :order="nfseIssueOrder"
    :can-create="canIssueNfse"
    @issued="onNfseIssued"
  />
</template>
