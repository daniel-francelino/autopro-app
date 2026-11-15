<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { ActionCode } from '~/constants/action-codes'
import { buildEmployeeCommissionPdf } from '~/utils/commission-pdf'
import { toCommissionLineCalc } from '~/utils/commission-calc'
import type {
  ServiceOrderCommission,
  ServiceOrderCommissionManualAdjustmentLogEntry,
  ServiceOrderDetailFull,
  ServiceOrderEmployee
} from '~/types/service-orders'
import {
  computeServiceOrderCommissionBreakdown,
  formatCommissionRuleSublabel,
  formatCurrency
} from '~/utils/service-orders'
import {
  getActiveOverridePlanIds,
  resolveEffectiveCommissionRules,
  type ResolvedCommissionRule
} from '../../../../lib/utils/employee-commission-engine'
import type { CommissionBreakdownLine } from '../CommissionBreakdownPopover.vue'

type CommissionPlanOption = {
  id: string
  name: string
  currentVersion: { ruleCount: number, categoryCount: number } | null
}

const props = defineProps<{
  orderId: string
  order: ServiceOrderDetailFull['order']
  responsibleNames: ServiceOrderDetailFull['responsibleNames']
  commissions: ServiceOrderDetailFull['commissions']
  /** Nome dos funcionários — só para exibir comissões de quem não é mais responsável da OS. */
  employees?: ServiceOrderEmployee[]
  releaseMode?: string | null
  canUpdate?: boolean
}>()

const emit = defineEmits<{ recalculated: [], paid: [] }>()

// "Estornar e regerar" estorna pagamento (DELETE /api/reports/commissions/:id exige financial.delete) além de editar a OS.
const workshop = useWorkshopPermissions()
const canRegenerate = computed(() => !!props.canUpdate && workshop.can(ActionCode.FINANCIAL_DELETE))

const toast = useToast()

const requestFetch = useRequestFetch()
const requestHeaders = import.meta.server ? useRequestHeaders(['cookie']) : undefined

const { data: categoriesData } = await useAsyncData(
  'product-categories-lookup',
  () => requestFetch<{ items: Array<{ id: string, name: string }> }>('/api/product-categories', { headers: requestHeaders }),
  { default: () => ({ items: [] }) }
)
const categoryNameById = computed(() => new Map(categoriesData.value?.items.map(c => [c.id, c.name]) ?? []))

// Options for the "aplicar comissão manual" plan picker — same source as
// Financeiro > Comissões. Requires commissions.read; if the current user
// doesn't have it, this just resolves empty (see docs/finance/
// commissions-manual-override.md §12.5) rather than breaking the card.
const { data: commissionPlansData } = await useAsyncData(
  'commission-plans-lookup',
  () => requestFetch<{ items: CommissionPlanOption[] }>('/api/commissions', {
    query: { activeOnly: 'true' },
    headers: requestHeaders
  }),
  { default: () => ({ items: [] }) }
)
const commissionPlanOptions = computed(() => commissionPlansData.value?.items ?? [])

type ResponsibleInfo = {
  employee_id: string
  name: string | null
  /** This employee has at least one active plan in the new model (docs/finance/commissions-configuration-architecture.md). */
  has_commission_plan: boolean
  /** Há comissão já paga deste funcionário nesta OS: só "Estornar e regerar" se aplica (Recalcular não mexe em pago). */
  has_paid_commission: boolean
  commission_amount: number
  item_breakdown: CommissionBreakdownLine[]
  /** Rules actually driving this employee's commission on this OS — their override plan's rules when one is active, otherwise their own (docs/finance/commissions-manual-override.md). Feeds the "Regras" popover. */
  effectiveRules: ResolvedCommissionRule[]
  /** Active override entry for this employee on this OS, or null. */
  override: ServiceOrderCommissionManualAdjustmentLogEntry | null
  /** Comissões já lançadas (employee_financial_records) deste funcionário nesta OS. */
  launched: ServiceOrderCommission[]
  launched_total: number
}

