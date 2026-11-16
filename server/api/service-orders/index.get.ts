import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { normalizeSearchText as normalizeString } from '../../utils/search'

/**
 * GET /api/service-orders
 * Lists service orders with filters, pagination and search.
 */

type ResponsibleEmployee = { employee_id?: string | null }

type ServiceOrderRow = {
  id: string
  number?: string | null
  status?: string | null
  payment_status?: string | null
  is_installment?: boolean | null
  installment_count?: number | null
  client_id?: string | null
  vehicle_id?: string | null
  master_product_id?: string | null
  employee_responsible_id?: string | null
  responsible_employees?: ResponsibleEmployee[] | null
  entry_date?: string | null
  reported_defect?: string | null
  total_amount?: number | null
  commission_amount?: number | null
}

function safeParseDate(value: unknown) {
  if (!value) return null
  const raw = String(value)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw + 'T00:00:00') : new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'orders.read', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)

  const query = getQuery(event)

  const cursor = Number.isFinite(Number(query.cursor)) ? Number(query.cursor) : 0
  const limitRaw = Number.isFinite(Number(query.limit)) ? Number(query.limit) : 20
  const limit = Math.min(Math.max(limitRaw, 5), 50)

  // Fetch base data in parallel
  const [ordersResult, clientsResult, vehiclesResult, employeesResult, masterProductsResult, installmentsResult] = await Promise.all([
    supabase.from('service_orders').select('*').eq('organization_id', organizationId).is('deleted_at', null).order('created_at', { ascending: false }),
    supabase.from('clients').select('id, name').eq('organization_id', organizationId).is('deleted_at', null),
    supabase.from('vehicles').select('id, brand, model, license_plate').eq('organization_id', organizationId).is('deleted_at', null),
    supabase.from('employees').select('id, name').eq('organization_id', organizationId).is('deleted_at', null),
    supabase.from('master_products').select('id, name').eq('organization_id', organizationId).is('deleted_at', null),
    supabase.from('service_order_installments').select('id, service_order_id, status, kind, amount').eq('organization_id', organizationId).is('deleted_at', null)
  ])

  const orders = ordersResult.data || []
  const clients = clientsResult.data || []
  const vehicles = vehiclesResult.data || []
  const employees = employeesResult.data || []
  const masterProducts = masterProductsResult.data || []
  const installments = installmentsResult.data || []

  // Build lookup maps
  const clientNameById = new Map(clients.map(c => [c.id, c.name]))
  const vehicleLabelById = new Map(vehicles.map((v) => {
    const label = [v.brand, v.model].filter(Boolean).join(' ').trim()
    return [v.id, label ? `${label} - ${v.license_plate || ''}`.trim() : (v.license_plate || '')]
  }))
  const employeeNameById = new Map(employees.map(e => [e.id, e.name]))
  const masterProductNameById = new Map(masterProducts.map(p => [p.id, p.name]))

  const installmentsByOrderId = new Map<string, { paid: number, total: number, plan_pending: number, allocated: number }>()
  for (const inst of installments) {
    const instOrderId = inst.service_order_id
    if (!instOrderId) continue
    const current = installmentsByOrderId.get(instOrderId) || { paid: 0, total: 0, plan_pending: 0, allocated: 0 }
    current.total += 1
    // Parcela de plano pendente (kind 'installment'; legado sem kind conta como plano). Adiantamento/avulso estornado não é plano.
    // Alocado: adiantamento/avulso de qualquer status (mesma base de process-payment e do detalhe).
    if (inst.kind === 'down_payment' || inst.kind === 'extra') current.allocated = Number((current.allocated + Number(inst.amount || 0)).toFixed(2))
    if (String(inst.status).toLowerCase() !== 'paid' && (!inst.kind || inst.kind === 'installment')) current.plan_pending += 1
    if (String(inst.status).toLowerCase() === 'paid') {
      current.paid += 1
    }
    installmentsByOrderId.set(instOrderId, current)
  }

  const totalAll = orders.length

  // Apply filters
  const searchTerm = normalizeString(query.searchTerm)
  const exactNumber = query.exactNumber ? String(query.exactNumber).trim() : ''
  const statusFilter = String(query.status || 'all')
  const clientIdFilter = String(query.clientId || 'all')
  const vehicleIdFilter = String(query.vehicleId || 'all')
  const responsibleIdFilter = String(query.responsibleId || 'all')
  const numberFilter = normalizeString(query.number)
  const useDateFilter = query.useDateFilter === 'true'
  const dateFrom = safeParseDate(query.dateFrom)
  const dateTo = safeParseDate(query.dateTo)

  const filtered = orders.filter((order: ServiceOrderRow) => {
    if (exactNumber) {
      return normalizeString(order.number) === exactNumber.toLowerCase()
    }

    const number = normalizeString(order.number)
    const clientName = normalizeString(clientNameById.get(order.client_id) || '')

    const searchMatch = !searchTerm || number.includes(searchTerm) || clientName.includes(searchTerm)
    const statusMatch = statusFilter === 'all' || order.status === statusFilter
    const clientMatch = clientIdFilter === 'all' || order.client_id === clientIdFilter
    const vehicleMatch = vehicleIdFilter === 'all' || order.vehicle_id === vehicleIdFilter

    let assigneeMatch = responsibleIdFilter === 'all'
    if (!assigneeMatch) {
      if (Array.isArray(order.responsible_employees)) {
        assigneeMatch = order.responsible_employees.some((a: ResponsibleEmployee) => a?.employee_id === responsibleIdFilter)
      } else if (order.employee_responsible_id) {
        assigneeMatch = order.employee_responsible_id === responsibleIdFilter
      }
    }

    const orderNumberMatch = !numberFilter || number.includes(numberFilter)

    let matchesDate = true
    if (useDateFilter && dateFrom && dateTo) {
      const orderDate = safeParseDate(order.entry_date)
      if (orderDate) {
        const startOfDay = new Date(dateFrom)
        startOfDay.setHours(0, 0, 0, 0)
        const endOfDay = new Date(dateTo)
        endOfDay.setHours(23, 59, 59, 999)
        matchesDate = orderDate >= startOfDay && orderDate <= endOfDay
      } else {
        matchesDate = false
      }
    }

    return searchMatch && statusMatch && clientMatch && vehicleMatch && assigneeMatch && orderNumberMatch && matchesDate
  })

  const totalFiltered = filtered.length
  const slice = filtered.slice(cursor, cursor + limit)
  const nextCursor = cursor + slice.length < totalFiltered ? cursor + slice.length : null

  // Check commissions for the current page
  const orderIds = slice.map((o: ServiceOrderRow) => o.id).filter(Boolean)
  let commissionsMap = new Map<string, boolean>()

  if (orderIds.length > 0) {
    const { data: commissions } = await supabase
      .from('employee_financial_records')
      .select('service_order_id')
      .eq('organization_id', organizationId)
      .eq('record_type', 'commission')
      .is('deleted_at', null)
      .in('service_order_id', orderIds)

    const commissionOrderIds = new Set((commissions || []).map(c => c.service_order_id))
    commissionsMap = new Map(orderIds.map(id => [id, commissionOrderIds.has(id)]))
  }

  const items = slice.map((order: ServiceOrderRow) => {
    const resolvedAssigneeId = order.employee_responsible_id
      || (Array.isArray(order.responsible_employees) && order.responsible_employees.length > 0
        ? order.responsible_employees[0]?.employee_id
        : '')

    return {
      id: order.id,
      number: order.number,
      status: order.status,
      payment_status: order.payment_status,
      is_installment: order.is_installment,
      installment_count: order.installment_count,
      client_id: order.client_id,
      client_name: clientNameById.get(order.client_id) || null,
      vehicle_id: order.vehicle_id,
      vehicle_label: vehicleLabelById.get(order.vehicle_id) || null,
      master_product_id: order.master_product_id,
      master_product_name: masterProductNameById.get(order.master_product_id) || null,
      employee_responsible_id: order.employee_responsible_id,
      responsible_name: resolvedAssigneeId ? employeeNameById.get(resolvedAssigneeId) || null : null,
      responsible_names: Array.isArray(order.responsible_employees) && order.responsible_employees.length > 0
        ? order.responsible_employees.map((e: ResponsibleEmployee) => employeeNameById.get(e.employee_id as string)).filter(Boolean)
        : resolvedAssigneeId && employeeNameById.get(resolvedAssigneeId)
          ? [employeeNameById.get(resolvedAssigneeId)]
          : [],
      responsible_employees: order.responsible_employees || [],
      entry_date: order.entry_date,
      reported_defect: order.reported_defect,
      total_amount: order.total_amount,
      commission_amount: order.commission_amount,
      has_commissions: commissionsMap.get(order.id) || false,
      installments_progress: installmentsByOrderId.get(order.id) || null
    }
  })

  return {
    data: {
      organization_id: organizationId,
      cursor,
      limit,
      nextCursor,
      totalAll,
      totalFiltered,
      items
    }
  }
})
