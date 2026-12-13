# Relatório de Lucro: especificação de produto (Mensal e Anual)

- Data: 2026-11-24. Autor: product-owner (spec consolidada).
- Status: **proposta para validação**. Nenhuma decisão de negócio foi aprovada pelo dono. Os padrões adotados abaixo são seguros e reversíveis; ver seção 9.
- **Atualização 2026-11-26 (leia primeiro):** onde esta spec diverge, vale o que está em [docs/reports/profit-report.md](../reports/profit-report.md). Mudanças aprovadas pelo dono depois desta spec:
  - **Q2/B**: a comissão do realizado é a **paga das OS concluídas no período** (competência pela conclusão da OS), não a paga no mês do pagamento. Despesas pagas excluem toda comissão. A Visão Geral e o Anual seguem a mesma regra.
  - Previsto separa OS concluídas (comissões pendentes e a lançar) de OS em andamento (peças, comissões pendentes e a lançar).
  - Novo grupo **Pagamentos** (Recebido e A receber, informativo) abaixo do Projetado.
  - Mensal sem cascata nem acumulado diário; Anual sem cascata e sem custos empilhados, com os mesmos cards do Mensal para o ano.
  - As seções 4 a 6 abaixo descrevem a proposta original e não foram reescritas.
- Entradas consolidadas:
  - `docs/reporting/audits/2026-11-24-profit-report-analysis.md` (reporting-analyst; achados PR-01 a PR-12).
  - `docs/business/2026-11-24-profit-report-business-analysis.md` (business-analyst; perguntas Q1 a Q15 e requisitos M-1 a M-10, Y-1 a Y-6).
  - `docs/product/research/2026-11-24-profit-report-research.md` (product-researcher; evidência de fontes de fornecedores, viés comercial).
- Base de verdade verificada no código nesta spec:
  - Visão Geral: `server/api/reports/overview.get.ts:159-177` (`totalCosts = paidExpenses + itemsCost`; `estimatedCosts = pendingExpenses + estimatedItemsCost + (pending + unlaunched)`; `netProfit`, `estimatedProfit`, `projectedProfit`).
  - Anual: `server/utils/report-annual.ts`, `server/api/reports/annual.get.ts`, `app/components/reports/annual/AnnualView.vue`; spec `docs/product/annual-report-spec.md` (D-01 a D-20).
  - Lucro atual: `app/pages/app/reports/profit.vue` (modos `cash_flow`, `by_order`, `annual`).
- Premissa central: **uma única definição de lucro**, a da Visão Geral/Anual (fonte única). O Mensal é a Visão Geral com período = um mês. O Anual é a soma dos 12 meses do Mensal.

Legenda: **[V]** verificado no código ou doc lido nesta spec; **[D]** vindo de documento (pode estar desatualizado); **[H]** hipótese a validar; **[DONO]** exige decisão do dono (ver seção 9).

---

## 1. Problema e objetivo

**Problema.** Hoje a tela de Lucro tem três "lucros" com datas, bases e custos diferentes (PR-01). O modo default (Fluxo de Caixa) usa `due_date` e inclui grupos fora do resultado (investimento, dívida, retirada) (PR-02). O modo Pelas OS usa `entry_date` e desconta impostos e comissão integral (PR-04, PR-05). Nenhum mostra o que já foi realizado e o que ainda está previsto no mês (PR-06). O dono não consegue responder "quanto já ganhei, quanto já gastei e quanto ainda vou ganhar e gastar neste mês".

**Objetivo.** Substituir o conteúdo do Lucro por duas visões coerentes com a Visão Geral:

1. **Mensal**: escolher um mês; ver Realizado, Previsto e Projetado de receita, custos e lucro; entender a composição com gráficos.
2. **Anual**: a visão já especificada em `annual-report-spec.md`, com drill-down para o mês.

**Fora do objetivo.** Não criar uma quinta definição de lucro; não mudar números da Visão Geral; não criar regra financeira nova sem decisão do dono.

---

## 2. Perguntas em aberto: recomendações

Cada linha responde às Q1 a Q15 de `docs/business/2026-11-24-profit-report-business-analysis.md` (seção 5). Coluna "Tipo": **[DONO]** exige decisão do dono (financeira ou de histórico); **Produto** = o PO recomenda e o dono deve confirmar, sem impacto financeiro direto.

