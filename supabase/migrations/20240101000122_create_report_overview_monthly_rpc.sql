-- Migration 122: RPC report_overview_monthly (gráfico "Faturamento vs Custo" da Visão Geral, por mês)
--
-- O gráfico passa a mostrar os últimos 12 meses (uma barra de faturamento e uma de custo por mês), independente do
-- período escolhido nos filtros. Uma função própria evita rodar report_overview (itens, status, top itens) sobre 12 meses.
--
-- Regras (mesma semântica da série diária de report_overview, migration 117):
--   * Faturamento = total das OS finalizadas (completed | invoiced | delivered) no mês da data de conclusão
--     (completion_date; legado sem ela cai em entry_date).
--   * Custo = custo de peças (total_cost_amount) dessas OS, no mesmo mês + despesas PAGAS (financial_transactions
--     type = 'expense', status 'paid') no mês do PAGAMENTO (payment_date; legado sem ela cai em due_date), exceto os grupos de p_excluded_groups
--     (fora do Resultado: lista vem do app, lib/utils/expense-groups.ts). Comissões pagas já são despesas pagas.
--   * Registros com deleted_at preenchido são ignorados. Sem categoria/grupo = 'unclassified'.
--   * Retorno: { 'YYYY-MM-01': { revenue, cost } } só para meses com movimento; o app preenche os meses vazios.
--
-- SECURITY INVOKER + EXECUTE só para service_role: o backend valida permissão e organização antes.

CREATE OR REPLACE FUNCTION public.report_overview_monthly(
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
WITH orders AS (
    SELECT COALESCE(o.completion_date, o.entry_date) AS ref_date,
           COALESCE(o.total_amount, 0)      AS revenue,
           COALESCE(o.total_cost_amount, 0) AS cost
    FROM public.service_orders o
    WHERE o.organization_id = p_organization_id
      AND o.deleted_at IS NULL
      AND o.status IN ('completed', 'invoiced', 'delivered')
      AND COALESCE(o.completion_date, o.entry_date) BETWEEN p_from AND p_to
),
expenses AS (
    SELECT COALESCE(t.payment_date, t.due_date) AS ref_date, t.amount
    FROM public.financial_transactions t
    LEFT JOIN public.financial_categories fc ON fc.id = t.category_id
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'expense'
      AND lower(btrim(COALESCE(t.status, ''))) = 'paid'
      AND COALESCE(t.payment_date, t.due_date) BETWEEN p_from AND p_to
      AND COALESCE(fc.counts_in_result, true)
),
monthly AS (
    SELECT date_trunc('month', ref_date)::date AS month, SUM(revenue) AS revenue, SUM(cost) AS cost
    FROM orders
    GROUP BY 1
    UNION ALL
    SELECT date_trunc('month', ref_date)::date, 0::numeric, SUM(amount)
    FROM expenses
    GROUP BY 1
),
agg AS (
    SELECT month, SUM(revenue) AS revenue, SUM(cost) AS cost
    FROM monthly
    GROUP BY month
)
SELECT COALESCE(
    jsonb_object_agg(month::text, jsonb_build_object('revenue', revenue, 'cost', cost)),
    '{}'::jsonb
)
FROM agg;
$$;

REVOKE ALL ON FUNCTION public.report_overview_monthly(uuid, date, date, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_overview_monthly(uuid, date, date, text[]) TO service_role;

COMMENT ON FUNCTION public.report_overview_monthly(uuid, date, date, text[]) IS
    'Série mensal de faturamento e custo (últimos 12 meses) do gráfico da Visão Geral. Mesma regra da série diária de report_overview.';
