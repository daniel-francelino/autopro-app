# Comissões PR-7, PR-4 e PR-5: cenários de teste (test-designer)

- Data: 2026-11-15. Só desenho; nenhum teste implementado, nenhum código de produção alterado, sem commit.
- Ordem de execução: **PR-7, depois PR-4, depois PR-5** (PR-4 depende do filtro de soft-delete da PR-7; PR-5 depende do fluxo estornar da PR-4).
- Fontes: `docs/engineering/comissoes-plano-implementacao.md` (4.1, 4.8, 4.9, 7, 7.1), `docs/product/comissoes-priorizacao.md` (US-01 e complemento, US-11, US-12, P1-6, P1-7), `docs/financial/audits/comissoes/desenho-estorno-pagamento.md`, `docs/testing/comissoes-pr0-verificacao.md`, `docs/testing/comissoes-cenarios-pr1-pr2.md` (formato), testes existentes.
- Camada: **fast** (Vitest, fake Supabase com `failNext`/`affected`/`concurrently`/`writeOrder`; handlers reais). Sem E2E/navegador, sem migration.
- Legenda: **[V]** verificado em arquivo lido; **[H]** hipótese; **[I]** não verificado; **[ABERTO]** decisão pendente (seção 5). Prioridade P0 (bloqueia a PR), P1 (aceitação), P2 (defesa). R = deve falhar hoje pelo motivo funcional indicado; G = já passa e deve continuar passando.
- Seed base: o de `pr0-characterization.test.ts` / `pr1-pay-individual.test.ts` (`cm1`=100 pending, `cm2`=40, `bn1`=25 bonus, `cm-paid`=60 paid com `financial_transaction_id:'ftc'`, `cm-b` org-b, conta `acc-a` saldo 1000, despesa `ftc` 60 e extrato `sc` 60 expense 1060 para 1000).
- Nomes de funcionários omitidos.

## 0. Fatos verificados que sustentam os cenários

- [V] `server/api/reports/commissions.get.ts:68-73` lê `employee_financial_records` sem `deleted_at is null` (só `service_orders` e `employees` têm `nullColumns`). Idem `export-commissions.post.ts:74-78` [V].
- [V] KPI soma só `record_type==='commission'` (linhas 151-158) sem arredondamento; `charts.byEmployee` soma **todos** os `normalizedRecords` (inclui bônus quando recordType = todos) e joga tudo que não é `paid` em `pending` (inclui `cancelled`) (linhas 171-181). Divergência de gráfico e KPI existe mesmo sem soft delete.
- [V] Filtro de forma de pagamento: o front (`CommissionsFilters.vue:78`) envia `no_payment_method`; o servidor compara com `'no_payment'` (`commissions.get.ts:128`; `export-commissions.post.ts:132`). Opções atuais: cash, pix, credit_card, debit_card, bank_transfer, no_payment_method; faltam boleto e cheque. Outros relatórios usam os valores `check` e `boleto` (`DebtorsFilters.vue:40-41`, `SalesItemsFilters.vue:59-60`) [V]; que esses sejam os valores gravados em `service_orders.payment_method` é [H] (um teste em `history-endpoint.test.ts:210` usa `'boleto'`).
- [V] Mesmo defeito do `no_payment_method` em `EmployeesFilters.vue:92` e `server/utils/employee-report.ts:180` (relatório de funcionários): **fora do escopo**, só registrar.
- [V] `DELETE /api/reports/commissions/:id` hoje: lê sem `deleted_at`, hard delete, evento `commission.removed` só se `service_order_id` e `record_type==='commission'`, `recordAudit` com `before` (`[id].delete.ts`).
- [V] Lote de pagamento já tem contrato `results[]` com `status` em `paid|failed|critical|ineligible`, `code`, `message`, contadores `paidCount/failedCount/criticalCount/ineligibleCount`, 200 mesmo com falhas, máximo 200 ids, ids deduplicados (`pay-commissions-bulk.post.ts:24-25,105-110,299-343`). O contrato de exclusão em lote espelha esse.
- [V] `payment.delete.ts:48-62` bloqueia com 409 se há comissão `paid` na OS, **sem** `deleted_at` (confirmado por auditoria também em parcela e `service-order-receipt-reversal.ts`; [I] por mim, só o de payment.delete foi lido).
- [V] `cancel.post.ts:122-159` e `[id].delete.ts:68-104` selecionam comissões da OS sem `deleted_at`, revertem extrato da despesa e apagam fisicamente.
- [V] Existe `ftc`/`cm-paid` na OS `o1` do seed base de `financial-payments.test.ts` (KF-40 usa `cm-paid` e `o1`; E19 filtra `cm-paid` da OS `o1`). Portanto **todo teste existente que cancela `o1` com seed base vai receber 409 após a PR-5** (ver P5-08).
- [I] Não verificado: leitores de `employee_financial_records` em `service-order-commissions.ts` (6 leituras), `[id].get.ts` do detalhe (`relatedCommissions`, [V] por PR-0 que não filtra), `employee-commission-report.ts`, `employee-report.ts`, `installments/[installmentId].delete.ts` e `service-order-receipt-reversal.ts` (apenas pela auditoria), `failNext` com `op:'select'`.

