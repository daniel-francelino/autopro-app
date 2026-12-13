// Filtro único por campo de data do relatório de comissões (PR-6 / US-05).
// Usado pela listagem/KPI/gráfico (reports/commissions.get.ts) e pela exportação geral.
//  - completion: data de conclusão da OS (completion_date; legado sem ela e OS ainda não finalizada usam a entrada;
//    bônus sem OS: reference_date). Mesma base da Receita bruta da Visão Geral. Deixou de ser o padrão (decisão do responsável, 2026-11-21).
//  - entry: data de entrada da OS (bônus sem OS: reference_date, como antes).
//  - due (canônico) / generation (alias legado, antes "Referência"): VIGÊNCIA efetiva do registro = COALESCE(due_date, reference_date)
//    (todos: comissões com/sem OS e bônus; bônus e legado sem backfill caem em reference_date).
//  - payment: PADRÃO (decisão do responsável, 2026-11-21; valor ausente/inválido cai aqui). HÍBRIDO: pago = dia do
//    payment_date (BRT); pendente = data de conclusão da OS (fallback entrada; bônus: reference_date), como em 'completion'.
//    Cancelados e pagos legados sem payment_date ficam fora (P6-F1). Não existe mais o grupo "pendentes sem data" (substitui BL-24 / D8 B).
import { dayKeyBRT } from '../../lib/utils/brazil-time'

export type CommissionDateField = 'completion' | 'entry' | 'generation' | 'due' | 'payment'

const FIELDS: readonly string[] = ['completion', 'entry', 'generation', 'due', 'payment']
const FINISHED_STATUSES: readonly string[] = ['completed', 'invoiced', 'delivered']

export function normalizeCommissionDateField(value: unknown): CommissionDateField {
  return typeof value === 'string' && FIELDS.includes(value) ? value as CommissionDateField : 'payment'
}

interface DateRecord {
  reference_date?: string | null
  due_date?: string | null
  payment_date?: string | null
  status?: string | null
  record_type?: string | null
}

/** Vigência efetiva da comissão: due_date gravada ou, na falta, reference_date. */
export function commissionEffectiveDue(record: { due_date?: string | null, reference_date?: string | null } | null | undefined): string | null {
  return toDay(record?.due_date || record?.reference_date)
}

// Chave de dia BRT ('YYYY-MM-DD' legado passa direto; ISO vira o dia em Brasília). PR-15a.
function toDay(value: unknown): string | null {
  return value ? dayKeyBRT(String(value)) : null
}

// Limites do filtro (Date local, de parseDateRange) -> chave 'YYYY-MM-DD' dos componentes locais.
function rangeKey(d: Date | null): string | null {
  if (!d) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

interface OrderDates { entry_date?: string | null, completion_date?: string | null, status?: string | null }

/** Dia de competência da OS: conclusão (fallback entrada) se finalizada; entrada nas demais. Mesma regra da Visão Geral. */
export function commissionOrderDay(order: OrderDates | null | undefined): string | null {
  if (!order) return null
  const finished = FINISHED_STATUSES.includes(String(order.status || ''))
  return toDay(finished ? (order.completion_date || order.entry_date) : order.entry_date)
}

export function matchesCommissionDateField(
  record: DateRecord,
  order: OrderDates | null | undefined,
  field: CommissionDateField,
  range: { dateFrom: Date | null, dateTo: Date | null }
): boolean {
  let day: string | null
  if (field === 'payment') {
    // Híbrido (decisão do responsável, 2026-11-21): pago = dia do pagamento; pendente = competência da OS (como Conclusão).
    // Pago sem payment_date e cancelado ficam fora (P6-F1).
    const status = String(record?.status || '')
    if (status === 'paid') day = toDay(record?.payment_date)
    else if (status === 'pending') day = String(record?.record_type || '') === 'bonus' ? toDay(record?.reference_date) : commissionOrderDay(order)
    else day = null
  } else if (field === 'generation' || field === 'due') {
    day = commissionEffectiveDue(record)
  } else if (field === 'entry') {
    day = String(record?.record_type || '') === 'bonus' ? toDay(record?.reference_date) : toDay(order?.entry_date)
  } else {
    day = String(record?.record_type || '') === 'bonus' ? toDay(record?.reference_date) : commissionOrderDay(order)
  }
  if (!day) return false
  const from = rangeKey(range.dateFrom)
  const to = rangeKey(range.dateTo)
  if (from && day < from) return false
  if (to && day > to) return false
  return true
}

// Valor usado pela ordenação sortBy=date. Vazio = sem data (fica por último em desc).
export function commissionSortDate(
  record: DateRecord & { order_entry_date?: string | null, order_completion_date?: string | null, order_status?: string | null },
  field: CommissionDateField
): string {
  if (field === 'payment' && String(record?.status || '') === 'paid') return String(record?.payment_date || '')
  if (field === 'payment' || field === 'completion') {
    return commissionOrderDay({ entry_date: record?.order_entry_date, completion_date: record?.order_completion_date, status: record?.order_status }) || String(record?.reference_date || '')
  }
  if (field === 'generation' || field === 'due') return commissionEffectiveDue(record) || ''
  return String(record?.order_entry_date || record?.reference_date || '')
}