const { rulesByEmployeeId, ensureRules } = useEmployeeCommissionRules()
const { rulesByPlanId, ensureRules: ensurePlanRules } = usePlanCommissionRules()

// Enquanto as regras de comissão (por funcionário e por configuração manual) não chegam, o valor estimado
// ainda não é confiável (começa em 0 / "Sem comissão"): mostramos skeleton nesses pontos.
const pendingRuleLoads = ref(0)
const rulesLoading = computed(() => pendingRuleLoads.value > 0)
async function trackRuleLoad(load: Promise<unknown>) {
  pendingRuleLoads.value++
  try {
    await load
  } finally {
    pendingRuleLoads.value--
  }
}

watch(
  () => [props.order.responsible_employees, props.order.entry_date] as const,
  ([responsibleEmployees, entryDate]) => {
    const responsibleEmployeeIds = (responsibleEmployees ?? []).map(r => r.employee_id)
    void trackRuleLoad(ensureRules(responsibleEmployeeIds, entryDate || new Date().toISOString().substring(0, 10)))
  },
  { immediate: true, deep: true }
)

watch(
  () => [props.order.commission_manual_adjustments_log, props.order.entry_date] as const,
  ([log, entryDate]) => {
    void trackRuleLoad(ensurePlanRules(getActiveOverridePlanIds(log ?? []), entryDate || new Date().toISOString().substring(0, 10)))
  },
  { immediate: true, deep: true }
)

const commissionBreakdown = computed(() =>
  computeServiceOrderCommissionBreakdown(props.order, rulesByEmployeeId.value, rulesByPlanId.value)
)

/**
 * Same patch-over-standard resolution computeServiceOrderCommissionBreakdown()
 * applies internally — recomputed here (cheap, pure, no I/O) just so the
 * "Regras" popover can show exactly which rules are driving the amount above
 * it: the override's rules for the categories it covers, the employee's own
 * rules for everything else (docs/finance/commissions-manual-override.md).
 */
const effectiveRulesByEmployeeId = computed(() =>
  resolveEffectiveCommissionRules(
    rulesByEmployeeId.value,
    props.order.commission_manual_adjustments_log ?? [],
    rulesByPlanId.value
  )
)

/** Last log entry with an override_action for this employee — the active override when it's an 'apply', or null (removed, or never had one). */
function getAssigneeOverride(employeeId: string): ServiceOrderCommissionManualAdjustmentLogEntry | null {
  const log = props.order.commission_manual_adjustments_log ?? []
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i]!
    if (entry.employee_id !== employeeId || !entry.override_action) continue
    return entry.override_action === 'apply' ? entry : null
  }
  return null
}

const responsiblesInfo = computed<ResponsibleInfo[]>(() => {
  const items = props.order.items ?? []

  return props.responsibleNames.map((r) => {
    const commission_amount = commissionBreakdown.value.byEmployeeId.get(r.employee_id)?.value ?? 0

    const item_breakdown: CommissionBreakdownLine[] = []
    for (const [itemIndex, entry] of commissionBreakdown.value.byItemIndex) {
      const c = entry.commissions.find(x => x.employee_id === r.employee_id)
      if (!c) continue
      const item = items[itemIndex]
      if (!item) continue
      item_breakdown.push({
        label: item.description || item.name || `Item ${itemIndex + 1}`,
        sublabel: formatCommissionRuleSublabel(c),
        amount: c.amount,
        calc: toCommissionLineCalc(c) ?? undefined
      })
    }

    const override = getAssigneeOverride(r.employee_id)
    const launched = (props.commissions ?? []).filter(c => c.employee_id === r.employee_id)
    const effectiveRules = effectiveRulesByEmployeeId.value.get(r.employee_id) ?? []

    return {
      employee_id: r.employee_id,
      name: r.name,
      has_commission_plan: (rulesByEmployeeId.value.get(r.employee_id)?.length ?? 0) > 0,
      has_paid_commission: (props.commissions ?? []).some(c => c.employee_id === r.employee_id && c.status === 'paid'),
      commission_amount,
      item_breakdown,
      effectiveRules,
      override,
      launched,
      launched_total: launched.reduce((sum, c) => sum + Number(c.amount ?? 0), 0)
    }
  })
})

