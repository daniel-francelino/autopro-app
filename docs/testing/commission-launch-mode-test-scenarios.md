# Cenários de teste: modo de comissão como configuração da organização

Data: 2026-11-14. Escopo: etapa 7 de `docs/engineering/commission-launch-mode-implementation-plan.md` (D1-D7) e critérios 9/9.1 de `docs/business/commission-launch-mode-org-setting.md`. Apenas desenho; nada implementado.
Legenda: [V] verificado (código ou execução de `vitest run --project fast`); [H] hipótese. Prioridade: P0 (dinheiro/tenant/integridade), P1, P2. Camada: F = fast (fake-supabase + handler-harness), DB = `tests/db`, E2E.

Evidência base [V]: rodado `npx vitest run --project fast` com a implementação no working tree: 13 arquivos / 57 testes falhando, 2741 passando. Sem fixture compartilhada de organizações: cada arquivo monta seu `createFakeSupabase({...})` inline e **nenhum seeda a tabela `organizations`** (grep em `tests/support` e nos arquivos afetados). `fake.single()` sem linha devolve `{data:null,error:'No rows'}`.

## 1. Cenários NOVOS

Convenção: seed com `organizations: [{id:'org-a', commission_release_mode:'full'|'proportional'}, {id:'org-b', ...}]`. Nunca usar `null`.

### 1.1 PUT `server/api/organizations/index.put.ts` (F; arquivo novo `tests/fast/settings/organizations-put-commission-mode.test.ts`; o arquivo `tests/fast/access/phase3-config-guards.test.ts` já cobre só a permissão genérica)

| ID | Pri | Cenário | Esperado |
|---|---|---|---|
| ORG-1 | P0 | body `{commission_release_mode:'proportional'}` com org em `full` | 200; linha da org-a = `proportional`; `updated_by` = e-mail |
| ORG-2 | P0 | valores inválidos: `'x'`, `''`, `null`, `1`, `true`, `'FULL'`, `['full']` | 400 "Modo de liberação..."; nenhuma escrita em `organizations` (`fake.writes`) e nenhuma leitura prévia necessária |
| ORG-3 | P0 | sem `settings.update` (role sem a ação) | 403; org inalterada. Reaproveitar o padrão do `phase3-config-guards` com body contendo o campo |
| ORG-4 | P0 | isolamento: usuário org-a muda o modo; org-b permanece | linha org-b intocada. Incluir body com `id:'org-b'`/`organization_id:'org-b'` (fora da whitelist, ignorado) |
| ORG-5 | P0 | auditoria: mudança `full -> proportional` | `recordAudit` chamado uma vez com `resourceType:'organization'`, `resourceId:'org-a'`, before `{commission_release_mode:'full'}`, after `{commission_release_mode:'proportional'}`. Verificar via contexto de auditoria do event (ver `tests/fast/audit/plugin.test.ts:135`) ou `vi.mock` de `server/utils/audit/record` |
| ORG-6 | P0 | mesmo valor (`full -> full`) | 200; **sem** `recordAudit` |
| ORG-7 | P1 | body sem o campo (só `name`) | modo inalterado; sem `recordAudit`; sem leitura prévia da org (só 1 select se o handler ainda o fizer, não deve) |
| ORG-8 | P1 | mass-assignment: campos fora da whitelist (`is_owner`, `plan`, `id`) | ignorados, não aparecem em `fake.writes` |
| ORG-9 | P1 | leitura prévia falha (`failNext('organizations')`) com o campo no body | 500; nenhum update gravado |
| ORG-10 | P1 | mudar a org não toca `service_orders` nem `employee_financial_records` | `fake.writes` sem essas tabelas; OS existente com `proportional` permanece |
| ORG-11 | P2 | campo omitido E outros campos inválidos: caracterização de que a validação de outros campos continua inexistente | só caracterização, rotular como tal |

Nota [V]: com o campo no body e valor `undefined`/ausente a validação não dispara (`updates.x !== undefined`). `null` explícito dispara 400 (inclui ORG-2).

