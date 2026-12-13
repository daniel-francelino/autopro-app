import { createError } from 'h3'
import type { SupabaseClient } from '@supabase/supabase-js'

type GetNextInstallmentNumberParams = {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
}

function readFailed(message: string) {
  return createError({ statusCode: 500, statusMessage: `Não foi possível ler os recebimentos da OS: ${message}` })
}

/**
 * Próximo número = maior installment_number entre as linhas ativas + 1 (não a contagem:
 * com lacunas, count+1 colidiria com um número já usado). O índice
 * `service_order_installments_service_order_id_number_key` (migration 20240101000077)
 * é único parcial só das linhas não excluídas, então o número de uma linha excluída
 * pode ser reaproveitado.
 */
export async function getNextInstallmentNumber({
  supabase,
  organizationId,
  orderId
}: GetNextInstallmentNumberParams): Promise<number> {
  const { data, error } = await supabase
    .from('service_order_installments')
    .select('installment_number')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .order('installment_number', { ascending: false })
    .limit(1)

  if (error) throw readFailed(error.message)

  const max = Number(data?.[0]?.installment_number || 0)
  return (Number.isFinite(max) ? max : 0) + 1
}

/**
 * "Recebido" da OS em centavos: mesma definição de recalculateServiceOrderPaymentStatus
 * (transações de entrada pagas e não excluídas ligadas às parcelas ativas da OS).
 * Erro de leitura lança 500 (nunca é tratado como zero).
 */
export async function getReceivedCents({
  supabase,
  organizationId,
  orderId
}: GetNextInstallmentNumberParams): Promise<number> {
  const { data: installments, error: installmentsError } = await supabase
    .from('service_order_installments')
    .select('id')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  if (installmentsError) throw readFailed(installmentsError.message)

  const ids = (installments || []).map(row => String(row.id))
  if (ids.length === 0) return 0

  const { data: transactions, error: transactionsError } = await supabase
    .from('financial_transactions')
    .select('amount')
    .eq('organization_id', organizationId)
    .eq('type', 'income')
    .eq('status', 'paid')
    .is('deleted_at', null)
    .in('service_order_installment_id', ids)

  if (transactionsError) throw readFailed(transactionsError.message)

  return (transactions || []).reduce((sum, row) => sum + Math.round(Number(row.amount || 0) * 100), 0)
}

/**
 * "Alocado" da OS em centavos: soma do amount de todas as linhas ativas de
 * service_order_installments (down_payment, extra e installment, em qualquer status,
 * inclusive a linha pendente que sobra após um estorno).
 */
export async function getAllocatedCents({
  supabase,
  organizationId,
  orderId
}: GetNextInstallmentNumberParams): Promise<number> {
  const { data, error } = await supabase
    .from('service_order_installments')
    .select('amount')
    .eq('service_order_id', orderId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)

  if (error) throw readFailed(error.message)

  return (data || []).reduce((sum, row) => sum + Math.round(Number(row.amount || 0) * 100), 0)
}

/**
 * Teto de um recebimento antecipado/avulso: valor > total - max(recebido, alocado) é
 * recusado (409). Em centavos inteiros; sem tolerância (o valor exato do saldo é aceito).
 * Não se aplica ao process-payment (lá vale soma das linhas = restante).
 * Não é transacional: veja assertOrderUnchanged para a trava otimista.
 */
export async function assertWithinOpenBalance(params: GetNextInstallmentNumberParams & { totalAmount: unknown, amount: number }): Promise<void> {
  const totalCents = Math.round(Number(params.totalAmount || 0) * 100)
  const receivedCents = await getReceivedCents(params)
  const allocatedCents = await getAllocatedCents(params)
  const openCents = totalCents - Math.max(receivedCents, allocatedCents)
  if (Math.round(params.amount * 100) > openCents) {
    const brl = (cents: number) => (Math.max(cents, 0) / 100).toFixed(2).replace('.', ',')
    throw createError({
      statusCode: 409,
      statusMessage: `O valor informado é maior que o saldo em aberto da OS (R$ ${brl(openCents)}). Total R$ ${brl(totalCents)}, já recebido R$ ${brl(receivedCents)}, já alocado em pagamentos/parcelas R$ ${brl(allocatedCents)}.`
    })
  }
}

/**
 * Trava otimista (DI-02): grava updated_by só se a OS ainda tem o updated_at lido no
 * início; sem linha afetada, outra requisição alterou a OS -> 409. Chamar depois do teto
 * e antes de qualquer escrita. Falso 409 possível: o trigger trg_service_orders_updated_at
 * move updated_at em QUALQUER update da OS (inclusive recalculateServiceOrderPaymentStatus
 * e syncOrderReleaseModeFromOrg de outra requisição). Na própria requisição a trava roda
 * antes dessas escritas, então não se auto-bloqueia.
 */
export async function assertOrderUnchanged(params: {
  supabase: SupabaseClient
  organizationId: string
  orderId: string
  readUpdatedAt: unknown
  userEmail: string | null
}): Promise<void> {
  const base = params.supabase
    .from('service_orders')
    .update({ updated_by: params.userEmail })
    .eq('id', params.orderId)
    .eq('organization_id', params.organizationId)
  const guarded = params.readUpdatedAt ? base.eq('updated_at', params.readUpdatedAt as string) : base.is('updated_at', null)

  const { data, error } = await guarded.select('id')
  if (error) throw createError({ statusCode: 500, statusMessage: error.message })
  if (!data || data.length === 0) {
    throw createError({ statusCode: 409, statusMessage: 'A OS foi alterada por outra operação. Recarregue e tente novamente.' })
  }
}
