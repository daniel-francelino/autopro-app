import type { H3Event } from 'h3'

/**
 * PR-14 (US-08): mudanças por registro de comissão na trilha de auditoria.
 * Grava tuplas compactas em `changes.extra.commission_records` (só id, funcionário, OS, op, status e valor;
 * nunca nome de funcionário) e MESCLA com o `extra` que o handler já gravou. Não faz I/O e nunca lança.
 */

export const MAX_COMMISSION_RECORDS = 100

export type CommissionRecordOp = 'create' | 'update' | 'delete' | 'reverse'
export type CommissionRecordSnapshot = { status: string, amount: number }
export type CommissionRecordChange = {
  id: string
  employee_id: string
  service_order_id?: string | null
  op: CommissionRecordOp
  before?: { status?: string | null, amount?: number | string | null }
  after?: { status?: string | null, amount?: number | string | null }
}

const OPS = new Set<string>(['create', 'update', 'delete', 'reverse'])

function snapshot(value: unknown): CommissionRecordSnapshot | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { status, amount } = value as { status?: unknown, amount?: unknown }
  const num = Number(amount)
  return { status: String(status ?? ''), amount: Number.isFinite(num) ? num : 0 }
}

function compact(change: CommissionRecordChange): Record<string, unknown> | null {
  if (!change || typeof change !== 'object' || !OPS.has(change.op)) return null
  const out: Record<string, unknown> = { id: String(change.id), employee_id: String(change.employee_id) }
  if (change.service_order_id) out.service_order_id = String(change.service_order_id)
  out.op = change.op
  const before = snapshot(change.before)
  const after = snapshot(change.after)
  if (before) out.before = before
  if (after) out.after = after
  return out
}

export function recordCommissionRecordChanges(event: H3Event | { context?: unknown } | null | undefined, changes: CommissionRecordChange[] | null | undefined): void {
  try {
    const ctx = (event as { context?: { audit?: { changes?: Record<string, unknown> } } } | null | undefined)?.context?.audit
    if (!ctx || !Array.isArray(changes)) return
    const items: Record<string, unknown>[] = []
    let total = 0
    for (const change of changes) {
      try {
        const item = compact(change)
        if (!item) continue
        total++
        if (items.length < MAX_COMMISSION_RECORDS) items.push(item)
      } catch { /* item inválido não bloqueia os demais */ }
    }
    if (!total) return
    const previous = ctx.changes ?? {}
    const previousExtra = (previous.extra && typeof previous.extra === 'object' ? previous.extra : {}) as Record<string, unknown>
    const prevRecords = Array.isArray(previousExtra.commission_records) ? previousExtra.commission_records as Record<string, unknown>[] : []
    const prevTotal = Number(previousExtra.commission_records_total) || prevRecords.length
    // Duas chamadas no mesmo request acumulam, respeitando o teto.
    const merged = [...prevRecords, ...items].slice(0, MAX_COMMISSION_RECORDS)
    const grandTotal = prevTotal + total
    const extra: Record<string, unknown> = { ...previousExtra, commission_records: merged, commission_records_total: grandTotal }
    if (grandTotal > MAX_COMMISSION_RECORDS) extra.commission_records_truncated = true
    ctx.changes = { ...previous, extra }
  } catch (err) {
    console.warn('[audit] recordCommissionRecordChanges ignorado:', (err as Error)?.message)
  }
}