### 1.2 Criação de OS `server/api/service-orders/index.post.ts` (F; estender `tests/fast/service-orders/service-order-edit.test.ts`)

| ID | Pri | Cenário | Esperado |
|---|---|---|---|
| CRT-1 | P0 | org `full`, criar OS | `service_orders` inserida com `commission_release_mode:'full'` |
| CRT-2 | P0 | org `proportional`, criar OS | `proportional` (garante que não é o DEFAULT da coluna do banco que vale) |
| CRT-3 | P0 | isolamento: usuário org-a, org-a `proportional`, org-b `full` | OS nasce `proportional`; a query de leitura filtra `organization_id` da sessão (asserir filtro, não só resultado) |
| CRT-4 | P0 | leitura da org falha (`failNext('organizations')`) ou org sem linha | 500 e **nenhum insert** em `service_orders` (não cair em default) |
| CRT-5 | P0 | atualizar OS existente (ramo `isUpdate`) após a org mudar | `commission_release_mode` da OS inalterado; sem leitura/escrita de `organizations` |
| CRT-6 | P1 | body com `commission_release_mode:'full'` enviado pelo cliente | ignorado, vale o da org (mass-assignment) |
| CRT-7 | P1 | org muda depois da criação | OS antiga mantém o modo; sem `employee_financial_records` alterado |
| CRT-8 | P1 | criação com `appointmentData` (f3-p0) continua criando agendamento e eventos com a nova leitura | coberto pela correção dos existentes (seção 2) |

### 1.3 `process-payment` (F; novo `tests/fast/service-orders/commission-mode-sync.test.ts`, reutilizando o seed de `service-order-payments.test.ts`)

Pré-requisito: OS `o1` total 1000, funcionário e1 com comissão, `organizations` seedada; plano `[{amount:100,status:'paid'},{amount:900}]` (10% recebido) para distinguir proportional (10%) de full (100%).

