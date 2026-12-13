# Auditoria financeira: mudanças não commitadas de comissões/OS (A3-A6, B1/B4-B7)

- Data: 2026-11-15. Branch `dev`, working tree não commitada. Somente leitura (nenhum código, teste ou dado alterado).
- Contexto: `docs/engineering/plano-implementacao-comissoes-os.md` seção 3.0 (D2, D3, D5, D6, D8).
- Escopo: `lib/utils/service-order-totals.ts`, `server/api/service-orders/index.post.ts`, `server/utils/service-order-payment-status.ts`, `server/utils/profit-report-helpers.ts`, `server/api/reports/commissions.get.ts`, `server/api/reports/export-commissions.post.ts`, `server/api/reports/commissions/[id]/pay.post.ts`, `server/api/financial/pay-commissions-bulk.post.ts`, `server/utils/commission-pay-account.ts`, `server/api/financial/[id].delete.ts`.
- Limite: não rodei testes nem consultei dados (produção ou local). Os achados que dependem do formato dos dados legados estão marcados como [H] (hipótese) e precisam de uma consulta SELECT (D9) para confirmar.
- Legenda: [V] verificado no código; [H] hipótese.

## Resumo

| ID | Severidade | Tema |
|---|---|---|
| FA-01 | Alta | Duas definições de "recebido": `payment_status` (transações pagas) x fração de comissão (`installments.amount` com status `paid`) |
| FA-02 | Média | `payment_status` ignora receitas legadas ligadas só por `installments.financial_transaction_id` [H sobre o volume] |
| FA-03 | Média | Motor de totais lê só `cost_price`; itens legados que têm só `cost_amount` passam a ter custo 0 (custo da OS e base "lucro" da comissão) [H sobre o volume] |
| FA-04 | Média | O motor recalcula `total_price`/`cost_price`, mas mantém `total_amount`/`cost_amount` do cliente, e são esses que os relatórios de itens leem |
| FA-05 | Média | "Custo com comissão" e o lucro em sales-items/employees divergem do lucro por OS (B7 agora subtrai impostos) |
| FA-06 | Baixa | O sinal não muda `payment_status` na hora (down-payment não reclassifica); só muda na próxima edição de itens. Fica inconsistente com D2 |
| FA-07 | Baixa | A consulta de recebido não filtra `type = 'income'` |
| FA-08 | Baixa | A guarda COM-44 depende de `employee_financial_record_id` na despesa |
| FA-09 | Info | O saldo da conta é lido antes da reserva no pagamento de comissão (atualização perdida). É anterior a este diff (COM-43 aceito) |
| OK | - | Fórmulas A3/D8, A4, A5/D6, B5 (derivação), B6, B7, tenant isolation: conformes |

## Achados

### FA-01 (Alta) Dois critérios de "recebido": `payment_status` x fração de comissão
Evidência [V]:
- `server/utils/service-order-payment-status.ts:32-50`: recebido = soma de `financial_transactions.amount` com `status = 'paid'`, sem `deleted_at`, `service_order_installment_id IN (parcelas ativas)`. Conta pagamento parcial e sinal, em centavos.
- `server/utils/service-order-commissions.ts:358-373`: `receivedTotal` = soma de `service_order_installments.amount` com `status = 'paid'` (parcelas ativas); `receivedRatio = min(1, received/total_amount)`, ou 1 se `commission_release_mode = 'full'`.

Onde os dois dão resultados diferentes:
1. Parcela recebida em parte (`installments/.../pay.post.ts:229-231` grava `status: 'partial'`). Exemplo: total 1.000, parcela única de 1.000 com 600 recebidos. Resultado: `payment_status = partial` (600/1.000), mas a fração de comissão é 0, porque a parcela não está `paid`. A comissão só é liberada quando a parcela termina de ser paga.
2. Parcela legada `paid` sem transação ligada pela FK (ver FA-02): a comissão conta 100%, mas o `payment_status` pode ficar `pending`.
3. Parcela `paid` cujo valor planejado difere do que foi recebido (tolerância de 0,01 em `pay.post.ts:227`, ou pagamento com `financial_transaction_id` legado com valor diferente): a comissão usa o valor planejado e o status usa o valor da transação.

Impacto: comissão liberada (modo proporcional) que não bate com o status de pagamento exibido; relatórios e telas que mostram "parcial" com comissão 0. Não aparece erro, os números só ficam incoerentes entre si.
Decisão pendente (plano 3.0, D2 "Pendente 2c"): a fração de comissão continua com regra própria ou passa a usar a definição única? Não é decisão do auditor. Recomendação: usar uma função compartilhada de "recebido" (centavos, transações pagas não excluídas, de qualquer tipo de parcela) nos dois lugares, depois da aprovação do usuário. Também cobrir com testes o caso de parcela `partial` e o caso legado.

