// Data de vigência da comissão (docs/architecture/comissoes-data-vigencia-plano.md, seção 3).
// Função pura: trabalha só com chaves de dia 'YYYY-MM-DD'. O CHAMADOR obtém o dia do evento em BRT (dayKeyBRT).

export const COMMISSION_DUE_MODES = ['next_month_day', 'days_after'] as const
export type CommissionDueMode = typeof COMMISSION_DUE_MODES[number]

export const COMMISSION_DUE_DEFAULTS = { mode: 'next_month_day', day: 5, days: 30 } as const

export const COMMISSION_DUE_DAY_MIN = 1
export const COMMISSION_DUE_DAY_MAX = 28
export const COMMISSION_DUE_DAYS_MAX = 365

export interface CommissionDueRule {
  mode: CommissionDueMode
  /** Opção A: dia do mês seguinte (1 a 28; clamp defensivo ao último dia do mês). */
  day: number
  /** Opção B: dias corridos após o evento (> 0). */
  days: number
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function pad(n: number, size = 2) {
  return String(n).padStart(size, '0')
}

function toKey(ms: number) {
  const d = new Date(ms)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

export function isCommissionDueMode(value: unknown): value is CommissionDueMode {
  return typeof value === 'string' && (COMMISSION_DUE_MODES as readonly string[]).includes(value)
}

export function isValidCommissionDueDay(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= COMMISSION_DUE_DAY_MIN && value <= COMMISSION_DUE_DAY_MAX
}

export function isValidCommissionDueDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= COMMISSION_DUE_DAYS_MAX
}

/** Calcula a vigência (dia 'YYYY-MM-DD') a partir da regra e do dia do evento. Lança Error se a entrada for inválida. */
export function computeCommissionDueDate(rule: CommissionDueRule, eventDayKey: string): string {
  const m = DAY_RE.exec(eventDayKey)
  if (!m) throw new Error(`Dia do evento inválido: ${eventDayKey}`)
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) {
    throw new Error(`Dia do evento inválido: ${eventDayKey}`)
  }

  if (rule.mode === 'next_month_day') {
    if (!Number.isInteger(rule.day) || rule.day < 1 || rule.day > 31) throw new Error(`Dia da regra inválido: ${rule.day}`)
    // Dia 0 do mês seguinte ao alvo = último dia do mês alvo (clamp de fim de mês).
    const lastDay = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate()
    return toKey(Date.UTC(y, mo, Math.min(rule.day, lastDay)))
  }

  if (rule.mode === 'days_after') {
    if (!Number.isInteger(rule.days) || rule.days <= 0) throw new Error(`Número de dias da regra inválido: ${rule.days}`)
    return toKey(Date.UTC(y, mo - 1, d + rule.days))
  }

  throw new Error(`Modo de vigência inválido: ${String(rule.mode)}`)
}