| ID | Pri | Cenário | Esperado |
|---|---|---|---|
| SYN-1 | P0 | sem comissão; org `full`; OS `proportional` | OS vira `full`; comissão liberada = 100% mesmo com 10% recebido (assert de valor em `employee_financial_records`, não só do modo) |
| SYN-2 | P0 | sem comissão; org `proportional`; OS `full` | OS vira `proportional`; comissão = 10% do direito |
| SYN-3 | P0 | já há linha `commission` `pending` na OS; org mudou | modo da OS **não** muda; escrita em `service_orders` ausente |
| SYN-4 | P0 | já há linha `commission` `paid` | idem SYN-3 |
| SYN-5 | P0 | linha `commission` de **outra** OS ou outra org, ou `record_type` diferente (bônus/vale) para a mesma OS | não conta como liberada; OS sincroniza (D2: chave `organization_id`+`service_order_id`+`record_type='commission'`) |
| SYN-6 | P0 | escrita condicional (D3): capturar o update em `fake.writes` | filtros `id`, `organization_id` da sessão e `neq commission_release_mode` presentes; `updated_by` = e-mail. Se a OS já está igual à org: **nenhum update** |
| SYN-7 | P0 | nenhum evento `commission.release_mode_changed` em `service_order_events` em nenhum caminho (SYN-1, SYN-2, reconciliação) | lista de eventos sem esse tipo; ver também seção 2 f1 |
| SYN-8 | P0 | body com `releaseCommissionsInFull:true`, org `proportional`, OS sem comissão | ignorado: OS fica/vira `proportional`, 200, sem erro (D7). Variante: body `true` e OS `full` com org `proportional` e sem comissão: vira `proportional` |
| SYN-9 | P0 | falhas de validação não gravam modo: 404 (OS inexistente / outra org), 409 (status não concluído), 409 (plano existente), 409 (adiantamento > total), 400 (soma das linhas), 400 de campos | em cada caso OS com modo diferente da org permanece com o modo original; zero writes em `service_orders`; sem evento. Parametrizar com `it.each` e **asserir também que a org difere do modo da OS** (senão falso verde) |
| SYN-10 | P0 | caminho de reconciliação (saldo coberto por sinal, `balanceDue <= 0.01`) | sincroniza antes da liberação; OS ajustada; comissão conforme modo resultante (proportional: proporcional ao recebido; full: 100%). Seed: sinal igual ao total em `service_order_installments` |
| SYN-11 | P0 | caminho normal com parcelas | sincroniza antes de gravar parcelas e antes da liberação |
| SYN-12 | P0 | ordem: o modo sincronizado é o usado pelo motor na mesma requisição (SYN-1/2 já provam; garantir que a leitura é feita **depois** do update) | coberto por valor de comissão |
| SYN-13 | P0 | leitura da org falha ou org sem modo | 500, nenhuma parcela/transação criada (nada de default) |
| SYN-14 | P0 | falha na contagem de comissões (`failNext('employee_financial_records')`) | 500 e nada gravado. Atenção: `failNext` falha só a 1a chamada da tabela, garantir que é a da contagem |
| SYN-15 | P1 | isolamento: org-a `proportional`, org-b `full`, usuário org-a | usa o modo da org-a; OS da org-b intocada |
| SYN-16 | P1 | D2/claw-back: OS `proportional` com comissão pending, estorno remove todas as linhas, org mudou para `full`, novo pagamento | relê a org e vira `full` (caracterização, substitui o espírito de P41-2) |
| SYN-17 | P1 | G: org muda entre criação e pagamento, sem comissão | vale o modo da org no pagamento |
| SYN-18 | P1 | OS legada com `commission_release_mode` divergente e org igual | sem update (idempotência), 200 |
| SYN-19 | P1 | mesmo pagamento com 2 chamadas concorrentes [H] | não testar em F (fake não tem concorrência); coberto por 409 do plano existente. Se desejado, 1 teste DB |
| SYN-20 | P2 | pagar parcela (`installments/[id]/pay`), `generate-commissions`, `receive-extra-payment`: continuam usando o modo gravado na OS, sem ler `organizations` | já coberto por `commissions-release`/`f1-release-events` (seeds `full`); acrescentar 1 asserção por scan estático (ver ST-1) |

### 1.4 Leituras da org e regressão estática (F, `tests/fast/os-history/` ou `tests/static`, usando `tests/support/source-scan.ts`)

| ID | Pri | Cenário | Esperado |
|---|---|---|---|
| ST-1 | P0 | scan de `server/**`: leitura de `organizations.commission_release_mode` só em `organizations/index.put.ts`, `service-orders/index.post.ts`, `process-payment.post.ts`; `service-order-commissions.ts` **não** referencia `organizations` | trava o contrato "motor lê da OS" |
| ST-2 | P0 | `releaseCommissionsInFull` não aparece mais em `server/` nem `app/` | sem leitura; grep em teste estático |
| ST-3 | P1 | catálogo/renderer mantêm `commission.release_mode_changed` (linhas históricas legadas continuam renderizando) mas nenhum `osEvent('commission.release_mode_changed'` existe em `server/` | ver 2.5 (OSH-144) |

### 1.5 Banco (DB, `tests/db/database.test.ts` ou novo; só se o stack estiver disponível)

| ID | Pri | Cenário |
|---|---|---|
| DB-1 | P0 | coluna `organizations.commission_release_mode` existe, NOT NULL, default `'full'` (org criada por `createOrg()` sem campo = `full`) |
| DB-2 | P0 | CHECK rejeita `'x'` e `null` (insert/update) |
| DB-3 | P1 | migração não altera `service_orders`/`employee_financial_records` (contagem por modo antes/depois, se houver seed) |
| DB-4 | P1 | `.neq('commission_release_mode', x)` em SQL real exclui linhas com `NULL`; documentar que a fixture null do fake não reproduz isso (ver falsos verdes FV-2) |

