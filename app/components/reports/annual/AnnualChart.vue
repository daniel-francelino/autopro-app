<script setup lang="ts">
// Gráfico do Acompanhamento anual: barras (Venda x Custos totais, eixo R$) + linha de margem % + linha tracejada da meta
// (eixo secundário 0-60%). Meses futuros e meses sem venda chegam como null e não são plotados (não viram 0).
import type { ApexOptions } from 'apexcharts'
import VueApexCharts from 'vue3-apexcharts'

const props = defineProps<{
  categories: string[]
  revenue: (number | null)[]
  costs: (number | null)[]
  margin: (number | null)[]
  target: number
  height?: number
}>()

const colorMode = useColorMode()
const isDark = computed(() => colorMode.value === 'dark')
const axisColor = computed(() => (isDark.value ? '#9ca3af' : '#6b7280'))

function fmtShort(v: number) {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(0)}k`
  return String(Math.round(v))
}
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number) => `${v.toFixed(1)}%`

const series = computed(() => [
  { name: 'Venda', type: 'column', data: props.revenue },
  { name: 'Custos totais', type: 'column', data: props.costs },
  { name: 'Margem %', type: 'line', data: props.margin },
  // Meta só nos meses plotados (não desenha a linha sobre meses futuros).
  { name: `Meta ${props.target.toLocaleString('pt-BR')}%`, type: 'line', data: props.revenue.map(r => (r === null ? null : props.target)) }
])

const chartOptions = computed<ApexOptions>(() => ({
  chart: {
    type: 'line',
    toolbar: { show: false },
    fontFamily: 'inherit',
    background: 'transparent',
    animations: { enabled: true, speed: 300, animateGradually: { enabled: false } }
  },
  theme: { mode: isDark.value ? 'dark' : 'light' },
  colors: ['#22c55e', '#f87171', '#3b82f6', '#f59e0b'],
  stroke: { width: [0, 0, 2.5, 2], curve: 'straight', dashArray: [0, 0, 0, 6] },
  markers: { size: [0, 0, 4, 0] },
  plotOptions: { bar: { columnWidth: '65%', borderRadius: 3, borderRadiusApplication: 'end' } },
  dataLabels: { enabled: false },
  xaxis: {
    categories: props.categories,
    labels: { style: { fontSize: '11px', fontFamily: 'inherit', colors: axisColor.value } },
    axisBorder: { show: false },
    axisTicks: { show: false }
  },
  yaxis: [
    { seriesName: 'Venda', labels: { formatter: fmtShort, style: { fontSize: '11px', colors: axisColor.value } } },
    { seriesName: 'Venda', show: false },
    { seriesName: 'Margem %', opposite: true, min: 0, max: 60, tickAmount: 6, labels: { formatter: (v: number) => `${Math.round(v)}%`, style: { fontSize: '11px', colors: axisColor.value } } },
    { seriesName: 'Margem %', show: false, opposite: true, min: 0, max: 60 }
  ],
  grid: {
    borderColor: isDark.value ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    strokeDashArray: 4,
    xaxis: { lines: { show: false } }
  },
  tooltip: {
    theme: isDark.value ? 'dark' : 'light',
    shared: true,
    y: { formatter: (v: number | null, opts?: { seriesIndex?: number }) => (v === null || v === undefined ? '—' : (opts?.seriesIndex ?? 0) >= 2 ? pct(v) : brl(v)) }
  },
  legend: { position: 'top', horizontalAlign: 'right', fontSize: '12px', fontFamily: 'inherit', labels: { colors: isDark.value ? '#d1d5db' : '#374151' } }
}))
</script>

<template>
  <ClientOnly>
    <div class="w-full" :style="`height: ${height ?? 300}px`">
      <VueApexCharts
        type="line"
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
