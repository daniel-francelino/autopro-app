-- =============================================================================
-- ROLLBACK (manual) de 20240101000121_create_report_commissions_rpcs
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Remove so as funcoes report_commissions e report_commission_base (nenhuma tabela/dado e alterado).
-- ATENCAO: o relatorio de Comissoes e a base de comissoes da Visao Geral chamam estas funcoes; ANTES de rodar,
-- volte o deploy do codigo para a versao anterior (que processa em JavaScript), senao o relatorio de Comissoes da erro 500.
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.report_commissions(uuid, date, date, text, text[], text[], text[], text[], text[], text[], text, text, text, integer, integer, integer);
DROP FUNCTION IF EXISTS public.report_commission_base(uuid, date, date, text[]);