| # | Pergunta (resumo) | Recomendação | Justificativa | Tipo | Padrão adotado no MVP |
|---|---|---|---|---|---|
| Q1 | Base oficial do lucro mensal: competência ou misto? | Base **mista da Visão Geral**: venda por data de conclusão da OS; despesa paga por `COALESCE(payment_date, due_date)`; despesa pendente por `due_date`. Este é o "Lucro" principal. Caixa vira rótulo separado (Q13). | É a regra já usada pela Visão Geral e pelo Anual; é a única que reconcilia entre telas (PR-01, PR-04). Mudar exige mudar a Visão Geral. | **[DONO]** | Adotar a Visão Geral. |
| Q2 | Comissão: em qual mês entra? Pendente aparece no mês? | Comissão **paga** entra no mês do pagamento (realizado). Comissão **pendente e a lançar** entram no previsto do período, como na Visão Geral. Vigência (`due_date` de `employee_financial_records`) define só o calendário a pagar, não o mês do lucro. | Consistente com Visão Geral e Anual; evita dupla contagem (a comissão aparece uma vez, como despesa paga ou como previsto). Trocar para competência por OS muda o histórico (Q14). | **[DONO]** | Pagamento para o realizado; pendente + a lançar no previsto. |
| Q3 | Bônus: custo no mês da geração, do vencimento ou do pagamento? | Bônus pago = despesa de pessoal no mês do pagamento (como hoje). Bônus pendente **não** entra no lucro previsto; aparece como linha informativa "Bônus a pagar (sem vencimento)". Sem vigência nova. | Não há `due_date` de bônus (D10, [D]); inventar vigência é criar regra. Hoje o bônus pendente não aparece em nenhuma visão (A9). | **[DONO]** | Pago no mês do pagamento; pendente informativo. |
| Q4 | Imposto da OS (`total_taxes_amount`): descontar em todos os relatórios? Evitar duplicidade com grupo "Impostos e taxas"? | **Não descontar** no MVP (paridade com Visão Geral e Anual, D-17). Mostrar o valor como linha informativa "Impostos das OS (não descontados no lucro)". Risco de dupla contagem com `taxes_fees` fica registrado. | Descontar muda Visão Geral e Anual ao mesmo tempo (decisão transversal). Mostrar o valor dá visibilidade sem mudar números. | **[DONO]** | Não descontar; informativo. |
| Q5 | Taxa de maquininha: descontar da receita ou tratar como despesa? Desde quando? | **Não descontar** no MVP; nota "taxa de cartão não descontada". Decisão de tratamento (redutor de receita ou despesa) e data de início ficam para o dono. | Muda receita histórica; sem dado confirmado de regra (RPT-1, D1.7 "só avisar"). | **[DONO]** | Não descontar; nota. |
| Q6 | Despesas fixas x variáveis: por grupo, por recorrência ou campo novo? | MVP agrupa por **grupo de despesa** (13 grupos, `lib/utils/expense-groups.ts`). Sem campo novo. Fase 2: dono mapeia quais grupos são fixos e o ponto de equilíbrio passa a existir. | Não existe atributo de fixo (A8). Campo novo exige migration e classificação de negócio. | Produto (classificação é do dono) | Agrupar por grupo. |
| Q7 | Investimento, retirada e dívidas: no mês (informativo) ou só no caixa? | **Informativo**, em bloco separado abaixo do lucro, com valores pagos e pendentes. Não entram no lucro. | Evita "prejuízo" ou "lucro" falso por compra de máquina ou pró-labore (R2). O dono precisa ver quanto saiu do caixa no mês. | **[DONO]** (afeta leitura de "quanto gasto") | Bloco informativo com valores. |
| Q8 | Mão de obra: é preciso custo de serviço por OS? Terceirizados entram no CMV? | **Não criar** conceito novo de mão de obra no MVP. Peças = custo das OS (CMV). Terceirizados (grupo `outsourced_services`) ficam em despesas do resultado, como hoje. | Não existe custo de mão de obra por OS (A-tabela 2.1); criar exige dado e regra novos. | Produto | Manter como hoje. |
| Q9 | Previsto do mês: o que compõe? Recorrências? Parcelas a receber? | Previsto = **OS em andamento** (receita e peças estimadas) + **despesas pendentes** por vencimento + **comissões pendentes e a lançar**. **Não incluir**: parcelas a receber (são caixa e já estão na receita da OS, então contariam em dobro); recorrências não geradas; médias históricas. | Mesma composição da Visão Geral; sem método de projeção inventado (D-09 do anual). | Produto (dono valida) | Composição da Visão Geral. |
| Q10 | Cancelamento e estorno: mês original reescrito ou estorno no mês do cancelamento? FIN-3 (A/B/C)? | **MVP mantém o comportamento atual** (soft delete reescreve o mês) e acrescenta aviso "valores de meses anteriores podem mudar após cancelamento ou estorno". Não criar linha de estorno no MVP. Antes de confiar em receita de OS canceladas, FIN-2 e FIN-3 precisam de decisão. | Mudar o modelo de estorno é decisão financeira (inclusive comissão paga, KF-40). Aviso é reversível e não altera número. | **[DONO]** | Manter + aviso. |
| Q11 | Mês corrente: mostrar realizado até hoje + previsto até o fim do mês? Meta persistida? | **Sim**: "Parcial até dd/mm"; Realizado até hoje; Previsto até o fim do mês com base das pendências. Meta de margem 35% na sessão, sem persistência (mesmo padrão do anual, D-10). Persistir meta por organização é Fase 2. | Evita margem enganosa (R6, ANU-03). | Produto (meta é do dono) | Meta na sessão. |
| Q12 | Anual: mensal com previsão para meses futuros? Comparativo com ano anterior? | MVP: tabela de 12 meses com Realizado; mês corrente com Realizado + Previsto; meses futuros "—"; cartão de projeção do ano (Visão Geral). Comparativo com ano anterior: Fase 2. | Sem método aprovado para projeção mensal futura (D-09). Comparativo é aumento de escopo. | Produto | Conforme D-09 e D-11 do anual. |
| Q13 | Substituição: Lucro absorve ou aponta para Visão Geral/Anual? Caixa e Pelas OS ficam? | Lucro passa a ter **Mensal** (default) e **Anual**. "Fluxo de Caixa" vira **"Entradas e saídas (caixa)"**, secundário, sem a palavra "lucro". "Pelas OS" vira **"Margem por OS (legado)"** com nota de que não é o lucro do período. Remoção: Fase 2, após validação. | Evita quatro lucros (R11) sem quebrar quem usa a tela hoje; renomear é reversível. | Produto (remoção afeta usuários) | Renomear; manter. |
| Q14 | Aceitar que meses históricos mudem ao migrar para `completion_date` e `payment_date`? OS sem `completion_date`? | **Aceitar**, com aviso em nota de release e no relatório: contador "OS sem data de conclusão: N" e "despesas pagas sem data de pagamento: N" (P6). **Não reescrever dados** nesta entrega. | Pagamento/conclusão são regra oficial já aplicada na Visão Geral; números antigos do Lucro atual já não batem com ela (R10). | **[DONO]** (mudança de histórico) | Aceitar com aviso. |
| Q15 | Permissão: `reports.profit` x `reports.view`? Comissão por funcionário no Lucro? | **`reports.profit`** em página e endpoints (já exigido pelos endpoints de Lucro e pelo Anual). **Sem valores por funcionário**: só totais da organização (RPT-2). Aplicação de `enforceReportAccess` (plano/licença): ver decisão J na seção 9. | Dado de comissão individual é sensível; o Anual já adota o mesmo padrão (D-12). | Produto; plano é **[DONO]** | `reports.profit`; só totais. |

