# Plano de implementação — Recebimento na OS (D1 a D7, E1 a E5)

- **Papel:** Tech Lead (somente plano e handoffs; nenhum código, teste, schema ou migration alterado; nenhum agente acionado).
- **Data:** 2026-11-16. **Base:** [PO](po-fluxo-recebimento-os.md) (seção 7 prevalece sobre 3-6), [análise de negócio](analise-negocio-recebimentos-os.md), [pesquisa de mercado](pesquisa-mercado-recebimentos-os.md), [revisão de UX](os-acoes-de-recebimento-revisao-ux.md).
- **Convenção:** **[C]** confirmado por leitura do código nesta data. **[I]** inferência ainda não executada. **[DONO]** decisão de negócio pendente.
- **Verificação:** o grafo `graphify-out/` existe, mas foi usada leitura direcionada. Nada foi executado (nem testes, nem E2E).
- **Agentes disponíveis** (`.claude/agents/`): business-analyst, code-reviewer, developer, performance-engineer, reporting-analyst, software-architect, test-designer, test-engineer, test-reviewer, financial-auditor, data-integrity-auditor, security-analyst, customer-success-specialist, marketing-strategist, seo-specialist, geo-specialist, product-researcher, product-owner, ux-ui-designer, design-review.

---

## 0. O que o código mostrou (correções às premissas dos documentos)

| # | Premissa dos documentos | O que o código mostra | Efeito no plano |
|---|---|---|---|
| 1 | D1: botão "Receber" some após o adiantamento [I do analista] | **[C]** `OSHeader.vue:54-60`: `canPay` exige `canUpdate && canReceive && payment_status === 'pending' && status === 'completed' && !installment_count`. Com adiantamento `payment_status` vira `partial` (`down-payment.post.ts` chama `recalculateServiceOrderPaymentStatus`). Logo o botão realmente some. O E2E OS-G-04 (`installments-extra-down-payment.e2e.ts:78-99`) afirma o contrário e **nunca foi executado** (⬜ em `docs/testing/e2e-service-orders.md:303`). | D1 deixa de ser só hipótese por leitura, mas **a reprodução em E2E continua obrigatória antes de codar** (critério do PO). |
| 2 | "O adiantamento só é bloqueado quando passa do total" (D7) | **[C]** `down-payment.post.ts` **não tem nenhum teto**: aceita qualquer valor > 0, inclusive acima do total. O 409 de "adiantamento maior que o total" só ocorre depois, em `process-payment.post.ts:152-157`. | Teto no adiantamento entra em D2 (junto com o teto do avulso, KF-27). Sem ele, E2 (mensagem de excesso) trata um estado que o servidor deixou criar. |
| 3 | D7: ao concluir, o sistema reconcilia sozinho | **[C]** Não existe gancho de conclusão. A conclusão é `POST /api/service-orders` com `orderData.status` (`service-orders.vue:217`, `Modal.vue:157`) e `index.post.ts` não libera comissão nem cria plano ao virar `completed`. Já existe o ramo "só reconciliar" em `process-payment` (`balanceDue <= 0.01`, linhas 161-182), mas ele **só roda se alguém chamar** e a UI esconde o botão quando `payment_status = paid`. Esse ramo também **não cria linha de plano** nem seta `is_installment`/`installment_count`; só recalcula status e libera comissão. | D7 é uma mudança em `index.post.ts` (transição para `completed`) reaproveitando a lógica do ramo "reconciliar", não um botão. Escopo maior que o PO supõe. |
| 4 | D4: trava de estado nas liberações | **[C]** Nenhum caller tem checagem de estado: `releaseServiceOrderCommissions` é chamada por `process-payment` (exige completed), `receive-extra-payment` (exige completed), `pay.post.ts` de parcela e `generate-commissions.post.ts` (**sem checagem de estado, gate `orders.update`**). O único furo real de estado é `generate-commissions` (e o recálculo por funcionário). `installments/[id]/pay` e `.delete` precisam ser lidos para confirmar. | D4 é pequeno: guard em `generate-commissions` (e preview, se for mostrar efeito) mais guard defensivo dentro de `releaseServiceOrderCommissions`. |
| 5 | Modo `full` libera na criação do plano (decisão do dono 1) | **[C]** `calculateCommissionEntitlements` usa `receivedRatio = 1` se `commission_release_mode === 'full'` (`service-order-commissions.ts:370`). Com guard de estado, `full` só libera em `process-payment` (plano criado em OS completed), como o dono quer. | Sem mudança de regra além do guard. |
| 6 | Base proporcional ao recebido | **[C]** O recebido da comissão soma só parcelas com `status='paid'` (`service-order-commissions.ts:360-367`), enquanto o `payment_status` soma transações pagas. Divergência conhecida (KF-24, parcial ignorado). | Fora do escopo, mas afeta D7 e D1: o adiantamento é parcela `down_payment` com `status='paid'`, então conta. Registrar como risco para o financial-auditor. |
| 7 | D3: detalhe sem `orders.read` | **[C]** `[id].get.ts` só tem `requireAuthUser` e `resolveOrganizationId`; sem `requireOrgPermission`. Confirmado. Não há middleware global de permissão (`server/middleware/` só tem `owner-guard.ts`). O front só protege com `canRead` na página. | D3 confirmado como defeito de segurança. |
| 8 | Permissões atuais | **[C]** Servidor: `process-payment`, `down-payment`, `receive-extra-payment`, `installments/:id/pay` = `orders.pay`; `cancel`, `payment.delete`, `financial-transactions/:id.delete` = `orders.cancel`; `installments/:id.delete` = `financial.delete`; `generate-commissions` = `orders.update`. **Front** exige `canUpdate` **e** `canReceive` (`OSHeader.vue`), então perfil só com `orders.pay` não recebe pelo cabeçalho. Em `service-orders.vue:32-35` `canDeleteInstallment` já usa `FINANCIAL_DELETE`. | D6 alinha o front ao servidor. |
| 9 | Catálogo e concessão de permissões | **[C]** Catálogo em `public.actions` (migration `...105_sync_actions_catalog.sql`, que "não concede nada"); concessões por migrations explícitas via `role_actions`, padrão em `...106_grant_bank_accounts_create_delete.sql` (marcador `created_by`, `ON CONFLICT DO NOTHING`, rollback por marcador). Rollbacks manuais ficam em `supabase/rollbacks/*.down.sql` (padrão das migrations 111 e 112, ainda não commitadas). Testes de guarda: `tests/fast/access/phase6a-os-payment-guards.test.ts`. Constantes front: `app/constants/action-codes.ts` e `action-descriptions.ts`. | Modelo pronto para a migration de concessão automática. Owner/admin têm `role_actions` vazio e passam (ver testes de fase 6), então só perfis customizados precisam do grant. **[I]** confirmar como `can()` trata owner/admin antes de assumir. |
| 10 | KF-38 (comissão velha ao editar) | **[C]** `index.post.ts:~355-375` já sinaliza `commissionsStale` e notifica, sem recalcular (PR-10). | D5 muda esse trecho de "sinalizar" para "recalcular pendentes". |
| 11 | Cancelar com recebimento | **[C]** `cancel.post.ts` bloqueia com 409 (PO já verificou). | E2 só UX. |
| 12 | Migrations | **[C]** Última numerada é `...112`; `111` e `112` estão **não commitadas** (git status). A próxima livre é `...113`. Confirmar com o dono do repositório se 111/112 já foram aplicadas em produção antes de numerar. | Numeração das novas migrations depende disso. |

