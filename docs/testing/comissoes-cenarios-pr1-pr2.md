# Comissões PR-1 e PR-2: cenários de teste (test-designer)

- Data: 2026-11-15. Só desenho; nenhum teste implementado, nenhum código de produção alterado.
- Fontes: `docs/engineering/comissoes-plano-implementacao.md` (4.2, 4.3, 7, 7.1, tabela de PRs), `docs/testing/comissoes-pr0-verificacao.md`, `tests/fast/commissions/pr0-characterization.test.ts` (CHAR-nn), `docs/product/comissoes-priorizacao.md` (US-02, US-03, US-15, US-17, P2-8).
- Camada: **fast** (Vitest, fake Supabase em memória, sem Docker/navegador/E2E).
- Legenda: **[V]** verificado em arquivo lido; **[H]** hipótese; **[ABERTO]** decisão em aberto (seção 5).
- Siglas de prioridade: **P0** = bloqueia a PR (dano financeiro/integridade); **P1** = exigido para aceitação; **P2** = defesa/regressão.
- Red/Green: "R" = deve falhar contra o código atual, pelo motivo funcional indicado; "G" = já passa hoje e deve continuar passando (regressão/guarda).
- Nomes de funcionários omitidos; seed do `pr0-characterization.test.ts` reutilizado (`cm1`=100, `cm2`=40, `bn1`=25 bonus, `adv-real`, `sal1`, `cm-paid`, conta `acc-a` saldo 1000).

## 1. Helpers e técnicas (todas existentes) [V]

| Necessidade | Como |
|---|---|
| Chamar handler | `callHandler` + `fakeEvent` (`handler-harness.ts`); atalhos `pay(id, body)` / `bulk(ids, extra)` do arquivo CHAR |
| Falha por etapa | `fake.failNext(tabela, msg, { op: 'insert'\|'update'\|'delete', skip: n })` (`skip` = n-ésima chamada, ex.: `skip:1` = o desfazer) |
| Linhas afetadas / filtros | `fake.writes[i].filters` (ex.: `status=pending`, `organization_id=org-a`) e `.affected` |
| Ordem das escritas | `writeOrder(fake, tabelas)` (`concurrency.ts`) |
| Concorrência | `concurrently(() => a(), () => b())` (= `Promise.all`; o fake intercala nos `await`, provado por CHAR-04/17) |
| Injeção determinística no meio do fluxo | técnica de CHAR-06: embrulhar `fake.client.from`, alterar `fake.tables.bank_accounts[0].current_balance` e armar `failNext` quando o `update` com `status:'paid'` chegar |
| Eventos/histórico | `events()` do `f1-handlers-outside-os.test.ts` (arquivo separado, harness próprio) |
| Invariante I10 | `expectI10` (`financial-payments.test.ts`): saldo = saldo inicial + soma do extrato |

[H] `failNext` com `op: 'select'` (cenário BLK-15) deve funcionar, pois `FailNextOptions.op` já existe; confirmar na implementação; senão usar o truque do wrapper em `from`.

Limite importante [V]: o débito de saldo continua sendo ler-saldo e gravar-novo-saldo (sem RPC). Duas movimentações simultâneas em **registros diferentes na mesma conta** podem perder um débito (CHAR-04 mostra 900 em vez de 800). A reserva condicional da US-02 impede o pagamento duplo do **mesmo** registro, mas **não** corrige esse lost update; ver PAY-05 e decisão O-1.

## 2. PR-1: pagamento individual (`reports/commissions/[id]/pay.post.ts`)

Arquivo de testes proposto: ampliar `tests/fast/commissions/` (novo `pr1-pay-individual.test.ts`, mesmo seed do CHAR). Testes existentes alterados listados na coluna "Altera".

