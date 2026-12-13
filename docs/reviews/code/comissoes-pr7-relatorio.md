# Revisão de código: PR-7 comissões (US-12, P1-6, P1-7)

Data: 2026-11-15. Revisor independente, somente leitura. Evidência verificada [V] em arquivo lido; hipótese [H].
Validação executada: `npx vitest run tests/fast/reports` = 3 arquivos, 98 passam, 2 expected fail (KF-32 e outro `it.fails` pré-existente).

## Veredicto: APROVADO COM RESSALVAS (sem bloqueantes)

## Achados

| ID | Sev. | Achado | Evidência |
|---|---|---|---|
| R7-01 | Maior (não bloqueante) | Exportação diverge da tela. `export-commissions.post.ts` exige OS com `entry_date` para todo registro, então bônus (sem OS) nunca é exportado, enquanto a tela inclui bônus por `reference_date`. O "Total da Comissão" do export soma todos os itens (inclui bônus quando "Todos" e `cancelled`) sem `roundMoney`, ao contrário do KPI (só `commission`). Pré-existente, mas o critério KPI = gráfico = itens = exportação não vale para a exportação. | export-commissions.post.ts:105-108, 172, 207; commissions.get.ts:97-107, 151-158 |
| R7-02 | Menor | Detalhe `GET /reports/commissions/:id` busca o registro principal sem `deleted_at is null`; um registro excluído continua abrindo por id (relacionadas e OS já filtram). Não aparece na lista. Recomendado `.is('deleted_at', null)` (404). | [id].get.ts:150-155 (vs 187) |
| R7-03 | Menor | `total` do KPI inclui `cancelled`, enquanto paid e pending não; `total != paid + pending` quando há cancelada. Consistente entre KPI e gráfico, mas pode confundir; confirmar com o produto (D-2). | commissions.get.ts:152-158, 179-181 |
| R7-04 | Menor | Leitores fora do escopo da PR ainda divergem: `employee-report.ts:180` e `EmployeesFilters.vue:92` mantêm `no_payment_method` x `no_payment` (já registrado como fora de escopo). `export-sales-items.post.ts:363` e `sales-items.get.ts:237` já filtram `deleted_at` [V para sales-items.get]. Sugestão: reaproveitar `matchesPaymentMethodFilter` em outra PR. | employee-report.ts:180 |
| R7-05 | Info | Arredondamento: soma final por `roundMoney` (toFixed(2)); soma bruta de floats e meia-acima de `toFixed` tem o limite binário (ex.: 10.005 pode virar 10.00). Aceitável; KPI e gráfico usam o mesmo helper, e a soma das fatias do gráfico pode diferir 0,01 do KPI por arredondamento por funcionário (D-3). | commissions.get.ts:152-158, 184-189 |

## Verificações pedidas

- deleted_at: lista (`commissions.get.ts:72`), exportação (`export-commissions.post.ts:77`) e relacionadas do detalhe (`[id].get.ts:187`) filtram via `nullColumns`/`.is`. OK. Exceção: R7-02. `fetchAllOrganizationRows` aplica `.is(col, null)` por coluna (supabase-pagination.ts:56-58) e paginação própria, sem limite de 1000 linhas silencioso. OK.
- KPI = gráfico: ambos usam `commissionOnlyRecords`; gráfico agora exclui bônus e `pending` só soma `status==='pending'` (commissions.get.ts:173-181). `statusDistribution` usa os valores do KPI. OK. Itens: `count` e items incluem bônus em "Todos" (decisão de design em comentário). Exportação: R7-01.
- Filtro de pagamento: `matchesPaymentMethodFilter` (report-helpers.ts:76-81). null, undefined, '' e espaço viram `no_payment`; token `no_payment_method` e `no_payment` casam; métodos reais comparados por igualdade; lista vazia retorna true. Sem regressão para filtros de método real. Usado nos dois lugares (tela e exportação), não nos outros consumidores (nenhuma regressão neles).
- Front x CHECK: CHECK de `service_orders.payment_method` = pix, cash, credit_card, debit_card, check, bank_slip, transfer, no_payment (20240101000018:77-86). Opções do front agora: cash, pix, credit_card, debit_card, transfer, bank_slip, check, no_payment_method. Cobertura completa; `bank_transfer` (inexistente) removido. OK. Usuários com filtros salvos/URL com `bank_transfer` passam a obter vazio (H, baixo impacto).
- `cancelled` deixa de contar como pendente no gráfico: decisão correta. KPI já fazia `status==='pending'` antes; o gráfico era o divergente (cancelada caía em pending). US-12 exige soma do gráfico = KPI. Ver R7-03 sobre o total.
- Tenant isolation: todas as leituras com `organization_id`; helper puro; `[id].get` mantém `.eq('organization_id')`. OK.
- Paginação/limites: tela usa paginate existente; sem mudança. OK.
- Consumidores: `EmployeesFilters.vue` e `employee-report.ts` intactos (sem regressão; R7-04). `commissions.vue` troca mensagem de erro de pagamento (escopo PR-1).

## Testes
`tests/fast/reports/commissions-report-us12.test.ts` cobre P7-06/07/09 e consistência de tokens; guardas estáticas contra a lista do CHECK. Não cobre R7-01 nem R7-02 (recomendado adicionar quando corrigidos).
