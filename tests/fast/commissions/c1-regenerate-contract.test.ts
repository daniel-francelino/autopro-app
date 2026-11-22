// C1 (COM-6): contrato do fluxo "estornar e regerar" no OSCommissionsRecalcModal.
// O handler (referenceDate, P8-16) é coberto em pr8-recalc-diff.test.ts; aqui o contrato do que a tela envia.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildRegenerateBody, paidCommissionIdsToReverse } from '../../../app/utils/commission-regenerate'

const recs = [
  { id: 'r1', employee_id: 'e1', status: 'paid' },
  { id: 'r2', employee_id: 'e1', status: 'pending' },
  { id: 'r3', employee_id: 'e2', status: 'paid' }
]

describe('C1: contrato estornar e regerar', () => {
  it('corpo sempre leva motivo (trim) e referenceDate; employeeId só quando informado', () => {
    expect(buildRegenerateBody({ reason: '  motivo ', referenceDate: '2026-03-11' }))
      .toEqual({ reason: 'motivo', referenceDate: '2026-03-11' })
    expect(buildRegenerateBody({ reason: 'm', referenceDate: '2026-03-11', employeeId: 'e1' }))
      .toEqual({ reason: 'm', referenceDate: '2026-03-11', employeeId: 'e1' })
  })
  it('estorna só os pagos do escopo (todos ou um funcionário); pendente nunca', () => {
    expect(paidCommissionIdsToReverse(recs)).toEqual(['r1', 'r3'])
    expect(paidCommissionIdsToReverse(recs, 'e2')).toEqual(['r3'])
    expect(paidCommissionIdsToReverse([{ id: 'x', employee_id: 'e1', status: 'pending' }], 'e1')).toEqual([])
    expect(paidCommissionIdsToReverse(null)).toEqual([])
  })
  it('modal: estorna (DELETE com motivo) antes do POST generate-commissions com referenceDate', () => {
    const src = readFileSync('app/components/service-orders/OSCommissionsRecalcModal.vue', 'utf8')
    const del = src.indexOf('method: \'DELETE\'')
    const post = src.indexOf('/generate-commissions`, { method: \'POST\', body }')
    expect(del).toBeGreaterThan(0)
    expect(post).toBeGreaterThan(del)
    expect(src).toMatch(/\/api\/reports\/commissions\/\$\{id\}/)
    expect(src).toContain('Estornar e regerar')
    expect(src).toMatch(/UTooltip[\s\S]{0,200}Data de referência do novo registro[\s\S]{0,40}NÃO altera a vigência/)
  })
})