| ID | Pri | Pré-condição | Ação | Resultado esperado | Altera / como | R/G |
|---|---|---|---|---|---|---|
| PAY-01 | P0 | `cm1` pending, conta 1000 | `concurrently(pay('cm1'), pay('cm1'))`; variante com 3 chamadas | Exatamente um 200 e os demais **409**; 1 despesa viva, 1 extrato, saldo 900 (um único débito), `cm1` paid; extrato `previous_balance:1000`, `balance_after:900`; I10 | Substitui **CHAR-04** (hoje espera `[200,200]`, 2 despesas, saldo 900 por lost update) | R: hoje 200/200 e 2 despesas |
| PAY-02 | P0 | idem | `pay('cm1')` | A **primeira** escrita é `employee_financial_records:update` com filtros contendo `status=pending` (e `organization_id`, `deleted_at`) e `affected === 1`, **antes** de `financial_transactions:insert`; ordem completa: reserva, despesa, saldo, extrato, (confirmação/vínculo) | Substitui **CHAR-01** (ordem despesa, saldo, extrato, status) e **CHAR-02** (sem `status=pending`) | R: ordem e filtro atuais divergem |
| PAY-03 | P0 | `cm1` pending | `it.each` falha em: insert despesa, update saldo, insert extrato, update de confirmação (vínculo/pago). `failNext(tabela,'boom',{op})` | 500; `cm1` volta a `pending` com `payment_date` e `financial_transaction_id` limpos (valores pré-reserva); saldo 1000; 0 extrato; 0 despesa viva (soft delete); existe write de reversão da reserva em `employee_financial_records` | Estende **CHAR-05** (mantém asserts atuais; acrescenta limpeza dos campos e a escrita de reversão) | R parcial: resultados finais já batem; asserts de reversão da reserva e de campos limpos são R |
| PAY-04 | P0 | `cm1` pending; saldo 1000 | Injeção determinística (técnica CHAR-06): após o débito de 100, outro pagamento debita 30 (saldo 970 externo) e o passo final falha | 500; a reversão soma exatamente o valor movido (100) ao saldo **atual no momento do rollback** (delta = +100); o débito do outro pagamento é preservado; nunca regrava o saldo anterior absoluto (1000) | Substitui **CHAR-06** (hoje afirma 1000 = débito alheio perdido) | R: hoje 1000 |
| PAY-05 | P1 | `cm1` e `cm2` pending, mesma conta | `concurrently(pay('cm1'), pay('cm2'))` | Ambas 200; saldo esperado 860 (1000−100−40); I10 | Novo, sem teste anterior (relacionado a CHAR-04) | **`it.fails` documentando risco conhecido** (lost update do débito; fora do PR-1 sem RPC), ver O-1. Não é gate |
| PAY-06 | P1 | `cm1` pending | Falha do passo de confirmação **e** do desfazer do saldo (`skip:1`), como CHAR-07; variante: falha ao reverter a reserva | Resposta 500 **distinguível** (mensagem de possível inconsistência com id do registro) e `console.error`/log com o id; sem nova tentativa (exatamente 2 updates em `bank_accounts`); saldo permanece debitado (documentado) | Substitui **CHAR-07** (hoje devolve só o erro original, sem sinalização) | R: hoje sem sinal crítico. **[ABERTO O-2]** (US-02 não define o desfazer falho no individual; proposta: mesmo tratamento da US-03) |
| PAY-07 | P1 | `cm1` pending | `failNext('employee_financial_records','boom',{op:'update'})` na **reserva** (1ª chamada) | 500; nenhuma despesa, nenhum extrato, saldo 1000; 0 writes em `bank_accounts`/`financial_transactions` | Novo | R não aplicável hoje (reserva não existe); falha no 1º update hoje ocorre após movimentação. Passa a G-guarda após C. Contado como R (o assert "0 writes de movimento" falha hoje) |
| PAY-08 | P0 | `cm-paid` (paid) | `pay('cm-paid')` sequencial | **409** com `statusMessage` amigável ("Esta comissão já está paga"; texto final **[ABERTO O-3]**); saldo e despesas inalterados | Altera **C38** (`financial-payments.test.ts` ~271: 400 → 409, mantém "saldo cai uma vez"), "commission already paid" (~277: `cm-paid` 400 → 409; `cm-b` segue 404), **CHAR-08** (400 → 409), OSH-122 "negócio recusa" (`f1-handlers-outside-os.test.ts` ~119: já paga 400 → 409; conta inexistente **segue 400**) | R: hoje 400 |
| PAY-09 | P1 | `cm1` com `service_order_id: 'o1'` (harness f1) | `concurrently(pay, pay)` | Exatamente 1 evento `commission.paid` e 1 idempotency_key; a perdedora (409) não grava evento; teste existente "pagar comissão que falha (já paga) não deixa before/after" (`financial-payments.test.ts` ~563) continua válido com 409 | Altera ~563 (status esperado) se ele afirmar 400 [H: conferir]; adiciona caso concorrente ao `f1-handlers-outside-os.test.ts` (describe OSH-122) | R: hoje 2 eventos (ou erro) |
| PAY-10 | P0 | `cm1` pending | (a) `bankAccountId` de outra org; (b) sem conta ativa; (c) id inexistente | 400/404 e **zero** writes em `employee_financial_records` (a reserva só ocorre depois da validação da conta); `cm1` pending | Reforça testes existentes (`financial-payments` ~283, ~295): acrescentar `expect(fake.writes).toHaveLength(0)` | G para status; assert de zero writes é G hoje e vira **guarda contra regressão da ordem** (risco: reservar antes de validar deixa registro preso em paid) |
| PAY-11 | P0 | `cm1` pending | `pay('cm1')`; inspecionar `fake.writes` | Todo write em `employee_financial_records`, `bank_accounts`, `financial_transactions` (inclusive reversão/soft delete) e `bank_account_statements` filtra/inclui `organization_id=org-a`; `bank_accounts.update` com filtros `id=acc-a` **e** `organization_id=org-a` | Substitui **CHAR-03** (hoje `['id=acc-a']`) | R: hoje sem organization_id |
| PAY-12 | P0 | `cm-b` (org-b) e `acc-b` seed org-b; usuário de org-a | `pay('cm-b')`; `pay('cm1',{bankAccountId:'acc-b'})` | 404 / 400; `fake.writes` vazio; `acc-b` saldo 50; `cm-b` pending | Estende "from another organization → 404" e "bank account from another org" (`financial-payments` ~277/~283) com assert de writes vazios | G |
| PAY-13 | P2 | `cm1` com `deleted_at` preenchido | `pay('cm1')` | 404; zero writes | Novo | G (guarda: filtro `deleted_at is null` deve existir também na reserva) |
| PAY-14 | P1 | seed padrão | C37 (pagamento feliz) | Despesa "Salários", extrato `previous/after` 1000/900, vínculo `financial_transaction_id`, `payment_date:'2026-03-20'`, I10 | **C37 inalterado** (regressão: a reserva não pode mudar o resultado final do caminho feliz) | G |
| PAY-15 | P1 | Front | (a) API: `statusMessage` do 409 é o texto amigável (os componentes `OSCommissionsCard.vue:61-66` e `bonuses/[id].vue:228-231` já exibem `statusMessage`); (b) `commissions.vue:309-327` trata `statusCode === 409` e mostra a mensagem amigável em vez do toast genérico "Erro ao pagar comissão" | Teste de unidade da função de mensagem de erro **se extraída** (recomendação: pequeno helper puro) ou, em último caso, varredura estática (`source-scan`) do `catch` do `commissions.vue` procurando `409`; revisão de código complementa | Novo (sem teste de tela por decisão do usuário) | R. **[ABERTO O-4]** forma (helper unitário vs. estático) |

