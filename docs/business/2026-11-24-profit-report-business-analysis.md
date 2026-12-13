# Relatório de Lucro: análise de negócio para reformulação (visões Mensal e Anual)

- Data: 2026-11-24. Autor: business-analyst. Escopo: somente leitura (código, migrations, docs). Nada executado, nenhum dado de produção acessado.
- Legenda: **[V]** verificado no código/migration lido nesta análise; **[D]** vem de documento (pode estar desatualizado); **[H]** hipótese.
- Documentos-base: `docs/reports/profit-report.md`, `docs/product/annual-report-spec.md`, `docs/product/comissoes-vigencia-decisoes-2026-11-21.md`, `docs/architecture/reports-phase7-revenue-base-design.md`, `docs/engineering/aviso-b7-lucro-por-os-historico.md`, `docs/engineering/pending.md` (FIN-2, FIN-3, RPT-1).

## 1. Diagnóstico em uma frase

O sistema hoje tem **quatro "lucros" diferentes** (Lucro Caixa, Lucro Pelas OS, Lucro da Visão Geral e Líquido do Anual), cada um com data de referência, tratamento de comissão e de imposto distintos. O relatório de Lucro mostra os dois primeiros, que são os mais distantes de "quanto o negócio ganhou/vai ganhar no mês". Os dois mais coerentes (Visão Geral e Anual) já existem, mas não estão conectados à pergunta do dono: "realizado vs previsto neste mês".

## 2. Mapa do fluxo: receita, custos e lucro entre módulos

### 2.1 Fontes de dado [V]

| Elemento | Onde nasce | Campo/tabela | Observação |
|---|---|---|---|
| Receita (competência) | OS concluída | `service_orders.total_amount`; status `completed`/`invoiced`/`delivered` | Data certa = `completion_date` (fallback `entry_date` no legado). `lib/utils/` e `server/utils/report-revenue-base.ts` |
| Receita (caixa) | Recebimento da OS (sinal, parcela, quitação) | `financial_transactions` `type='income'`, `due_date`, `payment_date`, `status` | Criada em `server/utils/financial-income.ts`; categoria "Serviços" |
| CMV / peças | Itens da OS | `service_orders.total_cost_amount` (soma de `cost_price` dos itens, calculada no front em `CreateModal.vue`) | Só existe na OS. Compra de peça NÃO gera lançamento financeiro [D profit-report.md §5]. |
| Mão de obra | Não há conceito próprio | Funcionário próprio = comissão/salário; terceiro = despesa no grupo `outsourced_services` | Não existe "custo de mão de obra" na OS. |
| Comissão (devida) | Geração na OS | `employee_financial_records` `record_type='commission'`, `status='pending'`, `due_date` (vigência, migrations 124-126), `service_orders.commission_amount` | Vigência = regra da organização aplicada à conclusão da OS (dia fixo do mês seguinte, padrão dia 5, ou N dias). |
| Comissão (paga) | Pagamento | `pay.post.ts` grava `financial_transactions` expense, categoria "Salários" (grupo `personnel`), `payment_date`, e vincula `employee_financial_records.financial_transaction_id` | Só a partir do pagamento a comissão vira despesa em `financial_transactions`. |
| Bonificação | Geração do bônus | `employee_financial_records` `record_type='bonus'`, `status='pending'` (`bonuses/[id]/generate.post.ts`); quando pago vira despesa | `due_date` do bônus não é preenchido (usa `reference_date`; decisão D10). Na Visão Geral e no Anual, bônus pago cai em "Pessoal"/despesas pagas, não em "Comissões". |
| Despesas fixas/variáveis | Financeiro | `financial_transactions` `type='expense'` + `financial_categories.expense_group` (migration 116) | Não existe atributo "fixa x variável". O grupo é a única classificação (13 grupos, `lib/utils/expense-groups.ts`). |
| Impostos da OS | OS | `service_orders.total_taxes_amount` | Subtraído só no "Lucro Pelas OS" e no card da OS. Não entra na Visão Geral nem no Anual. |
| Impostos/taxas lançados | Financeiro | despesa no grupo `taxes_fees` ("Impostos e taxas", inclui tarifas bancárias e taxa de cartão) | Entra no Resultado como despesa paga. Risco de duplicar com `total_taxes_amount` se o usuário lançar o mesmo imposto nos dois lugares [H]. |
| Taxa de maquininha | `service_orders.terminal_fee_amount` | Gravado na OS | Nenhum relatório desconta (RPT-1, decisão D1.7: só avisar). Receita de cartão aparece bruta. |

