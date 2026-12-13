# Auditoria de relatorios: Custos, Lucro, Compras, Fornecedores

Data: 2026-11-16. Metodo: leitura estatica (sem executar app, sem banco). Tudo abaixo e evidencia de codigo salvo quando marcado como HIPOTESE.

Escopo: `server/api/reports/{costs-profit,profit-by-order,profit-cash-flow,purchases,suppliers}.get.ts`, `export-purchases.post.ts`, `server/utils/{report-helpers,profit-report-helpers}.ts`, paginas `app/pages/app/reports/{costs,profit,purchases}.vue` (suppliers.vue so em pontos de fetch), `docs/reports/profit-report.md`.

Severidades: Alta (numero errado exibido a decisao financeira / controle de acesso), Media (inconsistencia ou erro em cenario comum), Baixa (edge case, UX, doc).

## Resumo

| ID | Sev | Tema |
|---|---|---|
| RPT-01 | Alta | Custos: lucro liquido mistura receita total com custos filtrados por categoria/busca |
| RPT-02 | Alta | Tres definicoes diferentes de "lucro" (Custos x Lucro Fluxo x Lucro Pelas OS) |
| RPT-03 | Alta | Compras de pecas nunca entram em Custos nem no Fluxo de Caixa |
| RPT-04 | Media | Compras/Fornecedores/Export sem `enforceReportAccess` (licenca) |
| RPT-05 | Media | `getPurchasePaymentStatus`: "vencida" calculada com `new Date()` e fuso do servidor |
| RPT-06 | Media | Compras sem fornecedor somem do relatorio de Fornecedores (totais divergem) |
| RPT-07 | Media | Intervalo so com `dateFrom`: Compras = aberto, Fornecedores/Export = 1 dia |
| RPT-08 | Media | Pelas OS sem filtro de status inclui orcamento e cancelada (default da API) |
| RPT-09 | Media | Fluxo de Caixa usa `due_date`, nao data de pagamento; default da pagina `paid` |
| RPT-10 | Media | Rotulo "pp" na variacao de margem, mas a conta e variacao relativa % |
| RPT-11 | Media | Custos: filtro de status aplicado a duas colunas de tabelas distintas |
| RPT-12 | Media | Devolucoes de compra (`purchase_returns`) nao abatem Compras/Fornecedores |
| RPT-13 | Baixa | `includeRawData=true` devolve todas as transacoes e OS sem paginacao |
| RPT-14 | Baixa | Export de compras: `status` sem whitelist, subtitulo/periodo inconsistente |
| RPT-15 | Baixa | Comparacao `previous_month`/`previous_quarter` ignora o fim do periodo e o tamanho |
| RPT-16 | Baixa | Fornecedores: `quantity` 0/fracionada vira 1; topItems por descricao livre |
| RPT-17 | Baixa | Custos: `availableCategories` nao respeita periodo |
| RPT-18 | Baixa | Evolucao diaria e grafico de compras: loops de dias sem teto de intervalo |
| RPT-19 | Baixa | `docs/reports/profit-report.md` desatualizado (impostos, referencias) |
| RPT-20 | Baixa | Cobertura de testes: sem teste de handlers de Custos/Compras/Fornecedores/Export |

## Achados

### RPT-01 (Alta) Custos: lucro liquido e margem incoerentes com filtros de categoria/busca
- Evidencia: `server/api/reports/costs-profit.get.ts:82-96` aplica `category`/`categoryIds`/`searchTerm` so a `filteredExpenses`; `:98-105` `filteredOrders` ignora categoria e busca; `:107-110` `netProfit = totalRevenue - totalCosts`.
- Impacto: ao filtrar uma categoria (ex.: Aluguel R$ 2.000), `summary.netProfit` = receita total do periodo - R$ 2.000, apresentado como lucro. Valor sem significado de negocio.
- Recomendacao (sem mudar regra de negocio sem PO): omitir/zerar receita, lucro e margem quando houver filtro de categoria ou busca, ou calcular lucro sempre sobre todas as despesas.
- Teste de regressao: handler com 2 categorias de despesa + 1 OS concluida; chamar com `categoryIds=A` e esperar `netProfit`/`profitMargin` identicos ao chamado sem filtro (ou `null` conforme decisao).

