<script setup lang="ts">
// Cascata (waterfall) genérica: passos 'total' (barra do zero ao valor) e 'delta' (barra flutuante).
// Usa rangeBar (aceita valores negativos). Reduções em vermelho e rótulo com sinal (AC-M2.2).
import type { ApexOptions } from 'apexcharts'
import VueApexCharts from 'vue3-apexcharts'

export interface WaterfallStep { label: string, value: number, kind: 'total' | 'delta' }

const props = defineProps<{ steps: WaterfallStep[], height?: number }>()

const colorMode = useColorMode()
const isDark = computed(() => colorMode.value === 'dark')
const axisColor = computed(() => (isDark.value ? '#9ca3af' : '#6b7280'))

const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${brl(Math.abs(v))}`
function fmtShort(v: number) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}k`
  return String(Math.round(v))
}

// Posição acumulada: 'total' reposiciona no valor; 'delta' soma ao acumulado.
const points = computed(() => {
  let running = 0
  return props.steps.map((s) => {
    let from = running
    let to = running
    if (s.kind === 'total') {
      from = 0
      to = s.value
      running = s.value
    } else {
      to = running + s.value
      running = to
    }
    const color = s.kind === 'total' ? (s.value >= 0 ? '#3b82f6' : '#ef4444') : (s.value >= 0 ? '#22c55e' : '#f87171')
    return { x: s.label, y: [Math.min(from, to), Math.max(from, to)], fillColor: color, shown: s.kind === 'total' ? brl(s.value) : signed(s.value) }
  })
})

const series = computed(() => [{ name: 'Valor', data: points.value.map(p => ({ x: p.x, y: p.y, fillColor: p.fillColor })) }])

const chartOptions = computed<ApexOptions>(() => ({
  chart: { type: 'rangeBar', toolbar: { show: false }, fontFamily: 'inherit', background: 'transparent', animations: { enabled: false } },
  theme: { mode: isDark.value ? 'dark' : 'light' },
  plotOptions: { bar: { columnWidth: '55%', borderRadius: 3, horizontal: false } },
  dataLabels: {
    enabled: true,
    formatter: (_v: string | number | number[], opts?: { dataPointIndex?: number }) => points.value[opts?.dataPointIndex ?? -1]?.shown ?? '',
    style: { fontSize: '10px', colors: [isDark.value ? '#e5e7eb' : '#111827'] },
    offsetY: -2
  },
  xaxis: { labels: { style: { fontSize: '11px', fontFamily: 'inherit', colors: axisColor.value }, rotate: 0, trim: true }, axisBorder: { show: false }, axisTicks: { show: false } },
  yaxis: { labels: { formatter: fmtShort, style: { fontSize: '11px', colors: axisColor.value } } },
  grid: { borderColor: isDark.value ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)', strokeDashArray: 4, xaxis: { lines: { show: false } } },
  tooltip: {
    theme: isDark.value ? 'dark' : 'light',
    custom: ({ dataPointIndex }: { dataPointIndex: number }) => {
      const p = points.value[dataPointIndex]
      return p ? `<div style="padding:6px 10px;font-size:12px"><b>${p.x}</b><br/>${p.shown}</div>` : ''
    }
  },
  legend: { show: false }
}))
</script>

<template>
  <ClientOnly>
    <div class="w-full" :style="`height: ${height ?? 300}px`">
      <VueApexCharts
        type="rangeBar"
        :height="height ?? 300"
        :options="chartOptions"
        :series="series"
        class="w-full"
      />
    </div>
    <template #fallback>
      <div class="animate-pulse bg-elevated rounded-xl w-full" :style="`height: ${height ?? 300}px`" />
    </template>
  </ClientOnly>
</template>
