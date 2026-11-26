-- =============================================================================
-- ROLLBACK (manual) de 20240101000134_report_profit_extras_expenses_by_behavior
-- NAO fica em supabase/migrations: nunca roda automaticamente.
-- Recria report_profit_monthly_extras com o corpo da migration 132 (sem expensesByBehaviorGroup).
-- Reverter o codigo antes (ele tolera a ausencia da chave: a tela mostra os grupos sem separar fixas e variaveis).
-- Execucao: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20240101000132_report_profit_extras_monthly_commission.sql
-- =============================================================================
SELECT 'Reaplique a migration 132 (CREATE OR REPLACE) para restaurar a versao anterior da funcao.' AS instrucao;
