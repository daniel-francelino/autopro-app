# Rede de segurança de testes para P0-1, P0-2 e P0-3 de comissões

Data: 2026-11-14. Escopo: US-01, US-02 e US-03 de `docs/product/comissoes-priorizacao.md` (seções 3.1 e 4). Apenas desenho; nenhum teste ou código foi criado ou alterado. Nenhum teste foi executado nesta análise.

Legenda de evidência: **[V]** verificado lendo código/testes; **[H]** hipótese, a confirmar ao implementar. Marcações de cenário: **CH** = characterization (comportamento atual, deve continuar verde antes e depois da correção); **RF** = regression-for-fix (hoje deve FALHAR; escrever com `it.fails` conforme `docs/testing/domains/commissions.md`, e remover o `.fails` no mesmo commit da correção). **DEP** = depende de decisão ainda não tomada.

Alvos: `server/api/reports/commissions/[id].delete.ts` (D), `server/api/reports/commissions/[id]/pay.post.ts` (P), `server/api/financial/pay-commissions-bulk.post.ts` (B).

## 0. Estilo e camada

- [V] Não existe `tests/unit/handlers`. O estilo de handler do projeto é `tests/fast/**` com handler real via `callHandler`/`fakeEvent` (`tests/support/handler-harness.ts`) e banco em memória `createFakeSupabase` (`tests/support/fake-supabase.ts`). Os cenários abaixo seguem esse estilo. Camada "H" = fast/handler.
- [V] O fake não tem transação, trigger, RPC nem lock. Provas de atomicidade real só existem no E2E (Supabase real) ou em `tests/db`. O fake serve para: ordem dos passos, rollback, estado final, filtros gravados em `fake.writes[].filters`.
- [V] `failNext(table)` falha a PRÓXIMA consulta da tabela, qualquer que seja. Para atingir um passo específico (ex.: o `update` de `bank_accounts`, que vem depois do `select` de conta) os testes existentes envolvem `fake.client.from` e contam chamadas (`f1-handlers-outside-os.test.ts:125-136`, `f1-handlers-review-fixes.test.ts:247-259`). Ver helper proposto em 3.
- [H] Sequência de consultas esperada hoje (confirmar ao escrever os testes): `pay.post` = select `employee_financial_records` (1), select `bank_accounts` (se `bankAccountId`), insert `financial_transactions`, update `bank_accounts`, insert `bank_account_statements`, update `employee_financial_records` (2). `pay-commissions-bulk` por item = select registro, select conta, insert lançamento, update conta, insert extrato, update registro; mais 1 select de conta no topo.

## 1. Matriz de cobertura atual vs lacuna

Invariantes citadas: I3 (comissão paga não some), I10 (soma dos extratos com sinal == variação do saldo), de `docs/testing/financial-core-test-analysis.md`.

### P0-1 / US-01: bloquear exclusão de comissão paga (D)

| Comportamento | Cobertura atual [V] | Lacuna |
|---|---|---|
| Excluir comissão `paid` deve recusar | `financial-payments.test.ts:596` `it.fails` KF-44 (espera 409 e registro ainda existe). Já é o RF principal. | Não afirma que despesa, extrato, saldo, evento e auditoria ficam intocados; não afirma ausência de `delete` em `fake.writes`. |
| Excluir pendente funciona | `financial-payments.test.ts:601` (200 e some) | Nada sobre efeitos colaterais zero (saldo, despesas). |
| Outra organização | `financial-payments.test.ts:604` (404 e intacto) | Paga de outra org deve dar 404, não 409 (não vazar existência). |
| Permissão `financial.delete`, sem sessão | `phase5b-bank-commission-guards.test.ts:48`, matriz 401 | Nenhuma. |
| Auditoria `before` na exclusão | `financial-payments.test.ts:568` | Em recusa, não deve gravar auditoria de exclusão (padrão do teste de `pay` já recusado, linha 563). |
| Evento `commission.removed` | `f1-handlers-outside-os.test.ts:148` exclui comissão **paga** e espera 200 e `was_paid:true`. | **Este teste caracteriza o bug e vai quebrar com a correção.** Precisa ser reescrito (pendente, `was_paid:false`) ou migrado, na mesma PR. |
| Corrida delete x pay | Nenhuma | Lacuna total. |
| Outros `record_type` pagos (bônus, adiantamento, salário) neste endpoint | Nenhuma | DEP: a US-01 fala só em "comissão paga". O handler apaga qualquer `record_type` [V]. Decisão necessária (ver 4). |
| Exclusão em lote (frontend `Promise.all` de DELETE, `reports/commissions.vue:363`) | Nenhuma | Falha parcial e UI não oferecer "Excluir" para paga (US-01, 2º critério): sem teste. |