### 2.1 Perguntas adicionais identificadas nesta spec

| # | Pergunta | Recomendação | Tipo |
|---|---|---|---|
| Q16 | Pendências de meses anteriores (despesa vencida antes do mês, OS em andamento aberta antes do mês) entram no previsto do mês? | **Não** entram no previsto do mês (paridade com a Visão Geral, que filtra por período). Aparecem em cartão informativo "Pendências de meses anteriores: N despesas (R$ X) e N OS em andamento (R$ Y)". | **[DONO]** (afeta o número "projetado") |
| Q17 | Taxa de cartão e impostos entram no mês de qual data? | Mesma regra do grupo de despesa (pagamento ou vencimento). Nada novo. | Produto |

---

## 3. Escopo

### 3.1 MVP

- Página Lucro com duas abas principais: **Mensal** (default, mês corrente) e **Anual**.
- Aba **Mensal**: seletor de mês com anterior/próximo; cartões de resumo (Realizado, Previsto, Projetado) para receita, custos e lucro; margem realizada e projetada contra meta 35% (na sessão); cascata do mês; tabela Realizado | Previsto | Total por linha; quebra de despesas por grupo (pagas e pendentes); bloco informativo "Fora do resultado" e "Impostos das OS (não descontados)"; cartão "Pendências de meses anteriores"; linha acumulada diária do realizado; avisos de mês parcial e de dados legados.
- Aba **Anual**: a especificação `annual-report-spec.md` já implementada, com (a) clique no mês abrindo a aba Mensal daquele mês, (b) no mês corrente, Realizado + Previsto; meses futuros "—"; (c) gráfico empilhado de custos (Custo OS, Comissões, Despesas) com linha de margem e meta; (d) cascata do ano.
- Abas secundárias renomeadas: "Entradas e saídas (caixa)" e "Margem por OS (legado)" (Q13).
- Todas as contas pela mesma definição da Visão Geral (Seção 4). Parity tests (Seção 7).
- Nenhuma alteração de números da Visão Geral, Custos ou Comissões.

### 3.2 Fase 2

- Previsto por calendário: recebimentos (parcelas a receber, vencido x a vencer) por dia (`report_overview_payments`, mig. 120, depende de validação e de decisão de produto).
- Linha de lucro acumulado previsto por dia (exige série diária do previsto, que a RPC 117 não entrega).
- Comparativo com mês anterior e com ano anterior.
- Classificação fixa x variável por grupo e ponto de equilíbrio (depende de Q6).
- Meta de margem persistida por organização e ano (depende de Q11 e de migração).
- Drill-down de cada linha para OS, comissões e despesas (M-8).
- Alertas completos (M-9): comissões vencidas pela vigência, receita estornada no mês.
- Colunas de Comissões pendentes e Bônus no anual (Y-1).
- Decomposição de custos por grupo no ano (Y-4).
- Taxa de maquininha e desconto de impostos, somente após decisão Q4/Q5.
- Ranking "OS mais lucrativas" dentro do mês (PR-10).
- Remoção das abas "Caixa" e "Margem por OS", após validação.
- Exportação (fora do MVP, conforme anual D-14).

### 3.3 Fora de escopo (não recomendado)

- Projeção de fechamento por método estatístico (research item 6, sem fonte; exige método aprovado).
- Heatmap e small multiples (research: nice-to-have, baixa confiança).
- Lucro por funcionário ou mecânico (RPT-2 e dado sensível).
- Consolidação de várias organizações (D-18 do anual).

---

## 4. KPIs e fórmulas

Período = mês civil (dia civil BRT, `dayKeyBRT`/`todayKeyBRT`). Para cada mês `m`: `from = 1º dia`, `to = último dia`. Valores em R$ com 2 casas (`roundMoney`).