### 2.2 Como cada relatório calcula o "lucro" [V]

| Relatório | Receita | Custos | Data de referência | Comissão | Imposto OS | Pendente/previsto |
|---|---|---|---|---|---|---|
| **Lucro > Fluxo de Caixa** (`profit-cash-flow.get.ts`) | `financial_transactions` income (não cancelada) | `financial_transactions` expense (não cancelada), **todas** as categorias/grupos | `due_date` (vencimento), mesmo para itens pagos. Não usa `payment_date`. | Só a paga (já é expense) | Não | Filtro Pago/Pendente (default Pago). Pendente e Pago nunca aparecem juntos separados. |
| **Lucro > Pelas OS** (`profit-by-order.get.ts`) | `total_amount` | `total_cost_amount` + `total_taxes_amount` + `commission_amount` | `entry_date` (entrada), não conclusão. Status padrão completed/invoiced/delivered, editável, inclui até orçamento se o usuário marcar. | Total devido (paga + pendente), por OS | Sim | Não separa realizado de previsto. Não inclui despesas gerais. |
| **Visão Geral** (`overview.get.ts`, RPC 117) | OS finalizadas por `COALESCE(completion_date, entry_date)` | Peças das OS finalizadas + despesas **pagas** em Resultado (por `payment_date`); comissão paga já está dentro das despesas | Conclusão (receita), pagamento (despesa) | Paga: em despesas. Pendente + "a lançar": só no Custo estimado | Não | Sim: Realizado + Estimado (OS em andamento, despesas pendentes por vencimento, comissões pendentes e a lançar) = Projetado. |
| **Anual** (RPC 128, `AnnualView.vue`) | Igual à Visão Geral por mês | Peças + comissões pagas + despesas pagas em Resultado | Conclusão / pagamento | Só paga | Não | Mês corrente "parcial", futuros "—"; projeção do ano vem da Visão Geral. |
| **Custos** (`costs-profit.get.ts`) | (não é lucro) | Despesas por categoria/grupo; inclui comissão pendente como "a pagar" pela vigência (`due_date`) | Paga: `payment_date`; pendente: `due_date` | Paga e pendente | Não | Sim, filtro de status. |

### 2.3 Fórmulas resumidas

- Visão Geral/Anual [V]: `Lucro = Σ total_amount (OS finalizadas) − Σ total_cost_amount (mesmas OS) − Σ despesas PAGAS em Resultado` (comissão paga está nas despesas).
- Pelas OS [V]: `Lucro = Σ total_amount − Σ total_cost_amount − Σ total_taxes_amount − Σ commission_amount`.
- Fluxo de Caixa [V]: `Lucro = Σ income − Σ expense`, por `due_date` e status.
- Grupos fora do Resultado [V]: `parts_materials`, `debt_financing`, `investment`, `owner_withdrawal` (peças porque o custo já vem pela OS).

### 2.4 Diagrama textual

```
OS concluída ──total_amount──────────────► RECEITA (competência, mês da conclusão)
   │ total_cost_amount ───────────────────► CMV/peças (mesma OS, mesmo mês)
   │ total_taxes_amount ──────────────────► imposto da OS (só Pelas OS)
   │ commission_amount ─► employee_financial_records (pending, due_date = vigência)
   │                         └─ pagar ─► financial_transactions expense "Salários" (payment_date) ► despesa paga
   │ recebimentos ─► financial_transactions income (due_date, payment_date) ► CAIXA
Bônus ─► employee_financial_records (bonus, pending) ─ pagar ─► expense (grupo Pessoal)
Despesas lançadas ─► financial_transactions expense + grupo ─► despesa (pendente por due_date / paga por payment_date)
```

