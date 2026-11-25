# Auditoria: Relatório de Lucro (análise para reformulação)

Data: 2026-11-24. Escopo: leitura apenas, nenhum código alterado. Evidência = lido no código; hipótese = marcado como tal. Nada foi executado contra Postgres (RPCs 117-128 seguem não aplicadas/validadas, conforme `docs/engineering/annual-report-implementation.md:5`).

## 1. Como o lucro é calculado hoje

Página `app/pages/app/reports/profit.vue` tem 3 modos (`mode`, linha 74): `cash_flow` (default), `by_order`, `annual`. Cada um tem fonte, data e filtros diferentes, então "Lucro" tem 3 significados.

### 1.1 Modo "Fluxo de Caixa" (default)
- Endpoint `server/api/reports/profit-cash-flow.get.ts`; cálculo `calculateCashFlowFromTransactions` (`server/utils/profit-report-helpers.ts:74-96`).
- Receita = soma de `financial_transactions.type='income'`; Custo = soma de `type='expense'`; Lucro = Receita - Custo; Margem = Lucro/Receita (0 se receita=0) (`:92-95`).
- Data usada: **`due_date`** para tudo (`:81,87`), não `payment_date`.
- Status: exclui `cancelled`; filtro de UI Pago/Pendente via `matchesStatusFilters` (default `['paid']`, `profit.vue:72`). `partial/overdue/qualquer outro` viram `pending` (`report-helpers.ts:173-179`).
- Sem filtro de grupo de despesa: **inclui investimento, dívidas, retirada do sócio, "peças e materiais"** (grupos `inResult:false`, `lib/utils/expense-groups.ts:5,13-15`).
- Carrega TODAS as linhas da organização e filtra em JS (`profit-cash-flow.get.ts:35-40`), sem RPC.
- Comissões: só aparecem se já pagas (viram expense "Salários" via `pay.post.ts`/`pay-commissions-bulk.post.ts`, segundo `docs/reports/profit-report.md:114`). Comissão pendente/a lançar NÃO entra.
- Custo de peças das OS (`total_cost_amount`) NÃO entra (não gera transação financeira; `docs/reports/profit-report.md:136`). Logo o "lucro" de caixa ignora CMV.
- Estornos: transação deletada (soft delete) é excluída via `deleted_at` (`nullColumns`); `financial/[id].delete.ts` reverte recebimento de OS por `reverseServiceOrderReceipt`. Não há tratamento de "estorno" como linha negativa; é só sumiço da linha. Evidência parcial (li só o cabeçalho do delete).
- Tenant: `resolveOrganizationId` + `fetchAllOrganizationRows(organizationId)` (`:19,35`); permissão `reports.profit` (`:17`).

### 1.2 Modo "Pelas OS"
- Endpoint `profit-by-order.get.ts`; `calculateByOrderPeriodData` (`profit-report-helpers.ts:138-159`).
- Receita = Σ `total_amount`; Custo = Σ `total_cost_amount` (peças) + `total_taxes_amount` + `commission_amount`; Lucro = Receita - Custo (`:152-157`).
- Data: **`entry_date`** (`:146`), não `completion_date`.
- Status: exclui `cancelled` (`profit-by-order.get.ts:46`); filtro de status da OS (default completed/invoiced/delivered, `profit.vue:75`); filtro de pagamento da OS (default vazio). Se o usuário limpar o filtro, `estimate` entra na receita (comentário "decisão adiada" `:44-45`).
- `commission_amount` é o direito total da OS (pago, pendente e não lançado juntos), independente de pagamento/liberação (modos `full`/`proportional` de `report-overview-commissions.ts:83-92` são ignorados).
- Não inclui despesas gerais (aluguel, salários fixos...). O próprio doc admite: "pode ter margem ótima e fechar no vermelho" (`docs/reports/profit-report.md:95`).
- Também carrega todas as OS da org e agrega em JS (`:38-43`).

### 1.3 Modo "Anual"
- `AnnualView.vue` + `server/api/reports/annual.get.ts`; RPC `report_annual_monthly` (mig. 128) + `report_overview` (projeção) + `computeOverviewCommissions`.
- Realizado por mês: Venda (OS completed/invoiced/delivered por `COALESCE(completion_date, entry_date)`) - Custo OS (`total_cost_amount`) - Comissões pagas - Despesas pagas em Resultado (por `COALESCE(payment_date, due_date)`, excluindo grupos fora do Resultado) (mig. 128:34-102). Projeção do ano = Visão Geral de 01/01 a 31/12 (`annual.get.ts:44-65`).
- Comissões pagas são subconjunto das despesas pagas (grupo `personnel` ligado a `employee_financial_records` commission), separado em `buildAnnualReport`.

