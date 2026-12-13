<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    dateLabel?: string
  }>(),
  {
    dateLabel: 'Período'
  }
)

const dateFrom = defineModel<string>('dateFrom')
const dateTo = defineModel<string>('dateTo')
const searchTerm = defineModel<string>('searchTerm', { default: '' })
</script>

<template>
  <UCard :ui="{ body: 'p-3' }">
    <div class="space-y-3 grid grid-cols-2 gap-3">
      <div class="flex items-center gap-2 text-muted col-span-2">
        <UIcon name="i-lucide-filter" class="size-4" />
        <span class="text-sm font-medium">Filtros</span>
      </div>
      <UiDateRangePicker
        v-model:from="dateFrom"
        v-model:to="dateTo"
        :label="props.dateLabel"
      />
      <div>
        <p class="mb-1 text-xs font-medium text-muted">
          Cliente
        </p>
        <UInput
          v-model="searchTerm"
          icon="i-lucide-search"
          placeholder="Buscar cliente pelo nome..."
          class="w-full"
          aria-label="Buscar cliente pelo nome"
          :ui="{ base: 'h-9', trailing: 'pe-1' }"
        >
          <template v-if="searchTerm" #trailing>
            <UButton
              color="neutral"
              variant="link"
              size="sm"
              icon="i-lucide-circle-x"
              aria-label="Limpar busca"
              @click="searchTerm = ''"
            />
          </template>
        </UInput>
      </div>
    </div>
  </UCard>
</template>
