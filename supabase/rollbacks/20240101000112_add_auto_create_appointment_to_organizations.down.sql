-- =============================================================================
-- ROLLBACK (manual) de 20240101000112_add_auto_create_appointment_to_organizations
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove a coluna (perde so a preferencia). Seguro com o codigo anterior em producao.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

ALTER TABLE public.organizations DROP COLUMN IF EXISTS auto_create_appointment;
