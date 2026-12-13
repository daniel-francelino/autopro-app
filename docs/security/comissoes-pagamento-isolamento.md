# Revisão de segurança: isolamento por organização no pagamento de comissões (P2-8)

- Data: 2026-11-15
- Tipo: revisão defensiva, somente leitura (sem acesso a produção, sem alteração de código)
- Escopo: estado de trabalho da branch `dev` (PR-1 e PR-2 ainda não commitadas)
  - `server/api/reports/commissions/[id]/pay.post.ts` (pagamento individual)
  - `server/api/financial/pay-commissions-bulk.post.ts` (pagamento em lote)
  - `server/utils/bank-balance.ts` (`revertStatementOnAccount`)
  - Utilitários chamados: `require-org-permission.ts`, `organization.ts`, `financial-transaction-deletion.ts`, `financial-category-defaults.ts`, `os-history/events.ts`
- Contexto: `docs/engineering/comissoes-plano-implementacao.md` (7.1), `docs/product/comissoes-priorizacao.md` (P2-8), `docs/testing/comissoes-cenarios-pr1-pr2.md` (PAY-10, PAY-11, PAY-12, BLK-09, BLK-10)
- Legenda: [V] verificado no código ou na execução; [H] hipótese

## Veredicto

**Aprovado para o P2-8.** Não há achado bloqueante nem achado maior de isolamento entre organizações. Toda leitura e escrita dos dois endpoints filtra `organization_id`, ou grava esse campo a partir do valor resolvido no servidor. Nenhum ID vindo do cliente permite alcançar dados de outra organização. Restam um achado médio dentro da própria organização (SEC-01, conta bancária excluída) e alguns de higiene (baixos e informativos).

Validação executada [V]: `npx vitest run` em `pr1-pay-individual`, `pr2-pay-bulk`, `access/financial-permissions`, `access/phase5a-financial-guards` e `access/phase5b-bank-commission-guards`: 5 arquivos, 178 passaram, 1 falha esperada (`it.fails` de PAY-05/O-1), 0 falhas.

## 1. Origem da organização e permissões [V]

| Verificação | Individual | Lote |
|---|---|---|
| Autenticação | `pay.post.ts:36` | `pay-commissions-bulk.post.ts:64` |
| Permissão `financial.update` | `pay.post.ts:37` | `pay-commissions-bulk.post.ts:65` |
| `organizationId` | `pay.post.ts:39` | `pay-commissions-bulk.post.ts:67` |

- `resolveOrganizationId` (`server/utils/organization.ts:17-71`) e `requireOrgPermission` (`server/utils/require-org-permission.ts:42-131`) leem a organização em `user_profiles`, buscando por `user_id`. Nenhum header, query ou body participa da escolha. Usuário inativo, organização suspensa ou funcionário desligado recebem 403.
- O papel é validado por `role_actions.is_granted` (`require-org-permission.ts:109-130`). Owner e admin de sistema passam direto, como no restante do sistema.
- Testes de 403: `tests/fast/access/phase5a-financial-guards.test.ts:61` (lote) e `tests/fast/access/phase5b-bank-commission-guards.test.ts:47` (individual).
- Os testes PR-1/PR-2 não substituem `requireOrgPermission` por mock: a checagem real roda sobre o fake (`pr1-pay-individual.test.ts:18-34`).

## 2. Matriz de consultas (select/update/delete/insert) [V]

### Individual (`pay.post.ts`)

| Linha | Tabela / operação | Filtro ou valor de organização |
|---|---|---|
| 44-50 | `employee_financial_records` select | `id`, `organization_id`, `deleted_at is null` |
| 62-67 | `bank_accounts` select (id do cliente) | `id`, `organization_id` |
| 71-76 | `bank_accounts` select (conta ativa padrão) | `organization_id`, `is_active` |
| 95-102 | `employee_financial_records` update (reserva) | `id`, `organization_id`, `status=pending`, `deleted_at is null` |
| 109 | `financial_categories` (via `resolveDefaultCategoryId`) | `organization_id` (`financial-category-defaults.ts:46,59,91`) |
| 111-129 | `financial_transactions` insert | `organization_id: organizationId` (126); `bank_account_id` vem da conta já validada |
| 134-138 | `bank_accounts` update (saldo) | `id`, `organization_id` |
| 143-159 | `bank_account_statements` insert | `organization_id` (155) |
| 164-174 | `employee_financial_records` update (vínculo) | `id`, `organization_id`, `deleted_at is null` |
| 220 | `bank_account_statements` delete (desfazer) | `id`, `organization_id` |
| 225-230 | saldo (desfazer) via `revertStatementOnAccount` | `bank-balance.ts:38-43` e `48-52`: `id`, `organization_id` |
| 234-241 | `financial_transactions` soft delete (desfazer) | `financial-transaction-deletion.ts:56-57`: `id`, `organization_id` |
| 247-251 | `employee_financial_records` update (desfazer da reserva) | `id`, `organization_id` |
| 188-197 | histórico da OS (`buildCommissionPaidEvent`) | `os-history/events.ts:216,231,307,331,354`: todas com `organization_id` |

