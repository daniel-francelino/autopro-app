# Fase 7: base única de receita, caixa e resultado (desenho)

Autor: `software-architect` (2026-11-17), gravado pela sessão principal. Plano: `docs/engineering/reports-audit-backlog-implementation-plan.md`; decisões: backlog D1, D4, D9, 1.6a. Fatos de código: `completion_date` é gravado só para OS novas (BL-56, sem backfill); `financial_transactions.payment_date` existe (migration 114, null no legado); `due_date` segue como data de caixa nos relatórios; `purchases/[id]/pay` não toca `financial_transactions`.

## Pontos de atenção
1. **Dupla contagem de comissão no Resultado:** toda comissão paga vira expense (categoria "Salários") em `financial_transactions` (comentário em `server/utils/profit-report-helpers.ts:123-130`); o Resultado por competência já subtrai `commission_amount` da OS. Identificar e excluir as despesas de comissão da parcela "despesas" (forma de identificar NÃO provada; verificar com data-integrity-auditor antes do L7.1).
2. Hoje o Overview NÃO subtrai peças nem comissão (`overview.get.ts:74`: `netProfit = grossRevenue − totalCosts`): o número do dono muda.
3. Mistura de bases é decisão (D1.5/1.6): peças e comissão por competência (conclusão); despesas por caixa (`payment_date`). Rotular na tela.
4. `purchase_returns` não é lido por nenhum relatório (colunas: `total_returned_amount`, `status`, `purchase_id`, `financial_transaction_id`).

## Fórmulas-alvo
- **Faturamento (competência), DECIDIDO:** OS com status {completed, invoiced, delivered} e `completion_date` no período; bruto = `total_amount`, com desconto e imposto em linhas à parte; sem taxa de maquininha (aviso 1.7 A).
- **Caixa, DECIDIDO:** income/expense `paid` por `COALESCE(payment_date, due_date)`; pendentes à parte (a pagar/a receber); Investimento e Retirada ficam no Caixa.
- **Resultado, DECIDIDO:** Faturamento − Σ `total_cost_amount` das mesmas OS − comissão − despesas pagas (por payment_date); Investimento e Retirada fora; compra paga nunca entra; mostrar linhas e excluídos.
- **NÃO decidido:** (a) como separar comissão paga (expense) da comissão por OS; (b) se o imposto da OS (`total_taxes_amount`) é subtraído (proposta: sim, como no Lucro por OS); (c) BL-33 compra paga como saída no Caixa (não implementar sem resposta; risco de dupla contagem); (d) Grupo (1.6a)/BL-58; (e) BL-32 período anterior e BL-50 textos; (f) regra de bônus no modo conclusão (BL-22); (h) fallback de OS legada sem `completion_date` (leitura: `completion_date ?? entry_date`, backfill 115 adiado).

## Matriz relatório × base atual × alvo
Overview (entry_date; despesas por due_date; sem peças/comissão) → completion_date + Caixa por payment_date + Resultado completo. Lucro modo OS (entry_date; sem filtro de status por padrão) → completion_date, status final, orçamento fora. Lucro modo Caixa (due_date) → COALESCE(payment_date, due_date), só paid. Custos (despesas por due_date; receita por entry_date e payment_status da OS) → despesas pagas por payment_date; receita pela base única. Painel (status final + entry_date) → completion_date (sem regredir BL-02). Clientes (entry_date; inclui orçamento/abertas) → só status final (BL-20), BL-19. Itens (status opcional; sem desconto/imposto) → status final, desconto/imposto da OS (BL-27). Compras/Fornecedores (só bruto) → bruto, devolvido, líquido (BL-34).

## Estratégia
Helper puro em `server/utils/report-revenue-base.ts`: `resolveOrderRevenueDate` (`completion_date ?? entry_date`), `isRevenueOrder`, `calcRevenue` (retorna revenue, discount, taxes, net, count, excludedCount/excludedByReason, basis), `resolveCashDate`, `isCashEntry`, `calcCash`, `calcResult`; dia civil via `dayKeyBRT`. Teste de paridade em `tests/fast/reports/` (mesmo recorte => mesmo Faturamento ao centavo em Overview, Lucro, Custos, Painel, Clientes, Itens; casos: OS aberta num mês e concluída no outro, legada sem completion_date, lançamento legado sem payment_date, payment_date ≠ due_date, cancelada/orçamento fora, comissão paga não duplicada, Investimento/Retirada fora, parcial). Migrar um relatório por vez.

## Lotes
L7.0 helper + teste de paridade (nenhum número muda). L7.1 Overview. L7.2 Lucro (OS e Caixa). L7.3 Custos. L7.4 Painel e Clientes. L7.5 Itens. L7.6 Compras (BL-34 bruto/devolvido/líquido). L7.7 BL-32/BL-50. L7.8 BL-58 (só com PO). Cada lote: revisão do financial-auditor e reporting-analyst; nota de release; rótulo visível da base.

## Decisão de execução desta rodada
Implementados agora apenas L7.0 (nenhum número muda) e L7.6 (BL-34, D9 C decidido). L7.1-L7.5 mudam o lucro/receita visíveis ao dono e dependem de (a) identificar comissão paga e (b) imposto no Resultado: ficam para depois, com o helper pronto.
