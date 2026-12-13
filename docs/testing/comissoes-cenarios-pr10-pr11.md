# Comissões: cenários de teste PR-10 (US-10) e PR-11 (US-15)

Camada: `fast` (vitest, fake-supabase). Sem E2E nem navegador. Somente desenho; nada implementado.
Fontes: `docs/product/comissoes-priorizacao.md` (US-10, US-15, US-17), `docs/engineering/comissoes-plano-implementacao.md` (4.7, 4.11, 7.1), `docs/testing/comissoes-pr0-verificacao.md`.

## Fatos verificados no código (base dos cenários)

- A edição da OS **não** é `[id].put.ts`: é `server/api/service-orders/index.post.ts` (o mesmo POST cria e edita; edição = `body.orderId`; permissão `orders.update`). Hoje `status` e `total_amount` usam `keepExisting`, ou seja, **valor do cliente vence** (linhas 130 e 142). Testes de edição existentes: `tests/fast/service-orders/service-order-edit.test.ts` (E1 a E16; usa `status:'completed'`, `total_amount:1000`; E5 e E10 enviam `total_amount` no body). Não há `it.todo` do FIN-2 no repositório (a busca por "FIN-2" em `tests/` não retorna nada), então o plano 4.7 T0 está desatualizado.
- `notifications` (migration 46): `user_id` varchar NOT NULL, `organization_id` uuid, `type` ('system'|'user'), `body` NOT NULL, `link_path`, `channels` jsonb, `category`, `source`, `sender_name`, `read_at`. Sem coluna de OS/chave de dedupe: a regra "uma por OS até novo recálculo" precisa ser derivada (ver D-3).
- Permissão de pagar comissão: o lote usa `requireOrgPermission(..., 'financial.update')` (`pay-commissions-bulk.post.ts:65`). Confirmar a chave em `pay.post.ts`.
- Lote de pagamento: `data = { paidCount, failedCount, criticalCount, ineligibleCount, skippedCount (alias), results[] }`; item `{ id, status, code, message }`; códigos `NOT_FOUND`, `INELIGIBLE_TYPE`, `ALREADY_PAID`, `STEP_FAILED`, `UNDO_FAILED`. Status inclui `failed`, `ineligible` (e crítico via `UNDO_FAILED`).
- Lote de exclusão: `server/api/reports/commissions/bulk-delete.post.ts`, `data = { deletedCount, failedCount, criticalCount, results[] }`; item `{ id, status: deleted|failed|critical, code, reversal }`; códigos `NOT_FOUND`, `STEP_FAILED`, **`ALREADY_DELETED`, `REVERSAL_FAILED`** (não estão na lista do pedido; incluídos no mapeamento).
- Front atual (`app/pages/app/reports/commissions.vue`): `handleBulkPay` ignora `results[]` e sempre mostra "pagas com sucesso" (l. 285-289). `handleBulkDelete` já lê contagens e `results[]`, mostra toast e **mantém selecionados os que falharam** (l. 385-405). `OSCommissionsCard.vue:53` também chama o lote de pagamento (segundo consumidor). Não existe modal de resultado nem função pura.
- Modal da PR-8 `OSCommissionsRecalcModal.vue` existe (não rastreado no git, em desenvolvimento).

## Nomes propostos (a confirmar com o developer)

- Util de notificação: `server/utils/notifications.ts` com `createNotifications(...)` (insert em lote, best effort) e `notifyCommissionsStale(...)`.
- Função pura front: `app/utils/commission-batch-result.ts` com `summarizeBatchResult(kind, data)` e `batchFailureMessage(code, fallback)`. Teste em `tests/fast/commissions/pr11-batch-result.test.ts`; estático em `pr11-batch-result-static.test.ts`.
- Testes PR-10: `tests/fast/commissions/pr10-edit-released-os.test.ts` e `pr10-notifications-util.test.ts`.

## PR-10 (US-10): editar OS com comissão liberada

