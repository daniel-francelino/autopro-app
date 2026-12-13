// PR-15a (US-14 / Q-H / DA-3): utilitário único de fuso America/Sao_Paulo, calculado por Intl (sem '-03:00' fixo).
// Escrito ANTES do código (red). API PROPOSTA (o developer cria lib/utils/brazil-time.ts):
//   BUSINESS_TIME_ZONE = 'America/Sao_Paulo'
//   dayKeyBRT(value: string | Date | null | undefined): string | null
//       'YYYY-MM-DD' -> o próprio; ISO/Date -> 'YYYY-MM-DD' do dia em Brasília; vazio/inválido -> null
//   nowInstantIso(now?: Date): string   instante ISO (com offset ou Z) do agora; Date.parse(retorno) == now (±1s)
//   noonBRTIso(dayKey: string): string  instante "12:00 de Brasília" do dia (offset calculado por Intl)
// Cada teste de fuso roda com TZ do processo = America/Sao_Paulo e UTC (tests/support/tz.ts).
import { describe, expect, it } from 'vitest'
import { PROCESS_TIME_ZONES, processOffsetMinutes, useProcessTimeZone } from '../../support/tz'

type Mod = {
  BUSINESS_TIME_ZONE: string
  dayKeyBRT: (v: string | Date | null | undefined) => string | null
  nowInstantIso: (now?: Date) => string
  noonBRTIso: (dayKey: string) => string
}
const load = async (): Promise<Mod> => (await import('../../../lib/utils/brazil-time')) as unknown as Mod
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

describe.each(PROCESS_TIME_ZONES)('brazil-time [TZ do processo=%s]', (tz) => {
  useProcessTimeZone(tz)

  it('sanity: o TZ do processo foi aplicado (técnica de C7)', () => {
    expect(processOffsetMinutes()).toBe(tz === 'UTC' ? 0 : -180)
  })

  it('BT-01: usa o fuso fixo America/Sao_Paulo', async () => {
    expect((await load()).BUSINESS_TIME_ZONE).toBe('America/Sao_Paulo')
  })

  describe('BT-02: dayKeyBRT', () => {
    it.each([
      ['YYYY-MM-DD legado passa direto', '2026-11-15', '2026-11-15'],
      ['21:30 BRT em UTC (+00:00) pertence ao dia 15', '2026-11-16T00:30:00+00:00', '2026-11-15'],
      ['mesmo instante com Z', '2026-11-16T00:30:00Z', '2026-11-15'],
      ['mesmo instante com -03:00', '2026-11-15T21:30:00-03:00', '2026-11-15'],
      ['microssegundos do PostgREST', '2026-11-16T00:30:00.123456+00:00', '2026-11-15'],
      ['meio-dia BRT', '2026-03-20T12:00:00-03:00', '2026-03-20'],
      ['limite: 02:59:59.999Z ainda é o dia anterior', '2026-11-15T02:59:59.999Z', '2026-11-14'],
      ['limite: 03:00:00.000Z já é o dia', '2026-11-15T03:00:00.000Z', '2026-11-15'],
      ['limite superior: 02:59:59.999Z do dia seguinte ainda é o dia', '2026-11-16T02:59:59.999Z', '2026-11-15'],
      ['virada de mês: 21:30 BRT de 31/10', '2026-11-01T00:30:00Z', '2026-10-31'],
      ['virada de ano: 22:00 BRT de 31/12', '2027-01-01T01:00:00Z', '2026-12-31']
    ])('%s', async (_l, input, expected) => {
      expect((await load()).dayKeyBRT(input)).toBe(expected)
    })

    it('aceita Date', async () => {
      expect((await load()).dayKeyBRT(new Date('2026-11-16T00:30:00Z'))).toBe('2026-11-15')
    })

    it.each([[null], [undefined], [''], ['   '], ['lixo'], ['2026-13-45']])('valor vazio/inválido (%j) -> null, sem lançar', async (v) => {
      expect((await load()).dayKeyBRT(v as any)).toBeNull()
    })

    it('DA-3: offset por Intl, não -03:00 fixo (horário de verão histórico de 2018: -02:00)', async () => {
      // 2018-12-01T02:30Z = 00:30 de 01/12 em Brasília com DST (-02:00); com -03:00 fixo daria 30/11.
      expect((await load()).dayKeyBRT('2018-12-01T02:30:00Z')).toBe('2018-12-01')
    })
  })

  describe('BT-03: nowInstantIso', () => {
    it('é um ISO com zona e representa exatamente o instante dado', async () => {
      const now = new Date('2026-11-16T00:30:15.000Z')
      const out = (await load()).nowInstantIso(now)
      expect(out).toMatch(ISO_WITH_ZONE)
      expect(Math.abs(Date.parse(out) - now.getTime())).toBeLessThan(1000)
    })
    it('sem argumento usa o relógio atual', async () => {
      const out = (await load()).nowInstantIso()
      expect(out).toMatch(ISO_WITH_ZONE)
      expect(Math.abs(Date.parse(out) - Date.now())).toBeLessThan(5000)
    })
    it('nunca é só data (bug P1-9: dia UTC de 21:30 BRT)', async () => {
      expect((await load()).nowInstantIso(new Date('2026-11-16T00:30:00Z'))).not.toMatch(/^\d{4}-\d{2}-\d{2}$/)
    })
    it('o dia BRT do instante gerado é o dia de Brasília (15/11 às 21:30)', async () => {
      const { nowInstantIso, dayKeyBRT } = await load()
      expect(dayKeyBRT(nowInstantIso(new Date('2026-11-16T00:30:00Z')))).toBe('2026-11-15')
    })
  })

  describe('BT-04: noonBRTIso', () => {
    it('12:00 de Brasília = 15:00Z (sem DST) e dá o mesmo dia de volta', async () => {
      const { noonBRTIso, dayKeyBRT } = await load()
      const out = noonBRTIso('2026-03-20')
      expect(out).toMatch(ISO_WITH_ZONE)
      expect(Date.parse(out)).toBe(Date.parse('2026-03-20T15:00:00Z'))
      expect(dayKeyBRT(out)).toBe('2026-03-20')
    })
    it('DA-3: com DST histórico (2018-12-01, -02:00) o meio-dia é 14:00Z', async () => {
      expect(Date.parse((await load()).noonBRTIso('2018-12-01'))).toBe(Date.parse('2018-12-01T14:00:00Z'))
    })
    it.each([['2026-01-01'], ['2026-12-31'], ['2026-02-28']])('preserva o dia %s em qualquer fuso do processo', async (day) => {
      const { noonBRTIso, dayKeyBRT } = await load()
      expect(dayKeyBRT(noonBRTIso(day))).toBe(day)
    })
  })
})