### 1.4 Referência: Visão Geral (fonte de verdade de "lucro")
`server/api/reports/overview.get.ts:167-178`:
- `totalCosts = paidExpenses + itemsCost`; `netProfit = grossRevenue - totalCosts`.
- `estimatedCosts = pendingExpenses + estimatedItemsCost + (comissões pendentes + a lançar)`; `estimatedProfit = estimatedRevenue - estimatedCosts`; `projectedProfit = netProfit + estimatedProfit`.
- Receita por competência da conclusão; despesas PAGAS por `payment_date`, PENDENTES por `due_date`; grupos fora do Resultado excluídos (mig. 117:55-96).
- Não subtrai `total_taxes_amount` das OS (hipótese a confirmar: impostos da OS não aparecem em nenhuma linha de `overview.get.ts`).

## 2. Falhas e ambiguidades

| ID | Severidade | Achado | Evidência |
|---|---|---|---|
| PR-01 | Alta | Três "lucros" diferentes na mesma tela, com datas, bases e custos distintos; só o Anual bate com a Visão Geral. O usuário não tem como saber qual é "o lucro do mês". | 1.1, 1.2, 1.3 |
| PR-02 | Alta | Caixa usa `due_date` e inclui grupos fora do Resultado (investimento, dívida, retirada). A Visão Geral e o Anual usam `payment_date` para pagos e excluem esses grupos; o Custos também separa (`costs-profit.get.ts:21,185-188`). Mesma despesa paga cai em mês diferente e custo diverge. | `profit-report-helpers.ts:81,87` vs mig. 117:67,90 |
| PR-03 | Alta | Lucro de Caixa omite CMV (peças da OS) e comissão pendente: superestima lucro. Receita é recebimento (income), custo é despesa; é saldo de caixa, não lucro, mas o card se chama "Lucro". | `profit-report.md:136`; `ProfitSummary.vue` rótulos Faturamento/Custos/Lucro |
| PR-04 | Alta | "Pelas OS" usa `entry_date`; Visão Geral/Anual usam `completion_date` (fallback entry). OS aberta em dezembro e concluída em janeiro cai em meses diferentes, e o default (completed...) mistura OS concluídas por data de entrada. Receita não reconcilia com a Visão Geral para o mesmo mês. | `profit-report-helpers.ts:146` vs mig. 117:55-58 |
| PR-05 | Média | "Pelas OS" desconta `total_taxes_amount` e `commission_amount` integral (incluindo não liberada), mas Visão Geral/Anual não descontam impostos da OS e só contam comissão paga (+ pendente/a lançar como estimado). Margens divergentes e sem previsão/realizado separados. | `:152-157` vs `overview.get.ts:167-171` |
| PR-06 | Média | Sem noção de previsto: Fluxo de Caixa "Pendente" é filtro excludente (Pago OU Pendente), sem somar realizado + a pagar/receber. Receita prevista (OS em andamento, parcelas a vencer) não existe no Lucro; existe na Visão Geral (`estimatedRevenue`). Raiz da queixa do usuário. | `profit.vue:72`, `overview.get.ts:173-177` |
| PR-07 | Média | Datas por JS com fuso do processo: `new Date('YYYY-MM-DDT00:00:00')` e `parseDateEnd` T23:59:59.999 (`report-helpers.ts:30-40`), `cursor.setDate` na série diária. Visão Geral/Custos migraram para `dayKeyBRT`/`todayKeyBRT`. Risco de borda em servidor UTC (hipótese; não reproduzido). | `profit-report-helpers.ts:81,100-103` |
| PR-08 | Média | Performance/escala: ambos os endpoints baixam toda a história da organização (transações ou OS) e filtram em memória, recalculando duas vezes se há comparação. RPCs 117-128 já resolvem isso no banco. | `profit-cash-flow.get.ts:35`, `profit-by-order.get.ts:38` |
| PR-09 | Média | Receita de Caixa pode duplicar/divergir de OS: income por parcela/sinal tem `due_date` e `payment_date` próprios; filtro por `due_date` de income "paid" pode cair em mês diferente do recebimento real. Não há exclusão de income de fonte manual vs OS. | `:81-84`, `financial-income.ts:70-71` |
| PR-10 | Baixa | Ranking "OS mais lucrativas" só existe no modo Pelas OS; usa a mesma base com impostos+comissão total; sem aviso de que difere do lucro do topo. | `buildTopProfitableOrders :178-185` |
| PR-11 | Baixa | Cobertura de testes: `reports-consistency.test.ts` testa Caixa x Pelas OS e igualdade `overview.totalCosts == cash-flow costs` (linha 106-107) só por coincidência de fixture (não há dado fora-do-Resultado nem pagamento com data diferente). Não há teste de reconciliação Lucro x Visão Geral x Anual. | `reports-consistency.test.ts:62-119,226-242` |
| PR-12 | Baixa | Documentação desatualizada: `docs/reports/profit-report.md` ainda descreve a aba removida e referencia caminhos antigos; `enforceReportAccess(..., 'costs')` usado no Lucro (`profit-cash-flow.get.ts:20`) enquanto o Anual usa `'annual'` (no-op). | docs linha 3-5 |

