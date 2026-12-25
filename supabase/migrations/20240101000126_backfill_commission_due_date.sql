-- =============================================================================
-- Migration: 20240101000126_backfill_commission_due_date
-- Description: Backfill da data de vigencia (due_date) das COMISSOES antigas.
--              So DML, idempotente (WHERE due_date IS NULL): pode ser reexecutada
--              (inclusive para cobrir linhas geradas entre a migration 125 e o
--              deploy do codigo que grava due_date).
--
-- ATENCAO (leia antes de aplicar; NAO aplicar sem autorizacao):
--  * Pre-condicoes: migrations 111 (payment_date timestamptz) e 125 (coluna
--    due_date) aplicadas. Este arquivo ABORTA se uma delas faltar.
--  * Ordem de deploy: 123, 124, 125, ESTA (126), 127 (RPC), codigo.
--  * Aplicar em janela de baixo uso: o UPDATE e unico, mantem ROW EXCLUSIVE
--    (leituras/escritas seguem), mas o DISABLE TRIGGER abaixo exige SHARE ROW
--    EXCLUSIVE (bloqueia escritas ate o COMMIT). Medir o volume antes
--    (docs/engineering/queries/ e Tema F de
--    docs/engineering/migracao-grupos-categorias-financeiras.md).
--  * Para dezenas de milhares de linhas isto e aceitavel; acima disso, dividir
--    por organization_id em transacoes curtas (basta acrescentar o filtro).
--
-- Regra (decisoes D10, D13, D14, D15 em docs/product/comissoes-vigencia-decisoes-2026-11-21.md):
--  * Somente record_type = 'commission'. Bonus, salary, advance, discount ficam
--    NULL (o relatorio usa COALESCE(due_date, reference_date)).
--  * Com payment_date: due_date = dia em America/Sao_Paulo de payment_date
--    (payment_date NAO e alterada).
--  * Sem payment_date: dia 5 do mes SEGUINTE a reference_date (dia 5 FIXO,
--    independente da regra atual da organizacao). reference_date e a entrada da OS.
--  * Preenche tambem cancelados e excluidos (deleted_at).
--  * updated_at e preservado (trigger de updated_at desabilitado so aqui, na
--    mesma transacao; reabilitado ao final).
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'employee_financial_records'
                      AND column_name = 'due_date') THEN
        RAISE EXCEPTION 'Migration 125 (coluna due_date) nao aplicada';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'employee_financial_records'
                      AND column_name = 'payment_date' AND data_type = 'timestamp with time zone') THEN
        RAISE EXCEPTION 'Migration 111 (payment_date timestamptz) nao aplicada';
    END IF;
END $$;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.employee_financial_records DISABLE TRIGGER trg_employee_financial_records_updated_at;

UPDATE public.employee_financial_records
   SET due_date = CASE
           WHEN payment_date IS NOT NULL
               THEN (payment_date AT TIME ZONE 'America/Sao_Paulo')::date
           ELSE (date_trunc('month', reference_date)::date + INTERVAL '1 month' + INTERVAL '4 days')::date
       END
 WHERE due_date IS NULL
   AND record_type = 'commission'
   AND (payment_date IS NOT NULL OR reference_date IS NOT NULL);

ALTER TABLE public.employee_financial_records ENABLE TRIGGER trg_employee_financial_records_updated_at;
