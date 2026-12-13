<script setup lang="ts">
import type { ServiceOrderDetailFull } from '~/types/service-orders'
import { formatCurrency, getItemTotal } from '~/utils/service-orders'
import type { CommissionBreakdownLine } from '../CommissionBreakdownPopover.vue'

type OrderItem = NonNullable<ServiceOrderDetailFull['order']['items']>[number]

const props = defineProps<{
  order: ServiceOrderDetailFull['order']
  employees: ServiceOrderDetailFull['employees']
}>()

const items = computed(() => props.order.items ?? [])

function getItemSource(item: OrderItem) {
  return item.product_id ? 'catalog' : 'manual'
}

function getItemCost(item: OrderItem) {
  return item.cost_price ?? item.cost_amount ?? 0
}

function getItemCommission(item: OrderItem) {
  return item.commission_total ?? item.total_commission ?? 0
}

function getItemCommissionLines(item: OrderItem): CommissionBreakdownLine[] {
  return (item.commissions ?? [])
    .map((c) => {
      const emp = props.employees.find(e => e.id === c.employee_id)
      const typeLabel
        = c.commission_type === 'percentage'
          ? `${c.commission_percentage}% • ${c.commission_base === 'profit' ? 'Lucro' : 'Faturamento'}`
          : `Valor fixo • ${c.commission_base === 'profit' ? 'Lucro' : 'Faturamento'}`
      return {
        label: emp?.name ?? 'Funcionário',
        sublabel: typeLabel,
        amount: Number(c.amount ?? 0)
      }
    })
}
</script>

