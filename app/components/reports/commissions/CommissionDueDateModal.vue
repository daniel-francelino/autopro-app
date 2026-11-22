<script setup lang="ts">
import { withOrigin } from '~/utils/with-origin'
import type { OsHistorySourceCode } from '../../../../lib/utils/os-history-sources'

/**
 * Modal de edição da vigência da comissão. Só altera due_date (PATCH /api/reports/commissions/:id/due-date);
 * não mexe em pagamento/status/valor. Usado pelo CommissionDueDateEditor (lápis) e pela lista do relatório.
 */
const props = withDefaults(defineProps<{
  open: boolean
  commissionId: string
  dueDate?: string | null
  referenceDate?: string | null
  /** Origem do histórico da OS; omitido = padrão do servidor (relatório). */
  origin?: OsHistorySourceCode
}>(), { dueDate: null, referenceDate: null, origin: undefined })

const emit = defineEmits<{ 'update:open': [value: boolean], 'saved': [] }>()

const toast = useToast()

const stored = computed(() => (props.dueDate ? props.dueDate.slice(0, 10) : null))
const shown = computed(() => stored.value ?? (props.referenceDate ? props.referenceDate.slice(0, 10) : null))
const isFallback = computed(() => !stored.value && !!shown.value)

const draft = ref('')
const saving = ref(false)
const touched = ref(false)

function validate(value: string): string | null {
  if (!value) return 'Informe a vigência.'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return 'Data inválida.'
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 2000 || y > 2100) return 'Use uma data entre 2000 e 2100.'
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return 'Data inválida.'
  return null
}

const error = computed(() => (touched.value ? validate(draft.value) : null))

// Ao abrir (ou trocar de registro), reinicia o rascunho com a vigência atual.
watch(() => [props.open, props.commissionId] as const, ([isOpen]) => {
  if (isOpen) {
    draft.value = shown.value ?? ''
    touched.value = false
  }
}, { immediate: true })

function cancel() {
  if (saving.value) return
  emit('update:open', false)
}

async function save() {
  touched.value = true
  if (validate(draft.value)) return
  saving.value = true
  try {
    const options = { method: 'PATCH' as const, body: { dueDate: draft.value } }
    await $fetch(
      `/api/reports/commissions/${props.commissionId}/due-date`,
      props.origin ? withOrigin(props.origin, options) : options
    )
    toast.add({ title: 'Vigência atualizada', color: 'success' })
    emit('update:open', false)
    emit('saved')
  } catch (e: unknown) {
    const err = e as { data?: { statusMessage?: string }, statusMessage?: string, statusCode?: number }
    const msg = err?.data?.statusMessage || err?.statusMessage || ''
    toast.add({
      title: 'Erro ao atualizar vigência',
      description: /migration pendente/i.test(msg)
        ? 'Vigência indisponível: a atualização do banco de dados está pendente. Tente novamente mais tarde.'
        : (msg || 'Tente novamente.'),
      color: 'error'
    })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    title="Editar vigência da comissão"
    description="Prazo de pagamento da comissão."
    :dismissible="!saving"
    :ui="{ overlay: 'z-[70]', content: 'z-[80]' }"
    @update:open="(value: boolean) => !value && cancel()"
  >
    <template #body>
      <div class="space-y-3">
        <UFormField label="Vigência" :error="error ?? undefined" required>
          <UInput
            v-model="draft"
            type="date"
            class="w-full"
            min="2000-01-01"
            max="2100-12-31"
            aria-label="Vigência da comissão"
            :disabled="saving"
            :color="error ? 'error' : undefined"
            @update:model-value="touched = true"
            @keydown.enter.prevent="save"
          />
        </UFormField>
        <p v-if="isFallback" class="text-xs text-muted">
          Sem vigência gravada; o valor inicial é a data de referência.
        </p>
        <p class="text-xs text-muted">
          Alterar a vigência não muda o pagamento. Um recálculo da comissão pendente pode alterá-la.
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancelar"
          color="neutral"
          variant="ghost"
          :disabled="saving"
          @click="cancel"
        />
        <UButton
          label="Salvar"
          color="primary"
          :loading="saving"
          @click="save"
        />
      </div>
    </template>
  </UModal>
</template>
