// Fake mínimo do SupabaseClient para testes L2: tabelas em memória + registro das escritas.
// Só implementa o encadeamento usado pelos utilitários de servidor.
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOverviewReference } from './report-overview-reference'
import { reportCustomersReference } from './report-customers-reference'
import { reportOverviewPaymentsReference } from './report-overview-payments-reference'
import { reportCommissionsReference, reportCommissionBaseReference } from './report-commissions-reference'
import { reportOverviewMonthlyReference } from './report-overview-monthly-reference'
import { reportAnnualMonthlyReference } from './report-annual-monthly-reference'
import { reportProfitMonthlyExtrasReference } from './report-profit-monthly-extras-reference'

type Row = Record<string, any>
type Filter = (row: Row) => boolean

export interface FakeWrite {
  table: string
  op: 'insert' | 'update' | 'delete' | 'upsert'
  values?: Row | Row[]
  filters: string[]
  /** Linhas afetadas por update/delete (equivale ao `count` do PostgREST). */
  affected?: number
}

export type FakeOp = 'select' | 'insert' | 'update' | 'delete' | 'upsert'

export interface FailNextOptions {
  /** Só conta/falha chamadas desta operação (padrão: qualquer). */
  op?: FakeOp
  /** Deixa passar as N primeiras chamadas que casam (tabela + op) antes de falhar. */
  skip?: number
}

export interface FakeSupabase {
  client: SupabaseClient
  tables: Record<string, Row[]>
  writes: FakeWrite[]
  /** Faz a próxima consulta da tabela devolver este erro. */
  failNext: (table: string, message?: string, opts?: FailNextOptions) => void
}

const OR_UNSUPPORTED = /[()]/

function parseOrCondition(raw: string): Filter | null {
  const match = /^([a-z_][a-z0-9_]*)\.(eq|neq|is|ilike|gt|gte|lt|lte)\.(.*)$/i.exec(raw.trim())
  if (!match) return null
  const [, col, op, value] = match as unknown as [string, string, string, string]
  if (OR_UNSUPPORTED.test(value) && op !== 'ilike') return null
  const cmp = (row: Row) => {
    const cell = row[col]
    const typed = typeof cell === 'number' ? Number(value) : typeof cell === 'boolean' ? value === 'true' : value
    switch (op) {
      case 'eq': return cell === typed
      case 'neq': return cell !== typed
      case 'is': return value === 'null' ? cell == null : cell === (value === 'true')
      case 'gt': return cell > typed
      case 'gte': return cell >= typed
      case 'lt': return cell < typed
      case 'lte': return cell <= typed
      default: {
        const needle = value.replace(/^%|%$/g, '').toLowerCase()
        return String(cell ?? '').toLowerCase().includes(needle)
      }
    }
  }
  return cmp
}

function parseOrFilter(expr?: string): Filter | null {
  if (!expr) return null
  const parts = expr.split(',')
  const conditions: Filter[] = []
  for (const part of parts) {
    const cond = parseOrCondition(part)
    if (!cond) return null
    conditions.push(cond)
  }
  return row => conditions.some(c => c(row))
}