### P0-2 / US-02: pagamento idempotente (P e B)

| Comportamento | Cobertura atual [V] | Lacuna |
|---|---|---|
| Pagar paga duas vezes em sequência | C38 (`financial-payments.test.ts:271`, espera 400, 1 despesa, saldo 900); C42 repetição de lote (`:323`); E2E OS-I-07 (`commission.e2e.ts:167`) | Só sequencial. Check-then-act (`pay.post.ts:50` lê, `:145-155` escreve sem `status='pending'`; B `:99-107` e `:182-187`) não tem teste. |
| 2 `POST /pay` simultâneos | Nenhuma | Lacuna total (maior risco do P0-2). |
| Lote: linha que virou paga entre leitura e update | Nenhuma. Existe só o caso "registro apagado" (0 linhas): `financial-payments.test.ts:335`, `f1-handlers-review-fixes.test.ts:247`. | Update sem `.eq('status','pending')` devolve a linha e conta como paga. |
| `financial_transaction_id` do vencedor preservado | Nenhuma | [H] o update incondicional do perdedor sobrescreve o vínculo do vencedor: provável mecanismo da "despesa órfã" e das 2 despesas. |
| Evento `commission.paid` só do vencedor | `f1-handlers-outside-os` cobre 1 evento por pagamento sequencial | Perdedor não pode gerar evento (a chave de idempotência inclui o id da despesa, então 2 despesas geram 2 eventos). |
| Isolamento de org | pay: `:277`; lote: `:305` e `financial-permissions.test.ts:169`; conta alheia (S4, `:178-196`) | Filtros de `organization_id` no update final do lote não existem hoje (`:187` só `id` e `deleted_at`, DI-14/P2-8). Asserir nos `fake.writes` é opcional (P1). |

### P0-3 / US-03: lote sem falha silenciosa (B)

| Passo que falha | Cobertura atual [V] | Lacuna |
|---|---|---|
| Insert do lançamento (`:144-160`, erro ignorado) | Nenhuma | Lacuna. [V] código: `lancamento` vira null e o fluxo segue; extrato recebe `financial_transaction_id: ''`. |
| Update do saldo (`:162`, erro ignorado) | Nenhuma | Lacuna. |
| Insert do extrato (`:165-179`, erro ignorado) | Nenhuma | Lacuna. |
| Update do registro com erro | `f1-handlers-review-fixes.test.ts` OSH-124 (4ª consulta de `employee_financial_records` falha, 2 de 3 pagas, eventos só dos confirmados) | Não asserta saldo, extrato e despesa após o rollback. |
| Update do registro com 0 linhas (apagado) | `financial-payments.test.ts:335`; `f1-handlers-review-fixes.test.ts:247` (rollback de saldo, extrato, despesa, sem evento) | Coberto (CH). |
| Falha em 1 item não contamina os demais | OSH-124 parcialmente | Sem assert de saldo/extrato agregados. |
| Pay individual: falha em cada passo | OSH-152 só no update final (saldo 1000, sem evento) | Falha no insert, saldo e extrato do individual não testadas. [V] código lança em cada passo e faz rollback, então são CH que protegem a refatoração do P0-2. |

## 2. Cenários priorizados