### RPT-02 (Alta) Tres "lucros" diferentes sem aviso
- Evidencia: Custos `costs-profit.get.ts:107-110` = soma `service_orders.total_amount` (competencia, `entry_date`, status completed/invoiced/delivered) - TODAS despesas (`due_date`, qualquer status, inclusive pendentes, incluindo "Salarios" de comissao paga). Lucro Fluxo `profit-report-helpers.ts:74-96` = income x expense de `financial_transactions`. Lucro Pelas OS `:138-159` = total - pecas - impostos - comissao.
- Impacto: mesmo periodo gera 3 numeros de lucro; Custos exibe comissao paga como despesa (e o Pelas OS como `commission_amount`), nunca somados juntos mas nunca explicados; Custos nao desconta `total_cost_amount` nem impostos da OS.
- Recomendacao: renomear/explicar rotulo em Custos (ex.: "Resultado simplificado") ou remover receita/lucro de Custos; decisao de produto (PO).
- Teste: teste de consistencia (tests/fast/reports/reports-consistency.test.ts) com dataset unico que fixa os tres valores esperados e documenta por que diferem.

### RPT-03 (Alta) Compras de pecas fora de Custos e do Fluxo de Caixa
- Evidencia: `server/api/purchases/index.post.ts:30` grava `financial_transaction_id: body.financial_transaction_id ?? null` (vinculo manual); `server/api/purchases/[id]/pay.post.ts:37-43` so atualiza `payment_status`/`payment_date`, sem criar `financial_transactions`. Custos e Fluxo leem apenas `financial_transactions` (`costs-profit.get.ts:41`, `profit-cash-flow.get.ts:34`). O proprio `docs/reports/profit-report.md:136` ja registrou a lacuna.
- Impacto: pagar fornecedor nunca reduz "Lucro/Fluxo de Caixa" nem aparece em "Custos por categoria"; Fluxo de Caixa superestima o caixa. Em Pelas OS so entra `total_cost_amount` da OS (competencia), nao a compra real.
- Recomendacao: decisao de PO (gerar despesa ao pagar compra ou exibir compras como linha separada). Hipotese a validar: se algum fluxo de UI preenche `financial_transaction_id`, ha risco de dupla contagem caso a decisao seja somar.
- Teste: pagar uma compra e verificar que (conforme decisao) o Fluxo de Caixa muda exatamente uma vez.

### RPT-04 (Media) Compras, Fornecedores e Export sem gate de licenca
- Evidencia: `enforceReportAccess` presente em `costs-profit.get.ts:19`, `profit-by-order.get.ts:22`, `profit-cash-flow.get.ts:20`; ausente em `purchases.get.ts:29-35`, `suppliers.get.ts:60-66`, `export-purchases.post.ts:50-56`. Tambem profit-* usam chave `'costs'` para o relatorio de lucro (revisar se intencional).
- Impacto: organizacao sem licenca/plano para o relatorio ainda acessa dados e exporta PDF/CSV (somente permissao RBAC).
- Teste: org com plano sem o relatorio recebe 403 nos tres endpoints (padrao de tests/fast/access/phase7b-read-guards.test.ts).

### RPT-05 (Media) Status "vencido" depende do fuso e da hora do servidor
- Evidencia: `server/utils/report-helpers.ts:83-89`: `new Date(`${due_date}T00:00:00`) < new Date()`.
- Impacto: compra com vencimento HOJE ja e "overdue" a partir de 00:00 do servidor (em servidor UTC, 21:00 BRT do dia anterior para vencimento "amanha"). Resumo "Pendente" e filtro "Vencido" mudam conforme hora/fuso. Export e tela concordam entre si, mas nao com o dia civil BRT (existe `dayKeyBRT` em `lib/utils/brazil-time`).
- Teste: due_date = hoje BRT deve ser `pending`; ontem BRT `overdue`; simular relogio 2026-11-16T02:00Z (23:00 BRT do dia 15) com due_date 2026-11-16 => `pending`.

### RPT-06 (Media) Compras sem fornecedor: Compras x Fornecedores divergem
- Evidencia: `purchases.get.ts:62-66` mostra "Sem fornecedor" e soma no total; `suppliers.get.ts:111-112` faz `if (!supplierId) continue`. Fornecedor excluido (soft delete) vira "Fornecedor sem nome" em `suppliers.get.ts:149` e "Sem fornecedor" em `purchases.get.ts:64`. Banco tem `supplier_id` com FK (`20240101000023_create_purchases.sql:63-66`); verificar se coluna e nullable (nao confirmado).
- Impacto: "Total comprado" do relatorio de Compras pode ser maior que o de Fornecedores no mesmo periodo; nomes diferentes para o mesmo caso.
- Teste: dataset com compra sem fornecedor e compra de fornecedor deletado; esperar `summary.totalPurchased` igual nos dois relatorios (ou bucket "Sem fornecedor" explicito em ambos).

