<script setup lang="ts">
// Custos empilhados por mês (Custo OS, Comissões, Despesas) + linha de margem % (eixo secundário) + meta tracejada.
// Meses futuros chegam como null e não são plotados (spec 5.2).
import type { ApexOptions } from 'apexcharts'
import VueApexCharts from 'vue3-apexcharts'

const props = defineProps<{
  categories: string[]
  itemsCost: (number | null)[]
  commissions: (number | null)[]
  expenses: (number | null)[]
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
  { name: 'Custo OS', type: 'column', data: props.itemsCost },
  { name: 'Comissões', type: 'column', data: props.commissions },
  { name: 'Despesas', type: 'column', data: props.expenses },
  { name: 'Margem %', type: 'line', data: props.margin },
  { name: `Meta ${props.target.toLocaleString('pt-BR')}%`, type: 'line', data: props.itemsCost.map(v => (v === null ? null : props.target)) }
])

const chartOptions = computed<ApexOptions>(() => ({
  chart: { type: 'line', stacked: true, toolbar: { show: false }, fontFamily: 'inherit', background: 'transparent', animations: { enabled: false } },
  theme: { mode: isDark.value ? 'dark' : 'light' },
  colors: ['#f59e0b', '#8b5cf6', '#f87171', '#3b82f6', '#22c55e'],
  stroke: { width: [0, 0, 0, 2.5, 2], curve: 'straight', dashArray: [0, 0, 0, 0, 6] },
  markers: { size: [0, 0, 0, 4, 0] },
  plotOptions: { bar: { columnWidth: '60%', borderRadius: 2 } },
  dataLabels: { enabled: false },
  xaxis: { categories: props.categories, labels: { style: { fontSize: '11px', fontFamily: 'inherit', colors: axisColor.value } }, axisBorder: { show: false }, axisTicks: { show: false } },
  yaxis: [
    { seriesName: 'Custo OS', labels: { formatter: fmtShort, style: { fontSize: '11px', colors: axisColor.value } } },
    { seriesName: 'Custo OS', show: false },
    { seriesName: 'Custo OS', show: false },
    { seriesName: 'Margem %', opposite: true, min: 0, max: 60, tickAmount: 6, labels: { formatter: (v: number) => `${Math.round(v)}%`, style: { fontSize: '11px', colors: axisColor.value } } },
    { seriesName: 'Margem %', show: false, opposite: true, min: 0, max: 60 }
  ],
  grid: { borderColor: isDark.value ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)', strokeDashArray: 4, xaxis: { lines: { show: false } } },
  tooltip: {
    theme: isDark.value ? 'dark' : 'light',
    shared: true,
    y: { formatter: (v: number | null, opts?: { seriesIndex?: number }) => (v === null || v === undefined ? '—' : (opts?.seriesIndex ?? 0) >= 3 ? pct(v) : brl(v)) }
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
