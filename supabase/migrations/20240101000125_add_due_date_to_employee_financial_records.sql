-- =============================================================================
-- Migration: 20240101000125_add_due_date_to_employee_financial_records
-- Description: Data de vigencia da comissao, gravada como COPIA na geracao
--              (regra da organizacao, migration 124). Tipo date (dia civil BRT).
--              NULLABLE de proposito: salary/advance/discount/bonus nao tem
--              vigencia da regra, e codigo antigo continua inserindo sem a
--              coluna. Aditiva, sem DML (sem backfill: fase V4 separada).
--              Em tabela grande, criar o indice CONCURRENTLY fora de transacao.
-- =============================================================================

ALTER TABLE public.employee_financial_records
  ADD COLUMN due_date date NULL;

COMMENT ON COLUMN public.employee_financial_records.due_date IS
  'Data de vigencia da comissao (dia civil, BRT), copiada da regra da organizacao na geracao. NULL = sem vigencia gravada (legado, bonus e demais tipos).';

CREATE INDEX idx_employee_financial_records_org_due_date
  ON public.employee_financial_records (organization_id, due_date)
  WHERE deleted_at IS NULL;