### 1.6 Front, camada mais barata existente

[V] não há padrão de teste de componente Vue em `tests/fast` (nenhum `mount`/`@vue/test-utils` nos arquivos listados). Camada mais barata: teste estático de fonte com `source-scan` (já usado em OSH-144/OSH-154). Evitar E2E novo.

| ID | Pri | Cenário | Esperado (scan de `app/pages/app/settings/company.vue` e `app/components/service-orders/PaymentModal.vue`) |
|---|---|---|---|
| UI-1 | P1 | `company.vue` contém rótulos exatos "Conforme o recebimento" (`proportional`) e "Integral ao gerar o pagamento" (`full`), enum zod `['proportional','full']`, fallback `'full'`, `:disabled="!canUpdate"` no `USelect`, e envia o campo no PUT |
| UI-2 | P1 | `PaymentModal.vue` não contém `USwitch`, `releaseCommissionsInFull`, "Liberar 100% da comissão"; contém `Comissão: {{ commissionModeLabel }}`; corpo do ramo saldo-quitado é `{}` |
| UI-3 | P2 | mapa de rótulos do modal idêntico ao de `company.vue` (evitar divergência de texto) |
| UI-4 | P2 | opcional: exigir que o modal use o modo da org (`/api/organizations`) com fallback ao modo da OS |

Limitação: scan de fonte prova presença de texto, não comportamento (ver FV-6). Se o stakeholder quiser comportamento real, abrir E2E curto fora desta feature; não recomendado (design-review dispensado).

### 1.7 E2E (crítico, mínimo)

E2E-1 P1: no `commission.e2e.ts`, fluxo completo com org `full` (default) e org `proportional` (configurada via helper/API). Ver 3.2 para o ajuste obrigatório. Sem novos E2E de UI.

## 2. Testes EXISTENTES a atualizar

### 2.1 Causa comum A (53 de 57 falhas): fakes sem linha em `organizations`

Causa [V]: o handler agora faz `select organizations.commission_release_mode .single()` (criação de OS e `syncOrderReleaseModeFromOrg`); o fake não tem a linha, `single()` retorna erro e o handler responde 500. Evidência: 19x `expected 500 to be 200`, 9x `Cannot read properties of undefined (reading 'id')` e demais derivados (evento/linha/comissão ausentes porque a requisição abortou), 1x `500 to be 409`.

Correção correta, sem enfraquecer asserções: adicionar ao seed de cada arquivo `organizations: [{ id: 'org-a', commission_release_mode: 'full' }, { id: 'org-b', commission_release_mode: 'full' }]` (modo conforme o comportamento que o teste já esperava: ver coluna abaixo). **Não** criar fallback no handler. Como não há helper compartilhado, recomendo ao test-engineer criar um único helper em `tests/support` (ex.: `seedOrganizations(mode = 'full', ids = ['org-a','org-b'])` retornando as linhas) e usá-lo nos 12 arquivos, em vez de copiar literais. Para testes que esperavam proporcionalidade (comissão = % recebido), seedar `'proportional'`, porque o valor esperado da asserção é a prova do comportamento anterior.