const totalCommissionAmount = computed(() =>
  responsiblesInfo.value.reduce(
    (total, responsible) => total + Number(responsible.commission_amount ?? 0),
    0
  )
)

/** Comissões lançadas cujo funcionário não é (mais) responsável da OS — continuam visíveis e pagáveis. */
const orphanCommissions = computed(() => {
  const responsibleIds = new Set(props.responsibleNames.map(r => r.employee_id))
  return (props.commissions ?? []).filter(c => !c.employee_id || !responsibleIds.has(c.employee_id))
})

const totalLaunchedAmount = computed(() =>
  (props.commissions ?? []).reduce((sum, c) => sum + Number(c.amount ?? 0), 0)
)

const launchedAccordionItems = [{ label: 'Comissões lançadas', value: 'launched' }]

function getInitials(name: string | null) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  return ((parts[0]![0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '')).toUpperCase()
}

function getResponsibleCommissionNote(assignee: ResponsibleInfo) {
  if (assignee.has_commission_plan) {
    return {
      label: 'Por regra/categoria',
      color: 'primary' as const,
      icon: 'i-lucide-list-checks'
    }
  }

  return {
    label: 'Sem comissão',
    color: 'neutral' as const,
    icon: 'i-lucide-circle-off'
  }
}

// ─── Recalculate ───────────────────────────────────────────────────────────────

const recalcModalOpen = ref(false)
const recalcEmployeeId = ref<string | null>(null)
const recalcMode = ref<'recalculate' | 'regenerate'>('recalculate')

function requestRecalculate(assignee: ResponsibleInfo, mode: 'recalculate' | 'regenerate' = 'recalculate') {
  recalcEmployeeId.value = assignee.employee_id
  recalcMode.value = mode
  recalcModalOpen.value = true
}

// ─── Manual commission override (docs/finance/commissions-manual-override.md) ──
// Applies/removes an existing commission configuration (not a typed-in
// rate) for one employee, scoped to this OS — the configuration can have
// several rules by category, same as a normal assignment would.

const commissionPlanSelectItems = computed(() =>
  commissionPlanOptions.value.map(plan => ({
    label: plan.currentVersion
      ? `${plan.name} (${plan.currentVersion.ruleCount} ${plan.currentVersion.ruleCount === 1 ? 'regra' : 'regras'}, ${plan.currentVersion.categoryCount} ${plan.currentVersion.categoryCount === 1 ? 'categoria' : 'categorias'})`
      : `${plan.name} (sem versão vigente)`,
    value: plan.id
  }))
)

const overrideSubmittingEmployeeId = ref<string | null>(null)

const pendingOverrideApply = ref<{ employeeId: string, name: string | null, isEdit: boolean } | null>(null)
const overrideSelectedPlanId = ref<string | undefined>(undefined)
const overrideApplyReason = ref('')
const overrideApplyValid = computed(() =>
  overrideApplyReason.value.trim().length > 0 && !!overrideSelectedPlanId.value
)

function requestApplyOverride(assignee: ResponsibleInfo) {
  pendingOverrideApply.value = {
    employeeId: assignee.employee_id,
    name: assignee.name,
    isEdit: !!assignee.override
  }
  overrideSelectedPlanId.value = assignee.override?.override_commission_plan_id ?? undefined
  overrideApplyReason.value = ''
}

function closeOverrideApplyModal() {
  if (overrideSubmittingEmployeeId.value) return
  pendingOverrideApply.value = null
  overrideSelectedPlanId.value = undefined
  overrideApplyReason.value = ''
}