| KPI | Fórmula | Fonte (Visão Geral / RPC) | Rótulo na tela |
|---|---|---|---|
| Receita realizada (R) | Σ `total_amount` de OS `completed`, `invoiced`, `delivered`, `deleted_at IS NULL`, com `COALESCE(completion_date, entry_date)` em m | `grossRevenue` (117) | "Receita (OS concluídas)" |
| Receita prevista (P) | Σ `total_amount` de OS `open`, `in_progress`, `waiting_for_part` em m (estimativa) | `estimatedRevenue` (117) | "Receita prevista (OS em andamento)" |
| Custo OS realizado (C_o) | Σ `total_cost_amount` das OS concluídas de m | `itemsCost` | "Peças das OS" |
| Custo OS previsto (C_op) | Σ `total_cost_amount` das OS em andamento de m | `estimatedItemsCost` | "Peças previstas" |
| Comissões pagas (K) | Despesas pagas em Resultado de m, ligadas a `employee_financial_records` `record_type='commission'` | `commissions` do Anual / grupo "Comissões" | "Comissões pagas" |
| Comissões previstas (K_p) | `computeOverviewCommissions`: pendentes + a lançar do período | `pending + unlaunched` | "Comissões a pagar" |
| Despesas pagas (E) | Despesas `paid` em Resultado de m, `COALESCE(payment_date, due_date)`, **excluindo** comissões (K) | `paidExpenses` − K | "Despesas pagas" |
| Despesas pendentes (E_p) | Despesas pendentes em Resultado com `due_date` em m | `pendingExpenses` | "Despesas a pagar" |
| **Lucro realizado (L)** | R − C_o − K − E | = `netProfit` da Visão Geral | "Lucro realizado" |
| Lucro previsto (L_p) | P − (C_op + K_p + E_p) | = `estimatedProfit` | "Lucro previsto" |
| **Lucro projetado** | L + L_p | = `projectedProfit` | "Lucro projetado" |
| Margem realizada | L ÷ R × 100; "—" se R = 0 | Anual: `profitMargin` | "Margem realizada" |
| Margem projetada | (L + L_p) ÷ (R + P) × 100; "—" se (R + P) = 0 | = `projectedProfitMargin` | "Margem projetada" |
| Δ meta (pp) | Margem − meta (35 por padrão) | cálculo de tela | "vs meta (pp)" |
| Pendências anteriores | Despesas pendentes com `due_date` < início de m, e OS em andamento com data < início de m | a calcular (RPC nova ou extensão) | "Pendências de meses anteriores" |
| Impostos das OS (informativo) | Σ `total_taxes_amount` das OS concluídas de m | a calcular | "Impostos das OS (não descontados)" |
| Fora do resultado (informativo) | Despesas em grupos `inResult=false` (pagas e pendentes) | a calcular | "Fora do resultado (não entra no lucro)" |

Identidades que devem valer (testes):
- L = `netProfit`; L + L_p = `projectedProfit`; R + P = `projectedRevenue`; C_o + K + E = `totalCosts`.
- Anual: Σ (12 meses) de R, C_o, K, E = totais do ano; margem do ano = Σ L ÷ Σ R (nunca média de margens).

Divergência conhecida: a Visão Geral devolve margem 0 quando não há receita (`overview.get.ts:175`). O Mensal e o Anual devolvem "—". **Não** alterar a Visão Geral nesta entrega; registrar a diferença na nota de rodapé.

---

## 5. Gráficos por seção

Escolhas baseadas em `docs/product/research` (seção 2) e na pergunta que cada gráfico responde. A implementação usa a biblioteca já existente; se não suportar um tipo, o Developer usa a alternativa indicada.

### 5.1 Aba Mensal

| Seção | Visual | Pergunta que responde | Dados | Alternativa se o tipo não existir |
|---|---|---|---|---|
| Cartões de resumo | 3 colunas (Realizado / Previsto / Projetado) × 3 linhas (Receita, Custos, Lucro) + Margem | "Quanto já ganhei, gastei e quanto falta?" | R, P, C, K, E, K_p, E_p, L, L_p | Tabela |
| Cascata do mês | Waterfall: Receita realizada → − Peças → − Comissões pagas → − Despesas pagas → = **Lucro realizado** → + Receita prevista → − Custos previstos → = **Lucro projetado** | "De onde vem e para onde vai o lucro do mês?" (research §2, cascata receita → lucro) | Seção 4 | Barras empilhadas com base invisível |
| Tabela DRE | Linhas: Receita; Peças; Comissões; Despesas; **Lucro**; Margem. Colunas: Realizado, Previsto, Total | "O que compõe cada número?" (research: "Tabela DRE previsto x realizado com drill-down") | Seção 4 | — (é a fonte de verdade da tela) |
| Margem vs meta | Bullet chart: margem realizada e projetada contra a meta (35%) | "Estou na meta?" (research: bullet charts) | Margens | Barra horizontal com linha de meta |
| Custos por grupo | Tabela (pagas / pendentes / total) por grupo; barra horizontal opcional | "Onde o dinheiro saiu/vai sair?" | `expensesByGroup` (117) | Tabela |
| Acumulado diário | Linhas: receita acumulada e custo acumulado realizados por dia | "Como o mês andou até hoje?" | Série diária da RPC 117 (somente realizado) | Tabela por semana |
| Informativos | Tabela simples: Fora do resultado; Impostos das OS; Pendências anteriores | "O que não entra no lucro mas pesa no caixa?" (Q7, Q4, Q16) | Seção 4 | — |

Rejeitado no MVP: donut de custos (research: apenas até 5 categorias; os 13 grupos excedem); heatmap (nice-to-have, baixa confiança); ponto de equilíbrio (depende de Q6, Fase 2).

### 5.2 Aba Anual

| Seção | Visual | Pergunta que responde | Dados |
|---|---|---|---|
| Tabela 12 meses | Tabela atual (Venda, Custo OS, Comissões, Despesas, Líquido, Margem, Δ meta) com clique no mês para a aba Mensal | "Como foi cada mês?" | `annual.get.ts` |
| Custos empilhados por mês | Barras empilhadas (Custo OS, Comissões, Despesas) somente meses realizados + linha de margem % (eixo secundário) e linha tracejada da meta | "Como os custos variaram e a margem acompanhou?" (research: barras empilhadas para composição por mês) | Anual |
| Cascata do ano | Venda do ano → Peças → Comissões → Despesas → Lucro do ano | "De onde veio o lucro do ano?" | Totais do ano |
| Margem do ano | Bullet chart contra a meta | "Atingi a meta no ano?" | Margem do ano |

