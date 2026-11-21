<script setup lang="ts">
import { formatPaymentDate } from '~/utils/payment-date'
import { formatPaymentMethodLabel } from '~/utils/report-debtors'
import {
  commissionBaseLabel,
  commissionFormula,
  commissionStatusColor,
  commissionStatusLabel,
  commissionTypeLabel,
  orderStatusBadgeColor,
  orderStatusBadgeLabel,
  paymentStatusBadgeColor,
  paymentStatusBadgeLabel
} from '~/utils/commission-display'

export interface CommissionCalculationBreakdownItem {
  itemKey: string
  itemName: string
  quantity: number
  unitPrice: number
  saleAmount: number
  costAmount: number
  profitAmount: number
  commissionAmount: number
  commissionType: string | null
  commissionBase: string | null
  commissionPercentage: number | null
  isCurrentRecord: boolean
}

export interface CommissionDetailData {
  id: string
  amount: number
  status: string
  referenceDate: string | null
  paymentDate: string | null
  description: string | null
  employee: {
    id: string | null
    name: string
    role: string | null
    commissionType: string | null
    commissionBase: string | null
    commissionValue: number | null
  }
  order: {
    id: string | null
    number: string | null
    status: string | null
    paymentStatus: string | null
    entryDate: string | null
    completionDate: string | null
    totalAmount: number
    discount: number
    paymentMethod: string | null
    clientName: string | null
    clientPhone: string | null
    clientEmail: string | null
    vehicleLabel: string | null
    reportedDefect: string | null
    diagnosis: string | null
    commissionReleaseMode: string | null
    responsibleNames: string[]
  }
  calculation: {
    source: 'order_items' | 'record_fields'
    note: string | null
    itemName: string | null
    itemAmount: number
    itemCost: number
    profitAmount: number
    baseAmount: number
    commissionType: string | null
    commissionBase: string | null
    commissionPercentage: number | null
    breakdown: CommissionCalculationBreakdownItem[]
    employeeOrderTotal: number
    orderCommissionTotal: number
  }
  relatedCommissions: Array<{
    id: string
    employeeId: string | null
    employeeName: string
    itemName: string
    amount: number
    status: string
    referenceDate: string | null
    paymentDate: string | null
    isCurrent: boolean
  }>
}

const props = withDefaults(defineProps<{
  open: boolean
  loading: boolean
  data: CommissionDetailData | null
  error?: boolean
  canUpdate?: boolean
  canDelete?: boolean
  actionLoading?: boolean
}>(), { error: false, canUpdate: false, canDelete: false, actionLoading: false })

defineEmits<{
  'update:open': [value: boolean]
  'pay': [id: string]
  'delete': [id: string]
  'open-detail': [id: string]
  'retry': []
}>()