---

## 1. PR-7: relatório coerente (US-12 + filtro de soft-delete)

Arquivos de teste: ampliar `tests/fast/reports/reports-consistency.test.ts` (descreve R21-R28, helper `get('commissions', query)`; seed com `r1..r5`) e novo `tests/fast/reports/commissions-report-us12.test.ts` para o resto. Os seeds precisam de `deleted_at` nas linhas de `employee_financial_records` (hoje o seed não define a coluna: `undefined`/`null` devem ser tratados como ativo).

| ID | Pri | Pré-condição | Ação | Esperado | Teste existente alterado | R/G |
|---|---|---|---|---|---|---|
| P7-01 | P0 | OS A com comissão paga `r1` (100) e outra `rX` pending 50 com `deleted_at` preenchido | `get('commissions')` | `items` sem `rX`; `summary.total/pending/count` sem 50; `charts.byEmployee` e `statusDistribution` sem 50 | Nenhum (R21-R28 devem permanecer G com seed sem deleted) | R |
| P7-02 | P0 | OS A: registro pago excluído (`deleted_at` e `deletion_source='employee_financial_records.paid_reversal'`, 100) + comissão regerada pending 100 | `get('commissions')` | total da OS = 100 (só a regerada), não 200; `paid` = 0; count 1 | Nenhum | R |
| P7-03 | P0 | bônus ativo 25 e bônus excluído 500 (`deleted_at`), mesma janela | `recordType='bonus'` e `recordType=all` | bônus excluído não aparece em items, nem no gráfico, nem em totais. Cenário da diferença de R$ 500,00 de produção | Nenhum | R |
| P7-04 | P0 | seed sem excluídos, com comissões pago/pendente/cancelado e bônus | `get('commissions', {recordType:'all'})` | **soma de `charts.byEmployee[].total` == `summary.total`**, soma `.paid` == `summary.paid`, soma `.pending` == `summary.pending` (comparação exata `toBe`). **[ABERTO D-1, D-2]** (bônus no gráfico quando "Todos"; destino de `cancelled`) | R22/R23 (R23 usa `recordType:'commission'`) ficam como estão; este é novo | R (hoje o gráfico inclui bônus e põe cancelado em pending) |
| P7-05 | P1 | valores 0.1, 0.2, 33.335, 10.005 e 0.1+0.2 em registros | `get('commissions')` | `summary.total/paid/pending` e cada valor do gráfico com no máximo 2 casas decimais, arredondamento meia-acima consistente (mesmo helper para KPI e gráfico); `0.1+0.2` = `0.3` exato; gráfico == KPI exato. Arredondamento por soma final (não por parcela): **[ABERTO D-3]** | Nenhum | R |
| P7-06 | P0 | OS X com `payment_method` `null`, OS Y com `''`, OS Z `pix`, cada uma com comissão | `paymentMethods=['no_payment_method']` (valor que o front envia) | retorna X e Y, não Z. `summary` coerente. Fixar também `paymentMethods=['no_payment']` **[ABERTO D-4]** (aceitar os dois como alias ou só um) | Nenhum | R |
| P7-07 | P1 | idem | `paymentMethods=['pix']` | só Z (guarda: filtro por método real intacto); `['pix','no_payment_method']` retorna Z, X, Y | Nenhum | G |
| P7-08 | P1 | OS com `payment_method` `boleto` e `check` | `paymentMethods=['boleto']`; `['check']`; `['boleto','check']` | filtra só os respectivos. Valores `boleto` e `check` confirmados contra os valores reais de `service_orders.payment_method` [H] | Nenhum | G se o servidor já compara string; R só no teste estático (P7-10) |
| P7-09 | P0 | mesmas OS X, Y, Z e uma excluída | `export-commissions.post.ts` (csv) com os mesmos filtros e com `paymentMethods=['no_payment_method']` | exportação aplica o mesmo filtro de `deleted_at` e o mesmo "Sem pagamento" da tela; linhas excluídas ausentes; totais batem com a tela. Usar o mesmo seed (consistência tela x exportação) | Nenhum | R |
| P7-10 | P1 | arquivos | Teste estático (`tests/static`, `source-scan`): todo `value` de `paymentMethodOptions` em `CommissionsFilters.vue` é aceito pelo servidor; opções incluem `boleto` e `check` com rótulos "Boleto" e "Cheque" | Contrato front-back por varredura (sem navegador) | Nenhum | R |
| P7-11 | P1 | detalhe `reports/commissions/[id].get.ts`: OS com comissão ativa `rA` e excluída `rX` do mesmo funcionário | GET detalhe de `rA` | `relatedCommissions`, breakdown e soma ignoram `rX` ([V] leitura sem filtro; comportamento [I] de que isso gera erro visível) | Nenhum | R |
| P7-12 | P2 | seed sem excluídos | rodar R21-R28 e R1-R14 inteiros | regressão: nada mudou (`pnpm test` fast verde) | Nenhum | G |
| P7-13 | P2 | org-b com registro excluído e ativo | `get` como org-a | nada de org-b | Nenhum | G |
| P7-14 | P2 | nota | `KF-32` (pendente de OS excluída) fica `it.fails` como está | Garantir que o filtro novo não o faça "passar sem querer" | `reports-consistency` KF-32 inalterado | G |