| Arquivo | Testes (falha) | Modo da org a seedar | Observação |
|---|---|---|---|
| `tests/fast/access/phase6a-os-payment-guards.test.ts` (`:29-30` fixtures null) | process-payment orders.pay: role/owner/admin sucesso | `proportional` | só garante 200; trocar `commission_release_mode:null` por `'proportional'` |
| `tests/fast/access/phase6b-os-guards.test.ts` | service-orders POST criar: role/owner/admin sucesso | qualquer (`full`) | só o POST de criação; seed `organizations` org-a |
| `tests/fast/financial/financial-payments.test.ts` | C43 (`E19 / C43`): 40% recebido => R$ 40 de R$ 100 | `proportional` (asserção espera 40, proporcional) | `:93` fixture `null` => `'proportional'`; seed org `proportional`. Não mudar 40 |
| `tests/fast/flows/undo-payment.test.ts` (5 falhas) | F4 desfazer, invariantes, M7 outra org | `proportional` (saldos e comissões previstos eram proporcionais) | M7: seedar org-a e org-b; confirmar que o 404/403 continua sendo o resultado e não um 500 mascarado |
| `tests/fast/os-history/f1-handlers-os.test.ts` (4 falhas) | process-payment OSH-105/107/109/150 | `proportional` | `:48` fixture `null` => `'proportional'`; eventos esperados não incluem `release_mode_changed` |
| `tests/fast/os-history/f1-handlers-review-fixes.test.ts` | A4 plan_created->installment.paid->status_changed; textos/vazamento; release_mode (ver 2.3) | `proportional` | `:36` fixture `null` => `'proportional'` |
| `tests/fast/os-history/f2-handlers.test.ts` | OSH-200 criação | `full` | `orders.created` e `os_form` |
| `tests/fast/os-history/f2-handlers-p0.test.ts` (5 falhas) | criação OSH-200/252/255/256/267, M2, 261-263 | `full` | **atenção FV-3**: testes "resposta idêntica com insert de eventos lançando" precisam continuar provando que falha de evento não muda resposta; com org seedada devem voltar a 200; não relaxar para aceitar 500 |
| `tests/fast/os-history/f3-p0.test.ts` (4 falhas) | POST com appointmentData; `appointment_created:<id>` | `full` | `:40` fixture OS `null` => modo; `failNext` de `appointments` continua só afetando a tabela alvo |
| `tests/fast/service-orders/money-flows.test.ts` (4 falhas) | F2/F3 | `proportional` se os valores forem proporcionais; conferir `expected 1000 to be 1300` / `+0 to be 40/100/300` (consequência de 500 + saldo não movido) | seedar após ler o cálculo esperado no teste |
| `tests/fast/service-orders/service-order-edit.test.ts` | E8 criar OS retorna registro da org do usuário | `full` | `:49` fixture OS `null`; seedar org-a e org-b com modos **diferentes** para provar a OS vir da org do usuário (reforça, não enfraquece) |
| `tests/fast/service-orders/service-order-payments.test.ts` (P1-P28, P35-P44, ~25 falhas) | seed único em `:35-75`: 1 ponto de correção (`organizations` no `createFakeSupabase`) conserta todas, exceto P12 (ver 2.2) | `proportional` (P10 = "1a parcela paga => comissão proporcional 10%"; P9/P18 pagos integralmente funcionam em ambos) | `:54` fixture `null` => `'proportional'` |

Observação: `f1-handlers-outside-os.test.ts:412`, `history-endpoint.test.ts:171`, `f3-visibility-e2e.test.ts:37`, `commissions-release.test.ts:29`, `f1-release-events.test.ts:33` têm `commission_release_mode: null` mas **passam hoje**. Não são regressão; ver FV-1 para troca opcional por valor real (trocar apenas se o test-engineer concluir que não muda nenhuma asserção).

### 2.2 `service-order-payments.test.ts` P12 (`:171-173`)

Causa [V]: `expected null to be 'full'`: o teste envia `releaseCommissionsInFull:true` e espera a OS em `full`; agora o campo é ignorado (D7) e a OS segue o modo da org.
Correção (reescrever, não remover; o objetivo "libera tudo mesmo sem receber" passa a ser consequência da org):
- P12a: org `full`, plano 50% pago, OS sem comissão => comissão 100% e OS `full` (mantém a asserção de valor original do P12).
- P12b: mesmo cenário com `releaseCommissionsInFull:true` e org `proportional` => campo ignorado, OS `proportional`, comissão proporcional (cobre SYN-8). Não manter apenas o P12a.

### 2.3 `f1-handlers-review-fixes.test.ts:184-192` (release_mode_changed)

