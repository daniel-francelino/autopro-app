<script setup lang="ts">
import type { OsHistorySourceCode } from '../../../../lib/utils/os-history-sources'
import CommissionDueDateModal from '~/components/reports/commissions/CommissionDueDateModal.vue'

/**
 * Vigência da comissão com edição em modal (lápis). Usado no detalhe da OS e no painel do relatório.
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

// Troca de registro (ex.: outro detalhe aberto) encerra a edição.
watch(() => props.commissionId, () => {
  editing.value = false
})
</script>

<template>
  <div class="text-xs text-muted">
    <div class="flex items-center gap-1">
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
          @click="editing = true"
        />
      </UTooltip>
    </div>

    <CommissionDueDateModal
      v-model:open="editing"
      :commission-id="commissionId"
      :due-date="dueDate"
      :reference-date="referenceDate"
      :origin="origin"
      @saved="emit('saved')"
    />
  </div>
</template>