async function confirmApplyOverride() {
  if (!pendingOverrideApply.value || !overrideApplyValid.value) return
  const { employeeId, name } = pendingOverrideApply.value
  overrideSubmittingEmployeeId.value = employeeId

  try {
    const { data } = await $fetch<{
      data: { recalculationLogEntry: { previous_amount: number, new_amount: number } | null }
    }>(`/api/service-orders/${props.orderId}/generate-commissions`, {
      method: 'POST',
      body: {
        employeeId,
        reason: overrideApplyReason.value.trim(),
        override: { action: 'apply', commissionPlanId: overrideSelectedPlanId.value }
      }
    })

    const entry = data.recalculationLogEntry
    toast.add({
      title: 'Comissão manual aplicada',
      description: entry
        ? `${name ?? 'Funcionário'}: ${formatCurrency(entry.previous_amount)} → ${formatCurrency(entry.new_amount)}`
        : undefined,
      color: 'success'
    })
    closeOverrideApplyModal()
    emit('recalculated')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao aplicar comissão manual',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    overrideSubmittingEmployeeId.value = null
  }
}

const pendingOverrideRemove = ref<{ employeeId: string, name: string | null } | null>(null)
const overrideRemoveReason = ref('')
const overrideRemoveReasonValid = computed(() => overrideRemoveReason.value.trim().length > 0)

function requestRemoveOverride(assignee: ResponsibleInfo) {
  pendingOverrideRemove.value = { employeeId: assignee.employee_id, name: assignee.name }
  overrideRemoveReason.value = ''
}

function closeOverrideRemoveModal() {
  if (overrideSubmittingEmployeeId.value) return
  pendingOverrideRemove.value = null
  overrideRemoveReason.value = ''
}

async function confirmRemoveOverride() {
  if (!pendingOverrideRemove.value || !overrideRemoveReasonValid.value) return
  const { employeeId, name } = pendingOverrideRemove.value
  overrideSubmittingEmployeeId.value = employeeId

  try {
    const { data } = await $fetch<{
      data: { recalculationLogEntry: { previous_amount: number, new_amount: number } | null }
    }>(`/api/service-orders/${props.orderId}/generate-commissions`, {
      method: 'POST',
      body: { employeeId, reason: overrideRemoveReason.value.trim(), override: { action: 'remove' } }
    })

    const entry = data.recalculationLogEntry
    toast.add({
      title: 'Comissão manual removida',
      description: entry
        ? `${name ?? 'Funcionário'} volta ao plano padrão: ${formatCurrency(entry.previous_amount)} → ${formatCurrency(entry.new_amount)}`
        : undefined,
      color: 'success'
    })
    closeOverrideRemoveModal()
    emit('recalculated')
  } catch (error: unknown) {
    const err = error as { data?: { statusMessage?: string } }
    toast.add({
      title: 'Erro ao remover comissão manual',
      description: err?.data?.statusMessage || 'Tente novamente.',
      color: 'error'
    })
  } finally {
    overrideSubmittingEmployeeId.value = null
  }
}

// ─── Ações do card (menu ⋯) ────────────────────────────────────────────────────

const exportingEmployeeId = ref<string | null>(null)

async function exportCommissionPdf(assignee: ResponsibleInfo) {
  if (exportingEmployeeId.value) return
  exportingEmployeeId.value = assignee.employee_id
  try {
    const blob = await buildEmployeeCommissionPdf({
      orderNumber: props.order.number ?? null,
      employeeName: assignee.name ?? 'Funcionário',
      overridePlanName: assignee.override ? (assignee.override.override_commission_plan_name ?? 'configuração removida') : null,
      lines: assignee.item_breakdown,
      total: assignee.commission_amount
    })
    const safeName = (assignee.name ?? 'funcionario').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `comissao_OS${props.order.number ?? ''}_${safeName}.pdf`
    anchor.click()
    URL.revokeObjectURL(url)
  } catch {
    toast.add({ title: 'Erro ao exportar PDF da comissão', color: 'error' })
  } finally {
    exportingEmployeeId.value = null
  }
}

