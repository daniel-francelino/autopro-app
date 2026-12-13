import { dayKeyBRT } from '../../lib/utils/brazil-time'

// Exibição de payment_date (PR-15a / US-14): só o dia. 'YYYY-MM-DD' legado não desloca; instante ISO usa o dia em Brasília (independe do fuso do navegador).
export function formatPaymentDate(value: string | null | undefined): string {
  if (!value) return '—'
  const key = dayKeyBRT(String(value))
  if (!key) return '—'
  const [yyyy, mm, dd] = key.split('-')
  return `${dd}/${mm}/${yyyy}`
}