"Comissão liberada" = existem registros em `employee_financial_records` (record_type commission, não excluídos) para a OS. Fixture: OS `o1` org-a, 2 registros pendentes; usuários admin, financeiro (`financial.update`), atendente (só `orders.update`), usuário de org-b.

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| P10-01 | fast/API | OS com itens; sem comissão | POST orderId, body `total_amount: 999999` | `total_amount` gravado = soma dos itens menos desconto etc. calculado no servidor; valor do cliente ignorado (D-1 define a fórmula) | `service-order-edit` E5 e E10 enviam `total_amount` coerente: manter, conferir que continuam verdes; E1 só passa porque não envia total | Red (hoje grava o enviado) / Green |
| P10-02 | fast/API | OS `open` | body `status: 'completed'` ou `'paid'` forjado | `status` resultante vem da regra do servidor, não do body (D-1) | E1 mantém `status:'completed'` ao não enviar; revisar | Red / Green |
| P10-03 | fast/API | OS com ou sem comissão | body `status: 'cancelled'` | 400 (ou 409, D-2); OS e registros intactos; nenhuma notificação | Nenhum | Red / Green |
| P10-04 | fast/API | OS liberada | edita nota/itens | 200, edição aplicada, **registros de comissão inalterados** (ids, valores, status) e nenhum insert/delete em `employee_financial_records` | Nenhum | Green (caracteriza) |
| P10-05 | fast/API | OS liberada | edita | resposta traz indicador (ex.: `commissionsStale: true`); OS sem comissão: `false`/ausente | Nenhum | Red / Green |
| P10-06 | fast/API | OS liberada, editada por atendente sem `financial.*` | edita | 200 (edição permitida) e notificação criada | Nenhum | Red / Green |
| P10-07 | fast/API | OS liberada | edita | notificação para o admin da org e para cada usuário com `financial.update`: uma linha por destinatário, `organization_id`=org-a, `link_path` = rota da OS, `category`/`source` definidos (ex.: `commissions`/`service_order`), `body` com número da OS; **sem e-mail** (`channels` só `in_app`, nenhum envio) | Nenhum | Red / Green |
| P10-08 | fast/API | Usuário só com `orders.update`; outro admin de org-b; usuário inativo na org-a | edita | atendente e admin de org-b não recebem; usuário inativo não recebe (D-6); ninguém duplicado se for admin e tiver `financial.update` | Nenhum | Red / Green |
| P10-09 | fast/API | OS sem comissão gerada (sem registros) | edita | nenhuma notificação | Nenhum | Red / Green |
| P10-10 | fast/API | OS liberada | edita duas vezes seguidas, sem recálculo | só **uma** notificação por destinatário (D-3) | Nenhum | Red / Green |
| P10-11 | fast/API | OS liberada, notificada | recalcula pelo modal (endpoint da PR-8) e edita de novo | volta a notificar (nova linha) | pr8/pr9 recálculo: ponto de reset conforme D-3 | Red / Green |
| P10-12 | fast/API | OS liberada; admin edita (é destinatário) | edita | D-4: se "não notificar o autor", o autor não recebe e os demais sim; se notificar, recebe | Nenhum | Red / Green |
| P10-13 | fast/API | fake de `notifications` falha no insert (erro e exceção) | edita | 200, OS salva, indicador de stale presente, erro registrado em log, sem exceção | Nenhum | Red / Green |
| P10-14 | fast/API | falha ao listar destinatários (query de permissões/roles) | edita | 200 e edição salva | Nenhum | Red / Green |
| P10-15 | fast/API | edição sem `orders.update` | edita | 403; sem notificação; sem alteração | Cobertura de permissão já existe em `phase6b-os-guards`: conferir | Green |
| P10-16 | fast/API | OS de org-b, usuário org-a | edita | 404; nenhuma notificação em nenhuma org | E3 já cobre 404; acrescentar asserção de notificação | Green |
| P10-17 | fast/API | criação (sem `orderId`) | cria OS | nenhuma notificação | E8 | Green |
| P10-18 | fast/unit | util `createNotifications` | lista vazia; 3 destinatários; `body` vazio | lista vazia: nenhum insert; 3: 1 insert com 3 linhas; `type:'system'`, `read_at` nulo; campos obrigatórios; link relativo | Nenhum | Red / Green |
| P10-19 | fast/unit | util | `organization_id` ausente | recusa criar (não grava notificação sem org) | Nenhum | Red / Green |
| P10-20 | fast/unit | util de destinatários | org com admin, 2 financeiros, 1 atendente, 1 admin de outra org | retorna exatamente admin + financeiros da org, sem duplicatas | Nenhum | Red / Green |
| P10-21 | fast/estático | `app/.../OSCommissionsRecalcModal.vue` e tela de edição da OS | ler fonte | aviso de "comissões podem estar desatualizadas" ligado à resposta/estado da OS e ação que abre o modal de recálculo; aviso some após recálculo | Nenhum | Red / Green |
| P10-22 | fast/estático | `index.post.ts` | ler fonte | `status` e `total_amount` não usam `keepExisting`/`pickValue` do body | Nenhum | Red / Green |

