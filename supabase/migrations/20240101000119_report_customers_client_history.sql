-- Migration 119: report_customers passa a devolver também o histórico do cliente (fora do período/filtros)
--
-- Acrescenta a cada cliente:
--   * lastVisitAll   = última data de conclusão (fallback entry_date) de OS concluída (completed|invoiced|delivered), em qualquer período.
--                      Base de "clientes em risco/inativos" (a lastVisit do período não serve: só vê o recorte).
--   * firstOrderDate = primeira data de competência (conclusão ou, em andamento, entrada) entre as OS da base (concluídas ou estimadas), em qualquer período.
--                      Base de "cliente novo" (primeira OS dentro do período) vs "recorrente".
-- Orçamento, canceladas e registros com deleted_at continuam fora. Mesma assinatura da migration 118
-- (CREATE OR REPLACE; grants preservados). Rollback: reaplicar a definição da migration 118.

CREATE OR REPLACE FUNCTION public.report_customers(
    p_organization_id  uuid,
    p_from             date    DEFAULT NULL,
    p_to               date    DEFAULT NULL,
    p_order_statuses   text[]  DEFAULT '{}',
    p_payment_statuses text[]  DEFAULT '{}',
    p_client_id        uuid    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
WITH base AS (
    SELECT s.*
    FROM (
    SELECT o.id,
           o.client_id,
           o.number,
           o.status,
           o.entry_date,
           o.completion_date,
           -- Data de competência: conclusão para finalizadas (fallback entry_date no legado), entrada para as demais.
           CASE WHEN o.status IN ('completed', 'invoiced', 'delivered')
                THEN COALESCE(o.completion_date, o.entry_date)
                ELSE o.entry_date
           END AS ref_date,
           o.payment_status,
           COALESCE(o.total_amount, 0) AS total_amount,
           (o.status IN ('completed', 'invoiced', 'delivered')) AS is_completed,
           CASE
               WHEN lower(btrim(COALESCE(o.payment_status, ''))) = 'paid'      THEN 'paid'
               WHEN lower(btrim(COALESCE(o.payment_status, ''))) = 'cancelled' THEN 'cancelled'
               ELSE 'pending'
           END AS norm_payment
    FROM public.service_orders o
    WHERE o.organization_id = p_organization_id
      AND o.deleted_at IS NULL
      AND o.client_id IS NOT NULL
      AND o.status IN ('completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part')
      AND (p_client_id IS NULL OR o.client_id = p_client_id)
      AND (COALESCE(cardinality(p_order_statuses), 0) = 0 OR o.status = ANY (p_order_statuses))
    ) s
    WHERE (p_from IS NULL OR s.ref_date >= p_from)
      AND (p_to IS NULL OR s.ref_date <= p_to)
),
filtered AS (
    SELECT * FROM base
    WHERE COALESCE(cardinality(p_payment_statuses), 0) = 0 OR norm_payment = ANY (p_payment_statuses)
),
received AS (
    SELECT COALESCE(t.service_order_id, i.service_order_id) AS order_id,
           SUM(COALESCE(t.amount, 0)) AS amount
    FROM public.financial_transactions t
    LEFT JOIN public.service_order_installments i
           ON i.id = t.service_order_installment_id
          AND i.organization_id = p_organization_id
          AND i.deleted_at IS NULL
    WHERE t.organization_id = p_organization_id
      AND t.deleted_at IS NULL
      AND t.type = 'income'
      AND t.status = 'paid'
    GROUP BY COALESCE(t.service_order_id, i.service_order_id)
),
per_order AS (
    SELECT f.*,
           CASE WHEN f.norm_payment = 'paid' THEN f.total_amount
                ELSE LEAST(f.total_amount, COALESCE(r.amount, 0))
           END AS amount_paid
    FROM filtered f
    LEFT JOIN received r ON r.order_id = f.id
),
history AS (
    SELECT o.client_id,
           MAX(COALESCE(o.completion_date, o.entry_date)) FILTER (WHERE o.status IN ('completed', 'invoiced', 'delivered')) AS last_visit_all,
           MIN(CASE WHEN o.status IN ('completed', 'invoiced', 'delivered') THEN COALESCE(o.completion_date, o.entry_date) ELSE o.entry_date END) AS first_order_date
    FROM public.service_orders o
    WHERE o.organization_id = p_organization_id
      AND o.deleted_at IS NULL
      AND o.client_id IS NOT NULL
      AND o.status IN ('completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part')
      AND (p_client_id IS NULL OR o.client_id = p_client_id)
    GROUP BY o.client_id
),
per_client AS (
    SELECT p.client_id,
           COALESCE(SUM(p.total_amount) FILTER (WHERE p.is_completed), 0)     AS total_spent,
           COALESCE(SUM(p.total_amount) FILTER (WHERE NOT p.is_completed), 0) AS estimated_revenue,
           COALESCE(SUM(p.amount_paid)  FILTER (WHERE p.is_completed), 0)     AS total_paid,
           COUNT(*) FILTER (WHERE p.is_completed)                             AS total_orders,
           COUNT(*) FILTER (WHERE NOT p.is_completed)                         AS estimated_orders,
           MAX(p.ref_date)                                                    AS last_visit
    FROM per_order p
    GROUP BY p.client_id
)
SELECT jsonb_build_object(
    'clients', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id',               pc.client_id,
            'name',             c.name,
            'totalSpent',       pc.total_spent,
            'estimatedRevenue', pc.estimated_revenue,
            'totalPaid',        pc.total_paid,
            'totalOrders',      pc.total_orders,
            'estimatedOrders',  pc.estimated_orders,
            'lastVisit',        pc.last_visit,
            'lastVisitAll',     h.last_visit_all,
            'firstOrderDate',   h.first_order_date
        ))
        FROM per_client pc
        LEFT JOIN history h ON h.client_id = pc.client_id
        LEFT JOIN public.clients c
               ON c.id = pc.client_id
              AND c.organization_id = p_organization_id
              AND c.deleted_at IS NULL
    ), '[]'::jsonb),
    'orders', CASE WHEN p_client_id IS NULL THEN '[]'::jsonb ELSE COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id',             p.id,
            'number',         p.number,
            'entry_date',     p.entry_date,
            'completion_date', p.completion_date,
            'ref_date',       p.ref_date,
            'status',         p.status,
            'payment_status', p.payment_status,
            'total_amount',   p.total_amount,
            'amount_paid',    p.amount_paid
        ) ORDER BY p.ref_date DESC, p.number DESC)
        FROM per_order p
    ), '[]'::jsonb) END
);
$$;

REVOKE ALL ON FUNCTION public.report_customers(uuid, date, date, text[], text[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_customers(uuid, date, date, text[], text[], uuid) TO service_role;
