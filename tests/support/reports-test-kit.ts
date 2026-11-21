// Auxiliares dos testes de relatórios (Fase 0). Sem mocks: cada arquivo de teste mantém os seus vi.mock.
import { expect } from 'vitest'
import { fakeEvent, callHandler } from './handler-harness'

export const cookies = { 'sb-access-token': 'tok' }
export const range = { dateFrom: '2026-03-01', dateTo: '2026-03-31' }
export const GET = (name: string) => `server/api/reports/${name}.get.ts`
export const POST = (name: string) => `server/api/reports/${name}.post.ts`

// O padrão do "Filtrar por" de Comissões passou a ser Pagamento (2026-11-21). Os testes que caracterizam a base de
// conclusão da OS fixam 'completion' aqui; quem testa o padrão novo chama o handler direto (commissions-report-datefield).
const commissionsDefaults = (name: string): Record<string, unknown> =>
  name === 'commissions' || name === 'export-commissions' ? { dateField: 'completion' } : {}

/** GET 200 e devolve `body.data`. */
export async function getData(name: string, query: Record<string, unknown> = {}, withRange = true) {
  const r = await callHandler(GET(name), fakeEvent({ cookies, query: { ...(withRange ? range : {}), ...commissionsDefaults(name), ...query } }))
  expect(r.status, JSON.stringify(r.error ?? '')).toBe(200)
  return (r.body as { data: any }).data
}

export const callGet = (name: string, query: Record<string, unknown> = {}) =>
  callHandler(GET(name), fakeEvent({ cookies, query: { ...range, ...commissionsDefaults(name), ...query } }))

export const callPost = (name: string, body: Record<string, unknown> = {}) =>
  callHandler(POST(name), fakeEvent({ method: 'POST', cookies, body: { ...range, format: 'csv', ...commissionsDefaults(name), ...body } }))

/** Decodifica o CSV do export ({ success, data: { base64 } }) em linhas de células e rodapé. */
export function decodeCsv(res: Awaited<ReturnType<typeof callHandler>>) {
  expect(res.status, JSON.stringify(res.error ?? '')).toBe(200)
  const data = (res.body as { data: { base64: string } }).data
  const text = Buffer.from(data.base64, 'base64').toString('utf-8')
  const lines = text.split('\n')
  const parse = (line: string) => Array.from(line.matchAll(/"((?:[^"]|"")*)"/g)).map(m => m[1]!.replace(/""/g, '"'))
  const blank = lines.indexOf('')
  const table = (blank === -1 ? lines : lines.slice(0, blank)).map(parse)
  const footer: Record<string, string> = {}
  for (const l of blank === -1 ? [] : lines.slice(blank + 1)) {
    const cells = parse(l)
    if (cells.length === 2 && cells[0]) footer[cells[0]] = cells[1]!
  }
  return { header: table[0] ?? [], rows: table.slice(1), footer, text }
}

/** "R$ 1.234,50" -> 1234.5 */
export function brl(text: string | undefined): number {
  const n = String(text ?? '').replace(/[^\d,-]/g, '').replace(',', '.')
  return Number(n)
}