Fase 2: linha de lucro acumulado mês a mês; comparação com ano anterior (research: linha com ano anterior sobreposto); composição por grupo.

---

## 6. Histórias de usuário e critérios de aceite

Os IDs M-x e Y-x referenciam o documento de negócio.

### 6.1 Aba Mensal

**US-M1 — Ver o lucro de um mês (M-1, M-2, M-4).** Como dono, quero escolher um mês e ver o lucro realizado e o projetado, para saber como o mês está.

- AC-M1.1: Given um mês fechado com dados, When abro a aba Mensal nesse mês, Then "Lucro realizado" é igual ao `netProfit` da Visão Geral com `from/to` do mês (diferença zero).
- AC-M1.2: Given o mesmo mês, When vejo "Lucro projetado", Then é igual ao `projectedProfit` da Visão Geral com o mesmo período.
- AC-M1.3: Given a abertura da página sem parâmetro, When carrega, Then o mês default é o corrente em BRT.
- AC-M1.4: Given o botão anterior/próximo, When clico, Then o mês muda e a URL reflete o mês (ex.: `?mode=monthly&month=2026-10`).
- AC-M1.5: Given mês inválido na URL, When carrega, Then mostra o mês corrente e aviso discreto (sem erro 500).

**US-M2 — Entender de onde vem o lucro (M-4).** Como dono, quero ver a cascata do mês, para entender a diferença entre realizado e projetado.

- AC-M2.1: Given o mês, When vejo a cascata, Then o total após "Lucro realizado" é igual ao realizado da tabela, e o total final é igual ao "Lucro projetado".
- AC-M2.2: Given valores negativos, When a cascata é desenhada, Then a barra de redução é visualmente distinta e o rótulo mostra o sinal.

**US-M3 — Ver o que já gastei e o que ainda vou gastar (M-3).** Como dono, quero ver custos em linhas com Realizado, Previsto e Total.

- AC-M3.1: Given a tabela DRE, When somo Realizado + Previsto de cada linha de custo, Then o total bate com C_o + K + E + K_p + E_p (diferença zero).
- AC-M3.2: Given a quebra por grupo, When somo todos os grupos em Resultado, Then o total é igual a E + E_p (sem comissões, que aparecem em linha própria).
- AC-M3.3: Given uma comissão paga, When vejo a tabela, Then ela aparece uma única vez (em Comissões pagas), nunca também em Despesas.

**US-M4 — Não confundir previsto com caixa.** Como dono, quero que "Receita prevista" deixe claro que são OS em andamento.

- AC-M4.1: Given a receita prevista, When vejo o rótulo, Then diz "OS em andamento" e o tooltip diz que não é recebimento.
- AC-M4.2: Given parcelas a receber, When calculo o previsto, Then nenhuma parcela é somada à receita prevista (sem dupla contagem com a OS).

**US-M5 — Ver o que fica fora do lucro (Q7, Q4).** Como dono, quero ver investimento, retirada, dívidas e impostos das OS fora do lucro, para saber o que saiu do caixa.

- AC-M5.1: Given despesas em grupos `inResult=false`, When vejo o bloco informativo, Then os valores aparecem separados, com rótulo "não entra no lucro".
- AC-M5.2: Given essas despesas, When comparo o lucro com e sem elas, Then o lucro não muda (diferença zero).
- AC-M5.3: Given impostos das OS, When vejo o bloco, Then o valor é informativo e o lucro não é reduzido por ele.

**US-M6 — Mês corrente (M-6).** Como dono, quero saber que o mês está parcial, para não decidir com número incompleto.

- AC-M6.1: Given o mês corrente, When vejo o cabeçalho, Then aparece "Parcial até dd/mm" (data BRT) e aviso "Despesas do mês podem ainda não estar pagas; o lucro é parcial".
- AC-M6.2: Given o mês corrente, When vejo a Δ meta, Then a cor é neutra e o texto é "parcial".
- AC-M6.3: Given um mês fechado com despesas ainda pendentes, When vejo o cartão, Then aparece "Pendências remanescentes" com o valor.

**US-M7 — Pendências de meses anteriores (Q16).** Como dono, quero ver o que ficou para trás, sem misturar com o mês.

- AC-M7.1: Given despesas vencidas em meses anteriores ainda pendentes, When vejo o mês atual, Then o cartão informativo mostra a quantidade e o valor, sem somar no lucro projetado do mês.
- AC-M7.2: Given o cartão, When clico, Then a lista de despesas pendentes é acessível (ou o link leva ao relatório de Custos, se aceitar o filtro).

**US-M8 — Margem contra a meta (Q11).** Como dono, quero ver a margem realizada e projetada contra 35%.

- AC-M8.1: Given meta na sessão, When altero para outro valor entre 0 e 100 (1 casa), Then Δ meta recalcula sem nova chamada ao servidor.
- AC-M8.2: Given recarregar a página, When abro de novo, Then a meta volta a 35%.
- AC-M8.3: Given receita zero no mês, When vejo a margem, Then aparece "—" (nunca 0% nem NaN).

**US-M9 — Ver a evolução do mês (M-7 parcial).** Como dono, quero ver o acumulado diário do realizado.

- AC-M9.1: Given o mês, When vejo o gráfico diário, Then o último ponto acumulado de receita e de custo é igual à receita e custo realizados do mês.
- AC-M9.2: Given dias futuros do mês corrente, When desenho o gráfico, Then esses dias não são plotados.

**US-M10 — Dados legados (M-9 parcial, P6).** Como dono, quero saber quando um número é aproximado.

