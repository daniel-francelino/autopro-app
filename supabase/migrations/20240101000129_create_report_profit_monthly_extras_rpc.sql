-- Migration 129: RPC report_profit_monthly_extras (informativos da aba Mensal do Lucro)
--
-- Docs: docs/product/profit-report-spec.md (seção 4: "Impostos das OS" e "Pendências anteriores"). Só leitura; NÃO entra no lucro.
--   * orderTaxes              = Σ total_taxes_amount das OS completed | invoiced | delivered (não excluídas) no mês de
--                               COALESCE(completion_date, entry_date) (mesma base de receita de report_overview, 117).
--   * previousPendingExpenses = despesas pendentes (status normalizado nem 'paid' nem 'cancelled') em grupos do Resultado,
--                               com due_date ANTERIOR a p_from.
--   * previousOpenOrders      = OS open | in_progress | waiting_for_part, não excluídas, com entry_date ANTERIOR a p_from
--                               (count e Σ total_amount).
-- Esses itens ficam FORA do previsto do mês (paridade com a Visão Geral, decisão I da spec).
--
-- SECURITY INVOKER + EXECUTE só para service_role: o backend valida permissão e organização antes.

CREATE OR REPLACE FUNCTION public.report_profit_monthly_extras(
    p_organization_id uuid,
    p_from            date,
    p_to              date,
    p_excluded_groups text[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
SELECT jsonb_build_object(
    'orderTaxes', COALESCE((
        SELECT SUM(COALESCE(o.total_taxes_amount, 0))
        FROM public.service_orders o
        WHERE o.organization_id = p_organization_id
          AND o.deleted_at IS NULL
          AND o.status IN ('completed', 'invoiced', 'delivered')
          AND COALESCE(o.completion_date, o.entry_date) BETWEEN p_from AND p_to
    ), 0),
    'previousPendingExpenses', (
        SELECT jsonb_build_object('count', COUNT(*), 'amount', COALESCE(SUM(t.amount), 0))
        FROM public.financial_transactions t
        LEFT JOIN public.financial_categories fc ON fc.id = t.category_id
        WHERE t.organization_id = p_organization_id
          AND t.deleted_at IS NULL
          AND t.type = 'expense'
          AND lower(btrim(COALESCE(t.status, ''))) NOT IN ('paid', 'cancelled')
          AND t.due_date < p_from
          AND COALESCE(fc.counts_in_result, true)
    ),
    'previousOpenOrders', (
        SELECT jsonb_build_object('count', COUNT(*), 'amount', COALESCE(SUM(COALESCE(o.total_amount, 0)), 0))
        FROM public.service_orders o
        WHERE o.organization_id = p_organization_id
          AND o.deleted_at IS NULL
          AND o.status IN ('open', 'in_progress', 'waiting_for_part')
          AND o.entry_date < p_from
    )
);
$$;

REVOKE ALL ON FUNCTION public.report_profit_monthly_extras(uuid, date, date, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_profit_monthly_extras(uuid, date, date, text[]) TO service_role;

COMMENT ON FUNCTION public.report_profit_monthly_extras(uuid, date, date, text[]) IS
    'Informativos da aba Mensal do Lucro: impostos das OS do mês e pendências de meses anteriores. Não entram no lucro.';
