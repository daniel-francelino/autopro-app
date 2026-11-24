<script setup lang="ts">
import { ActionCode } from '~/constants/action-codes'
import { dayKeyBRT } from '../../../../lib/utils/brazil-time'

interface EmployeeRecord {
  id: string
  name?: string | null
  termination_date?: string | null
}

interface EmployeesListResponse {
  items?: EmployeeRecord[]
}

definePageMeta({
  layout: 'app',
  middleware: 'workshop-permission',
  requiredPermission: ActionCode.REPORTS_EMPLOYEES
})
useSeoMeta({ title: 'Relatório de Funcionários' })

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

const { dateFrom, dateTo, paymentStatusFilters, paymentMethodFilters, selectedEmployees } = useReportDateRange()
const paymentMethods = paymentMethodFilters

const commissionStatus = useReportQueryParam('commissionStatus', [] as string[])

// Views: 'completed' (Por OS concluída, padrão) e 'custom' (Personalizado). O status da OS do Personalizado
// tem param próprio para não vazar do 'orderStatus' compartilhado nem da outra view.
const viewMode = useReportQueryParam('employeesView', 'completed' as 'completed' | 'custom')
const customOrderStatus = useReportQueryParam('employeesOrderStatus', [] as string[])
const effectiveViewMode = computed<'completed' | 'custom'>(() => viewMode.value === 'custom' ? 'custom' : 'completed')
// Na view concluída o status é fixo no servidor (concluída/faturada/entregue); não envia filtro.
const effectiveOrderStatus = computed(() => effectiveViewMode.value === 'custom' ? customOrderStatus.value : [])
// Na view concluída os filtros de comissão/pagamento ficam ocultos; valores antigos (URL compartilhada) não podem filtrar às cegas.
const effectiveCommissionStatus = computed(() => effectiveViewMode.value === 'custom' ? commissionStatus.value : [])
const effectivePaymentStatus = computed(() => effectiveViewMode.value === 'custom' ? paymentStatusFilters.value : [])
const effectivePaymentMethods = computed(() => effectiveViewMode.value === 'custom' ? paymentMethods.value : [])

const viewItems = [
  { label: 'Por OS concluída', value: 'completed' as const, icon: 'i-lucide-circle-check' },
  { label: 'Personalizado', value: 'custom' as const, icon: 'i-lucide-sliders-horizontal' }
]

// Lightweight, filter-independent lookup just to populate the employee
// picker — deliberately not the (much heavier) /api/reports/employees
// endpoint, which pulls and aggregates every order/financial record for
// the organization. That endpoint is only called per-employee, lazily,
// once an accordion item is expanded (see ReportsEmployeesAccordion).
// include_terminated: OS e comissões históricas de quem saiu precisam continuar auditáveis (EMP-05).
const { data: employeesList } = await useAsyncData(
  'report-employees-options',
  () => requestFetch<EmployeesListResponse>('/api/employees', { headers: requestHeaders, query: { include_terminated: 'true' } }),
  { default: () => ({ items: [] }) }
)

// Desligado = data de desligamento já passou (mesmo critério do filtro de /api/employees).
function isTerminated(employee: EmployeeRecord) {
  const date = employee.termination_date
  if (!date) return false
  return String(date).slice(0, 10) <= (dayKeyBRT(new Date()) ?? '')
}

const employeeOptions = computed(() =>
  (employeesList.value?.items ?? [])
    .map(employee => ({
      value: employee.id,
      label: `${employee.name || 'Sem nome'}${isTerminated(employee) ? ' (desligado)' : ''}`
    }))
)

const employeeOptionsById = computed(() => new Map(employeeOptions.value.map(option => [option.value, option])))

const selectedEmployeeObjects = computed(() =>
  selectedEmployees.value.map(id => ({
    id,
    name: employeeOptionsById.value.get(id)?.label ?? 'Funcionário'
  }))
)
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <AppPageHeader title="Relatório de Funcionários" />
    </template>

    <template #body>
      <div class="space-y-4 p-4">
        <UTabs
          v-model="viewMode"
          :items="viewItems"
          :content="false"
          variant="link"
          class="min-w-0"
        />

        <ReportsEmployeesFilters
          v-model:date-from="dateFrom"
          v-model:date-to="dateTo"
          v-model:employee-ids="selectedEmployees"
          v-model:commission-status="commissionStatus"
          v-model:order-status-filters="customOrderStatus"
          v-model:payment-status-filters="paymentStatusFilters"
          v-model:payment-methods="paymentMethods"
          :employees="employeeOptions"
          :view-mode="effectiveViewMode"
        />

        <UCard v-if="selectedEmployees.length === 0" :ui="{ body: 'p-8' }">
          <div class="flex flex-col items-center justify-center gap-2 text-center">
            <UIcon name="i-lucide-user-round-search" class="size-8 text-muted" />
            <p class="text-sm font-medium text-highlighted">
              Selecione um ou mais funcionários
            </p>
            <p class="text-sm text-muted">
              Escolha um ou mais funcionários no filtro acima para ver o relatório.
            </p>
          </div>
        </UCard>

        <ReportsEmployeesAccordion
          v-else
          :key="effectiveViewMode"
          :employees="selectedEmployeeObjects"
          :date-from="dateFrom"
          :date-to="dateTo"
          :order-status-filters="effectiveOrderStatus"
          :payment-status-filters="effectivePaymentStatus"
          :payment-methods="effectivePaymentMethods"
          :commission-status="effectiveCommissionStatus"
          :view-mode="effectiveViewMode"
        />
      </div>
    </template>
  </UDashboardPanel>
</template>