Nota PAY-04: o número exato depende de como o teste injeta o débito alheio (técnica CHAR-06). Requisito de redação para o test-engineer: asserção por **delta** (saldo_final − saldo_logo_antes_do_rollback = +valor movido, 100) e nunca comparação com o saldo inicial 1000. O mesmo vale para BLK-03.

## 3. PR-2: lote (`financial/pay-commissions-bulk.post.ts`)

Arquivo proposto: `tests/fast/commissions/pr2-pay-bulk.test.ts` (mesmo seed). Parametrizar por tipo (`cm1` commission, `bn1` bonus) onde indicado (US-17/Q-J: bônus tem as mesmas proteções).

| ID | Pri | Pré-condição | Ação | Resultado esperado | Altera / como | R/G |
|---|---|---|---|---|---|---|
| BLK-01 | P0 | `[cm1, cm2]` (e variante `[bn1, cm2]`) pending | `it.each` etapa: insert despesa, update saldo, insert extrato, reserva/confirmação. `failNext(..., {op})` na 1ª ocorrência | O item 1 sai como falha com motivo (mensagem da etapa); `cm1` pending sem `payment_date`/`financial_transaction_id` (nunca `''`); saldo = 1000 − 40 = 960; extrato só de `cm2`; 0 despesas vivas de `cm1`; `cm2` paid; contagem 1 pago, 1 falha | Substitui **CHAR-12, CHAR-13, CHAR-14** (hoje afirmam que o erro é ignorado e o registro vira paid); estende **CHAR-15** (mantém saldo 960; acrescenta limpeza dos campos) | R: 12/13/14 hoje pagam; 15 G |
| BLK-02 | P0 | `[cm1]` | `bulk(['cm1'])`, inspecionar `fake.writes` | 1ª escrita é a reserva condicional em `employee_financial_records` com `status=pending`, `organization_id=org-a`, `deleted_at`, `affected===1`, antes do insert da despesa | Substitui **CHAR-10** (hoje sem org e sem status) | R |
| BLK-03 | P0 | `[cm1, cm2, bn1]`, falha no item do meio | Injeção determinística (CHAR-06): outro pagamento externo debita 30 entre o débito e a falha do item 1; falha do passo final | Saldo final por **delta**: reversão soma exatamente o valor movido ao saldo atual; débito externo preservado; itens seguintes pagam e a cadeia `previous_balance/balance_after` do extrato fica coerente (I10) | Substitui a parte "desfaz pelo valor absoluto" de **CHAR-15** | R: hoje regrava saldo absoluto |
| BLK-04 | P0 | `[cm1, cm2]` | `it.each` falha do **desfazer** em cada passo: delete do extrato, reversão de saldo (`skip:1`), soft delete da despesa, reversão da reserva; combinado com falha do passo final | Item 1 = **falha crítica** (status/flag distinto de falha comum), mensagem de possível inconsistência; `console.error` chamado com o id do registro (espiar `console.error`, já mockado no CHAR); **sem nova tentativa** (contagem de writes do desfazer = 1); item 2 continua e é pago; contador de críticos = 1 | Substitui **CHAR-16** (hoje: falha comum, `message:'boom'`, catch vazio) | R |
| BLK-05 | P0 | `[cm1]` (e `[bn1]`) | `concurrently(bulk, bulk)`; variante `concurrently(bulk, pay individual)` | Soma de pagos = 1; o perdedor lista `cm1` como falha com motivo "já paga" (código estável, ver contrato); 1 despesa viva, 1 extrato; saldo 900 | Substitui **CHAR-17** (hoje 2 pagos, 2 despesas) | R |
| BLK-06 | P0 | `cm-paid` e `cm1` | `bulk(['cm-paid','cm1'])` sequencial; e repetir o lote | `cm-paid` aparece em **falhas** com motivo "já paga" (não mais `skipped`); `cm1` pago; repetir o lote: 0 pagos, 1 falha "já paga", saldo não muda | Altera **CHAR-18** (`skipped`/"Já estava pago" → falha "já paga"), `financial-payments.test.ts` ~326 ("repeating the batch": `skippedCount:1` → falha), ~307 ("mixed batch": `skippedCount:2` → ver contrato), `f1-handlers-outside-os.test.ts` ~225 (OSH-162: `skippedCount:2`) | R |
| BLK-07 | P0 | `adv-real` (advance), `sal1` (salary), `disc1` (discount, **novo no seed**), `adiantamento` (valor legado do código), `bn1`, `cm1` | `bulk([todos])` | Pagos: `cm1` e `bn1`. Não elegíveis (listados, nada pago, zero writes neles): advance, salary, discount e o valor desconhecido `adiantamento`; saldo = 1000−100−25 = 875; contagens: 2 pagos, 4 não elegíveis, 0 falhas | Substitui **CHAR-11** (hoje 3 pagos: advance, salary, bonus); altera **C42 mixed** (seed `adv1` tipo `adiantamento`, `financial-payments` ~305) e OSH-162 (`f1` ~221, `rec(REC2,{record_type:'adiantamento'})`) | R |
| BLK-08 | P0 | `bn1` | Repetir BLK-01..BLK-05 e BLK-10/11 com `bn1` no lugar de `cm1` (parametrizar `it.each(['cm1','bn1'])`) | Mesmas garantias para bônus: despesa "Salários", extrato, saldo, reserva, 409/"já paga", desfazer; bônus **sem** `service_order_id` não gera evento de histórico | Novo (cobre Q-J); sem alterar existentes | R (mesmos motivos) |
| BLK-09 | P0 | `cm1`(org-a), `cm-b`(org-b), `nao-existe`, `adv-b` (advance de org-b) | `bulk([cm1, cm-b, nao-existe, adv-b])` | `cm1` pago; `cm-b`, `nao-existe` e `adv-b` retornam a **mesma** falha "não encontrado" (sem distinguir de outra org; `adv-b` **não** aparece como "não elegível"); todos pending/intactos; `acc-b` 50; nenhum write com linha de org-b (`fake.writes` sem filtros que atinjam ids de org-b) | Estende **C42 mixed** (~305) e teste "account from another organization → 400" (~329) | G (parte) / R (assert de writes e do `adv-b` depende do filtro org na reserva) |
| BLK-10 | P0 | `[cm1]` | Inspecionar `fake.writes` de um lote feliz e de um lote com falha+desfazer | Todos os writes (reserva, reversão da reserva, despesa/soft delete, saldo, reversão do saldo, extrato/delete) carregam `organization_id=org-a`; `bank_accounts.update` filtra `id` **e** `organization_id` | Substitui **CHAR-10** (parte org) e complementa CHAR-03 equivalente do lote | R |
| BLK-11 | P0 | mistura completa (pago, já paga, não elegível, não encontrado, falha de etapa, falha crítica) | `bulk` | Contrato da seção 4: 200; `results[]` na ordem de entrada, sem duplicados; contadores batem (`pagos+falhas+críticas+não elegíveis = ids distintos`); campos por item; `ineligible` não conta em falhas | Novo; consome-se na PR-11 (US-15). Ajusta asserts `toMatchObject` dos existentes conforme decisão O-5 | R |
| BLK-12 | P0 | lote misto com falhas e desfazer | Após `bulk` | I10 (`expectI10(1000)`): saldo = 1000 − soma(pagos); extrato = pagos; nenhuma despesa viva sem registro paid correspondente e vice-versa; nenhum registro `paid` com `financial_transaction_id` vazio | Novo (invariante global) | R (CHAR-12/13/14 violam) |
| BLK-13 | P1 | harness f1 (`rec(...)`, `events()`) | Lote com 1 pago, 1 falha, 1 já paga, 1 não elegível | Evento `commission.paid` só para o pago de comissão-de-OS; falha/já paga/não elegível/bônus sem evento; falha de evento não derruba o lote (**OSH-151 inalterado**); `recordAudit.extra` inclui contagens novas e `code` por item (sem dados sensíveis) | Estende `f1-handlers-outside-os.test.ts` (OSH-162 ~219 e OSH-151 ~229, este sem mudança); OSH-151 compara `res.body` entre duas execuções: continua G | G/R (parte de auditoria R) |
| BLK-14 | P1 | `[cm1]` | Falha de etapa em `cm1` | Registro após falha: `status:'pending'`, `payment_date` e `financial_transaction_id` iguais aos valores originais (não `''`); `updated_by` não necessariamente restaurado [H] | Novo (corrige estado visto em CHAR-12: `financial_transaction_id:''`) | R |
| BLK-15 | P1 | `[cm1, cm2]` | Falha da **reserva** do item 1 (1º update em `employee_financial_records`) e falha da **leitura da conta** (`op:'select'` em `bank_accounts`, [H]) | Item 1 falha sem nenhuma movimentação (0 writes em despesa/saldo/extrato), `cm2` segue; se a leitura da conta falha **depois** da reserva, a reserva é revertida | Novo | R |
| BLK-16 | P1 | seed padrão | (a) `registroIds` vazio → 400; >200 → 400; (b) conta de outra org → 400 nada pago; (c) todos os itens falham → 200 com 0 pagos e sem eventos; (d) ids duplicados contam 1 vez | Regressões de validação e do contrato "200 mesmo com falhas" | Existentes (`financial-payments` ~329 e demais) permanecem; (c) e (d) novos | G |

