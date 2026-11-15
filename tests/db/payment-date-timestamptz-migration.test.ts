// [M-2 / US-14] Migration 20240101000111 (employee_financial_records.payment_date date -> timestamptz)
// contra Postgres REAL (stack Docker, container autopro-e2e-db) e seu rollback manual.
// Docs: docs/engineering/runbooks/comissoes-m2-payment-date.md
//
// SEGURANCA: tudo roda em UMA transação (BEGIN ... ROLLBACK): nada persiste, nem o ALTER. O teste nunca usa
// banco compartilhado/produção: só o container local (OSH_PG_CONTAINER / AUDIT_PG_CONTAINER / autopro-e2e-db).
// FKs são ignoradas com session_replication_role=replica (usuário postgres) para inserir linhas mínimas.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const CONTAINER = process.env.OSH_PG_CONTAINER ?? process.env.AUDIT_PG_CONTAINER ?? 'autopro-e2e-db'
const UP = readFileSync(resolve(__dirname, '../../supabase/migrations/20240101000111_employee_financial_records_payment_date_timestamptz.sql'), 'utf8')
const DOWN = readFileSync(resolve(__dirname, '../../supabase/rollbacks/20240101000111_employee_financial_records_payment_date_timestamptz.down.sql'), 'utf8')

function psql(sql: string): string {
  return execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At', '-q'], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000 }).trim()
}
const pgReady = (() => {
  try { return psql(`SELECT to_regclass('public.employee_financial_records') IS NOT NULL`) === 't' } catch { return false }
})()

const T = 'public.employee_financial_records'
const typeOf = `(SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='employee_financial_records' AND column_name='payment_date')`
const sigDate = `SELECT md5(string_agg(id::text || ':' || payment_date::text, ',' ORDER BY id)), count(payment_date), count(*), sum(amount) FILTER (WHERE payment_date IS NOT NULL) FROM ${T} WHERE description LIKE 'M2TEST%'`
const sigTz = `SELECT md5(string_agg(id::text || ':' || ((payment_date AT TIME ZONE 'America/Sao_Paulo')::date)::text, ',' ORDER BY id)), count(payment_date), count(*), sum(amount) FILTER (WHERE payment_date IS NOT NULL) FROM ${T} WHERE description LIKE 'M2TEST%'`
const mark = (label: string, q: string) => `SELECT '${label}|' || (${q});\n`
const markRow = (label: string, q: string) => `SELECT '${label}|' || t::text FROM (${q}) t;\n`

