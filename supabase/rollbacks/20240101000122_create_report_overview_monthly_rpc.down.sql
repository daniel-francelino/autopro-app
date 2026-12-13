-- =============================================================================
-- ROLLBACK (manual) de 20240101000122_create_report_overview_monthly_rpc
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove so a funcao report_overview_monthly (nenhuma tabela/dado e alterado).
-- ATENCAO: o endpoint /api/reports/overview chama esta funcao; sem ela o grafico
-- "Faturamento vs Custo" mensal fica vazio, sem derrubar o restante da Visao Geral.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.report_overview_monthly(uuid, date, date, text[]);