---

## 1. Releases e ordem

```
Pré-trabalho (sem código de produto)
  P1 reproduzir OS-G-04   P2 confirmar D7   P3 ler pay/delete de parcela   P4 decidir numeração de migrations

Release 1  (defeitos + texto)       D3 -> D1 + D2 (juntos) -> E1  ; D7 NÃO entra (depende de D4)
Release 2  (comissão e permissões)  D4 -> D7 -> D5 ; D6 + migration das 4 permissões (em paralelo a D4/D5)
Release 3  (UX)                     E2 -> E3 -> (E4, E5)
Futuro                              E6, E7, E8, plano antes da conclusão (bloqueado)
```

### 1.1 Dependências reais (corrigidas)

| Item | Depende de | Observação |
|---|---|---|
| D3 | nada | Pode ir sozinho e primeiro (menor risco, maior valor de segurança). |
| D1 | P1 (E2E OS-G-04 reproduzido) | Mexe em `OSHeader.vue`, `OrderCard.vue`, `PaymentModal.vue` e, no servidor, só se o abatimento do adiantamento falhar (P2). |
| D2 | D1 (mesma release) | KF-27/KF-28. Decisão do dono 8 elimina o levantamento de OS antigas. |
| E1 | nada de backend | Entra na release 1; **depois** de D1 para não conflitar nos mesmos `.vue`. |
| D4 | decisão do dono 1 (já tomada: liberar só em `completed`; `full` na criação do plano) | |
| **D7** | **D4** (confirmado) e **D2** (o adiantamento deve ter teto, senão o saldo zero pode ser "saldo negativo") | **Mover D7 para a release 2**, logo depois de D4. A interrogação do pedido ("D7?") se resolve assim: não cabe na release 1. |
| D5 | D4 | |
| D6 | decisão do dono (3 pontos de permissões) e migration | Os códigos novos ficam inertes até o servidor passar a exigi-los: ver 2.8. |
| E2 | D2 (teto) e D6 (`orders.reverse_payment`) | O atalho de estorno usa a permissão nova. |
| E3 | D1, D2, E1 | Dependência do PO confirmada. |
| E5 | D3 e D6 (`orders.view_financials`) | Exige matriz papel x campo do dono. |

### 1.2 Fora de escopo / bloqueado

- **Criar plano antes da conclusão** (decisão PENDENTE do dono; recomendação: registrar só a condição prevista, sem plano). **Bloqueado.** Nenhuma tarefa deste plano pode assumir plano com OS não concluída. O botão contextual (E3) trata "OS aberta" apenas como adiantamento.
- E6, E7, E8 e a Opção D do PO: futuros, sem compromisso.

---

## 2. Por item

Formato: arquivos, abordagem mínima, testes, verificação, riscos e rollback. Comandos de verificação padrão (de `package.json`): `npm run test` (fast), `npm run test:db`, `npm run typecheck`, `npm run lint`, `npx playwright test <arquivo>`.

### 2.0 Pré-trabalho (antes de qualquer código)

