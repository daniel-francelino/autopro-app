import { defineEventHandler, getQuery } from 'h3'
import { getSupabaseAdminClient } from '../../utils/supabase'
import { requireAuthUser } from '../../utils/require-auth'
import { requireOrgPermission } from '../../utils/require-org-permission'
import { resolveOrganizationId } from '../../utils/organization'
import { fetchAllOrganizationRows } from '../../utils/supabase-pagination'
import type { FinancialCategoryNameRecord, FinancialTransactionRecord } from '../../types/reports'
import { assertValidDateRange, roundMoney, todayKeyBRT, toNumber, qArr, normalizeStatusFilters, paginate, sortFactor, normalizeReportStatus } from '../../utils/report-helpers'
import { enforceReportAccess } from '../../utils/license'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'
import { DEFAULT_EXPENSE_GROUP, categoryCountsInResult, expenseGroupLabel, isExpenseGroupKey } from '../../../lib/utils/expense-groups'

const UNCATEGORIZED_KEY = 'uncategorized'
const UNCATEGORIZED_META = { name: 'Sem categoria', icon: 'i-lucide-circle-help', color: '#64748b' }

// Despesa de comissão (ligada a um registro de comissão) que está em Pessoal sai como categoria/grupo próprios,
// como na Visão Geral: Pessoal não duplica as comissões e o total não muda.
const COMMISSIONS_KEY = 'commissions'
const COMMISSIONS_META = { name: 'Comissões', icon: 'i-lucide-hand-coins', color: '#8b5cf6' }
// Fora do Resultado: categorias com "entra no lucro" = não (campo da categoria; padrão sugerido pelo grupo). Listadas e somadas à parte.

type PaymentRecord = FinancialTransactionRecord & { payment_date?: string | null, commission_record?: boolean }
type CommissionRecord = {
  id?: string | null
  amount?: number | string | null
  status?: string | null
  due_date?: string | null
  reference_date?: string | null
  description?: string | null
  financial_transaction_id?: string | null
}
type OrderCostRecord = {
  status?: string | null
  total_cost_amount?: number | string | null
  completion_date?: string | null
  entry_date?: string | null
}
const COMPLETED_ORDER_STATUSES = ['completed', 'invoiced', 'delivered']

