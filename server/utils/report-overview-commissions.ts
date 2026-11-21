// Comissões na Visão Geral (custos). Cobertura completa das comissões (sem bônus):
//   - pagas      : employee_financial_records paid com payment_date no período (já entram em "Custo bruto"
//                  como despesa paga; aqui só para detalhar, NÃO somam de novo).
//   - pendentes  : registros pending de OS do período (finalizadas ou em andamento), por entry_date da OS.
//   - a lançar   : direito de comissão da OS (motor de planos) menos o que já foi lançado (pago + pendente),
//                  por entry_date da OS. OS cancelada, orçamento e excluída ficam de fora.
// Pendentes + a lançar compõem "Custo estimado". Valores de OS em andamento são estimativa (itens podem mudar).
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  toCommissionMonthStart,
  resolveEffectiveCommissionRules,
  getActiveOverridePlanIds,
  type ResolvedCommissionRule,
  type CommissionManualAdjustmentLogEntry
} from '../../lib/utils/employee-commission-engine'
import { resolveEmployeeCommissionRulesForEmployees, resolveCommissionPlanRules } from './employee-commission-plans'
import { computeEmployeeEntitlements } from './service-order-commissions'
import { fetchAllOrganizationRows } from './supabase-pagination'
import { normalizeReportStatus, roundMoney, toNumber } from './report-helpers'
import { dayKeyBRT } from '../../lib/utils/brazil-time'

export interface OverviewCommissions {
  paid: number
  paidCount: number
  pending: number
  pendingCount: number
  unlaunched: number
  unlaunchedOrders: number
}

const CALCULABLE_STATUSES = ['completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part']

interface OrderRow {
  id: string
  entry_date: string | null
  status: string | null
  items: unknown
  responsible_employees: unknown
  discount: unknown
  total_taxes_amount: unknown
  commission_manual_adjustments_log: unknown
}
interface RecordRow {
  employee_id: string | null
  service_order_id: string | null
  amount: number | string | null
  status: string | null
  payment_date: string | null
}

function responsibleIds(order: OrderRow): string[] {
  return Array.isArray(order.responsible_employees)
    ? (order.responsible_employees as { employee_id?: string | null }[])
        .map(r => String(r?.employee_id || ''))
        .filter(Boolean)
    : []
}

export async function computeOverviewCommissions(
  supabase: SupabaseClient,
  organizationId: string,
  fromKey: string,
  toKey: string
): Promise<OverviewCommissions> {
  const [allOrders, records, employees] = await Promise.all([
    fetchAllOrganizationRows<OrderRow>(supabase, {
      table: 'service_orders',
      organizationId,
      columns: 'id, entry_date, status, items, responsible_employees, discount, total_taxes_amount, commission_manual_adjustments_log',
      nullColumns: ['deleted_at'],
      order: { column: 'created_at' }
    }),
    fetchAllOrganizationRows<RecordRow>(supabase, {
      table: 'employee_financial_records',
      organizationId,
      columns: 'employee_id, service_order_id, amount, status, payment_date',
      nullColumns: ['deleted_at'],
      eq: { record_type: 'commission' },
      order: { column: 'reference_date' }
    }),
    fetchAllOrganizationRows<{ id: string }>(supabase, {
      table: 'employees',
      organizationId,
      columns: 'id',
      nullColumns: ['deleted_at']
    })
  ])

  const orders = allOrders.filter((o) => {
    const day = o.entry_date ? String(o.entry_date).slice(0, 10) : ''
    return day >= fromKey && day <= toKey && CALCULABLE_STATUSES.includes(String(o.status))
  })

  const result: OverviewCommissions = { paid: 0, paidCount: 0, pending: 0, pendingCount: 0, unlaunched: 0, unlaunchedOrders: 0 }

  // Pagas: por data de pagamento (dia BRT), igual à despesa em Custo bruto.
  for (const r of records) {
    if (normalizeReportStatus(r.status) !== 'paid') continue
    const day = r.payment_date ? dayKeyBRT(String(r.payment_date)) : null
    if (!day || day < fromKey || day > toKey) continue
    result.paid += toNumber(r.amount, 0)
    result.paidCount += 1
  }

  if (orders.length > 0) {
    // Lançado por OS+funcionário (pago + pendente) e pendentes das OS do período.
    const orderIds = new Set(orders.map(o => String(o.id)))
    const launched = new Map<string, number>()
    for (const r of records) {
      const orderId = String(r.service_order_id || '')
      if (!orderIds.has(orderId)) continue
      const status = normalizeReportStatus(r.status)
      if (status === 'cancelled') continue
      const amount = toNumber(r.amount, 0)
      const key = `${orderId}|${r.employee_id}`
      launched.set(key, (launched.get(key) ?? 0) + amount)
      if (status === 'pending') {
        result.pending += amount
        result.pendingCount += 1
      }
    }

    // Direito de comissão (motor de planos), com as regras vigentes no mês de entrada de cada OS.
    const activeEmployeeIds = new Set(employees.map(e => String(e.id)))
    const employeeIds = [...new Set(orders.flatMap(responsibleIds))].filter(id => activeEmployeeIds.has(id))
    const monthOf = (o: OrderRow) => toCommissionMonthStart(String(o.entry_date).slice(0, 10))
    const rulesByMonth = new Map<string, Map<string, ResolvedCommissionRule[]>>()
    await Promise.all([...new Set(orders.map(monthOf))].map(async (referenceDate) => {
      rulesByMonth.set(referenceDate, await resolveEmployeeCommissionRulesForEmployees(supabase, organizationId, employeeIds, referenceDate))
    }))

    const planRulesCache = new Map<string, ResolvedCommissionRule[]>()
    for (const order of orders) {
      const referenceDate = monthOf(order)
      const log = Array.isArray(order.commission_manual_adjustments_log)
        ? order.commission_manual_adjustments_log as CommissionManualAdjustmentLogEntry[]
        : []
      const planRules = new Map<string, ResolvedCommissionRule[]>()
      for (const planId of getActiveOverridePlanIds(log)) {
        const cacheKey = `${planId}|${referenceDate}`
        if (!planRulesCache.has(cacheKey)) {
          planRulesCache.set(cacheKey, await resolveCommissionPlanRules(supabase, organizationId, planId, referenceDate))
        }
        planRules.set(planId, planRulesCache.get(cacheKey)!)
      }
      const rules = resolveEffectiveCommissionRules(rulesByMonth.get(referenceDate) ?? new Map(), log, planRules)
      const entitlements = computeEmployeeEntitlements({
        order: order as unknown as Record<string, unknown>,
        activeEmployeeIds,
        rulesByEmployeeId: rules
      })
      let orderUnlaunched = 0
      for (const ent of entitlements) {
        const already = launched.get(`${order.id}|${ent.employeeId}`) ?? 0
        orderUnlaunched += Math.max(0, ent.totalAmount - already)
      }
      if (roundMoney(orderUnlaunched) > 0) {
        result.unlaunched += orderUnlaunched
        result.unlaunchedOrders += 1
      }
    }
  }

  return {
    ...result,
    paid: roundMoney(result.paid),
    pending: roundMoney(result.pending),
    unlaunched: roundMoney(result.unlaunched)
  }
}