Total PR-7: **14** cenários.

---

## 2. PR-4: exclusão de registro pago com estorno (US-01), sem migration

### 2.1 Mecanismo sob teste (proposta do auditor, `desenho-estorno-pagamento.md` seção 2.3)

Ordem do DELETE de registro `paid`: (E0) permissão e leitura com `deleted_at is null`; (E1) 400 sem motivo; (E2) **reivindicação condicional**: `update set deleted_at, deleted_by, deletion_reason, deletion_source='employee_financial_records.paid_reversal.in_progress' where id, organization_id, deleted_at is null` com 1 linha, senão **409**; (E3) localizar despesa (`financial_transactions` por `financial_transaction_id`, org, `deleted_at is null`), ausente = órfã; (E4) ler extratos; (E5) crédito no saldo por delta; (E6) inserir linha de estorno; (E7) soft delete da despesa; (E8) finalizar `deletion_source='employee_financial_records.paid_reversal'` (órfã: `...paid_delete_no_expense`) onde `deletion_source` ainda é `...in_progress`; (E9) evento e auditoria. Pendente: comportamento atual (hard delete, sem motivo; Q-C).

Linha de estorno (proposta): `transaction_type='income'`, `amount` positivo = efeito da original, `financial_transaction_id` = despesa original, descrição `Estorno: ...`, `previous_balance`/`balance_after` realmente aplicados. A linha original permanece.

### 2.2 Arquivos de teste

Novos: `tests/fast/commissions/pr4-delete-reversal.test.ts` (individual), `pr4-delete-bulk.test.ts` (lote), `pr4-delete-blockers.test.ts` (bloqueios e leitores). Seed e helpers como no `pr1-pay-individual.test.ts`. Alterados: `f1-handlers-outside-os.test.ts` (OSH-125), `financial-payments.test.ts` (KF-44), `pr0-characterization.test.ts` (CHAR-20, CHAR-22).

### 2.3 DELETE individual (`reports/commissions/[id].delete.ts`)

