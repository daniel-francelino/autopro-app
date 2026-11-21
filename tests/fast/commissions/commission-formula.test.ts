import { describe, expect, it } from 'vitest'
import { commissionFormula } from '../../../app/utils/commission-display'

const norm = (s: string) => s.replace(/\u00a0/g, ' ')

describe('commissionFormula', () => {
  it('percentual coincidente mostra so a igualdade', () => {
    const r = commissionFormula({ type: 'percentage', base: 'revenue', percentage: 10, baseAmount: 200, amount: 20 })!
    expect(norm(r.formula)).toBe('Faturamento R$ 200,00 × 10% = R$ 20,00')
    expect(r.registeredLine).toBeNull()
  })
  it('percentual divergente mostra valor registrado separado', () => {
    const r = commissionFormula({ type: 'percentage', base: 'profit', percentage: 7.5, baseAmount: 200, amount: 5 })!
    expect(norm(r.formula)).toBe('Lucro R$ 200,00 × 7,5% = R$ 15,00')
    expect(norm(r.registeredLine!)).toBe('Valor liberado/registrado: R$ 5,00')
  })
  it('fixo com quantidade > 1 nao afirma igualdade com o registrado', () => {
    const r = commissionFormula({ type: 'fixed', base: null, percentage: null, baseAmount: 0, amount: 10, quantity: 3, itemCommissionAmount: 30 })!
    expect(norm(r.formula)).toBe('Valor fixo × 3 = R$ 30,00')
    expect(r.registeredLine).not.toBeNull()
  })
  it('fixo simples coincidente', () => {
    const r = commissionFormula({ type: 'fixed', base: null, percentage: null, baseAmount: 0, amount: 25, quantity: 1, itemCommissionAmount: 25 })!
    expect(norm(r.formula)).toBe('Valor fixo = R$ 25,00')
    expect(r.registeredLine).toBeNull()
  })
  it('tipo desconhecido retorna null', () => {
    expect(commissionFormula({ type: null, base: null, percentage: null, baseAmount: 0, amount: 1 })).toBeNull()
  })
})
