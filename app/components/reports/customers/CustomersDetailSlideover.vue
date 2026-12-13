<script setup lang="ts">
export interface CustomerOrder {
  id: string
  number: string | number
  entry_date: string
  ref_date?: string | null
  status: string
  payment_status: string
  total_amount: number
  amount_paid?: number
}

export interface CustomerDetailData {
  client: { name: string, phone?: string, email?: string, document?: string }
  orders: CustomerOrder[]
  stats: { totalSpent: number, totalPaid: number, totalPending: number, totalOrders: number, averageTicket: number }
}

const props = defineProps<{
  open: boolean
  loading: boolean
  data: CustomerDetailData | null
  /** 'period' = OS do período filtrado; 'history' = histórico completo do cliente. */
  scope?: 'period' | 'history'
  dateFrom?: string
  dateTo?: string
}>()

const isPeriod = computed(() => props.scope === 'period')
const scopeLabel = computed(() => {
  if (!isPeriod.value) return 'Histórico completo'
  const from = props.dateFrom ? formatDate(props.dateFrom.slice(0, 10)) : ''
  const to = props.dateTo ? formatDate(props.dateTo.slice(0, 10)) : ''
  return from && to ? `Período: ${from} a ${to}` : 'Período filtrado'
})

defineEmits<{
  'update:open': [value: boolean]
}>()

const amountColorMap: Record<string, string> = {
  paid: 'text-success',
  pending: 'text-warning',
  partial: 'text-info'
}

function formatCurrency(v: number | string) {
  return parseFloat(String(v || 0)).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  })
}

function formatDate(v: string) {
  if (!v) return '—'
  const [y, m, d] = v.split('-')
  return `${d}/${m}/${y}`
}

function formatPhone(phone?: string) {
  if (!phone) return '—'
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 10)
    return digits.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3')
  if (digits.length === 11)
    return digits.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3')
  return phone
}

// Telefone, e-mail e documento (o que existir) numa linha só, no cabeçalho.
const contactLine = computed(() => {
  const c = props.data?.client
  const parts = [c?.phone ? formatPhone(c.phone) : '', c?.email ?? '', c?.document ?? ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Sem contato cadastrado'
})

function clientInitial(name?: string) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = (parts[0] ?? '').charAt(0)
  const last = parts.length > 1 ? (parts[parts.length - 1] ?? '').charAt(0) : ''
  return (first + last).toUpperCase()
}
</script>

