# Relatório de Lucro: como funciona

Rota: `app/pages/app/reports/profit.vue`. Duas abas, **Mensal** e **Anual**. Permissão: `reports.profit`. Atualizado em 2026-11-26.

> Versões anteriores deste documento descreviam os modos "Fluxo de caixa" e "Pelas OS". Eles foram substituídos. O histórico está no Git. Decisões de produto e perguntas em aberto: [profit-report-spec.md](../product/profit-report-spec.md) e [annual-report-spec.md](../product/annual-report-spec.md).

## 1. Regra única de lucro

O Lucro usa as mesmas definições da Visão Geral. Mesmo mês, mesmo número.

| Item | Regra |
|---|---|
| Receita | OS Concluídas, Faturadas ou Entregues, pela data de conclusão (`COALESCE(completion_date, entry_date)`). Não é dinheiro recebido. |
| Peças | Custo das OS da receita (`total_cost_amount`). |
| Comissões | Comissões **pagas** das OS concluídas no período. Conta no mês da conclusão da OS, mesmo que o pagamento seja em outro mês. |
| Despesas pagas | Por data de pagamento (sem data: vencimento). **Sem nenhuma despesa de comissão.** Só grupos que contam no resultado. |
| Fora do resultado | Categorias de despesa marcadas como "fora do lucro" (campo `counts_in_result`, Financeiro > Categorias). Padrão sugerido pelo grupo: Peças e materiais, Investimento, Retirada do sócio, Dívidas e financiamentos. Não reduzem o lucro. |
| Excluídos | Orçamentos, OS canceladas, despesas canceladas. |

- **Lucro realizado** = Receita − Peças − Comissões pagas das OS − Despesas pagas.
- **Margem** = Lucro ÷ Receita × 100. Sem receita: "—" (a Visão Geral mostra 0).
- A comissão aparece uma vez só (nunca também em Despesas).

## 2. Aba Mensal

Seletor de mês e meta de margem (padrão 35%, salva no localStorage do navegador). Grupos de cards:

1. **Realizado**: Receita, Custos (detalhe: peças, comissões pagas, despesas pagas), Lucro realizado, Margem realizada.
2. **Previsto**: Receita (OS em andamento com entrada no mês), Custos previstos, Lucro previsto. O detalhe de custos separa:
   - OS concluídas: comissões pendentes (lançadas e não pagas) e comissões a lançar;
   - OS em andamento: peças, comissões pendentes e a lançar;
   - Despesas a pagar com vencimento no mês.
3. **Projetado** = Realizado + Previsto (receita, custos, lucro, margem).
4. **Pagamentos** (informativo, não altera lucro nem margem): Recebido e A receber das OS concluídas no mês, com a contagem de OS quitadas, parciais e sem pagamento.

Abaixo: Margem vs meta (bullet de realizada e projetada) e Despesas por grupo (pagas, a pagar e total), separadas em **Despesas fixas** e **Despesas variáveis** pelo Comportamento da categoria (migration 133; "Sem classificação" só aparece se houver valor); grupos fora do lucro em bloco separado, só para consulta.

O popover do card Custos (Realizado) mostra Peças, Comissões, Despesas fixas pagas e Despesas variáveis pagas. A quebra vem da migration 134 (`expensesByBehaviorGroup`); sem ela a tela mostra Despesas pagas e a tabela sem divisão. Fixas x variáveis em cards fica no relatório de Custos.

Estados: mês atual é "Parcial até dd/mm"; mês futuro mostra "—" no realizado; erro do previsto não derruba o realizado ("Indisponível" + tentar novamente).

## 3. Aba Anual

- Os mesmos grupos de cards da aba Mensal, com o período 01/01 a 31/12 (componente compartilhado `ProfitKpiGroups.vue`).
- Gráfico "Venda x Custos e margem vs meta" e o bullet "Margem do ano vs meta".
- Tabela dos 12 meses: Nº OS, Venda total, Custo OS, Comissões, Despesas fixas, Despesas variáveis (migration 134), Líquido e Margem %. Clique no mês abre a aba Mensal dele.
- Margem do ano = Σ líquido ÷ Σ venda (não é a média das margens).
- A soma dos 12 meses da tabela = Realizado dos cards.

## 4. Onde está o código

| Parte | Arquivo |
|---|---|
| Cálculo mensal e do período | `server/utils/report-profit-monthly.ts` (`loadProfitPeriod`) |
| Comissão por competência da OS | `server/utils/report-commission-competence.ts` |
| Previsto de comissões (concluídas x em andamento) | `server/utils/report-overview-commissions.ts` (`computeCommissionsForecastByOrderKind`) |
| Anual | `server/utils/report-annual.ts`, `server/api/reports/annual.get.ts` |
| Visão Geral (mesma regra) | `server/api/reports/overview.get.ts` |
| RPCs | `report_overview`, `report_overview_payments`, `report_annual_monthly` (128), `report_profit_monthly_extras` (129, 130, 132, 134), `report_commission_base` (121, 131) |
| Telas | `ProfitMonthlyView.vue`, `ProfitKpiGroups.vue`, `AnnualView.vue` |
| Ajuda lateral | `app/constants/page-help/profit.ts` |

## 5. Pontos de atenção

- O relatório de **Custos** ainda usa a comissão pela data de pagamento e pode divergir do Lucro e da Visão Geral.
- Mudar custo ou desconto de uma OS depois do lançamento da comissão não recalcula a comissão. Isso aparece em "Comissão estimada x lançada" no relatório de Comissões (auditoria: `docs/financial/audits/comissao-estimada-x-lancada-lancado-a-mais.md`).
- As regras acima foram validadas nos testes `tests/fast/reports/*` com referência em memória (`tests/support/*-reference.ts`) e por conferência manual do SQL no banco de desenvolvimento, não por teste automatizado em Postgres.
- Valores de meses anteriores podem mudar com cancelamento, estorno ou edição de OS.
