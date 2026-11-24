# Análise: relatório "Acompanhamento anual do negócio"

Data: 2026-11-24. Método: leitura estática (nada executado, nenhum dado de produção). Fato = lido no código; Hipótese = marcada.
IDs: `ANU-*`. Fontes principais: `server/api/reports/overview.get.ts`, `supabase/migrations/20240101000117_create_report_overview_rpc.sql`, `...122_create_report_overview_monthly_rpc.sql`, `lib/utils/expense-groups.ts`, `server/utils/report-revenue-base.ts`, `docs/reporting/audits/2026-11-21-commissions-vs-overview-paid-date.md`.

## 1. Definições oficiais já adotadas (Visão Geral)

| Conceito | Definição vigente | Evidência |
|---|---|---|
| Faturamento (Venda total) | Soma de `service_orders.total_amount` das OS `completed`, `invoiced`, `delivered`, `deleted_at IS NULL`, no mês de `COALESCE(completion_date, entry_date)` (competência, dia civil). Não é caixa recebido. | RPC 122 `orders` CTE; 117:55-62; `overview.get.ts` (`grossRevenue`) |
| Custo das OS (peças) | `total_cost_amount` das mesmas OS, mesmo mês de conclusão | 122 `orders`; `itemsCost` |
| Despesas pagas | `financial_transactions` `type='expense'`, status `paid` (normalizado), `deleted_at IS NULL`, mês de `COALESCE(payment_date, due_date)`, exceto grupos fora do Resultado | 122 `expenses`; 117:67,96 |
| Grupos fora do Resultado | `parts_materials`, `debt_financing`, `investment`, `owner_withdrawal` (`inResult=false`). Fonte única `lib/utils/expense-groups.ts`, passada à RPC como `p_excluded_groups` | `expense-groups.ts`; `overview.get.ts:11-12` |
| Comissão | Não tem linha própria no realizado. A comissão PAGA já é despesa paga (categoria "Salários", grupo Pessoal) e entra em "Custos totais". Pendentes e "a lançar" só entram no Custo estimado (OS em andamento/pendências), não no realizado. | `overview.get.ts:127,170`; auditoria COM-OV-01..06 |
| Custos totais | `paidExpenses + itemsCost` | `overview.get.ts:168` |
| Lucro | `grossRevenue - totalCosts` (lucro do período) | `overview.get.ts:172` |
| Margem | `lucro ÷ grossRevenue × 100`; `0` (UI mostra "-") se faturamento = 0 | `overview.get.ts:176`; `index.vue:254` |
| Impostos da OS (`total_taxes_amount`) | NÃO subtraídos na Visão Geral (só no helper `calcResult` do `report-revenue-base.ts`, não adotado por nenhuma tela; opção "b" não decidida). | `report-revenue-base.ts:8,237` |
| Multi-organização | Não existe seleção multi-org. `resolveOrganizationId` usa a única organização do `user_profiles` do usuário; RPCs são `SECURITY INVOKER`, EXECUTE só `service_role`, o backend filtra por `organization_id`. | `organization.ts:17-`; RPC 122 grants |
| Permissão | `requireAuthUser` + `requireOrgPermission('reports.view')`. A Visão Geral NÃO chama `enforceReportAccess` (licença/plano); outros relatórios chamam. | `overview.get.ts:49-50`; `license.ts:94` |

Observação: a auditoria de 21/11 (COM-OV-04) dizia que a RPC usava `due_date`. Hoje 117 e 122 usam `COALESCE(payment_date, due_date)`; está resolvido no código atual (verificado nas migrations do working tree, ainda não commitadas).

Já existe uma série mensal reutilizável: `report_overview_monthly(org, from, to, excluded_groups)` devolve `{ 'YYYY-MM-01': { revenue, cost } }`, com `cost = peças + despesas pagas em Resultado`. Hoje alimenta o gráfico "Faturamento vs Custo" (12 meses, `monthlyChart`). Lucro mensal = `revenue - cost` e margem = lucro ÷ revenue batem por construção com a Visão Geral de cada mês fechado.

