-- Migration 131: report_commission_base devolve também o PENDENTE lançado por OS x funcionário (launched[].pending).
-- Só CREATE OR REPLACE (mesma assinatura, nenhuma chave removida): permite separar, na visão "Por conclusão da OS" do relatório
-- de Comissões, o lançado PAGO (= amount - pending) do PENDENTE, pelas OS concluídas no período (não pela data do pagamento).

CREATE OR REPLACE FUNCTION public.report_commission_base(
    p_organization_id uuid,
    p_from            date,
    p_to              date,
    p_order_statuses  text[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
WITH period_orders AS (
    SELECT s.id
    FROM (
        SELECT o.id,
               CASE WHEN o.status IN ('completed', 'invoiced', 'delivered')
                    THEN COALESCE(o.completion_date, o.entry_date)
                    ELSE o.entry_date
               END AS order_day
        FROM public.service_orders o
        WHERE o.organization_id = p_organization_id
          AND o.deleted_at IS NULL
          AND o.status IN ('completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part')
          AND (COALESCE(cardinality(p_order_statuses), 0) = 0 OR o.status = ANY (p_order_statuses))
    ) s
    WHERE s.order_day BETWEEN p_from AND p_to
),
recs AS (
    SELECT r.service_order_id, r.employee_id, r.amount,
           CASE lower(btrim(COALESCE(r.status, '')))
               WHEN 'paid'      THEN 'paid'
               WHEN 'cancelled' THEN 'cancelled'
               ELSE 'pending'
           END AS norm_status,
           (r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date AS pay_day
    FROM public.employee_financial_records r
    WHERE r.organization_id = p_organization_id
      AND r.deleted_at IS NULL
      AND r.record_type = 'commission'
),
order_state AS (
    -- Estado da OS para a liberação (espelha loadCommissionRecalcState): modo, total, recebido (parcelas pagas) e se há plano.
    SELECT po.id AS order_id,
           o.commission_release_mode AS mode,
           COALESCE(o.total_amount, 0) AS total,
           COALESCE((SELECT SUM(i.amount) FROM public.service_order_installments i
                      WHERE i.service_order_id = po.id AND i.organization_id = p_organization_id
                        AND i.status = 'paid' AND i.deleted_at IS NULL), 0) AS received,
           EXISTS (SELECT 1 FROM public.service_order_installments i
                    WHERE i.service_order_id = po.id AND i.organization_id = p_organization_id
                      AND i.kind = 'installment' AND i.deleted_at IS NULL) AS has_plan
    FROM period_orders po
    JOIN public.service_orders o ON o.id = po.id
),
launched AS (
    SELECT r.service_order_id, r.employee_id, SUM(r.amount) AS amount,
           COALESCE(SUM(r.amount) FILTER (WHERE r.norm_status = 'pending'), 0) AS pending_amount
    FROM recs r
    JOIN period_orders po ON po.id = r.service_order_id
    WHERE r.norm_status <> 'cancelled'
    GROUP BY r.service_order_id, r.employee_id
)
SELECT jsonb_build_object(
    'paid',         COALESCE((SELECT SUM(amount) FROM recs WHERE norm_status = 'paid' AND pay_day BETWEEN p_from AND p_to), 0),
    'paidCount',    (SELECT COUNT(*) FROM recs WHERE norm_status = 'paid' AND pay_day BETWEEN p_from AND p_to),
    'pending',      COALESCE((SELECT SUM(r.amount) FROM recs r JOIN period_orders po ON po.id = r.service_order_id WHERE r.norm_status = 'pending'), 0),
    'pendingCount', (SELECT COUNT(*) FROM recs r JOIN period_orders po ON po.id = r.service_order_id WHERE r.norm_status = 'pending'),
    'orderIds',     COALESCE((SELECT jsonb_agg(id) FROM period_orders), '[]'::jsonb),
    'orderStates',  COALESCE((SELECT jsonb_agg(jsonb_build_object('orderId', order_id, 'mode', mode, 'total', total, 'received', received, 'hasPlan', has_plan)) FROM order_state), '[]'::jsonb),
    'launched',     COALESCE((SELECT jsonb_agg(jsonb_build_object('orderId', service_order_id, 'employeeId', employee_id, 'amount', amount, 'pending', pending_amount)) FROM launched), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.report_commission_base(uuid, date, date, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_commission_base(uuid, date, date, text[]) TO service_role;