function getActionItems(assignee: ResponsibleInfo): DropdownMenuItem[][] {
  const busy = !!overrideSubmittingEmployeeId.value
  const manage: DropdownMenuItem[] = []

  if (props.canUpdate && assignee.has_commission_plan && !assignee.has_paid_commission) {
    manage.push({ label: 'Recalcular', icon: 'i-lucide-refresh-cw', onSelect: () => requestRecalculate(assignee) })
  }
  if (canRegenerate.value && assignee.has_commission_plan && assignee.has_paid_commission) {
    manage.push({ label: 'Estornar e regerar', icon: 'i-lucide-rotate-ccw', onSelect: () => requestRecalculate(assignee, 'regenerate') })
  }
  if (props.canUpdate && assignee.has_commission_plan) {
    manage.push({
      label: assignee.override ? 'Trocar comissão' : 'Aplicar comissão diferente',
      icon: 'i-lucide-sparkles',
      color: 'warning',
      disabled: busy,
      onSelect: () => requestApplyOverride(assignee)
    })
  }
  if (props.canUpdate && assignee.override) {
    manage.push({
      label: 'Remover comissão manual',
      icon: 'i-lucide-undo-2',
      color: 'error',
      disabled: busy,
      onSelect: () => requestRemoveOverride(assignee)
    })
  }

  const items: DropdownMenuItem[][] = [[
    {
      label: 'Exportar PDF',
      icon: 'i-lucide-file-down',
      disabled: exportingEmployeeId.value === assignee.employee_id,
      onSelect: () => { void exportCommissionPdf(assignee) }
    }
  ]]
  if (manage.length) items.push(manage)
  return items
}
</script>