| ID | Pri | Pré-condição | Ação | Esperado | Teste existente alterado | R/G |
|---|---|---|---|---|---|---|
| P4-01 | P0 | `cm-paid` (paid) com despesa e extrato | DELETE sem body; com `reason:''`; `reason:'   '`; reason não string | 400 em todos; `fake.writes` vazio; registro, despesa, saldo (1000), extrato intactos | Nenhum | R (hoje 200 e apaga) |
| P4-02 | P0 | `cm1` pending | DELETE sem motivo | 200 como hoje, hard delete (`op:'delete'`), sem write em bank/financial; motivo enviado é ignorado ou aceito sem erro **[ABERTO D-5]** | `KF-44` segundo teste e `f1 OSH-125` "origem declarada" (pendente) seguem como estão | G |
| P4-03 | P0 | `cm-paid` com despesa `ftc` e extrato `sc` | DELETE com `reason:'Pagamento em duplicidade'` | 200; registro **continua na tabela**, `status` `paid`, `deleted_at` ISO, `deleted_by`=e-mail do ator, `deletion_reason`=motivo, `deletion_source='employee_financial_records.paid_reversal'`; despesa `ftc` com `deleted_at`; extrato original `sc` intacto (amount 60, expense, mesmos saldos); **nova** linha `income` amount **+60**, `financial_transaction_id:'ftc'`, `previous_balance:1000`, `balance_after:1060`, descrição prefixada "Estorno"; saldo 1060; I10 (`expectI10`) | Substitui **CHAR-20** (hoje afirma hard delete e órfãos) | R |
| P4-04 | P0 | idem | `writeOrder(fake,[...])` | 1º write: update em `employee_financial_records` com filtros `id`, `organization_id`, `deleted_at` nulo e `deletion_source` `.in_progress`, `affected===1`; depois crédito em `bank_accounts` (filtros `id`+`organization_id`); depois insert do estorno; depois soft delete da despesa; por último update de finalização filtrando `deletion_source` `.in_progress` | Nenhum | R |
| P4-05 | P1 | `it.each` record_type com despesa e extrato: `commission`, `bonus`, `advance`, `salary`, `discount` (valores reais do CHECK) | DELETE com motivo | todos estornam igual a P4-03 | Nenhum | R |
| P4-06 | P0 | paid **sem** `financial_transaction_id` (órfã) | DELETE com motivo | 200; soft delete com motivo, `deletion_source='employee_financial_records.paid_delete_no_expense'`; **zero** writes em `bank_accounts`, `bank_account_statements`, `financial_transactions`; saldo 1000; resposta/auditoria registram que não havia despesa | Reescreve **OSH-125** (seed `rec(REC1,{status:'paid',amount:80})` já é órfã; ver P4-18) | R |
| P4-07 | P1 | paid com `financial_transaction_id` apontando despesa inexistente; e outra já com `deleted_at` | DELETE com motivo | tratadas como órfã (sem outro critério, conforme US-01); saldo inalterado. **[ABERTO D-6]** (se a despesa foi excluída pela tela Financeiro com extrato ainda ativo, estornar o extrato?) Enquanto aberto: teste da regra textual da US-01 | Nenhum | R |
| P4-08 | P0 | `cm-paid` | `it.each` falha por etapa: (a) E2 claim, (b) E3 leitura da despesa, (c) E4 leitura de extrato, (d) E5 update de saldo, (e) E6 insert do estorno, (f) E7 soft delete da despesa (`failNext(tabela,'boom',{op})`) | 500; registro restaurado (`deleted_at`, `deleted_by`, `deletion_reason`, `deletion_source` nulos; `status` `paid`; a restauração filtra `deletion_source` `.in_progress`); saldo 1000; nenhuma linha de estorno remanescente; despesa sem `deleted_at`; extrato original intacto; zero evento `commission.removed`; I10. Para (a) nada foi escrito | Nenhum | R |
| P4-09 | P0 | `cm-paid` | Falha em E8 (finalização) | **não desfaz** (dinheiro já estornado): saldo 1060, estorno existe, despesa excluída; registro permanece com `deletion_source` `.in_progress` (pesquisável); resposta de falha crítica e `console.error` com id do registro, despesa, conta, valor, passo; sem retry | Nenhum | R |
| P4-10 | P0 | `cm-paid` | Falha do desfazer: (a) E6 falha e o débito de volta (`skip:1`) falha; (b) E7 falha e apagar o estorno falha; (c) E5 ok e restauração do registro (E2) falha | falha **crítica**: resposta distinguível (mensagem de possível inconsistência), log com `record_id`, despesa, conta, valor e passo; **nenhuma nova tentativa** (conta exata de writes); estado documentado em cada caso | Nenhum | R. Forma da resposta crítica no individual **[ABERTO D-7]** |
| P4-11 | P0 | `cm-paid`; injeção (técnica CHAR-06: embrulhar `fake.client.from`) de um débito externo de 30 no saldo após E5, depois falha de E6 | DELETE | o desfazer subtrai exatamente 60 do saldo **atual**; débito externo preservado; **nunca** regrava saldo absoluto. Asserção por delta, igual a PAY-04 | Nenhum | R |
| P4-12 | P0 | `cm-paid` | `concurrently(del, del)`; variante com 3 | exatamente um 200 e os demais **409**; 1 estorno, 1 linha income, 1 soft delete da despesa, saldo 1060, I10; apenas um evento `commission.removed` | **CHAR-21** continua válido só para pendente (`cm1`, hard delete, [200,200]); renomear para deixar claro; este é novo para pago | R |
| P4-13 | P1 | `cm-paid` já excluído (soft) | DELETE sequencial | 404 (leitura com `deleted_at is null`); zero writes. Seed com registro soft-deleted | Nenhum | R (hoje acharia e faria hard delete) |
| P4-14 | P0 | `cm-b` pago org-b com despesa e conta de org-b; usuário org-a | DELETE | 404; `fake.writes` vazio; saldo e despesa de org-b intactos. Variante: seed de org-a, e **todo write** do fluxo feliz (P4-03) filtra/inclui `organization_id='org-a'`: claim, restauração, finalização, update de saldo (`id`+`organization_id`), insert do estorno, soft delete da despesa | Estende "from another organization → 404" (`financial-payments.test.ts` ~606) com assert de writes vazios | R (variante); G (404) |
| P4-15 | P1 | usuário sem `financial.delete` (só `financial.update`) | DELETE paid | 403; zero writes. Permissão igual à atual (sem permissão nova) | Reforça `phase5b-bank-commission-guards.test.ts:48` (já cobre guard) | G |
| P4-16 | P1 | `cm-paid` com OS `o1` (harness f1, `events()`) | DELETE com motivo | 1 evento `commission.removed`, `entity_id`=id, chave `commission_removed:<id>`, payload `was_paid:true` e **o motivo do usuário**; sem id cru. Forma do payload (campo novo `deletion_reason` vs `reason`) **[ABERTO D-8]**. Bônus ou sem OS: zero evento. `recordAudit` com `before` e dados do estorno | Estende OSH-125 (ver P4-18) | R |
| P4-17 | P2 | paid com despesa que tem **2** linhas de extrato | DELETE | uma linha de estorno por linha original, crédito pelo total, I10 (E4 diz "linha(s)") | Nenhum | R |
| P4-18 | P0 | **Reescrita do OSH-125** (`f1-handlers-outside-os.test.ts` ~153) | (a) paid com body `{reason}`: 200, a linha **permanece** com `deleted_at` (a asserção `toHaveLength(0)` da linha 159 muda), evento com `was_paid:true`, `reason` conforme D-8, `src` inalterado; (b) paid sem motivo: 400 e zero evento; (c) os testes "origem declarada" e "comissão sem OS, 404" (pendentes) ficam inalterados; "comissão sem OS" pago com motivo: 200 sem evento | Altera OSH-125 só nesses pontos | R |
| P4-19 | P0 | **Reescrita do KF-44** (`financial-payments.test.ts` ~596) | trocar `it.fails 409` por: (a) pago sem motivo 400 e registro intacto; (b) pago com motivo 200, soft delete, saldo restaurado, despesa excluída; o teste "pending commission can be deleted; other org 404" **não muda**. Atualizar `known-failures.md` (fechar KF-44 por US-01, não por 409) e o baseline estático se contar `it.fails` | Altera KF-44 | R |
| P4-20 | P2 | pago com estorno já existente (linha income "Estorno" com mesmo `financial_transaction_id`), registro ainda ativo | DELETE com motivo | não credita de novo (idempotência de E4). Alcance real é [H]; manter só se o desenho do developer mantiver a verificação | Nenhum | R |
| P4-21 | P2 | pending | DELETE com leitura simulando que virou `paid` entre a leitura e o delete (injeção) | exclusão do pendente é condicional (`status=pending`); 0 linhas = 409, nunca hard delete de pago. **[ABERTO D-9]** (fora da decisão atual) | Nenhum | R |

