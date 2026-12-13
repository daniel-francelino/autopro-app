# Auditoria de relatorios: Clientes, Devedores, Itens vendidos, Visao geral e Dashboard

Data: 2026-11-16. Escopo: somente leitura (codigo). Nada foi executado nem alterado, e nenhum teste rodou.
Arquivos: `server/api/reports/{customers,debtors,sales-items,overview,dashboard-stats}.get.ts`, `export-sales-items.post.ts`, `server/utils/report-helpers.ts`, `app/pages/app/reports/{customers,debtors,sales-items,index}.vue`, `app/composables/useReportDateRange.ts`.
Convencao: "Verificado" = lido no codigo. "Hipotese" = depende de dado/ambiente nao inspecionado.
Cobertura existente: `tests/fast/reports/reports-consistency.test.ts` (R1-R20 cobrem overview, dashboard e devedores; nao cobrem clientes, itens vendidos nem o export).

## Resumo

| Sev | Qtd | IDs |
|---|---|---|
| Alta | 3 | RPT-01, RPT-02, RPT-03 |
| Media | 9 | RPT-04 a RPT-12 |
| Baixa | 7 | RPT-13 a RPT-19 |

## Achados

### RPT-01 (Alta) Export de itens vendidos sem gate de plano Pro
- Evidencia: `export-sales-items.post.ts:316` chama so `requireOrgPermission(..., 'reports.sales')` e nao chama `enforceReportAccess`. O endpoint de listagem chama `enforceReportAccess(organizationId, 'sales-items')` em `sales-items.get.ts:170`. `ACTION_PLAN_REQUIREMENTS` em `server/utils/require-org-permission.ts:9-21` nao tem `reports.sales`.
- Impacto: org Starter com a permissao `reports.sales` baixa os mesmos dados que a listagem bloqueia (403). Verificado.
- Teste: org Starter, POST `/api/reports/export-sales-items` deve retornar 403, igual ao GET `/api/reports/sales-items`. Estender `phase7a-export-guards.test.ts`.

### RPT-02 (Alta) Itens vendidos e Clientes incluem OS cancelada e orcamento no faturamento
- Evidencia:
  - `sales-items.get.ts:253-278` so filtra por status quando o usuario escolhe. `summary` (`:505`) soma tudo, inclusive `cancelled` e `estimate`. O export (`export-sales-items.post.ts:380-390`) faz o mesmo.
  - `customers.get.ts:50` exclui apenas `cancelled`. `estimate` e OS abertas entram em `totalSpent`, `averageTicket` e `summary.totalRevenue` (`:69`, `:94`).
  - Overview e dashboard usam so completed/invoiced/delivered (`overview.get.ts:63`, `dashboard-stats.get.ts:116`). Devedores exclui cancelled/estimate (`debtors.get.ts:174`).
- Impacto: tres definicoes de "receita" no mesmo menu. Os totais divergem para o mesmo periodo. Verificado.
- Teste: seed com 1 OS completed (100), 1 cancelled (50) e 1 estimate (30). Itens vendidos sem filtro deve dar 100 (ou rotular a base explicitamente). Clientes nao deve incluir o orcamento. Adicionar caso em `reports-consistency.test.ts` comparando overview x itens vendidos x clientes. A regra de base (accrual: completed/invoiced/delivered) precisa de decisao do PO.

### RPT-03 (Alta) "Hoje" e "vencido" dos devedores dependem do fuso do servidor
- Evidencia: `debtors.get.ts:137-138` usa `new Date()` com `setHours(0,0,0,0)` e `:143` usa `new Date(\`${dueDate}T00:00:00\`)`. Ambos usam o fuso do processo. O dashboard usa America/Sao_Paulo explicitamente (`dashboard-stats.get.ts:46-61`). `report-helpers.ts` ja tem `dayKeyBRT`, usado so no export.
- Impacto: com servidor em UTC, apos 21:00 BRT "hoje" vira o dia seguinte. Parcelas que vencem hoje passam a "vencido" e `daysOverdue` sobe 1. Hipotese quanto ao ambiente (o TZ do runtime nao foi verificado). O teste R18 so valida o dia com TZ do runner.
- Teste: `vi.setSystemTime('2026-03-26T01:30:00Z')` (= 25/03 22:30 BRT) com parcela vencendo em 25/03. Deve ser "current" e `daysOverdue = 0`. Rodar com `TZ=UTC`.

