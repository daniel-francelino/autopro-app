// Fuso de negócio único (America/Sao_Paulo), calculado por Intl (sem offset fixo). PR-15a / US-14.
export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo'

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function isValidDayKey(value: string): boolean {
  const m = DAY_RE.exec(value)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

function partsBRT(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)
  const out: Record<string, string> = {}
  for (const p of parts) out[p.type] = p.value
  return out
}

/** 'YYYY-MM-DD' passa direto; ISO/Date -> dia em Brasília; vazio/inválido -> null. */
export function dayKeyBRT(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    const p = partsBRT(value)
    return `${p.year}-${p.month}-${p.day}`
  }
  const raw = String(value).trim()
  if (!raw) return null
  if (DAY_RE.test(raw)) return isValidDayKey(raw) ? raw : null
  const d = new Date(raw)
  if (Number.isNaN(d.getTime())) return null
  const p = partsBRT(d)
  return `${p.year}-${p.month}-${p.day}`
}

const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T/

/** Data vinda de corpo de requisição: aceita só 'YYYY-MM-DD' ou ISO com hora (T); outros formatos ambíguos ('05/03/2026') -> null. */
export function strictDayKeyBRT(value: unknown): string | null {
  if (typeof value !== 'string') return value instanceof Date ? dayKeyBRT(value) : null
  const raw = value.trim()
  if (!DAY_RE.test(raw) && !ISO_DATETIME_RE.test(raw)) return null
  return dayKeyBRT(raw)
}

/** Instante ISO (UTC, com Z) do agora. */
export function nowInstantIso(now: Date = new Date()): string {
  return now.toISOString()
}

/** Instante "12:00 de Brasília" do dia, com offset calculado por Intl. */
export function noonBRTIso(dayKey: string): string {
  const m = DAY_RE.exec(dayKey)
  if (!m || !isValidDayKey(dayKey)) throw new Error(`Dia inválido: ${dayKey}`)
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)
  const p = partsBRT(new Date(guess))
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second))
  const offsetMs = asUtc - guess // negativo para Brasília
  return new Date(guess - offsetMs).toISOString()
}
