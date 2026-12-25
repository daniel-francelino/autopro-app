-- =============================================================================
-- Migration: 20240101000114_add_payment_date_and_approx_flags
-- Description: Fase 5 dos relatorios (BL-56/BL-57). Somente esquema, aditivo e idempotente, sem DML.
--              - financial_transactions.payment_date: dia civil (BRT) em que o lancamento foi efetivamente pago.
--              - financial_transactions.payment_date_approx / service_orders.completion_date_approx:
--                marcam datas aproximadas (preenchidas por backfill futuro); default false.
--              service_orders.completion_date ja existe (migration 018); aqui so entra a flag.
--              Deploy: aplicar esta migration ANTES do codigo que grava as colunas.
-- =============================================================================

SET lock_timeout = '5s';

ALTER TABLE public.financial_transactions
  ADD COLUMN IF NOT EXISTS payment_date date,
  ADD COLUMN IF NOT EXISTS payment_date_approx boolean NOT NULL DEFAULT false;

ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS completion_date_approx boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_ft_org_payment_date
  ON public.financial_transactions (organization_id, payment_date)
  WHERE status = 'paid' AND deleted_at IS NULL;

COMMENT ON COLUMN public.financial_transactions.payment_date IS
  'Dia civil (America/Sao_Paulo) do pagamento efetivo. Distinto de due_date (vencimento). Nulo quando nao pago ou legado sem backfill.';
COMMENT ON COLUMN public.financial_transactions.payment_date_approx IS
  'true quando payment_date foi inferida por backfill (data aproximada); o codigo zera ao gravar a data real.';
COMMENT ON COLUMN public.service_orders.completion_date_approx IS
  'true quando completion_date foi inferida por backfill (data aproximada); o codigo zera ao gravar a data real.';