### 2.4 Bloqueios e leitores que passam a ignorar registro excluído

| ID | Pri | Pré-condição | Ação | Esperado | Teste existente alterado | R/G |
|---|---|---|---|---|---|---|
| P4-22 | P0 | OS com pagamento, 1 comissão `paid` **com** `deleted_at` (estornada) | `service-orders/[id]/payment.delete.ts` | **não** devolve 409 por essa comissão; segue o fluxo | Nenhum | R |
| P4-23 | P0 | idem, outra comissão paga ativa | `payment.delete` | 409 mantido (guarda) | teste existente do 409 de payment.delete (localizar) fica G | G |
| P4-24 | P0 | idem para exclusão de parcela (`installments/[installmentId].delete.ts`) e `server/utils/service-order-receipt-reversal.ts` (teste unitário do helper) | excluída ignorada, ativa bloqueia | R/G como acima. Leitura dessas rotas só pela auditoria [I]; o test-engineer confirma o ponto exato | Nenhum | R |
| P4-25 | P0 | OS com comissão paga excluída (soft) e nova pendente regerada; geração/liberação/recálculo (`service-order-commissions.ts`, harness CHAR de recálculo com `vi.doMock` do plano) | `generate-commissions` e `releaseServiceOrderCommissions` | criam a pendente sem serem bloqueados pelo excluído; o excluído **nunca** é atualizado nem apagado (`fake.writes` sem escrita na linha dele); repetir a geração não duplica (E19) | Nenhum | R se o leitor ignora `deleted_at` hoje é [I]; confirmar na Fase T0 |
| P4-26 | P1 | leitores de relatório: `employee-commission-report.ts:183`, `employee-report.ts:148`, relatório do funcionário | excluídos fora dos totais | [I] ainda não lido; mover para P7 se o conserto for um `.is('deleted_at', null)` simples | Nenhum | R [I] |

### 2.5 Exclusão em lote (endpoint novo)

Contrato proposto na seção 4. Todos os cenários usam o endpoint **`POST /api/reports/commissions/bulk-delete`** (nome compatível com o que o CHAR-22 procura: `bulk-delete.post.ts`).

