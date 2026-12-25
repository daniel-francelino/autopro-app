-- =============================================================================
-- Migration: 20240101000124_add_commission_due_rule_to_organizations
-- Description: Regra da "data de vigencia" das comissoes, por organizacao.
--              commission_due_mode:
--                'next_month_day' (padrao): dia fixo do mes seguinte ao evento
--                                           (commission_due_day, 1 a 28; padrao 5).
--                'days_after': N dias CORRIDOS apos o evento (commission_due_days;
--                              padrao 30, valor tecnico).
--              Evento base v1 = conclusao da OS. A regra e lida na geracao da
--              comissao e COPIADA para employee_financial_records.due_date
--              (migration 125); mudar a regra nao altera comissoes existentes.
--              Aditiva, sem DML.
-- =============================================================================

ALTER TABLE public.organizations
  ADD COLUMN commission_due_mode varchar(20) NOT NULL DEFAULT 'next_month_day',
  ADD COLUMN commission_due_day  smallint    NOT NULL DEFAULT 5,
  ADD COLUMN commission_due_days smallint    NOT NULL DEFAULT 30;

ALTER TABLE public.organizations
  ADD CONSTRAINT organizations_commission_due_mode_check
    CHECK (commission_due_mode IN ('next_month_day', 'days_after')),
  ADD CONSTRAINT organizations_commission_due_day_check
    CHECK (commission_due_day BETWEEN 1 AND 28),
  ADD CONSTRAINT organizations_commission_due_days_check
    CHECK (commission_due_days > 0);

COMMENT ON COLUMN public.organizations.commission_due_mode IS
  'Regra da vigencia da comissao: next_month_day (dia fixo do mes seguinte a conclusao da OS; padrao) ou days_after (N dias corridos apos a conclusao).';
COMMENT ON COLUMN public.organizations.commission_due_day IS
  'Dia do mes seguinte (1 a 28) usado quando commission_due_mode = next_month_day. Padrao 5.';
COMMENT ON COLUMN public.organizations.commission_due_days IS
  'Dias corridos apos a conclusao usados quando commission_due_mode = days_after. Padrao 30.';
