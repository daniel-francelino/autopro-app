<script setup lang="ts">
import { withOrigin } from '~/utils/with-origin'
import type { OsHistorySourceCode } from '../../../../lib/utils/os-history-sources'

/**
 * Vigência da comissão com edição inline (lápis). Usado no detalhe da OS e no painel do relatório.
 * Só altera due_date (PATCH /api/reports/commissions/:id/due-date); não mexe em pagamento/status/valor.
 * Importado explicitamente nas telas (não depende do auto-import do Nuxt).
 */
const props = withDefaults(defineProps<{
  commissionId: string
  dueDate?: string | null
  referenceDate?: string | null
  /** Mostra o lápis (permissão financial.update + comissão editável). */
  canEdit?: boolean
  /** Origem do histórico da OS; omitido = padrão do servidor (relatório). */
  origin?: OsHistorySourceCode
  valueClass?: string
}>(), { dueDate: null, referenceDate: null, canEdit: false, origin: undefined, valueClass: 'font-medium text-default' })

const emit = defineEmits<{ saved: [] }>()

const toast = useToast()

const stored = computed(() => (props.dueDate ? props.dueDate.slice(0, 10) : null))
const shown = computed(() => stored.value ?? (props.referenceDate ? props.referenceDate.slice(0, 10) : null))
const isFallback = computed(() => !stored.value && !!shown.value)

// Data civil: formata sem new Date(str).
function formatCivil(value: string | null) {
  if (!value) return '—'
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return '—'
  return `${day}/${month}/${year}`
}

const editing = ref(false)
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

function startEdit() {
  draft.value = shown.value ?? ''
  touched.value = false
  editing.value = true
}

function cancel() {
  if (saving.value) return
  editing.value = false
}

// Troca de registro (ex.: outro detalhe aberto) encerra a edição.
watch(() => props.commissionId, () => {
  editing.value = false
})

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
    editing.value = false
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
  <div class="text-xs text-muted">
    <div v-if="!editing" class="flex items-center gap-1">
      <span :title="isFallback ? 'Sem vigência gravada; mostrando a data de referência' : 'Prazo de pagamento da comissão'">
        Vigência: <span :class="valueClass">{{ formatCivil(shown) }}</span>
      </span>
      <UTooltip v-if="canEdit" text="Editar vigência">
        <UButton
          icon="i-lucide-pencil"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Editar vigência"
          @click="startEdit"
        />
      </UTooltip>
    </div>

    <div v-else class="space-y-1.5">
      <div class="flex flex-wrap items-center gap-1.5">
        <UInput
          v-model="draft"
          type="date"
          size="xs"
          min="2000-01-01"
          max="2100-12-31"
          aria-label="Vigência da comissão"
          :disabled="saving"
          :color="error ? 'error' : undefined"
          @update:model-value="touched = true"
          @keydown.enter.prevent="save"
          @keydown.esc.prevent="cancel"
        />
        <UButton
          label="Salvar"
          size="xs"
          color="primary"
          :loading="saving"
          @click="save"
        />
        <UButton
          label="Cancelar"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="saving"
          @click="cancel"
        />
      </div>
      <p v-if="error" class="text-xs text-error">
        {{ error }}
      </p>
      <p v-if="isFallback" class="text-xs text-muted">
        Sem vigência gravada; o valor inicial é a data de referência.
      </p>
      <p class="max-w-xs text-xs text-muted">
        Alterar a vigência não muda o pagamento. Um recálculo da comissão pendente pode alterá-la.
      </p>
    </div>
  </div>
</template>