## 2. Proposta

### 2.1 Tabela mensal (uma linha por mês do ano escolhido)

Princípio: o relatório deve usar o MESMO motor da Visão Geral (RPC mensal), para que a soma/linha de um mês seja igual ao card da Visão Geral filtrada nesse mês.

| Coluna da planilha | Coluna no sistema | Fórmula / fonte |
|---|---|---|
| VENDA TOTAL | Faturamento | `revenue` da RPC mensal |
| CUSTO OS | Custo das OS (peças) | `itemsCost` (precisa separar na RPC; hoje `cost` vem somado) |
| COMISSÃO 7% | Comissões pagas | Despesas pagas da categoria de comissão no mês. Não aplicar 7% fixo: usar o valor real. Ver ANU-02 |
| SUBTOTAL | Resultado bruto | Faturamento − Custo OS − Comissões |
| FIXO MOTOR 8.000 | Despesas fixas pagas | Despesas pagas em Resultado, exceto peças (separadas) e comissões. A planilha usa valor fixo; o sistema usa o realizado pago. Ver ANU-03 |
| DIFERENÇA (ajuste) | Outras despesas / ajuste | Resíduo de despesas pagas em Resultado não classificadas nas colunas acima; evitar ajuste manual |
| LÍQUIDO | Lucro | Faturamento − Custos totais (igual ao `netProfit` da Visão Geral) |
| MARGEM % | Margem | Lucro ÷ Faturamento × 100; "-" sem faturamento |

Invariante obrigatória (testável): `Custo OS + Comissões + Despesas fixas + Outras = Custos totais da Visão Geral` do mês, e `Líquido = netProfit`. Sem isso a tabela não é confiável.

Colunas extras recomendadas: nº de OS, ticket médio, meta de margem, Δ margem vs meta (pontos percentuais, "pp"), tipo da linha (Realizado, Em andamento, Projeção).

### 2.2 Totais e acumulado
- Linha "Total do ano" = somas de Venda, Custos, Comissões, Fixas, Líquido; margem do ano = Líquido total ÷ Venda total (NÃO a média das margens mensais; ANU-05).
- Acumulado: colunas ou cartões "Acumulado até o mês" (venda, líquido, margem acumulada) para mostrar a trajetória. Margem acumulada também por razão de somas.
- Cartões de topo: Venda YTD, Líquido YTD, Margem YTD vs meta, melhor/pior mês, projeção do ano (realizado + projeção).

### 2.3 Meta de margem
- Meta única por organização (planilha: 35%). Exibir linha de meta no gráfico e coluna "Δ vs meta (pp)" por mês e no total. Colorir verde/vermelho com guarda para meses sem faturamento.
- Onde guardar a meta é decisão aberta (campo em `organizations` ou configuração de relatório). Não existe hoje (grep em `docs/product/reports-*` e relatórios sem "meta de margem").
- Rotular a diferença como "pp" (pontos percentuais), corrigindo o erro RPT-10 já registrado em outro relatório.

### 2.4 Mês corrente e futuro
- Meses passados: Realizado (mesma regra da Visão Geral).
- Mês corrente: realizado até hoje (parcial) + OS em andamento como "estimado", exatamente como a Visão Geral separa `grossRevenue` e `estimatedRevenue`/`projectedProfit`. Marcar a linha "Parcial, até dd/mm". Nunca comparar margem parcial com a meta sem aviso (despesas fixas podem ainda não ter sido pagas e inflar a margem).
- Meses futuros: não calcular realizado (mostrar vazio). Projeção, se desejada, deve ser coluna/linha separada, rotulada e visualmente distinta (tracejado). A planilha tem Nov ("menos pessimista") e Dez ("ideal"): são premissas manuais, não dado do sistema.
- Sugestão de MVP: projeção apenas por regra simples e transparente (ex.: média dos últimos 3 meses realizados, ou OS em andamento da Visão Geral), nunca escrita como realizada. Cenários manuais ficam para fase 2 e exigem decisão do PO.
- Ano selecionado diferente do corrente: ano passado = tudo realizado; ano futuro = vazio.

