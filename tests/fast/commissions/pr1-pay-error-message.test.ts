// PAY-15 (US-02, Q-K, O-4): mensagem de erro do pagamento individual no front, via helper puro.
// O helper `getCommissionPayErrorMessage` (lib/utils/commission-pay-error-message.ts) ainda NÃO existe: o developer
// o cria na PR-1 e o commissions.vue passa a usá-lo nos dois catch do pagamento individual. Hoje: red.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../../support/source-scan'

const load = async () => (await import('../../../lib/utils/commission-pay-error-message')).getCommissionPayErrorMessage

const ALREADY_PAID = 'Esta comissão já está paga.'
const GENERIC = 'Erro ao pagar comissão'

describe('PAY-15: getCommissionPayErrorMessage', () => {
  it.each([
    ['statusCode 409 (erro do $fetch/h3)', { statusCode: 409, statusMessage: ALREADY_PAID }],
    ['status 409 (FetchError)', { status: 409 }],
    ['response.status 409', { response: { status: 409 } }],
    ['data.statusCode 409', { data: { statusCode: 409 } }]
  ])('409 -> mensagem amigável: %s', async (_l, err) => {
    expect((await load())(err)).toBe(ALREADY_PAID)
  })

  it('500 com aviso de possível inconsistência -> repassa o statusMessage (O-2)', async () => {
    const msg = 'Falha ao pagar e ao desfazer. Possível inconsistência financeira no registro r1'
    expect((await load())({ statusCode: 500, statusMessage: msg })).toBe(msg)
    expect((await load())({ data: { statusCode: 500, statusMessage: msg } })).toBe(msg)
  })

  it.each([
    ['500', { statusCode: 500, statusMessage: 'boom' }],
    ['400', { statusCode: 400 }],
    ['sem status', new Error('x')],
    ['null', null],
    ['undefined', undefined]
  ])('demais erros -> toast genérico: %s', async (_l, err) => {
    expect((await load())(err)).toBe(GENERIC)
  })

  it('commissions.vue usa o helper no ponto de pagamento individual (varredura estática)', () => {
    const page = readFileSync(join(ROOT, 'app/pages/app/reports/commissions.vue'), 'utf8')
    // Todo pagamento unitário passa pelo modal (data + conta): um único ponto, dentro de um bloco catch.
    expect(page.match(/catch \((?:error|e|err)\) \{[^}]*getCommissionPayErrorMessage\(/g)?.length ?? 0).toBeGreaterThanOrEqual(1)
  })
})
