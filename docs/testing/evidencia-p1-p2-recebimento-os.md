# Evidência P1, P2a, P2b — recebimento de OS (2026-11-16)

Ref.: `docs/product/plano-implementacao-recebimento-os.md` seções 2.0 e 4. Nenhum código de produção alterado.

## P1 — OS-G-04 (E2E): NÃO EXECUTADO
- Comando: `npx playwright test tests/e2e/service-orders/installments-extra-down-payment.e2e.ts -g "OS-G-04"`.
- Resultado real: `Error: Timed out waiting 300000ms from config.webServer.` O `nuxt dev` (porta 3100) não ficou pronto em 300 s (`Slow module @nuxt/ui took 14837.7ms`). O stack Docker E2E (gateway, auth, db, rest, storage) já estava ativo. Nenhum teste rodou: não há resultado de OS-G-04.
- Uma 2ª tentativa foi iniciada e interrompida por instrução do dono (E2E adiado). Os processos dela (PIDs 40136 e filhos) foram encerrados. O `nuxt dev` na 3300 e o `nuxt typecheck` já existiam e não foram tocados.
- Confirmação por leitura (não execução): `app/components/service-orders/detail/OSHeader.vue` define `canPay` com `payment_status === 'pending' && status === 'completed' && !installment_count`. Teste fast existente `P1` (`service-order-payments.test.ts`) prova que o sinal em OS aberta leva `payment_status` a `partial`. Logo, após sinal parcial e conclusão, `canPay` é falso e "Receber" some. Inferência por leitura + handler; a condição de UI não foi exercitada em teste (está inline no SFC). D1 segue "confirmado por leitura, E2E adiado".

## P2a — sinal = total + conclusão (D7): EXECUTADO (fast), atualizado após implementar D7
- Antes do D7 (leitura/execução de 2026-11-16): sinal 1000 = total 1000 + `POST /api/service-orders { status: 'completed' }` deixava `paid`, só a linha `down_payment`, `is_installment=false`, `installment_count=0` e **comissão 0** (nem `full` nem proporcional). Isso confirmou o defeito D7.
- Após D7 (`server/utils/service-order-reconcile.ts`, chamado em `index.post.ts` na transição para `completed`): o teste `P2a` em `tests/fast/service-orders/service-order-edit.test.ts` (it.each `full` e `proportional`) agora afirma: em OS aberta a comissão segue 0; após concluir, `payment_status=paid`, 1 única parcela (`down_payment`, `paid`, 1000, nenhuma parcela nova), `is_installment=true`, `installment_count=1`, comissão 100 (10% de 1000, integral nos dois modos) e 1 evento `payment.plan_reconciled_on_completion`.
- Cobertura nova em `tests/fast/service-orders/completion-reconcile.test.ts`: saldo zero (full/proportional), saldo > 0 e sem recebimento (nada), saldo negativo (status muda + aviso, sem liberar), concluir/reabrir/concluir (1 comissão, 1 evento), OS já concluída (não reconcilia), paridade com `process-payment` reconciliar, falha da reconciliação (status muda + warning), D5 na mesma requisição (uma única liberação).
- Limite: fake Supabase; a conclusão pelo botão na UI e o E2E não foram exercitados. A regra "linha `down_payment` paga é o plano; só flags" aguarda validação do financial-auditor.

## P2b — sinal 300 + total 1000 em process-payment: EXECUTADO (fast)
- Já havia `P8` (sinal 200, total 500). Adicionado `P8b` em `tests/fast/service-orders/service-order-payments.test.ts`: sinal 300, conclusão, plano `[{ amount: 700, status: 'paid' }]`.
- Comando: `npx vitest run --project fast tests/fast/service-orders/service-order-payments.test.ts -t "P8"` -> 14 passed (inclui P8b).
- Confirmado: 1 única parcela `down_payment` de 300 (sem duplicar), soma das parcelas 1000, recebido pago 1000, `payment_status=paid`, comissão 100 (10% de 1000, proporcional 1000/1000), saldo = extrato = transações.
- Plano de 700 aceito: o abatimento do sinal funciona. Caso de plano de 1000 após sinal 300 não foi testado.

## Regressão
`npx vitest run --project fast tests/fast/service-orders/service-order-edit.test.ts tests/fast/service-orders/service-order-payments.test.ts` -> 70 passed, 7 expected fail (KFs existentes).

## D1 — botão Receber (front, implementado; sem E2E)
- Helper puro `app/utils/service-order-receivable.ts` (`canReceiveRemaining`): concluída + (pending|partial) + sem plano (parcela `kind !== 'down_payment'`, `is_installment` ou `installment_count > 0`) + saldo (`total_amount` − parcelas `paid`) > 0, mantendo `canUpdate && canReceive`.
- Usado em `OSHeader.vue` (recebe `installments` do detalhe via `detail/Modal.vue`) e `OrderCard.vue`. A lista não traz `kind` nem valores: o card infere plano por `is_installment`, `installment_count` e parcela pendente em `installments_progress`; o saldo exato é recalculado no `PaymentModal` (já exibe Total, "Adiantamento já recebido" e "Saldo a receber"; textos não renomeados, E1). `service-orders.vue` e `PaymentModal.vue` não precisaram de alteração.
- Teste fast: `tests/fast/service-orders/service-order-receivable.test.ts` (8 casos) -> 8 passed.
- Não verificado: UI real e E2E OS-G-04 (ainda pendente).

## Sem execução
E2E OS-G-04 (P1). Condição `canPay` em UI. P3 e P4 fora do escopo desta tarefa.