### RPT-07 (Media) Regra de intervalo inconsistente
- Evidencia: `purchases.get.ts:37-38` usa `parseDateStart`/`parseDateEnd` independentes (so `dateFrom` = sem limite superior); `suppliers.get.ts:68` e `export-purchases.post.ts:58` usam `parseDateRange` (so `dateFrom` = mesmo dia).
- Impacto: URL compartilhada ou export com so `from` retorna conjuntos diferentes da tela. As telas hoje sempre enviam os dois, entao risco e via API/links manuais.
- Teste: chamar os tres com so `dateFrom` e comparar contagem.

### RPT-08 (Media) Pelas OS: API sem `orderStatus` inclui orcamento e cancelada
- Evidencia: `profit-report-helpers.ts:148` so filtra se `orderStatusFilters.length > 0`; a pagina envia default `['completed','invoiced','delivered']` (`profit.vue:69,87`) mas se o usuario limpa o filtro ("Todos") o `orderStatus` nem e enviado (`profit.vue:87`) e a receita inclui `estimate` e `cancelled`. Comentario de `profit-by-order.get.ts:12-16` documenta como intencional, mas receita de OS cancelada nunca e "receita".
- Impacto: faturamento e margem inflados; top OS pode listar canceladas.
- Teste: `calculateByOrderPeriodData` com OS cancelada e orcamento sem filtro: decidir (PO) e fixar expectativa; no minimo `cancelled` excluida.

### RPT-09 (Media) Fluxo de Caixa por data de vencimento e default "Pago"
- Evidencia: `profit-report-helpers.ts:80-91` filtra por `due_date`; `profit.vue:66` default `['paid']`. `financial_transactions` (migracao 21) so tem `due_date` como data (coluna de data de pagamento nao encontrada; HIPOTESE, verificar em `supabase/migrations` posteriores).
- Impacto: transacao paga em novembro com vencimento em outubro aparece em outubro: "caixa" e na verdade vencimento. Mesmo criterio de `financial/summary.get.ts:40-41`, entao e consistente com a tela de Financeiro, mas o rotulo "Fluxo de Caixa" induz erro.
- Teste: income paga em 2026-11-02 com due_date 2026-10-30; documentar em qual periodo deve cair.

### RPT-10 (Media) Variacao de margem rotulada "pp"
- Evidencia: `profit.vue:325` `variationText(variations?.margin, ' pp')`; `report-helpers.ts` `calculateVariation` calcula `((cur-prev)/|prev|)*100`, via `buildVariations` (`profit-report-helpers.ts:212-219`).
- Impacto: margem 40% -> 50% mostra "25.0% pp" quando deveria ser "10.0 pp" (ou 25% relativo, sem "pp"). Tambem a direcao ("increase/decrease") de custos usa cor invertida somente na pagina, ok.
- Teste: `buildVariations` com margens 40 e 50 => `margin.variation === 10` (se pp) e componente exibindo "10.0 pp".

### RPT-11 (Media) Custos: um filtro de status em duas tabelas
- Evidencia: `costs-profit.get.ts:70-76` filtra despesa por `status`; `:98-105` filtra OS por `payment_status` com `normalizeReportStatus` (partial/overdue => pending). Mesmo problema ja descrito em `docs/reports/profit-report.md` secoes 3-4 (corrigido no Lucro, nao em Custos).
- Impacto: "Pago" em Custos = despesas pagas contra OS pagas: caixa misturado com competencia. `filteredOrders` tambem filtra `status` cancelado em `normalizeStatusFilters` ('cancelled' permitido) retornando vazio.
- Teste: com status=pending, receita deve refletir regra explicita documentada.

### RPT-12 (Media) Devolucoes de compra nao abatem totais
- Evidencia: tabela `purchase_returns` existe (`supabase/migrations/20240101000024_create_purchase_returns.sql`, `server/api/purchase-returns/index.get.ts:23`); `purchases.get.ts` e `suppliers.get.ts` somam apenas `purchases.total_amount`.
- Impacto: total comprado liquido superestimado; HIPOTESE de que o negocio queira bruto: confirmar com PO.
- Teste: compra 1.000 com devolucao 200 => totais conforme decisao (bruto/liquido rotulado).

### RPT-13 (Baixa) `includeRawData` expoe todos os registros
- Evidencia: `costs-profit.get.ts:36,185-188` devolve `transactions` e `orders` completos (select `*`) sem paginacao nem restricao a campos; permissao exigida e so `reports.costs`.
- Impacto: usuario com permissao de custos le dados de OS/clientes de toda a organizacao (escopo tenant correto, mas excesso de privilegio e payload grande). Parece ser codigo remanescente (a pagina nao usa).
- Teste: `includeRawData=true` nao deve retornar `orders` (ou deve exigir permissao de OS).