Prioridade: P0 = dinheiro/tenant/integridade, protege diretamente a correção; P1 = reforço; P2 = borda. IDs: `S-D` (delete), `S-P` (pay individual), `S-B` (lote), `S-X` (E2E/transversal). Arquivo sugerido para a maioria: `tests/fast/financial/commission-p0-safety-net.test.ts` (nome proposto), reaproveitando o seed de `financial-payments.test.ts` (ver 3).

Legenda de asserts comuns: "limpo" = `financial_transactions` sem linha viva (`deleted_at` nulo) ligada ao registro, `bank_account_statements` vazio, `acc-a.current_balance === 1000`, I10 ok.

### 2.1 P0-1 / US-01: exclusão

Código de erro: KF-44 e P1-2/US-11 usam 409 [V]. US-01 diz apenas "erro de negócio". Usar 409 nos RF; se a decisão for outro código, ajustar um ponto só. A mensagem do caminho de estorno depende de Q3 (DEP): asserir apenas que `statusMessage` é string não vazia, não o texto.

| ID | Tipo | Camada | Pré-condição | Ação | Assert esperado |
|---|---|---|---|---|---|
| S-D-01 | RF (it.fails) | H | seed padrão, `cm-paid` paga, com despesa `paid` ligada (`financial_transaction_id`), extrato e saldo 940 | `DELETE /reports/commissions/cm-paid` | status 409; `cm-paid` existe e `status='paid'`; despesa ligada com `deleted_at` nulo e `employee_financial_record_id` preservado; extrato e saldo iguais; `fake.writes` sem `op:'delete'` em `employee_financial_records`. Estende o KF-44 existente (`:596`), que hoje só checa status e existência. |
| S-D-02 | RF | H | idem S-D-01 | idem | zero eventos em `service_order_events` (`commission.removed`) e `recordAudit` sem `before` (padrão do teste `:563`). |
| S-D-03 | RF | H | `cm-b` paga da org B, usuário da org A | DELETE | 404 (não 409); registro intacto. Garante que a checagem de org vem antes da de status. |
| S-D-04 | CH | H | `cm1` pendente (seed padrão) | DELETE | 200; some; saldo 1000, nenhuma despesa criada ou alterada; `commission.removed` com `was_paid:false`; auditoria com `before`. Une os existentes `:568`, `:601` e adiciona "zero efeito financeiro". |
| S-D-05 | CH | H | `cm-b` pendente da org B | DELETE | 404, intacto (já existe em `:604`; manter). |
| S-D-06 | CH | H | id inexistente | DELETE | 404, zero escritas. |
| S-D-07 | RF | H | `cm-paid` paga e DELETE chega entre a leitura do pay e o update (hook em `from`, flip para `paid` após o select do delete) | DELETE com hook | estado final: ou registro removido SEM despesa/saldo movido, ou registro presente e pago; nunca registro removido com despesa viva. Pré-requisito: a correção tornar o delete condicional (`status<>'paid'` no próprio delete), senão recria check-then-act. P1 se o time aceitar o risco. |
| S-D-08 | CH/RF | H | `cm1` pendente, DELETE e `POST /pay` concorrentes (`Promise.all`) | ambas | invariante: se o pay vence, registro paga e presente, delete 409; se o delete vence, registro some e pay 404 e saldo 1000. Nunca despesa viva sem registro. [H] determinismo do interleaving do `Promise.all` no fake; fallback é o hook de S-D-07. P1. |
| S-D-09 | DEP | H | `record_type` bonus/adiantamento/salary com `status='paid'` | DELETE | indefinido: decidir se o bloqueio vale para todo `record_type` (o endpoint apaga qualquer um [V], e `bonuses/[id].vue` usa o endpoint de pay) ou só `commission`. Não escrever até decidir. |
| S-D-10 | DEP (Q3) | H | `cm-paid` | caminho de estorno/compensação | não desenhado: depende de Q3 (estados, meio, aprovador). Registrar como `it.todo`. |
| S-D-11 | P2 CH | H | registro com `deleted_at` preenchido e `paid` | DELETE | caracterizar o que ocorre hoje (o handler não filtra `deleted_at`, `[id].delete.ts:22-27`). Decisão de produto se um registro soft-deletado pago também deve ser 409/404. [H] |
| S-D-12 | P1 | E2E | OS com comissão paga via UI | abrir relatório de comissões; selecionar a paga | "Excluir" individual e em lote não é oferecido (US-01, 2º critério). Camada mais barata é E2E porque não há teste de componente Vue no projeto [H: não procurei `*.vue` em tests]. Dependente da implementação de UI. |

