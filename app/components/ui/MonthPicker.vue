<script setup lang="ts">
// Seletor de mês (YYYY-MM) com navegação por ano e grade de meses, em pt-BR.
const model = defineModel<string>({ required: true })
const props = withDefaults(defineProps<{ disabled?: boolean, minYear?: number, maxYear?: number }>(), {
  minYear: 2000,
  maxYear: 2100
})

const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const FULL = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

const open = ref(false)
const selYear = computed(() => Number(model.value.slice(0, 4)))
const selMonth = computed(() => Number(model.value.slice(5, 7)))
const viewYear = ref(selYear.value)
watch(open, (v) => {
  if (v) viewYear.value = selYear.value
})

const now = new Date()
const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

const label = computed(() => {
  const name = FULL[selMonth.value - 1] ?? ''
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} de ${selYear.value}`
})

function pick(m: number) {
  model.value = `${viewYear.value}-${String(m).padStart(2, '0')}`
  open.value = false
}
function goToday() {
  model.value = currentKey
  open.value = false
}
</script>

<template>
  <UPopover v-model:open="open">
    <UButton
      color="neutral"
      variant="outline"
      icon="i-lucide-calendar"
      trailing-icon="i-lucide-chevron-down"
      class="w-52 justify-between"
      :disabled="props.disabled"
      aria-label="Selecionar mês"
    >
      {{ label }}
    </UButton>

    <template #content>
      <div class="w-64 p-3 space-y-3">
        <div class="flex items-center justify-between">
          <UButton
            icon="i-lucide-chevron-left"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Ano anterior"
            :disabled="viewYear <= props.minYear"
            @click="viewYear--"
          />
          <span class="text-sm font-semibold tabular-nums">{{ viewYear }}</span>
          <UButton
            icon="i-lucide-chevron-right"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Próximo ano"
            :disabled="viewYear >= props.maxYear"
            @click="viewYear++"
          />
        </div>
        <div class="grid grid-cols-3 gap-1.5">
          <UButton
            v-for="(name, i) in MONTHS"
            :key="name"
            size="sm"
            :color="viewYear === selYear && i + 1 === selMonth ? 'primary' : 'neutral'"
            :variant="viewYear === selYear && i + 1 === selMonth ? 'solid' : (`${viewYear}-${String(i + 1).padStart(2, '0')}` === currentKey ? 'outline' : 'ghost')"
            class="justify-center"
            :label="name"
            @click="pick(i + 1)"
          />
        </div>
        <div class="flex justify-end">
          <UButton
            size="xs"
            variant="link"
            color="primary"
            label="Mês atual"
            @click="goToday"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>