Consistência por relatório (mesmo mês, mesmos dados):
- Lucro x Visão Geral: receita só coincide se a OS é concluída e entrada=conclusão; custos coincidem apenas se não houver grupo fora do Resultado, pagamento fora do mês de vencimento e OS com peças.
- Lucro x Anual: o Anual é o único alinhado à Visão Geral (paridade testada em `reports-annual.test.ts`, apenas contra referência em memória).
- Lucro x Custos: Custos usa `payment_date`/vencimento por status e separa grupos; Lucro/Caixa não.
- Lucro x Comissões: Comissões (pendentes/pagas por vigência `due_date`, migs. 121,123-126) não entram como pendente no Lucro Caixa; entram inteiras (sem ratio de liberação) no Pelas OS.

## 3. Dados/RPCs reutilizáveis e lacunas

Reutilizáveis (todas SECURITY INVOKER, EXECUTE só `service_role`, filtram `organization_id`; backend valida permissão):
- `report_overview(org, from, to, excluded_groups)` (117): receita realizada/estimada, custo peças realizado/estimado, despesas pagas/pendentes em Resultado, `expensesByGroup`, `byStatus`, série diária. Serve para o mês.
- `report_overview_payments` (120): recebido e a receber das OS finalizadas; adiantamentos em OS em andamento.
- `computeOverviewCommissions` (`server/utils/report-overview-commissions.ts`): comissões pagas/pendentes/a lançar (inclui separação liberável x aguardando recebimento).
- `report_overview_monthly` (122): receita e custo por mês (12 meses).
- `report_annual_monthly` (128): receita, custo OS, comissões pagas, despesas pagas, nº OS por mês de um ano.
- `buildAnnualProjection`/`buildAnnualReport` (`server/utils/report-annual.ts`): fórmulas de realizado/parcial/futuro/projeção.
- Pendente de aplicar/validar: migs. 117-128 estão como untracked/não aplicadas no git status; validar em banco antes de depender.

Lacunas:
1. Série diária do realizado + previsto para um mês (o `daily` de 117 só traz realizado; despesas pendentes por `due_date` e receita a receber por dia não são devolvidas por dia).
2. Receita a receber por vencimento (parcelas `service_order_installments` / income pendente com `due_date` no mês): `report_overview_payments` dá total, mas sem calendário diário/semanal nem vencido x a vencer (decisão de produto pendente, mig. 120:14).
3. Impostos da OS (`total_taxes_amount`): existe só em Pelas OS; decidir se é custo do resultado e, se sim, incluir nos três relatórios.
4. Caixa realizado (entrada/saída por `payment_date`) como linha separada de lucro: não há RPC; hoje o Caixa filtra por `due_date`.
5. Comissões por mês de vigência (`due_date` de `employee_financial_records`, mig. 125-126) para o previsto mensal: Visão Geral usa competência da OS; o Anual usa mês do pagamento. A regra de data da comissão prevista precisa ser decidida (V3 do anual).
6. Estorno de recebimento: sem sinal explícito; só soft delete. Para "receita líquida de estornos" seria preciso decidir (hipótese: basta `deleted_at`).

## 4. Recomendações

### 4.1 Estrutura (produto)
Substituir os modos `cash_flow`/`by_order` por **Mensal** e **Anual**, ambos com a mesma fórmula da Visão Geral (fonte única):
- **Mensal** (seletor de mês, default mês corrente BRT): cards Realizado, A realizar (previsto) e Projetado do mês; tabela/gráfico diário com realizado + previsto; quebra por grupo de despesa (pagas/pendentes), comissões (pagas/pendentes/a lançar), impostos; comparação com o mês anterior.
- **Anual**: manter `AnnualView` e ligar o drill-down de um mês à view Mensal.
- Opcional: caixa como bloco separado ("Entradas e saídas por data de pagamento") com rótulo explícito de que não é lucro; "Pelas OS" vira ranking/margem por OS dentro do Mensal ou do relatório de vendas.