## 3. Regras de negócio: existentes e ambíguas

### 3.1 Existentes e consistentes [V]

1. Receita = OS `completed/invoiced/delivered`; cancelada, orçamento e em andamento fora da receita realizada (Visão Geral, Anual). OS em andamento (`open`, `in_progress`, `waiting_for_part`) é "estimada".
2. Despesa paga entra no mês de `COALESCE(payment_date, due_date)`; pendente pelo `due_date` (Visão Geral, Anual, Custos).
3. Grupos `inResult=false` ficam fora do Resultado (fonte única `lib/utils/expense-groups.ts`).
4. Comissão paga nunca é somada duas vezes na Visão Geral/Anual (é identificada por `employee_financial_records` com `record_type='commission'` ligado à transação).
5. Margem do ano = Σ líquido ÷ Σ venda (nunca média das margens) [D annual-report-spec D-13].
6. Vigência da comissão (`due_date`) é copiada na geração; mudar a regra da organização não altera comissões existentes [V migration 124].
7. Cancelar a OS apaga a comissão não paga e bloqueia (409) se houver comissão paga ou pagamento registrado [V `cancel.post.ts`, `payment.delete.ts`].

### 3.2 Ambíguas ou inconsistentes (o coração do problema)

| ID | Ambiguidade | Evidência |
|---|---|---|
| A1 | **Data de referência da receita diverge**: Pelas OS usa `entry_date`; Visão Geral e Anual usam `completion_date`. A mesma OS cai em meses diferentes conforme o relatório. | `profit-report-helpers.ts:146` vs RPC 117/128. Plano L7.2 (migrar Lucro) nunca executado [D phase7: "L7.1-L7.5 ficam para depois"]. |
| A2 | **Fluxo de Caixa usa `due_date`, não `payment_date`**, para itens pagos. Um recebimento pago em dezembro de uma parcela que vencia em novembro aparece em novembro. | `profit-report-helpers.ts:81-90`. A coluna `payment_date` existe desde a migration 114 e é usada em Visão Geral/Custos. |
| A3 | **Comissão: quando entra no mês?** Três respostas coexistem: (a) Pelas OS = tudo devido, no mês da entrada da OS; (b) Visão Geral/Anual = só paga, no mês do pagamento (pendente vira "estimado"); (c) vigência (`due_date`) = prazo devido, usado em Comissões e Custos, não em Lucro. | profit-report-helpers; overview.get.ts:127; costs-profit.get.ts:96-106; decisão D12 (Visão Geral não usa vigência). |
| A4 | **Imposto da OS**: subtraído em Pelas OS, ignorado em Visão Geral/Anual (D-17 diz "mudar isso muda a Visão Geral também"). | aviso-b7; annual-report-spec D-17. Em aberto na fase 7 (b). |
| A5 | **Mesma pergunta, "Pendente" ambíguo**: o filtro Pago/Pendente do Caixa junta `partial` e `overdue` em "pendente". Não há visão "pago + a pagar lado a lado". | `report-helpers.ts normalizeReportStatus` [D profit-report.md §3]. |
| A6 | **Custo do mês nunca inclui peças compradas** (compra não gera financeiro); CMV é "peça consumida na OS". Fluxo de Caixa não tem peças. | [D] profit-report.md; [V] parts_materials fora do Resultado. |
| A7 | **Despesa recorrente futura**: despesas fixas ainda não vencidas só existem se o usuário as gerou (recorrência). Previsto do mês depende dessa disciplina. | `financial/[id].get.ts` recorrência [H quanto à cobertura real]. |
| A8 | **"Fixa x variável" não existe** como atributo. O usuário pediu para entender gasto do mês; sem isso, só se mostra por grupo. | annual-report-spec D-05, backlog. |
| A9 | **Bônus**: pendente sem `due_date`; pago cai em "Pessoal" e não em "Comissões"; no Pelas OS não entra (não é da OS). Em nenhuma visão o bônus **pendente/previsto** aparece. | RPC 117/128; migration 126 só `commission`; decisão D10. |
| A10 | **Taxa de maquininha** não descontada em nenhum relatório. | RPT-1 [D]. |
| A11 | **Estornos/cancelamento**: ver 3.3. |
| A12 | **Lucro do mês parcial x projeção**: Visão Geral projeta com comissão pendente + "a lançar", Anual não mostra projeção mensal (só ano). | annual-report-spec D-09. |