### 2.2 P0-2 / US-02: pagamento idempotente

Código do 2º pagamento: C38 hoje afirma 400 (`pay.post.ts:50`). US-02 pede "resposta de conflito". Se a correção mudar para 409, C38 e `f1-handlers-outside-os.test.ts:119` precisam ser atualizados juntos (DEP de contrato, não de regra).

| ID | Tipo | Camada | Pré-condição | Ação | Assert esperado |
|---|---|---|---|---|---|
| S-P-01 | RF (it.fails) | H | `cm1` pendente, acc-a 1000; interleaving por hook: antes do `update` final do 2º chamador, o registro vira `paid` com `financial_transaction_id='tx-winner'` | `POST /pay` | 409; `financial_transaction_id` continua `tx-winner` (não sobrescrito); nenhuma despesa extra viva; saldo e extrato não alterados pelo perdedor; I10. Determinístico (não depende do microtask). |
| S-P-02 | RF | H | `cm1` pendente, acc-a 1000 | `Promise.all([POST /pay, POST /pay])` mesmo id | exatamente um 200 e um 409 (US-02); exatamente 1 despesa viva, 1 extrato, saldo 900, I10; 1 evento `commission.paid`; 1 auditoria. Falha hoje por 2 despesas e 2 extratos [H: precisa de uma sonda para confirmar que falha pelo motivo certo]. |
| S-P-03 | RF | H | idem S-P-02 | 3 a 5 chamadas simultâneas | 1 vencedor, restante 409, saldo 900 (cobre N>2, evita falso verde com 2). P1. |
| S-P-04 | RF | H | idem S-P-01 | idem | o perdedor não deixa o saldo em valor errado por rollback com saldo absoluto: [H] `pay.post.ts:191` restaura `previousBalance` lido antes. Asserir saldo == 1000 − 100 e I10 (não só "perdedor não alterou"). Pode revelar que o desenho da correção deve restaurar por delta ou reivindicar a linha antes de mexer em dinheiro. |
| S-P-05 | RF | H | idem S-P-02 | simultâneo, mas conta informada (`bankAccountId:'acc-a'`) | idêntico a S-P-02 (cobre o ramo com conta explícita). P1. |
| S-P-06 | CH | H | seed padrão | pagar em sequência | mantém C37, C38 (400 ou 409 conforme contrato), conta de outra org (400), sem conta ativa (400), outra org (404). Já existem (`financial-payments.test.ts:261-299`); só garantir que continuam verdes. |
| S-P-07 | CH | H | falha injetada em cada passo do pay individual: insert da despesa, update do saldo, insert do extrato | pay | 500; registro `pending`; limpo (saldo 1000, sem extrato, despesa soft-deleted com `deletion_source` de rollback); zero evento e zero auditoria. 3 casos (`it.each`). Protege a refatoração do P0-2. Hoje o único caso coberto é o update final (OSH-152). |
| S-P-08 | CH | H | seed padrão | pay com 200 | evento `commission.paid` com chave `commission_paid:<id>:<txId>` e auditoria `diff.status` pending→paid (já existe em `f1-handlers-outside-os.test.ts:80`, `financial-payments.test.ts:555`); manter. |
| S-P-09 | CH | H | `cm-b` (org B) pendente, usuário org A, body `{organization_id:'org-b'}` | pay | 404 e org B intacta (existe em `financial-permissions.test.ts`/`:277`); manter. |
| S-P-10 | DEP | H | pagar paga e pagar com conta | – | a escolha da conta e a data (P1-9, P1-11, Q10) estão fora do P0; não testar agora. |
| S-B-01 | RF | H | lote `['cm1']`; hook faz `cm1` virar `paid` (vencedor `financial_transaction_id:'tx-winner'`) antes do update final | `pay-commissions-bulk` | `paidCount:0`; resultado do item não é `paid` (aceitar `failed` ou `skipped`, a decisão não está definida); `tx-winner` preservado; rollback do que o lote criou (despesa soft-deleted, extrato apagado, saldo não alterado); zero evento. US-02, 3º critério. |
| S-B-02 | RF | H | `cm1` pendente | 2 lotes simultâneos `['cm1']` | soma `paidCount` == 1, 1 despesa viva, 1 extrato, saldo 900, I10, 1 evento. |
| S-B-03 | RF | H | `cm1` pendente | lote `['cm1']` e `POST /pay cm1` simultâneos | 1 vencedor (qualquer um), 1 despesa viva, saldo 900, I10. Cruza os dois caminhos (que no código são independentes). |
| S-B-04 | CH | H | lote `['cm1','cm1','cm1']` | lote | `uniquePreserveOrder` (`:42`): 1 pagamento, `paidCount:1`, saldo 900. P1. Hoje sem teste dedicado [V]. |
| S-B-05 | CH | H | `['cm1','cm-paid','adv1','cm-b','nao-existe']` | lote | já existe (`:305`); manter. Contas alheias, limites 0 e 201 também existem. |
| S-B-06 | CH | H | `cm-b` **paga** da org B no lote da org A | lote | item `failed` ("não encontrado"), não `skipped`/"Já estava pago" (não vaza existência). Pequeno, P1. |