## 4. Contrato de resposta do lote proposto (derivado; decisões marcadas)

Derivação a partir de `docs/product/comissoes-priorizacao.md`:
- US-03: "resposta separa **pagos** e **falhas**"; "**falha crítica** com alerta de possível inconsistência"; log no servidor com o id.
- US-02 (lote): item que perde a corrida entra na lista de **falhas com motivo "já paga"**.
- US-17: demais tipos "ignorados e listados como **não elegíveis**".
- US-15: modal mostra "2 pagos e 3 falhas" (5 selecionados, 3 falham); itens com falha continuam selecionados (Q-F).
- Hoje [V] (`pay-commissions-bulk.post.ts:255-258`): `{ organization_id, data: { paidCount, skippedCount, failedCount, results: [{ registroId, status:'paid'|'skipped'|'failed', message?, lancamentoId? }] } }`.

Proposta (aditiva, preserva `paidCount`, `failedCount`, `results[].registroId/status/message/lancamentoId`):

```
200 {
  organization_id,
  data: {
    paidCount,                 // itens pagos
    failedCount,               // falhas comuns (inclui "já paga" e "não encontrado")  [ABERTO O-5: inclui críticas?]
    criticalCount,             // falhas críticas (desfazer falhou)                      [novo]
    ineligibleCount,           // tipos não elegíveis (US-17)                           [novo]
    skippedCount,              // [ABERTO O-5] manter = 0 sempre (compat.) ou remover
    results: [{
      registroId,
      status: 'paid' | 'failed' | 'critical' | 'ineligible',   // [ABERTO O-5] 'critical' como status ou flag critical:true
      code?: 'already_paid' | 'not_found' | 'step_failed' | 'undo_failed' | 'ineligible_type',  // [ABERTO O-6] nomes
      message,                 // texto para o usuário ("já paga", etapa que falhou, "possível inconsistência: confira o financeiro")
      lancamentoId?            // só em paid
    }]
  }
}
```