- AC-M10.1: Given OS concluídas sem `completion_date`, When vejo o mês, Then aparece "OS sem data de conclusão: N" (usa `entry_date`).
- AC-M10.2: Given despesas pagas sem `payment_date`, When vejo o mês, Then aparece "Despesas pagas sem data de pagamento: N" (usa `due_date`).
- AC-M10.3: Given cancelamento ou estorno em mês anterior, When vejo o mês, Then aparece o aviso da Q10.

### 6.2 Aba Anual

**US-Y1 — Ver os 12 meses (Y-1, Y-6).** Como dono, quero a tabela mensal do ano, com drill-down.

- AC-Y1.1: Given um ano, When abro a aba Anual, Then a tabela tem 12 linhas e a coluna "Líquido" de cada mês é igual ao lucro realizado da aba Mensal daquele mês (diferença zero).
- AC-Y1.2: Given um mês da tabela, When clico, Then abre a aba Mensal naquele mês.
- AC-Y1.3: Given mês com receita zero, When vejo a margem, Then "—".

**US-Y2 — Realizado e previsto por mês (Y-2).**

- AC-Y2.1: Given o mês corrente, When vejo a linha, Then aparecem Realizado e Previsto (mesmo cálculo da aba Mensal).
- AC-Y2.2: Given um mês futuro, When vejo a linha, Then todos os valores são "—" (sem previsão mensal, D-09).

**US-Y3 — Totais e margem do ano (Y-3 parcial).**

- AC-Y3.1: Given meses realizados, When vejo "Total do ano", Then cada coluna é a soma dos meses realizados e a margem é Σ líquido ÷ Σ venda.
- AC-Y3.2: Given margens de meses muito diferentes, When comparo, Then a margem do ano não é a média das margens (teste de regressão).

**US-Y4 — Projeção do ano.**

- AC-Y4.1: Given o ano, When vejo o cartão de projeção, Then mostra `projectedRevenue`, `projectedProfit`, `projectedProfitMargin` e `pendingExpenses` da Visão Geral do ano, rotulados como estimativa.
- AC-Y4.2: Given a projeção, When a soma dos meses realizados e previstos do mês corrente é comparada, Then há coerência com a Visão Geral (teste de paridade).

**US-Y5 — Ver a composição de custos no ano (Y-4 parcial).**

- AC-Y5.1: Given o gráfico empilhado, When comparo com a tabela, Then a soma de Custo OS + Comissões + Despesas de cada mês é igual aos custos totais do mês.
- AC-Y5.2: Given meses futuros, When desenho, Then não são plotados.

### 6.3 Transversal

**US-T1 — Um único "Lucro" com base visível (P1, P3).** Como dono, quero que cada número diga a base usada.

- AC-T1.1: Given qualquer cartão de lucro, When vejo o rótulo, Then aparece a base ("Venda por conclusão; despesas por pagamento") e tooltip com exclusões (cancelada, orçamento, grupos fora do resultado).
- AC-T1.2: Given a aba "Entradas e saídas (caixa)", When vejo o título, Then não usa a palavra "lucro" e tem nota "por data de vencimento" (ou pagamento, conforme a decisão de Fase 2 do caixa).
- AC-T1.3: Given a aba "Margem por OS (legado)", When vejo o título, Then há nota de que o valor não é o lucro do período.

**US-T2 — Permissão e isolamento.**

- AC-T2.1: Given usuário sem `reports.profit`, When chama qualquer endpoint do Lucro, Then recebe 403 e nenhum dado.
- AC-T2.2: Given usuário não autenticado, When chama, Then 401.
- AC-T2.3: Given duas organizações, When o usuário da A consulta, Then nenhum valor da B aparece (teste de regressão).
- AC-T2.4: Given usuário com `reports.profit` sem acesso a outros relatórios, When abre o Lucro, Then vê apenas totais da organização, nunca valores por funcionário.

**US-T3 — Estados (Seção 8).**

**US-T4 — Mobile.** Given viewport de 360 px, When vejo a tabela de 12 meses ou DRE, Then o scroll horizontal fica dentro do contêiner, sem scroll da página.

---

## 7. Critérios de teste

Camada preferencial: integração/API para paridade; E2E só para abertura, troca de mês e troca de aba (cheapest reliable, `CLAUDE.md` §5).

| # | Teste | Camada | Critério |
|---|---|---|---|
| T1 | Paridade mensal | API/integração | Para cada mês realizado de referência: receita, custos, `netProfit`, `projectedProfit` = Visão Geral com o mesmo período (diferença zero). |
| T2 | Soma dos meses | API | Σ 12 meses Mensal = totais do Anual (R, C_o, K, E, L). |
| T3 | Invariante de custos | Unitário | C_o + K + E = `totalCosts`; K_p + E_p + C_op = `estimatedCosts`. |
| T4 | Comissão sem duplicidade | Integração | Comissão paga aparece uma vez; pendente não entra no realizado; estimado não soma pendente duas vezes. |
| T5 | Fronteiras de data | Unitário | OS concluída em 31/01 23:59 BRT entra em jan; em 01/02 00:00 entra em fev. Despesa paga em 31/01 entra em jan. Virada de ano. |
| T6 | Legado | Unitário | Sem `completion_date` usa `entry_date` e conta; pagamento sem data usa vencimento e conta. |
| T7 | Exclusões | Integração | Cancelada, orçamento, `deleted_at`, grupos fora do resultado não alteram o lucro; aparecem no informativo. |
| T8 | Margem sem receita | Unitário | R = 0 gera "—" (não 0, não NaN). Visão Geral mantém 0 (teste de registro da divergência). |
| T9 | Mês futuro e corrente | Unitário | Futuro: realizado "—". Corrente: "parcial" e previsto até fim do mês. |
| T10 | Fuso | Unitário | Mesmo resultado com `TZ=UTC` e `TZ=America/Sao_Paulo` nas bordas (23:30 BRT). |
| T11 | Tenant e permissão | API | 401 sem login; 403 sem `reports.profit`; isolamento por organização. |
| T12 | Validação | API | Mês inválido → 400; ano fora do intervalo → 400. |
| T13 | Falha parcial | API | Falha da RPC de previsto: realizado segue; previsto "indisponível" com aviso (sem zeros falsos). |
| T14 | SQL real | Integração (banco de homologação) | Migrations 117-128 aplicadas e comparadas com a referência em memória (hoje só simulada). **Bloqueia o merge.** |
| T15 | Regressão visual | E2E/visual | Abertura do Mensal, troca de mês e de aba; 360 px sem scroll da página. |

