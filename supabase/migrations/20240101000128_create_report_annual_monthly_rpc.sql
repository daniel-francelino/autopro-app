-- Migration 128: RPC report_annual_monthly (relatório "Acompanhamento anual", mês a mês)
--
-- Espelho mensal da Visão Geral (docs/product/annual-report-spec.md). Reusa EXATAMENTE os critérios das RPCs
-- report_overview (117) e report_overview_monthly (122), para a paridade mensal ser exata:
--   * Venda / Custo OS = total_amount / total_cost_amount das OS completed | invoiced | delivered (não excluídas),
--     no mês de COALESCE(completion_date, entry_date). orders_without_completion_date = as que caíram no fallback.
--   * Despesas pagas = financial_transactions type='expense', status 'paid' normalizado (lower(btrim)), não excluídas,
--     no mês de COALESCE(payment_date, due_date), exceto grupos de p_excluded_groups (fora do Resultado; lista vem do
--     app, lib/utils/expense-groups.ts). Sem categoria/grupo = 'unclassified'.
--   * Comissões pagas = subconjunto das despesas pagas em Resultado cujo grupo ORIGINAL é 'personnel' e que estão
--     ligadas a employee_financial_records (record_type='commission', não excluído): mesmo critério do grupo sintético
--     'commissions' de report_overview (117). Não cria classificação nova.
--   * paid_expenses_in_result INCLUI as comissões (o endpoint separa: despesas pagas = in_result - comissões).
--   * Retorno: { 'YYYY-MM-01': { revenue, items_cost, commissions_paid, paid_expenses_in_result, order_count,
--     orders_without_completion_date } } só para meses com movimento; o app preenche os meses vazios.
--
-- SECURITY INVOKER + EXECUTE só para service_role: o backend valida permissão e organização antes.

CREATE OR REPLACE FUNCTION public.report_annual_monthly(
    p_organization_id uuid,
    p_year            integer,
    p_excluded_groups text[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
WITH bounds AS (
    SELECT make_date(p_year, 1, 1) AS d_from, make_date(p_year, 12, 31) AS d_to
),
orders AS (
    SELECT date_trunc('month', COALESCE(o.completion_date, o.entry_date))::date AS month,
           COALESCE(o.total_amount, 0)      AS revenue,
           COALESCE(o.total_cost_amount, 0) AS items_cost,
           (o.completion_date IS NULL)      AS used_entry_fallback
    FROM public.service_orders o, bounds b
    WHERE o.organization_id = p_organization_id
      AND o.deleted_at IS NULL
      AND o.status IN ('completed', 'invoiced', 'delivered')
      AND COALESCE(o.completion_date, o.entry_date) BETWEEN b.d_from AND b.d_to
),
orders_m AS (
    SELECT month,
           SUM(revenue)    AS revenue,
           SUM(items_cost) AS items_cost,
           COUNT(*)        AS order_count,
           COUNT(*) FILTER (WHERE used_entry_fallback) AS orders_without_completion_date
    FROM orders
    GROUP BY month
),
expenses AS (
    SELECT date_trunc('month', COALESCE(t.payment_date, t.due_date))::date AS month,
           t.amount,
           (COALESCE(fc.expense_group, 'unclassified') = 'personnel'
            AND EXISTS (
                SELECT 1
                FROM public.employee_financial_records r
                WHERE r.financial_transaction_id = t.id
                  AND r.organization_id = p_organization_id
                  AND r.deleted_at IS NULL
                  AND r.record_type = 'commission'
            )) AS is_commission
    FROM public.financial_transactions t
    LEFT JOIN public.financial_categories fc ON fc.id = t.category_id, bounds b
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'expense'
      AND lower(btrim(COALESCE(t.status, ''))) = 'paid'
      AND COALESCE(t.payment_date, t.due_date) BETWEEN b.d_from AND b.d_to
      AND COALESCE(fc.counts_in_result, true)
),
expenses_m AS (
    SELECT month,
           SUM(amount)                                  AS paid_expenses_in_result,
           COALESCE(SUM(amount) FILTER (WHERE is_commission), 0) AS commissions_paid
    FROM expenses
    GROUP BY month
),
months AS (
    SELECT month FROM orders_m
    UNION
    SELECT month FROM expenses_m
)
SELECT COALESCE(
    jsonb_object_agg(
        m.month::text,
        jsonb_build_object(
            'revenue',                       COALESCE(om.revenue, 0),
            'items_cost',                    COALESCE(om.items_cost, 0),
            'commissions_paid',              COALESCE(em.commissions_paid, 0),
            'paid_expenses_in_result',       COALESCE(em.paid_expenses_in_result, 0),
            'order_count',                   COALESCE(om.order_count, 0),
            'orders_without_completion_date', COALESCE(om.orders_without_completion_date, 0)
        )
    ),
    '{}'::jsonb
)
FROM months m
LEFT JOIN orders_m   om ON om.month = m.month
LEFT JOIN expenses_m em ON em.month = m.month;
$$;

REVOKE ALL ON FUNCTION public.report_annual_monthly(uuid, integer, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_annual_monthly(uuid, integer, text[]) TO service_role;

COMMENT ON FUNCTION public.report_annual_monthly(uuid, integer, text[]) IS
    'Venda, custo OS, comissões pagas, despesas pagas em Resultado e nº de OS por mês do ano. Mesmos critérios de report_overview (117) e report_overview_monthly (122).';