export function createFakeSupabase(seed: Record<string, Row[]> = {}): FakeSupabase {
  const tables: Record<string, Row[]> = {}
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map(r => ({ ...r }))
  const writes: FakeWrite[] = []
  const failures: Array<{ table: string, message: string, opts?: FailNextOptions, seen: number }> = []
  let idCounter = 0

  function from(table: string) {
    tables[table] ||= []
    const filters: Filter[] = []
    const filterLabels: string[] = []
    let mode: FakeOp = 'select'
    let countOpt = false
    let payload: Row | Row[] | undefined
    let upsertOpts: { onConflict?: string, ignoreDuplicates?: boolean } | undefined
    let head = false
    let wantCount = false
    let limitN: number | null = null
    let offsetN = 0
    const orderBy: Array<{ col: string, asc: boolean }> = []

    const addFilter = (label: string, fn: Filter) => {
      filters.push(fn)
      filterLabels.push(label)
    }

    const matching = () => tables[table]!.filter(row => filters.every(f => f(row)))

    function run() {
      const idx = failures.findIndex(f => f.table === table && (!f.opts?.op || f.opts.op === mode))
      if (idx >= 0) {
        const f = failures[idx]!
        if (f.seen < (f.opts?.skip ?? 0)) f.seen += 1
        else {
          failures.splice(idx, 1)
          return { data: null, error: { message: f.message }, count: null }
        }
      }

      if (mode === 'insert' || mode === 'upsert') {
        let incoming = (Array.isArray(payload) ? payload : [payload]) as Row[]
        // upsert com onConflict + ignoreDuplicates: descarta linhas cuja chave já existe (como o banco real).
        if (mode === 'upsert' && upsertOpts?.onConflict && upsertOpts.ignoreDuplicates) {
          const cols = upsertOpts.onConflict.split(',').map(c => c.trim())
          incoming = incoming.filter(row => !tables[table]!.some(ex => cols.every(c => ex[c] === row[c])))
        }
        const list = incoming.map(r => ({ id: `fake-${++idCounter}`, ...r }))
        tables[table]!.push(...list)
        writes.push({ table, op: mode, values: payload, filters: filterLabels })
        return { data: list, error: null, count: null }
      }
      if (mode === 'update') {
        const rows = matching()
        rows.forEach(r => Object.assign(r, payload))
        writes.push({ table, op: 'update', values: payload, filters: filterLabels, affected: rows.length })
        return { data: rows, error: null, count: countOpt ? rows.length : null }
      }
      if (mode === 'delete') {
        const rows = matching()
        tables[table] = tables[table]!.filter(r => !rows.includes(r))
        writes.push({ table, op: 'delete', filters: filterLabels, affected: rows.length })
        return { data: rows, error: null, count: countOpt ? rows.length : null }
      }

      let rows = matching()
      if (orderBy.length > 0) {
        rows = [...rows].sort((a, b) => {
          for (const { col, asc } of orderBy) {
            const c = (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1)
            if (c !== 0) return c
          }
          return 0
        })
      }
      const count = wantCount ? rows.length : null
      if (limitN !== null) rows = rows.slice(offsetN, offsetN + limitN)
      // Um banco real devolve cópias: quem lê uma linha antes de um update não pode vê-la mudar depois.
      return { data: head ? null : rows.map(r => ({ ...r })), error: null, count }
    }

    const builder: any = {
      select(_cols?: string, opts?: { count?: string, head?: boolean }) {
        if (mode === 'select') mode = 'select'
        head = !!opts?.head
        wantCount = !!opts?.count
        return builder
      },
      insert(values: Row | Row[]) { mode = 'insert'; payload = values; return builder },
      upsert(values: Row | Row[], opts?: { onConflict?: string, ignoreDuplicates?: boolean }) { mode = 'upsert'; payload = values; upsertOpts = opts; return builder },
      update(values: Row, opts?: { count?: string }) { mode = 'update'; payload = values; countOpt = !!opts?.count; return builder },
      delete(opts?: { count?: string }) { mode = 'delete'; countOpt = !!opts?.count; return builder },
      eq(col: string, val: unknown) { addFilter(`${col}=${val}`, r => r[col] === val); return builder },
      neq(col: string, val: unknown) { addFilter(`${col}!=${val}`, r => r[col] !== val); return builder },
      is(col: string, val: unknown) { addFilter(`${col} is ${val}`, r => (val === null ? r[col] == null : r[col] === val)); return builder },
      in(col: string, vals: unknown[]) { addFilter(`${col} in`, r => vals.includes(r[col])); return builder },
      gt(col: string, val: any) { addFilter(`${col}>${val}`, r => r[col] > val); return builder },
      gte(col: string, val: any) { addFilter(`${col}>=${val}`, r => r[col] >= val); return builder },
      lt(col: string, val: any) { addFilter(`${col}<${val}`, r => r[col] < val); return builder },
      lte(col: string, val: any) { addFilter(`${col}<=${val}`, r => r[col] <= val); return builder },
      ilike(col: string, pattern: string) {
        const needle = pattern.replace(/^%|%$/g, '').replace(/\\([%_])/g, '$1').toLowerCase()
        addFilter(`${col} ilike ${pattern}`, r => String(r[col] ?? '').toLowerCase().includes(needle))
        return builder
      },
      // Interpreta `col.op.valor,col.op.valor` (OR). Filtro nao suportado (and()/or() aninhado,
      // operador desconhecido, `now()`) continua sendo no-op, como antes.
      or(expr?: string) {
        const fn = parseOrFilter(expr)
        if (fn) addFilter(`or(${expr})`, fn)
        return builder
      },
      order(col: string, opts?: { ascending?: boolean }) { orderBy.push({ col, asc: opts?.ascending !== false }); return builder },
      limit(n: number) { limitN = n; return builder },
      range(from: number, to: number) { offsetN = from; limitN = to - from + 1; return builder },
      returns() { return builder },
      maybeSingle() {
        const res = run()
        const data = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data
        return Promise.resolve({ ...res, data })
      },
      single() {
        const res = run()
        const data = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data
        return Promise.resolve(data || res.error ? { ...res, data } : { ...res, data: null, error: { message: 'No rows' } })
      },
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject)
      }
    }
    return builder
  }

  return {
    client: {
      from,
      // RPCs conhecidas pelo fake (a semântica real roda no banco; aqui só a referência em memória).
      rpc: (name: string, args: any) => Promise.resolve(name === 'report_overview'
        ? { data: reportOverviewReference(tables, args), error: null }
        : name === 'report_customers'
          ? { data: reportCustomersReference(tables, args), error: null }
          : name === 'report_overview_payments'
            ? { data: reportOverviewPaymentsReference(tables, args), error: null }
            : name === 'report_commissions'
              ? { data: reportCommissionsReference(tables, args), error: null }
              : name === 'report_commission_base'
                ? { data: reportCommissionBaseReference(tables, args), error: null }
                : name === 'report_overview_monthly'
                  ? { data: reportOverviewMonthlyReference(tables, args), error: null }
                  : name === 'report_annual_monthly'
                    ? { data: reportAnnualMonthlyReference(tables, args), error: null }
                    : name === 'report_profit_monthly_extras'
                      ? { data: reportProfitMonthlyExtrasReference(tables, args), error: null }
                      : { data: null, error: { message: `fake rpc not implemented: ${name}` } })
    } as unknown as SupabaseClient,
    tables,
    writes,
    failNext: (table, message = 'fake failure', opts) => {
      // Sem opts: mantém o comportamento antigo (a chamada seguinte da tabela falha; nova chamada substitui a anterior).
      if (!opts) for (let i = failures.length - 1; i >= 0; i--) if (failures[i]!.table === table && !failures[i]!.opts) failures.splice(i, 1)
      failures.push({ table, message, opts, seen: 0 })
    }
  }
}
