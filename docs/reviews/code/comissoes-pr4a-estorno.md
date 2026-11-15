# Revisão de código: PR-4 parte A (US-01, DELETE individual com estorno)

Data: 2026-11-15. Revisor independente, somente leitura. Nada de código/teste alterado.
Legenda: [V] verificado no código (arquivo:linha); [H] hipótese.
Validação executada: `npx vitest run tests/fast/commissions/pr4-*.test.ts` = 3 arquivos, 50 testes passando.

## Veredicto

**APROVADO COM RESSALVAS.** Nenhum bloqueante no fluxo do DELETE em si. Há 2 achados maiores (leitores sem filtro que apagam fisicamente registro estornado; D-6 sem crédito) que devem ser corrigidos ou aceitos explicitamente antes do merge.

## O que está correto [V]

- Escopo/permissão: `financial.delete` (mantida) e `organization_id` em todas as leituras/escritas (`[id].delete.ts:29,36-42,57-62,98,117,164-168,227,260`). Registro de outra org ou inexistente cai no mesmo 404 (`:44`); o 400 de motivo só ocorre depois da existência (`:49`), sem vazar entre orgs.
- Claim condicional (`:101-111`): update `status='paid' AND deleted_at IS NULL` com `.select('id')` e exigência de 1 linha. DELETE simultâneo: o segundo recebe 409 (claim) ou 404 (leitura depois do claim). Nunca credita duas vezes.
- Ordem: claim, localizar despesa, extrato, crédito de saldo, linha de estorno, soft delete da despesa, finalização. Desfazer em ordem inversa, pelo valor movido (`applyBalanceDelta` com `-credit`, `:188-191`), parando na 1ª falha, com erro crítico logado (`:127-140,247-255`).
- Valor movido: crédito = inverso de `statementBalanceDelta` de cada original, agrupado por conta (`:177-180`). Linha de estorno é NOVA, positiva (income) quando a original é despesa, e a original não é apagada (`:194-231`). `previous_balance` encadeado a partir do saldo realmente lido (`:181-187,199-201`); a soma do extrato bate com a variação do saldo, inclusive com várias originais na mesma conta.
- `applyBalanceDelta` (`bank-balance.ts:25-55`) lê o saldo atual imediatamente antes de gravar, escopa por org e devolve null em erro; nada de regravar saldo absoluto antigo.
- Órfão (vínculo nulo, despesa inexistente ou já excluída): sem mexer no saldo, `deletion_source=paid_delete_no_expense` (`:142-156,259-274`). Pendente: delete físico condicional ao status lido (`:55-67`), 409 se 0 linhas, nunca apaga pago.
- Finalização falha = erro crítico com marcador `in_progress` pesquisável (`:259-265`); dinheiro não é desfeito, correto.
- Filtros `deleted_at` adicionados e corretos: `[id].get.ts` (reports) `:155,188`; `service-orders/[id].get.ts:48`; `payment.delete.ts:55,100`; `installments/[installmentId].delete.ts:115`; `service-order-receipt-reversal.ts:80`; `service-order-commissions.ts:441` (recálculo/geração). Regeração depois de excluir: o registro excluído sai de `existingRecords`, então o recálculo cria UM novo pendente pelo valor liberado, sem duplicar (a exclusão estornou o dinheiro, o novo pendente é pagável de novo). Não há índice único em (os, funcionário) na migration de criação [V grep em supabase/migrations: só 020/054/078/084/085].
- Eventos/auditoria: `commission.removed` com `reason='paid_reversal'` e `deletion_reason`; chave de idempotência por id; `recordAudit` com `before` e `extra` (motivo, fonte, despesa, conta, valor estornado).

## Achados

### M-1 (Maior) Leitores de `employee_financial_records` ainda sem filtro `deleted_at`, com efeito destrutivo

Grep em `server/`: os leitores abaixo não filtram.
- `server/api/service-orders/[id]/cancel.post.ts:123-128` e `:158`; `server/api/service-orders/[id].delete.ts:69-74` e `:104`. Selecionam TODAS as comissões da OS, inclusive a paga já estornada (soft-deleted), rodam `deleteStatementsAndRevert` na despesa já excluída (reverte original e estorno: efeito líquido no saldo = 0, mas APAGA as linhas de extrato original e de estorno) e fazem `.delete()` FÍSICO do registro, destruindo o rastro de auditoria (`deleted_by`, `deletion_reason`) que a US-01 quer preservar. Cenário: pagar, excluir com estorno, cancelar pagamento da OS (permitido agora), cancelar/excluir a OS. Saldo continua certo, histórico não. Correção: `.is('deleted_at', null)` nessas duas leituras.
- `server/api/service-orders/[id]/process-payment.post.ts:42-47`: `count` conta o registro excluído e faz `return` antes de sincronizar o modo de liberação (Menor/Médio: comportamento de modo desatualizado após excluir a única comissão). Corrigir com o filtro.
- `server/api/service-orders/index.get.ts:152-157`: marca a OS como "tem comissão" por registro excluído (Menor, só indicador de lista).
- Não precisam de filtro (intencional): `os-history/events.ts:304,443` (resolvem evento por id, inclusive de registro excluído); `pay-entries-bulk.post.ts:138` (update por id; a despesa excluída não é achada em `:71`, ver D-6); inserts.

