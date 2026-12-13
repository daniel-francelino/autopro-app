// PR-11 (US-15, US-17): resumo puro do resultado de lote (pagar/excluir comissões).
// Fonte da verdade é results[]; contagens do servidor só servem de fallback quando results está ausente/parcial.
// Nunca expõe a message técnica do servidor para códigos conhecidos (D-8).

export type CommissionBulkKind = 'pay' | 'delete'

export interface CommissionBulkRow {
  id: string
  status: string
  code: string | null
  text: string
  critical: boolean
}

export interface CommissionBulkSummary {
  kind: CommissionBulkKind
  okCount: number
  okIds: string[]
  failedRows: CommissionBulkRow[]
  ineligibleRows: CommissionBulkRow[]
  failedIds: string[]
  criticalCount: number
  hasCritical: boolean
  severity: 'success' | 'warning' | 'error'
  incomplete: boolean
}

const CODE_TEXT: Record<string, string> = {
  ALREADY_PAID: 'Esta comissão já está paga.',
  NOT_FOUND: 'Registro não encontrado. Ele pode ter sido excluído.',
  ALREADY_DELETED: 'Esta comissão já foi excluída ou foi alterada por outra pessoa.',
  STEP_FAILED: 'Não foi possível concluir esta operação. Tente novamente.',
  INELIGIBLE_TYPE: 'Tipo de registro não elegível: só comissões e bônus podem ser pagos em lote.',
  UNDO_FAILED: 'Possível inconsistência: o pagamento falhou e não foi possível desfazê-lo. O financeiro deve conferir o saldo e o extrato da conta.',
  REVERSAL_FAILED: 'Possível inconsistência: o estorno financeiro da exclusão falhou. O financeiro deve conferir o saldo e o extrato da conta.'
}

const GENERIC_TEXT = 'Não foi possível processar este item.'

export function getCommissionBulkCodeText(code?: string | null, message?: string | null): string {
  const known = typeof code === 'string' ? CODE_TEXT[code] : undefined
  if (known) return known
  const msg = typeof message === 'string' ? message.trim() : ''
  return msg || GENERIC_TEXT
}

type RawItem = { id?: unknown, registroId?: unknown, status?: unknown, code?: unknown, message?: unknown }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

export function summarizeCommissionBulkResult(
  kind: CommissionBulkKind,
  data: unknown,
  selectedIds: string[] = []
): CommissionBulkSummary {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const results: RawItem[] = Array.isArray(d.results) ? (d.results as RawItem[]).filter(r => r && typeof r === 'object') : []
  const okStatus = kind === 'pay' ? 'paid' : 'deleted'

  const okIds: string[] = []
  let okNoId = 0
  const failed: CommissionBulkRow[] = []
  const critical: CommissionBulkRow[] = []
  const ineligibleRows: CommissionBulkRow[] = []
  const seen = new Set<string>()

  for (const r of results) {
    const rawId = r.id ?? r.registroId
    const id = typeof rawId === 'string' && rawId ? rawId : ''
    if (id) seen.add(id)
    const status = String(r.status ?? '')
    const code = typeof r.code === 'string' && r.code ? r.code : null
    const row = (isCritical: boolean): CommissionBulkRow => ({
      id,
      status,
      code,
      text: getCommissionBulkCodeText(code, typeof r.message === 'string' ? r.message : null),
      critical: isCritical
    })
    if (status === okStatus) {
      if (id) okIds.push(id)
      else okNoId += 1
    } else if (status === 'critical') critical.push(row(true))
    else if (status === 'ineligible') ineligibleRows.push(row(false))
    else failed.push(row(false))
  }

  const resOk = okIds.length + okNoId
  const countOk = num(kind === 'pay' ? d.paidCount : d.deletedCount)
  const countFailed = num(d.failedCount)
  const countCritical = num(d.criticalCount)
  const countIneligible = kind === 'pay' ? num(d.ineligibleCount) : 0

  // results[] é a fonte; se ele contradiz alguma contagem (mais itens que o total), não é "incompleto".
  const contradicts = (resOk > countOk && countOk > 0)
    || failed.length > countFailed
    || critical.length > countCritical
    || ineligibleRows.length > countIneligible
  const countsTotal = countOk + countFailed + countCritical + countIneligible
  const resTotal = results.length
  let incomplete = resTotal === 0 ? countsTotal > 0 || !Array.isArray(d.results) : (!contradicts && resTotal < countsTotal)
  if (resTotal > 0 && selectedIds.length > 0 && selectedIds.some(id => !seen.has(id))) incomplete = true

  const okCount = incomplete && !contradicts ? Math.max(resOk, countOk) : resOk
  const failedCountTotal = incomplete && !contradicts ? Math.max(failed.length, countFailed) : failed.length
  const criticalCount = critical.length
  const failedRows = [...critical, ...failed]
  const hasCritical = criticalCount > 0

  let severity: CommissionBulkSummary['severity'] = 'success'
  if (hasCritical || (okCount === 0 && (failedRows.length > 0 || ineligibleRows.length > 0))) severity = 'error'
  else if (failedRows.length > 0 || failedCountTotal > 0 || ineligibleRows.length > 0 || incomplete) severity = 'warning'

  return {
    kind,
    okCount,
    okIds,
    failedRows,
    ineligibleRows,
    failedIds: failedRows.map(r => r.id).filter(Boolean),
    criticalCount,
    hasCritical,
    severity,
    incomplete
  }
}

/** Nova seleção: remove só os que deram certo; falhas, não elegíveis e ausentes do resultado permanecem. */
export function nextCommissionSelection(selectedIds: string[], summary: Pick<CommissionBulkSummary, 'okIds'>): string[] {
  const ok = new Set(summary.okIds)
  return selectedIds.filter(id => !ok.has(id))
}
