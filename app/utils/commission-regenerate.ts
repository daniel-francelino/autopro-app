/**
 * Contrato do fluxo "estornar e regerar" comissões da OS (COM-6 / C1).
 * Puro: sem rede, testável. O modal faz as chamadas; aqui só se decide o que enviar.
 */

export type RegenerateCommissionRecord = {
  id: string
  employee_id: string | null
  status: string | null
}

export type RegenerateBody = {
  reason: string
  employeeId?: string
  referenceDate: string
}

/** Registros pagos a estornar antes de regerar (escopo: um funcionário ou todos). */
export function paidCommissionIdsToReverse(
  commissions: RegenerateCommissionRecord[] | null | undefined,
  employeeId?: string | null
): string[] {
  return (commissions ?? [])
    .filter(c => c.status === 'paid' && (!employeeId || c.employee_id === employeeId))
    .map(c => c.id)
}

/** Corpo do POST generate-commissions no modo de regeração: sempre com referenceDate e motivo. */
export function buildRegenerateBody(input: { reason: string, referenceDate: string, employeeId?: string | null }): RegenerateBody {
  const body: RegenerateBody = { reason: input.reason.trim(), referenceDate: input.referenceDate }
  if (input.employeeId) body.employeeId = input.employeeId
  return body
}
