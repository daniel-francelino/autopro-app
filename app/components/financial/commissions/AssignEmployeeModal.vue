<script setup lang="ts">
interface EmployeeOption {
  value: string
  label: string
}

const props = defineProps<{
  open: boolean
  planId: string
  excludeEmployeeIds: string[]
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  'assigned': []
}>()

const toast = useToast()
const isSaving = ref(false)
const selectedEmployeeId = ref('')

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

const { data: employeesData } = await useAsyncData(
  'commissions-assign-employee-options',
  () => requestFetch<{ items: Array<{ id: string, name?: string | null }> }>('/api/employees', { headers: requestHeaders }),
  { default: () => ({ items: [] }) }
)

const availableOptions = computed<EmployeeOption[]>(() =>
  (employeesData.value?.items ?? [])
    .filter(employee => !props.excludeEmployeeIds.includes(employee.id))
    .map(employee => ({ value: employee.id, label: employee.name || 'Sem nome' }))
    .sort((employeeA, employeeB) => employeeA.label.localeCompare(employeeB.label, 'pt-BR'))
)

watch(() => props.open, (open) => {
  if (open) selectedEmployeeId.value = ''
})

async function save() {
  if (isSaving.value || !selectedEmployeeId.value) return
  isSaving.value = true
  try {
    await $fetch(`/api/commissions/${props.planId}/assignments`, {
      method: 'POST',
      body: { employeeId: selectedEmployeeId.value }
    })
    toast.add({ title: 'Funcionário atribuído', color: 'success' })
    emit('assigned')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string }, statusMessage?: string }
    toast.add({ title: 'Erro', description: err?.data?.statusMessage || err?.statusMessage || 'Não foi possível atribuir o funcionário', color: 'error' })
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    title="Atribuir funcionário"
    description="A configuração passa a valer para este funcionário a partir de agora, se não houver conflito de categoria com outra configuração já atribuída a ele."
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <UFormField label="Funcionário" required>
        <UiAsyncPaginatedSelect
          v-model="selectedEmployeeId"
          :items="availableOptions"
          :get-id="(employee: EmployeeOption) => employee.value"
          :get-label="(employee: EmployeeOption) => employee.label"
          placeholder="Selecione um funcionário"
          search-placeholder="Buscar funcionário..."
          empty-message="Nenhum funcionário disponível"
          icon="i-lucide-user-round"
          item-icon="i-lucide-user-round"
          class="w-full"
        />
      </UFormField>
    </template>

    <template #footer>
      <div class="flex justify-between gap-2">
        <UButton
          label="Cancelar"
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          :disabled="isSaving"
          @click="emit('update:open', false)"
        />
        <UButton
          label="Atribuir"
          icon="i-lucide-check"
          color="neutral"
          :loading="isSaving"
          :disabled="isSaving || !selectedEmployeeId"
          @click="save"
        />
      </div>
    </template>
  </UModal>
</template>
