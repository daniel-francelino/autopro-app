// Utilitários de teste para concorrência e para ordem de escritas no fake em memória.
// O fake executa cada consulta de forma atômica no momento do `await`, mas as chamadas de handlers
// disparados juntos (Promise.all) intercalam nos `await`: reproduz o check-then-act sem Postgres.
import type { FakeSupabase } from './fake-supabase'

/** Dispara os thunks "ao mesmo tempo" e devolve todos os resultados (nunca rejeita pelos handlers). */
export function concurrently<T>(...thunks: Array<() => Promise<T>>): Promise<T[]> {
  return Promise.all(thunks.map(t => t()))
}

/** Sequência "tabela:operação" das escritas registradas pelo fake, na ordem em que ocorreram. */
export function writeOrder(fake: FakeSupabase, tables?: string[]): string[] {
  return fake.writes.filter(w => !tables || tables.includes(w.table)).map(w => `${w.table}:${w.op}`)
}
