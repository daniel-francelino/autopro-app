<script setup lang="ts">
import type { CommissionBulkSummary } from '../../../../lib/utils/commission-bulk-result'

const props = defineProps<{
  open: boolean
  summary: CommissionBulkSummary | null
  /** Rótulo amigável por id (ex.: "Ana · OS 123"); sem rótulo, mostra "Registro". */
  labels?: Record<string, string>
}>()

const emit = defineEmits<{ 'update:open': [value: boolean] }>()

const isDelete = computed(() => props.summary?.kind === 'delete')
const title = computed(() => isDelete.value ? 'Resultado da exclusão em lote' : 'Resultado do pagamento em lote')
const okLabel = computed(() => {
  const n = props.summary?.okCount ?? 0
  const noun = n === 1 ? 'comissão' : 'comissões'
  const done = isDelete.value ? (n === 1 ? 'excluída' : 'excluídas') : (n === 1 ? 'paga' : 'pagas')
  return `${n} ${noun} ${done}`
})

const rows = computed(() => [
  ...(props.summary?.failedRows ?? []),
  ...(props.summary?.ineligibleRows ?? [])
])

function labelOf(id: string) {
  return (id && props.labels?.[id]) || 'Registro'
}
</script>

<template>
  <UModal
    :open="open"
    :title="title"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div v-if="summary" class="space-y-4">
        <div
          v-if="summary.hasCritical"
          role="alert"
          class="flex items-start gap-2 rounded-xl bg-error/10 px-3 py-2.5 text-sm text-error"
        >
          <UIcon name="i-lucide-octagon-alert" class="mt-0.5 size-4 shrink-0" />
          <span>
            Há possível inconsistência financeira em {{ summary.criticalCount }} item(ns).
            Confira o saldo e o extrato da conta antes de repetir a operação.
          </span>
        </div>

        <div class="flex items-center gap-2 rounded-lg bg-elevated p-3 text-sm">
          <UIcon name="i-lucide-circle-check" class="size-4 shrink-0 text-success" />
          <span class="font-medium text-highlighted">{{ okLabel }}</span>
        </div>

        <p v-if="summary.incomplete" class="text-sm text-warning">
          O resultado detalhado veio incompleto. Atualize a lista e confira os itens antes de repetir.
        </p>

        <div v-if="summary.failedRows.length + summary.ineligibleRows.length > 0">
          <p class="mb-2 text-sm font-medium text-highlighted">
            Não processadas ({{ rows.length }}). Continuam selecionadas.
          </p>
          <ul class="divide-y divide-default rounded-lg border border-default text-sm">
            <li
              v-for="(row, i) in rows"
              :key="`${row.id}-${i}`"
              class="flex flex-col gap-0.5 px-3 py-2"
              :class="row.critical ? 'bg-error/10' : ''"
            >
              <span class="font-medium text-highlighted">{{ labelOf(row.id) }}</span>
              <span :class="row.critical ? 'text-error' : 'text-muted'">{{ row.text }}</span>
            </li>
          </ul>
        </div>

        <div class="flex justify-end">
          <UButton label="Fechar" color="neutral" @click="emit('update:open', false)" />
        </div>
      </div>
    </template>
  </UModal>
</template>
