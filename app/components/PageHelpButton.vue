<script setup lang="ts">
const { content, open } = usePageHelp()
</script>

<template>
  <UTooltip v-if="content" text="Ajuda sobre esta página">
    <UButton
      color="neutral"
      variant="ghost"
      square
      aria-label="Abrir ajuda sobre esta página"
      icon="i-lucide-circle-help"
      @click="open"
    />
  </UTooltip>
</template>
