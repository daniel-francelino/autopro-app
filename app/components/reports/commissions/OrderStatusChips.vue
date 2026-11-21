<script setup lang="ts">
// Mesmos chips (cor, rótulo e ícone) da listagem de Ordens de Serviço.
import {
  STATUS_COLOR,
  STATUS_ICON,
  STATUS_LABEL,
  PAYMENT_STATUS_COLOR,
  PAYMENT_STATUS_ICON,
  PAYMENT_STATUS_LABEL
} from '~/utils/service-orders'

defineProps<{
  status?: string | null
  paymentStatus?: string | null
  size?: 'xs' | 'sm'
}>()
</script>

<template>
  <div v-if="status || paymentStatus" class="flex flex-wrap items-center gap-1">
    <UBadge
      v-if="status"
      :color="STATUS_COLOR[status] ?? 'neutral'"
      :label="STATUS_LABEL[status] ?? status"
      :leading-icon="STATUS_ICON[status] ?? 'i-lucide-circle-dot'"
      variant="subtle"
      :size="size ?? 'sm'"
      class="px-2.5 py-1"
    />
    <UBadge
      v-if="paymentStatus"
      :color="PAYMENT_STATUS_COLOR[paymentStatus] ?? 'neutral'"
      :label="PAYMENT_STATUS_LABEL[paymentStatus] ?? paymentStatus"
      :leading-icon="PAYMENT_STATUS_ICON[paymentStatus] ?? 'i-lucide-credit-card'"
      variant="subtle"
      :size="size ?? 'sm'"
      class="px-2.5 py-1"
    />
  </div>
  <span v-else class="text-sm text-muted">—</span>
</template>
