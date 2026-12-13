-- B2 (COM-4 / D9): modo sombra do drift de total da OS. SOMENTE LEITURA (apenas SELECT).
-- NAO executar sem autorizacao de leitura em producao (D9). Nenhuma escrita, nenhuma DDL.
-- Replica lib/utils/service-order-totals.ts (computeServiceOrderTotals):
--   itens validos: descricao/nome nao vazios e quantity > 0; quantity/unit_price com piso 0;
--   total_price = round(quantity * unit_price, 2); subtotal = soma;
--   desconto efetivo = LEAST(GREATEST(discount, 0), subtotal); total = subtotal - desconto efetivo;
--   impostos (se apply_taxes): por taxa round(total * GREATEST(rate,0) / 100, 2), somados.
--   NOTA: no motor, total_amount NAO inclui impostos; impostos sao comparados a parte (total_taxes_amount).
-- Divergencia: |gravado - recalculado| >= 0.01.
-- Diferenca de arredondamento: numeric usa "meio afastado de zero" (igual a "meio para cima" p/ valores >= 0).
-- Uso: rode o bloco 1 (resumo por organizacao); para detalhes, rode o bloco 2 (limite 200 por org opcional).

-- ============ Bloco 1: resumo por organizacao ============
WITH item_calc AS (
  SELECT
    so.id AS order_id,
    COALESCE(SUM(
      ROUND(
        GREATEST(COALESCE(NULLIF(i->>'quantity', '')::numeric, 0), 0)
        * GREATEST(COALESCE(NULLIF(i->>'unit_price', '')::numeric, 0), 0), 2)
    ) FILTER (
      WHERE COALESCE(NULLIF(btrim(i->>'description'), ''), NULLIF(btrim(i->>'name'), '')) IS NOT NULL
        AND COALESCE(NULLIF(i->>'quantity', '')::numeric, 0) > 0
    ), 0) AS subtotal
  FROM public.service_orders so
  LEFT JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(so.items) = 'array' THEN so.items ELSE '[]'::jsonb END
  ) AS i ON true
  WHERE so.deleted_at IS NULL
  GROUP BY so.id
),
totals AS (
  SELECT
    so.id, so.organization_id, so.total_amount, so.total_taxes_amount, so.apply_taxes,
    so.selected_taxes, ic.subtotal,
    LEAST(GREATEST(COALESCE(so.discount, 0), 0), ic.subtotal) AS eff_discount
  FROM public.service_orders so
  JOIN item_calc ic ON ic.order_id = so.id
),
calc AS (
  SELECT
    t.*,
    (t.subtotal - t.eff_discount) AS recalc_total,
    CASE WHEN t.apply_taxes AND jsonb_typeof(t.selected_taxes) = 'array' THEN
      COALESCE((
        SELECT SUM(ROUND((t.subtotal - t.eff_discount)
          * GREATEST(COALESCE(NULLIF(x->>'rate', '')::numeric, 0), 0) / 100, 2))
        FROM jsonb_array_elements(t.selected_taxes) AS x
      ), 0)
    ELSE 0 END AS recalc_taxes
  FROM totals t
)
SELECT
  c.organization_id,
  COUNT(*)                                                                        AS total_os,
  COUNT(*) FILTER (WHERE ABS(COALESCE(c.total_amount, 0) - c.recalc_total) >= 0.01)       AS divergentes_total,
  COUNT(*) FILTER (WHERE ABS(COALESCE(c.total_taxes_amount, 0) - c.recalc_taxes) >= 0.01) AS divergentes_impostos,
  COUNT(*) FILTER (WHERE ABS(COALESCE(c.total_amount, 0) - c.recalc_total) >= 0.01
                      OR ABS(COALESCE(c.total_taxes_amount, 0) - c.recalc_taxes) >= 0.01) AS divergentes_qualquer,
  COALESCE(SUM(c.recalc_total - COALESCE(c.total_amount, 0))
    FILTER (WHERE ABS(COALESCE(c.total_amount, 0) - c.recalc_total) >= 0.01), 0)  AS soma_diferenca_total
FROM calc c
GROUP BY c.organization_id
ORDER BY divergentes_qualquer DESC, c.organization_id;

-- ============ Bloco 2: detalhe das divergentes (rode separado) ============
-- Mesmo CTE do bloco 1 ate "calc"; troque o SELECT final por:
--
-- SELECT c.organization_id, c.id AS service_order_id,
--        c.total_amount AS total_gravado, c.recalc_total AS total_recalculado,
--        c.total_taxes_amount AS impostos_gravados, c.recalc_taxes AS impostos_recalculados
-- FROM calc c
-- WHERE ABS(COALESCE(c.total_amount, 0) - c.recalc_total) >= 0.01
--    OR ABS(COALESCE(c.total_taxes_amount, 0) - c.recalc_taxes) >= 0.01
-- ORDER BY c.organization_id, ABS(COALESCE(c.total_amount, 0) - c.recalc_total) DESC
-- LIMIT 500;