### RPT-04 (Media) Residual de OS com plano desconta linhas canceladas ou ja pagas sem filtrar status
- Evidencia: `debtors.get.ts:166-170` soma `amount` de todas as linhas da OS, sem olhar `status`, e `:189` subtrai da `total_amount`. O comentario diz "linhas ativas", mas so `deleted_at` filtra, nao `status='cancelled'`.
- Impacto: linha cancelada reduz o residual e esconde divida (subestima). Verificado o codigo; a existencia de linhas `cancelled` com `deleted_at` nulo e hipotese.
- Teste: OS 1000 pending com 2 linhas (600 pending, 400 cancelled). O residual deve ser 400, nao 0. Estender `debtors-residual.test.ts`.

### RPT-05 (Media) Totais vencido/a vencer dos devedores sao por cliente, nao por item
- Evidencia: `debtors.get.ts:236` define o status do cliente como overdue se qualquer item vencido. `:309-310` soma o `totalOwed` inteiro do cliente em `overdue`. Cliente com 100 vencido e 900 a vencer entra com 1000 em "vencido". O filtro `statusFilters` (`:154`) e por item, entao a mesma tela mistura as duas bases. O teste R16 so garante que as somas fecham.
- Teste: um cliente com parcela vencida 100 e parcela futura 900. `totals.overdue` deve ser 100 e `current` 900.

### RPT-06 (Media) OS com pagamento parcial sem parcelas entra por inteiro em devedores
- Evidencia: `normalizeReportStatus` mapeia partial/overdue para `pending` (`report-helpers.ts:~115`). `debtors.get.ts:175,187` usa `total_amount` inteiro quando a OS nao tem linhas. Se existir recebimento parcial direto na OS (sem parcela), ele nao e descontado, ao contrario do tratamento por parcela (`:216`). Hipotese: depende de ser possivel receber parcialmente sem linha. Confirmar na regra de recebimento de OS.
- Impacto: o mesmo achado afeta "Total pago" em clientes. `customers.get.ts:70` conta so `paid` e ignora recebimentos parciais.
- Teste: OS 500 `partial` com receita paga de 200 sem parcela. Devedor deve ser 300.

### RPT-07 (Media) Drill-down de Clientes ignora filtros ativos e nao traz totalPaid
- Evidencia: `customers.vue:73-84` envia so `dateFrom/dateTo` (sem `orderStatusFilters` e `paymentStatusFilters`). `customers.get.ts:116-123` calcula o detalhe sobre `filteredOrders`, que usa os filtros da requisicao, e `stats` nao tem `totalPaid`.
- Impacto: o detalhe pode mostrar valor diferente da linha clicada quando ha filtro de status. Verificado.
- Teste: filtrar paymentStatus=paid. O `totalSpent` do slideover deve ser igual ao da linha.

### RPT-08 (Media) Receita de Itens vendidos nao fecha com receita de OS (desconto e impostos)
- Evidencia: `sales-items.get.ts:324` soma itens (`total_amount` ou `unit_price*qty`), sem considerar `discount` e `total_taxes_amount` da OS (campos usados em `sales-item-commissions`). Clientes e overview usam `service_orders.total_amount`.
- Impacto: `totalRevenue` de Itens vendidos diverge do Overview para o mesmo conjunto de OS. Hipotese quanto a magnitude: depende de `total_amount` da OS ser liquido de desconto. Verificar o calculo de `total_amount` na OS.
- Teste: OS com itens 1000 e desconto 100. Documentar e assertar a base (bruta ou liquida) e comparar com o overview.

