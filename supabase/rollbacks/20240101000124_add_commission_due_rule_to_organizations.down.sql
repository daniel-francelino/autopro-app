-- =============================================================================
-- ROLLBACK (manual) de 20240101000124_add_commission_due_rule_to_organizations
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove as 3 colunas da regra e seus CHECKs. A regra configurada e perdida;
-- due_date ja gravado em employee_financial_records NAO e alterado.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

ALTER TABLE public.organizations
  DROP CONSTRAINT IF EXISTS organizations_commission_due_mode_check,
  DROP CONSTRAINT IF EXISTS organizations_commission_due_day_check,
  DROP CONSTRAINT IF EXISTS organizations_commission_due_days_check;

ALTER TABLE public.organizations
  DROP COLUMN IF EXISTS commission_due_mode,
  DROP COLUMN IF EXISTS commission_due_day,
  DROP COLUMN IF EXISTS commission_due_days;