### 2.5 Gráfico recomendado
- Barras agrupadas por mês: Venda e Custo (reaproveita o padrão do gráfico atual de `monthlyChart`) + linha de Margem % em eixo secundário + linha tracejada da meta (35%). Meses de projeção com barras hachuradas ou cor clara.
- Alternativa mais simples: gráfico de linha só da margem % com a meta, acima da tabela. Evitar pizza.
- Eixo Y de margem fixo e legível (ex.: 0–60%); meses sem venda sem ponto (não plotar 0%).

### 2.6 Implementação sugerida (sem alterar nada agora)
- Nova RPC ou extensão da `report_overview_monthly` para devolver, por mês: `revenue`, `items_cost`, `orders`, despesas pagas em Resultado separadas em `commissions` (categoria de comissão), `fixed`/demais. Não duplicar a regra de negócio: a lista de grupos continua vindo de `expense-groups.ts` via `p_excluded_groups`.
- Endpoint próprio `server/api/reports/annual.get.ts` com a mesma cadeia de segurança da Visão Geral (`requireAuthUser`, `requireOrgPermission('reports.view')`, `resolveOrganizationId`), mais `enforceReportAccess` se o PO quiser relatório licenciado (ANU-07).
- RPC `SECURITY INVOKER`, EXECUTE só `service_role`, `organization_id` obrigatório, `deleted_at IS NULL`, como as existentes.

## 3. Riscos de inconsistência numérica

| ID | Sev. | Risco |
|---|---|---|
| ANU-01 | Alta | Planilha usa "venda − custo OS − comissão" e "fixo motor" fixo; sistema usa despesas PAGAS reais (por data de pagamento). O líquido do relatório pode divergir da planilha do cliente por definição, não por erro. Precisa alinhar com o dono antes. |
| ANU-02 | Alta | Comissão: planilha usa 7% sobre venda; sistema usa comissão paga (despesa, no mês do pagamento) ou `commission_amount` da OS (competência). Comissão de OS concluída em outubro e paga em novembro cai em meses diferentes (COM-OV-01). Risco de dupla contagem: comissão paga já está em despesas pagas; se o relatório mostrar uma coluna Comissão E as despesas gerais completas, soma duas vezes. Evitar com separação exclusiva por categoria. |
| ANU-03 | Alta | "Fixo motor 8.000": se for despesa recorrente, só entra quando PAGA; mês corrente parcial pode ficar sem esse custo e a margem parece alta. Também depende da classificação (grupos fora do Resultado, COM-OV-06). Se o cliente quer valor fixo teórico, é premissa manual, não dado. |
| ANU-04 | Média | Faturamento por competência (conclusão) x custo por caixa (pagamento): mistura de regimes, já existente na Visão Geral. Meses isolados podem ter margem atípica (ex.: pagamento de fornecedor atrasado). Documentar no rodapé. |
| ANU-05 | Média | Margem anual = razão das somas, não média das margens mensais. Média simples diverge. |
| ANU-06 | Média | Impostos da OS não entram no lucro da Visão Geral; se a planilha ou outro relatório (Lucro Pelas OS) os subtrai, haverá diferença. Existem 3 "lucros" no sistema (RPT-02). O novo deve declarar que usa a definição da Visão Geral. |
| ANU-07 | Média | Visão Geral não chama `enforceReportAccess`; outros relatórios sim. Escolher conscientemente para o novo relatório. |
| ANU-08 | Média | OS legadas sem `completion_date` caem em `entry_date` (ainda existe `completedWithoutCompletionDate`); meses antigos podem mudar de lugar. Mostrar a contagem como na Visão Geral. |
| ANU-09 | Baixa | Gráfico da Visão Geral usa 12 meses móveis; o novo usa ano civil. Mesmo mês deve dar o mesmo valor nos dois (teste de paridade). |
| ANU-10 | Baixa | Fuso: datas em dia civil BRT; completion_date é `date`, `payment_date` pode ser timestamptz (migration 111 e 114). [Hipótese] verificar bordas de mês (último dia) na RPC mensal. |
| ANU-11 | Baixa | Pagamentos históricos com dia deslocado (D-11, 186 registros) e duplicidades de comissão (D-09) podem alterar meses antigos. Já documentado em COM-OV-05/07. |
| ANU-12 | Baixa | Cache/horário: se houver cache por organização/ano, a chave precisa incluir `organization_id` e ano (tenant isolation). |