Observação: o `it.fails KF-37` (payment_status do cliente) é adjacente; só vira green se a PR-10 também derivar `payment_status` (D-1). Não remover sem a correção.

## PR-11 (US-15): modal de resultado do lote

Função pura `summarizeBatchResult(kind: 'pay'|'delete', data)` retorna `{ okCount, failedRows[{id, code, message, critical}], criticalCount, ineligibleCount, okIds, failedIds, hasProblems, severity }`. `batchFailureMessage(code, fallback)` mapeia código para texto.

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| P11-01 | fast/unit | pay: 5 itens, 2 `paid`, 3 `failed` (ALREADY_PAID, NOT_FOUND, STEP_FAILED) | summarize | okCount 2; failedRows 3 com texto amigável; severity warning | Nenhum | Red / Green |
| P11-02 | fast/unit | delete: 4 itens, 3 `deleted`, 1 `failed` ALREADY_DELETED | summarize('delete') | okCount 3 (deletedCount); 1 falha | Nenhum | Red / Green |
| P11-03 | fast/unit | tudo ok (pay e delete) | summarize | failedRows vazio; severity success; modal pode ser omitido e usar só toast (D-5) | Nenhum | Red / Green |
| P11-04 | fast/unit | tudo falhou | summarize | okCount 0; failedIds = todos; severity error | Nenhum | Red / Green |
| P11-05 | fast/unit | pay com `UNDO_FAILED` (crítico) | summarize | linha com `critical:true`, criticalCount 1, texto "possível inconsistência: conferir saldo e extrato"; ordenada primeiro | Nenhum | Red / Green |
| P11-06 | fast/unit | delete com `status:'critical'` `REVERSAL_FAILED` | summarize | idem P11-05; não conta como excluído | Nenhum | Red / Green |
| P11-07 | fast/unit | pay com `ineligible` INELIGIBLE_TYPE (salary/advance) | summarize | linhas listadas como "não elegíveis" (seção própria ou na tabela, D-7); não contam em falhas nem em pagos | Nenhum | Red / Green |
| P11-08 | fast/unit | tabela de mapeamento | cada código: ALREADY_PAID, NOT_FOUND, STEP_FAILED, UNDO_FAILED, INELIGIBLE_TYPE, ALREADY_DELETED, REVERSAL_FAILED | texto pt-BR não vazio e distinto por código; ALREADY_PAID contém "já" e "paga" | Nenhum | Red / Green |
| P11-09 | fast/unit | código desconhecido, nulo ou vazio | mapear | usa `message` do servidor se houver; senão texto genérico; nunca lança nem mostra "undefined" | Nenhum | Red / Green |
| P11-10 | fast/unit | `message` do servidor contém detalhe técnico (STEP_FAILED com erro de banco) | mapear | texto amigável fixo; detalhe bruto não vai para a tela (D-8) | Nenhum | Red / Green |
| P11-11 | fast/unit | selecionados [a,b,c,d,e]; ok {a,b}; falhas {c,d,e} | calcular nova seleção | seleção = [c,d,e]; ids ok removidos; ids fora do resultado (ex.: selecionados mas ausentes de `results`) permanecem | Nenhum | Red / Green |
| P11-12 | fast/unit | `results` ausente, vazio ou parcial vs contagens | summarize | não lança; usa contagens como fallback e sinaliza resultado incompleto; item sem `id` é ignorado na seleção mas contado | Nenhum | Red / Green |
| P11-13 | fast/unit | contagens inconsistentes (paidCount ≠ itens `paid`) | summarize | `results[]` é a fonte; divergência não quebra | Nenhum | Red / Green |
| P11-14 | fast/unit | `skippedCount` presente (alias) | summarize | ignorado; usa `ineligibleCount` | Nenhum | Green |
| P11-15 | fast/contrato | handlers reais pay-bulk e bulk-delete com fake | executar lote misto e alimentar summarize com a resposta real | resumo bate com o esperado; garante que o contrato do servidor continua consumível (`id` no pay: ver D-9, hoje o handler mapeia `registroId` para `id`) | `pr2-pay-bulk`, `pr4-delete-bulk`: não alterar asserções; só reaproveitar fixtures | Red (função inexistente) / Green |
| P11-16 | fast/contrato | idem, falha na transação de um item | idem | `UNDO_FAILED` e `REVERSAL_FAILED` chegam como `critical` | idem | Red / Green |
| P11-17 | fast/estático | `commissions.vue` `handleBulkPay` | ler fonte | lê `results`/`failedCount` da resposta (não só `await`), abre modal de resultado, não mostra "pagas com sucesso" incondicional, remove da seleção só os `paid` | Nenhum | Red / Green |
| P11-18 | fast/estático | `commissions.vue` `handleBulkDelete` | ler fonte | abre o mesmo modal de resultado; seleção remove só `deleted`; mantém comportamento atual de manter falhas | Nenhum | Red / Green |
| P11-19 | fast/estático | `OSCommissionsCard.vue:53` | ler fonte | também trata `results[]` (ou decisão explícita D-10) | Nenhum | Red / Green |
| P11-20 | fast/estático | novo componente do modal | ler fonte | recebe resultado da função pura; tem seção de resumo, tabela de falhas só quando houver, destaque da crítica; usa só a função de mapeamento (sem texto de código solto); fechar o modal não limpa a seleção das falhas | Nenhum | Red / Green |
| P11-21 | fast/estático | catch do lote (erro de rede ou 4xx/5xx de validação) | ler fonte | continua mostrando erro genérico, modal de resultado não abre, seleção intacta | Nenhum | Green |

