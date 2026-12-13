-- =============================================================================
-- ROLLBACK (manual) de 20240101000120_create_report_overview_payments_rpc
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove so a funcao report_overview_payments (nenhuma tabela/dado e alterado).
-- ATENCAO: o endpoint /api/reports/overview chama esta funcao; sem ela os cards
-- "Pagamentos das OS" aparecem vazios ("-"), sem derrubar o restante da Visao Geral.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.report_overview_payments(uuid, date, date);