Causa [V]: o handler não emite mais o evento (D4). A falha `[ 'commission.release_mode_changed' ] to deeply equal []` e `expected [] to deeply equal [...]` vêm daqui e dos testes A4.
Correção: reescrever o teste: com org `full`, OS `proportional`, sem comissão, plano 300 pending (`releaseCommissionsInFull:true` ainda no body, para cobrir D7): `order_()` é `['payment.plan_created']`, nenhum evento `commission.release_mode_changed`, nenhuma chave `commission_release_mode:o1:<RID>` em `service_order_events`; **e** asserir que a OS passou a `full` (prova que a sincronização ocorreu sem evento). Substituir o 2o bloco ("OS já full: nada de novo evento") por "OS já `full` + org `full`: sem evento e sem update em `service_orders`". Importante: sem essa asserção de efeito (OS `full`), o teste viraria "nenhum evento" trivial (FV-4).

### 2.4 `financial-payments.test.ts` P41 (`:483-506`)

Causa [V]: `plan(true)` agora é ignorado; modo depende da org. `commissions()` retorna 0 em vez de 100.
Reescrever, mantendo o espírito "modo fixo após a 1a liberação":
- P41a: org `full`, 10% recebido => comissão 100 e OS `full` (mantém asserções 100/`full`).
- P41b: org `full`, 10% => 100; depois a org vira `proportional`; novo recebimento (via `installments/pay`, sem novo plano) => OS continua `full`, libera restante (modo fixo porque há comissão). Garantir que há linha `commission` antes da mudança da org.
- P41c (caracterização D2): após estorno (`payment.delete`) que zera comissões, com org agora `proportional`, `plan()` relê a org e o modo da OS vira `proportional` (próxima liberação proporcional). Antes era "irreversível"; agora é "reversível se não restar comissão". Registrar o motivo no título. O teste atual `expect(commissions()).toBe(0)` após undo deve ser mantido (verifica o claw-back em `full`? conferir: se linhas `full` pending são removidas, ok; senão ajustar a descrição, nunca o número).
- Atualizar o `describe` ("one-way street (by design)") e o comentário `:484-485`; o rótulo antigo ficou errado.

### 2.5 `f1-static.test.ts` OSH-144 (`todo tipo de pagamento/comissão do catálogo ... é emitido por osEvent()`)

Causa [V]: o tipo `commission.release_mode_changed` continua no catálogo (`events.ts:38`) e no renderer (`render.ts:234`), mas nenhum `osEvent('commission.release_mode_changed'` existe em `server/`; o teste exige emissão para todo tipo (exceto `order.*` e `installment.paid`).
Correção correta (não remover o tipo: há linhas históricas gravadas, o renderer precisa continuar existindo): adicionar uma allowlist nomeada `LEGACY_NOT_EMITTED = ['commission.release_mode_changed']` com comentário (D4) na exceção do teste, e um novo teste que garante o inverso: o tipo está no catálogo, `renderOsEvent` renderiza (título != 'Evento registrado') e **nenhum** handler o emite. `OS_EVENT_KEYS.commissionReleaseMode` (`events.ts:83`) ficou sem uso: se o developer remover, ajustar testes que o citam; senão ST-3 o cobre. Não relaxar a regra geral para os outros tipos.

### 2.6 `tests/e2e/service-orders/commission.e2e.ts:89`

Causa [V]: o fluxo usa `receivePayment(..., {releaseFull:true})` que clica o switch "Liberar 100% da comissão" (`helpers-commission.ts:95,107`, `pages.ts:162`, `helpers-money.ts:67`), removido do modal. O `expect` `commission_release_mode === 'full'` e o texto `Liberada integralmente` (confirmar que ainda existe no detalhe, `detail/Modal.vue`).
Correção:
- Remover `releaseFull` de `receivePayment` e os locators `releaseFullSwitch`/`releaseFull` (código morto que falharia se usado).
- OS-I-03 (o teste de `:80-90`): garantir antes do teste que a org do `shop` tem `full` (default de migração é `full`: ok, mas tornar explícito via helper/API para não depender do default) e criar a OS **depois**; asserir comissão 100% e modo `full`.
- OS-I-02 (`:38`, "proportional release", e `detail-quote.e2e.ts:83`, "proportional to what was received"): hoje assumem o default `proportional`; com a org nova em `full` passam a **falhar em tempo de execução** (não aparecem no fast). Configurar a org do shop como `proportional` antes de criar a OS nesses testes (via PUT `/api/organizations` ou update direto no helper do `shop`). Verificar também `tests/e2e/money-flows.e2e.ts` e outros e2e que recebem parcial e conferem comissão.
- Adicionar assert "modal sem switch": `expect(pay.dialog.getByRole('switch', {name:/comiss/i})).toHaveCount(0)` e texto `Comissão: Integral ao gerar o pagamento`.

