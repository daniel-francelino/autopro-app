<script setup lang="ts">
import { DEFAULT_CATEGORY_COLOR, DEFAULT_CATEGORY_ICON, formatCategoryName, isValidHexColor } from '~/utils/financial-category-options'

// Chip da categoria financeira: ícone na cor da categoria, fundo da mesma cor em 10% (igual à tela de Categorias).
const props = defineProps<{
  name?: string | null
  icon?: string | null
  color?: string | null
}>()

const label = computed(() => (props.name ? formatCategoryName(props.name) : ''))
const color = computed(() => (props.color && isValidHexColor(props.color) ? props.color : DEFAULT_CATEGORY_COLOR))
const icon = computed(() => props.icon || DEFAULT_CATEGORY_ICON)
</script>

<template>
  <span
    v-if="label"
    class="inline-flex max-w-full items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-highlighted"
    :style="{ backgroundColor: `${color}1A` }"
    :title="label"
  >
    <UIcon :name="icon" class="size-3.5 shrink-0" :style="{ color }" />
    <span class="truncate">{{ label }}</span>
  </span>
  <span v-else class="text-sm text-muted">—</span>
</template>
