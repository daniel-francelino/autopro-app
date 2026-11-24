<script setup lang="ts">
import {
  debtorStatusColor,
  debtorStatusIcon,
  formatDaysOverdue,
  formatDebtorStatusLabel,
  formatOrderStatusLabel,
  formatPaymentMethodLabel,
  orderStatusColor,
  orderStatusIcon,
  paymentMethodColor,
  paymentMethodIcon
} from '~/utils/report-debtors'

export interface DebtorPendingItem {
  type: string
  id: string
  orderId?: string | null
  orderNumber?: string | null
  number: string
  installmentLabel?: string | null
  amount: number
  dueDate: string | null
  paymentMethod: string | null
  orderStatus: string | null
  daysOverdue: number
  status: string
}

export interface DebtorDetailData {
  mode: 'clients' | 'orders'
  clientId: string
  clientName: string
  phone: string | null
  email: string | null
  status: string
  daysOverdue: number
  totalOwed: number
  earliestDue: string | null
  pendingItems: DebtorPendingItem[]
  orderNumber?: string | null
  orderId?: string | null
}

const props = defineProps<{
  open: boolean
  loading: boolean
  data: DebtorDetailData | null
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function formatDate(v: string | null) {
  if (!v) return '—'
  const [year, month, day] = v.split('-')
  if (!year || !month || !day) return '—'
  return `${day}/${month}/${year}`
}

function formatPhone(phone: string | null | undefined) {
  if (!phone) return '—'
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 10) return digits.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3')
  if (digits.length === 11) return digits.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3')
  return phone
}

function getInitials(name?: string) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return (parts[0]?.charAt(0) ?? '?').toUpperCase()
  return ((parts[0]?.charAt(0) ?? '') + (parts[parts.length - 1]?.charAt(0) ?? '')).toUpperCase()
}

function formatPendingItemType(type: string) {
  return type === 'installment' ? 'Parcela' : 'OS'
}

function pendingItemTypeColor(type: string): 'neutral' | 'info' {
  return type === 'installment' ? 'info' : 'neutral'
}

function buildWhatsAppUrl(phone: string, message: string) {
  const digits = phone.replace(/\D/g, '')
  return `https://wa.me/55${digits}?text=${encodeURIComponent(message)}`
}

function whatsAppMessageFull() {
  if (!props.data) return ''
  const { clientName, pendingItems, totalOwed } = props.data
  let msg = `Olá ${clientName}! 👋\n\nIdentificamos pendências financeiras em sua conta:\n\n`
  pendingItems.forEach((item, idx) => {
    const status = item.daysOverdue > 0
      ? `⚠️ *${item.daysOverdue} dia(s) em atraso*`
      : '🟢 Dentro do prazo'
    msg += `${idx + 1}. ${item.number}\n`
    msg += `   💰 Valor: ${formatCurrency(item.amount)}\n`
    msg += `   📅 Vencimento: ${formatDate(item.dueDate)}\n`
    msg += `   ${status}\n\n`
  })
  msg += `*Total em aberto: ${formatCurrency(totalOwed)}*\n\n`
  msg += 'Por favor, regularize sua situação o mais breve possível. Estamos à disposição para esclarecer dúvidas! 😊'
  return msg
}

function whatsAppMessageSingle(item: DebtorPendingItem) {
  if (!props.data) return ''
  const { clientName } = props.data
  const status = item.daysOverdue > 0
    ? `⚠️ *${item.daysOverdue} dia(s) em atraso*`
    : '🟢 Dentro do prazo'
  let msg = `Olá ${clientName}! 👋\n\nEstamos entrando em contato referente à seguinte pendência:\n\n`
  msg += `📋 *${item.number}*\n`
  msg += `💰 Valor: *${formatCurrency(item.amount)}*\n`
  msg += `📅 Vencimento: ${formatDate(item.dueDate)}\n`
  msg += `${status}\n\n`
  msg += item.daysOverdue > 0
    ? 'Por favor, regularize este pagamento o quanto antes. '
    : 'Lembramos que o vencimento está próximo. '
  msg += 'Estamos à disposição para esclarecer dúvidas! 😊'
  return msg
}

function sendWhatsAppFull() {
  if (!props.data?.phone) return
  window.open(buildWhatsAppUrl(props.data.phone, whatsAppMessageFull()), '_blank')
}

function sendWhatsAppSingle(item: DebtorPendingItem) {
  if (!props.data?.phone) return
  window.open(buildWhatsAppUrl(props.data.phone, whatsAppMessageSingle(item)), '_blank')
}

const sortedItems = computed(() =>
  [...(props.data?.pendingItems ?? [])].sort((a, b) => {
    const overdueScore = Number(b.daysOverdue > 0) - Number(a.daysOverdue > 0)
    if (overdueScore !== 0) return overdueScore
    return String(a.dueDate || '').localeCompare(String(b.dueDate || ''))
  })
)

const overdueItemsCount = computed(() =>
  sortedItems.value.filter(item => item.daysOverdue > 0).length
)

