-- =============================================================================
-- Migration: 20240101000133_add_expense_behavior_to_financial_categories
-- Description: BL-58 (parte "Comportamento"). Classifica a categoria de despesa
--              como fixa, variavel ou sem classificacao. So tem significado para
--              type='expense'; income fica sempre 'unclassified' (a API forca).
--              Aditiva e sem backfill: todas as categorias (inclusive as padrao)
--              nascem 'unclassified'; quem classifica e o dono, pela tela.
--              Lista de valores espelha lib/utils/expense-behavior.ts.
-- =============================================================================

ALTER TABLE public.financial_categories
  ADD COLUMN IF NOT EXISTS expense_behavior varchar(20) NOT NULL DEFAULT 'unclassified';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'financial_categories_expense_behavior_chk'
      AND conrelid = 'public.financial_categories'::regclass
  ) THEN
    ALTER TABLE public.financial_categories
      ADD CONSTRAINT financial_categories_expense_behavior_chk
      CHECK (expense_behavior IN ('fixed', 'variable', 'unclassified'));
  END IF;
END $$;

COMMENT ON COLUMN public.financial_categories.expense_behavior IS
  'Comportamento da despesa: fixed | variable | unclassified (lib/utils/expense-behavior.ts). Significativo apenas para type=expense; income = unclassified.';