| ID | Tarefa | Responsável | Saída |
|---|---|---|---|
| P1 | Executar `npx playwright test tests/e2e/service-orders/installments-extra-down-payment.e2e.ts -g "OS-G-04"` e anotar resultado. Esperado, pela leitura: **falha** em `expect(detail.button('Receber')).toBeVisible()` (linha 90). Se passar, D1 vira falso positivo e o escopo da release 1 encolhe. | test-engineer | Evidência (log e print) anexada ao PR de D1 |
| P2a | Confirmar D7: criar OS 1000, adiantamento 1000, concluir pelo botão "Concluir". Verificar `payment_status`, instalações, `is_installment`, comissões. Esperado: `paid`, só linha `down_payment`, sem `installment_count`, **sem comissão** (nem `full` nem proporcional). | test-engineer + financial-auditor | Roteiro e resultado |
| P2b | Confirmar abatimento do adiantamento em `process-payment` (adiantamento 300 + total 1000 → plano de 700). **[C]** O código abate (`priorDownPayments` em linhas 147-149; soma tem de fechar com `balanceDue`); falta só executar. Conferir também que o adiantamento **não** vira parcela duplicada e que a comissão proporcional usa 1000/1000 no final. | test-engineer | Teste novo se não existir (ver D1) |
| P3 | Ler `installments/[id]/pay.post.ts` e `installments/[id].delete.ts` (não lidos nesta análise) para confirmar chamadas à liberação de comissão e quem exige o quê. | developer | Nota no PR de D4/D6 |
| P4 | Confirmar com o dono do repositório se `...111` e `...112` já estão em produção, e fixar o número da próxima migration (esperado `...113`). | tech-lead / dono | Numeração |

### 2.1 D3 — `orders.read` no detalhe da OS (Release 1)

- **Arquivos:** `server/api/service-orders/[id].get.ts` (adicionar `requireOrgPermission(authUser.id, 'orders.read', event)` após `requireAuthUser`); teste novo em `tests/fast/access/` (padrão `phase6a-os-payment-guards.test.ts`).
- **Abordagem mínima:** uma linha de guard; **antes**, listar quem consome essa rota (`grep "service-orders/\${"` no front e em outros endpoints server-side) para não derrubar telas que hoje leem a OS sem `orders.read` (ex.: agenda, veículos, relatórios). **[I]** pode haver consumidores com perfis sem `orders.read`.
- **Testes:** fast: sem `orders.read` → 403 sem leitura de nenhuma tabela; com `orders.read` → 200; outra organização → 404; admin/owner → 200.
- **Verificação:** `npx vitest run --project fast tests/fast/access`; `npm run typecheck`; E2E `permissions-isolation.e2e.ts`.
- **Riscos:** quebrar telas que abrem o detalhe com outro código. Mitigação: inventário de consumidores.
- **Rollback:** reverter o commit (sem migration, sem dados).
- **Gate:** security-analyst obrigatório.

### 2.2 D1 — Receber o restante após adiantamento (Release 1)

- **Arquivos:** `app/components/service-orders/detail/OSHeader.vue` (`canPay`), `app/components/service-orders/OrderCard.vue` (mesma condição, linhas ~90-93), `app/components/service-orders/PaymentModal.vue` (exibir Total, Adiantamento recebido, Restante a receber, `balanceDue`), `app/pages/app/service-orders.vue` (passar o saldo), `app/components/service-orders/detail/Modal.vue` (mesma exigência). Servidor: **nenhuma mudança esperada** em `process-payment` (já abate). Ajustar apenas se P2b falhar.
- **Abordagem mínima:** substituir `payment_status === 'pending'` por "sem plano e saldo > 0". Hoje "sem plano" é `!installment_count`; **cuidado**: o ramo "reconciliar" de `process-payment` não seta `installment_count`, então usar a existência de parcelas `kind !== 'down_payment'` como critério (já vem no detalhe, `[id].get.ts` devolve `installments`), não só `installment_count`. Saldo = `total_amount` − soma das parcelas pagas.
- **Testes:** E2E OS-G-04 passa a verde (hoje inalcançável); fast em `tests/fast/service-orders/service-order-payments.test.ts`: plano do restante = total − adiantamento, sem duplicar, comissão proporcional final 100%. Atualizar a descrição do caso em `docs/testing/e2e-service-orders.md` (OS-G-04 ⬜ → resultado). Catalogar o defeito como novo KF em `docs/testing/known-failures.md`.
- **Verificação:** P1 antes (vermelho) e depois (verde); `npm run test`; `npm run typecheck`; `npm run lint`; `npx playwright test tests/e2e/service-orders/installments-extra-down-payment.e2e.ts tests/e2e/service-orders/receive-payment.e2e.ts`.
- **Riscos:** (a) mostrar o botão em OS com adiantamento e `canUpdate` falso (hoje exige os dois; manter até D6); (b) card da lista e cabeçalho divergirem (duas cópias da condição: extrair para um helper compartilhado, mas só se couber sem refatoração maior); (c) OS antigas "parcial, concluída, sem plano" passam a ter o botão, o que é o desejado e o dono já decidiu não tratar o legado.
- **Rollback:** reverter commit (só front).
- **Gate:** financial-auditor (reconciliação e comissão), qa.

### 2.3 D2 — Teto no saldo e avulso sem bloquear o plano (Release 1)

- **Arquivos:** `server/api/service-orders/[id]/receive-extra-payment.post.ts`, `down-payment.post.ts`, `process-payment.post.ts` (linhas 130-147), `server/utils/service-order-installments.ts` (helper de saldo, se couber), testes `tests/fast/service-orders/service-order-payments.test.ts` (`it.fails` de KF-27/KF-28 → `it`), `docs/testing/known-failures.md` (marcar KF-27/KF-28 como corrigidos).
- **Abordagem mínima:**
  1. **Teto:** nos três endpoints, recusar (409/400 com mensagem clara) se `valor > total − recebido`. `down-payment` **não tem teto hoje** [C]; acrescentar. Cuidado: antes da conclusão o total pode mudar, então o teto do adiantamento é contra o total atual (decisão do dono 2: "limitar ao saldo restante").
  2. **KF-28:** em `process-payment`, hoje `existingRows.some(kind !== 'down_payment')` bloqueia quando há `extra`. Tratar `extra` já pago como o adiantamento na reconciliação (`priorDownPayments` passa a somar `down_payment` e `extra`; o bloqueio só vale para `installment`). Isso satisfaz "Extinguir o avulso sem bloquear o plano".
  3. **Avulso:** sem ponto de entrada novo na UI (E1/E3). O endpoint permanece por compatibilidade, com teto.
  4. Saldos com `roundMoney`/centavos (KF-30 próximo; não expandir escopo).
