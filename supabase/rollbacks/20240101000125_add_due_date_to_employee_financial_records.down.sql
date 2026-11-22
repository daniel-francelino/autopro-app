-- =============================================================================
-- ROLLBACK (manual) de 20240101000125_add_due_date_to_employee_financial_records
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- ATENCAO: remove a coluna due_date e TODAS as vigencias gravadas (perda de dado).
-- Faca backup/export antes se alguma comissao ja tiver due_date.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DROP INDEX IF EXISTS public.idx_employee_financial_records_org_due_date;

ALTER TABLE public.employee_financial_records
  DROP COLUMN IF EXISTS due_date;
