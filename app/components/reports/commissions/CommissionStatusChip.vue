<script setup lang="ts">
// Chip do status da comissão, no mesmo padrão dos chips da OS (ícone + rótulo + cor).
import { commissionStatusColor, commissionStatusLabel } from '~/utils/commission-display'

const ICONS: Record<string, string> = {
  pending: 'i-lucide-clock',
  paid: 'i-lucide-circle-check',
  cancelled: 'i-lucide-x-circle'
}

defineProps<{
  status?: string | null
  size?: 'xs' | 'sm'
}>()
</script>

<template>
  <UBadge
    :color="commissionStatusColor(status)"
    :label="commissionStatusLabel(status)"
    :leading-icon="ICONS[status || ''] ?? 'i-lucide-circle-dot'"
    variant="subtle"
    :size="size ?? 'sm'"
  />
</template>
