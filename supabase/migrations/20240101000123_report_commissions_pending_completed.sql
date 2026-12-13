-- Migration 123: Comissões, resumo dos pendentes só de OS concluídas
--
-- Acrescenta ao resumo de report_commissions (nada existente muda) os pendentes de OS concluídas
-- (Concluída, Faturada ou Entregue), usados pelo card "Pendentes":
--   summary.pendingCompleted / pendingCompletedCount
--   summary.pendingCompletedOverdue {count,total}  (atrasadas = referência há mais de p_old_days dias)
--   byEmployee[].pendingCompleted
-- Os campos pending / pendingCount / pendingOverdue / byEmployee[].pending continuam com TODOS os pendentes do período
-- (incluindo os de OS ainda não concluídas); a tabela, o total e os demais cards não mudam.
-- Só CREATE OR REPLACE da função (mesma assinatura): nenhuma tabela ou dado é alterado.

CREATE OR REPLACE FUNCTION public.report_commissions(
    p_organization_id uuid,
    p_from            date    DEFAULT NULL,
    p_to              date    DEFAULT NULL,
    p_date_field      text    DEFAULT 'completion',
    p_employee_ids    text[]  DEFAULT '{}',
    p_statuses        text[]  DEFAULT '{}',
    p_record_types    text[]  DEFAULT '{}',
    p_order_statuses  text[]  DEFAULT '{}',
    p_payment_statuses text[] DEFAULT '{}',
    p_payment_methods text[]  DEFAULT '{}',
    p_search          text    DEFAULT '',
    p_sort_by         text    DEFAULT 'date',
    p_sort_order      text    DEFAULT 'desc',
    p_page            integer DEFAULT 1,
    p_page_size       integer DEFAULT 10,
    p_old_days        integer DEFAULT 45
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
WITH base AS (
    SELECT to_jsonb(r) AS rec,
           r.id, r.employee_id, r.amount, r.record_type, r.reference_date, r.payment_date,
           CASE lower(btrim(COALESCE(r.status, '')))
               WHEN 'paid'      THEN 'paid'
               WHEN 'cancelled' THEN 'cancelled'
               ELSE 'pending'
           END AS norm_status,
           (COALESCE(r.status, '') = 'pending') AS raw_pending,
           COALESCE(e.name, 'Unknown') AS employee_name,
           COALESCE(e.name, '') AS e_name,
           o.number AS o_number, o.status AS o_status, o.payment_status AS o_payment_status,
           o.entry_date AS o_entry_date, o.completion_date AS o_completion_date, o.total_amount AS o_total_amount,
           (o.id IS NOT NULL) AS has_order,
           CASE lower(btrim(COALESCE(o.payment_status, '')))
               WHEN 'paid'      THEN 'paid'
               WHEN 'cancelled' THEN 'cancelled'
               ELSE 'pending'
           END AS o_norm_payment,
           COALESCE(NULLIF(btrim(COALESCE(o.payment_method, '')), ''), 'no_payment') AS o_method,
           (r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date AS pay_day,
           CASE WHEN o.status IN ('completed', 'invoiced', 'delivered')
                THEN COALESCE(o.completion_date, o.entry_date)
                ELSE o.entry_date
           END AS order_day
    FROM public.employee_financial_records r
    LEFT JOIN public.service_orders o
           ON o.id = r.service_order_id
          AND o.organization_id = p_organization_id
          AND o.deleted_at IS NULL
    LEFT JOIN public.employees e
           ON e.id = r.employee_id
          AND e.organization_id = p_organization_id
          AND e.deleted_at IS NULL
    WHERE r.organization_id = p_organization_id
      AND r.deleted_at IS NULL
),
dated AS (
    SELECT b.*,
           CASE p_date_field
               WHEN 'payment'    THEN CASE WHEN b.norm_status = 'paid' THEN b.pay_day
                                           WHEN b.raw_pending THEN CASE WHEN b.record_type = 'bonus' THEN b.reference_date ELSE b.order_day END
                                           ELSE NULL END
               WHEN 'generation' THEN b.reference_date
               WHEN 'entry'      THEN CASE WHEN b.record_type = 'bonus' THEN b.reference_date ELSE b.o_entry_date END
               ELSE                   CASE WHEN b.record_type = 'bonus' THEN b.reference_date ELSE b.order_day END
           END AS filter_day
    FROM base b
),
filtered AS (
    SELECT d.*,
           (d.record_type = 'commission') AS is_commission,
           (d.reference_date IS NOT NULL
            AND (timezone('America/Sao_Paulo', now())::date - d.reference_date) > p_old_days) AS is_old
    FROM dated d
    WHERE d.filter_day IS NOT NULL
      AND (p_from IS NULL OR d.filter_day >= p_from)
      AND (p_to IS NULL OR d.filter_day <= p_to)
      AND (COALESCE(cardinality(p_employee_ids), 0) = 0 OR d.employee_id::text = ANY (p_employee_ids))
      AND (COALESCE(cardinality(p_payment_statuses), 0) = 0 OR d.o_norm_payment = ANY (p_payment_statuses))
      AND (COALESCE(cardinality(p_statuses), 0) = 0 OR d.norm_status = ANY (p_statuses))
      AND (COALESCE(cardinality(p_order_statuses), 0) = 0
           OR (COALESCE(d.o_status, '') <> '' AND d.o_status = ANY (p_order_statuses)))
      AND (COALESCE(cardinality(p_payment_methods), 0) = 0
           OR d.o_method = ANY (p_payment_methods)
           OR (d.o_method = 'no_payment' AND 'no_payment_method' = ANY (p_payment_methods)))
      AND (COALESCE(cardinality(p_record_types), 0) = 0 OR COALESCE(d.record_type, '') = ANY (p_record_types))
      AND (COALESCE(p_search, '') = '' OR strpos(lower(d.e_name), p_search) > 0)
),
period_comm AS (
    SELECT * FROM filtered WHERE is_commission
),
by_employee AS (
    SELECT employee_name AS name,
           COALESCE(SUM(amount) FILTER (WHERE norm_status = 'paid'), 0)    AS paid,
           COALESCE(SUM(amount) FILTER (WHERE norm_status = 'pending'), 0) AS pending,
           COALESCE(SUM(amount) FILTER (WHERE norm_status = 'pending'
                                          AND o_status IN ('completed', 'invoiced', 'delivered')), 0) AS pending_completed
    FROM period_comm
    GROUP BY employee_name
),
keyed AS (
    SELECT f.*,
           lower(translate(f.employee_name,
                 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇç',
                 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCc')) AS k_employee,
           (SELECT string_agg(CASE WHEN m[1] ~ '^[0-9]' THEN lpad(m[1], 12, '0') ELSE lower(m[1]) END, '')
              FROM regexp_matches(COALESCE(NULLIF(f.o_number, ''), 'N/A'), '([0-9]+|[^0-9]+)', 'g') AS m) AS k_order,
           CASE p_date_field
               WHEN 'payment'    THEN CASE WHEN f.norm_status = 'paid'
                                           THEN COALESCE(to_char(f.payment_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), '')
                                           ELSE COALESCE(f.filter_day::text, '') END
               WHEN 'generation' THEN COALESCE(f.reference_date::text, '')
               WHEN 'entry'      THEN COALESCE(f.o_entry_date::text, f.reference_date::text, '')
               ELSE                   COALESCE(f.order_day::text, f.reference_date::text, '')
           END AS k_date
    FROM filtered f
),
ranked AS (
    SELECT k.*,
           row_number() OVER (
               ORDER BY
                   CASE WHEN p_sort_by = 'employee' AND p_sort_order = 'asc'  THEN k.k_employee END COLLATE "C" ASC,
                   CASE WHEN p_sort_by = 'employee' AND p_sort_order = 'desc' THEN k.k_employee END COLLATE "C" DESC,
                   CASE WHEN p_sort_by = 'order'    AND p_sort_order = 'asc'  THEN k.k_order END COLLATE "C" ASC,
                   CASE WHEN p_sort_by = 'order'    AND p_sort_order = 'desc' THEN k.k_order END COLLATE "C" DESC,
                   CASE WHEN p_sort_by = 'amount'   AND p_sort_order = 'asc'  THEN k.amount END ASC,
                   CASE WHEN p_sort_by = 'amount'   AND p_sort_order = 'desc' THEN k.amount END DESC,
                   CASE WHEN p_sort_by = 'status'   AND p_sort_order = 'asc'  THEN k.norm_status END COLLATE "C" ASC,
                   CASE WHEN p_sort_by = 'status'   AND p_sort_order = 'desc' THEN k.norm_status END COLLATE "C" DESC,
                   CASE WHEN p_sort_by NOT IN ('employee', 'order', 'amount', 'status') AND p_sort_order = 'asc'  THEN k.k_date END COLLATE "C" ASC,
                   CASE WHEN p_sort_by NOT IN ('employee', 'order', 'amount', 'status') AND p_sort_order = 'desc' THEN k.k_date END COLLATE "C" DESC,
                   k.reference_date ASC, k.id ASC
           ) AS rn
    FROM keyed k
),
totals AS (
    SELECT COUNT(*) AS total_items,
           GREATEST(1, CEIL(COUNT(*)::numeric / GREATEST(1, p_page_size)))::int AS total_pages
    FROM filtered
),
paging AS (
    SELECT total_items,
           total_pages,
           LEAST(GREATEST(1, p_page), total_pages) AS current_page
    FROM totals
)
SELECT jsonb_build_object(
    'items', COALESCE((
        SELECT jsonb_agg(
                   rk.rec || jsonb_build_object(
                       'status',                rk.norm_status,
                       'employee_name',         rk.employee_name,
                       'order_number',          COALESCE(NULLIF(rk.o_number, ''), 'N/A'),
                       'order_status',          rk.o_status,
                       'order_payment_status',  CASE WHEN COALESCE(rk.o_payment_status, '') <> '' THEN rk.o_norm_payment END,
                       'order_client_name',     NULL,
                       'order_entry_date',      rk.o_entry_date,
                       'order_completion_date', rk.o_completion_date,
                       'order_total_amount',    COALESCE(rk.o_total_amount, 0)
                   ) ORDER BY rk.rn)
        FROM ranked rk, paging pg
        WHERE rk.rn > (pg.current_page - 1) * GREATEST(1, p_page_size)
          AND rk.rn <= pg.current_page * GREATEST(1, p_page_size)
    ), '[]'::jsonb),
    'pagination', (SELECT jsonb_build_object('page', current_page, 'pageSize', GREATEST(1, p_page_size),
                                             'totalItems', total_items, 'totalPages', total_pages) FROM paging),
    'summary', jsonb_build_object(
        'paid',          COALESCE((SELECT SUM(amount) FROM period_comm WHERE norm_status = 'paid'), 0),
        'pending',       COALESCE((SELECT SUM(amount) FROM period_comm WHERE norm_status = 'pending'), 0),
        'paidCount',     (SELECT COUNT(*) FROM period_comm WHERE norm_status = 'paid'),
        'pendingCount',  (SELECT COUNT(*) FROM period_comm WHERE norm_status = 'pending'),
        'pendingCompleted',      COALESCE((SELECT SUM(amount) FROM period_comm
                                           WHERE norm_status = 'pending' AND o_status IN ('completed', 'invoiced', 'delivered')), 0),
        'pendingCompletedCount', (SELECT COUNT(*) FROM period_comm
                                  WHERE norm_status = 'pending' AND o_status IN ('completed', 'invoiced', 'delivered')),
        'pendingCompletedOverdue', jsonb_build_object(
            'count', (SELECT COUNT(*) FROM period_comm
                      WHERE norm_status = 'pending' AND is_old AND o_status IN ('completed', 'invoiced', 'delivered')),
            'total', COALESCE((SELECT SUM(amount) FROM period_comm
                               WHERE norm_status = 'pending' AND is_old AND o_status IN ('completed', 'invoiced', 'delivered')), 0)),
        'count',         (SELECT COUNT(*) FROM filtered),
        'pendingOverdue', jsonb_build_object(
            'count', (SELECT COUNT(*) FROM filtered WHERE is_commission AND norm_status = 'pending' AND is_old),
            'total', COALESCE((SELECT SUM(amount) FROM filtered WHERE is_commission AND norm_status = 'pending' AND is_old), 0)),
        'employeeCount',               (SELECT COUNT(*) FROM by_employee),
        'employeeCountWithCommission', (SELECT COUNT(*) FROM by_employee WHERE paid + pending > 0)
    ),
    'byEmployee', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', name, 'total', paid + pending, 'paid', paid, 'pending', pending,
                                            'pendingCompleted', pending_completed)
                         ORDER BY paid + pending DESC, name ASC)
        FROM by_employee
    ), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.report_commissions(uuid, date, date, text, text[], text[], text[], text[], text[], text[], text, text, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_commissions(uuid, date, date, text, text[], text[], text[], text[], text[], text[], text, text, text, integer, integer, integer) TO service_role;

COMMENT ON FUNCTION public.report_commissions(uuid, date, date, text, text[], text[], text[], text[], text[], text[], text, text, text, integer, integer, integer) IS
    'Relatório de Comissões (filtros, resumo, gráfico por funcionário e página da lista). Espelha server/api/reports/commissions.get.ts.';
