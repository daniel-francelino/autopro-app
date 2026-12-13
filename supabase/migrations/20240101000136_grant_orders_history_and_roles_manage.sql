-- =============================================================================
-- Migration: 20240101000136_grant_orders_history_and_roles_manage
-- Description: Concessoes que faltavam apos a rodada de permissoes novas (108 a 113).
--   * role global 'admin': tudo que o catalogo tem e nenhuma role concedia
--       orders.history, roles.manage_members, roles.manage_permissions
--   * role 'marcineia' (organizacao fda7...): orders.history (ela ja tem orders.read,
--       que o historico da OS exige). NAO recebe roles.manage_* (auto-concessao, AC-8.4).
--   anderson e manager ficam como estao (decisao do responsavel, 2026-12-13).
--   - Marcador: role_actions.created_by = 'migration-136'. Idempotente (ON CONFLICT DO NOTHING).
--   - Rollback manual: supabase/rollbacks/20240101000136_grant_orders_history_and_roles_manage.down.sql
-- =============================================================================

INSERT INTO public.role_actions (role_id, action_id, is_granted, created_by)
SELECT r.id, a.id, true, 'migration-136'
FROM public.roles r
JOIN public.actions a ON a.code IN ('orders.history', 'roles.manage_members', 'roles.manage_permissions')
WHERE r.name = 'admin' AND r.organization_id IS NULL AND r.deleted_at IS NULL
ON CONFLICT (role_id, action_id) DO NOTHING;

INSERT INTO public.role_actions (role_id, action_id, is_granted, created_by)
SELECT r.id, a.id, true, 'migration-136'
FROM public.roles r
JOIN public.actions a ON a.code = 'orders.history'
WHERE r.name = 'marcineia' AND r.organization_id IS NOT NULL AND r.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.role_actions ra JOIN public.actions oa ON oa.id = ra.action_id
    WHERE ra.role_id = r.id AND oa.code = 'orders.read' AND ra.is_granted AND ra.deleted_at IS NULL
  )
ON CONFLICT (role_id, action_id) DO NOTHING;