- **Testes:** fast para (a) adiantamento acima do saldo → recusado; (b) avulso acima → recusado; (c) avulso + `process-payment` do restante → cria plano sem 409; (d) soma das linhas = restante; db/E2E: avulso em OS concluída sem plano e depois "Receber" (cobre OS-G-05, atualizar).
- **Verificação:** `npm run test`; `npm run test:db`; E2E `installments-extra-down-payment.e2e.ts`; `npm run typecheck`.
- **Riscos:** (a) mudar `process-payment` mexe no caminho principal de recebimento; (b) `extra` agora reconciliado altera o cálculo do "recebido" que a comissão usa (parcelas `paid`): conferir com financial-auditor; (c) concorrência (dois recebimentos simultâneos furando o teto): **[I]** não há transação; aceitar como risco registrado ou checar com data-integrity-auditor; (d) a decisão do dono 8 (não tratar OS antigas) elimina a migração de dados.
- **Rollback:** reverter commit (sem schema). Dados criados já seguem regras mais estritas, sem incompatibilidade.
- **Gate:** financial-auditor obrigatório; data-integrity-auditor recomendado (concorrência e `extra`); qa.

### 2.4 E1 — Vocabulário único e "Recebido / Restante" (Release 1, depois de D1/D2)

- **Arquivos (inventário real, 20 ocorrências de "Sinal/sinal/avulso" em componentes):** `OSHeader.vue`, `OrderCard.vue`, `DownPaymentModal.vue`, `ExtraPaymentModal.vue`, `PaymentModal.vue`, `OSInstallmentsCard.vue`, `OSFinancialCard.vue`, `Modal.vue`, `service-orders.vue` (toasts: "Sinal registrado com sucesso"), `server/api/service-orders/[id]/down-payment.post.ts` (mensagens de erro e descrição "Sinal recebido - #N"), histórico novo (`os-history`). **Não reescrever** eventos antigos. E2E: `installments-extra-down-payment.e2e.ts`, `receive-payment.e2e.ts`, `permissions-isolation.e2e.ts`, `status-editing.e2e.ts`, `tests/e2e/money-flows.e2e.ts`, `support/helpers-money.ts`, `support/order-fixtures.ts`; fast: `financial-payments.test.ts`, `pr11-bulk-result.test.ts`, `pr4-delete-bulk.test.ts`.
- **Abordagem mínima:** só texto e rótulos; não renomear endpoints, colunas (`kind='down_payment'`), nem chaves de evento. **Cuidado:** a descrição "Sinal recebido - #N" da transação financeira é dado persistido que aparece em relatórios e extrato; mudar só para novos registros e decidir com o financial-auditor se algum relatório filtra por esse texto (**[I]**).
- **Testes:** atualizar seletores E2E na mesma entrega; fast onde houver asserção de texto.
- **Verificação:** `npm run lint`, `npm run test`, `npx playwright test tests/e2e/service-orders`.
- **Riscos:** quebra massiva de E2E por texto (mitigação: centralizar rótulos em constante); mudança de treinamento (nota de release).
- **Rollback:** reverter commit.
- **Gate:** qa.

### 2.5 D4 — Trava de estado da comissão (Release 2)

- **Arquivos:** `server/api/service-orders/[id]/generate-commissions.post.ts` (409 se `status !== 'completed'`), `generate-commissions/preview.post.ts` (mesma regra ou retornar estimativa), `server/utils/service-order-commissions.ts` (guard defensivo em `releaseServiceOrderCommissions`, apenas para chamadas automáticas), `installments/[id]/pay.post.ts` (confirmar em P3), testes `tests/fast/commissions/commissions-release.test.ts` e novo.
- **Abordagem mínima:** guard por status no ponto de entrada, mensagem com motivo. Comissão estimada continua visível (campo `commission_amount` da OS e `commission-preview`). Não alterar comissões já liberadas (critério 4 do PO).
- **Cuidado:** o recálculo por D5 (edição) e por D7 (conclusão) precisam chamar a liberação **depois** de `completed`; o guard não pode bloqueá-los.
- **Testes:** fast: OS `open`/`in_progress` → 409; `completed` → ok; modo `full` em OS aberta → nada liberado; modo `full` em `process-payment` → libera. Atualizar os testes de modo (`tests/fast/service-orders/commission-mode-sync.test.ts`).
- **Verificação:** `npx vitest run --project fast tests/fast/commissions tests/fast/service-orders`; E2E `commission.e2e.ts`, `commission-preview.e2e.ts`.
- **Riscos:** quem hoje recalcula comissão em OS aberta para conferir passa a receber 409 (comunicar). Comissões já liberadas em OS abertas permanecem (listar quantas, com query read-only, **antes** de publicar).
- **Rollback:** reverter commit.
- **Gate:** financial-auditor obrigatório; qa.

