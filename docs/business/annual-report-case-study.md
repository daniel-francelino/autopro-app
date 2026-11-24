# Estudo de caso: relatório "Acompanhamento anual do negócio"

Data: 2026-11-24. Somente análise; nenhum código alterado. Legenda: [EVID] = verificado no código/migrations; [HIP] = hipótese a validar.

## 1. Planilha do cliente (aba "MUNDO DOS MOTORES")

Uma linha por mês. Relações observadas [EVID, do enunciado]:
Comissão = 7% x Venda; Subtotal = Venda - Custo OS - Comissão; Líquido = Subtotal - Fixo - Diferença; Margem = Líquido / Venda.
Conferência Jan: 40.093 - 18.231 - 2.806,51 = 19.055,49 (a planilha mostra subtotal 16.248,98; ver P-aritmética abaixo). Líquido 7.055,49 = 16.248,98 - 8.000 - 1.193,49. Margem 7.055,49/40.093 = 17,60%. Logo o subtotal da planilha parece = Venda - Custo - Comissão - 2.806,51 de novo? (19.055,49 - 2.806,51 = 16.248,98): a comissão parece descontada duas vezes, ou a fórmula tem outro termo. [HIP] Confirmar a fórmula real com o cliente (pergunta 4).
Fev: 63.582 - 25.130 - 4.450,74 = 34.001,26; planilha 29.550,52 (diferença 4.450,74 = comissão de novo). Mesmo padrão em Mar/Abr. [EVID aritmético]
Nov/Dez são cenários manuais (projeção), com meta de margem 35%.

## 2. O que o sistema já tem

| Conceito | Fonte existente | Evidência |
|---|---|---|
| Venda total (faturamento) | Soma de `service_orders.total_amount` das OS `completed/invoiced/delivered`, mês da `completion_date` (fallback `entry_date`) | `supabase/migrations/20240101000122_create_report_overview_monthly_rpc.sql`, `...000117_create_report_overview_rpc.sql` |
| Custo OS | `service_orders.total_cost_amount` (custo de peças das OS finalizadas) | idem; `server/api/reports/overview.get.ts` (itemsCost) |
| Despesas pagas (outros custos) | `financial_transactions` type expense, status paid, mês de `payment_date` (fallback `due_date`), excluindo grupos `inResult=false` | RPC 117/122; `lib/utils/expense-groups.ts` |
| Grupos de despesa | `financial_categories.expense_group` (13 grupos). Fora do Resultado: peças/materiais, dívidas, investimento, retirada do sócio | migration 116; `lib/utils/expense-groups.ts` |
| Comissão (paga/pendente/a lançar) | `employee_financial_records` record_type=commission; despesas pagas de comissão já entram como despesa paga (grupo sintético "commissions" na exibição) | RPC 117, `...000121_create_report_commissions_rpcs.sql`, `server/utils/report-overview-commissions.ts` |
| Comissão estimada | pendente + a lançar, somada ao custo estimado | `overview.get.ts` (estimatedCommissions) |
| Lucro, margem, projeção | netProfit = receita - (despesas pagas + custo peças); profitMargin = netProfit/grossRevenue; projectedProfit/Margin incluem OS em andamento (`open/in_progress/waiting_for_part`) + despesas pendentes + comissões pendentes | `overview.get.ts` linhas ~170-177 |
| Série mensal 12 meses (receita x custo) | `report_overview_monthly`, retorna só meses com movimento; app preenche vazios | RPC 122; `app/pages/app/reports/index.vue` (monthlyChart) |
| Permissão | `reports.view` via `requireOrgPermission` | `overview.get.ts` |
| Regras de comissão | planos por funcionário (motor em TypeScript), `commission_release_mode`, `commission_due_mode/day/days` na organização | migrations 85, 110, 124 |
| Recorrência de despesas | colunas `recurrence`, `recurrence_end_date`, `parent_recurrence_id` em `financial_transactions` | migration 21 |

## 3. Mapa coluna da planilha -> sistema