<template>
  <USlideover
    :open="open"
    side="right"
    :ui="{ content: 'max-w-xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #header>
      <div class="flex items-center justify-between gap-3 w-full">
        <div v-if="loading" class="flex flex-1 items-center gap-3">
          <USkeleton class="h-10 w-10 shrink-0 rounded-full" />
          <div class="space-y-1.5">
            <USkeleton class="h-5 w-36" />
            <USkeleton class="h-3.5 w-24" />
          </div>
        </div>
        <div v-else-if="data" class="flex min-w-0 flex-1 items-center gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary/60 text-sm font-bold text-white shadow-sm">
            {{ clientInitial(data.client?.name) }}
          </div>
          <div>
            <h2 class="text-base font-bold text-highlighted leading-tight">
              {{ data.client?.name ?? '—' }}
            </h2>
            <p class="mt-0.5 text-xs text-muted">
              {{ contactLine }}
            </p>
            <UBadge
              :label="scopeLabel"
              :icon="isPeriod ? 'i-lucide-calendar-range' : 'i-lucide-history'"
              color="neutral"
              variant="subtle"
              size="sm"
              class="mt-1.5 px-2.5 py-1"
            />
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
      <!-- Loading skeleton -->
      <div v-if="loading" class="space-y-4 p-4">
        <USkeleton class="h-28 w-full rounded-xl" />
        <div class="grid grid-cols-3 gap-3">
          <USkeleton class="h-24 w-full rounded-xl" />
          <USkeleton class="h-24 w-full rounded-xl" />
          <USkeleton class="h-24 w-full rounded-xl" />
        </div>
        <USkeleton class="h-48 w-full rounded-xl" />
      </div>

      <div v-else-if="data" class="space-y-4 p-4">
        <!-- KPI stats -->
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-success/15">
              <UIcon name="i-lucide-banknote" class="size-4 text-success" />
            </div>
            <p class="text-sm font-bold text-highlighted leading-tight">
              {{ formatCurrency(data.stats.totalSpent) }}
            </p>
            <p class="text-xs text-muted mt-0.5">
              Faturamento
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-success/15">
              <UIcon name="i-lucide-circle-check" class="size-4 text-success" />
            </div>
            <p class="text-sm font-bold text-highlighted leading-tight">
              {{ formatCurrency(data.stats.totalPaid ?? 0) }}
            </p>
            <p class="text-xs text-muted mt-0.5">
              Já recebido
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-warning/15">
              <UIcon name="i-lucide-clock" class="size-4 text-warning" />
            </div>
            <p class="text-sm font-bold text-highlighted leading-tight">
              {{ formatCurrency(data.stats.totalPending ?? 0) }}
            </p>
            <p class="text-xs text-muted mt-0.5">
              Falta receber
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-info/15">
              <UIcon name="i-lucide-clipboard-list" class="size-4 text-info" />
            </div>
            <p class="text-sm font-bold text-highlighted leading-tight">
              {{ data.stats.totalOrders }}
            </p>
            <p class="text-xs text-muted mt-0.5">
              Ordens
            </p>
          </div>
          <div class="rounded-xl border border-default bg-gradient-to-b from-elevated/50 to-default p-3 text-center">
            <div class="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-warning/15">
              <UIcon name="i-lucide-receipt" class="size-4 text-warning" />
            </div>
            <p class="text-sm font-bold text-highlighted leading-tight">
              {{ formatCurrency(data.stats.averageTicket) }}
            </p>
            <p class="text-xs text-muted mt-0.5">
              Valor médio por ordem
            </p>
          </div>
        </div>

        <!-- Order history -->
        <UCard v-if="data.orders.length" :ui="{ body: 'p-0 sm:p-2' }">
          <div class="flex items-center gap-2 border-b border-default px-4 py-3">
            <UIcon name="i-lucide-history" class="size-4 text-primary" />
            <p class="text-sm font-semibold text-highlighted">
              {{ isPeriod ? 'OS do período' : 'Histórico completo de OS' }}
            </p>
            <UBadge
              :label="String(data.orders.length)"
              color="neutral"
              variant="subtle"
              size="sm"
              class="ml-auto px-2.5 py-1"
            />
          </div>
          <div class="divide-y divide-default/70">
            <NuxtLink
              v-for="order in data.orders"
              :key="order.id"
              :to="`/app/service-orders/${order.id}`"
              target="_blank"
              rel="noopener"
              :aria-label="`Abrir OS #${order.number} em nova aba`"
              class="group flex items-start gap-3 px-4 py-3 text-sm cursor-pointer hover:bg-elevated/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary transition-colors duration-100"
            >
              <!-- Content -->
              <div class="flex-1 min-w-0">
                <p class="flex items-center gap-1.5 font-semibold text-highlighted leading-tight">
                  OS #{{ order.number }}
                  <UIcon name="i-lucide-external-link" class="size-3.5 text-muted opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
                </p>
                <div class="mt-1.5 flex items-center gap-3 flex-wrap">
                  <ReportsCommissionsOrderStatusChips
                    :status="order.status"
                    :payment-status="order.payment_status"
                  />
                  <span class="flex items-center gap-1 text-xs text-muted">
                    <UIcon name="i-lucide-calendar" class="size-3" />
                    <span :title="['completed', 'invoiced', 'delivered'].includes(order.status) ? 'Data de conclusão' : 'Data de entrada'">{{ formatDate(order.ref_date ?? order.entry_date) }}</span>
                  </span>
                </div>
              </div>

              <!-- Amount -->
              <p
                class="shrink-0 text-sm font-bold"
                :class="amountColorMap[order.payment_status] ?? 'text-highlighted'"
              >
                {{ formatCurrency(order.total_amount) }}
              </p>
            </NuxtLink>
          </div>
        </UCard>

        <p v-else class="text-center text-sm text-muted py-6">
          {{ isPeriod ? 'Nenhuma ordem deste cliente no período.' : 'Nenhuma ordem encontrada para este cliente.' }}
        </p>
      </div>
    </template>
  </USlideover>
</template>