### 2.6 D7 — Reconciliação automática ao concluir com saldo zero (Release 2, depois de D4)

- **Arquivos:** `server/api/service-orders/index.post.ts` (na transição de status para `completed`), reutilizar a lógica do ramo de `process-payment.post.ts:161-182` extraindo para util (ex.: `server/utils/service-order-reconcile.ts`), `server/utils/os-history/events.ts` (novo evento, p.ex. `payment.plan_reconciled_on_completion`; seguir o padrão `OS_EVENT_KEYS` com chave idempotente), testes novos.
- **Abordagem mínima:** ao detectar `existing.status !== 'completed' && new.status === 'completed'`, calcular `balanceDue`; se `<= 0.01`, (1) fazer `syncOrderReleaseModeFromOrg`, (2) marcar `is_installment=true` e `installment_count` conforme o plano existente (a decisão do dono pede "plano à vista com a entrada já paga"; **[I]** definir se isso é uma linha nova ou só o flag: a linha `down_payment` paga já representa o plano, então a menor mudança é setar os flags e **não** criar parcela nova; o financial-auditor valida), (3) `recalculateServiceOrderPaymentStatus`, (4) `releaseServiceOrderCommissions`, (5) evento de histórico. Se `balanceDue > 0.01`: nada (o usuário usa "Receber", D1). Se `< -0.01`: não bloquear a conclusão, só avisar (bloqueio atual é no recebimento; decisão do dono E2).
- **Idempotência:** a chave do evento e a checagem "já existe comissão para o funcionário" (a liberação já é incremental; conferir `releaseServiceOrderCommissions` com chamada repetida). Concluir → reabrir → concluir de novo não pode duplicar (testar).
- **Pergunta aberta técnica:** a conclusão também ocorre via outras rotas? **[I]** só `POST /api/service-orders` foi encontrada; confirmar com `grep "status: 'completed'"` e importações do front (`Modal.vue:157`, `service-orders.vue:217`).
- **Testes:** fast: saldo zero → comissão liberada integral (`full` e `proportional`), flags setados, evento gravado; saldo > 0 → nada; reconcluir → sem duplicidade; paridade de valores com o caminho manual (`process-payment` reconciliar). E2E: adiantamento = total → concluir → badge Pago e comissão pendente criada.
- **Verificação:** `npm run test`, `npm run test:db`, `npx playwright test tests/e2e/service-orders/commission.e2e.ts tests/e2e/service-orders/installments-extra-down-payment.e2e.ts`.
- **Riscos:** (a) `index.post.ts` é endpoint central de edição; novo efeito colateral na conclusão; falha da reconciliação não pode derrubar a mudança de status (tratar como `warnings`, padrão já usado para agendamento); (b) transação ausente: status muda e a reconciliação falha, deixando a OS no estado atual (aceitável; mantém o botão manual de `process-payment` como rede de proteção, que hoje não aparece quando `paid`, ver nota); (c) **a rede de proteção manual não existe na UI** quando `payment_status = paid`. Considerar um aviso "reconciliação pendente" só se a falha ocorrer.
- **Rollback:** reverter commit (sem schema). Registros criados (comissões) permanecem e são válidos.
- **Gate:** financial-auditor obrigatório; data-integrity-auditor; qa.

### 2.7 D5 — Recalcular comissões pendentes ao editar OS (Release 2, depois de D4)

- **Arquivos:** `server/api/service-orders/index.post.ts` (trecho `commissionsStale`, ~355-375), `server/utils/service-order-commissions.ts`, testes `tests/fast/service-orders/pr10-edit-liberated-os.test.ts` e KF-38 em `known-failures.md`.
- **Abordagem mínima:** quando `commissionInputsChanged` e a OS tem recebimentos e está `completed`, chamar `releaseServiceOrderCommissions` (automático). Pendentes são recalculadas; pagas nunca (a função já preserva pagas, KF-36 corrigido); manter o aviso de conciliação quando houver paga. Manter `commissionsStale` para o caso de comissão paga.
- **Riscos:** recálculo silencioso ao editar mexe em valores a pagar (financial-auditor); desempenho do endpoint de edição (performance-engineer só se a medição indicar).
- **Testes/verificação:** `tests/fast/service-orders/pr10-edit-liberated-os.test.ts`, `commissions-release.test.ts`, E2E `commission.e2e.ts`.
- **Rollback:** reverter commit.
- **Gate:** financial-auditor obrigatório; qa.

### 2.8 D6 + migration das permissões (Release 2)

**Permissões novas** (decisão do dono 4 e 5): `orders.receive`, `orders.reverse_payment`, `orders.delete_installment`, `orders.view_financials`.

Ordem segura em três passos no mesmo release (cada passo deployável isolado):

1. **Migration A — catálogo + concessão automática** (`supabase/migrations/20240101000113_...sql`, numeração a confirmar em P4), seguindo o padrão da `...106`:
   - `INSERT INTO public.actions (...) ON CONFLICT (code) DO NOTHING` para os 4 códigos.
   - Concessões por equivalência, só para `role_actions.is_granted = true AND deleted_at IS NULL` e `roles.deleted_at IS NULL`, marcador `created_by` próprio (ex.: `migration-113`): `orders.pay → orders.receive`; `orders.cancel → orders.reverse_payment`; `financial.delete → orders.delete_installment`.
   - `orders.view_financials`: **sem equivalente hoje**; concessão depende do dono (ver seção 5). Até lá, nenhuma concessão automática (owner/admin passam via `role_actions` vazio **[I]**, confirmar).
   - Rollback manual em `supabase/rollbacks/20240101000113_....down.sql`: `DELETE FROM public.role_actions WHERE created_by = 'migration-113'; DELETE FROM public.actions WHERE code IN (...) AND created_by = 'migration';` na ordem certa (role_actions antes). Antes de remover `actions`, checar `role_actions` restantes (ON DELETE).