export default defineEventHandler(async (event) => {
  const authUser = await requireAuthUser(event)
  await requireOrgPermission(authUser.id, 'reports.costs', event)
  const supabase = getSupabaseAdminClient()
  const organizationId = await resolveOrganizationId(event, authUser.id)
  await enforceReportAccess(organizationId, 'costs')

  const query = getQuery(event)

  assertValidDateRange(query.dateFrom, query.dateTo)
  const categoryRaw = query.category && query.category !== 'all' ? String(query.category) : null
  const categoryIdsFromParam = categoryRaw && categoryRaw.includes(',') ? categoryRaw.split(',').map((v: string) => v.trim()).filter(Boolean) : []
  const categoryIds = qArr(query.categoryIds as string | string[] | undefined)
  const combinedCategoryIds = categoryIds.length > 0 ? categoryIds : categoryIdsFromParam
  const categoryFilter = combinedCategoryIds.length === 0 && categoryRaw ? categoryRaw : null
  const statusFilters = normalizeStatusFilters(query.status)
  const searchTerm = String(query.searchTerm || '').trim().toLowerCase()
  const sortBy = ['category', 'amount', 'percentage', 'paid', 'pending'].includes(query.sortBy as string) ? String(query.sortBy) : 'amount'
  const sortOrder: 'asc' | 'desc' = query.sortOrder === 'asc' ? 'asc' : 'desc'
  const page = Math.max(1, Math.floor(toNumber(query.page, 1)))
  const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(query.pageSize, 10))))
  const includeCategoryDetails = query.includeCategoryDetails === 'true'
  const selectedCategory = String(query.selectedCategory || '').trim()

  const [rawTransactions, commissionRecords, categories, orders] = await Promise.all([
    fetchAllOrganizationRows<PaymentRecord>(supabase, {
      table: 'financial_transactions',
      organizationId,
      nullColumns: ['deleted_at'],
      order: { column: 'due_date' }
    }),
    fetchAllOrganizationRows<CommissionRecord>(supabase, {
      table: 'employee_financial_records',
      organizationId,
      columns: 'id, amount, status, due_date, reference_date, description, financial_transaction_id',
      nullColumns: ['deleted_at'],
      eq: { record_type: 'commission' }
    }),
    fetchAllOrganizationRows<FinancialCategoryNameRecord>(supabase, {
      table: 'financial_categories',
      organizationId,
      columns: 'id, name, icon, color, expense_group, expense_behavior, counts_in_result',
      nullColumns: ['deleted_at']
    }),
    // Só o necessário para o custo das peças das OS (sem itens/JSON).
    fetchAllOrganizationRows<OrderCostRecord>(supabase, {
      table: 'service_orders',
      organizationId,
      columns: 'id, status, total_cost_amount, completion_date, entry_date',
      nullColumns: ['deleted_at'],
      order: { column: 'created_at' }
    })
  ])

  // Comissões lançadas e ainda não pagas não são despesas ainda (só viram despesa quando pagas): entram como "a pagar"
  // pela vigência (due_date, ou data de referência no legado), igual ao relatório de Comissões.
  const commissionTxIds0 = new Set(commissionRecords.map(r => String(r.financial_transaction_id ?? '')).filter(Boolean))
  const pendingCommissionRows: PaymentRecord[] = commissionRecords
    .filter(r => normalizeReportStatus(r.status) === 'pending' && !r.financial_transaction_id)
    .map(r => ({
      id: `commission-${r.id}`,
      type: 'expense',
      status: 'pending',
      amount: r.amount,
      due_date: r.due_date || r.reference_date || null,
      category_id: null,
      description: r.description || 'Comissão',
      commission_record: true
    }))
  const transactions: PaymentRecord[] = [...rawTransactions, ...pendingCommissionRows]

  const categoriesById = new Map<string, { name: string, icon: string, color: string, expense_group?: string | null, expense_behavior?: string | null, counts_in_result?: boolean | null }>(
    categories.map(c => [c.id, { name: c.name, icon: c.icon, color: c.color, expense_group: c.expense_group, expense_behavior: c.expense_behavior, counts_in_result: c.counts_in_result }])
  )

  const commissionTxIds = commissionTxIds0

  function rawGroupOf(t: FinancialTransactionRecord): string {
    if ((t as PaymentRecord).commission_record) return 'personnel'
    const cat = String(t?.category_id || '')
    const g = cat ? categoriesById.get(cat)?.expense_group : null
    return isExpenseGroupKey(g) ? g : DEFAULT_EXPENSE_GROUP
  }
  // Categoria exibida: comissão paga/pendente de Pessoal vira "Comissões"; o resto segue a categoria do lançamento.
  function keyOf(t: FinancialTransactionRecord): string {
    if ((t as PaymentRecord).commission_record) return COMMISSIONS_KEY
    if (rawGroupOf(t) === 'personnel' && commissionTxIds.has(String(t?.id ?? ''))) return COMMISSIONS_KEY
    return String(t?.category_id || UNCATEGORIZED_KEY)
  }
  // Data de referência: paga = data de pagamento (legado sem ela cai no vencimento); pendente = vencimento.
  function refDay(t: PaymentRecord): string | null {
    const raw = normalizeReportStatus(t?.status) === 'paid' ? (t.payment_date || t.due_date) : t.due_date
    return raw ? String(raw).slice(0, 10) : null
  }

  function categoryMeta(categoryId: string) {
    if (categoryId === COMMISSIONS_KEY) return COMMISSIONS_META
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
  const fromKey = query.dateFrom ? dayKeyBRT(String(query.dateFrom)) : null
  const toKey = query.dateTo ? dayKeyBRT(String(query.dateTo)) : null
  const periodExpenses = expenseList.filter((t: PaymentRecord) => {
    const day = refDay(t)
    if (!day) return false
    if (fromKey && day < fromKey) return false
    if (toKey && day > toKey) return false
    return true
  })

  const availableCategories = (Array.from(new Set(periodExpenses.map((t: FinancialTransactionRecord) => keyOf(t)))) as string[])
    .map(categoryId => ({ id: categoryId, ...categoryMeta(categoryId) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))

  const matchesFilters = (t: FinancialTransactionRecord) => {
    const cat = keyOf(t)
    if (combinedCategoryIds.length > 0 && !combinedCategoryIds.includes(cat)) return false
    if (categoryFilter && cat !== categoryFilter) return false
    if (searchTerm) {
      const description = String(t?.description || '').toLowerCase()
      const categoryLabel = categoryMeta(cat).name.toLowerCase()
      if (!description.includes(searchTerm) && !categoryLabel.includes(searchTerm)) return false
    }
    return true
  }
  const filteredExpenses = periodExpenses.filter(matchesFilters)

  // Totais: pagas e pendentes DENTRO do Resultado, e o que está fora dele (investimento, dívidas, retirada, peças),
  // somado à parte e só informativo. Mesmas regras da Visão Geral. totalCosts = tudo o que o filtro mostra.
  const num = (t: FinancialTransactionRecord) => toNumber(t?.amount, 0)
  const isPaid = (t: FinancialTransactionRecord) => normalizeReportStatus(t?.status) === 'paid'
  const outside = (t: FinancialTransactionRecord) => !(t as PaymentRecord).commission_record && !categoryCountsInResult(categoriesById.get(String(t?.category_id || '')) ?? { expense_group: DEFAULT_EXPENSE_GROUP })
  const sumOf = (rows: FinancialTransactionRecord[]) => roundMoney(rows.reduce((a, t) => a + num(t), 0))
  const isCommission = (t: FinancialTransactionRecord) => keyOf(t) === COMMISSIONS_KEY
  const paidIn = filteredExpenses.filter(t => isPaid(t) && !outside(t))
  const paidInCommissions = paidIn.filter(isCommission)
  const paidInExpenses = paidIn.filter(t => !isCommission(t))
  const paidOutsideRows = filteredExpenses.filter(t => isPaid(t) && outside(t))
  // Despesas pagas (as mesmas de `paidExpenses`: dentro do resultado e sem comissões) separadas pelo comportamento da categoria.
  const behaviorOf = (t: FinancialTransactionRecord): 'fixed' | 'variable' | 'unclassified' => {
    const b = categoriesById.get(String(t?.category_id || ''))?.expense_behavior
    return b === 'fixed' || b === 'variable' ? b : 'unclassified'
  }
  const paidByBehavior = {
    fixed: paidInExpenses.filter(t => behaviorOf(t) === 'fixed'),
    variable: paidInExpenses.filter(t => behaviorOf(t) === 'variable'),
    unclassified: paidInExpenses.filter(t => behaviorOf(t) === 'unclassified')
  }
  // A pagar = tudo o que não foi pago, pela vigência (vencimento) dentro do período, de qualquer grupo.
  const pendingAll = filteredExpenses.filter(t => !isPaid(t))
  const pendingCommissionRows2 = pendingAll.filter(isCommission)
  const pendingExpenseRows = pendingAll.filter(t => !isCommission(t))
  const totalCosts = sumOf(filteredExpenses)

  // Peças das OS finalizadas no período (data de conclusão; legado sem ela, entrada): mesmo número do custo bruto da
  // Visão Geral. Só faz sentido sem filtro de categoria, busca ou status (não é um lançamento financeiro).
  const hasExpenseFilters = Boolean(combinedCategoryIds.length || categoryFilter || searchTerm || statusFilters.length)
  const partsOrders = hasExpenseFilters
    ? null
    : orders.filter((o) => {
        if (!COMPLETED_ORDER_STATUSES.includes(String(o.status ?? ''))) return false
        const raw = o.completion_date || o.entry_date
        const day = raw ? String(raw).slice(0, 10) : null
        if (!day) return false
        if (fromKey && day < fromKey) return false
        if (toKey && day > toKey) return false
        return true
      })
  const parts = partsOrders
    ? { amount: roundMoney(partsOrders.reduce((a, o) => a + toNumber(o.total_cost_amount, 0), 0)), count: partsOrders.length }
    : null

  // Despesas por grupo, pagas x pendentes. Comissões aparecem como grupo próprio (fora de Pessoal).
  const groupAcc = new Map<string, { status: 'paid' | 'pending', group: string, inResult: boolean, count: number, amount: number }>()
  for (const t of filteredExpenses) {
    const group = keyOf(t) === COMMISSIONS_KEY ? COMMISSIONS_KEY : rawGroupOf(t)
    const status = isPaid(t) ? 'paid' : 'pending'
    const inResult = group === COMMISSIONS_KEY ? true : !outside(t)
    const key = `${status}:${group}:${inResult}`
    const row = groupAcc.get(key) ?? { status, group, inResult, count: 0, amount: 0 }
    row.count += 1
    row.amount += num(t)
    groupAcc.set(key, row)
  }
  const groupRows = (status: 'paid' | 'pending') => [...groupAcc.values()]
    .filter(r => r.status === status)
    .map(r => ({
      group: r.group,
      label: r.group === COMMISSIONS_KEY ? COMMISSIONS_META.name : expenseGroupLabel(r.group),
      inResult: r.inResult,
      count: r.count,
      amount: r.amount
    }))
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
  const expensesByGroup = { paid: groupRows('paid'), pending: groupRows('pending') }

  // Por categoria: total, pago e pendente, e o grupo (para a tabela mostrar a que grupo cada uma pertence).
  const catAcc = new Map<string, { amount: number, paid: number, pending: number, groups: Map<string, number> }>()
  for (const t of filteredExpenses) {
    const cat = keyOf(t)
    const row = catAcc.get(cat) ?? { amount: 0, paid: 0, pending: 0, groups: new Map<string, number>() }
    row.amount += num(t)
    if (isPaid(t)) row.paid += num(t)
    else row.pending += num(t)
    const g = cat === COMMISSIONS_KEY ? COMMISSIONS_KEY : rawGroupOf(t)
    row.groups.set(g, (row.groups.get(g) ?? 0) + num(t))
    catAcc.set(cat, row)
  }

  const categoryRows = [...catAcc.entries()].map(([categoryKey, acc]) => {
    const meta = categoryMeta(categoryKey)
    // Grupo predominante da categoria (normalmente só há um).
    const group = [...acc.groups.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_EXPENSE_GROUP
    return {
      categoryKey,
      category: meta.name,
      icon: meta.icon,
      color: meta.color,
      group,
      groupLabel: group === COMMISSIONS_KEY ? 'Pessoal' : expenseGroupLabel(group),
      inResult: categoryKey === COMMISSIONS_KEY || categoryKey === UNCATEGORIZED_KEY ? true : categoryCountsInResult(categoriesById.get(categoryKey) ?? { expense_group: DEFAULT_EXPENSE_GROUP }),
      amount: acc.amount,
      paid: acc.paid,
      pending: acc.pending,
      percentage: totalCosts > 0 ? (acc.amount / totalCosts) * 100 : 0
    }
  })

  const factor = sortFactor(sortOrder)
  categoryRows.sort((a, b) => {
    if (sortBy === 'category') return a.category.localeCompare(b.category, 'pt-BR', { sensitivity: 'base' }) * factor
    if (sortBy === 'percentage') return (a.percentage - b.percentage) * factor
    if (sortBy === 'paid') return (a.paid - b.paid) * factor
    if (sortBy === 'pending') return (a.pending - b.pending) * factor
    return (a.amount - b.amount) * factor
  })

  const { data: categoryPage, pagination } = paginate(categoryRows, page, pageSize)

  // Evolução: últimos 12 meses (até o mês corrente, em Brasília), independente do período; respeita categoria, busca e status.
  const MONTH_LABELS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  const today = todayKeyBRT()
  const curYear = Number(today.slice(0, 4))
  const curMonth = Number(today.slice(5, 7))
  const monthly = new Map<string, { name: string, label: string, paid: number, pending: number, outside: number }>()
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(curYear, curMonth - 1 - i, 1))
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    monthly.set(key, { name: `${key}-01`, label: `${MONTH_LABELS[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`, paid: 0, pending: 0, outside: 0 })
  }
  for (const t of expenseList.filter(matchesFilters) as PaymentRecord[]) {
    const day = refDay(t)
    const bucket = day ? monthly.get(day.slice(0, 7)) : null
    if (!bucket) continue
    if (outside(t)) bucket.outside += num(t)
    else if (isPaid(t)) bucket.paid += num(t)
    else bucket.pending += num(t)
  }
  const evolutionData = [...monthly.values()]

  const responseData: Record<string, unknown> = {
    costsReport: {
      availableCategories,
      summary: {
        totalCosts,
        // Custos pagos (dentro do resultado): despesas, comissões e, à parte, as peças das OS.
        parts,
        paid: { amount: sumOf(paidIn), count: paidIn.length },
        paidExpenses: { amount: sumOf(paidInExpenses), count: paidInExpenses.length },
        paidCommissions: { amount: sumOf(paidInCommissions), count: paidInCommissions.length },
        // Despesas pagas por comportamento da categoria (fixa x variável). fixed + variable + unclassified = paidExpenses.
        paidByBehavior: {
          fixed: { amount: sumOf(paidByBehavior.fixed), count: paidByBehavior.fixed.length },
          variable: { amount: sumOf(paidByBehavior.variable), count: paidByBehavior.variable.length },
          unclassified: { amount: sumOf(paidByBehavior.unclassified), count: paidByBehavior.unclassified.length }
        },
        // Saídas pagas que não são custo da oficina (retirada, investimento, dívidas, compra de peças).
        paidOutside: { amount: sumOf(paidOutsideRows), count: paidOutsideRows.length },
        // A pagar: tudo que não foi pago pela vigência no período (despesas de qualquer grupo + comissões lançadas).
        pending: { amount: sumOf(pendingAll), count: pendingAll.length },
        pendingExpenses: { amount: sumOf(pendingExpenseRows), count: pendingExpenseRows.length },
        pendingCommissions: { amount: sumOf(pendingCommissionRows2), count: pendingCommissionRows2.length },
        paidWithoutPaymentDate: (filteredExpenses as PaymentRecord[]).filter(t => isPaid(t) && !t.payment_date).length
      },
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
      .filter((t: FinancialTransactionRecord) => keyOf(t) === selectedCategory)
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
      totalPaid: sumOf(categoryEntries.filter(isPaid)),
      totalPending: sumOf(categoryEntries.filter(t => !isPaid(t))),
      percentage: totalCosts > 0 ? (totalCategoryValue / totalCosts) * 100 : 0,
      groupLabel: categoryRows.find(r => r.categoryKey === selectedCategory)?.groupLabel ?? null,
      inResult: categoryRows.find(r => r.categoryKey === selectedCategory)?.inResult ?? true,
      items: categoryEntries.map((t: FinancialTransactionRecord) => ({
        id: t?.id, description: t?.description || 'No description', category: selectedMeta.name,
        amount: toNumber(t?.amount, 0), status: normalizeReportStatus(t?.status),
        type: String(t?.type || 'expense').toLowerCase(), due_date: t?.due_date || null, payment_date: (t as PaymentRecord)?.payment_date || null,
        recurrence: t?.recurrence || null, is_installment: Boolean(t?.is_installment),
        current_installment: t?.current_installment ?? null, installment_count: t?.installment_count ?? null,
        notes: t?.notes || null
      }))
    }
  }

  return { data: responseData }
})
