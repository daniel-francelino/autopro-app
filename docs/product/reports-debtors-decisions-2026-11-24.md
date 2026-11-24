# Relatório Devedores — decisões de produto (2026-11-24)

Decisões do `product-owner` (delegadas pelo usuário) sobre as dúvidas Q1-Q7 de
`docs/reporting/audits/2026-11-24-debtors-report-improvement-plan.md`.
Escopo: cards de resumo e tabela/filtros. Sem ações de cobrança; regras de cálculo e valores não mudam.

## Decisões

| Q | Decisão |
|---|---|
| Q1 | API aditiva reduzida: `summary.overdueByAge` (faixas 1-30, 31-60, 61-90, 91+; `{amount,count}`; soma = `totals.overdue`), `summary.topDebtor`, `summary.oldestOverdueDays`. Sem `itemsCount`. Passo 6. |
| Q2 | Status ordenado por gravidade (passo 5, sem API). "Em atraso" ordenável via `sortBy=overdue_amount` (passo 6). |
| Q3 | Card "Cancelado" sempre visível, 4º card, sub "fora do total". |
| Q4 | Renomear o filtro para "Vencimento no período". Padrão (mês corrente) NÃO muda agora; ele esconde dívidas de meses anteriores ao abrir (`debtors.get.ts:157-161`, `useReportDateRange.ts:8-21`). Pendente: dono decide separadamente. |
| Q5 | "Limpar filtros" zera só os 4 filtros (clientes, status de pendência, forma de pagamento, status da OS). Período e busca ficam. |
| Q6 | Remover "Orçamento" de Status da OS (a API exclui `estimate`). |
| Q7 | Coluna "Em atraso" sempre visível. Se 360 px falhar, ocultar "Itens" antes. |

## Passos aprovados (PRs pequenos, nesta ordem)

1. Correções: mojibake (`debtors.vue:236`), `aria-label` em Cliente/OS e olho, "1 dia"/"N dias".
2. Erro e vazio contextual (DEB-01): 500/400 mostram alerta com retry; vazio diferencia com e sem filtros.
3. Cards do plano §3.1.1 com Cancelado sempre visível; adicionar `cancelled` ao tipo `DebtorsTotals`.
4. Filtros: grade, rótulo, Limpar (4 filtros), contador de ativos, remover "Orçamento".
5. Tabela: coluna "Em atraso", alternância com texto e `aria-pressed`, alvos 44 px, Status por gravidade.
6. API aditiva (A1 reduzido + A2) e cards de faixas, maior devedor e mais antigo.

## Critérios de aceite

- Passos 1-5: nenhum valor muda; sem mudança de API; Em atraso + Em dia = Total na tela; sem NaN com total 0.
- Passo 2: 500 e 400 nunca mostram "Nenhum devedor"; alerta com retry.
- Passo 4: Limpar dispara uma requisição e mantém período e busca; 360 px sem scroll horizontal da página.
- Passo 6: contrato atual intacto; soma das faixas = `totals.overdue` (ajuste de centavo na faixa 91+, documentado); `topDebtor` respeita filtros e é `null` sem devedores; `sortBy` inválido cai em `earliest_due`.
- Sem nova ação de cobrança; gates `ActionCode.REPORTS_DEBTORS` e `reports.debtors` mantidos.
