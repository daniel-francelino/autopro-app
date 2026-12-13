-- =============================================================================
-- ROLLBACK (manual) de 20240101000126_backfill_commission_due_date
-- NAO fica em supabase/migrations: nunca roda automaticamente.
--
-- LIMITACAO: o backfill nao deixa marca (updated_at e preservado de proposito e
-- nao ha coluna de origem), entao as linhas que ele preencheu nao sao
-- distinguiveis, linha a linha, das gravadas depois pelo codigo novo.
-- ROLLBACK REALISTA: anular due_date das comissoes CRIADAS ANTES do deploy do
-- codigo que grava due_date (todas elas so podem ter sido preenchidas pelo
-- backfill, pois a coluna nasceu NULL e o codigo antigo nao a grava).
-- Informe o instante do deploy do codigo (timestamptz, ISO):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v cutoff="'2026-11-25T12:00:00Z'" -f <este arquivo>
-- Comissoes criadas depois do corte mantem a vigencia gravada pela regra da org.
-- Se NAO houve deploy do codigo novo, use cutoff = now() (anula todas as comissoes).
-- Sem efeito em payment_date. Voltar o codigo/RPC antes (rollback 127).
-- =============================================================================

\if :{?cutoff}
\else
  \echo 'Informe -v cutoff="''<timestamptz>''"'
  \quit
\endif

SET lock_timeout = '5s';

BEGIN;
ALTER TABLE public.employee_financial_records DISABLE TRIGGER trg_employee_financial_records_updated_at;

UPDATE public.employee_financial_records
   SET due_date = NULL
 WHERE record_type = 'commission'
   AND due_date IS NOT NULL
   AND created_at < :cutoff::timestamptz;

ALTER TABLE public.employee_financial_records ENABLE TRIGGER trg_employee_financial_records_updated_at;
COMMIT;
