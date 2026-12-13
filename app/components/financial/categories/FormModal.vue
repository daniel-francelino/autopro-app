<script setup lang="ts">
import { DEFAULT_EXPENSE_GROUP, EXPENSE_GROUPS, defaultCountsInResult } from '../../../../lib/utils/expense-groups'
import { DEFAULT_EXPENSE_BEHAVIOR, EXPENSE_BEHAVIORS } from '../../../../lib/utils/expense-behavior'
import { DEFAULT_CATEGORY_COLOR, DEFAULT_CATEGORY_ICON, formatCategoryName } from '~/utils/financial-category-options'

type Category = { id: string, name: string, type: 'income' | 'expense', icon: string, color: string, is_default: boolean, expense_group?: string, expense_behavior?: string, counts_in_result?: boolean }

const props = withDefaults(defineProps<{
  open: boolean
  category: Category | null
  activeType?: 'income' | 'expense'
}>(), {
  activeType: 'expense'
})

const emit = defineEmits<{
  'update:open': [value: boolean]
  'saved': []
}>()

const toast = useToast()
const isSaving = ref(false)

const isEditing = computed(() => Boolean(props.category?.id))
// Categoria padrão: só o comportamento (fixa/variável) pode ser definido; o resto fica travado.
const isDefaultCategory = computed(() => Boolean(props.category?.is_default))

const form = reactive({
  name: '',
  type: 'expense' as 'income' | 'expense',
  icon: DEFAULT_CATEGORY_ICON as string,
  color: DEFAULT_CATEGORY_COLOR as string,
  expense_group: DEFAULT_EXPENSE_GROUP as string,
  expense_behavior: DEFAULT_EXPENSE_BEHAVIOR as string,
  counts_in_result: true
})

const groupOptions = EXPENSE_GROUPS.map(group => ({ value: group.key, label: group.label, description: group.description }))
// Só Fixa ou Variável podem ser escolhidas; 'unclassified' continua válido apenas para categorias antigas ainda não definidas.
const behaviorOptions = EXPENSE_BEHAVIORS
  .filter(item => item.key !== 'unclassified')
  .map(item => ({ value: item.key, label: item.label, description: item.description }))

watch(
  () => props.open,
  (open) => {
    if (!open) return
    if (props.category) {
      form.name = props.category.name
      form.type = props.category.type
      form.icon = props.category.icon
      form.color = props.category.color
      form.expense_group = props.category.expense_group || DEFAULT_EXPENSE_GROUP
      form.expense_behavior = props.category.expense_behavior || DEFAULT_EXPENSE_BEHAVIOR
      form.counts_in_result = props.category.counts_in_result ?? defaultCountsInResult(form.expense_group)
    } else {
      form.name = ''
      form.type = props.activeType
      form.icon = DEFAULT_CATEGORY_ICON
      form.color = DEFAULT_CATEGORY_COLOR
      form.expense_group = DEFAULT_EXPENSE_GROUP
      form.expense_behavior = 'variable'
      form.counts_in_result = defaultCountsInResult(DEFAULT_EXPENSE_GROUP)
    }
  },
  { immediate: true }
)

