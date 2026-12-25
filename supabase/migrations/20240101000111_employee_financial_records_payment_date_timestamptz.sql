-- =============================================================================
-- Migration: 20240101000111_employee_financial_records_payment_date_timestamptz
-- Description: M-2 (US-14). employee_financial_records.payment_date: date -> timestamptz.
--
-- !! ATENCAO: NAO APLICAR ANTES DO CODIGO DA PR-15a ESTAR EM PRODUCAO !!
-- Depois desta migration, qualquer escrita que ainda mande 'YYYY-MM-DD' vira 00:00 no
-- TimeZone da sessao (UTC no Supabase) = 21:00 do dia anterior em Brasilia, e todo
-- pagamento novo apareceria no dia anterior. O codigo da PR-15a grava ISO com offset
-- de Brasilia e le os dois formatos. Ordem obrigatoria: deploy do codigo, depois esta
-- migration. Runbook: docs/engineering/runbooks/comissoes-m2-payment-date.md
--
-- Conversao: registros antigos viram 12:00 America/Sao_Paulo do MESMO dia (o dia e
-- preservado). D-11: os pagamentos com dia deslocado NAO sao corrigidos. NULL continua NULL.
-- Idempotente: so converte se a coluna ainda for `date`. Nenhuma outra coluna e tocada.
-- Reversao (arquivo separado, fora das migrations automaticas):
--   supabase/rollbacks/20240101000111_employee_financial_records_payment_date_timestamptz.down.sql
-- =============================================================================

SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employee_financial_records'
      AND column_name = 'payment_date' AND data_type = 'date'
  ) THEN
    ALTER TABLE public.employee_financial_records
      ALTER COLUMN payment_date TYPE timestamptz
      USING ((payment_date + time '12:00') AT TIME ZONE 'America/Sao_Paulo');
  END IF;
END $$;

COMMENT ON COLUMN public.employee_financial_records.payment_date IS
  'Instante do pagamento (timestamptz). Dia contabil = (payment_date AT TIME ZONE ''America/Sao_Paulo'')::date. Registros anteriores a US-14: 12:00 BRT do dia original (D-11: sem correcao).';