Regras de teste derivadas: HTTP 200 mesmo com falhas e críticas (o lote é parcial); 400 só para validação de entrada/conta; `not_found` cobre inexistente **e** outra organização com a mesma mensagem (sem vazar existência); `ineligible` não incrementa `failedCount`; ids duplicados contam uma vez; `results` na ordem dos ids de entrada.

Itens **[ABERTO]** do contrato: O-5 (forma de `skippedCount`/status crítico/contagem), O-6 (nomes dos `code`), O-3 (texto "já paga").

## 5. Decisões em aberto

| ID | Decisão | Impacto nos cenários | Proposta do test-designer |
|---|---|---|---|
| O-1 | Débito de saldo continua lido-e-gravado (sem RPC): lost update entre registros diferentes na mesma conta é aceito? (plano adia RPC/P1-4) | PAY-05, BLK-03 (só variante determinística é gate) | Registrar como risco conhecido (`it.fails`) e não corrigir na PR-1/2; decisão do financial-auditor/arquiteto se há mitigação por update condicional no saldo (`.eq('current_balance', anterior)` com repetição) |
| O-2 | Falha do desfazer no pagamento **individual** (US-02 só define o lote) | PAY-06 | Mesmo tratamento da US-03: erro distinguível + log com id, sem retry |
| O-3 | Texto final do 409 ("Esta comissão já está paga" ou equivalente) | PAY-08, PAY-15, BLK-06 | Testar com constante compartilhada/regex flexível até o desenho definir |
| O-4 | Como testar a mensagem do front sem navegador | PAY-15 | Extrair helper puro de mensagem de erro (teste unitário); fallback: varredura estática |
| O-5 | Contrato: manter `skippedCount` (sempre 0?), crítica como `status` ou flag, e se `failedCount` inclui críticas; "não elegível" é contador próprio | BLK-06/07/11, e ajuste de `toMatchObject` em C42, OSH-162 | Proposta da seção 4: `criticalCount` e `ineligibleCount` separados, `failedCount` exclui críticas e não elegíveis |
| O-6 | Nomes dos códigos de motivo | BLK-11 | Códigos estáveis em inglês (seção 4); mensagens em português |
| O-7 | `pay.post.ts` individual também restringe `record_type`? (hoje aceita qualquer tipo [V]) | Nenhum cenário nesta entrega (US-17 só trata o lote) | Fora do escopo; registrar como pergunta ao PO |
| O-8 | Item "já paga" do **lote** na tela (mensagem amigável Q-K) pertence à PR-11 (US-15); PR-2 só entrega o contrato | Front do lote sem cenário na PR-2 | Manter assim |

