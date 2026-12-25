-- Migration 117: RPC report_overview (agregação do relatório "Visão Geral" no banco)
--
-- Antes o endpoint /api/reports/overview baixava as linhas do período e somava em JavaScript.
-- Esta função devolve só os agregados BASE (somas e contagens). As métricas derivadas
-- (lucro, margens, ticket médio, custos totais/estimados/previstos) continuam no endpoint,
-- para a regra de negócio não ficar duplicada.
--
-- Regras espelhadas do endpoint (mesma semântica):
--   * OS finalizadas  = status completed | invoiced | delivered, por DATA DE CONCLUSÃO no período
--                       (completion_date; legado sem ela cai em entry_date e é contado em completedWithoutCompletionDate).
--   * OS estimadas    = status open | in_progress | waiting_for_part, por entry_date no período (ainda sem conclusão).
--   * Despesas        = financial_transactions.type = 'expense'. Data de referência: PAGAS pela data de pagamento
--                       (payment_date; legado sem ela cai em due_date); pendentes pelo vencimento (due_date).
--       - paga      : status 'paid'
--       - cancelada : status 'cancelled' (ignorada)
--       - pendente  : qualquer outro valor (inclui partial/overdue/nulo), como normalizeReportStatus.
--   * Clientes novos  = created_at convertido para o dia civil de Brasília (America/Sao_Paulo).
--   * Grupo de despesa = financial_categories.expense_group (sem categoria/grupo = 'unclassified').
--     p_excluded_groups = DEPRECIADO (ignorado, mantido só pela assinatura): o que fica fora do Resultado vem de
--     financial_categories.counts_in_result (por categoria; padrão do grupo definido na migration 116).
--     paidExpenses/pendingExpenses (+ contagens) e a série diária ignoram esses grupos.
--   * expensesByGroup = despesas pagas/pendentes por grupo (sem detalhar categoria), com quantidade e inResult
--     (false = grupo excluído; listado só como informação). Despesas ligadas a um registro de comissão
--     (employee_financial_records.record_type='commission', não excluído) que estariam em 'personnel' saem no grupo
--     sintético 'commissions', para Pessoal não duplicar as comissões. Bônus e salários avulsos ficam em Pessoal.
--   * byStatus        = por status da OS (período): quantidade, receita e custo de peças (detalhe dos cards).
--   * Registros com deleted_at preenchido são ignorados.
--
-- SECURITY INVOKER + EXECUTE só para service_role: o backend valida permissão e organização
-- antes de chamar; a função não fica exposta a anon/authenticated.

