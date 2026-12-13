# Auditoria de compreensibilidade dos relatórios — 2026-11-16

Autor: business-analyst (subagente). Gravado pela sessão principal a partir do relatório do agente.
Escopo: somente leitura de `app/pages/app/reports/*`, `app/components/reports/*`, `server/api/reports/*`. Não há i18n; os textos pt-BR estão fixos nos componentes. Evidência = verificado no código. Hipótese = marcado.

## Resumo
Os relatórios estão corretos tecnicamente, mas falam a língua do contador. O risco central é o dono confundir vendido, recebido e lucro. "Lucro líquido", "Receita" e "Custos" significam coisas diferentes conforme a tela, e não há aviso. Há poucos tooltips (37 ocorrências no módulo) e quase nenhum KPI tem explicação.

## Achados
| ID | Prio | Achado | Evidência |
|---|---|---|---|
| RC-01 | Alta | A Visão Geral mistura bases. "Receita bruta" é o total das OS concluídas, faturadas ou entregues (vendido, recebido ou não), por data de entrada. "Custos" são só despesas pagas, por vencimento. "Lucro" é vendido menos pago. Cliente que não pagou aparece como lucro, e despesa não paga não reduz. | server/api/reports/overview.get.ts:63-73; app/pages/app/reports/index.vue:66-82 |
| RC-02 | Alta | "Lucro líquido" tem 4 definições com o mesmo rótulo. Visão Geral: vendido menos despesas pagas. Lucro modo caixa: dinheiro que entrou menos o que saiu. Lucro modo OS: OS menos custo de peças. Custos: OS filtradas por pagamento menos custos. | overview.get.ts:73; profit-cash-flow.get.ts:12-13; profit-by-order.get.ts:12-16; costs-profit.get.ts:83-85; ProfitSummary.vue:89-98 |
| RC-03 | Alta | Os modos "Fluxo de Caixa" e "Pelas OS" não são explicados. Os filtros de status mudam de sentido conforme o modo. Nada diz que "Pelas OS" ignora o pagamento por padrão (competência). Os termos competência e caixa só aparecem em comentário de código. | ProfitFilters.vue:54-55,113-148; profit-by-order.get.ts:12-16 |
| RC-04 | Alta | O modo OS desconta só peças, mas a descrição diz "receita menos custos". Aluguel e salários não entram. O detalhe peças/comissão fica num tooltip que só aparece se os dois valores existirem. Hipótese: o dono acha que a margem já é "livre". | ProfitSummary.vue:31-38,89-98 |
| RC-05 | Alta | Comissões "Pendentes: a receber". Para a oficina é valor a pagar ao funcionário. Compras diz "a pagar", então há inconsistência entre telas. | CommissionsStats.vue:23 vs PurchasesSummary.vue:22 |
| RC-06 | Média | Jargão sem glossário: margem, ticket médio, faturada, "pp" na variação de margem, "venda líquida" (que não desconta a comissão). | index.vue:66-112; ProfitSummary.vue:100-107; customers.vue:112; EmployeesStats.vue:20-43 |
| RC-07 | Média | O mesmo conceito tem 6 nomes: Receita bruta, Faturamento, Receita, Receita total, Venda bruta, Total gasto. "Custos" é despesa paga num lugar e custo de peça noutro. | index.vue; ProfitSummary.vue; SalesItemsSummary.vue:24-26; customers.vue:109-113 |
| RC-08 | Média | "Clientes ativos" significa cliente com OS finalizada no período, não cadastro ativo. Hipótese: OS sem cliente conta como um "cliente" vazio. "Novos clientes" é por data de cadastro. | overview.get.ts:76; index.vue:95-112 |
| RC-09 | Média | "Ordens finalizadas" inclui concluída, faturada e entregue, por data de entrada. OS aberta em outubro e entregue em novembro cai em outubro. | overview.get.ts:58-63 |
| RC-10 | Média | Ticket médio sem fórmula. Em Clientes é por cliente, na Visão Geral é geral, e inclui OS não paga. | overview.get.ts:75; customers.get.ts:78-79 |
| RC-11 | Média | A Visão Geral não tem comparativo. No Relatório de Lucro o padrão é "Não comparar". As mensagens "Sem base anterior" e "Novo" são pouco claras. | index.vue; ProfitFilters.vue:46; ProfitSummary.vue:44-49 |
| RC-12 | Média | A cor da margem usa limiares 40% e 20% sem explicação. É uma regra não validada pelo PO. A cor invertida da variação de Custos não tem legenda. | profit.vue:409; ProfitSummary.vue:57-61 |
| RC-13 | Média | Devedores não define "Em dia" (a vencer) nem "Pendente". A coluna "Itens" é contagem de pendências. Não mostra o atraso mais antigo nem sugere cobrar. | DebtorsSummary.vue:23-25; report-debtors.ts:1-5; debtors.vue:199 |
| RC-14 | Média | Em Funcionários, "Despesas" é só custo de peças e "Venda líquida" não desconta a comissão. O rótulo "líquida" sugere o que sobra. A explicação está só em tooltip. | EmployeesStats.vue:20-43 |
| RC-15 | Média | Colunas de Comissões com abreviações e várias datas: Referência, Entrada OS, Pagamento, "Pgto OS", "Status Com.". O dono não sabe qual data filtra. | commissions.vue:192-201 |
| RC-16 | Baixa | Estados vazios genéricos. Não explicam que o filtro padrão "Pago" esconde pendentes. A Visão Geral mostra R$ 0,00 e 0,0%, e o bloco "Itens mais vendidos" some sem aviso. Funcionários já tem um bom padrão. | costs.vue:228-229; debtors.vue:325; index.vue:196 |
| RC-17 | Baixa | Margem 0,0% quando a receita é zero é indistinguível de margem zero. Sugestão: mostrar "-". | overview.get.ts:74; index.vue:60-62 |
| RC-18 | Baixa | Ordem da informação: 8 KPIs iguais, sem hierarquia. O Lucro abre com o bloco "Comparação ativa" antes dos números. | index.vue:149-167; profit.vue:163-218 |
| RC-19 | Baixa | Item sem nome aparece como "Unknown" (inglês). | overview.get.ts:102; customers.get.ts:79 |
| RC-20 | Baixa | "Itens mais vendidos" é por quantidade, não por valor, e o título não diz isso. O servidor devolve 5 e a UI fatia 10. | overview.get.ts:105-108; index.vue:196-210 |

