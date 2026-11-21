<script setup lang="ts">
import type { ServiceOrderRaw, ServiceOrderDetailFull } from '~/types/service-orders'
import {
  formatDate,
  formatPhone,
  PAYMENT_STATUS_COLOR,
  PAYMENT_STATUS_LABEL,
  PAYMENT_STATUS_ICON
} from '~/utils/service-orders'

const props = defineProps<{
  order: ServiceOrderRaw
  client?: ServiceOrderDetailFull['client']
  vehicle?: ServiceOrderDetailFull['vehicle']
  masterProduct?: ServiceOrderDetailFull['masterProduct']
}>()

type InfoField = {
  icon: string
  label: string
  value: string
  /** Classes do valor (ex.: destaque, quebra de linha). */
  valueClass?: string
}

const clientFields = computed<InfoField[]>(() => {
  const client = props.client
  const fields: InfoField[] = [
    { icon: 'i-lucide-id-card', label: 'Nome', value: client?.name ?? '—', valueClass: 'font-medium text-highlighted break-words' }
  ]
  const phone = client?.phone ?? client?.mobile_phone
  if (phone) fields.push({ icon: 'i-lucide-phone', label: 'Telefone', value: formatPhone(phone) })
  if (client?.email) fields.push({ icon: 'i-lucide-mail', label: 'E-mail', value: client.email, valueClass: 'break-all' })
  return fields
})

const vehicleFields = computed<InfoField[]>(() => {
  const vehicle = props.vehicle
  if (!vehicle) return []
  const fields: InfoField[] = [
    {
      icon: 'i-lucide-car-front',
      label: 'Modelo',
      value: [vehicle.brand, vehicle.model].filter(Boolean).join(' ') || '—',
      valueClass: 'font-medium text-highlighted break-words'
    },
    { icon: 'i-lucide-id-card', label: 'Placa', value: vehicle.license_plate ?? '—' }
  ]
  if (vehicle.year) fields.push({ icon: 'i-lucide-calendar-days', label: 'Ano', value: String(vehicle.year) })
  if (vehicle.color) fields.push({ icon: 'i-lucide-palette', label: 'Cor', value: vehicle.color, valueClass: 'capitalize' })
  if (vehicle.fuel_type) fields.push({ icon: 'i-lucide-fuel', label: 'Combustível', value: vehicle.fuel_type, valueClass: 'capitalize' })
  return fields
})
</script>