### FA-02 (Média) Receita legada fora do recebido do `payment_status`
Evidência [V]: `installments/[installmentId].delete.ts:66-92` documenta o vínculo legado `service_order_installments.financial_transaction_id`. `installments/.../pay.post.ts:90-99` hoje grava `service_order_installment_id` ao pagar uma parcela legada, mas parcelas pagas antes dessa mudança podem ter a transação sem a FK [H]. A nova derivação (`service-order-payment-status.ts:43-50`) só lê a FK. Antes, o status vinha de `installments.status`.
Impacto [H]: qualquer recálculo (edição de itens, recebimento, estorno) rebaixa uma OS antiga e quitada para `pending` ou `partial`, e isso também afeta o relatório de devedores.
Validação sugerida (SELECT, D9): contar as parcelas `paid` ativas sem nenhuma `financial_transactions` paga com `service_order_installment_id = parcela.id`.

### FA-03 (Média) O motor ignora `cost_amount` no custo
Evidência [V]: `lib/utils/service-order-totals.ts:89` usa só `item.cost_price` e grava `cost_price: costPrice` (0 quando ausente, linha 103). O restante do sistema usa `cost_price ?? cost_amount` (`lib/utils/employee-commission-engine.ts:332`, `server/utils/service-order-commissions.ts:112`, `OSItemsCard.vue:20`, `CreateModal.vue:202`).
Gatilho: `index.post.ts:181-193` recalcula a partir de `existingOrder.items` sempre que o corpo traz qualquer um entre `items`, `discount`, `apply_taxes` e `selected_taxes`, mesmo sem trazer os itens.
Impacto [H, depende de existirem itens com só `cost_amount`]: `total_cost_amount` cai para 0, então o lucro por OS fica inflado. Além disso, como `cost_price` passa a valer 0 em vez de nulo, o `??` da engine de comissão deixa de cair em `cost_amount`, e a base "lucro" da comissão fica inflada (comissão a maior).
Recomendação: o motor deve usar `cost_price ?? cost_amount`, como a engine, e manter os dois campos sincronizados.

### FA-04 (Média) Campos-espelho dos itens não são normalizados pelo servidor
Evidência [V]: o motor faz `...item` (`service-order-totals.ts:98`) e só sobrescreve `total_price`, `cost_price`, `unit_price` e `quantity`. `total_amount` e `cost_amount` ficam como o cliente enviou (o `CreateModal.vue:496-499` envia iguais, mas o servidor não garante). Os relatórios leem justamente esses campos: `sales-items.get.ts:314-324` (`item.total_amount`, `item.cost_amount`), `export-sales-items.post.ts:412-417` e `reports/commissions/[id].get.ts:124`.
Impacto: um cliente modificado ou legado pode gravar valor e custo de item divergentes do total recalculado, o que contraria o objetivo de B4 ("valores do cliente ignorados").
Recomendação: o motor deve gravar `total_amount = total_price` e `cost_amount = cost_price`.

### FA-05 (Média) "Custo com comissão" (sales-items/employees) x lucro por OS
Evidência [V]:
- Lucro por OS (B7, `profit-report-helpers.ts:152-156,172,181`) = `total_amount - total_cost_amount - total_taxes_amount - commission_amount`. `total_amount` já vem líquido de desconto (`service-order-totals.ts:109`).
- Sales-items (`sales-items.get.ts:395-399`): `totalCostWithCommission = custo do item + comissão do item` e `profit = totalValue - totalCostWithCommission`, com `totalValue` = valor bruto do item, antes do desconto e sem imposto. O slideover exibe esses números como "Custo com comissão" e "Lucro líquido" (`SalesItemsDetailSlideover.vue:403-414`).
- Employees (`employee-report.ts:295-297`): `profit = totalValue - totalCost - commissionCost`, sem desconto e sem imposto. O resumo (`:342-358`) usa `netSales = grossSales - osExpenses` (sem comissão e sem imposto), embora o comentário diga "Pelas OS profit formula scoped to one employee".

Diferenças por OS:
1. Impostos: entram no lucro por OS e ficam fora de sales-items e employees. Essa divergência nasceu com B7/D5.
2. Desconto: o lucro por OS usa o total líquido; os itens usam o valor bruto. A diferença já existia antes.
3. Origem da comissão: o lucro por OS usa `commission_amount` (o direito calculado, mesmo sem registros gerados); sales-items usa 0 quando a OS não tem registros persistidos (`sales-items.get.ts:340-346`).
4. Origem do custo: `total_cost_amount` vem de `cost_price`; sales-items usa `cost_amount` e, se faltar, `products.unit_cost_price`.

Conclusão: sim, divergem. A soma do "Lucro líquido" dos itens de uma OS supera o lucro da OS em (desconto + impostos), além das diferenças de origem de custo e comissão. Isso não é bug de cálculo isolado; é uma diferença de definição que não está rotulada. A correção exige decisão de negócio: alinhar a fórmula (ratear desconto e imposto por item, como `sales-item-commissions.ts:185-199` já faz para a base de comissão) ou renomear e explicar os rótulos. Atualizar também o comentário enganoso em `employee-report.ts:318`.