| ID | Pri | Pré-condição | Ação | Esperado | Teste existente alterado | R/G |
|---|---|---|---|---|---|---|
| P4-30 | P0 | `cm1`, `cm2` pendentes, `cm-paid`, órfã paga, `bn1` | `registroIds` todos, `reason` único | 200; `results[]` na ordem de entrada, 1 por id, `status:'deleted'`; `deletedCount:5`, `failedCount:0`, `criticalCount:0`; pendentes hard delete; pagos com despesa estornados; órfã `no_expense`; todos os soft-deleted com **o mesmo** `deletion_reason`, `deleted_by`; saldo = 1000 + 60; I10 | Substitui **CHAR-22** (afirmava inexistência do endpoint e `Promise.all` na página) | R |
| P4-31 | P0 | seleção com ao menos um pago | `reason` ausente/vazio/espaços | 400 e **zero writes** (validação antes de qualquer escrita, lendo antes) | Nenhum | R |
| P4-32 | P1 | só pendentes | sem `reason` | 200 (Q-C: motivo só para pago). **[ABERTO D-5]** | Nenhum | R |
| P4-33 | P1 | validação do corpo | `registroIds` ausente, vazio, não array; 201 ids | 400 (mesmos limites do lote de pagamento: não vazio, máximo 200); ids duplicados deduplicados (1 resultado, 1 estorno) | Nenhum | R |
| P4-34 | P0 | `cm-paid`, `cm-b` (org-b), `nao-existe` | lote | `cm-paid` deleted; `cm-b` e `nao-existe` `failed` `NOT_FOUND` (mesma mensagem, sem vazar org); org-b sem writes; resposta 200 | Nenhum | R |
| P4-35 | P0 | 3 pagos na mesma conta | falha de etapa só no 2º (`failNext` com `skip`) | 2º `failed` `STEP_FAILED`, restaurado (nada pela metade); 1º e 3º `deleted`; saldo = 1000 + soma dos que passaram; I10; HTTP 200 | Nenhum | R |
| P4-36 | P0 | idem | desfazer do 2º falha | 2º `critical` `REVERSAL_FAILED` com log e sem retry; `criticalCount:1`; demais seguem | Nenhum | R |
| P4-37 | P0 | idem | `concurrently(bulk([A,B]), bulk([B,C]))` e `concurrently(bulk([A]), del(A))` | cada id estornado **uma vez**; o perdedor aparece `failed` `ALREADY_DELETED` (ou 409 no individual); saldo credita cada valor uma vez; I10 | Nenhum | R |
| P4-38 | P1 | usuário só com `financial.update` | lote | 403, zero writes (permissão `financial.delete` como na exclusão atual) | Nenhum | R |
| P4-39 | P1 | OS com 2 comissões e `x-origin` | lote (harness f1) | 1 `commission.removed` por comissão com OS, chave por registro, mesmo `correlation_id` (como OSH-123/124 do pagamento); `recordAudit` com ids e contadores, ação **[ABERTO D-10]** | Nenhum | R |
| P4-40 | P1 | todo `record_type` (`advance`, `salary`, `discount`) | lote | aceitos (sem `ineligible`, a US-01 vale para todo registro pago) | Nenhum | R |
| P4-41 | P2 | estático | `commissions.vue` chama o novo endpoint e coleta motivo; o `Promise.all` de DELETEs some. **[ABERTO D-11]** (PR-4 ou PR-11/US-15) | só entra se D-11 disser PR-4 | **CHAR-22** | R |

Total PR-4: **38** cenários (P4-01..P4-21 = 21; P4-22..P4-26 = 5; P4-30..P4-41 = 12; P4-27 a P4-29 não usados).

---

## 3. PR-5: cancelar ou excluir OS com comissão paga (US-11)

Arquivos: novo `tests/fast/commissions/pr5-os-paid-commission-block.test.ts`; alterados `financial-payments.test.ts` (KF-40 e testes de cancelar com seed base) e `pr0-characterization.test.ts` (CHAR-30). Handlers: `service-orders/[id]/cancel.post.ts`, `service-orders/[id].delete.ts`. Seed: `o1` com `cm-paid` (paid, `ftc`, `sc`), mais `cm1`, `cm2` pendentes.