## Glossário proposto (linguagem simples)
- **Faturamento / Vendido:** tudo que você cobrou nas OS do período, recebido ou não. Não é dinheiro no caixa.
- **Recebido:** dinheiro que realmente entrou.
- **A receber:** vendido que o cliente ainda não pagou.
- **Custo das peças:** o que você pagou nas peças usadas nas OS.
- **Despesas pagas:** contas já pagas (aluguel, luz, fornecedores).
- **Comissão:** parte da OS que vai para o funcionário.
- **Lucro:** o que sobra depois dos custos. Sempre diga quais custos entraram.
- **Margem:** de cada R$ 100 vendidos, quanto sobra. 25% = R$ 25.
- **Ticket médio:** valor médio de cada OS (faturamento dividido pelo nº de OS).
- **Competência vs caixa:** competência conta pela OS (quando o serviço foi feito). Caixa conta pelo dinheiro (quando foi pago ou recebido).
- **pp:** diferença entre porcentagens. De 20% para 25% = +5 pp.
- **Cliente ativo:** teve ao menos uma OS finalizada no período.
- **Em atraso / Em dia:** vencida e não paga / ainda no prazo.

## Rótulos sugeridos
| Onde | Hoje | Sugestão |
|---|---|---|
| Visão Geral | Receita bruta | Faturamento (vendido, recebido ou não) |
| Visão Geral | Lucro líquido | Resultado: vendido menos despesas pagas |
| Visão Geral | Margem de lucro | Margem: quanto sobra de cada R$ 100 |
| Visão Geral | Ticket médio | Valor médio por OS |
| Visão Geral | Clientes ativos | Clientes atendidos |
| Visão Geral | Ordens finalizadas | OS concluídas (por data de entrada) |
| Lucro, modos | Fluxo de Caixa / Pelas OS | Dinheiro que entrou e saiu (caixa) / Resultado de cada serviço (OS) |
| Lucro, descrição | receita menos custos | Modo OS: vendido menos peças da OS. Modo caixa: entrou menos saiu |
| Comissões | Pendentes - a receber | Pendentes - a pagar ao funcionário |
| Comissões | Status Com. / Pgto OS | Situação da comissão / OS paga? |
| Funcionários | Venda líquida | Venda menos peças (antes da comissão) |
| Clientes | Total gasto / Total pago | Total comprado / Já pago |
| Variação | Sem base anterior / Novo | Sem dados no período anterior para comparar |
| Itens | Unknown | Item sem descrição |

