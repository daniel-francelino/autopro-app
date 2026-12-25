-- =============================================================================
-- Migration: 20240101000113_seed_orders_receive_permissions
-- Description:
--   D6 of the OS receipt plan (docs/product/plano-implementacao-recebimento-os.md,
--   section 2.8, "Migration A"): adds four permission codes to the global
--   actions catalogue and grants them by equivalence to roles that already
--   hold the legacy code.
--
--   Catalogue (INSERT ... ON CONFLICT (code) DO NOTHING):
--     orders.receive, orders.reverse_payment, orders.delete_installment,
--     orders.view_financials.
--
--   Grants by equivalence (only role_actions with is_granted = true and
--   deleted_at IS NULL, and roles with deleted_at IS NULL):
--     orders.pay        -> orders.receive
--     orders.cancel     -> orders.reverse_payment
--     financial.delete  -> orders.delete_installment
--     financial.read    -> orders.view_financials
--   The owner (profiles.is_owner) and the system role 'admin' bypass
--   role_actions in requireOrgPermission, so they need no grant.
--
--   - The new codes are INERT until the server starts requiring them (step 2
--     of D6). Apply this migration before that code is deployed.
--   - Marker: role_actions.created_by = 'migration-113'. Rollback:
--     supabase/rollbacks/20240101000113_seed_orders_receive_permissions.down.sql
--   - ON CONFLICT (role_id, action_id) DO NOTHING: existing rows are never
--     touched and re-running does not duplicate.
-- =============================================================================

INSERT INTO public.actions (code, name, resource, action_type, description, created_by)
VALUES
  ('orders.receive', 'Receber pagamentos da OS', 'orders', 'update', 'Permite registrar recebimentos (sinal, pagamento, parcelas) nas ordens de serviço.', 'migration'),
  ('orders.reverse_payment', 'Estornar pagamentos da OS', 'orders', 'update', 'Permite estornar pagamentos recebidos nas ordens de serviço.', 'migration'),
  ('orders.delete_installment', 'Excluir parcelas da OS', 'orders', 'delete', 'Permite excluir parcelas do plano de pagamento das ordens de serviço.', 'migration'),
  ('orders.view_financials', 'Ver valores financeiros da OS', 'orders', 'read', 'Permite ver custos, margens e comissões nas ordens de serviço.', 'migration')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_actions (role_id, action_id, is_granted, created_by)
SELECT ra.role_id, new_action.id, true, 'migration-113'
FROM public.role_actions ra
JOIN public.actions old_action
  ON old_action.id = ra.action_id
JOIN (VALUES
  ('orders.pay', 'orders.receive'),
  ('orders.cancel', 'orders.reverse_payment'),
  ('financial.delete', 'orders.delete_installment'),
  ('financial.read', 'orders.view_financials')
) AS eq(old_code, new_code)
  ON eq.old_code = old_action.code
JOIN public.actions new_action
  ON new_action.code = eq.new_code
JOIN public.roles r
  ON r.id = ra.role_id
 AND r.deleted_at IS NULL
WHERE ra.is_granted = true
  AND ra.deleted_at IS NULL
ON CONFLICT (role_id, action_id) DO NOTHING;