const currentItemsCount = computed(() =>
  sortedItems.value.filter(item => item.daysOverdue <= 0).length
)

const headerSubtitle = computed(() => {
  if (!props.data) return ''
  if (props.data.mode === 'orders') {
    return `${props.data.clientName} • ${props.data.pendingItems.length} pendência${props.data.pendingItems.length !== 1 ? 's' : ''}`
  }
  return `${props.data.pendingItems.length} pendência${props.data.pendingItems.length !== 1 ? 's' : ''} • ${overdueItemsCount.value} em atraso`
})
</script>

<template>
  <USlideover
    :open="open"
    side="right"
    :ui="{ content: 'max-w-2xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #header>
      <div class="flex items-center justify-between gap-3 w-full">
        <div v-if="loading" class="flex items-center gap-3">
          <USkeleton class="h-10 w-10 rounded-full shrink-0" />
          <div class="space-y-1.5">
            <USkeleton class="h-5 w-40" />
            <USkeleton class="h-3.5 w-24" />
          </div>
        </div>
        <div v-else-if="data" class="flex items-center gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-sm font-bold text-white shadow-sm">
            {{ getInitials(data.clientName) }}
          </div>
          <div>
            <h2 class="text-base font-bold leading-tight text-highlighted">
              {{ data.mode === 'orders' && data.orderNumber ? `#${data.orderNumber}` : data.clientName }}
            </h2>
            <p class="mt-0.5 text-xs text-muted">
              {{ headerSubtitle }}
            </p>
          </div>
        </div>
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          class="shrink-0"
          @click="$emit('update:open', false)"
        />
      </div>
    </template>

    <template #body>
      <div v-if="loading" class="space-y-4 px-4 py-6">
        <USkeleton class="h-28 w-full rounded-xl" />
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <USkeleton class="h-24 w-full rounded-xl" />
          <USkeleton class="h-24 w-full rounded-xl" />
          <USkeleton class="h-24 w-full rounded-xl" />
          <USkeleton class="h-24 w-full rounded-xl" />
        </div>
        <USkeleton
          v-for="index in 4"
          :key="index"
          class="h-28 w-full rounded-xl"
        />
      </div>

      <div v-else-if="data" class="space-y-4 p-4">
        <UCard :ui="{ body: 'p-4' }">
          <div class="mb-3 flex items-center gap-2">
            <UIcon name="i-lucide-contact" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Informações
            </p>
          </div>
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-2 text-sm">
                <UIcon :name="debtorStatusIcon(data.status)" class="size-4 text-muted" />
                <span class="text-muted">Status</span>
              </div>
              <UBadge
                :color="debtorStatusColor(data.status)"
                variant="subtle"
                :label="formatDebtorStatusLabel(data.status)"
                :leading-icon="debtorStatusIcon(data.status)"
                size="sm"
                class="px-2.5 py-1"
              />
            </div>
            <div v-if="data.mode === 'orders' && data.orderNumber" class="flex items-center justify-between gap-3 text-sm">
              <div class="flex items-center gap-2">
                <UIcon name="i-lucide-file-text" class="size-4 text-primary" />
                <span class="text-muted">OS</span>
              </div>
              <span class="font-medium text-highlighted">#{{ data.orderNumber }}</span>
            </div>
            <div v-if="data.mode === 'orders'" class="flex items-center justify-between gap-3 text-sm">
              <div class="flex items-center gap-2">
                <UIcon name="i-lucide-user-round" class="size-4 text-primary" />
                <span class="text-muted">Cliente</span>
              </div>
              <span class="font-medium text-highlighted">{{ data.clientName }}</span>
            </div>
            <div class="flex items-center justify-between gap-3 text-sm">
              <div class="flex items-center gap-2">
                <UIcon name="i-lucide-receipt-text" class="size-4 text-info" />
                <span class="text-muted">Pendências</span>
              </div>
              <span class="font-medium text-highlighted">{{ data.pendingItems.length }}</span>
            </div>
            <div v-if="data.phone" class="flex items-center justify-between gap-3 text-sm">
              <div class="flex items-center gap-2">
                <UIcon name="i-lucide-phone" class="size-4 text-info" />
                <span class="text-muted">Telefone</span>
              </div>
              <span class="font-medium text-highlighted">{{ formatPhone(data.phone) }}</span>
            </div>
            <div v-if="data.email" class="flex items-center justify-between gap-3 text-sm">
              <div class="flex items-center gap-2">
                <UIcon name="i-lucide-mail" class="size-4 text-primary" />
                <span class="text-muted">E-mail</span>
              </div>
              <span class="font-medium text-highlighted break-all text-right">{{ data.email }}</span>
            </div>
          </div>
        </UCard>

        <!-- WhatsApp full charge -->
        <UButton
          v-if="data.phone"
          color="success"
          variant="solid"
          icon="i-lucide-message-circle"
          label="Enviar cobrança completa via WhatsApp"
          class="w-full justify-center py-3.5 text-center"
          @click="sendWhatsAppFull"
        />

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-neutral/10">
              <UIcon name="i-lucide-wallet-cards" class="size-4 text-highlighted" />
            </div>
            <p class="text-sm font-bold leading-tight text-highlighted">
              {{ formatCurrency(data.totalOwed) }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Total em aberto
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-error/10">
              <UIcon name="i-lucide-triangle-alert" class="size-4 text-error" />
            </div>
            <p class="text-sm font-bold leading-tight text-highlighted">
              {{ overdueItemsCount }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Itens em atraso
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-success/10">
              <UIcon name="i-lucide-calendar-check-2" class="size-4 text-success" />
            </div>
            <p class="text-sm font-bold leading-tight text-highlighted">
              {{ currentItemsCount }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Itens no prazo
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-info/10">
              <UIcon name="i-lucide-calendar-days" class="size-4 text-info" />
            </div>
            <p class="text-sm font-bold leading-tight text-highlighted">
              {{ formatDate(data.earliestDue) }}
            </p>
            <p class="mt-0.5 text-xs text-muted">
              Primeiro vencimento
            </p>
          </div>
        </div>

        <UCard v-if="sortedItems.length" :ui="{ body: 'p-0 sm:p-2' }">
          <div class="flex items-center gap-2 border-b border-default px-4 py-3">
            <UIcon name="i-lucide-history" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              Pendências
            </p>
            <span class="ml-auto text-sm font-medium tabular-nums text-muted">
              {{ sortedItems.length }}
            </span>
          </div>
          <div class="divide-y divide-default/70">
            <div
              v-for="item in sortedItems"
              :key="`${item.type}-${item.id}`"
              class="text-sm transition-colors duration-100 hover:bg-elevated/40"
            >
              <!-- Item content row -->
              <div class="flex items-start gap-3 px-4 py-3">
                <div
                  class="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg"
                  :class="item.status === 'overdue' ? 'bg-error/10' : 'bg-success/10'"
                >
                  <UIcon
                    :name="debtorStatusIcon(item.status)"
                    class="size-4"
                    :class="item.status === 'overdue' ? 'text-error' : 'text-success'"
                  />
                </div>

                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <p class="font-semibold leading-tight text-highlighted">
                      {{ item.number }}
                    </p>
                    <UBadge
                      :color="pendingItemTypeColor(item.type)"
                      variant="subtle"
                      :label="item.installmentLabel || formatPendingItemType(item.type)"
                      :leading-icon="item.type === 'installment' ? 'i-lucide-layers' : 'i-lucide-file-text'"
                      size="sm"
                      class="px-2.5 py-1"
                    />
                    <UBadge
                      :color="debtorStatusColor(item.status)"
                      variant="subtle"
                      :label="formatDebtorStatusLabel(item.status)"
                      :leading-icon="debtorStatusIcon(item.status)"
                      size="sm"
                      class="px-2.5 py-1"
                    />
                    <UBadge
                      v-if="item.orderStatus"
                      :color="orderStatusColor(item.orderStatus)"
                      variant="subtle"
                      :label="formatOrderStatusLabel(item.orderStatus)"
                      :leading-icon="orderStatusIcon(item.orderStatus)"
                      size="sm"
                      class="px-2.5 py-1"
                    />
                  </div>
                  <div class="mt-1.5 flex flex-wrap items-center gap-3">
                    <span class="flex items-center gap-1.5 text-sm text-muted">
                      <UIcon name="i-lucide-calendar" class="size-4" />
                      {{ formatDate(item.dueDate) }}
                    </span>
                    <UBadge
                      :color="paymentMethodColor(String(item.paymentMethod || 'no_payment'))"
                      variant="subtle"
                      :label="formatPaymentMethodLabel(String(item.paymentMethod || 'no_payment'))"
                      :leading-icon="paymentMethodIcon(String(item.paymentMethod || 'no_payment'))"
                      size="sm"
                      class="px-2.5 py-1"
                    />
                  </div>
                </div>

                <div class="shrink-0 text-right">
                  <p class="text-sm font-bold text-highlighted">
                    {{ formatCurrency(item.amount) }}
                  </p>
                  <p v-if="item.daysOverdue > 0" class="text-xs text-error">
                    {{ formatDaysOverdue(item.daysOverdue) }} em atraso
                  </p>
                </div>
              </div>

              <!-- Per-item actions -->
              <div
                v-if="data.phone || item.orderId"
                class="flex flex-wrap items-center gap-2 border-t border-default/50 px-4 pb-3 pt-2"
              >
                <UButton
                  v-if="data.phone"
                  size="sm"
                  color="success"
                  variant="soft"
                  icon="i-lucide-message-circle"
                  label="Cobrar apenas esta OS"
                  @click="sendWhatsAppSingle(item)"
                />
                <UButton
                  v-if="item.orderId"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-external-link"
                  label="Ver OS"
                  :to="`/app/service-orders/${item.orderId}`"
                  target="_blank"
                />
              </div>
            </div>
          </div>
        </UCard>

        <p v-else class="py-6 text-center text-sm text-muted">
          Nenhuma pendência encontrada.
        </p>
      </div>
    </template>
  </USlideover>
</template>