### 2.3 P0-3 / US-03: falha em cada etapa do lote

Seed: 2 pendentes (`cm1` 100 e `cm2` 40) para provar isolamento de falha entre itens. A falha é injetada somente no item `cm1` (1ª ocorrência do passo) e o `cm2` deve ser pago normalmente. Assert comum "item falho" = `rec('cm1').status==='pending'`; sem despesa viva de `cm1`; sem extrato de `cm1`; resposta lista `cm1` com `status:'failed'` e `message`; `failedCount:1`, `paidCount:1`; saldo final = 1000 − 40 = 960; I10; zero evento de `cm1`.

| ID | Tipo | Camada | Falha injetada | Assert específico além do comum |
|---|---|---|---|---|
| S-B-10 | RF (it.fails) | H | `failNext('financial_transactions')` na 1ª consulta do item `cm1` (é o insert) | hoje (CH do bug): extrato com `financial_transaction_id:''`, saldo debitado, registro `paid`. Após correção: nenhum extrato referencia `''`. |
| S-B-11 | RF | H | update de `bank_accounts` do item `cm1` (wrapper contando; 3ª consulta de `bank_accounts`, [H]) | despesa criada antes deve sair como soft-deleted (`deletion_source` = `PAY_COMMISSIONS_BULK_ROLLBACK`); saldo não alterado pelo `cm1`; não cria extrato. |
| S-B-12 | RF | H | `failNext('bank_account_statements')` na 1ª consulta do item `cm1` | saldo restaurado (o saldo já foi debitado nesse ponto), despesa soft-deleted, registro pendente. |
| S-B-13 | CH | H | `employee_financial_records`: erro (não 0 linhas) no update final de `cm1` (OSH-124 usa a 4ª consulta) | já funciona: estender o existente para asserir saldo, extrato e despesa (rollback completo). Hoje só asserta eventos. |
| S-B-14 | CH | H | 0 linhas no update final | já coberto (`:335`, `f1-review-fixes:247`); manter. |
| S-B-15 | RF | H | falha em TODOS os itens (lote de 2, ambos falham no insert) | `paidCount:0`, `failedCount:2`, saldo 1000, resposta HTTP 200 com lista de falhas (hoje o front mostra "sucesso" mesmo assim, P1-10/US-15, fora do P0; só asserir o corpo). |
| S-B-16 | CH | H | falha no insert de `cm1`; `cm2` ok | outros itens não são afetados e a ordem de entrada é preservada (`f1-handlers-review-fixes:205`). |
| S-B-17 | RF | H | idem S-B-10 a S-B-12 | auditoria: `recordAudit` final reflete `failedCount` correto e `results[].status:'failed'` do item (hoje conta como `paid`). |
| S-B-18 | CH | H | pay individual (referência) | o individual já lança em cada passo (S-P-07); usar como oráculo de comportamento esperado do lote. |
| S-B-19 | DEP | H | rollback com saldo absoluto no lote (`:209`: `saldoAnterior`) | com 2 lotes simultâneos o rollback pode sobrescrever o débito de outro lote [H]. Asserir só I10 e saldo final no S-B-02. Decisão de implementação (delta vs claim-first). |