### FA-06 (Baixa) O sinal não reclassifica na hora
Evidência [V]: `down-payment.post.ts:13-21` mantém de propósito o `payment_status` como está e não chama `recalculateServiceOrderPaymentStatus`. Os outros fluxos de recebimento e estorno chamam. Pela D2, o sinal pode mudar o status. Hoje ele só muda quando ocorre uma edição de itens, desconto ou impostos (`index.post.ts:267-270`) ou outro recebimento. Resultado: duas OS iguais podem ter status diferentes dependendo do histórico de edição. Cabe ao usuário decidir se o down-payment deve reclassificar.

### FA-07 (Baixa) Recebido sem filtro de tipo
Evidência [V]: `service-order-payment-status.ts:43-50` não tem `.eq('type', 'income')`. Já `service-orders/[id].get.ts:47` filtra `income`. Hoje as despesas de comissão não carregam `service_order_installment_id` (`pay.post.ts:103-117`, `pay-commissions-bulk.post.ts:164-178`), então não há impacto confirmado. O filtro serve para proteção.

### FA-08 (Baixa) Alcance da guarda COM-44
Evidência [V]: `financial/[id].delete.ts:51-68` bloqueia com 409 só quando `existing.employee_financial_record_id` aponta para um registro `paid`, filtrando por `organization_id` e sem `deleted_at`. Os dois caminhos atuais de pagamento gravam esse campo. Despesas legadas ligadas só por `employee_financial_records.financial_transaction_id` [H] passariam pela guarda. A edição (PUT) do lançamento não foi auditada.

### FA-09 (Info, anterior ao diff) Saldo lido antes da reserva
`pay.post.ts:71-75` e `pay-commissions-bulk.post.ts:158-185` gravam `current_balance` absoluto calculado a partir de uma leitura anterior, o que permite atualização perdida com escritas concorrentes na conta. É risco aceito (COM-43). O diff não piora.

## Verificações conformes [V]
- B1, arredondamento: centavos inteiros e "meio para cima", com `toPrecision(15)` para tirar o ruído binário. Desconto limitado a [0, subtotal]. Imposto por taxa = round(total líquido × rate / 100), e o total de impostos é a soma das taxas já arredondadas. Custo é arredondado uma vez no total. Itens com quantidade ≤ 0 ou sem descrição/nome são descartados (comportamento igual ao do modal; descarta itens legados assim ao editar).
- B4: a comissão consome `discount` e `total_taxes_amount` recalculados (`index.post.ts:232-233`). `commission_amount` é sempre recalculado no servidor (`:238,246`), então o valor do cliente é ignorado. Chamada só de status não recalcula.
- B5: a criação nasce `pending` (`:336`). `payment_status` saiu do payload da edição. Derivação: recebido ≤ 0 dá `pending`; recebido ≥ total − 1 centavo dá `paid`; senão `partial`. Usa o total bruto e a taxa da maquininha fica fora. Total 0 sem recebimento dá `pending`. O plano de parcelas não é alterado (D3). Observação: depois de reclassificar, a comissão já liberada não é recalculada; só se marca como desatualizada (`commissionInputsChanged` com merge corrigido em `:345`).
- B6: whitelist de 7 status; `cancelled` só pelo fluxo próprio; reenviar o status atual é aceito.
- B7/D5: o custo inclui `total_taxes_amount` nos três pontos (período, evolução, top 10), e `taxesCost` aparece na resposta. É retroativo por decisão: os valores históricos mudam.
- A3/D8: total = pago + pendente, sem canceladas, no KPI, por funcionário e no export (`commissions.get.ts:143-150,170-178`; `export-commissions.post.ts:176-179`). "Gerado em" passa a usar o fuso BRT.
- A4: o pagamento individual aceita só `commission` e `bonus`.
- A5/D6: `commission-pay-account.ts` filtra `organization_id`, `deleted_at is null` e `is_active` em todas as leituras. Ordem: conta preferencial válida, senão a primeira por `account_name ASC`. Conta informada inválida dá 400. No bulk, a releitura da conta ganhou o filtro `deleted_at`, mas não `is_active` (se a conta for inativada entre a validação e o uso, o pagamento segue; risco mínimo).
- Tenant isolation: todas as consultas novas ou alteradas (`payment-status`, guarda COM-44, conta de pagamento, `organizations`) filtram a organização. Não encontrei vazamento.

## Ações recomendadas (dependem de aprovação; nada foi alterado)
1. Decidir a D2-2c (FA-01) e unificar a função de "recebido".
2. Rodar SELECTs de validação (D9) para FA-02 e FA-03 antes de publicar B5/B4.
3. Corrigir no motor o fallback `cost_price ?? cost_amount` e a sincronização dos campos-espelho (FA-03, FA-04), com testes dourados.
4. Decidir se as fórmulas e rótulos de sales-items e employees seguem o lucro por OS (FA-05).
5. Testes recomendados: parcela `partial` x fração de comissão; parcela legada com vínculo só por `financial_transaction_id`; item só com `cost_amount` editado via `discount`; sinal seguido de edição.
