<script setup lang="ts">
// Acumulado diário do realizado (receita x custo). Dias futuros não chegam (o servidor não os envia).
import type { ApexOptions } from 'apexcharts'
import VueApexCharts from 'vue3-apexcharts'

const props = defineProps<{
  days: Array<{ day: string, accRevenue: number, accCost: number }>
  height?: number
}>()

const colorMode = useColorMode()
const isDark = computed(() => colorMode.value === 'dark')
const axisColor = computed(() => (isDark.value ? '#9ca3af' : '#6b7280'))
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
function fmtShort(v: number) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}k`
  return String(Math.round(v))
}

const series = computed(() => [
  { name: 'Receita acumulada', data: props.days.map(d => d.accRevenue) },
  { name: 'Custo acumulado', data: props.days.map(d => d.accCost) }
])

const chartOptions = computed<ApexOptions>(() => ({
  chart: { type: 'line', toolbar: { show: false }, fontFamily: 'inherit', background: 'transparent', animations: { enabled: false } },
  theme: { mode: isDark.value ? 'dark' : 'light' },
  colors: ['#22c55e', '#f87171'],
  stroke: { width: 2.5, curve: 'stepline' },
  dataLabels: { enabled: false },
  xaxis: {
    categories: props.days.map(d => d.day.slice(8, 10)),
    labels: { style: { fontSize: '11px', fontFamily: 'inherit', colors: axisColor.value } },
    axisBorder: { show: false },
    axisTicks: { show: false }
  },
  yaxis: { labels: { formatter: fmtShort, style: { fontSize: '11px', colors: axisColor.value } } },
  grid: { borderColor: isDark.value ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)', strokeDashArray: 4, xaxis: { lines: { show: false } } },
  tooltip: { theme: isDark.value ? 'dark' : 'light', shared: true, y: { formatter: (v: number) => brl(v) } },
  legend: { position: 'top', horizontalAlign: 'right', fontSize: '12px', fontFamily: 'inherit', labels: { colors: isDark.value ? '#d1d5db' : '#374151' } }
}))
</script>

<template>
  <ClientOnly>
    <div class="w-full" :style="`height: ${height ?? 260}px`">
      <VueApexCharts
        type="line"
        :height="height ?? 260"
        :options="chartOptions"
        :series="series"
        class="w-full"
      />
    </div>
    <template #fallback>
      <div class="animate-pulse bg-elevated rounded-xl w-full" :style="`height: ${height ?? 260}px`" />
    </template>
  </ClientOnly>
</template>
