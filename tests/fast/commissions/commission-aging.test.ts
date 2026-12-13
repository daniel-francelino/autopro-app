import { describe, expect, it } from 'vitest'
import {
  OLD_COMMISSION_THRESHOLD_DAYS,
  commissionDaysPending,
  isOldCommissionReference
} from '../../../lib/utils/commission-aging'

// 2026-11-21 12:00 BRT
const NOW = new Date('2026-11-21T15:00:00Z')

describe('commission-aging (BRT)', () => {
  it('conta dias civis entre referência e hoje', () => {
    expect(commissionDaysPending('2026-11-21', NOW)).toBe(0)
    expect(commissionDaysPending('2026-10-07', NOW)).toBe(45)
  })

  it('usa o dia de Brasília mesmo quando UTC já virou o dia', () => {
    // 2026-11-22T01:00Z = 21/11 22:00 BRT
    expect(commissionDaysPending('2026-11-21', new Date('2026-11-22T01:00:00Z'))).toBe(0)
  })

  it('é "antiga" somente acima do limite (> 45)', () => {
    expect(OLD_COMMISSION_THRESHOLD_DAYS).toBe(45)
    expect(isOldCommissionReference('2026-10-07', NOW)).toBe(false)
    expect(isOldCommissionReference('2026-10-06', NOW)).toBe(true)
  })

  it('referência vazia/inválida nunca é antiga', () => {
    expect(isOldCommissionReference(null, NOW)).toBe(false)
    expect(isOldCommissionReference('', NOW)).toBe(false)
    expect(isOldCommissionReference('xx', NOW)).toBe(false)
  })
})