<template>
  <UCard variant="subtle">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-lucide-package" class="size-4 text-primary" />
        <h3 class="font-semibold text-highlighted">
          Itens da OS
        </h3>
      </div>
    </template>

    <div
      v-if="!items.length"
      class="rounded-2xl border border-default bg-elevated/40 px-6 py-10 text-center"
    >
      <UIcon
        name="i-lucide-package-search"
        class="mx-auto size-10 text-dimmed"
      />
      <p class="mt-4 text-sm font-medium text-highlighted">
        Nenhum item registrado
      </p>
      <p class="mt-1 text-sm text-muted">
        Esta OS ainda não possui itens vinculados.
      </p>
    </div>

    <div v-else class="space-y-4">
      <div class="hidden overflow-x-auto lg:block">
        <table
          class="min-w-full divide-y divide-default overflow-hidden rounded-2xl border border-default bg-default text-sm"
        >
          <thead
            class="bg-elevated/70 text-left text-xs uppercase tracking-wide text-muted"
          >
            <tr>
              <th class="px-4 py-3 font-medium">
                Descrição
              </th>
              <th class="w-44 px-4 py-3 font-medium">
                Categoria
              </th>
              <th class="w-20 px-4 py-3 text-center font-medium">
                Qtd
              </th>
              <th class="w-32 px-4 py-3 text-right font-medium">
                Venda
              </th>
              <th class="w-32 px-4 py-3 text-right font-medium">
                Custo
              </th>
              <th class="w-32 px-4 py-3 text-right font-medium">
                Comissão
              </th>
              <th class="w-32 px-4 py-3 text-right font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr
              v-for="(item, index) in items"
              :key="`${index}-${item.name ?? item.description ?? 'item'}`"
            >
              <td class="px-4 py-3.5">
                <div class="flex items-center gap-2">
                  <UTooltip
                    :text="
                      getItemSource(item) === 'catalog'
                        ? 'Item do catálogo'
                        : 'Item manual'
                    "
                  >
                    <UIcon
                      :name="
                        getItemSource(item) === 'catalog'
                          ? 'i-lucide-package-check'
                          : 'i-lucide-pencil-ruler'
                      "
                      class="size-4 shrink-0"
                      :class="getItemSource(item) === 'catalog' ? 'text-primary' : 'text-muted'"
                    />
                  </UTooltip>
                  <span class="min-w-0 break-words font-medium text-highlighted">
                    {{ item.description || item.name || "—" }}
                  </span>
                </div>
              </td>
              <td class="px-4 py-3.5">
                <UBadge
                  v-if="item.category_name"
                  :label="item.category_name"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
                <span v-else class="text-muted">—</span>
              </td>
              <td class="px-4 py-3.5 text-center text-muted">
                {{ item.quantity }}
              </td>
              <td class="px-4 py-3.5 text-right text-muted">
                {{ formatCurrency(item.unit_price) }}
              </td>
              <td class="px-4 py-3.5 text-right text-muted">
                {{ formatCurrency(getItemCost(item)) }}
              </td>
              <td class="px-4 py-3.5 text-right font-semibold text-info">
                <ServiceOrdersCommissionBreakdownPopover
                  :total="getItemCommission(item)"
                  :lines="getItemCommissionLines(item)"
                  title="Comissão por funcionário"
                  empty-message="Nenhum funcionário responsável"
                  :disabled="!getItemCommissionLines(item).length"
                >
                  <span class="inline-flex cursor-default items-center gap-1">
                    {{ formatCurrency(getItemCommission(item)) }}
                    <UIcon
                      v-if="getItemCommissionLines(item).length"
                      name="i-lucide-info"
                      class="size-3 text-info/60"
                    />
                  </span>
                </ServiceOrdersCommissionBreakdownPopover>
              </td>
              <td class="px-4 py-3.5 text-right font-semibold text-highlighted">
                {{ formatCurrency(getItemTotal(item)) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="space-y-3 lg:hidden">
        <div
          v-for="(item, index) in items"
          :key="`${index}-${item.name ?? item.description ?? 'item-mobile'}`"
          class="rounded-2xl border border-default bg-default p-4 shadow-xs"
        >
          <div class="flex items-start gap-2">
            <UTooltip
              :text="
                getItemSource(item) === 'catalog'
                  ? 'Item do catálogo'
                  : 'Item manual'
              "
            >
              <UIcon
                :name="
                  getItemSource(item) === 'catalog'
                    ? 'i-lucide-package-check'
                    : 'i-lucide-pencil-ruler'
                "
                class="mt-0.5 size-4 shrink-0"
                :class="getItemSource(item) === 'catalog' ? 'text-primary' : 'text-muted'"
              />
            </UTooltip>

            <div class="min-w-0 flex-1 space-y-1.5">
              <p class="break-words font-medium text-highlighted">
                {{ item.description || item.name || "—" }}
              </p>
              <UBadge
                v-if="item.category_name"
                :label="item.category_name"
                color="neutral"
                variant="subtle"
                size="sm"
              />
            </div>
          </div>

          <dl class="mt-4 grid grid-cols-3 gap-2 text-center text-sm">
            <div class="rounded-xl bg-elevated/70 p-2.5">
              <dt class="text-xs uppercase tracking-wide text-muted">
                Qtd
              </dt>
              <dd class="mt-0.5 font-medium text-highlighted">
                {{ item.quantity }}
              </dd>
            </div>
            <div class="rounded-xl bg-elevated/70 p-2.5">
              <dt class="text-xs uppercase tracking-wide text-muted">
                Venda
              </dt>
              <dd class="mt-0.5 font-medium text-highlighted">
                {{ formatCurrency(item.unit_price) }}
              </dd>
            </div>
            <div class="rounded-xl bg-elevated/70 p-2.5">
              <dt class="text-xs uppercase tracking-wide text-muted">
                Custo
              </dt>
              <dd class="mt-0.5 font-medium text-highlighted">
                {{ formatCurrency(getItemCost(item)) }}
              </dd>
            </div>
          </dl>

          <div class="mt-3 flex items-center justify-between gap-3 rounded-xl bg-elevated/60 px-4 py-3 text-sm">
            <div>
              <p class="text-xs uppercase tracking-wide text-muted">
                Total do item
              </p>
              <p class="mt-0.5 font-semibold text-highlighted">
                {{ formatCurrency(getItemTotal(item)) }}
              </p>
            </div>
            <ServiceOrdersCommissionBreakdownPopover
              :total="getItemCommission(item)"
              :lines="getItemCommissionLines(item)"
              title="Comissão por funcionário"
              empty-message="Nenhum funcionário responsável"
              :disabled="!getItemCommissionLines(item).length"
            >
              <span
                class="inline-flex cursor-default items-center gap-1 text-xs font-medium text-info"
              >
                Com.: {{ formatCurrency(getItemCommission(item)) }}
                <UIcon
                  v-if="getItemCommissionLines(item).length"
                  name="i-lucide-info"
                  class="size-3 text-info/60"
                />
              </span>
            </ServiceOrdersCommissionBreakdownPopover>
          </div>
        </div>
      </div>
    </div>
  </UCard>
</template>