### 4.2 KPIs (definições únicas)
- Receita realizada = Σ total_amount das OS completed|invoiced|delivered, mês de `COALESCE(completion_date, entry_date)`.
- Receita prevista = OS open|in_progress|waiting_for_part por `entry_date` (estimativa; orçamento/cancelada fora).
- Custo realizado = custo peças das OS concluídas + despesas pagas em Resultado (por `COALESCE(payment_date, due_date)`) (comissões pagas já dentro, mostrar separadas).
- Custo previsto = despesas pendentes em Resultado (por `due_date`) + custo peças das OS em andamento + comissões pendentes + a lançar.
- Lucro realizado, previsto e projetado; margem sobre a receita correspondente (null, não 0, sem receita).
- KPIs de apoio: recebido x a receber das OS concluídas (120), ponto de equilíbrio (despesas fixas em Resultado / margem de contribuição), ticket médio, nº OS, % custo de peças, % comissão, fora do Resultado informativo (investimento, dívida, retirada) separado.
- Decidir e documentar: impostos da OS (PR-05) e se comissão a lançar é estimativa ou custo.

### 4.3 Agregações e regras de data
- Fazer a agregação mensal/diária no banco (nova RPC `report_profit_monthly` reaproveitando CTEs de 117/122/128, ou estender 117 com série diária de previsto) em vez de baixar tabelas inteiras. Reusar `EXCLUDED_EXPENSE_GROUPS` de `lib/utils/expense-groups.ts` (fonte única).
- Datas: dias civis `YYYY-MM-DD` em BRT (`dayKeyBRT`, `todayKeyBRT`), sem `new Date()` sobre strings; mês parcial/futuro seguindo `report-annual.ts` (futuro = null).
- Receita competência (conclusão), despesa paga por pagamento, pendente por vencimento: igual à Visão Geral.
- Manter tenant: toda RPC com `p_organization_id` resolvido no servidor (`resolveOrganizationId`), `reports.profit`, nunca parâmetro de org vindo do cliente, EXECUTE apenas `service_role`.
- Manter dinheiro com `roundMoney` e valores em centavos nos testes.

### 4.4 Testes de regressão (sugeridos)
1. Reconciliação: para um mês, Lucro Mensal realizado = `overview.netProfit` do mesmo mês; projetado = `overview.projectedProfit`; soma dos 12 meses mensais = Anual do ano (realizado).
2. Datas: OS concluída em 31/01 e entrada em 30/12 (mês de conclusão); pagamento em 01/02 de vencimento 31/01 (mês do pagamento); legado sem `completion_date`/`payment_date` (fallback e contador).
3. Grupos fora do Resultado (investimento, dívida, retirada, peças) não alteram lucro, aparecem no informativo.
4. Comissão paga (despesa) não duplica com comissão pendente/a lançar; estimada só soma pendente + a lançar.
5. Status: cancelada e orçamento fora; `partial/overdue/null` tratados como pendente; despesa `cancelled` fora; `deleted_at` fora (OS, transação, comissão).
6. Estorno: recebimento revertido (`reverseServiceOrderReceipt`) reduz recebido e não afeta receita de competência.
7. Isolamento de organização: dados de duas orgs, resposta só da org do usuário; 401/403 sem `reports.profit`.
8. Divisão por zero (receita 0 -> margem null), mês sem movimento, mês futuro, ano bissexto, virada de ano.
9. Fuso: execução com `TZ=UTC` e `TZ=America/Sao_Paulo` devem produzir o mesmo resultado nas bordas (23:30 BRT do último dia).
10. SQL real: aplicar migs. 117-128 em banco local e comparar RPC x referência em memória (`tests/support/report-annual-monthly-reference.ts`), hoje apenas simulado.

### 4.5 Migração segura
- Manter os endpoints atuais até a nova view ser validada; documentar a mudança de números históricos (modo Pelas OS muda de `entry_date` para conclusão e de impostos).
- Atualizar `docs/reports/profit-report.md` (seção histórica) e o teste `reports-consistency.test.ts` que hoje assume as duas abas.

## 5. Limitações desta análise
- Não executei SQL nem testes; leituras de `report-revenue-base.ts`, `financial-income.ts`, `[id].delete.ts` e `ProfitCharts/ProfitFilters.vue` foram parciais.
- Impostos da OS e estorno (PR-05, item 6 das lacunas) precisam de confirmação do negócio.