function formatCurrency(value: number | string) {
  return parseFloat(String(value || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(value: string | null) {
  if (!value) return '—'
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return '—'
  return `${day}/${month}/${year}`
}

function getInitials(name: string) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '?').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

// Fórmula em uma linha, montada só com dados já devolvidos pela API (tipo/base/percentual do cálculo aplicado).
const formulaLine = computed(() => {
  const data = props.data
  if (!data) return null
  const calc = data.calculation
  const current = calc.breakdown.find(item => item.isCurrentRecord)
  return commissionFormula({
    type: calc.commissionType,
    base: calc.commissionBase,
    percentage: calc.commissionPercentage,
    baseAmount: calc.baseAmount,
    amount: data.amount,
    quantity: current?.quantity ?? null,
    itemCommissionAmount: current?.commissionAmount ?? null
  })
})

const relatedTotals = computed(() => {
  const related = props.data?.relatedCommissions ?? []
  const sum = (status: string) => related
    .filter(item => item.status === status)
    .reduce((acc, item) => acc + (Number(item.amount) || 0), 0)
  return { paid: sum('paid'), pending: sum('pending') }
})

const showOrderNotes = ref(false)
watch(() => props.data?.id, () => {
  showOrderNotes.value = false
})

const hasOrderNotes = computed(() => !!(props.data?.order.reportedDefect || props.data?.order.diagnosis))
const showFooter = computed(() => !!props.data && !props.loading && !props.error
  && ((props.canUpdate && props.data.status === 'pending') || props.canDelete))
</script>

<template>
  <USlideover
    :open="props.open"
    side="right"
    :ui="{ content: 'max-w-3xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #header>
      <div class="flex w-full items-center justify-between gap-3">
        <div v-if="props.loading" class="flex items-center gap-3">
          <USkeleton class="h-10 w-10 rounded-full shrink-0" />
          <div class="space-y-1.5">
            <USkeleton class="h-5 w-44" />
            <USkeleton class="h-3.5 w-28" />
          </div>
        </div>
        <div v-else-if="props.data" class="flex items-center gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-sm font-bold text-white shadow-sm">
            {{ getInitials(props.data.employee.name) }}
          </div>
          <div>
            <h2 class="text-base font-bold leading-tight text-highlighted">
              {{ props.data.employee.name }}
            </h2>
            <p class="mt-0.5 text-xs text-muted">
              {{ props.data.order.number ? `#${props.data.order.number}` : 'Comissão sem OS vinculada' }}
            </p>
          </div>
        </div>
        <h2 v-else class="text-base font-bold text-highlighted">
          Detalhe da comissão
        </h2>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          class="shrink-0"
          aria-label="Fechar"
          @click="$emit('update:open', false)"
        />
      </div>
    </template>

    <template #body>
      <div v-if="props.loading" class="space-y-4 p-4">
        <USkeleton class="h-32 rounded-xl" />
        <USkeleton class="h-44 rounded-xl" />
        <USkeleton class="h-64 rounded-xl" />
        <USkeleton class="h-40 rounded-xl" />
      </div>

      <div v-else-if="props.error || !props.data" class="flex flex-col items-center gap-3 p-8 text-center">
        <UIcon name="i-lucide-triangle-alert" class="size-8 text-error" />
        <p class="text-sm font-medium text-highlighted">
          Não foi possível carregar os detalhes da comissão.
        </p>
        <p class="text-xs text-muted">
          Verifique sua conexão e tente novamente. Se o problema continuar, a comissão pode ter sido excluída.
        </p>
        <UButton
          label="Tentar novamente"
          icon="i-lucide-refresh-cw"
          color="neutral"
          variant="outline"
          size="sm"
          @click="$emit('retry')"
        />
      </div>

      <div v-else class="space-y-4 p-4">
        <!-- Resumo principal -->
        <div class="rounded-xl border border-default bg-gradient-to-b from-success/10 to-default p-4">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p class="text-xs text-muted">
                Valor da comissão
              </p>
              <p class="text-2xl font-bold leading-tight text-highlighted">
                {{ formatCurrency(props.data.amount) }}
              </p>
            </div>
            <div class="flex flex-col items-end gap-1">
              <UBadge
                :color="commissionStatusColor(props.data.status)"
                variant="subtle"
                :label="commissionStatusLabel(props.data.status)"
              />
              <p class="text-xs text-muted">
                Pagamento: <span class="font-medium text-highlighted">{{ formatPaymentDate(props.data.paymentDate) }}</span>
              </p>
              <p class="text-xs text-muted">
                Referência: <span class="font-medium text-highlighted">{{ formatDate(props.data.referenceDate) }}</span>
              </p>
            </div>
          </div>
          <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-default pt-2 text-xs text-muted">
            <span>Total do funcionário na OS: <span class="font-medium text-highlighted">{{ formatCurrency(props.data.calculation.employeeOrderTotal) }}</span></span>
            <span>Comissão total da OS: <span class="font-medium text-highlighted">{{ formatCurrency(props.data.calculation.orderCommissionTotal) }}</span></span>
            <UBadge
              v-if="props.data.order.commissionReleaseMode === 'full'"
              color="primary"
              variant="soft"
              size="xs"
              label="Liberada integralmente"
            />
          </div>
        </div>

        <UCard :ui="{ body: 'p-4' }">
          <div class="mb-3 flex items-center gap-2">
            <UIcon name="i-lucide-badge-percent" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Detalhes da comissão
            </p>
          </div>

          <div class="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div>
              <p class="text-xs text-muted">
                Item desta linha
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.calculation.itemName || '—' }}
              </p>
            </div>
            <div v-if="props.data.employee.role">
              <p class="text-xs text-muted">
                Cargo
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.employee.role }}
              </p>
            </div>
            <div v-if="props.data.description" class="sm:col-span-2">
              <p class="text-xs text-muted">
                Descrição
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.description }}
              </p>
            </div>
          </div>

          <div class="mt-4 rounded-lg bg-elevated/40 p-3">
            <p class="text-xs font-semibold text-highlighted">
              Regra atual do funcionário
            </p>
            <div class="mt-2 grid grid-cols-3 gap-3 text-sm">
              <div>
                <p class="text-xs text-muted">
                  Tipo
                </p>
                <p class="font-medium text-highlighted">
                  {{ commissionTypeLabel(props.data.employee.commissionType) }}
                </p>
              </div>
              <div>
                <p class="text-xs text-muted">
                  Base
                </p>
                <p class="font-medium text-highlighted">
                  {{ commissionBaseLabel(props.data.employee.commissionBase) }}
                </p>
              </div>
              <div>
                <p class="text-xs text-muted">
                  Valor
                </p>
                <p class="font-medium text-highlighted">
                  {{ props.data.employee.commissionType === 'percentage'
                    ? `${props.data.employee.commissionValue ?? 0}%`
                    : formatCurrency(props.data.employee.commissionValue ?? 0) }}
                </p>
              </div>
            </div>
            <p class="mt-2 text-xs text-muted">
              Esta é a configuração vigente hoje e pode diferir da usada neste registro. A regra aplicada está no bloco "Cálculo" abaixo.
            </p>
          </div>
        </UCard>

        <UCard :ui="{ body: 'p-4' }">
          <div class="mb-3 flex items-center gap-2">
            <UIcon name="i-lucide-file-text" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Ordem de serviço
            </p>
          </div>

          <div class="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div class="flex items-center justify-between gap-3 sm:col-span-2">
              <span class="text-muted">OS</span>
              <div class="flex items-center gap-2">
                <UBadge
                  v-if="props.data.order.status"
                  :color="orderStatusBadgeColor(props.data.order.status)"
                  variant="subtle"
                  :label="orderStatusBadgeLabel(props.data.order.status)"
                  size="xs"
                />
                <UBadge
                  v-if="props.data.order.paymentStatus"
                  :color="paymentStatusBadgeColor(props.data.order.paymentStatus)"
                  variant="soft"
                  :label="paymentStatusBadgeLabel(props.data.order.paymentStatus)"
                  size="xs"
                />
                <span class="font-mono font-medium text-highlighted">
                  {{ props.data.order.number ? `#${props.data.order.number}` : '—' }}
                </span>
              </div>
            </div>
            <div>
              <p class="text-xs text-muted">
                Cliente
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.order.clientName || '—' }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Telefone
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.order.clientPhone || '—' }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Veículo
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.order.vehicleLabel || '—' }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Forma de pagamento
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.order.paymentMethod ? formatPaymentMethodLabel(props.data.order.paymentMethod) : '—' }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Entrada
              </p>
              <p class="font-medium text-highlighted">
                {{ formatDate(props.data.order.entryDate) }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Conclusão
              </p>
              <p class="font-medium text-highlighted">
                {{ formatDate(props.data.order.completionDate) }}
              </p>
            </div>
            <div>
              <p class="text-xs text-muted">
                Total da OS
              </p>
              <p class="font-medium text-highlighted">
                {{ formatCurrency(props.data.order.totalAmount) }}
              </p>
            </div>
            <div v-if="props.data.order.responsibleNames.length">
              <p class="text-xs text-muted">
                Responsáveis
              </p>
              <p class="font-medium text-highlighted">
                {{ props.data.order.responsibleNames.join(', ') }}
              </p>
            </div>
          </div>

          <div v-if="hasOrderNotes" class="mt-3">
            <UButton
              :label="showOrderNotes ? 'Ver menos' : 'Ver mais (defeito e diagnóstico)'"
              :icon="showOrderNotes ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              color="neutral"
              variant="link"
              size="xs"
              class="px-0"
              @click="showOrderNotes = !showOrderNotes"
            />
            <div v-if="showOrderNotes" class="mt-2 space-y-3 text-sm">
              <div v-if="props.data.order.reportedDefect">
                <p class="text-xs text-muted">
                  Defeito relatado
                </p>
                <p class="font-medium text-highlighted">
                  {{ props.data.order.reportedDefect }}
                </p>
              </div>
              <div v-if="props.data.order.diagnosis">
                <p class="text-xs text-muted">
                  Diagnóstico
                </p>
                <p class="font-medium text-highlighted">
                  {{ props.data.order.diagnosis }}
                </p>
              </div>
            </div>
          </div>

          <div v-if="props.data.order.id" class="mt-4 flex justify-end">
            <UButton
              label="Abrir OS"
              icon="i-lucide-external-link"
              color="neutral"
              variant="outline"
              size="sm"
              :to="`/app/service-orders?id=${props.data.order.id}`"
              target="_blank"
            />
          </div>
        </UCard>

        <UCard :ui="{ body: 'p-4' }">
          <div class="mb-3 flex items-center gap-2">
            <UIcon name="i-lucide-calculator" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Cálculo
            </p>
          </div>

          <div class="rounded-xl border border-default bg-elevated/40 p-3 text-sm">
            <p v-if="formulaLine" class="font-semibold text-highlighted">
              {{ formulaLine.formula }}
            </p>
            <p v-if="formulaLine?.registeredLine" class="text-xs text-muted">
              {{ formulaLine.registeredLine }}
            </p>
            <p v-if="props.data.calculation.note" class="text-xs text-muted" :class="{ 'mt-1': formulaLine }">
              {{ props.data.calculation.note }}
            </p>
          </div>

          <div class="mt-4 space-y-3">
            <div
              v-for="item in props.data.calculation.breakdown"
              :key="item.itemKey"
              class="rounded-xl border p-3"
              :class="item.isCurrentRecord ? 'border-primary/40 bg-primary/5' : 'border-default bg-elevated/20'"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <p class="truncate text-sm font-semibold text-highlighted">
                      {{ item.itemName }}
                    </p>
                    <UBadge
                      v-if="item.isCurrentRecord"
                      color="primary"
                      variant="subtle"
                      label="Linha atual"
                      size="xs"
                    />
                  </div>
                  <p class="mt-1 text-xs text-muted">
                    {{ item.quantity }} un • {{ commissionTypeLabel(item.commissionType) }} • {{ commissionBaseLabel(item.commissionBase) }}
                    <span v-if="item.commissionType === 'percentage' && item.commissionPercentage !== null">• {{ item.commissionPercentage }}%</span>
                  </p>
                </div>
                <p class="text-sm font-bold text-success">
                  {{ formatCurrency(item.commissionAmount) }}
                </p>
              </div>

              <div class="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div>
                  <p class="text-xs text-muted">
                    Unitário
                  </p>
                  <p class="font-medium text-highlighted">
                    {{ formatCurrency(item.unitPrice) }}
                  </p>
                </div>
                <div>
                  <p class="text-xs text-muted">
                    Faturamento
                  </p>
                  <p class="font-medium text-highlighted">
                    {{ formatCurrency(item.saleAmount) }}
                  </p>
                </div>
                <div>
                  <p class="text-xs text-muted">
                    Custo
                  </p>
                  <p class="font-medium text-highlighted">
                    {{ formatCurrency(item.costAmount) }}
                  </p>
                </div>
                <div>
                  <p class="text-xs text-muted">
                    Lucro
                  </p>
                  <p class="font-medium text-highlighted">
                    {{ formatCurrency(item.profitAmount) }}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </UCard>

        <UCard :ui="{ body: 'p-0 sm:p-2' }">
          <div class="flex flex-wrap items-center gap-2 border-b border-default px-4 py-3">
            <UIcon name="i-lucide-history" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Comissões da OS
            </p>
            <UBadge
              :label="String(props.data.relatedCommissions.length)"
              color="neutral"
              variant="subtle"
              size="xs"
            />
            <div class="ml-auto flex items-center gap-3 text-xs text-muted">
              <span>Pago: <span class="font-semibold text-success">{{ formatCurrency(relatedTotals.paid) }}</span></span>
              <span>Pendente: <span class="font-semibold text-warning">{{ formatCurrency(relatedTotals.pending) }}</span></span>
            </div>
          </div>

          <div class="divide-y divide-default/70">
            <component
              :is="item.isCurrent ? 'div' : 'button'"
              v-for="item in props.data.relatedCommissions"
              :key="item.id"
              :type="item.isCurrent ? undefined : 'button'"
              class="block w-full px-4 py-3 text-left text-sm"
              :class="item.isCurrent ? '' : 'cursor-pointer transition-colors hover:bg-elevated/50'"
              @click="!item.isCurrent && $emit('open-detail', item.id)"
            >
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <p class="font-semibold text-highlighted">
                      {{ item.employeeName }}
                    </p>
                    <UBadge
                      :color="commissionStatusColor(item.status)"
                      variant="subtle"
                      :label="commissionStatusLabel(item.status)"
                      size="xs"
                    />
                    <UBadge
                      v-if="item.isCurrent"
                      color="primary"
                      variant="soft"
                      label="Atual"
                      size="xs"
                    />
                  </div>
                  <p class="mt-1 text-xs text-muted">
                    {{ item.itemName }} • Ref. {{ formatDate(item.referenceDate) }} • Pagamento {{ formatPaymentDate(item.paymentDate) }}
                  </p>
                </div>
                <p class="font-bold text-highlighted">
                  {{ formatCurrency(item.amount) }}
                </p>
              </div>
            </component>
          </div>
        </UCard>
      </div>
    </template>

    <template v-if="showFooter" #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          v-if="props.canDelete"
          label="Excluir"
          icon="i-lucide-trash-2"
          color="error"
          variant="outline"
          :disabled="props.actionLoading"
          @click="$emit('delete', props.data!.id)"
        />
        <UButton
          v-if="props.canUpdate && props.data!.status === 'pending'"
          label="Marcar como paga"
          icon="i-lucide-circle-check"
          color="success"
          :loading="props.actionLoading"
          @click="$emit('pay', props.data!.id)"
        />
      </div>
    </template>
  </USlideover>
</template>
