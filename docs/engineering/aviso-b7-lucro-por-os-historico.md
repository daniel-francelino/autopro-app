# Aviso B7: lucro por OS agora subtrai impostos (valores históricos mudam)

Decisão D5 (COM-4 Q4): a regra vale também para períodos já fechados.

- Fórmula do relatório de lucro "Pelas OS" (`server/utils/profit-report-helpers.ts`): lucro = `total_amount` - `total_cost_amount` - `total_taxes_amount` - `commission_amount`, igual ao modal/card da OS.
- Antes, `total_taxes_amount` não era subtraído, então o lucro e a margem eram maiores. Exemplo: total 1000, custo 300, impostos 60, comissão 100 passa de lucro 600 (60%) para 540 (54%).
- Impacto: cards, evolução diária, top 10 OS e variações contra período anterior do modo "Pelas OS". O resultado fica igual apenas em OS sem impostos.
- Não muda: modo Fluxo de Caixa (transações) e Resultado do Período. Receita, caixa e lucro continuam distintos.
- A resposta da API ganha o campo aditivo `taxesCost`; `costs` passa a incluir impostos.
- Sem backfill nem migration: a mudança é só de cálculo na leitura. Relatórios exportados antes da mudança não coincidem com os atuais.