### RPT-09 (Media) Item com `total_amount = 0` vira `unit_price*qty`
- Evidencia: `sales-items.get.ts:324` usa `toNumber(item.total_amount, 0) || (unit_price*qty)`. Um item brindado ou com 100% de desconto (total 0) e recalculado pelo preco cheio. O export (`:411`) usa `toNumber(total_amount, qty*unit)` e so cai no calculo quando o valor e invalido, entao os dois divergem.
- Teste: item `total_amount=0, unit_price=50, qty=2`. Listagem e export devem dar 0.

### RPT-10 (Media) Export diverge da listagem
- Evidencia (`export-sales-items.post.ts`):
  - `:409` `quantity` default 0 (listagem usa 1, `sales-items.get.ts:313`).
  - `:461` descricao ignora `item.name` (listagem usa `description || name`).
  - `:399` e `:461` usam "Unknown client" e "No description" (listagem usa "Cliente sem nome" e "Item sem descricao").
  - Nao aplica `searchTerm`. A pagina nao envia a busca (`sales-items.vue:315-331`), entao o export ignora a busca da tela.
  - Valores nao arredondados com `roundMoney` (`:416-418`).
  - O PDF e o CSV nao trazem lucro nem categoria. Os rotulos de colunas ficam em portugues e os de fallback em ingles.
  - Reimplementa a logica de comissao (`:113-285`) em vez de importar `server/utils/sales-item-commissions` (risco de drift).
  - `sortBy` aceito nao inclui profit, quantity, paymentStatus e categoryName. Esses viram `date` sem aviso.
- Teste: dado o mesmo filtro, `sum(totalValue)` e `sum(commission)` do export devem ser iguais a `summary` da listagem. Incluir caso com busca.

### RPT-11 (Media) Overview mistura bases: receita por competencia, custo por caixa
- Evidencia: `overview.get.ts:67` custos = despesas `paid` filtradas por `due_date` (e nao pela data de pagamento). `:70` receita por `entry_date` de OS concluidas. `:72` `itemsCost` e calculado e devolvido, mas nao entra em `netProfit` (`:73`) e a pagina nao o exibe (`index.vue:21-32`).
- Impacto: "Lucro liquido" = receita de OS concluidas - despesas pagas com vencimento no periodo. Nao e lucro nem caixa. Se as despesas incluem compra de pecas, somar `itemsCost` duplicaria custo. A definicao precisa de decisao do PO (CLAUDE.md: nao confundir receita, caixa e lucro). Verificado o calculo; a intencao e hipotese.
- Teste: despesa paga em 02/04 com vencimento 28/03. Definir em qual periodo entra e assertar.

### RPT-12 (Media) Dashboard sem checagem de permissao e contadores incompletos
- Evidencia: `dashboard-stats.get.ts:63-66` so chama `requireAuthUser`; expoe faturamento do mes e OS recentes a qualquer membro, sem `reports.view`. Nos mesmos arquivos:
  - `:113` `openOrdersCount` considera so `open` e `in_progress` e ignora `waiting_for_part`, que e status valido (`service-orders/index.post.ts:31`).
  - `:139` `todayAppointmentsCount` conta agendamentos cancelados e concluidos.
  - Carrega as tabelas inteiras (orders, clients, vehicles, appointments) para exibir 5 OS e contadores. Nao e erro de calculo, mas e custo que cresce com o tenant. Hipotese de impacto; nao medido.
- Teste: OS `waiting_for_part` deve contar como aberta (decisao do PO). Usuario sem `reports.view` deve receber 403 ou `grossRevenue` omitido (decisao do PO, o dashboard pode ser publico a membros).

### RPT-13 (Baixa) Fuso do servidor no overview e em "clientes novos"
- Evidencia: o default do periodo usa `now.getMonth()` do servidor (`overview.get.ts:23-26`; o front tem versao propria em `useReportDateRange.ts:7-17`). `created_at` (timestamptz) de clientes e comparado com limites locais (`:58-61`). O dashboard usa BRT, o overview nao.
- Impacto: perto da virada de mes/dia, "Novos clientes" e o periodo default podem divergir do dashboard. Hipotese (TZ do runtime).
- Teste: cliente criado em 2026-03-31T23:30-03:00 deve contar em marco.

