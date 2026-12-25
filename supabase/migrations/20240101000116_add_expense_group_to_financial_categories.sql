-- =============================================================================
-- Migration: 20240101000116_add_expense_group_to_financial_categories
-- Description: BL-58 (parte "Grupo"). Classifica categorias financeiras de
--              despesa em grupos fixos. So tem significado para type='expense';
--              income fica sempre 'unclassified' (a API forca). Backfill das
--              categorias padrao existentes; personalizadas ficam 'unclassified'.
--              Aditiva. Lista de valores espelha lib/utils/expense-groups.ts.
-- =============================================================================

ALTER TABLE public.financial_categories
  ADD COLUMN IF NOT EXISTS expense_group varchar(30) NOT NULL DEFAULT 'unclassified';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'financial_categories_expense_group_chk'
      AND conrelid = 'public.financial_categories'::regclass
  ) THEN
    ALTER TABLE public.financial_categories
      ADD CONSTRAINT financial_categories_expense_group_chk
      CHECK (expense_group IN (
        'parts_materials', 'outsourced_services', 'personnel', 'facilities_utilities',
        'administrative', 'operational', 'taxes_fees', 'marketing', 'debt_financing',
        'investment', 'owner_withdrawal', 'other', 'unclassified'
      ));
  END IF;
END $$;

-- "Entra no lucro?" por categoria (decisao do dono). E ela que os relatorios usam para somar a despesa no Resultado
-- (Visao Geral, Custos, Lucro e Anual); o grupo so classifica. Backfill UNICO (so quando a coluna e criada): categorias de despesa
-- cujo grupo era "fora do Resultado" (investimento, retirada do socio, dividas, pecas e materiais) ficam com false; as demais, true.
-- Reexecutar a migration nao sobrescreve escolhas do dono.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'financial_categories' AND column_name = 'counts_in_result'
  ) THEN
    ALTER TABLE public.financial_categories ADD COLUMN counts_in_result boolean NOT NULL DEFAULT true;
    UPDATE public.financial_categories
    SET counts_in_result = false
    WHERE type = 'expense'
      AND expense_group IN ('investment', 'owner_withdrawal', 'debt_financing', 'parts_materials');
  END IF;
END $$;

COMMENT ON COLUMN public.financial_categories.counts_in_result IS
  'A despesa desta categoria entra no lucro (Resultado)? true = entra; false = so caixa (investimento, retirada, dividas, pecas). Padrao sugerido pelo grupo; o dono pode mudar. Income = true (sem efeito).';

-- Backfill das categorias padrao de despesa (as demais ficam 'unclassified').
UPDATE public.financial_categories
SET expense_group = CASE name
  WHEN 'Aluguel'      THEN 'facilities_utilities'
  WHEN 'Salários'     THEN 'personnel'
  WHEN 'Fornecedores' THEN 'parts_materials'
  WHEN 'Impostos'     THEN 'taxes_fees'
  WHEN 'Marketing'    THEN 'marketing'
  WHEN 'Outros'       THEN 'other'
END
WHERE is_default = true
  AND type = 'expense'
  AND name IN ('Aluguel', 'Salários', 'Fornecedores', 'Impostos', 'Marketing', 'Outros')
  AND expense_group = 'unclassified';

COMMENT ON COLUMN public.financial_categories.expense_group IS
  'Grupo da despesa (chave de lib/utils/expense-groups.ts). Significativo apenas para type=expense; income = unclassified.';
