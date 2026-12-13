import { describe, expect, it } from 'vitest'
import { canShowOrderHistory, isForbiddenError } from '../../../app/utils/order-history-visibility'

describe('order-history-visibility', () => {
  it('sem orders.read esconde', () => {
    expect(canShowOrderHistory(false)).toBe(false)
  })
  it('com orders.read e sem erro mostra', () => {
    expect(canShowOrderHistory(true)).toBe(true)
    expect(canShowOrderHistory(true, null)).toBe(true)
  })
  it('403 esconde mesmo com orders.read (statusCode, status, response.status)', () => {
    expect(canShowOrderHistory(true, { statusCode: 403 })).toBe(false)
    expect(canShowOrderHistory(true, { status: 403 })).toBe(false)
    expect(canShowOrderHistory(true, { response: { status: 403 } })).toBe(false)
  })
  it('outros erros não são 403', () => {
    expect(isForbiddenError({ statusCode: 500 })).toBe(false)
    expect(isForbiddenError(undefined)).toBe(false)
  })
})