function scenario(sessionTz: string): Record<string, string> {
  const script = `
BEGIN;
SET LOCAL session_replication_role = replica;
SET LOCAL TIME ZONE '${sessionTz}';
-- normaliza: se a stack já tiver a migration aplicada, volta para date dentro da transação (rollback no fim)
${DOWN}
INSERT INTO ${T} (id, organization_id, employee_id, record_type, description, amount, reference_date, status, payment_date) VALUES
 ('00000000-0000-0000-0000-0000000000a1', gen_random_uuid(), gen_random_uuid(), 'commission', 'M2TEST a', 100.10, '2026-11-01', 'paid', '2026-11-15'),
 ('00000000-0000-0000-0000-0000000000a2', gen_random_uuid(), gen_random_uuid(), 'bonus',      'M2TEST b', 50.25,  '2026-03-01', 'paid', '2026-03-01'),
 ('00000000-0000-0000-0000-0000000000a3', gen_random_uuid(), gen_random_uuid(), 'commission', 'M2TEST c', 10.00,  '2026-11-01', 'pending', NULL),
 ('00000000-0000-0000-0000-0000000000a4', gen_random_uuid(), gen_random_uuid(), 'salary',     'M2TEST d', 70.00,  '2026-12-31', 'paid', '2026-12-31'),
 ('00000000-0000-0000-0000-0000000000a5', gen_random_uuid(), gen_random_uuid(), 'commission', 'M2TEST e', 5.00,   '2026-01-01', 'paid', '2026-01-01');
${mark('type0', typeOf)}
${markRow('sig0', sigDate)}
${UP}
${mark('type1', typeOf)}
${markRow('sig1', sigTz)}
${mark('not_noon', `SELECT count(*) FROM ${T} WHERE description LIKE 'M2TEST%' AND payment_date IS NOT NULL AND (payment_date AT TIME ZONE 'America/Sao_Paulo')::time <> time '12:00'`)}
${mark('null_kept', `SELECT count(*) FROM ${T} WHERE description LIKE 'M2TEST%' AND payment_date IS NULL`)}
${mark('noon_utc', `SELECT payment_date AT TIME ZONE 'UTC' FROM ${T} WHERE id = '00000000-0000-0000-0000-0000000000a1'`)}
${mark('other_cols', `SELECT amount::text || '/' || reference_date::text || '/' || status FROM ${T} WHERE id = '00000000-0000-0000-0000-0000000000a1'`)}
${UP}
${mark('type2', typeOf)}
${markRow('sig2', sigTz)}
-- novo pagamento com hora real as 21:30 BRT: dia BRT preservado, instante exato
UPDATE ${T} SET payment_date = '2026-11-15T21:30:00-03:00' WHERE id = '00000000-0000-0000-0000-0000000000a3';
${mark('late', `SELECT payment_date::text || '#' || ((payment_date AT TIME ZONE 'America/Sao_Paulo')::date)::text FROM ${T} WHERE id = '00000000-0000-0000-0000-0000000000a3'`)}
UPDATE ${T} SET payment_date = NULL WHERE id = '00000000-0000-0000-0000-0000000000a3';
${DOWN}
${mark('type3', typeOf)}
${markRow('sig3', sigDate)}
${DOWN}
${mark('type4', typeOf)}
${markRow('sig4', sigDate)}
ROLLBACK;
`
  const out: Record<string, string> = {}
  for (const line of psql(script).split('\n')) {
    const i = line.indexOf('|')
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1)
  }
  return out
}

describe.skipIf(!pgReady)('[M-2] payment_date date -> timestamptz (migration 111 + rollback)', () => {
  for (const tz of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
    it(`converte preservando dia, é idempotente e reversível (TimeZone da sessão ${tz})`, () => {
      const r = scenario(tz)
      expect(r.type0).toBe('date')
      expect(r.type1).toBe('timestamp with time zone')
      // assinatura (md5 do dia por linha, n, total de linhas, soma) igual antes e depois do Up
      expect(r.sig1).toBe(r.sig0)
      // linhas antigas às 12:00 BRT = 15:00 UTC; NULL continua NULL
      expect(r.not_noon).toBe('0')
      expect(r.noon_utc).toBe('2026-11-15 15:00:00')
      expect(r.null_kept).toBe('1')
      // outras colunas intactas
      expect(r.other_cols).toBe('100.10/2026-11-01/paid')
      // reaplicar não falha nem altera
      expect(r.type2).toBe('timestamp with time zone')
      expect(r.sig2).toBe(r.sig0)
      // pagamento novo às 21:30 BRT mantém o dia 15 em BRT (instante 00:30Z do dia 16)
      expect(r.late.endsWith('#2026-11-15')).toBe(true)
      // Down volta a date com os mesmos dias; segundo Down não falha
      expect(r.type3).toBe('date')
      expect(r.sig3).toBe(r.sig0)
      expect(r.type4).toBe('date')
      expect(r.sig4).toBe(r.sig0)
    })
  }

  it('DA-6: literal ISO com offset em coluna date grava o dia do literal (compatibilidade do código PR-15a com o schema antigo)', () => {
    const out = psql(`BEGIN;
CREATE TEMP TABLE t_m2 (d date) ON COMMIT DROP;
INSERT INTO t_m2 VALUES ('2026-11-15T21:30:00-03:00');
SELECT d::text FROM t_m2 ORDER BY 1;
ROLLBACK;`)
    // o literal textual com offset vira o dia escrito no literal (15), sem converter para UTC
    expect(out).toBe('2026-11-15')
  })
})