CREATE OR REPLACE FUNCTION public.report_overview(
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
    SELECT s.*
    FROM (
        SELECT entry_date,
               status,
               COALESCE(total_amount, 0)      AS total_amount,
               COALESCE(total_cost_amount, 0) AS total_cost_amount,
               client_id,
               items,
               (status IN ('completed', 'invoiced', 'delivered')) AS is_completed,
               (status IN ('completed', 'invoiced', 'delivered') AND completion_date IS NULL) AS used_entry_fallback,
               -- Data de competência: conclusão para finalizadas (fallback entry_date no legado), entrada para as demais.
               CASE WHEN status IN ('completed', 'invoiced', 'delivered')
                    THEN COALESCE(completion_date, entry_date)
                    ELSE entry_date
               END AS ref_date
        FROM public.service_orders
        WHERE organization_id = p_organization_id
          AND deleted_at IS NULL
          AND status IN ('completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part')
    ) s
    WHERE s.ref_date BETWEEN p_from AND p_to
),
expenses AS (
    SELECT CASE WHEN lower(btrim(COALESCE(t.status, ''))) = 'paid' THEN COALESCE(t.payment_date, t.due_date) ELSE t.due_date END AS ref_date,
           (lower(btrim(COALESCE(t.status, ''))) = 'paid' AND t.payment_date IS NULL) AS used_due_fallback,
           t.amount,
           CASE
               WHEN lower(btrim(COALESCE(t.status, ''))) = 'paid'      THEN 'paid'
               WHEN lower(btrim(COALESCE(t.status, ''))) = 'cancelled' THEN 'cancelled'
               ELSE 'pending'
           END AS norm_status,
           -- Despesa de comissão paga (ligada a employee_financial_records record_type='commission') que está em Pessoal
           -- sai no grupo sintético 'commissions' (só exibição): Pessoal e Comissões não se duplicam e a soma é a mesma.
           -- in_result usa o grupo ORIGINAL da categoria, então o total do Custo bruto não muda.
           CASE WHEN COALESCE(fc.expense_group, 'unclassified') = 'personnel'
                     AND EXISTS (
                         SELECT 1
                         FROM public.employee_financial_records r
                         WHERE r.financial_transaction_id = t.id
                           AND r.organization_id = p_organization_id
                           AND r.deleted_at IS NULL
                           AND r.record_type = 'commission'
                     )
                THEN 'commissions'
                ELSE COALESCE(fc.expense_group, 'unclassified')
           END AS expense_group,
           COALESCE(fc.counts_in_result, true) AS in_result
    FROM public.financial_transactions t
    LEFT JOIN public.financial_categories fc ON fc.id = t.category_id
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'expense'
      AND (CASE WHEN lower(btrim(COALESCE(t.status, ''))) = 'paid' THEN COALESCE(t.payment_date, t.due_date) ELSE t.due_date END) BETWEEN p_from AND p_to
),
expense_groups AS (
    SELECT norm_status AS status, expense_group AS grp, in_result,
           COUNT(*) AS cnt, SUM(amount) AS amount
    FROM expenses
    WHERE norm_status IN ('paid', 'pending')
    GROUP BY norm_status, expense_group, in_result
),
daily AS (
    SELECT ref_date AS day,
           SUM(total_amount)      AS revenue,
           SUM(total_cost_amount) AS cost
    FROM orders
    WHERE is_completed
    GROUP BY ref_date
    UNION ALL
    SELECT ref_date AS day, 0::numeric AS revenue, SUM(amount) AS cost
    FROM expenses
    WHERE norm_status = 'paid' AND in_result
    GROUP BY ref_date
),
daily_agg AS (
    SELECT day, SUM(revenue) AS revenue, SUM(cost) AS cost
    FROM daily
    GROUP BY day
),
by_status AS (
    SELECT status,
           COUNT(*)               AS cnt,
           SUM(total_amount)      AS revenue,
           SUM(total_cost_amount) AS cost
    FROM orders
    GROUP BY status
),
item_rows AS (
    SELECT COALESCE(NULLIF(e->>'description', ''), NULLIF(e->>'name', ''), 'Unknown') AS name,
           COALESCE(
               NULLIF(
                   CASE jsonb_typeof(e->'quantity')
                       WHEN 'number' THEN (e->>'quantity')::numeric
                       WHEN 'string' THEN CASE
                           WHEN (e->>'quantity') ~ '^\s*-?\d+(\.\d+)?\s*$' THEN btrim(e->>'quantity')::numeric
                       END
                   END,
                   0
               ),
               1
           ) AS qty
    FROM orders o
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END
    ) AS e
    WHERE o.is_completed
),
top_items AS (
    SELECT name, SUM(qty) AS count
    FROM item_rows
    GROUP BY name
    ORDER BY SUM(qty) DESC, name ASC
    LIMIT 5
)
SELECT jsonb_build_object(
    'grossRevenue',        COALESCE((SELECT SUM(total_amount)      FROM orders WHERE is_completed), 0),
    'estimatedRevenue',    COALESCE((SELECT SUM(total_amount)      FROM orders WHERE NOT is_completed), 0),
    'itemsCost',           COALESCE((SELECT SUM(total_cost_amount) FROM orders WHERE is_completed), 0),
    'estimatedItemsCost',  COALESCE((SELECT SUM(total_cost_amount) FROM orders WHERE NOT is_completed), 0),
    'totalOrders',         (SELECT COUNT(*) FROM orders WHERE is_completed),
    'completedWithoutCompletionDate', (SELECT COUNT(*) FROM orders WHERE used_entry_fallback),
    'activeClients',       (SELECT COUNT(DISTINCT COALESCE(client_id::text, '')) FROM orders WHERE is_completed),
    'paidExpenses',        COALESCE((SELECT SUM(amount) FROM expenses WHERE norm_status = 'paid' AND in_result), 0),
    'pendingExpenses',     COALESCE((SELECT SUM(amount) FROM expenses WHERE norm_status = 'pending' AND in_result), 0),
    'paidExpensesCount',   (SELECT COUNT(*) FROM expenses WHERE norm_status = 'paid' AND in_result),
    'paidWithoutPaymentDate', (SELECT COUNT(*) FROM expenses WHERE used_due_fallback AND in_result),
    'pendingExpensesCount', (SELECT COUNT(*) FROM expenses WHERE norm_status = 'pending' AND in_result),
    'newClients',          (
        SELECT COUNT(*)
        FROM public.clients c
        WHERE c.organization_id = p_organization_id
          AND c.deleted_at IS NULL
          AND (c.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_from AND p_to
    ),
    'expensesByGroup',     COALESCE(
        (SELECT jsonb_agg(jsonb_build_object('status', status, 'group', grp, 'count', cnt, 'amount', amount, 'inResult', in_result) ORDER BY amount DESC, grp ASC) FROM expense_groups),
        '[]'::jsonb
    ),
    'byStatus',            COALESCE(
        (SELECT jsonb_object_agg(status, jsonb_build_object('count', cnt, 'revenue', revenue, 'cost', cost)) FROM by_status),
        '{}'::jsonb
    ),
    'daily',               COALESCE(
        (SELECT jsonb_object_agg(day::text, jsonb_build_object('revenue', revenue, 'cost', cost)) FROM daily_agg),
        '{}'::jsonb
    ),
    'topItems',            COALESCE(
        (SELECT jsonb_agg(jsonb_build_object('name', name, 'count', count) ORDER BY count DESC, name ASC) FROM top_items),
        '[]'::jsonb
    )
);
$$;

REVOKE ALL ON FUNCTION public.report_overview(uuid, date, date, text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_overview(uuid, date, date, text[]) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_overview(uuid, date, date, text[]) TO service_role;

COMMENT ON FUNCTION public.report_overview(uuid, date, date, text[]) IS
    'Agregados base do relatório Visão Geral (somas/contagens). Métricas derivadas ficam em server/api/reports/overview.get.ts.';
