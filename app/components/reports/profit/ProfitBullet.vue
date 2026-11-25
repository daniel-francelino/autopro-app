<script setup lang="ts">
// Bullet chart simples: barra horizontal da margem contra a meta (linha vertical). Escala 0-100%.
// Margem null = "—" (sem barra). Cor sempre acompanhada de texto (rótulo).
const props = defineProps<{
  label: string
  margin: number | null
  target: number
  /** Mês corrente: cor neutra e rótulo "parcial" (AC-M6.2). */
  partial?: boolean
}>()

const EMPTY = '—'
const fmt = (v: number) => `${v.toFixed(1).replace('.', ',')}%`
const scale = (v: number) => `${Math.min(100, Math.max(0, v))}%`

const delta = computed(() => (props.margin === null ? null : props.margin - props.target))
const deltaText = computed(() => {
  if (delta.value === null) return EMPTY
  const d = delta.value
  return `${d > 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')} pp`
})
const verdict = computed(() => {
  if (delta.value === null) return ''
  if (props.partial) return 'parcial'
  return delta.value < 0 ? 'abaixo da meta' : delta.value === 0 ? 'na meta' : 'acima da meta'
})
const barClass = computed(() => {
  if (props.partial || delta.value === null) return 'bg-neutral-400'
  return delta.value < 0 ? 'bg-red-500' : 'bg-green-500'
})
const textClass = computed(() => {
  if (props.partial || delta.value === null) return 'text-muted'
  return delta.value < 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'
})
</script>

<template>
  <div class="space-y-1">
    <div class="flex items-baseline justify-between gap-2">
      <p class="text-xs text-muted">
        {{ label }}
      </p>
      <p class="text-sm font-semibold">
        {{ margin === null ? EMPTY : fmt(margin) }}
      </p>
    </div>
    <div class="relative h-3 w-full rounded bg-elevated">
      <div
        v-if="margin !== null"
        class="absolute inset-y-0 left-0 rounded"
        :class="barClass"
        :style="{ width: scale(margin) }"
      />
      <div class="absolute -inset-y-1 w-0.5 bg-highlighted" :style="{ left: scale(target) }" :title="`Meta ${fmt(target)}`" />
    </div>
    <p class="text-xs" :class="textClass">
      {{ deltaText }} {{ verdict }} · meta {{ fmt(target) }}
    </p>
  </div>
</template>
