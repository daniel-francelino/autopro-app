# Plano de implementação: visão "Anual" em Itens vendidos

Data: 2026-12-23. Situação: **Fases 1 a 4 implementadas em 2026-12-25**; da validação final faltam o ambiente local, a revisão de tela e a medição de tempo (itens 2 a 4). Sem migração de banco.
Produto, tela e regras de cálculo: [sales-items-annual-view-spec.md](../product/sales-items-annual-view-spec.md). Este documento trata só de como construir.
Base: leitura de código. Nenhum teste foi executado.

## 0. Premissas

Enquanto as decisões da seção 7 da especificação não forem revistas, vale a recomendação de cada uma: regra atual de atribuição ao funcionário, total consolidado, sem comparação com ano anterior, sem exportação, comissão lançada.

A decisão 1 (de quem é a venda) é a única que muda o cálculo. Confirmar antes da Fase 2.

## Fase 1: extrair o cálculo, sem mudar comportamento

Hoje toda a lógica vive dentro de `server/api/reports/sales-items.get.ts`.

1. Rodar `pnpm test` e registrar o resultado antes de mexer (comparar com `docs/testing/known-failures.md`).
2. Criar `server/utils/sales-items-rows.ts`:
   - `loadSalesItemsData(supabase, organizationId)`: as seis consultas paginadas (OS, clientes, funcionários, produtos, categorias, lançamentos);
   - `buildSalesItemRows(data, filters)`: filtro de OS e expansão dos itens (rateio, custo, comissão, responsáveis, filtros de item).
3. O endpoint atual passa a chamar as duas funções. Busca, agrupamento por OS, ordenação, paginação, detalhe e resposta ficam onde estão.

**Pronto quando:** `tests/fast/reports/reports-customers-sales-items.test.ts` e os testes de acesso passam **sem alteração**.

`export-sales-items.post.ts` tem uma cópia própria desse cálculo. Unificar está **fora deste plano**; registrar em `docs/engineering/pending.md`.

## Fase 2: agregação mensal e endpoint

1. `server/utils/sales-items-annual.ts`, funções puras:
   - agrupa as linhas por mês (`date` já vem como dia de Brasília no escopo "Por OS concluída");
   - devolve 12 meses com `status` (`realized`, `partial`, `future`), reaproveitando `monthStatus` e `parseAnnualYear` de `report-annual.ts`;
   - mês futuro: valores `null`;
   - somas em `roundMoney`; margem por razão das somas; Nº de OS por OS distinta.
2. `server/api/reports/sales-items-annual.get.ts`
   - Parâmetros: `year`, `responsibleIds`, `categoryIds`.
   - Proteção, igual ao atual: `requireAuthUser`, `requireOrgPermission('reports.sales')`, `resolveOrganizationId`, `enforceReportAccess(org, 'sales-items')`.
   - Período: 01/01 a 31/12, escopo `completed`.
   - Resposta:

```ts
{
  year, asOf,
  months: [{ month, status, orderCount, quantity, revenue, cost, grossGain, commission, netGain, margin }],
  totals: { orderCount, quantity, revenue, cost, grossGain, commission, netGain, margin },
  uncategorizedRevenue, // só com filtro de categoria; senão null
  filters: { availableResponsibles, availableCategories }
}
```

`filters` é necessário porque a aba Anual não chama a lista, que hoje fornece as opções. `uncategorizedRevenue` é calculado com os mesmos filtros de funcionário, sem o de categoria.

3. Funcionários excluídos com venda no ano entram em `availableResponsibles` com "(inativo)" e têm o nome resolvido. Isso exige carregar os excluídos **só nesta rota**, sem mudar a lista atual.

## Fase 3: tela

| Arquivo | Mudança |
|---|---|
| `app/pages/app/reports/sales-items.vue` | Terceira aba `annual`; renderiza a visão anual no lugar de filtros, cartões e tabela atuais |
| `app/components/reports/sales-items/SalesItemsAnnualView.vue` (novo) | Filtros, cartões, gráfico, tabela, carregamento, erro e ano sem dados. Estrutura de `annual/AnnualView.vue` |
| `app/components/reports/sales-items/SalesItemsAnnualChart.vue` (novo) | Barras de Venda e Ganho líquido. O `AnnualChart.vue` do Lucro é específico (meta e margem) e não deve ser alterado |

Cuidados na página atual:

- `scope` hoje trata qualquer valor diferente de `custom` como `completed`. Com `salesView=annual` é preciso **não** buscar a lista nem a comissão estimada (`useSalesItemsCommissionEstimate` ficaria ativo).
- Reaproveitar os parâmetros de URL `employees` e `categories`, para os filtros acompanharem a troca de aba. Ano em `year`, sem persistir no navegador.
- Clique no mês: `salesView=completed` e `from`/`to` do mês, mantendo os filtros. Limpar antes os filtros ocultos na aba Anual (cliente, OS, custo, pagamento, busca), senão a lista não bate com a linha clicada.
- O botão de exportar não aparece na aba Anual.
- `salesView` é lembrado no navegador; isso é esperado.

## Fase 4: testes e documentação

Testes (usar `tests/support/reports-world.ts`):

| Arquivo | Casos |
|---|---|
| `tests/fast/lib/sales-items-annual.test.ts` (novo) | Virada de mês em Brasília; OS sem data de conclusão; mês futuro `null`; margem sem venda; soma dos meses = total ao centavo |
| `tests/fast/reports/reports-customers-sales-items.test.ts` | Total anual = lista de 01/01 a 31/12 com os mesmos filtros; dois funcionários no mesmo item contam uma vez; dois filtros de categoria; item sem categoria; OS de outra organização fora |
| `tests/fast/access/phase7b-read-guards.test.ts` | Incluir a nova rota; starter recebe 403 |

Documentação:

- `app/constants/page-help/sales-items.ts`: seção sobre a aba Anual e a regra de atribuição ao funcionário.
- `docs/security/access-control-route-map.md`: linha da nova rota.

## Validação final

1. `pnpm test`, `pnpm lint`, `pnpm typecheck` (comparar com a linha de base).
2. Ambiente local (`pnpm dev:stack:up`, `pnpm dev:stack:seed`): conferir um funcionário em um ano contra a lista atual e a Venda sem filtros contra a aba Anual do Lucro.
3. Revisão de tela em celular e desktop (`/design-review`).
4. Medir o tempo do endpoint com o maior volume disponível.

## Entrega

Branch `feature/<ticket>/sales-items-annual-view`. A Fase 1 pode ir em um PR próprio (refatoração isolada, fácil de revisar); as Fases 2 a 4 em outro.

## Riscos

| Risco | Mitigação |
|---|---|
| A refatoração altera números do relatório atual | Fase 1 separada, testes existentes sem alteração |
| Cliente entende a venda do funcionário de outro jeito | Confirmar a decisão 1 e explicar na tela |
| Lista e exportação divergirem da visão anual | Anual usa o mesmo cálculo da lista; a cópia da exportação fica registrada como pendência |
| Lentidão em organizações grandes | Medir; otimizar só se necessário |
