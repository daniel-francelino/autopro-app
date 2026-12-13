-- =============================================================================
-- ROLLBACK (manual) de 20240101000113_seed_orders_receive_permissions
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Ordem: 1) role_actions concedidas pela migration (created_by = 'migration-113');
--        2) actions dos 4 codigos, SOMENTE se nao restar nenhuma role_actions
--           (role_actions.action_id e ON DELETE CASCADE: apagar a action
--           apagaria tambem concessoes manuais feitas depois).
-- Pre-requisito: o codigo do servidor/front que exige os codigos novos ja foi
-- revertido (senao so owner/admin conseguem receber/estornar).
-- Idempotente. Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <este arquivo>
-- =============================================================================

SET lock_timeout = '5s';

BEGIN;

DELETE FROM public.role_actions WHERE created_by = 'migration-113';

DO $$
DECLARE
  remaining integer;
BEGIN
  SELECT count(*) INTO remaining
  FROM public.role_actions ra
  JOIN public.actions a ON a.id = ra.action_id
  WHERE a.code IN ('orders.receive', 'orders.reverse_payment', 'orders.delete_installment', 'orders.view_financials');

  IF remaining > 0 THEN
    RAISE NOTICE 'Mantendo actions: % concessoes manuais ainda referenciam os codigos. Revise antes de remover.', remaining;
  ELSE
    DELETE FROM public.actions
    WHERE code IN ('orders.receive', 'orders.reverse_payment', 'orders.delete_installment', 'orders.view_financials')
      AND created_by = 'migration';
  END IF;
END $$;

COMMIT;