<template>
  <UCard variant="subtle">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-lucide-clipboard-list" class="size-4 text-primary" />
        <h3 class="font-semibold text-highlighted">
          Informações da OS
        </h3>
      </div>
    </template>

    <div class="@container space-y-5 text-sm">
      <!-- Cliente -->
      <section class="space-y-2">
        <h4 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          <UIcon name="i-lucide-user" class="size-3.5 text-primary" />
          Cliente
        </h4>
        <dl class="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
          <div
            v-for="field in clientFields"
            :key="field.label"
            class="flex items-start gap-3 rounded-xl bg-elevated/70 p-3"
          >
            <UIcon :name="field.icon" class="mt-0.5 size-4 shrink-0 text-primary" />
            <div class="min-w-0">
              <dt class="text-xs uppercase tracking-wide text-muted">
                {{ field.label }}
              </dt>
              <dd :class="field.valueClass">
                {{ field.value }}
              </dd>
            </div>
          </div>
        </dl>
      </section>

      <!-- Veículo -->
      <section v-if="vehicleFields.length" class="space-y-2">
        <h4 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          <UIcon name="i-lucide-car" class="size-3.5 text-primary" />
          Veículo
        </h4>
        <dl class="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
          <div
            v-for="field in vehicleFields"
            :key="field.label"
            class="flex items-start gap-3 rounded-xl bg-elevated/70 p-3"
          >
            <UIcon :name="field.icon" class="mt-0.5 size-4 shrink-0 text-primary" />
            <div class="min-w-0">
              <dt class="text-xs uppercase tracking-wide text-muted">
                {{ field.label }}
              </dt>
              <dd :class="field.valueClass">
                {{ field.value }}
              </dd>
            </div>
          </div>
        </dl>
      </section>

      <!-- Ordem de serviço -->
      <section class="space-y-2">
        <h4 class="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          <UIcon name="i-lucide-clipboard-list" class="size-3.5 text-primary" />
          Ordem de serviço
        </h4>
        <div class="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
          <div class="flex items-start gap-3 rounded-xl bg-elevated/70 p-3">
            <UIcon name="i-lucide-calendar-clock" class="mt-0.5 size-4 shrink-0 text-primary" />
            <div class="min-w-0">
              <p class="text-xs uppercase tracking-wide text-muted">
                Data de entrada
              </p>
              <p class="font-medium text-highlighted">
                {{ formatDate(order.entry_date) }}
              </p>
            </div>
          </div>
          <div class="flex items-start gap-3 rounded-xl bg-elevated/70 p-3">
            <UIcon name="i-lucide-calendar-range" class="mt-0.5 size-4 shrink-0 text-primary" />
            <div class="min-w-0">
              <p class="text-xs uppercase tracking-wide text-muted">
                Data prevista
              </p>
              <p class="font-medium text-highlighted">
                {{ formatDate(order.expected_date) }}
              </p>
            </div>
          </div>
          <div v-if="order.payment_status" class="flex items-start gap-3 rounded-xl bg-elevated/70 p-3">
            <UIcon name="i-lucide-wallet" class="mt-0.5 size-4 shrink-0 text-primary" />
            <div class="min-w-0">
              <p class="text-xs uppercase tracking-wide text-muted">
                Pagamento
              </p>
              <div class="mt-1 flex flex-wrap items-center gap-1.5">
                <UBadge
                  :color="PAYMENT_STATUS_COLOR[order.payment_status] ?? 'neutral'"
                  :label="PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status"
                  :leading-icon="PAYMENT_STATUS_ICON[order.payment_status]"
                  variant="subtle"
                />
                <UBadge
                  v-if="order.is_installment && order.installment_count"
                  color="info"
                  :label="`${order.installment_count}x`"
                  leading-icon="i-lucide-layers"
                  variant="outline"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <div v-if="masterProduct" class="rounded-xl border border-primary/20 bg-primary/5 p-4">
        <p class="flex items-center gap-2 text-xs uppercase tracking-wide text-primary/80">
          <UIcon name="i-lucide-box" class="size-3.5" />
          Produto master
        </p>
        <p class="mt-2 font-semibold text-highlighted">
          {{ masterProduct.name }}
        </p>
        <p v-if="masterProduct.description" class="mt-1 text-default">
          {{ masterProduct.description }}
        </p>
        <p v-if="masterProduct.notes" class="mt-2 text-xs text-muted">
          {{ masterProduct.notes }}
        </p>
      </div>

      <div v-if="order.reported_defect">
        <p class="mb-1 flex items-center gap-2 text-muted">
          <UIcon name="i-lucide-wrench" class="size-4 text-primary" />
          Defeito relatado
        </p>
        <p class="rounded-lg bg-elevated p-3 text-default">
          {{ order.reported_defect }}
        </p>
      </div>

      <div v-if="order.diagnosis">
        <p class="mb-1 flex items-center gap-2 text-muted">
          <UIcon name="i-lucide-clipboard-list" class="size-4 text-primary" />
          Diagnóstico
        </p>
        <p class="rounded-lg bg-elevated p-3 text-default">
          {{ order.diagnosis }}
        </p>
      </div>

      <div v-if="order.notes">
        <p class="mb-1 flex items-center gap-2 text-muted">
          <UIcon name="i-lucide-notebook-pen" class="size-4 text-primary" />
          Observações
        </p>
        <p class="rounded-lg bg-elevated p-3 text-default">
          {{ order.notes }}
        </p>
      </div>
    </div>
  </UCard>
</template>