### RPT-14 (Baixa) `activeClients` conta cliente vazio
- Evidencia: `overview.get.ts:76` usa `String(o.client_id || '')`. OS sem cliente adiciona `''` ao Set e soma 1. Teste: 2 OS sem cliente nao devem gerar cliente ativo.

### RPT-15 (Baixa) `topItemsByQuantity` de Itens vendidos nao agrega por item
- Evidencia: `sales-items.get.ts:603-606` ordena linhas e pega as 10 maiores. O mesmo produto vendido em varias OS aparece varias vezes. Overview agrega por descricao (`overview.get.ts:98-109`) e usa `Number(qty) || 1`, portanto trata `qty=0` como 1.
- Teste: produto X em 3 OS (2+2+2) vs produto Y em 1 OS (5). X deve ser o primeiro com 6.

### RPT-16 (Baixa) Clientes e Devedores descartam OS sem cliente em silencio
- Evidencia: `customers.get.ts:66`, `debtors.get.ts:179`. Overview e itens vendidos as incluem. Cliente excluido (soft delete) vira "Unknown" (`customers.get.ts:79`, `debtors.get.ts:233`). Total pode nao fechar com o overview. Teste: OS sem `client_id` aparece como grupo "Sem cliente" ou o total informa o descarte.

### RPT-17 (Baixa) Sem validacao de intervalo de datas
- Evidencia: `overview.get.ts:80-84` itera um dia por vez entre dateFrom e dateTo sem limite. Intervalo muito grande gera muitos pontos e laco longo. Os relatorios com `dateFrom > dateTo` retornam vazio sem aviso. Teste: `dateFrom > dateTo` retorna 400 ou vazio documentado, e intervalo maior que N anos e limitado.

### RPT-18 (Baixa) Comparacao de datas via `new Date(\`${d}T00:00:00\`)` repetida
- Evidencia: `customers.get.ts:54`, `sales-items.get.ts:272`, `overview.get.ts:54,66`, `debtors.get.ts:143`, `export-sales-items.post.ts:381`. Funciona porque ambos os lados usam o mesmo fuso, mas e fragil e inconsistente com `dayKeyBRT`. Comparar strings `YYYY-MM-DD` evita o problema. Teste: rodar a suite com `TZ=UTC` e `TZ=America/Sao_Paulo` e comparar resultados.

### RPT-19 (Baixa) Imports implicitos e filtro de busca/ordenacao
- `customers.get.ts` e `sales-items.get.ts` usam `parseDateStart/parseDateEnd` sem importar (`report-helpers.ts` exporta). Funciona por auto-import do Nitro; testes unitarios que importem o handler direto falham. Em `customers.get.ts:88` a ordenacao por `lastVisit` com `localeCompare` funciona so por ser ISO. `searchTerm` de Clientes e aplicado depois do agrupamento, o que e correto, mas o `summary.totalOrders` muda com a busca (esperado, deve estar documentado na UI).

## Pontos verificados e sem achado
- Isolamento por organizacao: todos os fetches usam `fetchAllOrganizationRows` com `organization_id` e `deleted_at is null`.
- Parcial na parcela: `debtors.get.ts:216-218` desconta recebimentos de `financial_transactions` (income/paid) e ignora residual <= 0.01.
- Paginacao de dados (`fetchAllOrganizationRows`, paginas de 1000) e `paginate` (pagina clamp) estao corretos.
- Plano e permissao: Clientes e Devedores passam por `requireOrgPermission` (com plano) e `enforceReportAccess`.

## Prioridade sugerida
1. RPT-01 (correcao pequena, risco de licenciamento).
2. RPT-03 e RPT-04 (numero de inadimplencia).
3. RPT-02, RPT-08 e RPT-11 exigem decisao do PO sobre a base de receita antes de corrigir.
4. Adicionar testes de Clientes, Itens vendidos e Export em `tests/fast/reports/`.