| Coluna | Fonte | Status |
|---|---|---|
| MES | agrupamento por mês | Existe (RPC 122; janela fixa de 12 meses, precisaria de parâmetro de ano) |
| VENDA TOTAL | receita OS finalizadas/mês | Existe; base de data = conclusão. A planilha pode usar outra base (P1) |
| CUSTO OS | `total_cost_amount` | Existe como custo de peças; planilha pode incluir mão de obra terceirizada (P2) |
| COMISSAO 7% | comissões reais por funcionário (pagas/pendentes) | Parcial: sistema calcula por plano/funcionário; 7% fixo não existe como regra global [HIP] (P3) |
| SUBTOTAL | derivado | Calculável; fórmula da planilha diverge (item 1) |
| FIXO MOTOR | despesas fixas mensais (8.000) | Lacuna: não há conceito "fixo" de relatório. Despesas por grupo existem (aluguel, pessoal etc.); recorrência existe no cadastro, mas nenhum campo marca "custo fixo" [HIP: grupos como `facilities_utilities`, `administrative`, `personnel` poderiam representá-lo] (P5) |
| DIFERENÇA MOACIR | complemento do piso/garantia mínima de comissão? | Lacuna total. Há "Garantia Mínima (Piso)" em `employees` (migration 13, linha 67); pode ser a mesma ideia (diferença = piso - comissão: Jan 8.000 - 2.806,51 = 5.193,49, não bate com 1.193,49; 4.000 - 2.806,51 = 1.193,49 bate!). [HIP forte] Diferença = piso de 4.000 - comissão, mínimo 0: Fev 4.450,74 > 4.000 dá 0; Mar 4.000 - 3.902,36 = 97,64; Abr 4.000 - 2.372,09 = 1.627,91. Todos conferem. [EVID aritmético] Validar se é o piso do funcionário (P6) |
| LIQUIDO | derivado | Calculável |
| MARGEM | Líquido/Venda | Existe conceito (profitMargin), mas a base de custo difere |
| Meta 35% | n/d | Lacuna: não há meta configurável (nenhuma coluna em organizations) |
| Projeção Nov/Dez (cenários) | sistema projeta só OS em andamento + pendências reais | Lacuna: cenários manuais "pessimista/ideal" não existem |
| SEM NOTA / GARANTIAS / THIAGO | sem campo de tipo/garantia/sem nota em `service_orders` (busca nas migrations não achou) | Lacuna [HIP: categorias de OS fora da conta] (P8) |

## 4. Inconsistências relevantes entre planilha e sistema

- A planilha usa comissão fixa de 7% da venda, o sistema paga comissão por plano de funcionário e a lança com regra de vencimento. Comparar sem alinhar produz números diferentes.
- Despesas pagas de comissão já estão em "Pessoal"/custos; ao somar "comissão" e "despesas", evitar dupla contagem (o RPC 117 já trata isso para a Visão Geral).
- "Fixo motor" 8.000 é valor de planilha; no sistema, grupo `parts_materials` e `owner_withdrawal` ficam fora do resultado. A retirada do sócio poderia ser o "fixo" em alguns negócios (P5).
- `service_orders.status` na migration 18 não lista `invoiced`, mas as RPCs filtram por ele; presumivelmente adicionado em migration posterior (não verificado).

## 5. Perguntas ao Product Owner

1. Base de data da venda: conclusão da OS (como a Visão Geral), entrada, ou recebimento do pagamento (caixa)? A planilha deve bater com a Visão Geral?
2. O que é "Custo OS": apenas custo de peças (`total_cost_amount`), ou também serviços terceirizados/mão de obra?
3. Comissão: usar a comissão real do sistema (por plano de funcionário, paga + pendente + a lançar) ou um percentual global configurável (7%)? Em qual data a comissão entra no mês (conclusão da OS ou vencimento/pagamento)?
4. Confirmar a fórmula do Subtotal: a planilha parece subtrair a comissão duas vezes (Jan: 40.093 - 18.231 - 2.806,51 = 19.055,49, não 16.248,98). É erro da planilha ou existe outro termo? Qual fórmula o sistema deve adotar?
5. "Fixo motor" (8.000): é um valor cadastrado manualmente, soma de despesas de grupos específicos, ou despesas marcadas como fixas/recorrentes? Fica por mês fixo ou varia?
6. "Diferença Moacir": é o complemento do piso (garantia mínima) de comissão de um funcionário específico (hipótese: piso 4.000 - comissão, mínimo 0)? Vale por funcionário, só para um, ou para todos com piso? Entra nos custos do mês?
7. Quais despesas pagas devem entrar no líquido além de Fixo? Usar os grupos `inResult` existentes (peças, dívidas, investimento, retirada do sócio ficam de fora) ou regra própria do relatório?
8. "SEM NOTA / GARANTIAS / THIAGO": o que significa cada um? OS sem nota fiscal, OS de garantia e OS de um funcionário/cliente ficam fora da venda e/ou do custo? Hoje não há campo para marcar isso; criar tipo/marcador de OS é decisão de produto.
9. Meses futuros: mostrar apenas realizado, ou projetar com OS em andamento e despesas pendentes (como `projectedProfit` da Visão Geral), ou cenários manuais digitados (pessimista/ideal)? Quem edita os cenários e eles são salvos?
10. Meta de margem (35%): configurável por organização? Única por ano ou por mês? Como exibir (destaque abaixo da meta)?
11. Seleção de período: ano civil com seletor de ano, ou últimos 12 meses (como o gráfico atual)? Permitir ano anterior para comparativo?
12. Permissões: usar `reports.view` ou criar permissão própria (dados de margem e piso são sensíveis; o comissionado não deve ver)?
13. Margem: líquido/venda realizado, ou margem sobre receita projetada (como `projectedProfitMargin`)? Mostrar também total do ano e média?
14. Exportação (PDF/Excel) é necessária, como nos relatórios employees/commissions?
15. OS finalizadas sem `completion_date` (legado) entram no mês de entrada, com aviso, como hoje?
16. Despesas pendentes/vencidas do mês entram no líquido realizado ou só na projeção?

## 6. Riscos

- Números divergentes da planilha por regra de data/custo/comissão diferentes geram desconfiança; alinhar P1-P4 antes da especificação.
- Reuso: o RPC 122 pode ser a base (mensal), mas precisa de ano, comissões e fixos separados; decisão técnica fica para spec posterior.