### M-2 (Maior, decisão pendente) D-6: despesa excluída pelo Financeiro com extrato ativo não é estornada

Evidência: `server/api/financial/[id].delete.ts:56-65` faz apenas soft delete da despesa de comissão, sem reverter extrato nem saldo; o registro continua `paid` com vínculo. Depois, o DELETE de comissão não acha a despesa (`:152` filtra `deleted_at`), trata como órfã e NÃO credita (`:142-156`). Resultado: não cria inconsistência nova (saldo continua igual ao extrato, pois a original continua ativa e contada), mas o débito fica definitivamente sem contrapartida, o registro some e a regeração cria um pendente pagável: o mesmo valor pode ser debitado duas vezes. A resposta diz `reversal:'no_expense'` e a auditoria `paid_delete_no_expense`, sem destacar que existe extrato ativo não estornado. O defeito de origem (Financeiro não reverter saldo ao excluir despesa de comissão) é anterior a esta PR. Recomendações: (a) mínimo: quando a despesa vinculada existir soft-deleted, consultar extratos ativos sem estorno e registrar um aviso/`extra` na auditoria e no log; (b) preferível, mediante decisão do usuário: estornar o extrato nesse caso também (mesma rotina, buscando a despesa sem o filtro de exclusão e usando a regra de idempotência por linha de estorno que já existe em `:172-173`).

### Me-1 (Médio) Crédito de saldo é leitura+escrita, não atômico

`bank-balance.ts:36-54`: entre o select e o update, outro movimento (pagamento, recebimento) pode ser sobrescrito, quebrando saldo = extrato. Risco já aceito no desenho; a alternativa A-4 (update condicional `.eq('current_balance', lido)` com conferência e nova tentativa) não foi adotada. O desfazer tem a mesma janela. Aceitar e registrar, ou adotar A-4.

### Me-2 (Médio) DELETE concorrente com pagamento em andamento

`pay.post.ts` reserva `status='paid'` ANTES de criar a despesa e vincular (`:96-110` vs vínculo em `:165-176`). Um DELETE nessa janela vê pago sem vínculo, trata como órfão e responde 200. O pagamento então falha no vínculo (filtro `deleted_at`, `:172`) e desfaz tudo; o desfazer da reserva (`:248-253`) não filtra `deleted_at` e deixa o registro `pending` + `deleted_at`. Dinheiro fica consistente [H, análise estática, não reproduzido], mas o cliente recebe sucesso "sem despesa" e o registro termina pendente e excluído. Janela curta; mitigar fazendo o DELETE exigir `status='paid'` E (vínculo OU `payment_date` com despesa) ou aceitar e documentar.

### Me-3 (Médio/Menor) Falha crítica na finalização sem auditoria nem evento

Em `:263-265` o 500 é lançado antes de `recordAudit` e do evento (`:72-91`); dinheiro já estornado e registro excluído ficam sem rastro além do `console.error` e do marcador `in_progress`. Sugestão: gravar auditoria antes de lançar, ou na finalização falha ainda emitir o evento.

### Menores

- `isReversal` por prefixo de descrição "Estorno" (`:172`): uma linha income alheia com esse prefixo na mesma despesa suprime o crédito. Baixa probabilidade; preferir marcador estruturado (`notes`) [H].
- `reason` sem limite de tamanho (`:48`); `description` do extrato é `varchar(300)` e o estorno acrescenta 9 caracteres (`:206`): descrição longa gera falha de insert, desfeita com 500 (sem perda). Truncar.
- Chamadores de `revertStatementOnAccount` (cancel/delete da OS) ignoram o novo retorno booleano (`bank-balance.ts:61-85`); falha de saldo continua silenciosa nesses fluxos (pré-existente).
- Frontend atual chama este DELETE sem `reason`: comissão paga passa a dar 400 até a parte B entregar o diálogo (esperado).
- Teste: sem teste para o caso M-1 (cancel/delete da OS com registro estornado) e Me-2.

## Resposta às perguntas do escopo (resumo)

| Tema | Conclusão |
|---|---|
| Ordem, valor movido, linha positiva, original preservada, saldo = extrato | OK |
| Claim condicional / DELETE simultâneo | OK (409/404); ver Me-2 para pagamento em andamento |
| Falha por etapa e desfazer; falha crítica | OK; ver Me-3 |
| Órfão sem despesa; pendente condicional | OK |
| D-6 | Sem saldo inconsistente novo; débito sem contrapartida e risco de pagar em dobro: M-2 |
| organization_id, permissão, 404 entre orgs | OK |
| Leitores com filtro novo | OK; leitores sem filtro restantes: M-1 |
| Regeração sem duplicidade | OK |
| Eventos/auditoria | OK no caminho feliz; Me-3 |