async function save() {
  if (isSaving.value) return
  const name = form.name.trim()
  if (!name) {
    toast.add({ title: 'Nome obrigatório', color: 'warning' })
    return
  }
  if (form.type === 'expense' && !behaviorOptions.some(o => o.value === form.expense_behavior)) {
    toast.add({ title: 'Escolha Fixa ou Variável', color: 'warning' })
    return
  }

  isSaving.value = true
  try {
    if (isEditing.value && props.category) {
      await $fetch(`/api/financial/categories/${props.category.id}`, {
        method: 'PUT',
        body: isDefaultCategory.value
          ? { expense_behavior: form.expense_behavior, counts_in_result: form.counts_in_result }
          : { name, icon: form.icon, color: form.color, ...(form.type === 'expense' ? { expense_group: form.expense_group, expense_behavior: form.expense_behavior, counts_in_result: form.counts_in_result } : {}) }
      })
      toast.add({ title: 'Categoria atualizada', color: 'success' })
    } else {
      await $fetch('/api/financial/categories', {
        method: 'POST',
        body: { name, type: form.type, icon: form.icon, color: form.color, ...(form.type === 'expense' ? { expense_group: form.expense_group, expense_behavior: form.expense_behavior, counts_in_result: form.counts_in_result } : {}) }
      })
      toast.add({ title: 'Categoria criada', color: 'success' })
    }
    emit('saved')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string }, statusMessage?: string }
    toast.add({
      title: 'Erro',
      description: err?.data?.statusMessage || err?.statusMessage || 'Não foi possível salvar',
      color: 'error'
    })
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <UModal
    :open="open"
    :title="isEditing ? 'Editar categoria' : 'Nova categoria'"
    :description="isDefaultCategory ? 'Categoria padrão: só o comportamento (fixa ou variável) pode ser definido.' : isEditing ? 'Atualize o nome, ícone ou cor da categoria.' : 'Cadastre uma nova categoria personalizada.'"
    @update:open="emit('update:open', $event)"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField label="Nome" required>
          <UInput
            v-model="form.name"
            :disabled="isDefaultCategory"
            class="w-full"
            placeholder="Ex: Combustível, Comissões..."
          />
        </UFormField>

        <UFormField v-if="!isEditing" label="Tipo" required>
          <div class="flex w-full overflow-hidden rounded-lg border border-default">
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-2 py-2 text-sm font-medium transition-colors focus:outline-none"
              :class="form.type === 'income' ? 'bg-success/10 text-success' : 'text-muted hover:bg-elevated'"
              @click="form.type = 'income'"
            >
              <UIcon name="i-lucide-trending-up" class="size-4" />
              Entrada
            </button>
            <div class="w-px bg-border" />
            <button
              type="button"
              class="flex flex-1 items-center justify-center gap-2 py-2 text-sm font-medium transition-colors focus:outline-none"
              :class="form.type === 'expense' ? 'bg-error/10 text-error' : 'text-muted hover:bg-elevated'"
              @click="form.type = 'expense'"
            >
              <UIcon name="i-lucide-trending-down" class="size-4" />
              Saída
            </button>
          </div>
        </UFormField>

        <UFormField v-if="form.type === 'expense'" label="Grupo">
          <template #label>
            Grupo
            <UPopover :content="{ side: 'top' }" mode="hover">
              <UButton icon="i-lucide-info" color="neutral" variant="link" size="xs" aria-label="Ajuda: Grupo" />
              <template #content>
                <p class="max-w-xs p-3 text-sm">Usado para agrupar despesas nos relatórios.</p>
              </template>
            </UPopover>
          </template>
          <USelectMenu
            v-model="form.expense_group"
            :items="groupOptions"
            value-key="value"
            :search-input="false"
            :disabled="isDefaultCategory"
            class="w-full"
            @update:model-value="form.counts_in_result = defaultCountsInResult(String($event))"
          />
        </UFormField>

        <UFormField v-if="form.type === 'expense'" >
          <div class="flex items-center gap-2">
            <USwitch v-model="form.counts_in_result" :label="form.counts_in_result ? 'Entra no lucro' : 'Fora do lucro (só caixa)'" />
            <UPopover :content="{ side: 'top' }" mode="hover">
              <UButton icon="i-lucide-info" color="neutral" variant="link" size="xs" aria-label="Ajuda: Entra no lucro?" />
              <template #content>
                <p class="max-w-xs p-3 text-sm">{{ form.counts_in_result
                  ? 'Esta despesa reduz o lucro nos relatórios. O grupo sugere uma resposta; você decide.'
                  : 'Esta despesa só aparece como saída de caixa e não reduz o lucro (retirada do sócio, dívidas, investimento e compra de peças que já entram pelo custo das OS). O grupo sugere uma resposta; você decide.' }}</p>
              </template>
            </UPopover>
          </div>
        </UFormField>

        <UFormField v-if="form.type === 'expense'" label="Comportamento">
          <template #label>
            Comportamento
            <UPopover :content="{ side: 'top' }" mode="hover">
              <UButton icon="i-lucide-info" color="neutral" variant="link" size="xs" aria-label="Ajuda: Comportamento" />
              <template #content>
                <p class="max-w-xs p-3 text-sm">Fixa: valor parecido todo mês (aluguel). Variável: muda com o movimento. Usado para entender o mínimo que a oficina precisa.</p>
              </template>
            </UPopover>
          </template>
          <USelectMenu
            v-model="form.expense_behavior"
            :items="behaviorOptions"
            value-key="value"
            :search-input="false"
            class="w-full"
          />
        </UFormField>

        <div v-if="!isDefaultCategory" class="flex items-center gap-3 rounded-lg border border-default p-3">
          <FinancialCategoryIconPicker v-model="form.icon" :color="form.color" />
          <FinancialCategoryColorPicker v-model="form.color" />
          <div class="min-w-0 flex-1">
            <p class="text-xs text-muted">
              Pré-visualização
            </p>
            <p class="truncate text-sm font-medium text-highlighted">
              {{ form.name ? formatCategoryName(form.name) : 'Nome da categoria' }}
            </p>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-between gap-2">
        <UButton
          label="Cancelar"
          color="neutral"
          variant="ghost"
          @click="emit('update:open', false)"
        />
        <UButton
          label="Salvar"
          color="neutral"
          :loading="isSaving"
          :disabled="isSaving"
          @click="save"
        />
      </div>
    </template>
  </UModal>
</template>