## Decisões em aberto

- **D-1 (PR-10)**: fórmula do `total_amount` e do `status` no servidor. O plano manda não inventar regra; falta definir como derivar (soma dos itens, desconto, impostos; status a partir de parcelas/etapas?). `payment_status` (KF-37) entra junto? Bloqueia P10-01/02.
- **D-2 (PR-10)**: `status=cancelled` rejeitado com 400 ou 409 (e mensagem apontando o endpoint de cancelamento).
- **D-3 (PR-10)**: como garantir "uma por OS até novo recálculo" sem coluna de dedupe: (a) consultar notificação existente por `source`+`link_path`+destinatário e `read_at`/posterior ao último recálculo; (b) coluna/flag na OS (exige migration, não aprovada); (c) usar o timestamp do último recálculo no histórico da OS. Se a pessoa leu a notificação, renotifica? Recomendação do QA: (a) com comparação ao último recálculo.
- **D-4 (PR-10)**: notificar o próprio autor da edição? Proposta: não, exceto se for o único destinatário; marcar a decisão do produto.
- **D-5 (PR-11)**: lote 100% bem-sucedido abre o modal ou só toast? Proposta: só toast.
- **D-6 (PR-10)**: confirmar a chave da permissão (`financial.update`) e se usuários inativos/removidos da org ficam fora; admin = role fixa ou permissão?
- **D-7 (PR-11)**: não elegíveis na mesma tabela das falhas (com motivo) ou seção separada? E contam como "selecionado que permanece"? Proposta: mesma tabela, ficam selecionados.
- **D-8 (PR-11)**: mostrar a `message` técnica do servidor (STEP_FAILED) ou só o texto mapeado? Proposta: texto mapeado, detalhe só em log/tooltip.
- **D-9 (PR-11)**: o contrato de pagamento devolve `id` no item (handler mapeia `registroId`); confirmar que é o contrato final.
- **D-10 (PR-11)**: `OSCommissionsCard` (pagamento em lote na tela da OS) entra no escopo da PR-11?
- **D-11 (PR-11)**: códigos extras de exclusão (`ALREADY_DELETED`, `REVERSAL_FAILED`) devem constar no mapeamento: confirmar texto.
- **D-12 (PR-10)**: texto da notificação e do aviso (pendência original do P1-1).
- **D-13 (plano 4.7)**: corrigir o plano: a edição é `index.post.ts`; não há `it.todo` do FIN-2.

## Contagem

- PR-10: 22 cenários (P10-01 a P10-22).
- PR-11: 21 cenários (P11-01 a P11-21).
