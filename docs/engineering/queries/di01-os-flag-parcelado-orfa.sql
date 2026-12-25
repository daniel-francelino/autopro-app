-- DI-01 (read-only, NAO executar sem autorizacao): OS com is_installment=true SEM linhas
-- 'installment' ativas ("flag orfa"). process-payment nao bloqueia essas OS (so usa a
-- trava otimista por updated_at). Causas conhecidas: remocao de parcela deixa a flag true
-- se sobrar down_payment/extra; dados legados.
SELECT so.id, so.organization_id, so.number, so.status, so.total_amount, so.updated_at
FROM service_orders so
WHERE so.deleted_at IS NULL
  AND so.is_installment = true
  AND NOT EXISTS (
    SELECT 1 FROM service_order_installments i
    WHERE i.service_order_id = so.id
      AND i.kind = 'installment'
      AND i.deleted_at IS NULL
  )
ORDER BY so.organization_id, so.number;

-- Contagem por organizacao
SELECT so.organization_id, count(*) AS os_flag_orfa
FROM service_orders so
WHERE so.deleted_at IS NULL
  AND so.is_installment = true
  AND NOT EXISTS (
    SELECT 1 FROM service_order_installments i
    WHERE i.service_order_id = so.id AND i.kind = 'installment' AND i.deleted_at IS NULL
  )
GROUP BY so.organization_id;
