-- =============================================================================
-- ROLLBACK (manual) de 20240101000111_employee_financial_records_payment_date_timestamptz
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Volta payment_date para `date` usando o dia de Brasilia (perde so a hora).
-- Idempotente: so converte se a coluna ainda for timestamptz.
-- Seguro apenas com o codigo da PR-15a em producao (aceita date e timestamptz).
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employee_financial_records'
      AND column_name = 'payment_date' AND data_type = 'timestamp with time zone'
  ) THEN
    ALTER TABLE public.employee_financial_records
      ALTER COLUMN payment_date TYPE date
      USING ((payment_date AT TIME ZONE 'America/Sao_Paulo')::date);
  END IF;
END $$;

COMMENT ON COLUMN public.employee_financial_records.payment_date IS NULL;
