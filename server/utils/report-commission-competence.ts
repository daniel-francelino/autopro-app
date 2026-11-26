// Comissão por COMPETÊNCIA DA OS (regra do Lucro Mensal e da Visão Geral): o custo de comissão é o das comissões PAGAS das
// OS concluídas no período (qualquer data de pagamento); as despesas pagas excluem TODA despesa ligada a comissão.
// Dados vêm de report_overview (grupos de despesa) + report_profit_monthly_extras (migration 130).
import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney, toNumber } from './report-helpers'

export interface CommissionCompetenceRaw {
  commissionsByOrder?: unknown
  commissionsByOrderCount?: unknown
  commissionExpensesOtherGroups?: Record<string, { count?: unknown, amount?: unknown }> | null
  dailyCommission?: Record<string, unknown> | null
  /** 'YYYY-MM-01' -> comissões pagas das OS concluídas no mês e despesas de comissão pagas no mês. */
  monthlyCommission?: Record<string, { commissionsByOrder?: unknown, commissionExpenses?: unknown }> | null
  /** 'YYYY-MM-01' -> despesas pagas do mês (sem comissões, em Resultado) por comportamento da categoria (migration 134). */
  monthlyPaidByBehavior?: Record<string, { fixed?: unknown, variable?: unknown, unclassified?: unknown }> | null
}

export interface PaidGroupLike { group: string, count: number, amount: number }

export interface CommissionCompetence<G extends PaidGroupLike> {
  /** Comissões pagas das OS concluídas no período. */
  commissionsPaid: number
  commissionsPaidCount: number
  /** Despesas de comissão que saem das Despesas pagas (grupo sintético 'commissions' + outros grupos). */
  commissionExpensesPaid: number
  commissionExpensesCount: number
  /** Grupos pagos sem comissões (sem o sintético; outros grupos descontados). */
  paidGroups: G[]
  /** Ajuste do custo diário (dia -> delta). */
  dailyAdjust: Record<string, number>
}

export function computeCommissionCompetence<G extends PaidGroupLike>(paidRows: G[], raw: CommissionCompetenceRaw): CommissionCompetence<G> {
  const others = raw.commissionExpensesOtherGroups ?? {}
  const synthetic = paidRows.filter(g => g.group === 'commissions')
  const commissionExpensesPaid = roundMoney(
    synthetic.reduce((a, g) => a + g.amount, 0) + Object.values(others).reduce((a, g) => a + toNumber(g?.amount, 0), 0)
  )
  const commissionExpensesCount = synthetic.reduce((a, g) => a + g.count, 0) + Object.values(others).reduce((a, g) => a + toNumber(g?.count, 0), 0)
  const paidGroups = paidRows
    .filter(g => g.group !== 'commissions')
    .map((g) => {
      const c = others[g.group]
      return c ? { ...g, count: g.count - toNumber(c.count, 0), amount: roundMoney(g.amount - toNumber(c.amount, 0)) } : g
    })
    .filter(g => g.count > 0 || g.amount !== 0)
  const dailyAdjust: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw.dailyCommission ?? {})) dailyAdjust[String(k).slice(0, 10)] = toNumber(v, 0)
  return {
    commissionsPaid: roundMoney(toNumber(raw.commissionsByOrder, 0)),
    commissionsPaidCount: toNumber(raw.commissionsByOrderCount, 0),
    commissionExpensesPaid,
    commissionExpensesCount,
    paidGroups,
    dailyAdjust
  }
}

/** Chama a RPC de extras (migration 130). Essencial: falha = 500 (nunca critério misto de comissão). */
export async function loadCommissionCompetenceRaw(
  supabase: SupabaseClient,
  organizationId: string,
  from: string,
  to: string,
  excludedGroups: string[]
): Promise<CommissionCompetenceRaw> {
  const { data, error } = await supabase.rpc('report_profit_monthly_extras', {
    p_organization_id: organizationId,
    p_from: from,
    p_to: to,
    p_excluded_groups: excludedGroups
  })
  if (error) {
    console.error('[commission-competence] report_profit_monthly_extras falhou:', error.message)
    throw createError({ statusCode: 500, statusMessage: 'Erro ao calcular as comissões do período' })
  }
  return (data ?? {}) as CommissionCompetenceRaw
}