### Lote (`pay-commissions-bulk.post.ts`)

| Linha | Tabela / operação | Filtro ou valor de organização |
|---|---|---|
| 88 | `bank_accounts` select (id do cliente) | `id`, `organization_id` |
| 92 | `bank_accounts` select (padrão) | `organization_id`, `is_active` |
| 102 | `financial_categories` | `organization_id` |
| 113 | `employee_financial_records` select | `id`, `organization_id`, `deleted_at is null` |
| 139-145 | reserva | `id`, `organization_id`, `status=pending`, `deleted_at is null` |
| 161 | `bank_accounts` select (saldo atual) | `id`, `organization_id` |
| 167-181 | `financial_transactions` insert | `organization_id` (179) |
| 185-188 | `bank_accounts` update | `id`, `organization_id` |
| 192-204 | `bank_account_statements` insert | `organization_id` (202) |
| 209-214 | vínculo | `id`, `organization_id`, `deleted_at is null` |
| 239 / 244-249 / 253-260 / 266-274 | desfazer: delete do extrato, saldo, soft delete, reserva | todos com `organization_id` |
| 311-312, 315-325 | histórico (nomes, recebidos, conta) | todos com `organization_id` |

Conclusão: nenhuma consulta sem escopo de organização. Os IDs de despesa (`transactionId`/`lancamentoId`) e de extrato (`statementId`/`extratoId`) são gerados pelo servidor nesta mesma requisição, não vêm do cliente. Mesmo assim, toda operação sobre eles também filtra `organization_id`.

## 3. IDOR e enumeração [V]

- **Registro:** ID de outra organização ou inexistente cai no mesmo `throw` (`pay.post.ts:52`, 404 "Comissão não encontrada"). No lote, os dois casos caem no mesmo item (`pay-commissions-bulk.post.ts:116-118`, `NOT_FOUND`, "Registro não encontrado ou acesso negado"). O 409 de "já paga" (`pay.post.ts:53`; lote `126-128`) só é avaliado depois do filtro de organização, então não serve de oráculo para registros alheios. No lote, `adv-b` (advance de outra organização) recebe `NOT_FOUND`, não `INELIGIBLE_TYPE`, porque o tipo só é avaliado depois de achar o registro (linha 121).
- **Conta:** conta de outra organização e conta inexistente geram a mesma resposta 400 "Conta bancária inválida ou acesso negado" (`pay.post.ts:68`, lote `:89`). A conta é validada antes de qualquer escrita, e os testes confirmam zero escritas (PAY-10, PAY-12, BLK-16b).
- **Mass assignment:** os inserts e updates montam os campos de forma explícita. `organization_id`, `created_by`, `updated_by`, `status`, `category`, `amount` e `bank_account_id` vêm do servidor ou do registro já validado. Do body, só se aproveitam `bankAccountId`/`contaBancariaId` (validados), `paymentDate`/`dataPagamento` (normalizados) e `dateStrategy` (lista fechada, lote `:82`). `body.organization_id` é ignorado (teste `financial-permissions.test.ts:169-175`).
- **Resposta do lote:** devolve `organization_id` (`:342`), que é a organização do próprio usuário. Não vaza nada.

## 4. Achados

| ID | Severidade | Título | Bloqueia P2-8? |
|---|---|---|---|
| SEC-01 | Média | Conta bancária excluída (soft delete) ou inativa pode ser usada no pagamento | Não (é dentro da organização) |
| SEC-02 | Baixa | Mensagem crua do banco devolvida ao cliente e gravada na auditoria | Não |
| SEC-03 | Baixa | Erros de leitura engolidos e entrada do lote sem limite de formato | Não |
| SEC-04 | Baixa | Update de saldo não confere quantas linhas foram afetadas | Não |
| SEC-05 | Informativa | Log `console.error` do desfazer: conteúdo aceitável, sem `organization_id` | Não |
| SEC-06 | Informativa | Endpoint individual paga qualquer `record_type` | Não ([H], encaminhar) |
| SEC-07 | Informativa | Defesa em profundidade: o client admin ignora RLS e não há FK composta por organização | Não |
| SEC-08 | Informativa | Lacunas e fidelidade dos testes de isolamento | Não |

### SEC-01 (Média): conta bancária excluída ou inativa pode ser usada

