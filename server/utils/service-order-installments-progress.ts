export type InstallmentsProgress = { paid: number, total: number, plan_count: number, allocated: number }

/**
 * Agregação por OS usada pela lista (GET /api/service-orders) em `installments_progress`:
 * paid/total = linhas ativas; plan_count = linhas `installment` de QUALQUER status (plano existe se > 0);
 * allocated = down_payment + extra de qualquer status (mesma base de process-payment e do detalhe).
 */
export function buildInstallmentsProgress(rows: Array<{ service_order_id?: unknown, status?: unknown, kind?: unknown, amount?: unknown }>): Map<string, InstallmentsProgress> {
  const byOrder = new Map<string, InstallmentsProgress>()
  for (const inst of rows) {
    const orderId = inst.service_order_id
    if (!orderId) continue
    const key = String(orderId)
    const current = byOrder.get(key) || { paid: 0, total: 0, plan_count: 0, allocated: 0 }
    current.total += 1
    if (inst.kind === 'installment') current.plan_count += 1
    if (inst.kind === 'down_payment' || inst.kind === 'extra') current.allocated = Number((current.allocated + Number(inst.amount || 0)).toFixed(2))
    if (String(inst.status).toLowerCase() === 'paid') current.paid += 1
    byOrder.set(key, current)
  }
  return byOrder
}
