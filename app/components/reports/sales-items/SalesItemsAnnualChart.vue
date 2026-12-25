<script setup lang="ts">
// Barras de Venda e Ganho líquido por mês. Meses futuros chegam como null e não são plotados (não viram 0).
import type { ApexOptions } from 'apexcharts'
import VueApexCharts from 'vue3-apexcharts'

const props = defineProps<{
  categories: string[]
  revenue: (number | null)[]
  netGain: (number | null)[]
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

const series = computed(() => [
  { name: 'Venda', data: props.revenue },
  { name: 'Ganho líquido', data: props.netGain }
])

const chartOptions = computed<ApexOptions>(() => ({
  chart: {
    type: 'bar',
    toolbar: { show: false },
    fontFamily: 'inherit',
    background: 'transparent',
    animations: { enabled: true, speed: 300, animateGradually: { enabled: false } }
  },
  theme: { mode: isDark.value ? 'dark' : 'light' },
  colors: ['#22c55e', '#3b82f6'],
  plotOptions: { bar: { columnWidth: '65%', borderRadius: 3, borderRadiusApplication: 'end' } },
  dataLabels: { enabled: false },
  xaxis: {
    categories: props.categories,
    labels: { style: { fontSize: '11px', fontFamily: 'inherit', colors: axisColor.value } },
    axisBorder: { show: false },
    axisTicks: { show: false }
  },
  yaxis: { labels: { formatter: fmtShort, style: { fontSize: '11px', colors: axisColor.value } } },
  grid: {
    borderColor: isDark.value ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    strokeDashArray: 4,
    xaxis: { lines: { show: false } }
  },
  tooltip: {
    theme: isDark.value ? 'dark' : 'light',
    shared: true,
    intersect: false,
    y: { formatter: (v: number | null) => (v === null || v === undefined ? '—' : brl(v)) }
  },
  legend: { position: 'top', horizontalAlign: 'right', fontSize: '12px', fontFamily: 'inherit', labels: { colors: isDark.value ? '#d1d5db' : '#374151' } }
}))
</script>

<template>
  <ClientOnly>
    <div class="w-full h-[300px]">
      <VueApexCharts
        type="bar"
        :height="300"
        :options="chartOptions"
        :series="series"
        class="w-full"
      />
    </div>
    <template #fallback>
      <div class="animate-pulse bg-elevated rounded-xl w-full h-[300px]" />
    </template>
  </ClientOnly>
</template>