Testes de reconciliação que hoje não existem (PR-11): Lucro × Visão Geral × Anual. Devem ser criados.

---

## 8. Estados de tela

| Estado | Comportamento |
|---|---|
| Carregando | Skeleton nos cartões, tabela e gráficos. Seletor de mês desabilitado durante a chamada. |
| Vazio (mês sem movimento) | "Nenhuma OS concluída, despesa paga ou prevista em {mês}". Valores "—", sem gráfico vazio. |
| Vazio (ano sem dados) | "Nenhuma OS concluída ou despesa paga em {ano}". Tabela com "—". |
| Erro | Alerta com "Tentar novamente". Nunca "Sem dados" nem R$ 0,00 falso. |
| Erro parcial (previsto) | Realizado é exibido; bloco de previsto mostra "indisponível, tentar novamente". Aba Anual: cartão de projeção "indisponível". |
| Mês corrente | Tag "Parcial até dd/mm"; aviso de lucro parcial; cor neutra na Δ meta; previsto até o fim do mês. |
| Mês fechado com pendências | Cartão "Pendências remanescentes" com valor. |
| Mês futuro | Realizado "—"; previsto somente se houver lançamento registrado, com rótulo "Previsto (lançado)". Não é projeção. |
| Mês com receita zero | Margem "—". Sem ponto na linha de margem. |
| Troca rápida de mês ou ano | Resposta antiga não sobrescreve a atual. |
| Legado | Contadores de aproximação visíveis (US-M10). |

---

## 9. Permissões e segurança

| Item | Regra |
|---|---|
| Página e endpoints do Lucro (Mensal, Anual, Caixa, Pelas OS) | `reports.profit`. Já exigido por `profit-cash-flow.get.ts`, `profit-by-order.get.ts` e `annual.get.ts`. |
| Tenant | `resolveOrganizationId` no servidor. Nenhum `organization_id` vindo do cliente. RPCs com `SECURITY INVOKER` e EXECUTE só `service_role`. |
| Dado sensível | Sem valores por funcionário. Comissão apenas como total da organização (RPT-2). |
| `enforceReportAccess` | Hoje o Lucro usa `'costs'` (restringe por plano) em Caixa e Pelas OS e `'annual'` (no-op) no Anual [V]. **Decisão J (dono)**: ver seção 10. Padrão: manter o comportamento atual de cada endpoint, sem nova restrição. |
| Cache | Sem cache no MVP. Se houver, a chave inclui `organization_id`, mês e ano. |
| Gravação | Nenhuma. A tela só lê. Meta na sessão. |

---

## 10. Decisões pendentes do stakeholder

Itens que exigem decisão do dono (financeira, de histórico ou de plano). Para cada um, o padrão adotado no MVP é seguro e reversível: o Developer pode seguir sem bloqueio. Nenhum é aprovado aqui.

| ID | Decisão | Padrão adotado no MVP | Por que é seguro | Impacto se o dono mudar |
|---|---|---|---|---|
| **A** (Q1) | Base do lucro principal | Base mista da Visão Geral (venda por conclusão; despesa por pagamento; pendente por vencimento). | Já é a regra da Visão Geral e do Anual; não cria regra nova. | Muda a Visão Geral, o Anual e o Mensal juntos (decisão transversal). |
| **B** (Q2) | Comissão: mês do realizado | Comissão paga no mês do pagamento; pendente e a lançar no previsto. | Igual à Visão Geral e ao Anual. | Mudar para competência por OS muda o histórico de todas as telas. |
| **C** (Q3) | Bônus: quando reconhece | Pago no mês do pagamento; pendente informativo, fora do previsto. | Não inventa vigência. | Inclui bônus pendente no previsto; exige regra de vencimento. |
| **D** (Q4) | Imposto da OS (`total_taxes_amount`) | Não descontar; valor informativo. | Mantém paridade; dá visibilidade. | Desconto muda Visão Geral e Anual; exige tratar duplicidade com "Impostos e taxas". |
| **E** (Q5) | Taxa de maquininha | Não descontar; nota. | Sem regra confirmada (RPT-1). | Tratar como redutor de receita ou despesa, com data de início, muda o histórico. |
| **F** (Q10) | Cancelamento e estorno; FIN-2 e FIN-3 | Manter comportamento atual (mês reescrito) com aviso; sem linha de estorno. **Antes de confiar em receita de OS canceladas, FIN-2 e FIN-3 precisam de decisão** (KF-40 registrado como "tratar antes de subir para produção" em `docs/engineering/pending.md`). | Aviso não altera número. | Linha de estorno ou comissão paga no cancelamento muda o resultado de meses fechados. |
| **G** (Q14) | Mudança de histórico ao migrar para conclusão e pagamento | Aceitar, com contadores de aproximação e nota de release. Não reescrever dados. | Sem alteração de dados. | Se o dono não aceitar, a migração precisa de plano de histórico separado. |
| **H** (Q7) | Fora do resultado: mostrar valores | Mostrar valores em bloco informativo (não no lucro). | Não altera lucro. | Ocultar remove informação; sem impacto financeiro. |
| **I** (Q16) | Pendências de meses anteriores entram no previsto do mês? | Não entram; cartão informativo. | Paridade com a Visão Geral (filtra por período). | Entrar no previsto muda "Lucro projetado" de todos os meses. |
| **J** (Q15) | Restrição por plano (`enforceReportAccess`) no Lucro e no Anual | Manter o comportamento atual de cada endpoint; sem nova restrição. | Não bloqueia clientes existentes. | Aplicar restrição de plano pode bloquear usuários; exige decisão comercial. |
| **K** (Q13) | Abas Caixa e Pelas OS | Renomear, manter, sem remover. | Não quebra uso atual. | Remover altera a tela de quem usa hoje. |
| **L** (Q11) | Meta de margem persistida | 35% na sessão, sem persistência. | Não exige migração. | Persistir por organização e ano exige migração (Fase 2). |

