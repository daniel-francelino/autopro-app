-- Migration 134: report_profit_monthly_extras devolve também as despesas do período por status, comportamento da categoria e grupo
--   (expensesByBehaviorGroup: [{ status: paid|pending, behavior: fixed|variable|unclassified, group, count, amount }]).
--   Mesmo universo do Lucro: paga = data de pagamento (legado: vencimento) e SEM despesa de comissão; a pagar = vencimento no período;
--   só grupos que contam no resultado; canceladas fora. Somando por status, bate com os grupos de despesa já exibidos.
--   Também devolve monthlyPaidByBehavior: 'YYYY-MM-01' -> { fixed, variable, unclassified } (despesas pagas do mês, mesma regra), usado
--   pela tabela mês a mês do Anual.
--   Depende da coluna da migration 133 (financial_categories.expense_behavior). Só CREATE OR REPLACE; nenhuma chave existente muda.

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
WITH ord_comm AS (
    SELECT CASE WHEN o.id IS NULL
                THEN COALESCE((r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date, r.reference_date)
                ELSE COALESCE(o.completion_date, o.entry_date)
           END AS day,
           r.amount
    FROM public.employee_financial_records r
    LEFT JOIN public.service_orders o
           ON o.id = r.service_order_id AND o.organization_id = p_organization_id AND o.deleted_at IS NULL
    WHERE r.organization_id = p_organization_id
      AND r.deleted_at IS NULL
      AND r.record_type = 'commission'
      AND lower(btrim(COALESCE(r.status, ''))) = 'paid'
      AND (
            (r.service_order_id IS NULL AND COALESCE((r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date, r.reference_date) BETWEEN p_from AND p_to)
         OR (o.id IS NOT NULL
             AND o.status IN ('completed', 'invoiced', 'delivered')
             AND COALESCE(o.completion_date, o.entry_date) BETWEEN p_from AND p_to)
      )
),
comm_exp AS (
    SELECT COALESCE(t.payment_date, t.due_date) AS day, t.amount, COALESCE(fc.expense_group, 'unclassified') AS grp
    FROM public.financial_transactions t
    LEFT JOIN public.financial_categories fc ON fc.id = t.category_id
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'expense'
      AND lower(btrim(COALESCE(t.status, ''))) = 'paid'
      AND COALESCE(t.payment_date, t.due_date) BETWEEN p_from AND p_to
      AND COALESCE(fc.counts_in_result, true)
      AND EXISTS (
          SELECT 1 FROM public.employee_financial_records r
          WHERE r.financial_transaction_id = t.id
            AND r.organization_id = p_organization_id
            AND r.deleted_at IS NULL
            AND r.record_type = 'commission'
      )
),
exp_by_behavior_group AS (
    SELECT CASE WHEN lower(btrim(COALESCE(t.status, ''))) = 'paid' THEN 'paid' ELSE 'pending' END AS status,
           COALESCE(fc.expense_behavior, 'unclassified') AS behavior,
           COALESCE(fc.expense_group, 'unclassified') AS grp,
           COUNT(*) AS cnt, SUM(t.amount) AS amount
    FROM public.financial_transactions t
    LEFT JOIN public.financial_categories fc ON fc.id = t.category_id
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'expense'
      AND lower(btrim(COALESCE(t.status, ''))) <> 'cancelled'
      AND (CASE WHEN lower(btrim(COALESCE(t.status, ''))) = 'paid' THEN COALESCE(t.payment_date, t.due_date) ELSE t.due_date END) BETWEEN p_from AND p_to
      AND COALESCE(fc.counts_in_result, true)
      AND NOT (
          lower(btrim(COALESCE(t.status, ''))) = 'paid'
          AND EXISTS (
              SELECT 1 FROM public.employee_financial_records r
              WHERE r.financial_transaction_id = t.id
                AND r.organization_id = p_organization_id
                AND r.deleted_at IS NULL
                AND r.record_type = 'commission'
          )
      )
    GROUP BY 1, 2, 3
),
monthly_behavior AS (
    SELECT to_char(date_trunc('month', COALESCE(t.payment_date, t.due_date)), 'YYYY-MM-01') AS month,
           COALESCE(fc.expense_behavior, 'unclassified') AS behavior,
           SUM(t.amount) AS amount
    FROM public.financial_transactions t
    LEFT JOIN public.financial_categories fc ON fc.id = t.category_id
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'expense'
      AND lower(btrim(COALESCE(t.status, ''))) = 'paid'
      AND COALESCE(t.payment_date, t.due_date) BETWEEN p_from AND p_to
      AND COALESCE(fc.counts_in_result, true)
      AND NOT EXISTS (
          SELECT 1 FROM public.employee_financial_records r
          WHERE r.financial_transaction_id = t.id
            AND r.organization_id = p_organization_id
            AND r.deleted_at IS NULL
            AND r.record_type = 'commission'
      )
    GROUP BY 1, 2
),
monthly_split AS (
    SELECT to_char(date_trunc('month', day), 'YYYY-MM-01') AS month,
           COALESCE(SUM(amount) FILTER (WHERE src = 'order'), 0) AS commissions_by_order,
           COALESCE(SUM(amount) FILTER (WHERE src = 'expense'), 0) AS commission_expenses
    FROM (
        SELECT day, amount, 'order' AS src FROM ord_comm
        UNION ALL
        SELECT day, amount, 'expense' AS src FROM comm_exp
    ) s
    GROUP BY 1
),
daily_delta AS (
    SELECT day, SUM(delta) AS delta
    FROM (
        SELECT day, amount AS delta FROM ord_comm
        UNION ALL
        SELECT day, -amount FROM comm_exp
    ) d
    GROUP BY day
)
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
    ),
    'commissionsByOrder',     COALESCE((SELECT SUM(amount) FROM ord_comm), 0),
    'commissionsByOrderCount', (SELECT COUNT(*) FROM ord_comm),
    'commissionExpensesOtherGroups', COALESCE((
        SELECT jsonb_object_agg(grp, jsonb_build_object('count', cnt, 'amount', amt))
        FROM (SELECT grp, COUNT(*) AS cnt, SUM(amount) AS amt FROM comm_exp WHERE grp <> 'personnel' GROUP BY grp) g
    ), '{}'::jsonb),
    'dailyCommission',        COALESCE((SELECT jsonb_object_agg(day::text, delta) FROM daily_delta), '{}'::jsonb),
    'expensesByBehaviorGroup', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('status', status, 'behavior', behavior, 'group', grp, 'count', cnt, 'amount', amount))
        FROM exp_by_behavior_group
    ), '[]'::jsonb),
    'monthlyPaidByBehavior',  COALESCE((
        SELECT jsonb_object_agg(month, vals)
        FROM (SELECT month, jsonb_object_agg(behavior, amount) AS vals FROM monthly_behavior GROUP BY month) m
    ), '{}'::jsonb),
    'monthlyCommission',      COALESCE((
        SELECT jsonb_object_agg(month, jsonb_build_object('commissionsByOrder', commissions_by_order, 'commissionExpenses', commission_expenses))
        FROM monthly_split
    ), '{}'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.report_profit_monthly_extras(uuid, date, date, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_profit_monthly_extras(uuid, date, date, text[]) TO service_role;