## 6. Testes existentes alterados (resumo)

| Arquivo (linha aprox.) | Teste | Mudança |
|---|---|---|
| `tests/fast/commissions/pr0-characterization.test.ts` | CHAR-01, 02, 03, 04, 06, 07, 08 | Reescritos para comportamento novo (PAY-01..PAY-04, PAY-06, PAY-08, PAY-11) |
| idem | CHAR-05 | Estendido (PAY-03) |
| idem | CHAR-10, 11, 12, 13, 14, 15, 16, 17, 18 | Reescritos/estendidos (BLK-01..BLK-07, BLK-10) |
| idem | CHAR-20..22, 30, 40..44, 50, 51, 60 | **Não mudam** (fora do escopo PR-1/2) |
| `tests/fast/financial/financial-payments.test.ts` ~271 | C38 | 400 → 409 |
| idem ~277 | "commission already paid → 400, other org → 404" | já paga 400 → 409; outra org segue 404 |
| idem ~307, ~326 | C42 mixed batch / repeat | `skippedCount` e `adv1` conforme contrato (BLK-06/07) |
| idem ~563 | "paying a commission that fails leaves no before/after" | Conferir status esperado (400 → 409) [H] |
| `tests/fast/os-history/f1-handlers-outside-os.test.ts` ~119 | OSH-122 "negócio recusa" | já paga 400 → 409 (conta inexistente segue 400) |
| idem ~219-227 | OSH-162 itens ignorados | `skippedCount:2` conforme contrato; `adiantamento` vira não elegível |
| `tests/e2e/money-flows.e2e.ts` ~224 | `skippedCount: 2` | **E2E não roda neste plano**; sinalizar ao test-engineer para atualizar na PR-2 (sem executar) |
| `tests/fast/os-history/f1-handlers-review-fixes.test.ts` ~207-255 | testes do lote | [H] conferir se dependem de `skippedCount`/contrato |

