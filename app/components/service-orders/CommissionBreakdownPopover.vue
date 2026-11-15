<script setup lang="ts">
import { formatCurrency } from '~/utils/service-orders'
import {
  formatCommissionFormula,
  getCommissionCalcRows,
  type CommissionLineCalc
} from '~/utils/commission-calc'

export type CommissionBreakdownLine = {
  label: string
  sublabel?: string | null
  amount: number
  /** Passo a passo do cálculo (quando disponível). */
  calc?: CommissionLineCalc
}

defineProps<{
  total: number
  lines: CommissionBreakdownLine[]
  title?: string
  emptyMessage?: string
  disabled?: boolean
}>()

const open = ref(false)
</script>

<template>
  <UPopover v-model:open="open" :disabled="disabled">
    <div
      class="inline-flex cursor-default"
      @mouseenter="open = true"
      @mouseleave="open = false"
    >
      <slot />
    </div>

    <template #content>
      <div
        class="w-80 p-3"
        @mouseenter="open = true"
        @mouseleave="open = false"
      >
        <div class="mb-2.5 flex items-center gap-1.5">
          <UIcon name="i-lucide-calculator" class="size-3.5 shrink-0 text-primary" />
          <p class="text-xs font-semibold uppercase tracking-wide text-muted">
            {{ title ?? 'Detalhes da comissão' }}
          </p>
        </div>

        <div
          v-if="!lines.length"
          class="py-3 text-center text-sm text-muted"
        >
          {{ emptyMessage ?? 'Nenhuma comissão calculada' }}
        </div>

        <div v-else class="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          <div
            v-for="(line, i) in lines"
            :key="i"
            class="space-y-1.5"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium text-highlighted">
                  {{ line.label }}
                </p>
                <p v-if="line.sublabel" class="mt-0.5 text-xs text-muted">
                  {{ line.sublabel }}<template v-if="line.calc?.ruleName"> · {{ line.calc.ruleName }}</template>
                </p>
              </div>
              <span class="shrink-0 text-sm font-semibold text-info">
                {{ formatCurrency(line.amount) }}
              </span>
            </div>

            <div
              v-if="line.calc"
              class="space-y-0.5 rounded-md bg-elevated/50 px-2 py-1.5 text-[11px] text-muted"
            >
              <div
                v-for="(row, r) in getCommissionCalcRows(line.calc)"
                :key="r"
                class="flex items-center justify-between gap-3"
                :class="row.strong ? 'font-medium text-default' : ''"
              >
                <span>{{ row.label }}</span>
                <span class="tabular-nums">{{ formatCurrency(row.value) }}</span>
              </div>
              <p class="pt-0.5 font-medium text-highlighted">
                {{ formatCommissionFormula(line.calc, line.amount) }}
              </p>
            </div>
          </div>
        </div>

        <div class="mt-3 flex items-center justify-between border-t border-default pt-2.5">
          <span class="text-xs font-medium text-muted">Total de comissão</span>
          <span class="text-sm font-bold text-success">{{ formatCurrency(total) }}</span>
        </div>
      </div>
    </template>
  </UPopover>
</template>