2. **Código — servidor exige o código novo** (só depois de a migration estar aplicada em todos os ambientes): `process-payment`, `down-payment`, `receive-extra-payment`, `installments/:id/pay` → `orders.receive`; `payment.delete`, `financial-transactions/:id.delete`, `cancel` (quando estorna) → `orders.reverse_payment`; `installments/:id.delete` → `orders.delete_installment` (e, com dinheiro recebido, também `orders.reverse_payment`, pendente do dono); front: `action-codes.ts`, `action-descriptions.ts`, `service-orders.vue` (`canReceive` = `ORDERS_RECEIVE`, remover a exigência de `canUpdate` em `OSHeader.vue`, `OrderCard.vue`, `OSInstallmentsCard.vue`, `Modal.vue`), `os-history/access.ts` (hoje o gate financeiro do histórico é `orders.pay`: decidir se vira `orders.receive`).
   - **Compatibilidade na virada:** durante a transição exigir "novo OU antigo" não é necessário se a migration conceder antes; mas para um deploy não atômico, aceitar `orders.receive` **ou** `orders.pay` por um release e depois remover o antigo (decisão do security-analyst).
3. **Testes:** estender `tests/fast/access/phase6a-os-payment-guards.test.ts` (por rota: sem permissão 403; só `orders.pay` antigo, **depois da virada**: 403 se não receber o grant; com o código novo: 200; perfil só com `orders.receive` (sem `orders.update`) recebe), teste de contrato da migration (`tests/db`, se existir padrão; **[I]** verificar), E2E `permissions-isolation.e2e.ts`.
- **Verificação:** `npm run test`, `npm run test:db`, `npm run typecheck`, E2E de permissões; query read-only pós-migration: quantas roles receberam cada código e conferir que ninguém perdeu acesso (diff antes/depois do conjunto de usuários que conseguem receber/estornar/excluir parcela).
- **Riscos:** (a) perfil que hoje não recebe passa a receber ao remover `orders.update` do front (o servidor já aceitava só `orders.pay`, então não há mudança de segurança no servidor, mas há no front); (b) deploy com código antes da migration bloqueia todo mundo (por isso a ordem); (c) `financial.delete` concede `delete_installment`, ok por decisão; (d) perfis customizados sem `role_actions` explícitos.
- **Rollback:** código por revert; migration por script manual acima; os códigos novos inertes não fazem mal se o código antigo voltar.
- **Gate:** security-analyst obrigatório (rota a rota), financial-auditor (segregação de funções), qa, data-integrity-auditor (migration).

### 2.9 E2 — Mensagens de bloqueio com atalho de estorno (Release 3)

- **Arquivos:** `OSHeader.vue` (fluxo de cancelar OS), `service-orders.vue` (tratamento do 409 de `cancel` e de `process-payment`), possivelmente um modal novo; `cancel.post.ts` só se precisar devolver um código estruturado em vez de texto (hoje `statusMessage`).
- **Abordagem mínima:** interpretar o 409 existente e mostrar texto e botão "Estornar pagamento" (usa `orders.reverse_payment`); sem lógica de negócio nova no servidor.
- **Testes:** E2E `undo-cancel.e2e.ts` e `receive-payment.e2e.ts`; fast para o formato do erro. **Verificação:** `npx playwright test tests/e2e/service-orders`.
- **Riscos:** acoplar a UI ao texto do 409 (preferir código de erro estruturado em `data`). **Rollback:** revert.
- **Gate:** financial-auditor (fluxo de devolução), qa.

### 2.10 E3 — Botão "Receber" contextual (Release 3)

- **Regra do último ponto discutido:** um único botão no cabeçalho. Quando há **uma só** ação possível (adiantamento em OS aberta; plano em OS concluída sem plano; próxima parcela quando há uma só), abre direto. Quando há mais de uma (OS concluída **com plano** e parcelas em aberto), mostrar escolha em **linguagem de intenção** ("Pagar a próxima parcela", "Pagar outra parcela", "Quitar o saldo"). **Preferência de design: um único modal com a lista de parcelas em aberto e a próxima pré-selecionada**, evitando menu com várias opções; a revisão de design será feita manualmente pelo dono.
- **Arquivos:** `OSHeader.vue` (remover os três botões, deixar um), `OrderCard.vue`, `PaymentModal.vue` (modo plano + modo parcelas em aberto, ou novo componente), `DownPaymentModal.vue` e `ExtraPaymentModal.vue` (o avulso some da UI; manter o componente só se algo ainda o usar), `service-orders.vue`, `OSInstallmentsCard.vue` (botões por parcela continuam), `Modal.vue`, testes E2E (referências a "Receber sinal/avulso").
- **Condição de visibilidade:** derivada de saldo, existência de plano e `orders.receive` (D6), nunca de `payment_status`. Sem `orders.receive` nada no DOM.
- **Responsivo:** 360/768/1280 px. Safety loading preservado.
- **Testes:** E2E por estado da seção 3 do PO; asserção "nenhuma ação oferecida resulta em 409 por regra de estado"; paridade de valores, comissões e histórico com os fluxos atuais.
- **Riscos:** herdar estados impossíveis se D1/D2/E1 não estiverem prontos (dependência explícita); escopo de UX grande (dividir PRs: cabeçalho, depois card da lista). **Rollback:** revert (só front).
- **Gate:** qa, financial-auditor (paridade).