Evidência [V]:
- `bank_accounts` tem `deleted_at` e `is_active` (`supabase/migrations/20240101000005_create_bank_accounts.sql`, colunas `is_active` e `deleted_at`).
- `server/api/bank-accounts/[id].delete.ts:22-28` só preenche `deleted_at`. `is_active` continua `true`.
- Nenhuma consulta de conta nos endpoints filtra `deleted_at is null`: `pay.post.ts:62-67` e `71-76`, lote `:88`, `:92` e `:161`. A conta informada pelo cliente também não passa por checagem de `is_active` (`pay.post.ts:62-67`, lote `:88`).

Impacto: um usuário com `financial.update` paga a partir de uma conta excluída da própria organização, informando o ID dela. Pior: o caminho padrão (`is_active=true ... limit(1)`) pode escolher uma conta excluída sem o usuário pedir. O saldo e o extrato ficam numa conta que não aparece mais nas telas. Não cruza organizações, mas afeta integridade e auditabilidade. Além disso, `limit(1)` sem `order` torna a escolha da conta padrão não determinística [V].

Recomendação: incluir `.is('deleted_at', null)` em todas as leituras de conta dos dois endpoints. Decidir com o produto se uma conta inativa pode ser escolhida explicitamente. Ordenar a conta padrão de forma determinística. Teste: conta com `deleted_at` preenchido deve dar 400, com zero escritas, nos dois endpoints, e não pode ser escolhida como padrão.

### SEC-02 (Baixa): mensagem crua do banco exposta

Evidência [V]:
- Individual: `pay.post.ts:104` (`reserveError.message`) e `:271`, que devolvem a mensagem do erro original de insert, saldo, extrato ou vínculo (`:131`, `:140`, `:161`, `:176`) como `statusMessage`. O mesmo vale para `:267` no caso crítico.
- Lote: `:148`, `:291` e `:294` põem `reserveError.message`/`errorMessage` no `results[].message` da resposta. `:337` grava essas mensagens em `recordAudit.extra`.
- A mensagem também é gravada em `financial_transactions.deletion_reason` (`pay.post.ts:238`, lote `:257`).

Impacto: mensagens do PostgREST/Postgres podem revelar nomes de constraints, colunas e tabelas a um usuário autenticado da própria organização. Não há dados de outra organização nem segredos. O risco é de reconhecimento do esquema.

Recomendação: responder ao cliente com mensagens genéricas por etapa (por exemplo, "Falha ao registrar o extrato") mais o `code`, e deixar a mensagem crua só no log do servidor. Avaliar se a auditoria precisa da mensagem crua ou só do código da etapa.

### SEC-03 (Baixa): erros de leitura engolidos e entrada do lote sem limite

Evidência [V]:
- As leituras descartam `error`: `pay.post.ts:44`, `:62` e `:71`; lote `:88`, `:92`, `:113` e `:161`. Uma falha do banco, ou um ID que não é UUID (erro de cast), vira 404/400/`NOT_FOUND`. Para a resposta, isso é bom: a falha fica uniforme e não vaza nada. O lado ruim é que uma indisponibilidade do banco aparece como "não encontrado" e some da observabilidade.
- Lote: `parseStringArray` e `uniquePreserveOrder` (`:70`) percorrem o array inteiro antes do teto de 200 (`:75`). Os IDs não têm limite de tamanho nem checagem de formato, e cada um volta na resposta (`registroId`) e vai para a auditoria (`:337`). O teto de 200 faz até cerca de 200 × 7 consultas sequenciais por requisição, todas por usuário autenticado e com permissão.
- Individual: `id` da rota e `bankAccountId` sem checagem de formato (`:42`, `:56`). `String(objeto)` vira `"[object Object]"` e cai no 400.

Recomendação: validar o formato de UUID (ou o padrão de ID do projeto) em `id`, `bankAccountId`, `contaBancariaId` e em cada `registroIds[i]`. Rejeitar o array bruto acima do teto antes de normalizar. Diferenciar erro do banco (500 genérico com log) de linha ausente (404), mantendo a mesma resposta para "outra organização" e "inexistente".

### SEC-04 (Baixa): update de saldo sem conferência de linhas afetadas

Evidência [V]: `pay.post.ts:134-140`, lote `:185-189` e `bank-balance.ts:48-53` só verificam `error`. Se o filtro `id` + `organization_id` atingir zero linhas, o fluxo segue e grava o extrato com um saldo que não foi aplicado.

Impacto: hoje não dá para explorar entre organizações, porque a conta foi validada antes com o mesmo filtro (no lote, de novo na linha 161). É uma salvaguarda que falta caso uma regressão remova a validação prévia, ou se a conta for removida entre a validação e o update.

Recomendação: `.select('id')` no update, tratando zero linhas como falha da etapa (o que dispara o desfazer). Em `revertStatementOnAccount`, retornar `false` quando nenhuma linha for afetada.

### SEC-05 (Informativa): conteúdo do `console.error`

