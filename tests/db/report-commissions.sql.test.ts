// Paridade da RPC SQL `report_commissions` (migrations 123 + 127, vigência) x referência TS
// (tests/support/report-commissions-reference.ts), contra Postgres REAL local.
//
// SEGURANCA: tudo roda em UMA transação (BEGIN ... ROLLBACK): nada persiste (nem as migrations, nem o seed).
// Só o container local (OSH_PG_CONTAINER / AUDIT_PG_CONTAINER / autopro-e2e-db). Pulado se o container/schema não existir.
// FKs ignoradas com session_replication_role=replica (usuário postgres) para inserir linhas mínimas.
// Execução manual: OSH_PG_CONTAINER=autopro-dev-db pnpm exec vitest run --project db tests/db/report-commissions.sql.test.ts
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reportCommissionsReference } from '../support/report-commissions-reference'
import { dayKeyBRT } from '../../lib/utils/brazil-time'

const CONTAINER = process.env.OSH_PG_CONTAINER ?? process.env.AUDIT_PG_CONTAINER ?? 'autopro-e2e-db'
const file = (kind: 'migrations' | 'rollbacks', name: string) => readFileSync(resolve(__dirname, `../../supabase/${kind}/${name}`), 'utf8')
const M123 = file('migrations', '20240101000123_report_commissions_pending_completed.sql')
const M125 = file('migrations', '20240101000125_add_due_date_to_employee_financial_records.sql')
const D125 = file('rollbacks', '20240101000125_add_due_date_to_employee_financial_records.down.sql')
const M126 = file('migrations', '20240101000126_backfill_commission_due_date.sql')
const M127 = file('migrations', '20240101000127_report_commissions_due_date.sql')

function psql(sql: string): string {
  return execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-q'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 120_000 }).trim()
}
const pgReady = (() => {
  try { return psql(`SELECT to_regclass('public.employee_financial_records') IS NOT NULL AND to_regclass('public.service_orders') IS NOT NULL`) === 't' } catch { return false }
})()

const ORG = '00000000-0000-4000-8000-0000000000aa'
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const today = dayKeyBRT(new Date())!
const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ago = (n: number) => addDays(today, -n)

type Row = Record<string, any>
const employees: Row[] = [
  { id: uid(1), organization_id: ORG, name: 'Ana', deleted_at: null },
  { id: uid(2), organization_id: ORG, name: 'Bruno', deleted_at: null }
]
const orders: Row[] = [
  { id: uid(11), organization_id: ORG, number: 'OS-1', status: 'completed', entry_date: ago(100), completion_date: ago(90), total_amount: 100, payment_status: 'paid', payment_method: 'pix', deleted_at: null },
  { id: uid(12), organization_id: ORG, number: 'OS-2', status: 'in_progress', entry_date: ago(60), completion_date: null, total_amount: 200, payment_status: 'pending', payment_method: null, deleted_at: null },
  { id: uid(13), organization_id: ORG, number: 'OS-3', status: 'delivered', entry_date: ago(20), completion_date: ago(10), total_amount: 300, payment_status: 'paid', payment_method: 'cash', deleted_at: null }
]
const rec = (n: number, o: Row): Row => ({ id: uid(100 + n), organization_id: ORG, employee_id: uid(1), service_order_id: uid(11), record_type: 'commission', amount: 10 * n, status: 'pending', reference_date: ago(100), due_date: null, payment_date: null, deleted_at: null, ...o })
const records: Row[] = [
  rec(1, { reference_date: ago(100), due_date: ago(95) }), // vigência antiga gravada: +45
  rec(2, { employee_id: uid(2), service_order_id: uid(12), reference_date: ago(60) }), // sem due_date: cai em reference_date: +45
  rec(3, { service_order_id: uid(13), reference_date: ago(80), due_date: addDays(today, 10) }), // referência antiga, vigência futura: NÃO +45
  rec(4, { service_order_id: uid(13), reference_date: ago(5), due_date: ago(46) }), // referência recente, vigência antiga: +45
  rec(5, { service_order_id: uid(13), reference_date: ago(7), due_date: ago(45) }), // exatamente 45: NÃO
  rec(6, { status: 'paid', payment_date: `${ago(3)}T15:00:00Z`, reference_date: ago(40) }), // sem due_date: o backfill usa o dia BRT do pagamento
  rec(7, { record_type: 'bonus', service_order_id: null, reference_date: ago(50) }), // bônus: vigência = reference_date
  rec(8, { deleted_at: `${ago(1)}T12:00:00Z`, reference_date: ago(70), due_date: ago(60) }) // excluída: fora do relatório (o banco só aceita paid/pending)
]
const tables = { employees, service_orders: orders, employee_financial_records: records } as Record<string, Row[]>

function seedSql(): string {
  const ins = (table: string, rows: Row[]) => rows.map((r) => {
    const cols = Object.keys(r)
    const vals = cols.map(c => r[c] === null ? 'NULL' : `'${String(r[c]).replace(/'/g, '\'\'')}'`)
    return `INSERT INTO public.${table} (${cols.join(',')}) VALUES (${vals.join(',')});`
  }).join('\n')
  const empRows = employees.map(e => ({ ...e, person_type: 'pf', tax_id: `DBT${e.id.slice(-4)}`, phone: '0' }))
  const ordRows = orders.map(o => ({ ...o, client_id: uid(900) }))
  const recRows = records.map(r => ({ ...r, description: 'DBTEST commission' }))
  return `${ins('employees', empRows)}\n${ins('service_orders', ordRows)}\n${ins('employee_financial_records', recRows)}`
}