### 2.11 E4 e E5 (Release 3, condicionais)

- **E4:** só se a medição de E3 indicar baixa descoberta. P3.
- **E5 (visibilidade de custo, margem e comissão):** depende de D3 e `orders.view_financials` e da **matriz papel x campo do dono** (ponto aberto). **Achado:** `[id].get.ts` devolve a OS inteira (`select('*')`), comissões (`employee_financial_records`) e `employees(*)`; para "campos não saem do servidor" é preciso um serializador por permissão, no GET do detalhe e possivelmente em `index.get.ts`, `export-csv.post.ts` e PDF/orçamento (E8). Arquivos: `[id].get.ts`, `index.get.ts`, `OSFinancialCard.vue`, `OSCommissionsCard.vue`, `OSItemsCard.vue`. Gate: security-analyst obrigatório, qa.

---

## 3. Quem executa e gates

| Etapa | Executa | Gates (ordem) |
|---|---|---|
| P1, P2a, P2b | test-engineer (com financial-auditor em P2a) | test-reviewer nos testes novos |
| D3 | developer | security-analyst, code-reviewer, test-engineer |
| D1 | developer | financial-auditor, test-engineer, code-reviewer |
| D2 | developer | financial-auditor, data-integrity-auditor, test-engineer, code-reviewer |
| E1 | developer | test-engineer (E2E), code-reviewer |
| D4 | developer | financial-auditor, test-engineer, code-reviewer |
| D7 | developer (+ software-architect para o util de reconciliação, se o desenho crescer) | financial-auditor, data-integrity-auditor, test-engineer, code-reviewer |
| D5 | developer | financial-auditor, test-engineer, code-reviewer |
| D6 + migration | developer (migration com skill `migration`) | security-analyst, financial-auditor, data-integrity-auditor, test-engineer, code-reviewer |
| E2, E3 | developer | financial-auditor (paridade), test-engineer, code-reviewer |
| E5 | developer | security-analyst, test-engineer |
| Fechamento de cada release | tech-lead | Evidência de testes (comandos acima), checklist da seção 6 |

### Handoffs curtos

- **developer:** implementar na ordem das releases; não tocar fora dos arquivos listados na seção 2; sem mudar regra de negócio; D3, D1, D2 e E1 em PRs separados; cada PR com resultado de `npm run test`, `typecheck`, `lint` e E2E indicados. Parar e avisar se P1 não reproduzir D1 ou se a regra do D7 (plano vs. flag) não estiver fechada pelo financial-auditor.
- **financial-auditor:** (D1/D2) conferir que adiantamento e `extra` entram uma só vez no recebido e no plano; (D4) trava e `full`; (D7) valores/comissões idênticos ao caminho manual e idempotência; (D5) pendentes recalculadas, pagas intactas; (D6) segregação de funções; apontar o descompasso entre `payment_status` (transações) e o recebido da comissão (parcelas `paid`, KF-24).
- **security-analyst:** (D3) inventário de consumidores e 403; (D6) matriz rota x permissão, ordem migration/código, compatibilidade na virada, owner/admin; (E5) campos servidos por permissão no servidor (nunca só ocultar no front); PDF/CSV exportando custo/margem (E8).
- **Revisão de design (ux-ui-designer, design-review): fora do plano, o dono revisa manualmente.** Pontos a ele: vocabulário (adiantamento, restante a receber, receber pagamento), modal único com parcelas em aberto e próxima pré-selecionada, erros de excesso e cancelamento, 360/768/1280, acessibilidade.
- **test-engineer / test-designer / test-reviewer:** P1 e P2 primeiro; converter `it.fails` KF-27/KF-28 em `it`; novos testes por item (seção 2); E2E dos estados da seção 3 do PO; revisar a cobertura de permissões por perfil (só `orders.receive`).
- **data-integrity-auditor:** concorrência no teto (D2), idempotência da conclusão (D7), migration de concessão (D6): contagem antes/depois, nenhuma perda de acesso.
- **code-reviewer:** revisão de cada PR contra o escopo, sem refatoração extra.

---

## 4. O que reproduzir/validar ANTES de codar

1. **OS-G-04** (P1): rodar o E2E existente e registrar o resultado. É o gatilho de D1.
2. **D7** (P2a): confirmar o estado final de uma OS com adiantamento = total e conclusão pelo botão (`payment_status`, parcelas, flags, comissões em `full` e `proportional`). Pela leitura, o comportamento descrito pelo PO está correto e o ramo de reconciliação existe só sob chamada explícita de `process-payment`.
3. **Abatimento do adiantamento em `process-payment`** (P2b): adiantamento 300 + total 1000 → plano 700, sem duplicar; **[C]** o código abate, falta o teste automatizado.
4. **Consumidores de `GET /service-orders/:id`** (D3) e **quem conclui OS** além do `POST /service-orders` (D7).
5. **P3:** leitura de `installments/:id/pay` e `.delete`.
6. **Contagem read-only de comissões já liberadas em OS não concluídas** (D4), para comunicar a equipe (usar o local `docs/engineering/queries/`). **Não** é o levantamento de OS antigas que o dono dispensou (decisão 8).
7. **P4:** numeração de migrations e se 111/112 já foram aplicadas.

---

## 5. Bloqueios e decisões do dono

