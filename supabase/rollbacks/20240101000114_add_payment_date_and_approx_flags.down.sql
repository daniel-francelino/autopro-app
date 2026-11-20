-- =============================================================================
-- ROLLBACK (manual) de 20240101000114_add_payment_date_and_approx_flags
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove indice e colunas (perde payment_date/flags gravadas). Pre-requisito: o codigo que
-- grava/le payment_date, payment_date_approx e completion_date_approx ja foi revertido.
-- service_orders.completion_date NAO e removida (existe desde a migration 018).
-- Idempotente. Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DROP INDEX IF EXISTS public.idx_ft_org_payment_date;

ALTER TABLE public.financial_transactions
  DROP COLUMN IF EXISTS payment_date_approx,
  DROP COLUMN IF EXISTS payment_date;

ALTER TABLE public.service_orders DROP COLUMN IF EXISTS completion_date_approx;
