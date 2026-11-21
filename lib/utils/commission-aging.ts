import { dayKeyBRT } from './brazil-time'

// A commission pending for longer than this is flagged so the user can
// choose to backdate the payment to when the OS was actually completed,
// instead of silently recording it against today's competência.
export const OLD_COMMISSION_THRESHOLD_DAYS = 45

const DAY_MS = 1000 * 60 * 60 * 24

function dayNumber(dayKey: string): number {
  const [y, m, d] = dayKey.split('-').map(Number)
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1) / DAY_MS
}

/** Dias inteiros entre a referência e hoje (dia civil em America/Sao_Paulo). Referência inválida/vazia -> 0. */
export function commissionDaysPending(referenceDate: string | null | undefined, now: Date = new Date()): number {
  const ref = dayKeyBRT(referenceDate ?? null)
  const today = dayKeyBRT(now)
  if (!ref || !today) return 0
  return Math.floor(dayNumber(today) - dayNumber(ref))
}

export function isOldCommissionReference(referenceDate: string | null | undefined, now: Date = new Date()): boolean {
  return commissionDaysPending(referenceDate, now) > OLD_COMMISSION_THRESHOLD_DAYS
}