### 3.3 Cancelamentos e estornos [V]

- Cancelar OS (`cancel.post.ts`): só se `payment_status = pending` e sem parcelas/income. Remove comissão (soft delete da transação e estorno do extrato). Comissão **paga** bloqueia. Depois a OS sai da receita (BL-18 em Pelas OS; status `cancelled` fora da allowlist na Visão Geral).
- Desfazer pagamento (`payment.delete.ts`): bloqueado se existe comissão paga; senão apaga recebimentos/comissões da OS e recalcula status. O income some (soft delete), logo **o mês original do caixa muda retroativamente**. Sem trilha visível no relatório.
- FIN-2 [D]: editar OS para `cancelled` pelo POST de edição só grava o status; recebimento/comissão podem permanecer ativos. Risco de OS "cancelada" ainda gerando income/comissão nos relatórios de caixa e de custos.
- FIN-3 / KF-40 [D]: em modo de comissão `full`, estorno de recebimento não desfaz comissão; decisão A/B/C pendente (comissão paga no cancelamento).
- Despesa excluída ou cancelada some de todos os relatórios (`deleted_at`/`cancelled`). Não existe "estorno de despesa" como lançamento próprio (reversão = remover). Isso reescreve meses fechados [H].
- `purchase_returns` não é lido por nenhum relatório [D phase7].

## 4. Riscos de confundir receita, caixa e lucro

| ID | Risco | Gravidade | Evidência |
|---|---|---|---|
| R1 | Dono lê "Faturamento" do Pelas OS como o da Visão Geral; os valores divergem por mês (entry x completion). | Alta | A1 |
| R2 | "Lucro" do Caixa é só entradas menos saídas por vencimento: inclui investimento, retirada do sócio e empréstimos (grupos fora do Resultado). O dono conclui "tive prejuízo" ou "lucro" por causa de uma compra de máquina ou pró-labore. | Alta | Caixa não aplica `p_excluded_groups` [V] |
| R3 | Caixa por `due_date` falseia o mês de recebimento/pagamento. | Alta | A2 |
| R4 | Comissão e imposto contados em umas telas e não em outras: margem do Pelas OS menor que a da Visão Geral para a mesma OS. | Alta | A3, A4 |
| R5 | Comissão pendente (passivo real) fica fora do mês na Visão Geral/Anual; margem mensal parece melhor que a realidade e "estoura" quando é paga (COM-OV-01 [D]). Em 2026-11-13 havia 336 pendentes, R$ 42,7 mil [D F6]. | Alta | |
| R6 | Mês corrente comparado com mês fechado (despesas ainda não pagas): margem inflada. | Média | ANU-03 [D] |
| R7 | Comparação com período anterior usa a mesma base mista; variação engana quando o calendário de pagamento muda. | Média | `resolveComparison` |
| R8 | Taxa de cartão não descontada: recebido aparece maior que o entrado. | Média | RPT-1 |
| R9 | Venda de OS paga e cancelada depois (FIN-2) permanece na receita e no caixa. | Média | FIN-2 |
| R10 | Lucro "histórico" muda quando a regra muda (B7: impostos incluídos retroativamente; backfill de `due_date`; OS legada sem `completion_date`). Relatórios exportados não batem. | Média | aviso-b7; ANU-11; `completedWithoutCompletionDate` |
| R11 | Rótulo "Lucro" para quatro conceitos. Sem nome para "resultado por competência" e "caixa". | Alta | Seção 1 |
| R12 | Margem em OS parcial (`partial`) e despesas `overdue` tratadas como "pendente" sem destaque de atraso. | Baixa | A5 |