| # | Decisão pendente | Bloqueia | Recomendação |
|---|---|---|---|
| 1 | `orders.delete_installment` e `orders.reverse_payment` se somam (excluir parcela **com dinheiro recebido** exige as duas) ou uma substitui a outra | D6 (servidor) | Somar, como o PO |
| 2 | O que `orders.view_financials` esconde (custo, margem/lucro, comissões no detalhe e na API) | E5 (e o desenho do serializador) | Esconder no servidor, não só na UI |
| 3 | Quem recebe `orders.view_financials` na virada (não há permissão equivalente hoje) | Migration A (parte 4) e E5 | Dono/admin e quem já tem `financial.read` |
| 4 | **Criar plano antes da conclusão** | Nada deste plano; **fora de escopo** | Registrar só a condição prevista; E3 trata OS aberta apenas como adiantamento |

### 5.1 Decisões do dono registradas (2026-11-16, em sessão)

- **Escopo do D3:** estender `orders.read` à lista de OS (`index.get.ts`) e a `[id]/edit-data.get.ts`; `nfse.get` e `next-number` ficam para depois. Sem `orders.read` o histórico de OS some em clientes e veículos (não exibe, sem totais zerados), tanto pelo front quanto por 403 do servidor.
- **D1 sem E2E:** implementar com evidência por leitura + testes fast; **E2E é fase posterior** (consome muito recurso). Gate de merge das releases 1 e 2 = testes fast.
- **Decisão 1:** `orders.delete_installment` e `orders.reverse_payment` **se somam** (excluir parcela com dinheiro recebido exige as duas).
- **Decisão 3:** `orders.view_financials` na virada vai para **dono/admin + quem tem `financial.read`** (concessão por equivalência já escrita na migration `...113`). A decisão 2 (o que `view_financials` esconde) segue aberta.
- **Migrations:** `...111` e `...112` não estão em produção; publicar `111`, `112` e `113` juntas, antes do código do passo 2.

Pendências técnicas que **não** são do dono: P1/P2 (evidência), numeração das migrations (P4), compatibilidade de deploy das permissões (security-analyst), regra do D7 (plano nova vs. flags, financial-auditor).

Nota: o PO lista D7 na release 1 com "?" no pedido; **o código confirma que depende de D4**, portanto fica na release 2.

---

## 6. Critérios de pronto por release

### Release 1 (D3, D1, D2, E1)
- P1 executado; OS-G-04 verde após D1; evidência anexada.
- D3: 403 sem `orders.read` com teste; nenhum consumidor legítimo quebrado.
- D2: KF-27/KF-28 com `it.fails` convertidos para `it` e verdes; adiantamento e avulso com teto; avulso antes do plano não bloqueia o plano; `known-failures.md` atualizado.
- E1: nenhuma ocorrência visível de "sinal" ou "Receber avulso" na interface nova; histórico antigo intacto; E2E atualizados.
- `npm run test`, `npm run test:db`, `npm run typecheck`, `npm run lint` e E2E de `tests/e2e/service-orders` verdes (com a saída anexada).
- Revisões: security-analyst (D3), financial-auditor (D1, D2) sem achado crítico aberto.
- Sem migration de schema; rollback = revert de commits.

### Release 2 (D4, D7, D5, D6 + permissões)
- D4: comissão só liberada em OS `completed` (inclui `generate-commissions` e `full`); contagem de comissões já liberadas em OS abertas comunicada; nenhuma alterada automaticamente.
- D7: adiantamento = total + conclusão cria comissão e flags sem ação do usuário; idempotente (concluir/reabrir/concluir); valores idênticos ao caminho manual; evento de histórico.
- D5: pendentes recalculadas ao editar; pagas intactas com aviso; KF-38 fechado.
- D6: migration aplicada em homologação com query antes/depois mostrando **ninguém perdeu acesso**; rollback `.down.sql` testado; guards por rota testados; perfil só com `orders.receive` recebe pelo cabeçalho; sem `orders.receive` nada de recebimento no DOM.
- Todos os gates (financial-auditor em D4/D5/D7, security-analyst em D6) aprovados; checklist de deploy: migration antes do código.
- Pendências 1 a 3 do dono fechadas.

### Release 3 (E2, E3, E4/E5)
- E3: no máximo um controle de recebimento no cabeçalho; nenhuma ação oferecida leva a 409 por regra de estado (E2E por estado); com mais de uma ação, escolha em linguagem de intenção (preferencialmente modal único com a próxima parcela pré-selecionada); 360/768/1280 px verificados; valores, comissões e histórico idênticos aos de hoje.
- E2: cancelar com recebimento e adiantamento acima do total mostram motivo e atalho de estorno; nada executa sem confirmação; exige `orders.reverse_payment`.
- E5 (se entrar): matriz aprovada pelo dono; campos fora do servidor para quem não tem `orders.view_financials` (teste de contrato da resposta).
- financial-auditor e qa aprovados; design revisado manualmente pelo dono; E2E atualizados sem "Receber avulso/sinal".

---

## 7. Limites desta análise

- Nada foi executado: nem E2E, nem testes, nem queries. D1 e D7 têm evidência por leitura, não por execução.
- Não foram lidos nesta análise: `installments/[id]/pay.post.ts`, `installments/[id].delete.ts`, `payment.delete.ts`, `service-order-receipt-reversal.ts`, `DownPaymentModal.vue`, `ExtraPaymentModal.vue`, `PaymentModal.vue`, `OSInstallmentsCard.vue` (apenas buscas direcionadas), nem o comportamento de `can()` para owner/admin.
- Gate de revisão (financial-auditor, security-analyst) ainda não realizado; as decisões acima estão sujeitas a eles e ao dono.
