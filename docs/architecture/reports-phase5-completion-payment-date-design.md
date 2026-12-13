# Fase 5: desenho de completion_date (BL-56), payment_date (BL-57) e correção BL-31

Autor: `software-architect` (2026-11-17), gravado pela sessão principal. Plano: `docs/engineering/reports-audit-backlog-implementation-plan.md`.

## Achados que mudam o plano
1. `service_orders.completion_date` JÁ EXISTE (date, migration 018:42; índice (organization_id, completion_date) em 018:251). Ninguém grava: `server/api/service-orders/index.post.ts:158` faz `keepExisting('completion_date', null)`. Lida por `reports/commissions.get.ts:205`, `commissions/[id].get.ts:346`, `export-csv.post.ts:98`. BL-56 não precisa de schema novo.
2. `financial_transactions` NÃO tem `payment_date` (migration 021). BL-57 cria a coluna.
3. Mesma falha do BL-31 no extrato em `server/api/financial/[id]/pay.post.ts:64` (`transaction_date: existing.due_date`) e `pay-entries-bulk.post.ts:~112`.
4. `installments/[installmentId]/pay.post.ts:93` (ramo com transação existente) sobrescreve `due_date` do lançamento com `paymentDate`.
5. Datas padrão em UTC (`new Date().toISOString().split('T')[0]`) em process-payment:104, down-payment:71, receive-extra-payment:70, installments/pay:50, financial/[id]/pay:64. Trocar por `dayKeyBRT(new Date())` (lib/utils/brazil-time.ts).

## BL-56 completion_date
Ponto único de transição: `server/api/service-orders/index.post.ts`, ramo `isUpdate` (orderPayload 140-160, `.update` ~261). `enteringFinal` = status anterior fora de {completed, invoiced, delivered} e novo dentro (reusar `isCommissionReleasableStatus`, `COMMISSION_RELEASABLE_STATUSES` em service-order-commissions.ts:455). Se enteringFinal e `existingOrder.completion_date` nulo: `completion_date = dayKeyBRT(new Date())`. Nunca regravar. Remover completion_date do `keepExisting` (servidor ignora valor do cliente). Mesmo update protegido pela trava por `updated_at` (D7). Na criação com status final, mesma lógica. Recuo de status: MANTER a data (constante `CLEAR_COMPLETION_ON_REOPEN = false`; decisão do PO). Evento: histórico já rotula `completion_date` (os-history/render.ts:50); confirmar em os-history/diff.ts se o diff por campo já emite; se não, incluir no payload do `order.status_changed` existente.

## BL-57 payment_date (financial_transactions)
Tipo: `date` (dia civil BRT), como due_date, bank_account_statements.transaction_date e service_order_installments.payment_date (evita o problema de deploy da migration 111). A confirmar com data-integrity-auditor.
Caminhos (gravar o dia efetivo BRT; limpar ao reabrir):
1. `server/utils/financial-income.ts:62` (insert) e `:139` (extrato): novo parâmetro `paymentDate`; grava quando 'paid'; extrato usa paymentDate.
2. `service-orders/[id]/process-payment.post.ts:232`.
3. `down-payment.post.ts:97`.
4. `receive-extra-payment.post.ts:96`.
5. `installments/[installmentId]/pay.post.ts:210`.
6. mesmo arquivo `:91` (transação existente): gravar payment_date; não sobrescrever due_date.
7. mesmo arquivo `~:135` (extrato) e `:50` (default UTC).
8. `financial/[id]/pay.post.ts:93` e `:64` (extrato com due_date hoje).
9. `financial/pay-entries-bulk.post.ts:134` e `~:112`.
10. `financial/pay-commissions-bulk.post.ts:164`.
11. `reports/commissions/[id]/pay.post.ts:~100`.
12. `financial/index.post.ts:180` (status livre; filhas recorrentes herdam null).
13. `financial/[id].put.ts:~42` (status livre; ao reabrir, payment_date = null).
Estornos fazem soft delete e não precisam limpar. Fora do escopo: `purchases/[id]/pay.post.ts` (só toca purchases) e `update-recurring.post.ts:192`.

## BL-31
Em process-payment: `dueDate: installmentStatus === 'paid' ? effectiveDate : installmentDate` + `paymentDate: effectiveDate`; extrato usa paymentDate; default UTC -> dayKeyBRT. A parcela já grava `payment_date: effectiveDate` corretamente. Backfill (116): lançamentos income paid de parcela paga com `tx.due_date = parcela.due_date <> parcela.payment_date` e parcela com exatamente UM lançamento pago; log em `_bl31_backfill_log`; rollback restaura só onde valor atual = valor_novo. Risco: cadeia previous_balance/balance_after do extrato (não verificado se alguma tela ordena por transaction_date).

## Migrations
- 114 (esquema, aditivo, idempotente): `financial_transactions ADD COLUMN IF NOT EXISTS payment_date date`, `payment_date_approx boolean NOT NULL DEFAULT false`; `service_orders ADD COLUMN IF NOT EXISTS completion_date_approx boolean NOT NULL DEFAULT false`; índice parcial `idx_ft_org_payment_date (organization_id, payment_date) WHERE status='paid' AND deleted_at IS NULL`; `SET lock_timeout='5s'`; COMMENTs. Deploy: migration ANTES do código. Rollback `114.down.sql` (DROP INDEX/COLUMN IF EXISTS).
- 115 (backfill BL-56/57, dados, "data aproximada") e 116 (backfill BL-31): DEFERIDOS; só após lotes L1-L5 em produção, com dry run, backup e aval do data-integrity-auditor e do usuário.
- Código: ao gravar data real em linha com flag approx, zerar a flag no mesmo update.

## Lotes
L1 esquema (114). L2 BL-56 (index.post.ts + teste). L3 núcleo de recebimento (financial-income, process-payment, down-payment, receive-extra-payment, installments/pay). L4 financeiro manual (financial/[id]/pay, pay-entries-bulk, financial/index.post, financial/[id].put). L5 despesas de comissão (pay-commissions-bulk, commissions/[id]/pay). L6 backfill (adiado).

## O que NÃO muda nos relatórios
Nenhuma consulta de relatório lê payment_date/completion_date nesta fase; due_date segue como data de caixa; sem mudança de fórmula, arredondamento, status ou regra de comissão/bônus. employee_financial_records.payment_date (migration 111) não é tocado.

## Decisões abertas
PO: recuo mantém ou limpa completion_date (proposto: manter). Data-integrity-auditor: date vs timestamptz; regras de aproximação; dimensionamento do backfill. Antes do L3: verificar se alguma tela ordena extrato por transaction_date.