## 5. Perguntas em aberto para o Product Owner (dependem de stakeholder)

1. **Base oficial do "Lucro" mensal**: competência (venda por conclusão da OS, custos pela competência) ou "resultado misto" da Visão Geral (venda por conclusão, despesa por pagamento)? Qual vira o número principal?
2. **Comissão no mês**: entra (a) no mês da conclusão da OS (competência), (b) no mês da vigência `due_date` (devida), ou (c) no mês do pagamento? Comissão pendente do mês deve ser mostrada como "a pagar" dentro do mês? (Interfere em D1/D12 da vigência.)
3. **Bonificação**: entra no custo do mês em que é gerada, no do vencimento ou no do pagamento? Deve ter vigência própria?
4. **Imposto da OS** (`total_taxes_amount`): descontar em todos os relatórios (muda a Visão Geral e o Anual)? Como evitar duplicar com despesas do grupo "Impostos e taxas"?
5. **Taxa de maquininha**: descontar da receita ou tratar como despesa? Desde quando? (RPT-1)
6. **Despesas fixas x variáveis**: classificar por grupo (mapeamento fixo) ou por recorrência, ou campo novo? Quais grupos são fixos?
7. **Investimento, retirada do sócio e dívidas** aparecem informativos no mês (abaixo do lucro) ou só no caixa?
8. **Mão de obra**: é só comissão/salário, ou precisa de custo de serviço/mão de obra por OS (hoje inexistente)? Terceirizados entram no CMV ou nas despesas?
9. **Previsto do mês**: o que compõe? (OS em andamento, despesas pendentes por vencimento, parcelas a receber, comissões pendentes, recorrências ainda não geradas?). Receita prevista = OS em andamento (competência) ou parcelas a receber (caixa)?
10. **Cancelamento/estorno**: mês original deve ser reescrito (comportamento atual) ou o estorno deve entrar no mês do cancelamento? Decisão A/B/C de FIN-3 para comissão paga.
11. **Mês corrente**: mostrar sempre "realizado até hoje" + "previsto até o fim do mês"? Meta de margem (35%) persistida por organização?
12. **Anual**: mensal com previsão para meses futuros (média, OS abertas, recorrências) ou só realizado? Comparativo com o ano anterior no MVP?
13. **Substituição**: o relatório de Lucro deve absorver ou apontar para a Visão Geral/Anual (evitar quatro lucros)? Os modos "Fluxo de Caixa" e "Pelas OS" ficam como abas secundárias com nome claro?
14. **Legado**: aceitar que meses históricos mudem ao migrar para `completion_date` e `payment_date`? OS sem `completion_date` (fallback `entry_date`)?
15. **Permissão**: `reports.profit` x `reports.view`; a comissão por funcionário não deve aparecer no Lucro (RPT-2)?

## 6. Requisitos de negócio sugeridos (para validação, não aprovados)

Premissa: reaproveitar as regras já oficiais da Visão Geral/Anual (RPCs 117, 122, 128) em vez de criar uma quinta definição. Nenhuma regra nova de negócio sem as respostas da seção 5.

### 6.1 Princípios comuns

- **P1.** Um único número de "Lucro" com nome e fórmula visíveis; caixa tem outro nome ("Saldo de caixa" ou "Entradas − Saídas").
- **P2.** Cada linha mostra: Realizado, A realizar/Previsto e Total do mês (Realizado + Previsto), com a mesma base de data.
- **P3.** Rótulo de base em cada cartão (competência x pagamento) e tooltip de exclusões (cancelada, orçamento, grupos fora do Resultado).
- **P4.** Paridade ao centavo com a Visão Geral e com o Anual (testes de paridade como critério de aceite, como em annual-report-spec §8).
- **P5.** Margem sempre por razão das somas; venda 0 mostra "—".
- **P6.** OS legada sem `completion_date` e despesa paga sem `payment_date`: contador de aproximações visível.

### 6.2 Visão Mensal (acompanhar um mês específico)