Sem alteração: `financial/pay-entries-bulk` (`skippedCount` em ~192-208 e `f1` ~290 são de **outro endpoint**, `pay-entries-bulk`, fora do escopo).

## 7. Priorização e ordem sugerida

1. **P0 PR-1**: PAY-01, 02, 03, 04, 08, 10, 11, 12.
2. **P0 PR-2**: BLK-01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12.
3. **P1**: PAY-05 (`it.fails`), 06, 07, 09, 14, 15; BLK-13, 14, 15, 16.
4. **P2**: PAY-13.

Ordem T1 (red antes do código): escrever primeiro os que provam o defeito financeiro (PAY-01, PAY-04, BLK-05, BLK-01 etapas, BLK-03), confirmar a falha pelo motivo certo (2 despesas; saldo 1000 em vez do delta; paidCount 2; registro paid com erro ignorado) e só então liberar o C.

Contagem: **15 cenários PAY (PR-1) + 16 BLK (PR-2) = 31**; com parametrização (`it.each` por etapa, por tipo, por passo de desfazer) resultam em cerca de 50 a 60 casos de teste.

## 8. Fora de escopo e riscos

- Não cobre: exclusão/estorno (PR-4), conta obrigatória (PR-3), modal do lote (PR-11), liberação/recálculo, concorrência pay x DELETE (órfão conhecido, US-01).
- Risco: reservar antes de validar conta/saldo (PAY-10, BLK-15) deixa registro preso em `paid`; reversão da reserva deve limpar `payment_date`/`financial_transaction_id`.
- Risco: reversão por valor movido ainda é leitura-e-gravação (O-1); o delta é correto sem concorrência real entre as duas escritas, mas a janela residual existe.
- Risco: mudar contrato (O-5) quebra `toMatchObject` existentes; atualizá-los apenas nos pontos listados na seção 6 e sem enfraquecer asserções.
