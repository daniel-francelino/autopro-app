-- =============================================================================
-- D6 / migration 20240101000113_seed_orders_receive_permissions
-- Contagem ANTES/DEPOIS de quantas roles recebem cada codigo.
-- SOMENTE LEITURA (apenas SELECT). Nao executar sem autorizacao.
-- Rodar o bloco inteiro ANTES de aplicar a 113 e de novo DEPOIS; comparar.
-- Esperado DEPOIS: para cada par, roles_com_codigo_novo >= roles_com_codigo_legado
-- (igual quando ninguem tinha o codigo novo antes) e Q3 = 0.
-- =============================================================================

-- Q1. Por par legado -> novo: roles ativas com o codigo legado concedido,
--     roles com o codigo novo concedido, e quantas a 113 ira (antes) /
--     foi (depois) responsavel por conceder.
WITH eq(old_code, new_code) AS (
  VALUES
    ('orders.pay',       'orders.receive'),
    ('orders.cancel',    'orders.reverse_payment'),
    ('financial.delete', 'orders.delete_installment'),
    ('financial.read',   'orders.view_financials')
),
granted AS (
  SELECT ra.role_id, a.code, ra.created_by
  FROM public.role_actions ra
  JOIN public.actions a ON a.id = ra.action_id
  JOIN public.roles r   ON r.id = ra.role_id AND r.deleted_at IS NULL
  WHERE ra.is_granted = true
    AND ra.deleted_at IS NULL
)
SELECT
  eq.old_code,
  eq.new_code,
  (SELECT count(DISTINCT g.role_id) FROM granted g WHERE g.code = eq.old_code)  AS roles_com_codigo_legado,
  (SELECT count(DISTINCT g.role_id) FROM granted g WHERE g.code = eq.new_code)  AS roles_com_codigo_novo,
  (SELECT count(*) FROM granted g
     WHERE g.code = eq.new_code AND g.created_by = 'migration-113')            AS concedidas_pela_113,
  (SELECT count(*) FROM granted g
     WHERE g.code = eq.old_code
       AND NOT EXISTS (SELECT 1 FROM public.role_actions x
                       JOIN public.actions na ON na.id = x.action_id
                       WHERE x.role_id = g.role_id AND na.code = eq.new_code)) AS pendentes_de_concessao
FROM eq
ORDER BY eq.new_code;

-- Q2. Catalogo: os 4 codigos existem, nao estao soft-deleted e quem os criou.
SELECT code, action_type, created_by, deleted_at IS NOT NULL AS soft_deleted
FROM public.actions
WHERE code IN ('orders.receive', 'orders.reverse_payment',
               'orders.delete_installment', 'orders.view_financials')
ORDER BY code;

-- Q3. Divergencia migration x runtime: requireOrgPermission NAO filtra
--     role_actions.deleted_at nem roles.deleted_at. Linhas com codigo legado
--     is_granted = true mas deleted_at preenchido continuam valendo em runtime
--     e NAO recebem o codigo novo pela 113 (perda de acesso apos o passo 2).
SELECT a.code, count(*) AS linhas_soft_deleted_mas_efetivas
FROM public.role_actions ra
JOIN public.actions a ON a.id = ra.action_id
WHERE a.code IN ('orders.pay', 'orders.cancel', 'financial.delete', 'financial.read')
  AND ra.is_granted = true
  AND ra.deleted_at IS NOT NULL
GROUP BY a.code;

-- Q4. Distribuicao por organizacao (amostra para revisao manual pelo dono,
--     principalmente orders.view_financials). Sem dados pessoais.
SELECT r.organization_id, r.name AS role_name, r.is_system_role, a.code, ra.created_by
FROM public.role_actions ra
JOIN public.actions a ON a.id = ra.action_id
JOIN public.roles r   ON r.id = ra.role_id AND r.deleted_at IS NULL
WHERE a.code IN ('orders.receive', 'orders.reverse_payment',
                 'orders.delete_installment', 'orders.view_financials')
  AND ra.is_granted = true
  AND ra.deleted_at IS NULL
ORDER BY r.organization_id, r.name, a.code;
