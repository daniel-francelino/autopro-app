-- Migration 120: RPC report_overview_payments (cards "Pagamentos das OS" da Visão Geral)
--
-- Função separada de report_overview (migration 117, não alterada): o endpoint chama as duas e junta o resultado.
-- Mesma população da receita: OS finalizadas por data de conclusão (fallback entry_date no legado) e em andamento por entry_date, no período, sem deleted_at; orçamento e canceladas ficam fora.
--
-- Regras (mesma semântica do Relatório de Clientes, migration 118):
--   * OS finalizadas = completed | invoiced | delivered; OS em andamento = open | in_progress | waiting_for_part.
--   * Recebido por OS = soma dos recebimentos reais (financial_transactions income/paid, sem deleted_at), ligados
--     direto à OS ou via parcela (service_order_installments). OS com payment_status 'paid' conta o total
--     (legado sem transação); o recebido nunca passa do total da OS.
--   * Retorno:
--       receivedCompleted / pendingCompleted : recebido e a receber (total - recebido) das OS finalizadas;
--       ordersPaid / ordersPartial / ordersUnpaid : OS finalizadas quitadas, com pagamento parcial e sem nenhum recebimento;
--       advancesInProgress / advanceOrders   : valor já recebido em OS ainda em andamento (adiantamento/entrada) e quantas OS.
--   * Não separa vencido de a vencer (decisão de produto pendente: docs/business/relatorio-clientes-receita-pagamentos-parcelamento.md).
--
-- SECURITY INVOKER + EXECUTE só para service_role: o backend valida permissão e organização antes.

CREATE OR REPLACE FUNCTION public.report_overview_payments(
    p_organization_id uuid,
    p_from            date,
    p_to              date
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
        SELECT o.id,
               COALESCE(o.total_amount, 0) AS total_amount,
               (o.status IN ('completed', 'invoiced', 'delivered')) AS is_completed,
               (lower(btrim(COALESCE(o.payment_status, ''))) = 'paid') AS is_paid,
               CASE WHEN o.status IN ('completed', 'invoiced', 'delivered')
                    THEN COALESCE(o.completion_date, o.entry_date)
                    ELSE o.entry_date
               END AS ref_date
        FROM public.service_orders o
        WHERE o.organization_id = p_organization_id
          AND o.deleted_at IS NULL
          AND o.status IN ('completed', 'invoiced', 'delivered', 'open', 'in_progress', 'waiting_for_part')
    ) s
    WHERE s.ref_date BETWEEN p_from AND p_to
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
    SELECT o.is_completed,
           o.total_amount,
           CASE WHEN o.is_paid THEN o.total_amount
                ELSE LEAST(o.total_amount, COALESCE(r.amount, 0))
           END AS paid
    FROM orders o
    LEFT JOIN received r ON r.order_id = o.id
)
SELECT jsonb_build_object(
    'receivedCompleted',  COALESCE(SUM(paid) FILTER (WHERE is_completed), 0),
    'pendingCompleted',   COALESCE(SUM(total_amount - paid) FILTER (WHERE is_completed), 0),
    'ordersPaid',         COUNT(*) FILTER (WHERE is_completed AND paid >= total_amount),
    'ordersPartial',      COUNT(*) FILTER (WHERE is_completed AND paid > 0 AND paid < total_amount),
    'ordersUnpaid',       COUNT(*) FILTER (WHERE is_completed AND paid = 0 AND total_amount > 0),
    'advancesInProgress', COALESCE(SUM(paid) FILTER (WHERE NOT is_completed), 0),
    'advanceOrders',      COUNT(*) FILTER (WHERE NOT is_completed AND paid > 0)
)
FROM per_order;
$$;

REVOKE ALL ON FUNCTION public.report_overview_payments(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_overview_payments(uuid, date, date) TO service_role;
