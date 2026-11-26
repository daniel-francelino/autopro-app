-- =============================================================================
-- ROLLBACK (manual) de 20240101000133_add_expense_behavior_to_financial_categories
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove a coluna expense_behavior e o CHECK (perde a classificacao fixa/variavel).
-- Antes, reverter o codigo: o select/insert da API referencia a coluna.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

ALTER TABLE public.financial_categories DROP CONSTRAINT IF EXISTS financial_categories_expense_behavior_chk;
ALTER TABLE public.financial_categories DROP COLUMN IF EXISTS expense_behavior;