### RPT-14 (Baixa) Export de compras
- Evidencia: `export-purchases.post.ts:60` aceita qualquer `status` (a API de listagem usa whitelist, `purchases.get.ts:40`); `:129` subtitulo mostra "-" quando faltam datas, e `dateTo` ausente com `dateFrom` presente vira 1 dia (RPT-07) enquanto subtitulo diz "from a -"; `Total Pendente` inclui vencidas (ok) mas nao distingue. Logica de filtro/ordenacao duplicada de `purchases.get.ts` (risco de divergencia futura; `invoice_number` usa collation diferente: `purchases.get.ts:91` sem locale vs export `:115` pt-BR).
- Teste: export e listagem com mesmos filtros devem ter mesmas linhas e totais (teste de paridade).

### RPT-15 (Baixa) Comparacao por mes/trimestre anterior
- Evidencia: `report-helpers.ts` `getPreviousRangeByMode` modos `previous_month`/`previous_quarter` usam apenas o mes/trimestre do inicio, ignorando `endDate`.
- Impacto: periodo de 10 dias comparado com mes cheio anterior (variacao inflada para baixo); periodo multi-mes idem. Rotulo explica, mas nao o tamanho desigual.
- Teste: periodo 01-10/11 com `previous_month` => documentar/avisar que base e mes cheio.

### RPT-16 (Baixa) Fornecedores: itens
- Evidencia: `suppliers.get.ts:130` `Number(item?.quantity) || 1` (quantity 0 vira 1, fracionado soma real); `:129` agrupa por descricao livre (case/espacos diferentes viram itens distintos). `purchases.items` e JSONB livre (`index.post.ts:38`).
- Teste: item com quantity 0 e item "Oleo " vs "oleo".

### RPT-17 (Baixa) `availableCategories`
- Evidencia: `costs-profit.get.ts:78-80` derivado de `expenseList` (so status, sem periodo/busca).
- Impacto: seletor lista categorias sem custo no periodo.

### RPT-18 (Baixa) Loops diarios sem teto
- Evidencia: `purchases.get.ts:115-122`, `profit-report-helpers.ts:100-104,163-167`. Intervalo grande (ex.: 2000-2026) gera milhares de pontos e chaves; `formatDayLabel` perde o ano (`dd/MM`), colidindo rotulos em graficos multi-ano (a chave interna e unica, o rotulo nao).
- Teste: intervalo > 366 dias deve agrupar por mes ou limitar.

### RPT-19 (Baixa) Documentacao desatualizada
- Evidencia: `docs/reports/profit-report.md:95,181` descreve custo Pelas OS como pecas + comissao, mas o codigo soma tambem `total_taxes_amount` (`profit-report-helpers.ts:123,156`); secao 2 cita `costs-profit.get.ts:14-30` que hoje nao contem calculo de lucro; `:194` diz que Custos nao mudou, mas `totalRevenue/netProfit` continuam la (RPT-01/02).

### RPT-20 (Baixa) Cobertura de testes
- Evidencia: `tests/fast/reports/reports.test.ts:192-276` cobre helpers de lucro; nao ha teste dos handlers `costs-profit`, `purchases`, `suppliers`, `export-purchases` (grep nos diretorios de teste). `getPurchasePaymentStatus` e filtros de data sem teste.
- Sugestao: criar testes de unidade extraindo a agregacao, ou testes de handler com Supabase mockado; priorizar RPT-01, 05, 06, 07, 10.

## Verificado sem achado
- Aritmetica de `calculateCashFlowFromTransactions`/`calculateByOrderPeriodData` (receita - custos, margem com guarda `revenue > 0`), cancelamento excluido, escopo por `organization_id` via `fetchAllOrganizationRows` nos handlers lidos.
- `parseDateStart/End` usam hora local do servidor em ambos os lados da comparacao, portanto comparacao `date` x `date` e coerente; o risco de fuso esta so em comparacoes com `new Date()` (RPT-05).
- `paginate` limita pagina ao ultimo total (nao lanca erro).

## Limitacoes
Sem execucao de codigo, banco ou testes; paginas `suppliers.vue` e componentes `app/components/reports/*` foram vistos apenas por grep nos pontos de fetch/resumo, nao revisados integralmente. Graph (graphify) nao consultado.
