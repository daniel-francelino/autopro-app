<script setup lang="ts">
import type { BadgeColor } from '~/types/ui'
import { SERVICE_ORDER_REASON_MAX_LENGTH } from '../../../lib/utils/service-order-deletion'

/**
 * Confirmação de cancelar/excluir OS com motivo obrigatório. O texto de apoio entra pelo slot padrão;
 * o motivo (já sem espaços nas pontas) sai em `confirm`. O servidor valida de novo (obrigatório, até 500 caracteres).
 */
const props = defineProps<{
  open: boolean
  title: string
  confirmLabel: string
  confirmColor?: BadgeColor
  loading?: boolean
  placeholder?: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'confirm': [reason: string]
}>()

const reason = ref('')
const maxLength = SERVICE_ORDER_REASON_MAX_LENGTH
const valid = computed(() => reason.value.trim().length > 0)

// Cada abertura começa com o campo vazio (o motivo não é reaproveitado entre OS).
watch(() => props.open, (isOpen) => {
  if (isOpen) reason.value = ''
})
</script>

<template>
  <AppConfirmModal
    :open="open"
    :title="title"
    :confirm-label="confirmLabel"
    :confirm-color="confirmColor ?? 'error'"
    :loading="loading"
    :confirm-disabled="!valid"
    @update:open="emit('update:open', $event)"
    @confirm="emit('confirm', reason.trim())"
  >
    <template #description>
      <div class="space-y-3">
        <div class="text-sm text-muted">
          <slot />
        </div>
        <UFormField label="Motivo" required :hint="`${reason.length}/${maxLength}`">
          <UTextarea
            v-model="reason"
            class="w-full"
            :rows="3"
            :maxlength="maxLength"
            :placeholder="placeholder ?? 'Descreva o motivo'"
            :disabled="loading"
          />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>
</template>