## Resumos "em uma frase" (dinâmicos, no topo de cada relatório)
- **Visão Geral:** "Em {período} você vendeu R$ X em N OS e pagou R$ Y de despesas. Sobraram R$ Z (margem M%). R$ W ainda não foi recebido."
- **Lucro, modo OS:** "Cada R$ 100 vendidos deixaram R$ M depois das peças. Não inclui aluguel e salários."
- **Lucro, modo caixa:** "Entrou R$ X, saiu R$ Y, o caixa ficou em R$ Z."
- **Devedores:** "N clientes devem R$ X; R$ Y em atraso, o mais antigo há D dias."
- **Comissões:** "Você deve R$ X de comissão a N funcionários."
- **Custos:** "A maior despesa foi {categoria} (P%)."

## Alertas acionáveis (limiares a validar com o PO)
1. Vendido muito maior que recebido: "Você vendeu R$ X e recebeu R$ Y. Veja Devedores."
2. Lucro negativo.
3. Queda de margem de mais de X pp contra o período anterior: conferir peças e comissões.
4. Valor em atraso há mais de 30 dias.
5. Comissão pendente alta.
6. Uma categoria de custo acima de P% do total.
7. OS com custo de peça zerado: a margem pode estar superestimada. Hipótese: depende de `total_cost_amount` poder ficar 0 por falta de cadastro.

## Estados vazios sugeridos
- **Custos:** "Nenhuma despesa paga no período. O filtro está em 'Pago'; inclua 'Pendente' para ver contas a pagar."
- **Devedores:** "Nenhum cliente com pagamento pendente com estes filtros."
- **Visão Geral:** "Nenhuma OS concluída neste período. Tente ampliar as datas." (em vez de zeros)
- **Comissões:** "Nenhuma comissão com estes filtros. A data usada é {referência/pagamento}."

## Recomendações priorizadas
1. **Alta:** decidir com o PO uma definição única de "Lucro" e rotular a base em cada tela (vendido ou recebido; quais custos). Alternativa mínima: subtítulo fixo (RC-01, 02, 04).
2. **Alta:** corrigir "a receber" em Comissões. É só texto e quase sem risco (RC-05).
3. **Alta:** explicar os modos Caixa e OS (RC-03).
4. **Média:** glossário, tooltips padronizados e nomes unificados (RC-06, 07).
5. **Média:** comparativo padrão e frase-resumo na Visão Geral (RC-11, 18).
6. **Baixa:** estados vazios, "-" para margem sem receita, trocar "Unknown".

Pendente de validação do PO: o conceito de lucro desejado, se o padrão é competência ou caixa, e os limiares de alerta. Nada foi implementado.
