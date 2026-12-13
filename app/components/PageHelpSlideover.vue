<script setup lang="ts">
import type { HelpTone } from '~/constants/page-help'

const { isOpen, content } = usePageHelp()

// Fecha ao navegar para outra página.
const route = useRoute()
watch(() => route.path, () => {
  isOpen.value = false
})

const toneClasses: Record<HelpTone, { box: string, icon: string }> = {
  neutral: { box: 'bg-elevated/50 border-default', icon: 'text-muted' },
  info: { box: 'bg-info/10 border-info/30', icon: 'text-info' },
  success: { box: 'bg-success/10 border-success/30', icon: 'text-success' },
  warning: { box: 'bg-warning/10 border-warning/30', icon: 'text-warning' },
  error: { box: 'bg-error/10 border-error/30', icon: 'text-error' }
}

function tone(t?: HelpTone) {
  return toneClasses[t ?? 'neutral']
}
</script>

<template>
  <USlideover
    v-model:open="isOpen"
    :title="content?.title ?? 'Ajuda'"
    description="Entenda o que esta página mostra e como interpretar os números."
    :ui="{ content: 'sm:max-w-lg w-full max-w-full', description: 'sr-only' }"
  >
    <template #body>
      <div v-if="content" class="space-y-6 text-sm">
        <div class="flex items-start gap-3 rounded-lg border border-default bg-elevated/50 p-3">
          <div class="shrink-0 rounded-lg bg-primary/10 p-2">
            <UIcon :name="content.icon" class="size-5 text-primary" />
          </div>
          <div class="space-y-1">
            <UBadge
              label="Para que serve"
              color="primary"
              variant="subtle"
              size="sm"
            />
            <p class="text-default">
              {{ content.purpose }}
            </p>
          </div>
        </div>

        <section
          v-for="section in content.sections"
          :key="section.title"
          class="space-y-3"
        >
          <div class="flex items-center gap-2">
            <UIcon :name="section.icon" class="size-4 shrink-0" :class="tone(section.tone).icon" />
            <h3 class="text-sm font-semibold text-highlighted">
              {{ section.title }}
            </h3>
          </div>
          <p v-if="section.description" class="text-muted">
            {{ section.description }}
          </p>

          <figure
            v-for="img in section.images"
            :key="img.src"
            class="space-y-1.5"
          >
            <img
              :src="img.src"
              :alt="img.alt"
              loading="lazy"
              class="w-full rounded-lg border border-default"
            >
            <figcaption v-if="img.caption" class="text-xs text-muted">
              {{ img.caption }}
            </figcaption>
          </figure>

          <div v-if="section.metrics?.length" class="space-y-2">
            <UCard
              v-for="metric in section.metrics"
              :key="metric.label"
              :ui="{ body: 'p-3 sm:p-3' }"
            >
              <div class="flex items-start gap-3">
                <div class="shrink-0 rounded-lg bg-elevated p-1.5">
                  <UIcon :name="metric.icon" class="size-4 text-primary" />
                </div>
                <div class="min-w-0 space-y-1.5">
                  <p class="font-semibold text-highlighted">
                    {{ metric.label }}
                  </p>
                  <p>
                    <UBadge
                      label="Mede"
                      color="neutral"
                      variant="subtle"
                      size="xs"
                      class="mr-1"
                    />
                    {{ metric.what }}
                  </p>
                  <p v-if="metric.how">
                    <UBadge
                      label="Cálculo"
                      color="info"
                      variant="subtle"
                      size="xs"
                      class="mr-1"
                    />
                    {{ metric.how }}
                  </p>
                  <p v-if="metric.read">
                    <UBadge
                      label="Como ler"
                      color="success"
                      variant="subtle"
                      size="xs"
                      class="mr-1"
                    />
                    {{ metric.read }}
                  </p>
                </div>
              </div>
            </UCard>
          </div>

          <ul
            v-if="section.items?.length"
            class="space-y-2 rounded-lg border p-3"
            :class="tone(section.tone).box"
          >
            <li
              v-for="item in section.items"
              :key="item"
              class="flex items-start gap-2"
            >
              <UIcon
                name="i-lucide-dot"
                class="mt-0.5 size-4 shrink-0"
                :class="tone(section.tone).icon"
              />
              <span>{{ item }}</span>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </USlideover>
</template>