<template>
  <UCard variant="subtle">
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-user-round-cog" class="size-4 text-primary" />
          <h3 class="font-semibold text-highlighted">
            Responsáveis e comissão
          </h3>
        </div>

        <div class="flex items-center gap-5 text-right">
          <UBadge
            v-if="releaseMode === 'full'"
            color="primary"
            variant="soft"
            size="xs"
            label="Liberada integralmente"
          />
          <div v-if="responsiblesInfo.length">
            <p class="text-[11px] uppercase tracking-wide text-muted">
              Total estimado
            </p>
            <USkeleton v-if="rulesLoading" class="ml-auto mt-1 h-5 w-20" />
            <p v-else class="text-base font-semibold leading-tight text-success">
              {{ formatCurrency(totalCommissionAmount) }}
            </p>
          </div>
          <div v-if="commissions.length">
            <p class="text-[11px] uppercase tracking-wide text-muted">
              Total lançado
            </p>
            <p class="text-base font-semibold leading-tight text-highlighted">
              {{ formatCurrency(totalLaunchedAmount) }}
            </p>
          </div>
        </div>
      </div>
    </template>

    <div class="space-y-4">
      <div
        v-if="!responsiblesInfo.length"
        class="rounded-xl border border-dashed border-default bg-elevated/40 px-4 py-8 text-center"
      >
        <UIcon name="i-lucide-users-round" class="mx-auto size-8 text-dimmed" />
        <p class="mt-3 text-sm font-medium text-highlighted">
          Nenhum responsável adicionado
        </p>
        <p class="mt-1 text-sm text-muted">
          Esta OS não possui responsáveis vinculados.
        </p>
      </div>

      <div
        v-if="responsiblesInfo.length"
        class="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3"
      >
        <article
          v-for="assignee in responsiblesInfo"
          :key="assignee.employee_id"
          class="flex flex-col overflow-hidden rounded-xl border border-default bg-default shadow-xs"
        >
          <div class="relative h-14 bg-primary/15">
            <UDropdownMenu
              :items="getActionItems(assignee)"
              :content="{ align: 'end' }"
            >
              <UButton
                icon="i-lucide-ellipsis-vertical"
                color="neutral"
                variant="ghost"
                size="sm"
                class="absolute right-2 top-2"
                aria-label="Ações da comissão"
                :loading="exportingEmployeeId === assignee.employee_id || overrideSubmittingEmployeeId === assignee.employee_id"
              />
            </UDropdownMenu>
          </div>

          <div class="-mt-8 flex flex-col items-center px-4 text-center">
            <div class="rounded-full bg-default p-1 shadow-sm">
              <UAvatar
                :text="getInitials(assignee.name)"
                size="3xl"
                class="font-semibold text-primary"
                :style="{ backgroundColor: 'color-mix(in srgb, var(--ui-primary) 18%, var(--ui-bg))' }"
              />
            </div>
            <h4 class="mt-2 max-w-full truncate text-sm font-semibold text-highlighted">
              {{ assignee.name ?? "Funcionário não encontrado" }}
            </h4>

            <div class="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
              <USkeleton v-if="rulesLoading" class="h-5 w-32 rounded-md" />
              <ServiceOrdersCommissionRulesPopover
                v-else-if="assignee.has_commission_plan"
                :rules="assignee.effectiveRules"
                :category-name-by-id="categoryNameById"
              >
                <UBadge
                  :color="getResponsibleCommissionNote(assignee).color"
                  variant="subtle"
                  size="sm"
                  :leading-icon="getResponsibleCommissionNote(assignee).icon"
                  :label="getResponsibleCommissionNote(assignee).label"
                />
              </ServiceOrdersCommissionRulesPopover>
              <UBadge
                v-else
                :color="getResponsibleCommissionNote(assignee).color"
                variant="subtle"
                size="sm"
                :leading-icon="getResponsibleCommissionNote(assignee).icon"
                :label="getResponsibleCommissionNote(assignee).label"
              />
              <UTooltip
                v-if="assignee.override"
                :text="`Motivo: ${assignee.override.reason} — aplicado por ${assignee.override.recalculated_by_name ?? assignee.override.recalculated_by_email ?? 'alguém'}`"
                :ui="{ content: 'h-auto max-w-64 py-1.5', text: 'whitespace-normal' }"
              >
                <UBadge
                  color="warning"
                  variant="subtle"
                  size="sm"
                  leading-icon="i-lucide-sparkles"
                  :label="`Manual: ${assignee.override.override_commission_plan_name ?? 'configuração removida'}`"
                />
              </UTooltip>
            </div>
          </div>

          <div class="mt-4 px-4 text-center">
            <ServiceOrdersCommissionBreakdownPopover
              :total="assignee.commission_amount ?? 0"
              :lines="assignee.item_breakdown"
              title="Comissão por item"
              empty-message="Nenhum item comissionado"
              :disabled="!assignee.item_breakdown.length"
            >
              <button
                type="button"
                class="w-full py-1"
                :class="assignee.item_breakdown.length ? 'cursor-pointer' : 'cursor-default'"
              >
                <USkeleton v-if="rulesLoading" class="mx-auto h-6 w-24" />
                <p v-else class="text-lg font-semibold text-highlighted">
                  {{ formatCurrency(assignee.commission_amount) }}
                </p>
                <p class="text-xs text-muted">
                  Comissão estimada
                </p>
              </button>
            </ServiceOrdersCommissionBreakdownPopover>
          </div>

          <div class="mt-3 px-4 pb-4">
            <UAccordion
              v-if="assignee.launched.length"
              :items="launchedAccordionItems"
              :ui="{ trigger: 'text-sm', body: 'pb-1' }"
            >
              <template #default>
                <span class="flex w-full items-center justify-between gap-3">
                  <span>Comissões lançadas ({{ assignee.launched.length }})</span>
                  <span class="font-semibold text-highlighted">{{ formatCurrency(assignee.launched_total) }}</span>
                </span>
              </template>
              <template #body>
                <ServiceOrdersDetailOSCommissionsCard
                  :commissions="assignee.launched"
                  :can-update="canUpdate"
                  @paid="emit('paid')"
                />
              </template>
            </UAccordion>
            <p v-else class="border-t border-default pt-3 text-center text-xs text-muted">
              Nenhuma comissão lançada
            </p>
          </div>
        </article>
      </div>

      <div v-if="orphanCommissions.length" class="space-y-2">
        <p class="text-xs font-medium uppercase tracking-wide text-muted">
          Comissões de funcionários que não são mais responsáveis desta OS
        </p>
        <ServiceOrdersDetailOSCommissionsCard
          :commissions="orphanCommissions"
          :employees="employees"
          show-employee-name
          :can-update="canUpdate"
          @paid="emit('paid')"
        />
      </div>
    </div>
  </UCard>

  <!-- Recalculate (preview + motivo) -->
  <ServiceOrdersOSCommissionsRecalcModal
    v-model:open="recalcModalOpen"
    :order-id="orderId"
    :entry-date="order.entry_date"
    :employee-id="recalcEmployeeId"
    :mode="recalcMode"
    @done="emit('recalculated')"
  />

  <!-- Apply/change manual commission override -->
  <AppConfirmModal
    :open="!!pendingOverrideApply"
    :title="pendingOverrideApply?.isEdit ? 'Trocar comissão manual' : 'Aplicar comissão diferente'"
    :confirm-label="pendingOverrideApply?.isEdit ? 'Trocar' : 'Aplicar'"
    confirm-color="warning"
    :loading="!!overrideSubmittingEmployeeId"
    :confirm-disabled="!overrideApplyValid"
    @update:open="(value: boolean) => !value && closeOverrideApplyModal()"
    @confirm="confirmApplyOverride"
  >
    <template #description>
      <div class="space-y-3">
        <p class="text-sm text-muted">
          Aplica uma configuração de comissão diferente da padrão para
          <strong class="text-highlighted">{{ pendingOverrideApply?.name ?? 'este funcionário' }}</strong>,
          só nesta OS — não muda a atribuição padrão dele em Financeiro > Comissões.
        </p>
        <p class="text-sm text-muted">
          Vale só para as categorias que essa configuração cobre. Se ela não
          cobrir alguma categoria dos itens desta OS, esses itens continuam
          na comissão padrão do funcionário — a configuração escolhida não
          substitui tudo, só sobrepõe onde ela tem uma regra.
        </p>
        <UFormField label="Configuração de comissão" required>
          <USelectMenu
            v-model="overrideSelectedPlanId"
            :items="commissionPlanSelectItems"
            value-key="value"
            placeholder="Selecione uma configuração"
            class="w-full"
          />
        </UFormField>
        <p class="text-sm text-muted">
          Só é possível aplicar/trocar comissões ainda não pagas.
        </p>
        <UFormField label="Motivo" required>
          <UTextarea
            v-model="overrideApplyReason"
            class="w-full"
            :rows="2"
            placeholder="Ex.: funcionário ficou até tarde neste serviço"
          />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>

  <!-- Remove manual commission override -->
  <AppConfirmModal
    :open="!!pendingOverrideRemove"
    title="Remover comissão manual"
    confirm-label="Remover"
    confirm-color="error"
    :loading="!!overrideSubmittingEmployeeId"
    :confirm-disabled="!overrideRemoveReasonValid"
    @update:open="(value: boolean) => !value && closeOverrideRemoveModal()"
    @confirm="confirmRemoveOverride"
  >
    <template #description>
      <div class="space-y-3">
        <p class="text-sm text-muted">
          Remove a comissão manual de
          <strong class="text-highlighted">{{ pendingOverrideRemove?.name ?? 'este funcionário' }}</strong>
          nesta OS — a comissão dele volta a usar a configuração padrão
          atribuída em Financeiro > Comissões.
        </p>
        <UFormField label="Motivo" required>
          <UTextarea
            v-model="overrideRemoveReason"
            class="w-full"
            :rows="2"
            placeholder="Ex.: OS revisada, comissão manual não se aplica mais"
          />
        </UFormField>
      </div>
    </template>
  </AppConfirmModal>
</template>
