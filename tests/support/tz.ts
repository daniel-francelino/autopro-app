// Fuso do PROCESSO por describe (PR-15a / C7). O vitest.config.ts fixa TZ=America/Sao_Paulo; produção provavelmente roda em UTC.
// Técnica: atribuir process.env.TZ em runtime faz o Node reiniciar o cache de fuso (vale para Date/Intl sem timeZone).
// Funciona porque o projeto "fast" roda em processos (pool forks); o `sanity` de cada arquivo confere o efeito.
// Uso: describe.each(PROCESS_TIME_ZONES)('... [TZ=%s]', (tz) => { useProcessTimeZone(tz); ... })
import { afterAll, beforeAll } from 'vitest'

export const PROCESS_TIME_ZONES = ['America/Sao_Paulo', 'UTC'] as const

export function useProcessTimeZone(tz: string) {
  let previous: string | undefined
  beforeAll(() => {
    previous = process.env.TZ
    process.env.TZ = tz
  })
  afterAll(() => {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  })
}

/** Deslocamento local do processo, em minutos, para o instante dado (ex.: -180 em Brasília, 0 em UTC). */
export const processOffsetMinutes = (iso = '2026-11-15T12:00:00Z') => 0 - new Date(iso).getTimezoneOffset()
