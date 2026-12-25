-- D2 (read-only, NAO executar sem autorizacao): OS cujo alocado ou recebido excede total_amount.
-- Conferencia do residuo aceito (recebimentos simultaneos) e do KF-76 (PATCH de parcela sem teto).

-- 1) Alocado: soma das linhas ativas de service_order_installments > total_amount
SELECT so.organization_id, so.id AS service_order_id, so.number, so.total_amount,
       sum(i.amount) AS alocado, sum(i.amount) - so.total_amount AS excesso
FROM service_orders so
JOIN service_order_installments i
  ON i.service_order_id = so.id AND i.organization_id = so.organization_id AND i.deleted_at IS NULL
WHERE so.deleted_at IS NULL
GROUP BY so.organization_id, so.id, so.number, so.total_amount
HAVING sum(i.amount) > so.total_amount + 0.005
ORDER BY so.organization_id, excesso DESC;

-- 2) Recebido: transacoes de entrada pagas ligadas as parcelas ativas > total_amount
SELECT so.organization_id, so.id AS service_order_id, so.number, so.total_amount,
       sum(ft.amount) AS recebido, sum(ft.amount) - so.total_amount AS excesso
FROM service_orders so
JOIN service_order_installments i
  ON i.service_order_id = so.id AND i.organization_id = so.organization_id AND i.deleted_at IS NULL
JOIN financial_transactions ft
  ON ft.service_order_installment_id = i.id AND ft.organization_id = so.organization_id
 AND ft.type = 'income' AND ft.status = 'paid' AND ft.deleted_at IS NULL
WHERE so.deleted_at IS NULL
GROUP BY so.organization_id, so.id, so.number, so.total_amount
HAVING sum(ft.amount) > so.total_amount + 0.005
ORDER BY so.organization_id, excesso DESC;
