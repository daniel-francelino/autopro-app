-- =============================================================================
-- ROLLBACK (manual) de 20240101000117_create_report_overview_rpc
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove so a funcao report_overview (nenhuma tabela/dado e alterado).
-- ATENCAO: o endpoint /api/reports/overview chama esta funcao; antes de rodar este
-- rollback, volte o endpoint para a versao que agrega em TypeScript.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.report_overview(uuid, date, date, text[]);