## 4. Testes recomendados (quando houver implementação)
- Paridade: para cada mês, valores do novo relatório = `overview.get` filtrado no mesmo mês (revenue, totalCosts, netProfit, profitMargin).
- Soma das colunas de custo = Custos totais; Total do ano = soma dos meses; margem do ano por razão.
- Mês corrente parcial e meses futuros vazios; faturamento zero => margem nula sem divisão por zero.
- Isolamento de organização e permissão (`reports.view`; 401/403).
- Excluídos: OS canceladas/abertas fora do realizado; grupos `investment`, `owner_withdrawal`, `debt_financing`, `parts_materials` fora do Resultado.

## 5. Perguntas em aberto para o Product Owner

1. O "Líquido" do relatório deve seguir exatamente a definição da Visão Geral (Faturamento − peças das OS − despesas pagas em Resultado) ou a fórmula da planilha (venda − custo OS − comissão 7% − fixo)? Se divergirem, qual vale?
2. A comissão deve ser o valor real pago/lançado ou 7% calculado sobre a venda? Em qual mês reconhecer: conclusão da OS (competência) ou pagamento (caixa)?
3. O "Fixo motor" (8.000/mês) deve ser a soma das despesas fixas realmente pagas, um valor fixo cadastrado pelo dono, ou ambos (realizado x orçado)? Quais categorias/grupos compõem?
4. A coluna "Diferença (ajuste)" deve existir? Se sim, é cálculo automático (resíduo de outras despesas) ou lançamento manual? Quem edita?
5. A meta de margem (35%) é única para a oficina ou varia por mês/ano? Quem cadastra e onde (configuração da organização)?
6. Para Nov e Dez, o relatório deve exibir projeção? Se sim: cenário manual (pessimista/ideal) digitado pelo dono, ou projeção automática (média móvel/OS em andamento)? Quantos cenários?
7. No mês corrente, mostrar apenas realizado parcial, ou realizado + estimado (OS em andamento) como na Visão Geral? Alerta de "mês parcial" é suficiente?
8. Qual o recorte de tempo: ano civil com seletor de ano, ou 12 meses móveis (como o gráfico atual)? Deve permitir comparar com o ano anterior?
9. Impostos da OS (`total_taxes_amount`) devem ser descontados do líquido? Hoje a Visão Geral não desconta.
10. Despesas fora do Resultado (investimento, retirada do sócio, dívidas, compra de peças) ficam fora também aqui, com nota informativa, como na Visão Geral?
11. Quem pode ver o relatório: mesma permissão `reports.view` da Visão Geral, ou permissão própria? Entra na regra de licença/plano (`enforceReportAccess`)?
12. Haverá exportação (PDF/CSV)? Se sim, com ou sem as linhas de projeção?
13. Existe necessidade de consolidar várias organizações (rede de oficinas)? Hoje o sistema é uma organização por usuário; confirmar que está fora do escopo.
14. Qual o nível de precisão aceitável para conciliar com a planilha do cliente (centavos, arredondado em reais)? Serve como critério de aceite do piloto com o dono?