Herança: as decisões D-01 a D-20 de `docs/product/annual-report-spec.md` foram tomadas pelo PO por delegação, com o dono ausente. Este padrão herda essas decisões; o dono deve confirmá-las junto com A a L.

Decisões de produto (sem impacto financeiro direto, o PO recomenda e o dono valida): Q6 (mapeamento fixo x variável), Q8 (mão de obra), Q9 (composição do previsto), Q12 (comparativo anual).

---

## 11. Dependências e riscos

| ID | Risco ou dependência | Tratamento |
|---|---|---|
| D1 | Migrations 117 a 128 estão untracked e não aplicadas; a 128 não foi executada em Postgres (`annual-report-implementation.md:5`). | Aplicar em homologação e rodar T14 antes de qualquer merge. Sem isso, o MVP não tem base validada. |
| D2 | A RPC 117 pode não entregar previsto por período com a granularidade necessária (receita prevista por `entry_date` ou `completion_date`). | Developer confirma a regra de data de `estimatedRevenue` em 117 e registra. Se for `entry_date`, manter e documentar (PR-04). |
| D3 | Série diária da 117 é só realizada (lacuna 1). | MVP usa só realizado no gráfico diário; previsto diário é Fase 2. |
| D4 | Grupos fora do resultado: 117 aceita `p_excluded_groups`; o bloco informativo precisa de valores que talvez não estejam na RPC. | Developer confirma se `expensesByGroup` inclui os grupos excluídos; se não, criar consulta informativa separada. |
| D5 | FIN-2 e FIN-3 abertos (OS canceladas com recebimento ou comissão; estorno em `full`). | Aviso na tela (Q10); tratar antes de produção. |
| D6 | Dupla contagem de impostos (`total_taxes_amount` x grupo "Impostos e taxas"). | Registrado (D); o bloco informativo deve ter nota. |
| D7 | Fuso (PR-07) e helpers de data antigos. | Usar `dayKeyBRT`/`todayKeyBRT`, sem `new Date()` sobre strings. |
| D8 | Performance: as telas atuais baixam histórico inteiro (PR-08). | Mensal consome RPC por mês (agregado no banco). O Anual já usa RPC. Medir antes de otimizar mais (`CLAUDE.md` §5). |
| D9 | `reports-consistency.test.ts` assume as duas abas antigas (PR-11, PR-12). | Atualizar junto com a entrega; não remover testes sem substituto. |
| D10 | `docs/reports/profit-report.md` descreve abas removidas. | Atualizar a seção de Lucro após a entrega (documentação, não bloqueia). |
| D11 | Validação com cliente ainda aberta (V1 a V9 do anual). | Não bloqueia MVP; os padrões de D-01 a D-20 valem até confirmação. |

---

## 12. Sequência sugerida (produto, sem datas)

Nenhuma data é comprometida nesta spec (exige autorização).

1. Dono decide A a L (seção 10) e Q16. Itens sem resposta seguem o padrão.
2. Validar migrations 117 a 128 em homologação (T14) e fechar D2 e D4.
3. Entregar a aba Mensal (MVP) com testes T1 a T13.
4. Ligar o drill-down do Anual ao Mensal e renomear as abas secundárias (Q13).
5. Revisão de tela (`/design-review`) e teste de 360 px.
6. Atualizar documentação e `reports-consistency.test.ts`.
7. Fase 2 conforme prioridade do dono.

Revisões obrigatórias antes de merge (`CLAUDE.md` §5, dado financeiro): `financial-auditor` para as regras A a F e `reporting-analyst` para as fórmulas; `test-reviewer` para os testes de paridade.

---

## 13. Limites desta spec

- Nada foi executado: nenhum SQL, nenhum teste, nenhum dado de produção.
- Valores citados (336 comissões pendentes; R$ 42,7 mil) vêm de snapshot documental de 2026-11-13 [D].
- A pesquisa de mercado (`docs/product/research`) tem viés comercial dos fornecedores citados; serve de orientação de escolha de gráficos, não de benchmark.
- Os IDs FIN-2, FIN-3, RPT-1 e KF-40 vêm de `docs/engineering/pending.md` e `docs/testing/known-failures.md` [D]; não foram revalidados nesta spec.
