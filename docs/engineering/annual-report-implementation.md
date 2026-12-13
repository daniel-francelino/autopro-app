# Acompanhamento anual: implementação (MVP)

Data: 2026-11-24. Spec: `docs/product/annual-report-spec.md` (D-01..D-20). Contexto: `docs/reporting/audits/2026-11-24-annual-report-analysis.md`, `docs/business/annual-report-case-study.md`.

Status: implementado em working tree, sem commit. **A migration 128 NÃO foi aplicada em nenhum banco** e não foi executada contra Postgres real. A paridade foi testada só contra uma referência em memória do SQL.

## Arquivos

Criados:
- `supabase/migrations/20240101000128_create_report_annual_monthly_rpc.sql`: RPC `report_annual_monthly(p_organization_id, p_year, p_excluded_groups)`, SECURITY INVOKER, EXECUTE só `service_role`.
- `server/utils/report-annual.ts`: cálculo puro (fórmulas, totais por razão das somas, acumulado, projeção, status parcial/futuro, validação de `year`).
- `server/api/reports/annual.get.ts`: `GET /api/reports/annual?year=`.
- `app/components/reports/annual/AnnualView.vue` (conteúdo da view, renderizada em `app/pages/app/reports/profit.vue` quando `mode === 'annual'`), `app/components/reports/annual/AnnualChart.vue`. A antiga página `annual.vue` foi removida; `nuxt.config.ts` (`routeRules`) redireciona `/app/reports/annual` para `/app/reports/profit?mode=annual`.
- `tests/fast/reports/reports-annual.test.ts` (33 testes), `tests/support/report-annual-monthly-reference.ts` (referência em memória do SQL).

Alterados (mínimo):
- Menu: sem item próprio. O relatório é a aba "Anual" do Lucro (`ProfitFilters.vue`, `mode`), permissão `REPORTS_PROFIT` / `reports.profit` (também exigida pelo endpoint). No modo anual o Lucro não busca `profit-cash-flow`/`profit-by-order` e oculta período, comparação e status.
- `tests/support/fake-supabase.ts`: registra a RPC nova no fake (3 linhas).
- `tests/fast/access/bl09-report-pages-permission.test.ts`: inclui a página `annual` (o teste enumera todas as páginas de relatório).

## Decisões de implementação

- Comissão paga: mesmo critério do grupo sintético "commissions" da RPC 117: despesa paga em Resultado, grupo original `personnel`, ligada a `employee_financial_records` `record_type='commission'` não excluído. Não separa comissão de outros salários além disso (salário avulso fica em "Despesas pagas"). Comissão em outro grupo que não `personnel` também fica em "Despesas pagas", como na Visão Geral. Contingência "Pessoal" da spec não foi necessária.
- A RPC devolve `paid_expenses_in_result` incluindo comissões; o util separa (`paidExpenses = in_result − commissions`), então Custo OS + Comissões + Despesas = `totalCosts` da Visão Geral.
- `year` ausente = ano corrente (BRT). Inválido (não 4 dígitos inteiros, fora de 2000..2100, array, vazio com espaços) = 400.
- `enforceReportAccess(orgId, 'annual')` é chamado (D-12), mas hoje **é no-op**: a função só restringe `debtors/customers/costs/sales-items`. Não foi adicionado `annual` ao conjunto restrito (seria decisão de plano, V8). A Visão Geral também não restringe.
- Projeção do ano: `report_overview` (01/01-31/12) + `computeOverviewCommissions`, com as mesmas contas de `overview.get.ts`, reescritas em `buildAnnualProjection` (o overview não foi refatorado para não tocar em código alheio). Se a RPC falhar, `projection = null` (UI avisa, realizado segue); se só as comissões falharem, `commissionsIncluded=false` e a UI avisa. Risco: se a regra de projeção da Visão Geral mudar, atualizar os dois lugares (a invariante é coberta por teste).
- Meses futuros: todos os valores `null` (UI "—"). Mês parcial soma nos totais; futuro não.
- Melhor/pior mês: só meses `realized` com venda (parcial fora, por margem incompleta). Escolha conservadora.
- "Acumulado": implementado como coluna "Margem acum." por mês (não como linha), com o acumulado de venda e líquido na resposta (`months[].accumulated`).
- Gráfico: `ChartsBar` não suporta barras + linha + eixo secundário. Criado `AnnualChart.vue` (ApexCharts misto, mesmo estilo), eixo secundário 0-60%, meta tracejada; meses futuros e sem venda vêm `null`.
- Meta: campo na sessão (0 a 100, 1 casa; vazio/fora do intervalo mostra erro e mantém o último valor válido); Δ meta recalculado no cliente. `deltaVsTarget` existe em `server/utils/report-annual.ts` e é testado; a página repete a subtração (não importa código de servidor).
- Troca de ano rápida (AC-10.4): `useAsyncData` com chave por ano; resposta antiga não sobrescreve. Seletor desabilitado durante o carregamento.
- Sem cache (ANU-12), sem exportação, sem cenários, sem piso/SEM NOTA.

## Testes executados (reais)

- `npx vitest run tests/fast/reports/reports-annual.test.ts tests/fast/access/bl09-report-pages-permission.test.ts tests/fast/reports/reports-overview-monthly.test.ts`: 51 passaram.
- ESLint nos arquivos novos/alterados: sem erros.
- `nuxt typecheck`: sem erros nos arquivos do relatório anual (o projeto tem erros preexistentes em outros arquivos, p.ex. reports/index.vue, debtors, employees; não tocados).

Cobertura do arquivo novo: fórmulas; comissão no mês do pagamento (pendente fora); legado (OS sem conclusão, pagamento sem data); exclusões (andamento, cancelada, orçamento, excluída, grupos fora do Resultado, pendentes); fronteiras (31/01, 01/02, 31/12, 01/01); margem null sem venda; razão das somas vs média; acumulado = Visão Geral 01/01..fim do mês; paridade mensal com a Visão Geral (venda, custos, líquido, margem, Custo OS, comissões = grupo "Comissões"); projeção = Visão Geral do ano e `projectedRevenue − venda = estimatedRevenue`; parcial/futuro/ano futuro/ano vazio; validação de `year`; 401, 403, isolamento de org, falha da RPC = 500.

## Não validado / pendências

- Migration 128 não aplicada e SQL não executado em Postgres. Antes do merge: aplicar em banco local/homologação e comparar `report_annual_monthly` com `report_overview` por mês num ano real.
- Sem E2E nem verificação visual em navegador (360 px, tooltips, gráfico). Fazer revisão de tela (`/design-review`).
- Sem teste de permissão por página no runtime (só o teste estático de `requiredPermission`).
- Validações com o cliente (não bloqueiam): V1 dupla contagem de comissão na planilha; V2 Custo OS inclui terceiros?; V3 comissão no mês do pagamento ou da OS?; V4 meta fixa ou por ano/mês?; V5 Dez sem projeção mensal; V6 SEM NOTA/GARANTIAS/THIAGO; V7 piso/diferença; V8 exigir licença/plano (hoje no-op); V9 centavos para conciliar.
- ANU-11: meses antigos podem mudar quando a regra de data de pagamento histórica for corrigida.
