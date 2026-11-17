// Filtro único por campo de data do relatório de comissões (PR-6 / US-05).
// Usado pela listagem/KPI/gráfico (reports/commissions.get.ts) e pela exportação geral.
//  - entry: data de entrada da OS (bônus sem OS: reference_date, como antes). Padrão.
//  - generation: reference_date do registro (todos: comissões com/sem OS e bônus).
//  - payment: payment_date; registros SEM payment_date com status 'pending' continuam na LISTA
//    (cancelados e pagos legados sem data deixam de aparecer; P6-F1), mas BL-24 / D8 B os trata como
//    "pendentes sem data": ficam fora dos totais/KPI (tela e exportação) e sao sinalizados.
import { dayKeyBRT } from '../../lib/utils/brazil-time'

export type CommissionDateField = 'entry' | 'generation' | 'payment'

const FIELDS: readonly string[] = ['entry', 'generation', 'payment']

export function normalizeCommissionDateField(value: unknown): CommissionDateField {
  return typeof value === 'string' && FIELDS.includes(value) ? value as CommissionDateField : 'entry'
}

interface DateRecord {
  reference_date?: string | null
  payment_date?: string | null
  status?: string | null
  record_type?: string | null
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

export function matchesCommissionDateField(
  record: DateRecord,
  order: { entry_date?: string | null } | null | undefined,
  field: CommissionDateField,
  range: { dateFrom: Date | null, dateTo: Date | null }
): boolean {
  let day: string | null
  if (field === 'payment') {
    if (!record?.payment_date) return String(record?.status || '') === 'pending'
    day = toDay(record.payment_date)
  } else if (field === 'generation') {
    day = toDay(record?.reference_date)
  } else {
    day = String(record?.record_type || '') === 'bonus' ? toDay(record?.reference_date) : toDay(order?.entry_date)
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
  record: DateRecord & { order_entry_date?: string | null },
  field: CommissionDateField
): string {
  if (field === 'payment') return String(record?.payment_date || '')
  if (field === 'generation') return String(record?.reference_date || '')
  return String(record?.order_entry_date || record?.reference_date || '')
}