const ARGS = (o: Row) => ({
  p_organization_id: ORG, p_from: null, p_to: null, p_date_field: 'due', p_employee_ids: [], p_statuses: [], p_record_types: [],
  p_order_statuses: [], p_payment_statuses: [], p_payment_methods: [], p_search: '', p_sort_by: 'date', p_sort_order: 'asc',
  p_page: 1, p_page_size: 50, p_old_days: 45, ...o
})
const sqlArgs = (a: Row) => `'${a.p_organization_id}'::uuid, ${a.p_from ? `'${a.p_from}'` : 'NULL'}, ${a.p_to ? `'${a.p_to}'` : 'NULL'}, '${a.p_date_field}', '{}', '{}', '{}', '{}', '{}', '{}', '', '${a.p_sort_by}', '${a.p_sort_order}', ${a.p_page}, ${a.p_page_size}, ${a.p_old_days}`

const CASES = [
  ARGS({ p_date_field: 'due', p_sort_order: 'asc' }),
  ARGS({ p_date_field: 'due', p_sort_order: 'desc' }),
  ARGS({ p_date_field: 'generation', p_sort_order: 'asc' }),
  ARGS({ p_date_field: 'due', p_from: ago(60), p_to: ago(20) }),
  ARGS({ p_date_field: 'completion', p_sort_order: 'asc' }),
  ARGS({ p_date_field: 'payment', p_sort_order: 'asc' })
]

describe.skipIf(!pgReady)('report_commissions SQL (123 + 127) x referência TS, vigência', () => {
  // Paridade: sem o backfill (126), para o espelho TS ver exatamente os mesmos dados (rec2 fica sem due_date de propósito).
  const parityScript = `
BEGIN;
SET LOCAL session_replication_role = replica;
${D125}
${M123}
${M125}
${seedSql()}
${M127}
${CASES.map((a, i) => `SELECT '${i}|' || public.report_commissions(${sqlArgs(a)})::text;`).join('\n')}
ROLLBACK;
`
  const backfillScript = `
BEGIN;
SET LOCAL session_replication_role = replica;
${D125}
${M125}
${seedSql()}
${M126}
SELECT 'null_comm|' || count(*) FROM public.employee_financial_records WHERE organization_id = '${ORG}' AND record_type = 'commission' AND due_date IS NULL;
SELECT 'null_bonus_due|' || count(*) FROM public.employee_financial_records WHERE organization_id = '${ORG}' AND record_type = 'bonus' AND due_date IS NOT NULL;
SELECT 'paid_due|' || due_date FROM public.employee_financial_records WHERE id = '${uid(106)}';
SELECT 'pending_due|' || due_date FROM public.employee_financial_records WHERE id = '${uid(102)}';
SELECT 'kept|' || due_date FROM public.employee_financial_records WHERE id = '${uid(101)}';
SELECT 'again|' || (SELECT count(*) FROM public.employee_financial_records WHERE organization_id = '${ORG}' AND due_date IS NULL AND record_type = 'commission');
ROLLBACK;
`
  const parse = (out: string) => Object.fromEntries(out.split('\n').filter(l => /^\w+\|/.test(l)).map(l => [l.slice(0, l.indexOf('|')), l.slice(l.indexOf('|') + 1)]))
  const byKey = pgReady ? parse(psql(parityScript)) : {}
  const bf = pgReady ? parse(psql(backfillScript)) : {}

  it('backfill: nenhuma comissão fica sem due_date; bônus não recebe; pago = dia BRT do pagamento; pendente = dia 5 do mês seguinte; gravada preservada', () => {
    expect(bf.null_comm).toBe('0')
    expect(bf.null_bonus_due).toBe('0')
    expect(bf.paid_due).toBe(ago(3)) // 15:00Z = 12:00 BRT: mesmo dia
    expect(bf.pending_due).toBe(new Date(Date.UTC(Number(ago(60).slice(0, 4)), Number(ago(60).slice(5, 7)), 5)).toISOString().slice(0, 10))
    expect(bf.kept).toBe(ago(95))
    expect(bf.again).toBe('0')
  })

  it.each(CASES.map((a, i) => [`${a.p_date_field}/${a.p_sort_order}/${a.p_from ?? 'sem período'}`, i] as const))('paridade SQL x TS: %s', (_label, i) => {
    const sql = JSON.parse(byKey[String(i)]!)
    const ref = JSON.parse(JSON.stringify(reportCommissionsReference(tables, CASES[i]!)))
    const strictOrder = CASES[i]!.p_date_field === 'due' || CASES[i]!.p_date_field === 'generation'
    const sqlIds = sql.items.map((r: Row) => r.id)
    const refIds = ref.items.map((r: Row) => r.id)
    expect(strictOrder ? sqlIds : [...sqlIds].sort()).toEqual(strictOrder ? refIds : [...refIds].sort())
    expect(sql.summary).toEqual(ref.summary)
    expect(sql.byEmployee).toEqual(ref.byEmployee)
    const pick = (items: Row[]) => items.map(r => ({ id: r.id, due_date: r.due_date, stored: r.due_date_is_stored }))
    expect([...pick(sql.items)].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...pick(ref.items)].sort((a, b) => a.id.localeCompare(b.id)))
  })

  it('+45 por vigência: cenário esperado (rec1, rec2, rec4 atrasados; rec3 futura e rec5 em 45 dias exatos não)', () => {
    const sql = JSON.parse(byKey['0']!)
    expect(sql.summary.pendingOverdue).toEqual({ count: 3, total: 70 })
  })
})
