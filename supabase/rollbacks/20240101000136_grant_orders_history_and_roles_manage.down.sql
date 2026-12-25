-- ROLLBACK (manual) de 20240101000136_grant_orders_history_and_roles_manage.
-- Remove so as concessoes feitas pela migration (created_by = 'migration-136'). Idempotente.
DELETE FROM public.role_actions WHERE created_by = 'migration-136';