### 2.4 Transversal e E2E

| ID | Tipo | Camada | Pré-condição | Ação | Assert |
|---|---|---|---|---|---|
| S-X-01 | RF | E2E (API real) | OS com comissão pendente via `shop.createOrder` e recebimento (padrão `commission.e2e.ts:140-170`) | `Promise.all` de 5 x `shop.api.post('/api/reports/commissions/:id/pay')` | exatamente 1 resposta 2xx; `financial_transactions` vivas com `employee_financial_record_id=id` = 1 (consulta por `shop.world.db`); 1 linha em `bank_account_statements`; saldo da conta reduzido 1 vez. Única prova de atomicidade no banco real. Pode ser flakey (vermelho não determinístico antes da correção, determinístico verde depois). P0. |
| S-X-02 | CH | E2E | OS-I-07 e OS-I-08 | existentes | manter verdes (pagar pela UI e repetir via API; desfazer pagamento do cliente preserva a comissão paga). |
| S-X-03 | RF | E2E (API) | comissão paga | `DELETE /api/reports/commissions/:id` via `shop` | 409; despesa e saldo intactos. Redundante com S-D-01; só se o time quiser cobertura real do guard de permissão + status. P2. |
| S-X-04 | DEP | `tests/db` | correção que use RPC, função ou índice único | – | se a correção for no banco (UNIQUE de despesa por registro, RPC de pagamento), a prova vai em `tests/db` com Supabase local (`tests/support/db.ts`). Não desenhar até a decisão (P1-4 exige aprovação de schema). |

## 3. Fixtures e helpers reutilizáveis encontrados

[V] Todos existem em `tests/support/`:

- `handler-harness.ts`: `fakeEvent`, `installNitroGlobals`, `installServerUtilsGlobals`, `callHandler` (devolve `{status, body, error}`).
- `fake-supabase.ts`: `createFakeSupabase(seed)`, `tables`, `writes[]` com `filters` (permite asserir `organization_id`, `status`), `failNext`. As leituras devolvem cópias (o hook de flip de status funciona como num banco real). `single()` sem linha devolve erro `No rows`; `update().select().single()` sem linha casada devolve erro (útil para o caminho 409 após o update condicional).
- `organizations-fixture.ts`: `seedOrganizations('proportional')` (obrigatório nos testes que tocam OS/pagamento).
- Seed pronto, mas **inline e não exportado**, em `tests/fast/financial/financial-payments.test.ts:40-108`: `cm1`(100), `cm2`(40), `cm-paid`(60), `adv1`, `cm-b`; contas `acc-a` (1000) e `acc-b` (50); categoria "Salários"; papéis com `financial.update`/`financial.delete`; usuário `u1` (org A) e `u2` (org B). Também helpers locais `post`, `balance`, `rec`, `statements`, `signed`, `expectI10`. Alternativa de seed menor, com eventos de OS, em `tests/fast/os-history/f1-handlers-outside-os.test.ts` (`seed`, `call`, `events`, `rec`, `REC1..REC3`, `ba1`) e `f1-handlers-review-fixes.test.ts` (`countCalls`, `stubNth`).
- Padrões a copiar para injeção de falha: wrapper de `fake.client.from` contando chamadas (`f1-handlers-outside-os.test.ts:125`, `financial-payments.test.ts:335-348` para o hook que muda a tabela entre leitura e update).
- Auditoria: helper `audited(...)` em `financial-payments.test.ts` (~linha 540) para asserir `resourceType`, `changes.before`, `changes.diff`.
- E2E: `tests/e2e/service-orders/commission.e2e.ts` (`commissionRecords`, `receivePayment`, `shop.api.post`, `shop.world.db`, `shop.createOrder`); `tests/e2e/service-orders/support/helpers-money.ts`.
- `tests/db/*` com `adminDb()` (Supabase local) para qualquer prova de banco.

