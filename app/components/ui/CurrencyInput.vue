<script setup lang="ts">
const modelValue = defineModel<number | string>()

defineProps<{
  /** Texto fixo à esquerda do valor (ex.: "R$"). Opcional. */
  prefix?: string
}>()

function formatNumber(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value)
}

function parseRaw(raw: string): number {
  const digits = raw.replace(/\D/g, '')
  return digits ? Number(digits) / 100 : 0
}

const displayValue = ref('')
const input = useTemplateRef<{ inputRef: HTMLInputElement | null }>('input')

watch(
  () => modelValue.value,
  (v) => {
    const num = v === '' || v == null ? 0 : Number(v)
    displayValue.value = num > 0 ? formatNumber(num) : ''
  },
  { immediate: true }
)

function onUpdateModelValue(val: string) {
  const num = parseRaw(val ?? '')
  const formatted = num > 0 ? formatNumber(num) : ''
  displayValue.value = formatted
  modelValue.value = num > 0 ? num : ''

  // Uma letra digitada não altera o texto formatado (só os dígitos contam), então o Vue não
  // re-renderiza e o caractere inválido ficaria visível no campo. Força o DOM a refletir o valor formatado.
  const el = input.value?.inputRef
  if (el && el.value !== formatted) el.value = formatted
}
</script>

<template>
  <UInput
    ref="input"
    :model-value="displayValue"
    inputmode="numeric"
    class="w-full"
    placeholder="0,00"
    @update:model-value="onUpdateModelValue"
  >
    <template v-if="prefix" #leading>
      <span class="text-sm text-muted">{{ prefix }}</span>
    </template>
  </UInput>
</template>