## 3. Falsos verdes (alertas)

- FV-1 Fixtures `commission_release_mode: null` não existem no banco (NOT NULL + CHECK). Com `null`, o fake `neq` faz `null !== 'full'` = true e atualiza; em SQL real `NULL <> 'full'` é NULL e **não** atualizaria (DB-4). Usar `'proportional'|'full'` em todo seed novo e trocar os `null` dos arquivos que já são tocados (R-T1). Nos que passam hoje, trocar só se asserções não mudarem.
- FV-2 O fake não aplica `.neq` como o Postgres para `NULL` e não simula concorrência; D3 só se prova pela forma do update (filtros em `fake.writes`) + 1 teste DB opcional.
- FV-3 Corrigir 500 -> 200 "adicionando org" não basta em testes de falha de histórico (f2-handlers-p0 M2, 261-263, f1 OSH-150): confirmar que continuam provando "histórico nunca muda a resposta" (resposta e estado iguais ao caso sem falha), e que `failNext` não está consumindo a falha na leitura de `organizations`/contagem (primeira chamada da tabela) em vez da de eventos.
- FV-4 "Sem evento" é trivialmente verde se a requisição falhou. Todo teste "sem evento `release_mode_changed`" deve também asserir status 200 e o efeito (OS mudou de modo / comissão liberada).
- FV-5 SYN-9 (falha de validação não grava modo): só vale se a org tiver modo **diferente** da OS no seed; senão o "não gravou" é verde por igualdade. Idem SYN-3/4 (org diferente da OS).
- FV-6 Testes estáticos de UI (UI-1/2) provam texto, não renderização/`disabled` efetivo; registrar como cobertura limitada. Não declarar "UI testada".
- FV-7 Testes que asserem apenas `commission_release_mode` sem asserir valor da comissão não provam o motor; sempre asserir o valor liberado (100 vs 10).
- FV-8 `recordAudit` não lança e silencia erros: asserir o contexto de auditoria (before/after) e que **não** é chamado quando o valor não muda; "não lançou" não é prova (R-5). Confirmar [H] que `/api/organizations` está coberto pelo middleware de auditoria (teste de plugin, `tests/fast/audit`).
- FV-9 E2E: org default `full` muda o comportamento de testes proporcionais que não aparecem no fast (2.6); rodar o E2E de comissões completo antes de declarar verde. Se o stack E2E não estiver disponível, reportar como não executado.
- FV-10 Remover o `releaseFull` dos helpers sem ajustar chamadores quebra silenciosamente em TypeScript só em runtime de Playwright; fazer grep por `releaseFull`/`releaseFullSwitch` em `tests/e2e`.

## 4. Ordem sugerida para o test-engineer

1. Helper `seedOrganizations` em `tests/support` + aplicar nos 12 arquivos fast (seção 2.1) e rodar `vitest run --project fast` até restarem só P12, P41, f1 `:184`, OSH-144 (reescritas 2.2-2.5).
2. Reescritas P12/P41/f1/OSH-144.
3. Novos: ORG-*, CRT-*, SYN-*, ST-*, UI-1/2.
4. DB-* e E2E (2.6) se o stack estiver disponível; reportar não executado caso contrário.
5. `test-reviewer`: checar FV-1..FV-10.
