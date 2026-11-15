// Exibição de payment_date (PR-15a / US-14): só o dia. 'YYYY-MM-DD' legado não desloca; instante ISO usa o fuso do navegador.
export function formatPaymentDate(value: string | null | undefined): string {
  if (!value) return '—'
  const raw = String(value).trim()
  const legacy = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (legacy) return `${legacy[3]}/${legacy[2]}/${legacy[1]}`
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return '—'
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}/${date.getFullYear()}`
}