| ID | Pri | Pré-condição | Ação | Esperado | Teste existente alterado | R/G |
|---|---|---|---|---|---|---|
| P5-01 | P0 | `o1` com comissão paga ativa | cancelar | **409** (como payment.delete), mensagem com quantidade e total pago e a orientação de estornar a comissão antes; **zero writes** (OS não vira `cancelled`, `cm-paid`, `cm1`, `cm2` intactos, despesa, extrato, saldo 1000, parcelas) e zero evento `commission.removed`/status | Substitui **CHAR-30** (hoje 200 e estorna) e transforma **KF-40** (remove `it.fails`; acrescentar `expect(status).toBe(409)`; as asserções existentes `rec('cm-paid')` e `balance()===1000` ficam) | R |
| P5-02 | P0 | idem | excluir OS (`[id].delete.ts`) | 409, zero writes (OS não excluída, comissões e despesa intactas, saldo) | Novo; **antes**: caracterização do comportamento atual (G: apaga e estorna), pois PR-0 não cobriu o DELETE da OS | R |
| P5-03 | P0 | `o1` só com comissões pendentes (remover `cm-paid`) | cancelar e excluir | continua como hoje: 200, pendentes removidas, `deleted.commissions` > 0, histórico e auditoria iguais | Testes existentes de cancelar (`financial-payments.test.ts` ~380-393 e ~590) devem seguir verdes **com seed sem `cm-paid`** (ver P5-08) | G |
| P5-04 | P0 | `cm-paid` estornada via US-01 (soft delete), pendentes restantes | cancelar e excluir | 200; **não** reverte o dinheiro de novo: saldo permanece o do estorno (1060), nenhuma nova linha de extrato/crédito, despesa estornada não é tocada; comissão soft-deleted não é apagada fisicamente nem editada (`fake.writes` sem escrita nela). Reproduz "estornar e depois cancelar funciona" (depende da PR-4) | Nenhum | R (hoje a seleção sem `deleted_at` pega a excluída e reverte o extrato duas vezes: risco de **crédito duplo**) |
| P5-05 | P0 | fluxo ponta a ponta no fake: pago, `DELETE` com motivo (PR-4), depois cancelar | seqüência | 200 nos dois; saldo final 1060; I10 | Nenhum | R |
| P5-06 | P0 | `o1` com comissão paga de **bônus** (`record_type='bonus'`) e `advance` paga vinculadas à OS | cancelar | só `record_type='commission'` bloqueia (o handler só trata comissão): **[ABERTO D-12]** se devem bloquear. Teste fixa a regra decidida (por omissão: igual a payment.delete, só `commission`) | Nenhum | G |
| P5-07 | P0 | `cm-b` pago em OS de org-b, OS de org-a sem pagas | cancelar OS de org-a | 200 (o bloqueio filtra `organization_id`; outra org não bloqueia); e OS de org-b chamada por org-a: 404 | Nenhum | G |
| P5-08 | P0 | revisão dos testes existentes | listar e ajustar todo teste que cancela ou exclui `o1` com o seed base contendo `cm-paid`: `financial-payments.test.ts` (~380-393 "cancelar duas vezes", ~590 auditoria) e outros em `tests/fast/service-orders` e `os-history` [I: grep a confirmar] | ou remover `cm-paid` do seed desses testes ou esperar 409; documentar na PR cada alteração e que nenhuma asserção foi enfraquecida | Altera os que forem achados | R até ajustar |
| P5-09 | P1 | `o1` com paga + pendentes | cancelar (409) e depois tentar de novo | idempotente: 409 de novo, nenhuma mudança | Nenhum | R |
| P5-10 | P1 | OS sem nenhuma comissão | cancelar e excluir | iguais a hoje | Nenhum | G |
| P5-11 | P1 | evento e auditoria | no 409 | nenhum `status_changed`/`commission.removed`/audit de cancelamento gravado | Nenhum | R |
| P5-12 | P2 | consistência de mensagem | 409 de cancelar e de excluir usam a mesma redação base de `payment.delete.ts:58-61` ou texto próprio amigável **[ABERTO D-13]** | Nenhum | R |

Total PR-5: **12** cenários.

---

## 4. Contrato proposto do endpoint de exclusão em lote (proposta; itens com [ABERTO] dependem de decisão)

`POST /api/reports/commissions/bulk-delete` (arquivo `server/api/reports/commissions/bulk-delete.post.ts`; nome já esperado pelo CHAR-22).

- **Permissão:** `financial.delete` (igual à exclusão atual). **Organização:** `resolveOrganizationId`; toda leitura e escrita filtra `organization_id`.
- **Request:** `{ registroIds: string[], reason?: string }`. `registroIds` não vazio, máximo 200, ids normalizados e deduplicados preservando ordem (mesmas funções do lote de pagamento). `reason` é string aparada; **obrigatória se a seleção contém ao menos um registro `paid`** (validado numa leitura prévia, antes de qualquer escrita; 400 sem writes). **[ABERTO D-5]** alternativa: sempre obrigatória no lote.
- **Resposta:** HTTP 200 sempre que o corpo é válido, mesmo com falhas por item (como o lote de pagamento):

```
{ data: {
    deletedCount, failedCount, criticalCount,
    results: [ { id, status: 'deleted'|'failed'|'critical',
                 code: null | 'NOT_FOUND'|'ALREADY_DELETED'|'STEP_FAILED'|'REVERSAL_FAILED',
                 message: null | string,
                 reversal: 'reversed'|'no_expense'|'not_paid'   // só em deleted
               } ] } }
```

  - Um item por id deduplicado, na ordem de entrada. `ineligible` **não existe** aqui (a US-01 vale para todo `record_type`).
  - `deleted` + `reversal: 'reversed'` (pago com despesa estornada), `'no_expense'` (órfã), `'not_paid'` (pendente, hard delete).
  - `failed`: não encontrado ou de outra org (`NOT_FOUND`, mesma mensagem), perdeu a corrida (`ALREADY_DELETED`), erro de etapa já desfeito (`STEP_FAILED`, registro restaurado).
  - `critical`: o desfazer falhou ou a finalização E8 falhou; log com `record_id`, despesa, conta, valor e passo; sem retry.
- **Por item:** executa E0-E9 isoladamente (falha de um não interrompe os outros).
- **Efeitos colaterais:** um evento `commission.removed` por comissão com OS (mesmo `correlation_id` do lote, chave por registro); `recordAudit` com ids e contadores [ABERTO D-10]; campo `reason` gravado igual em todos os `deletion_reason`.
- **Individual:** `DELETE /api/reports/commissions/:id` ganha body `{ reason }`; 400 sem motivo para pago; 409 para o perdedor de corrida; resposta mantém `{ success: true }` e acrescenta `reversal`. Para `DELETE` com body o harness precisa aceitar corpo [I: `readBody` em DELETE no h3/nitro; confirmar no `fakeEvent`]. Alternativa a decidir **[ABERTO D-14]**: motivo por query string.