Pergunta que responde: "Neste mês, quanto já ganhei, quanto já gastei, e quanto ainda vou receber e gastar?"

| Req | Descrição |
|---|---|
| M-1 | Seletor de mês (default mês corrente) com navegação anterior/próximo. |
| M-2 | Bloco **Receita**: Realizada (OS finalizadas por `completion_date`), Prevista (OS em andamento do mês, marcada como estimativa). Opcional: recebido x a receber do total faturado (Visão Geral `payments`). |
| M-3 | Bloco **Custos** em linhas: CMV/peças; Comissões (paga / pendente / a lançar); Bonificações (pagas / pendentes); Despesas por grupo (pagas / pendentes); Impostos e taxas. Cada linha com colunas Realizado, Previsto, Total. |
| M-4 | Bloco **Resultado**: Lucro realizado, Lucro previsto, Lucro projetado do mês e margem. Fora do resultado (investimento, retirada, dívida, compras) em linha informativa separada. |
| M-5 | Separar "fixas" e "variáveis" somente após decisão P6/Q6; antes disso, agrupar por grupo de despesa. |
| M-6 | Estado do mês corrente: aviso "parcial até dd/mm"; mês fechado sem previsto, com "pendências remanescentes". |
| M-7 | Gráfico diário (receita x custo acumulados) e comparação opcional com o mês anterior, mantendo `resolveComparison`. |
| M-8 | Drill-down: de cada linha para a lista (OS, comissões, despesas) e para os relatórios de Comissões/Custos. |
| M-9 | Alertas: despesas vencidas, comissões vencidas pela vigência, OS legada sem data, receita cancelada/estornada no mês. |
| M-10 | Caixa do mês (entradas pagas por `payment_date`, saídas pagas, saldo) em bloco **separado** do lucro, sem a palavra "lucro". |

### 6.3 Visão Anual

Pergunta que responde: "Como foi/está sendo o ano, mês a mês, e onde estou em relação à meta?"

| Req | Descrição |
|---|---|
| Y-1 | Reaproveitar a tabela de 12 meses já especificada (Venda, Custo OS, Comissões, Despesas, Líquido, Margem, Δ meta), com **Comissões pendentes** e **Bonificações** como colunas adicionais (hoje invisíveis). |
| Y-2 | Distinguir "Realizado" e "Previsto" por mês (mês corrente: realizado + previsto; futuros: previsto somente quando houver método aprovado, senão "—"). |
| Y-3 | Totais do ano, acumulado, melhor/pior mês, meta de margem (persistência conforme Q11). |
| Y-4 | Decomposição de custos por grupo de despesa no ano (empilhado) e variação mensal. |
| Y-5 | Comparativo com o ano anterior (fase 2). |
| Y-6 | Mesmas definições da Visão Mensal, para que a soma dos 12 meses mensais seja igual ao total anual (teste de paridade). |

### 6.4 Pré-requisitos de dados (para o desenho, a decidir)

1. Decisão sobre comissão pendente no mês (Q2) e bônus (Q3).
2. Imposto da OS e taxa de maquininha (Q4, Q5).
3. Classificação fixa/variável (Q6).
4. Correção de FIN-2/FIN-3 antes de confiar em receitas e caixa de OS canceladas.
5. Unificar `completion_date` e `payment_date` nos modos Pelas OS e Caixa (Fase 7 L7.2) ou aposentá-los em favor da visão Mensal.

## 7. Limites desta análise

- Não foi verificado em dados reais: volume de OS sem `completion_date`, despesas pagas sem `payment_date`, bônus pendentes, recorrências geradas.
- Valores citados (336 comissões pendentes, R$ 42,7 mil) vêm de snapshot documental de 2026-11-13, não de consulta nesta análise.
- A descrição das RPCs 120/121/122/123 e do motor de comissões "a lançar" foi lida só pelo cabeçalho/uso; detalhes de cálculo não foram revalidados.
- O documento `docs/reports/profit-report.md` ainda cita a aba "Resultado do Período", removida; usar este documento e o código como fonte.
