-- D4 (docs/product/plano-implementacao-recebimento-os.md, 2.5) — SOMENTE LEITURA.
-- Conta comissoes JA liberadas (employee_financial_records, record_type = 'commission') em OS NAO concluidas.
-- Uso: comunicar a equipe antes de publicar a trava de D4. Nao altera nada; as comissoes existentes permanecem.
-- Nao executado pelo desenvolvedor contra nenhum banco.

-- Status liberaveis (D4): completed, invoiced, delivered. 'cancelled' aparece como os_status proprio na consulta 1 e na 3.

-- 1) Resumo por organizacao e situacao do registro (pending/paid) e status da OS.
SELECT
  so.organization_id,
  so.status                       AS os_status,
  efr.status                      AS commission_status,
  COUNT(*)                        AS commission_records,
  COUNT(DISTINCT efr.service_order_id) AS orders,
  SUM(efr.amount)                 AS total_amount
FROM employee_financial_records efr
JOIN service_orders so
  ON so.id = efr.service_order_id
 AND so.organization_id = efr.organization_id
WHERE efr.record_type = 'commission'
  AND efr.deleted_at IS NULL
  AND so.deleted_at IS NULL
  AND so.status NOT IN ('completed', 'invoiced', 'delivered')
GROUP BY so.organization_id, so.status, efr.status
ORDER BY so.organization_id, so.status, efr.status;

-- 2) Total geral (uma linha).
SELECT
  COUNT(*)                             AS commission_records,
  COUNT(DISTINCT efr.service_order_id) AS orders,
  COALESCE(SUM(efr.amount), 0)         AS total_amount
FROM employee_financial_records efr
JOIN service_orders so
  ON so.id = efr.service_order_id
 AND so.organization_id = efr.organization_id
WHERE efr.record_type = 'commission'
  AND efr.deleted_at IS NULL
  AND so.deleted_at IS NULL
  AND so.status NOT IN ('completed', 'invoiced', 'delivered');

-- 3) Somente OS canceladas (linha separada, para a comunicacao).
SELECT
  COUNT(*)                             AS commission_records,
  COUNT(DISTINCT efr.service_order_id) AS orders,
  COALESCE(SUM(efr.amount), 0)         AS total_amount
FROM employee_financial_records efr
JOIN service_orders so
  ON so.id = efr.service_order_id
 AND so.organization_id = efr.organization_id
WHERE efr.record_type = 'commission'
  AND efr.deleted_at IS NULL
  AND so.deleted_at IS NULL
  AND so.status = 'cancelled';
