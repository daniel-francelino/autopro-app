import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import type { FinancialCategoryNameRecord, FinancialTransactionRecord, ProfitOrderRecord } from '../../types/reports'
import { assertValidDateRange, toNumber, qArr, normalizeStatusFilters, paginate, sortFactor, normalizeReportStatus } from '../../utils/report-helpers'
import { enforceReportAccess } from '../../utils/license'
import { calcRevenue } from '../../utils/report-revenue-base'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { DEFAULT_EXPENSE_GROUP, EXPENSE_GROUPS, expenseGroupLabel, isExpenseGroupKey } from '../../../lib/utils/expense-groups'

const UNCATEGORIZED_KEY = 'uncategorized'
const UNCATEGORIZED_META = { name: 'Sem categoria', icon: 'i-lucide-circle-help', color: '#64748b' }

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.costs', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'costs')

  const query = getQuery(event)

  assertValidDateRange(query.dateFrom, query.dateTo)
  const dateFrom = parseDateStart(query.dateFrom as string)
  const dateTo = parseDateEnd(query.dateTo as string)
  const categoryRaw = query.category && query.category !== 'all' ? String(query.category) : null
  const categoryIdsFromParam = categoryRaw && categoryRaw.includes(',') ? categoryRaw.split(',').map((v: string) => v.trim()).filter(Boolean) : []
  const categoryIds = qArr(query.categoryIds as string | string[] | undefined)
  const combinedCategoryIds = categoryIds.length > 0 ? categoryIds : categoryIdsFromParam
  const categoryFilter = combinedCategoryIds.length === 0 && categoryRaw ? categoryRaw : null
  const statusFilters = normalizeStatusFilters(query.status)
  const searchTerm = String(query.searchTerm || '').trim().toLowerCase()
  const sortBy = ['category', 'amount', 'percentage'].includes(query.sortBy as string) ? String(query.sortBy) : 'amount'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))
  const includeCategoryDetails = query.includeCategoryDetails === 'true'
  const selectedCategory = String(query.selectedCategory || '').trim()

  const [transactions, orders, categories] = await Promise.all([
    fetchAllOrganizationRows<FinancialTransactionRecord>(supabase, {
      table: 'financial_transactions',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'due_date' }
    }),
    fetchAllOrganizationRows<ProfitOrderRecord>(supabase, {
      table: 'service_orders',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'created_at' }
    }),
    fetchAllOrganizationRows<FinancialCategoryNameRecord>(supabase, {
      table: 'financial_categories',
      organizationId,
      columns: 'id, name, icon, color, expense_group',
      nullColumns: ['deleted_at']
    })
  ])

  const categoriesById = new Map<string, { name: string, icon: string, color: string }>(
    categories.map(c => [c.id, { name: c.name, icon: c.icon, color: c.color }])
  )

  function categoryMeta(categoryId: string) {
    if (categoryId === UNCATEGORIZED_KEY) return UNCATEGORIZED_META
    return categoriesById.get(categoryId) ?? UNCATEGORIZED_META
  }

  const expenseList = transactions.filter((t: FinancialTransactionRecord) => {
    if (t?.type !== 'expense') return false
    const st = normalizeReportStatus(t?.status)
    if (st === 'cancelled') return false
    if (statusFilters.length > 0 && !statusFilters.includes(st)) return false
    return true
  })

  // Despesas do período (e do filtro de status). Base das categorias disponíveis (CUS-10).
  const periodExpenses = expenseList.filter((t: FinancialTransactionRecord) => {
    const dueDate = t?.due_date ? new Date(`${t.due_date}T00:00:00`) : null
    if (!dueDate || Number.isNaN(dueDate.getTime())) return false
    if (dateFrom && dueDate < dateFrom) return false
    if (dateTo && dueDate > dateTo) return false
    return true
  })

  const availableCategories = (Array.from(new Set(periodExpenses.map((t: FinancialTransactionRecord) => String(t?.category_id || UNCATEGORIZED_KEY)))) as string[])
    .map(categoryId => ({ id: categoryId, ...categoryMeta(categoryId) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))

  const filteredExpenses = periodExpenses.filter((t: FinancialTransactionRecord) => {
    const cat = String(t?.category_id || UNCATEGORIZED_KEY)
    if (combinedCategoryIds.length > 0 && !combinedCategoryIds.includes(cat)) return false
    if (categoryFilter && cat !== categoryFilter) return false
    if (searchTerm) {
      const description = String(t?.description || '').toLowerCase()
      const categoryLabel = categoryMeta(cat).name.toLowerCase()
      if (!description.includes(searchTerm) && !categoryLabel.includes(searchTerm)) return false
    }
    return true
  })

  // Receita: mesma base da Visão Geral (report-revenue-base): OS finalizadas por data de conclusão (fallback: entrada),
  // dia civil BRT. O filtro de status vale só para a despesa, não para a receita (D1.3/D1.4).
  const revenue = calcRevenue(orders, {
    from: (query.dateFrom ? dayKeyBRT(String(query.dateFrom)) : null) ?? '0000-01-01',
    to: (query.dateTo ? dayKeyBRT(String(query.dateTo)) : null) ?? '9999-12-31'
  })

  const totalCosts = filteredExpenses.reduce((s: number, t: FinancialTransactionRecord) => s + toNumber(t?.amount, 0), 0)
  const totalRevenue = revenue.revenue

  // Despesas por grupo (BL-58), pagas x pendentes, como na Visão Geral. Informativo: não altera totalCosts.
  const groupAcc = new Map<string, { status: 'paid' | 'pending', group: string, count: number, amount: number }>()
  for (const t of filteredExpenses) {
    const cat = String(t?.category_id || UNCATEGORIZED_KEY)
    const rawGroup = cat === UNCATEGORIZED_KEY ? null : categoriesById.get(cat)?.expense_group
    const group = isExpenseGroupKey(rawGroup) ? rawGroup : DEFAULT_EXPENSE_GROUP
    const status = normalizeReportStatus(t?.status) === 'paid' ? 'paid' : 'pending'
    const key = `${status}:${group}`
    const row = groupAcc.get(key) ?? { status, group, count: 0, amount: 0 }
    row.count += 1
    row.amount += toNumber(t?.amount, 0)
    groupAcc.set(key, row)
  }
  const groupRows = (status: 'paid' | 'pending') => [...groupAcc.values()]
    .filter(r => r.status === status)
    .map(r => ({
      group: r.group,
      label: expenseGroupLabel(r.group),
      inResult: EXPENSE_GROUPS.find(g => g.key === r.group)?.inResult !== false,
      count: r.count,
      amount: r.amount
    }))
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
  const expensesByGroup = { paid: groupRows('paid'), pending: groupRows('pending') }
  const netProfit = totalRevenue - totalCosts
  const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0

  const categoryAmounts: Record<string, number> = {}
  for (const t of filteredExpenses) {
    const cat = String(t?.category_id || UNCATEGORIZED_KEY)
    categoryAmounts[cat] = (categoryAmounts[cat] || 0) + toNumber(t?.amount, 0)
  }

  const categoryRows = Object.entries(categoryAmounts).map(([categoryKey, amount]) => {
    const meta = categoryMeta(categoryKey)
    return {
      categoryKey,
      category: meta.name,
      icon: meta.icon,
      color: meta.color,
      amount,
      percentage: totalCosts > 0 ? (amount / totalCosts) * 100 : 0
    }
  })

  const factor = sortFactor(sortOrder)
  categoryRows.sort((a, b) => {
    if (sortBy === 'category') return a.category.localeCompare(b.category, 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'percentage') return (a.percentage - b.percentage) * factor
    return (a.amount - b.amount) * factor
  })

  const { data: categoryPage, pagination } = paginate(categoryRows, page, pageSize)

  const dailyMap: Record<string, { cost: number }> = {}
  for (const t of filteredExpenses) {
    const date = String(t?.due_date || '')
    if (!date) continue
    if (!dailyMap[date]) dailyMap[date] = { cost: 0 }
    dailyMap[date].cost += toNumber(t?.amount, 0)
  }
  const evolutionData = Object.entries(dailyMap).sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ name: date, ...v }))

  const responseData: Record<string, unknown> = {
    costsReport: {
      availableCategories,
      summary: { totalCosts, totalRevenue, netProfit, profitMargin, completedWithoutCompletionDate: revenue.basis.entryDateFallback },
      expensesByGroup,
      charts: { categories: categoryRows, evolution: evolutionData },
      table: {
        items: categoryPage,
        pagination,
        sort: { sortBy, sortOrder, status: statusFilters.length > 0 ? statusFilters.join(',') : 'all' }
      }
    }
  }

  if (includeCategoryDetails && selectedCategory) {
    const categoryEntries = filteredExpenses
      .filter((t: FinancialTransactionRecord) => String(t?.category_id || UNCATEGORIZED_KEY) === selectedCategory)
      .sort((a: FinancialTransactionRecord, b: FinancialTransactionRecord) => String(b?.due_date || '').localeCompare(String(a?.due_date || '')))
    const totalCategoryValue = categoryEntries.reduce((s: number, t: FinancialTransactionRecord) => s + toNumber(t?.amount, 0), 0)
    const selectedMeta = categoryMeta(selectedCategory)
    responseData.costsCategoryDetails = {
      categoryKey: selectedCategory,
      category: selectedMeta.name,
      icon: selectedMeta.icon,
      color: selectedMeta.color,
      totalItems: categoryEntries.length,
      totalValue: totalCategoryValue,
      items: categoryEntries.map((t: FinancialTransactionRecord) => ({
        id: t?.id, description: t?.description || 'No description', category: selectedMeta.name,
        amount: toNumber(t?.amount, 0), status: normalizeReportStatus(t?.status),
        type: String(t?.type || 'expense').toLowerCase(), due_date: t?.due_date || null,
        recurrence: t?.recurrence || null, is_installment: Boolean(t?.is_installment),
        current_installment: t?.current_installment ?? null, installment_count: t?.installment_count ?? null,
        notes: t?.notes || null
      }))
    }
  }

  return { data: responseData }
})
