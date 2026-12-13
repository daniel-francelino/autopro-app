// V1: função pura da data de vigência da comissão (docs/architecture/comissoes-data-vigencia-plano.md, seção 3).
import { describe, expect, it } from 'vitest'
import {
  computeCommissionDueDate,
  isCommissionDueMode,
  isValidCommissionDueDay,
  isValidCommissionDueDays,
  COMMISSION_DUE_DEFAULTS,
  type CommissionDueRule
} from '../../../lib/utils/commission-due-date'
import { dayKeyBRT } from '../../../lib/utils/brazil-time'

const A = (day: number): CommissionDueRule => ({ mode: 'next_month_day', day, days: 30 })
const B = (days: number): CommissionDueRule => ({ mode: 'days_after', day: 5, days })

describe('computeCommissionDueDate: opção A (dia fixo do mês seguinte)', () => {
  it('padrão: dia 5 do mês seguinte', () => {
    expect(computeCommissionDueDate(COMMISSION_DUE_DEFAULTS, '2026-11-21')).toBe('2026-12-05')
  })
  it('virada de ano: dezembro vira janeiro do ano seguinte', () => {
    expect(computeCommissionDueDate(A(5), '2026-12-31')).toBe('2027-01-05')
    expect(computeCommissionDueDate(A(1), '2026-12-01')).toBe('2027-01-01')
  })
  it('evento em janeiro com dia 28 cai em fevereiro (bissexto ou não)', () => {
    expect(computeCommissionDueDate(A(28), '2026-01-31')).toBe('2026-02-28')
    expect(computeCommissionDueDate(A(28), '2028-01-31')).toBe('2028-02-28')
  })
  it('clamp defensivo de fim de mês (dia 29 a 31 fora do CHECK, mas a função não quebra)', () => {
    expect(computeCommissionDueDate(A(31), '2026-01-15')).toBe('2026-02-28')
    expect(computeCommissionDueDate(A(31), '2028-01-15')).toBe('2028-02-29')
    expect(computeCommissionDueDate(A(30), '2026-03-10')).toBe('2026-04-30')
    expect(computeCommissionDueDate(A(31), '2026-04-10')).toBe('2026-05-31')
  })
  it('evento no último dia do mês de 31 dias e de fevereiro', () => {
    expect(computeCommissionDueDate(A(5), '2026-01-31')).toBe('2026-02-05')
    expect(computeCommissionDueDate(A(5), '2026-02-28')).toBe('2026-03-05')
    expect(computeCommissionDueDate(A(5), '2028-02-29')).toBe('2028-03-05')
  })
  it('é sempre estritamente posterior ao evento', () => {
    for (const day of [1, 5, 15, 28]) {
      for (const ev of ['2026-01-01', '2026-02-28', '2026-06-30', '2026-12-31']) {
        expect(computeCommissionDueDate(A(day), ev) > ev).toBe(true)
      }
    }
  })
})

describe('computeCommissionDueDate: opção B (N dias corridos)', () => {
  it('soma N dias corridos', () => {
    expect(computeCommissionDueDate(B(30), '2026-11-21')).toBe('2026-12-21')
    expect(computeCommissionDueDate(B(1), '2026-11-30')).toBe('2026-12-01')
  })
  it('atravessa fevereiro e a virada de ano', () => {
    expect(computeCommissionDueDate(B(30), '2026-01-31')).toBe('2026-03-02')
    expect(computeCommissionDueDate(B(30), '2028-01-31')).toBe('2028-03-01')
    expect(computeCommissionDueDate(B(30), '2026-12-15')).toBe('2027-01-14')
    expect(computeCommissionDueDate(B(365), '2026-12-31')).toBe('2027-12-31')
  })
})

describe('computeCommissionDueDate: fuso BRT (o chamador converte o instante com dayKeyBRT)', () => {
  it('instante 01:30 UTC de 1/dez ainda é 30/nov em Brasília: vigência 05/dez', () => {
    const day = dayKeyBRT(new Date('2026-12-01T01:30:00Z'))
    expect(day).toBe('2026-11-30')
    expect(computeCommissionDueDate(A(5), day!)).toBe('2026-12-05')
  })
  it('instante 02:30 UTC de 1/jan é 31/dez em Brasília: vigência 05/jan do ano seguinte', () => {
    const day = dayKeyBRT(new Date('2027-01-01T02:30:00Z'))
    expect(day).toBe('2026-12-31')
    expect(computeCommissionDueDate(A(5), day!)).toBe('2027-01-05')
  })
  it('chave de dia passa direto, sem deslocamento de fuso', () => {
    expect(computeCommissionDueDate(B(30), dayKeyBRT('2026-11-21')!)).toBe('2026-12-21')
  })
})

describe('computeCommissionDueDate: entradas inválidas e validadores', () => {
  it('rejeita dia do evento inválido', () => {
    expect(() => computeCommissionDueDate(A(5), '2026-02-30')).toThrow()
    expect(() => computeCommissionDueDate(A(5), '21/11/2026')).toThrow()
    expect(() => computeCommissionDueDate(A(5), '')).toThrow()
  })
  it('rejeita regra inválida', () => {
    expect(() => computeCommissionDueDate(A(0), '2026-11-21')).toThrow()
    expect(() => computeCommissionDueDate(B(0), '2026-11-21')).toThrow()
    expect(() => computeCommissionDueDate(B(-3), '2026-11-21')).toThrow()
    expect(() => computeCommissionDueDate({ mode: 'x' as never, day: 5, days: 30 }, '2026-11-21')).toThrow()
  })
  it('validadores', () => {
    expect(isCommissionDueMode('next_month_day')).toBe(true)
    expect(isCommissionDueMode('days_after')).toBe(true)
    expect(isCommissionDueMode('x')).toBe(false)
    expect([1, 28].every(isValidCommissionDueDay)).toBe(true)
    expect([0, 29, 1.5, '5', null].some(isValidCommissionDueDay)).toBe(false)
    expect([1, 30, 365].every(isValidCommissionDueDays)).toBe(true)
    expect([0, -1, 366, 2.5, '30', null].some(isValidCommissionDueDays)).toBe(false)
  })
})