Gaps de helper (propostos, não criados): (1) extrair o seed e os helpers de `financial-payments.test.ts` para `tests/support/commissions-fixture.ts` ou duplicar o mínimo no novo arquivo; (2) helper `failNthCall(fake, table, n, message)` e `onceBefore(fake, table, nthCall, fn)` para o hook de interleaving, hoje repetidos inline em 4 arquivos; (3) `expectNoLiveExpense(recordId)`.

## 4. Pontos dependentes de decisão ou hipótese

| Item | Situação |
|---|---|
| Código do erro de exclusão/2º pagamento (409 vs 400) | [V] KF-44 e P1-2 usam 409; US-01/02 dizem "erro de negócio/conflito". Sequencial hoje 400 (C38). DEP de contrato. |
| Caminho de estorno/compensação (Q3) | DEP. Só `it.todo` (S-D-10); texto da mensagem não asserido. |
| Bloqueio vale para outros `record_type` pagos | DEP (S-D-09). |
| Registro soft-deletado e pago no DELETE | DEP (S-D-11). |
| Lote: perdedor da corrida é `failed` ou `skipped` | Não definido; os asserts aceitam ambos (`!== 'paid'`). |
| Mecanismo da duplicata de fevereiro (14 registros com 2 despesas, sem extrato) | [I] no documento de priorização; a corrida em código é [V], mas a ligação com o histórico não. Os RF provam o risco de código, não a causa histórica. |
| Interleaving de `Promise.all` no fake produz a corrida | [H]; S-P-01 e S-B-01 (hook) não dependem disso. |
| Sequência de consultas por tabela | [H] até rodar; a injeção por contagem é frágil à mudança de ordem da correção: preferir identificar o passo pelo tipo de operação (`insert`/`update`) em vez de n absoluto. |
| Se a correção for em banco (RPC/UNIQUE) | S-X-04 e P1-4 dependem de aprovação de schema. |

## 5. Ordem sugerida e custo

1. Antes de tocar código: S-D-01..03, S-P-01, S-P-02, S-B-01, S-B-02, S-B-10..12 como RF (`it.fails`), e S-D-04, S-P-07, S-B-04, S-B-13 como CH. Rodar `npx vitest run --project fast tests/fast/financial` e confirmar que os RF falham pelo motivo esperado (confirma cada hipótese [H]).
2. Registrar KF novos (próximo livre em `docs/testing/known-failures.md`) para P0-2 e P0-3. P0-1 já tem KF-44.
3. Na correção: remover `.fails`; atualizar OSH-125 (`f1-handlers-outside-os.test.ts:148`, exclui paga e espera 200) e C38 se o código mudar.
4. S-X-01 (E2E) por último, 1 teste só.

Total proposto: cerca de 35 cenários (20 H novos, 4 E2E, resto reaproveita ou ajusta o existente). Mínimo efetivo se for preciso cortar: S-D-01/02/03, S-P-01/02/07, S-B-01/02/10/11/12, S-X-01.