Evidência [V]: `pay.post.ts:257-264` e lote `:279-286` registram `record_id`, `financial_transaction_id`, `bank_account_id`, `amount`, `failed_undo_step` e `original_error`. O log não tem nome, e-mail, token nem dado de cliente. Os IDs são internos e necessários para reconciliar. A mensagem 500 do individual (`:267`) e a do item crítico do lote (`:291`) expõem o ID do registro do próprio usuário, o que é aceitável.

Recomendação: acrescentar `organization_id` ao log, o que ajuda a triagem e não é sensível. Ao aplicar o SEC-02, manter `original_error` só no log.

### SEC-06 (Informativa, [H]): endpoint individual sem restrição de `record_type`

Evidência [V]: o lote limita a `commission` e `bonus` (`:22`, `:121`). O individual (`pay.post.ts:44-53`) aceita qualquer tipo (`advance`, `salary`, `discount`), e gera despesa "Salários" e débito também para `discount`. Não é escalada de privilégio, porque a mesma permissão `financial.update` já cobre o lote e as telas de bônus usam este endpoint. Fica como hipótese de regra de negócio. Encaminhar ao `financial-auditor` ou ao `business-analyst` para confirmar quais tipos podem ser pagos por esta rota.

### SEC-07 (Informativa): defesa em profundidade

Evidência [V]: os dois endpoints usam `getSupabaseAdminClient()` (`pay.post.ts:38`, lote `:66`), que ignora RLS. O isolamento depende só dos filtros da aplicação, que hoje estão completos. [H] Não foi verificado se há FK composta ou trigger garantindo que `bank_account_statements.bank_account_id` e `financial_transactions.bank_account_id` pertençam à mesma `organization_id` da linha.

Recomendação: avaliar, numa PR de banco separada, FK composta `(bank_account_id, organization_id)` ou trigger de consistência. Manter o scan estático de `financial-permissions.test.ts` (S6) como guarda.

### SEC-08 (Informativa): cobertura e falsos positivos dos testes

Avaliação [V]:
- **Escritas:** PAY-11 (`pr1-pay-individual.test.ts:285-310`) e BLK-10 (`pr2-pay-bulk.test.ts:297-317`) exigem `organization_id` em todo insert/update/delete das quatro tabelas, no caminho feliz e no de desfazer. Os dois testes conferem que o desfazer rodou (`delete` do extrato; `update` em `financial_transactions`), então não passam por vacuidade (`expect(...length).toBeGreaterThan(0)`). Bom.
- **Leituras:** o fake não registra selects em `writes` (`tests/support/fake-supabase.ts:110-137`), então a cobertura é só comportamental. Simulando a remoção de um filtro: sem o filtro no select do registro, PAY-12 receberia 409 em vez de 404 e falharia; BLK-09 receberia `ALREADY_PAID`/`INELIGIBLE_TYPE` em vez de `NOT_FOUND` e falharia. Sem o filtro no select da conta, PAY-12/BLK-16b/S4 esperam 400 e falhariam. Não há falso positivo nesses caminhos. As leituras do histórico (`os-history/events.ts`) e a releitura da conta no lote (`:161`) não têm teste negativo de organização. O risco é baixo, porque os IDs já chegam validados.
- **BLK-09:** compara um snapshot dos registros e do saldo de org-b, a igualdade das mensagens de `NOT_FOUND` e a ausência de write afetando `cm-b`/`adv-b`. É robusto.
- **Individual:** nenhum teste compara as mensagens de 404 (outra organização x inexistente). Hoje elas são idênticas porque saem de um único `throw` (`:52`), mas não há guarda contra uma regressão que crie mensagens distintas. Também não há teste de `body.organization_id` no individual (o código ignora o campo).
- **Fidelidade do fake:** `.single()` devolve a primeira linha quando várias combinam, enquanto o PostgREST devolveria erro (`fake-supabase.ts:180-184`), e o fake não emula erro de cast de UUID. Isso não afeta o isolamento, porque todos os selects de linha única filtram por `id`.
- **Lacuna ligada ao SEC-01:** não há teste com conta `deleted_at` preenchido.

Recomendação: no PAY-12, adicionar a asserção de mensagem igual para `cm-b` e `nao-existe`, e um caso de `body.organization_id: 'org-b'` no individual. Criar os testes do SEC-01 quando ele for corrigido.

## 5. Itens fora do escopo ou não verificados

- Concorrência entre a leitura do saldo e o update (O-1, PAY-05 `it.fails`): risco aceito de integridade, não de isolamento.
- Rotas de leitura do relatório (`commissions.get.ts`) e a exclusão em lote não foram revisadas aqui (plano 7.1, itens 11 e 4).
- O banco real, a RLS e as FKs não foram consultados (sem acesso a ambiente de dados).