---

## 5. Decisões em aberto

| # | Decisão | Afeta | Proposta do test-designer |
|---|---|---|---|
| D-1 | Com `recordType=todos`, o gráfico por funcionário inclui bônus ativos? KPI "Total de comissões" nunca mistura | P7-04 | Gráfico segue o mesmo conjunto do KPI (só comissão) ou KPI e gráfico mostram bônus separado; o teste só exige igualdade entre os dois |
| D-2 | `cancelled` no gráfico: hoje cai em `pending` | P7-04 | Contar `cancelled` à parte (ou fora) para o gráfico bater com o KPI `pending` |
| D-3 | Arredondamento: por parcela ou na soma final | P7-05 | Soma final com 2 casas, mesmo helper no KPI e gráfico |
| D-4 | Token de "Sem pagamento": front `no_payment_method`, back `no_payment` | P7-06/10 | Servidor aceita ambos (menor risco para URLs e favoritos); mesma correção em export-commissions |
| D-5 | Motivo no lote só se houver pago, e pendente com motivo enviado | P4-02/32 | Só com pago (Q-C); motivo enviado para pendente é ignorado |
| D-6 | Despesa soft-deletada com extrato ativo: estornar extrato? | P4-07 | Seguir texto da US-01 (órfã, sem saldo) até o usuário decidir; registrar risco |
| D-7 | Forma da resposta crítica no DELETE individual | P4-09/10 | 500 com `statusMessage` de possível inconsistência e id do registro (como PAY-06) |
| D-8 | Payload de `commission.removed` para pago com motivo | P4-16/18 | `reason: 'paid_reversal'` e `deletion_reason` com o texto |
| D-9 | Exclusão de pendente condicional a `status=pending` (corrida pay x delete) | P4-21 | Incluir; é de baixo custo (0 linhas = 409) |
| D-10 | Ação de auditoria do lote (ex.: `commission.delete_bulk`) e conteúdo | P4-39 | Registrar ids e contadores como no `commission.pay_bulk` |
| D-11 | PR-4 troca a tela para o novo endpoint e pede motivo, ou isso fica na PR-11 (US-15) | P4-41 | Decidir; sem decidir, o CHAR-22 não pode ser fechado |
| D-12 | Bloqueio de cancelar/excluir OS considera só `commission` ou também bônus/adiantamento da OS | P5-06 | Só `commission` (igual a `payment.delete`) |
| D-13 | Texto do 409 de cancelar/excluir OS | P5-12 | Reaproveitar a redação de `payment.delete` |
| D-14 | Motivo no `DELETE` por body ou query | contrato | Body JSON |
| D-15 | Rota de exclusão de pagamento de bônus (`bonuses/[id]/financial-records/[recordId].delete.ts`) e `DELETE /api/financial/:id` sobre despesa de comissão (achados A-5) ficam fora ou entram | fora do escopo | Fora; registrar em `pending.md`. Sem teste nesta fase |

## 6. Resumo de testes existentes alterados

| Teste | Mudança | PR |
|---|---|---|
| `f1-handlers-outside-os.test.ts` OSH-125 (~153-165) | paga passa a exigir motivo, linha permanece com `deleted_at`, payload com motivo; pendentes inalterados | PR-4 |
| `financial-payments.test.ts` KF-44 (~596-602) | `it.fails 409` substituído por 400 sem motivo e estorno com motivo; fechar KF-44 em `known-failures.md` | PR-4 |
| `pr0-characterization.test.ts` CHAR-20, CHAR-22 | substituídos; CHAR-21 só para pendente | PR-4 |
| `financial-payments.test.ts` KF-40 (~395-404) | vira teste normal com 409 | PR-5 |
| `pr0-characterization.test.ts` CHAR-30 | substituído (cancelar paga = 409) | PR-5 |
| Testes que cancelam `o1` com `cm-paid` no seed | ajustar seed ou esperar 409 | PR-5 |
| Nenhum de `reports-consistency` é enfraquecido (R21-R28 ficam G) | | PR-7 |

## 7. Limitações

- Não verificado (leitura): leitores de `service-order-commissions.ts`, `[id].get.ts` (só por PR-0), `employee-commission-report.ts`, `employee-report.ts`, `installments/[installmentId].delete.ts`, `service-order-receipt-reversal.ts`, `[id].delete.ts` da OS (só cabeçalho), `failNext` com `op:'select'`, aceitação de body em DELETE no `fakeEvent`, valores reais de `service_orders.payment_method` para boleto e cheque, outros testes que cancelam `o1`.
- Contagens de R/G são previsões; confirmar em T0 antes de T1.
- Nenhum teste foi executado.
