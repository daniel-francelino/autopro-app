# Relatório "Acompanhamento anual" — especificação de produto (MVP)

> Atualização: o relatório agora é a aba "Anual" do relatório de Lucro (`/app/reports/profit?mode=annual`), sem item de menu próprio. Permissão: `reports.profit` (página e endpoint), em vez de `reports.view`. `/app/reports/annual` redireciona. Os trechos abaixo citando `reports.view`, menu e rota própria estão superados por esta nota.

Data: 2026-11-24. Decisões tomadas pelo `product-owner` por delegação do dono (ausente). Origem: 16 perguntas de `docs/business/annual-report-case-study.md` (P1 a P16) e 14 perguntas de `docs/reporting/audits/2026-11-24-annual-report-analysis.md` (A1 a A14), consolidadas abaixo. Riscos ANU-01 a ANU-12 preservados.

Legenda:
- **[FECHADA]**: decisão de produto apoiada em regra já oficial do sistema (Visão Geral) ou em escopo mínimo. Não depende do cliente.
- **[FECHADA-ASSUMIDA, validar com cliente]**: decisão tomada sem confirmação do cliente. Implementa-se assim; se o cliente discordar, muda-se a regra sem refazer o relatório.

Premissa central: o relatório é um espelho mês a mês da Visão Geral. Não cria regra financeira nova. Onde a planilha do cliente diverge, vale o sistema (dados reais) e o relatório explica a definição em tooltip/nota.

Nada foi executado. Os números da planilha foram conferidos só aritmeticamente (seção 10).

---

## 1. Objetivo e usuário

- Quem: dono da oficina (perfil com `reports.view`).
- Problema: a planilha anual é montada à mão e não reflete o sistema.
- Valor: ver, mês a mês do ano, venda, custos, comissões, líquido e margem, com a meta de 35% e o total do ano, usando as mesmas contas da Visão Geral.

---

## 2. Decisões

| ID | Pergunta (origem) | Decisão | Situação | Justificativa |
|---|---|---|---|---|
| D-01 | Base da venda: conclusão, entrada ou caixa? A planilha deve bater com a Visão Geral? (P1, A-ANU-04) | Venda = faturamento da Visão Geral: soma de `total_amount` das OS `completed`, `invoiced`, `delivered` (não excluídas), no mês de `COALESCE(completion_date, entry_date)`. Não é caixa. | [FECHADA] | Regra oficial já adotada. Paridade com a Visão Geral é o critério de aceite. |
| D-02 | O que é "Custo OS"? Só peças ou também terceiros/mão de obra? (P2) | Custo OS = `total_cost_amount` das mesmas OS (= `itemsCost` da Visão Geral). Serviço terceirizado e mão de obra não são criados como conceito novo. | [FECHADA-ASSUMIDA, validar com cliente] | Reusa a definição oficial. Se a planilha inclui terceiros, é diferença de definição (seção 10), não erro. |
| D-03 | Comissão: real ou 7% global? Em que mês entra? (P3, A-ANU-02) | Comissões = despesas **pagas** de comissão no mês do pagamento (`COALESCE(payment_date, due_date)`), subconjunto das despesas pagas da Visão Geral. Comissão pendente e "a lançar" ficam fora do realizado. 7% fixo NÃO é usado. | [FECHADA] para o valor real e a exclusão de 7%. Data de reconhecimento: [FECHADA-ASSUMIDA, validar com cliente] | Igual à Visão Geral (realizado por pagamento). Evita dupla contagem: a comissão aparece em uma única coluna. Risco conhecido COM-OV-01 (OS de um mês paga em outro). |
| D-04 | Fórmula do Subtotal e do Líquido (P4, A1) | Subtotal = Venda − Custo OS − Comissões. Líquido = Subtotal − Despesas pagas = Venda − Custos totais. Líquido = `netProfit` da Visão Geral. A planilha não é replicada. | [FECHADA] | Na planilha a comissão aparece descontada duas vezes (seção 10). A fórmula do sistema é a única que bate com a Visão Geral. |
| D-05 | "FIXO MOTOR 8.000": valor cadastrado, grupos ou despesas recorrentes? (P5, A3) | Não há coluna "Fixo" com valor fixo. Coluna **"Despesas pagas"** = despesas pagas em resultado do mês, exceto comissões (já separadas) e grupos fora do resultado. O 8.000 é premissa da planilha, não dado. Sem coluna "Diferença/ajuste": o invariante fecha sem resíduo. | [FECHADA-ASSUMIDA, validar com cliente] | Não existe conceito de "fixo" no sistema nem campo que o marque. Separar fixo de variável exigiria classificação nova (fora do MVP). Uma coluna única é mais simples e auditável. |
| D-06 | "Diferença (Moacir)": complemento de piso? Entra no custo? (P6, A4) | Fora do MVP. Não há coluna nem cálculo. Se o piso for pago como despesa, já entra em "Despesas pagas" pela regra normal. | [FECHADA] | O piso (`employees.has_minimum_guarantee`, `minimum_guarantee_amount`, parcelas) é regra por funcionário e período. A hipótese "piso 4.000 − comissão" bate aritmeticamente em 4 meses, mas não é regra confirmada. Sem fonte, não entra. |
| D-07 | Quais despesas pagas entram no líquido? (P7) | Os grupos com `inResult=false` de `lib/utils/expense-groups.ts` ficam fora (`parts_materials`, `debt_financing`, `investment`, `owner_withdrawal`). Mesma lista da Visão Geral via `p_excluded_groups`. | [FECHADA] | Regra oficial. Nenhuma regra própria do relatório. |
| D-08 | "SEM NOTA / GARANTIAS / THIAGO" (P8) | Fora do MVP. Não há campo de tipo, garantia ou "sem nota" em OS. As OS entram no total pela regra D-01. | [FECHADA] | Sem fonte de dados. Criar marcador de OS é decisão de produto de outra entrega (seção 9). |
| D-09 | Meses futuros: só realizado, projeção ou cenários manuais? Quem edita? (P9, A6, A7) | (a) Meses passados: realizado (regra D-01 a D-07). (b) Mês corrente: **parcial** = realizado até hoje, com aviso "Parcial até dd/mm" e margem marcada como parcial. (c) Meses futuros: "—" (sem valor). (d) Projeção do ano: cartão separado com os valores de `projectedRevenue`, `projectedProfit`, `projectedProfitMargin` e `pendingExpenses` da Visão Geral para o ano inteiro. Sem projeção mensal e sem cenários manuais. | [FECHADA-ASSUMIDA, validar com cliente] | Não há método de projeção mensal aprovado. O único estimado oficial do sistema é o da Visão Geral, que é por período, e reusá-lo não inventa regra. Nov/Dez como "projeção" do brief: Nov vira parcial, Dez vazio; a projeção de ano cobre o pipeline. Cenários manuais exigem cadastro, edição e persistência (fora do MVP). **Desvio explícito do brief**: Dez não tem projeção mensal. |
| D-10 | Meta de margem 35%: por organização? por ano/mês? Como exibir? (P10, A5) | Meta única para o relatório, valor inicial 35%, editável só na sessão (campo no cabeçalho, sem persistência). Exibida como linha no gráfico e coluna "Δ meta (pp)" por mês e no total. Diferença em "pp" (pontos percentuais). | [FECHADA-ASSUMIDA, validar com cliente] | Persistir exige coluna nova em `organizations` ou tabela de configuração (migração). Fase 2, após o cliente confirmar se a meta varia por ano. |
| D-11 | Período: ano civil com seletor ou 12 meses móveis? Comparar com ano anterior? (P11, A8) | Ano civil com seletor de ano. Default = ano corrente. Anos disponíveis: ano corrente e 4 anteriores. Sem comparativo com ano anterior no MVP. | [FECHADA] | Igual à planilha (ano). Comparativo é aumento de escopo. |
| D-12 | Permissão: `reports.view` ou própria? Comissionado não deve ver? (P12, A11, ANU-07) | Permissão `reports.view` (mesma da Visão Geral). Cadeia: `requireAuthUser`, `requireOrgPermission('reports.view')`, `resolveOrganizationId`, e `enforceReportAccess` (licença/plano, igual aos demais relatórios). O relatório não mostra valores por funcionário, só totais da organização. | [FECHADA-ASSUMIDA, validar com cliente] para `enforceReportAccess` | Permissão existente, sem nova permissão. Sem detalhe por funcionário não há exposição de comissão individual. Sobre licença: a Visão Geral não aplica; os demais relatórios aplicam. Escolhido o padrão majoritário. |
| D-13 | Margem: realizado ou sobre projeção? Média e total? (P13, ANU-05) | Margem mensal = Líquido ÷ Venda × 100, realizado. Margem do ano = soma(Líquido) ÷ soma(Venda), nunca média das margens. Sem média simples. Sem faturamento: "—". | [FECHADA] | Razão das somas é o correto. Média simples diverge (ANU-05). |
| D-14 | Exportação PDF/Excel? (P14, A12) | Fora do MVP. | [FECHADA] | Pedido do brief ("sem exportação no MVP"). |
| D-15 | OS finalizadas sem `completion_date` (legado)? (P15, ANU-08) | Entram pelo `entry_date`, como na Visão Geral. Mostrar contagem "OS sem data de conclusão: N" na nota do ano. | [FECHADA] | Mesma regra oficial, com transparência. |
| D-16 | Despesas pendentes/vencidas entram no líquido? (P16) | Não entram no líquido realizado. Aparecem no cartão de projeção do ano como "A pagar (pendente)", com o `pendingExpenses` da Visão Geral. | [FECHADA] | Regra de competência por pagamento da Visão Geral. Evita margem inflada. |
| D-17 | Impostos da OS (`total_taxes_amount`) descontam? (A9, ANU-06) | Não. Igual à Visão Geral. Nota no rodapé: "Impostos das OS não são descontados (mesma definição da Visão Geral)". | [FECHADA] | Paridade. Mudar isso muda a Visão Geral também; é decisão separada. |
| D-18 | Consolidar várias organizações? (A13) | Fora. Uma organização por usuário, como hoje. | [FECHADA] | Regra atual do sistema. |
| D-19 | Precisão para conciliar com a planilha (A14) | Valores em R$ com centavos (2 casas). Critério de aceite técnico: paridade exata com a Visão Geral (diferença zero, sem arredondamento extra). Conciliar com a planilha do cliente NÃO é critério de aceite. | [FECHADA-ASSUMIDA, validar com cliente] | A planilha tem erro de fórmula (seção 10); exigir igualdade com ela levaria a números errados. |
| D-20 | Despesas fora do resultado (investimento, retirada, dívidas, peças): mostrar? (A10) | Só nota textual: "Excluídas do resultado: peças/materiais, dívidas, investimentos e retirada do sócio." Sem valores no MVP. | [FECHADA] | Igual à Visão Geral. Valores informativos seriam nova query. |

---

## 3. Escopo do MVP

Dentro:
- Página "Acompanhamento anual" com seletor de ano.
- Tabela de 12 meses (colunas da seção 4) + linha "Total do ano" + linha "Acumulado" (margem acumulada por razão de somas).
- Cartões de topo: Venda do ano (realizado), Líquido do ano, Margem do ano vs meta, Melhor e pior mês de margem (entre meses com venda), e cartão "Projeção do ano (Visão Geral)".
- Gráfico de barras (Venda x Custos totais por mês) + linha de margem % + linha tracejada da meta (eixo secundário, 0% a 60%). Meses futuros não plotados. Meses sem venda sem ponto de margem.
- Meta de margem na sessão (campo, default 35%).
- Notas de definição (tooltips e rodapé).
- Permissão `reports.view` + `enforceReportAccess`.
- Entrada no menu de Relatórios, seguindo o padrão das demais telas.

Fora do MVP (ver seção 9): cenários manuais, projeção mensal, SEM NOTA/GARANTIAS/THIAGO, diferença/piso, fixo x variável, exportação, comparativo com ano anterior, meta persistida, multi-organização, desconto de impostos, drill-down por grupo de despesa.

---

## 4. Fórmulas (por mês m)

Conjuntos: `OS(m)` = OS com `deleted_at IS NULL`, status em {`completed`, `invoiced`, `delivered`}, `COALESCE(completion_date, entry_date)` dentro de m (dia civil BRT). `DP(m)` = `financial_transactions` com `type='expense'`, status pago (normalizado), `deleted_at IS NULL`, `COALESCE(payment_date, due_date)` dentro de m, e grupo com `inResult=true`.

| Coluna (UI) | Fórmula | Tooltip (texto) |
|---|---|---|
| Mês | mês civil; "Parcial até dd/mm" se m = mês corrente; "Futuro" se m > hoje | — |
| Nº OS | count(OS(m)) | Quantidade de OS concluídas, faturadas ou entregues no mês. |
| VENDA TOTAL | Σ `total_amount` de OS(m) | Faturamento por data de conclusão da OS. Não é o recebido. |
| CUSTO OS | Σ `total_cost_amount` de OS(m) | Custo de peças das OS do mês. |
| COMISSÕES | Σ DP(m) com categoria/vínculo de comissão | Comissões pagas no mês do pagamento. Pendentes não entram. |
| SUBTOTAL | VENDA − CUSTO OS − COMISSÕES | Venda menos custo das OS e comissões pagas. |
| DESPESAS PAGAS | Σ DP(m) − COMISSÕES | Despesas pagas no mês, exceto comissões e grupos fora do resultado (peças, dívidas, investimento, retirada). Não é o "fixo" da planilha. |
| LÍQUIDO | SUBTOTAL − DESPESAS PAGAS | Igual ao Lucro da Visão Geral do mesmo período. |
| MARGEM % | LÍQUIDO ÷ VENDA × 100; "—" se VENDA = 0 | Líquido sobre venda. No mês parcial é parcial. |
| Δ META (pp) | MARGEM − meta | Diferença em pontos percentuais. "—" se margem for "—". |

Identidades (todas válidas):
- CUSTO OS + COMISSÕES + DESPESAS PAGAS = Custos totais da Visão Geral (`paidExpenses + itemsCost`), mês a mês.
- LÍQUIDO = `netProfit` da Visão Geral, mês a mês.
- Total do ano: cada coluna em soma; MARGEM do ano = Σ LÍQUIDO ÷ Σ VENDA × 100.
- Acumulado até m: Σ venda, Σ líquido e margem por razão de somas.

Ano:
- Venda realizada do ano = Σ meses realizados (passados + parcial). Futuros não somam.
- Projeção do ano = chamada à Visão Geral com `from = 01/01`, `to = 31/12` do ano. Mostra `projectedRevenue`, `projectedProfit`, `projectedProfitMargin`, `pendingExpenses`. Rótulo: "Estimativa da Visão Geral (realizado + OS em andamento + pendências). Não é previsão mensal."

---

## 5. Histórias de usuário e critérios de aceite

**US-01 — Ver a tabela mensal do ano.** Como dono, quero ver os 12 meses do ano com venda, custos, comissões, líquido e margem, para comparar o desempenho mês a mês.
- AC-01.1: Given um ano com OS concluídas e despesas pagas, When abro o relatório no ano, Then a tabela tem 12 linhas (Jan a Dez) e as colunas da seção 4.
- AC-01.2: Given qualquer mês realizado, When comparo a linha com a Visão Geral filtrada no mesmo mês, Then VENDA, CUSTOS (CUSTO OS + COMISSÕES + DESPESAS PAGAS) e LÍQUIDO são iguais aos da Visão Geral (diferença zero).
- AC-01.3: Given um mês com venda zero, When a tabela é renderizada, Then MARGEM % e Δ META mostram "—" (sem divisão por zero e sem "0%").

**US-02 — Ver totais e margem do ano.** Como dono, quero o total do ano e a margem do ano, para saber se atingi a meta.
- AC-02.1: Given meses realizados, When vejo "Total do ano", Then cada coluna é a soma dos meses realizados e a margem é Σ líquido ÷ Σ venda (não média das margens).
- AC-02.2: Given a meta de 35%, When a margem do ano é menor que 35, Then Δ META aparece em vermelho com sinal negativo em pp, e o rótulo diz "abaixo da meta". Acima ou igual: verde, "na meta" ou "acima da meta". Cor sempre acompanhada de texto.

**US-03 — Escolher o ano.** Como dono, quero escolher o ano, para ver anos anteriores.
- AC-03.1: Given o seletor, When escolho um ano anterior, Then todos os meses são realizados (sem "Parcial") e nenhum mês é "Futuro".
- AC-03.2: Given o ano corrente, When abro o relatório, Then o default é o ano corrente e o mês corrente aparece como "Parcial até dd/mm".
- AC-03.3: Given um ano futuro (ano > corrente), When escolho esse ano, Then os 12 meses aparecem como "Futuro" com "—", totais zerados ou "—", e a mensagem "Ano sem dados ainda".

**US-04 — Entender o mês corrente.** Como dono, quero saber que o mês atual está parcial, para não tomar decisão com margem incompleta.
- AC-04.1: Given o mês corrente, When vejo a linha, Then aparece "Parcial até dd/mm" (data civil BRT) e um aviso: "Despesas do mês podem ainda não estar pagas; a margem é parcial".
- AC-04.2: Given o mês corrente, When a margem parcial é comparada com a meta, Then a cor de Δ META é neutra (sem verde/vermelho) e o texto é "parcial".

**US-05 — Ver meses futuros sem valor falso.** Como dono, quero que meses futuros não mostrem zero que pareça resultado.
- AC-05.1: Given um mês depois do corrente, When renderizo a tabela, Then as células de valor mostram "—" (não R$ 0,00) e a situação é "Futuro".
- AC-05.2: Given meses futuros, When desenho o gráfico, Then esses meses não são plotados.

**US-06 — Ver a projeção do ano.** Como dono, quero ver o que o sistema estima para o ano, separado do realizado.
- AC-06.1: Given o ano selecionado, When abro o cartão "Projeção do ano (Visão Geral)", Then mostra `projectedRevenue`, `projectedProfit`, `projectedProfitMargin` e `pendingExpenses` da Visão Geral do período 01/01–31/12, rotulados como estimativa, e distintos do "Realizado".
- AC-06.2: Given o cartão de projeção, When comparo `projectedRevenue` com a Venda realizada, Then a diferença é igual a `estimatedRevenue` da Visão Geral do ano (teste de paridade).

**US-07 — Ver o gráfico.** Como dono, quero ver Venda x Custos e margem contra a meta.
- AC-07.1: Given o ano, When vejo o gráfico, Then barras de Venda e Custos totais por mês (meses realizados), linha de margem % e linha tracejada da meta (valor atual do campo).
- AC-07.2: Given um mês sem venda, When desenho a linha de margem, Then o ponto não é plotado (não é 0%).
- AC-07.3: Given o campo de meta alterado na sessão, When altero para outro valor, Then a linha tracejada e a coluna Δ META são recalculadas sem nova chamada ao servidor.

**US-08 — Alterar a meta na sessão.** Como dono, quero ajustar a meta de margem para testar cenários de meta, sem gravar.
- AC-08.1: Given o cabeçalho, When informo meta entre 0 e 100 (com 1 casa decimal), Then o valor é aplicado no relatório.
- AC-08.2: Given meta vazia ou fora de 0 a 100, When tento aplicar, Then mostro erro de campo e mantenho o último valor válido.
- AC-08.3: Given recarregar a página, When abro de novo, Then a meta volta a 35% (sem persistência no MVP).

**US-09 — Acesso e isolamento.** Como organização, quero que só usuários autorizados vejam o relatório e apenas dados da minha organização.
- AC-09.1: Given usuário sem `reports.view`, When chama o endpoint, Then recebe 403 e nenhum dado.
- AC-09.2: Given usuário não autenticado, When chama o endpoint, Then recebe 401.
- AC-09.3: Given usuário da organização A, When consulta o endpoint, Then nenhum valor de OS ou despesa da organização B é retornado (teste de regressão obrigatório).
- AC-09.4: Given `year` inválido (não inteiro ou fora de 2000 a 2100), When chama o endpoint, Then recebe 400.

**US-10 — Estados de tela.** Como dono, quero feedback claro em carregamento, erro e vazio.
- AC-10.1 (loading): Given a chamada em andamento, When a tela carrega, Then mostra skeleton nos cards e na tabela (sem R$ 0,00 falso).
- AC-10.2 (erro): Given erro 500 ou rede, When a resposta falha, Then mostro alerta com "Tentar novamente" e nunca "Sem dados".
- AC-10.3 (vazio): Given ano sem OS nem despesas pagas, When carrega, Then a tabela mostra meses com "—" e a mensagem "Nenhuma OS concluída ou despesa paga em {ano}".
- AC-10.4 (troca de ano): Given resposta antiga chegando depois da nova, When troco de ano rápido, Then a resposta antiga não sobrescreve a atual.
- AC-10.5 (mobile): Given viewport de 360 px, When a tabela é larga, Then o scroll horizontal fica dentro do contêiner da tabela, sem scroll horizontal da página.

---

## 6. Página, endpoint, dados e permissões

- Página: `app/pages/app/reports/annual.vue`, rota `/app/reports/annual`. Nome no menu: "Acompanhamento anual" (item de Relatórios, sem renomear os existentes).
- Endpoint: `server/api/reports/annual.get.ts`, `GET /api/reports/annual?year=YYYY`. Cadeia: `requireAuthUser`, `requireOrgPermission('reports.view')`, `resolveOrganizationId`, `enforceReportAccess`.
- Resposta (campos mínimos): `year`, `asOf` (data civil BRT), `currentMonth` (ou null), `target` (não gravado; a UI usa 35 default), `months[]` com `month`, `status` (`realized|partial|future`), `orderCount`, `revenue`, `itemsCost`, `commissions`, `paidExpenses`, `subtotal`, `netProfit`, `profitMargin` (null se venda 0), `ordersWithoutCompletionDate`; `totals` (somas realizadas e margem por razão); `projection` (Visão Geral do ano: `projectedRevenue`, `projectedProfit`, `projectedProfitMargin`, `pendingExpenses`); `excludedGroupsNote`.
- Dados: nova função de banco (sugestão de nome `report_annual_monthly`), `SECURITY INVOKER`, EXECUTE só `service_role`, `organization_id` obrigatório, `deleted_at IS NULL`, lista de grupos vinda de `p_excluded_groups` (fonte única `lib/utils/expense-groups.ts`). Retorna por mês: `revenue`, `items_cost`, `commissions_paid`, `paid_expenses_in_result` (inclui comissões), `order_count`, `orders_without_completion_date`. Ou seja, a função precisa separar comissões de despesas, o que a RPC 122 atual não faz (ela soma tudo em `cost`). Não é mudança de tabela; é função nova.
- Regra de comissão (dependência técnica do developer): a identificação de "despesa paga de comissão" deve usar o mesmo critério que a RPC 117 usa para o grupo sintético de comissões. Se esse critério não separar comissão de outros salários com segurança, aplicar a contingência da seção 11 (coluna "Pessoal" no lugar de "Comissões", com rótulo). Não inventar classificação.
- Cache: MVP sem cache. Se for criado, a chave inclui `organization_id` e `year` (ANU-12).
- Sem gravação de dados nem migração de tabela. Meta fica só na sessão.

---

## 7. Estados

| Estado | Comportamento |
|---|---|
| Loading | Skeleton nos cards, tabela e gráfico. Seletor de ano desabilitado durante a chamada. |
| Vazio | "Nenhuma OS concluída ou despesa paga em {ano}". Tabela com "—". |
| Erro | Alerta com "Tentar novamente". Sem zeros falsos. |
| Parcial (mês corrente) | Tag "Parcial até dd/mm", aviso de margem parcial, cor neutra. |
| Futuro | "—" em todas as células, tag "Futuro", fora do gráfico. |
| Sem venda no mês | Margem e Δ META "—". Sem ponto no gráfico. |
| Ano anterior | Tudo realizado; sem aviso de parcial. |

---

## 8. Critérios de teste

Priorizar a camada de integração/API (cheapest reliable) para paridade; E2E só para o fluxo de abertura e troca de ano.

1. **Paridade mensal (principal):** para cada mês realizado de um ano de referência, `revenue`, `totalCosts`, `netProfit` e `profitMargin` do novo endpoint = Visão Geral com `from/to` do mês. Diferença zero.
2. **Invariante de custos:** CUSTO OS + COMISSÕES + DESPESAS PAGAS = `totalCosts` da Visão Geral, por mês.
3. **Invariante de líquido:** LÍQUIDO = `netProfit`, por mês; SUBTOTAL − DESPESAS = LÍQUIDO.
4. **Soma do ano:** cada total = soma dos meses; margem do ano = Σ líquido ÷ Σ venda (não média). Teste com meses de margens muito diferentes para pegar média.
5. **Acumulado:** acumulado até m = Visão Geral com `from=01/01` e `to=fim de m`.
6. **Projeção:** cartão de projeção = Visão Geral do ano; `projectedRevenue − revenue realizado` = `estimatedRevenue` do ano.
7. **Fronteiras:** OS concluída no último dia do mês (23:59 BRT) entra no mês; no primeiro dia, no mês seguinte. Despesa paga no último dia entra no mês. Virada de ano.
8. **Legado:** OS sem `completion_date` entram pelo `entry_date` e são contadas em `ordersWithoutCompletionDate`.
9. **Exclusão:** OS canceladas, orçamento e em andamento não entram em venda, custo nem contagem. Despesas em grupos `inResult=false` não entram em DESPESAS PAGAS. Despesas pendentes não entram no LÍQUIDO.
10. **Comissão:** comissão paga no mês X e OS concluída no mês Y: a comissão cai no mês X (pagamento), não no Y. Pendente não entra no realizado.
11. **Margem sem venda:** venda 0 gera `profitMargin = null`, sem NaN e sem divisão por zero.
12. **Mês corrente:** total e linha marcados como parcial; mês futuro com `null` ou sem valor.
13. **Tenant e permissão:** ver US-09 (403, 401, isolamento por `organization_id`).
14. **Validação:** `year` inválido → 400.
15. **Regressão visual:** tabela sem scroll horizontal de página a 360 px; cores com texto.

---

## 9. Fora do MVP / backlog

| Item | Justificativa | Pré-requisito |
|---|---|---|
| SEM NOTA / GARANTIAS / THIAGO (P8) | Não há campo de tipo, garantia ou "sem nota" em OS. Criar marcador é decisão de produto e dado. | Cliente define o que é cada categoria e onde ela vive (campo ou regra). |
| Diferença / piso (P6) | Regra por funcionário e período, sem coluna de cálculo; hipótese só bate aritmeticamente. | Cliente confirma a regra; se o piso for pago, já entra em despesas. |
| Fixo x variável (P5) | Não há classificação de despesa "fixa". Exigiria novo cadastro. | Definir se é por grupo ou por recorrência; validar com cliente. |
| Cenários manuais pessimista/ideal (P9) | Exige cadastro, edição e persistência. | Dono define quem edita e quantos cenários. |
| Projeção mensal de Nov/Dez | Não há método aprovado (média móvel, OS em andamento etc.). | Dono escolhe o método e o rótulo. |
| Meta persistida por organização/ano (P10) | Exige coluna ou tabela nova (migração). | Cliente confirma se a meta varia por ano. |
| Exportação PDF/Excel (P14) | Fora do brief. | Pedido explícito. |
| Comparativo com ano anterior (P11) | Aumento de escopo. | Pedido explícito. |
| Desconto de impostos da OS (A9) | Mudaria a Visão Geral também. | Decisão de produto transversal. |
| Multi-organização (A13) | Fora da arquitetura atual. | Decisão de produto e arquitetura. |
| Drill-down por grupo de despesa | Não é necessário para a planilha. | Após MVP, se o dono pedir. |
| Valores informativos das despesas fora do resultado (A10) | Nova consulta sem uso no MVP. | Pedido explícito. |
| Comissão por funcionário no relatório | Dado sensível; fora de `reports.view`. | Revisar com a regra de `reports.commissions` (ver relatório de Funcionários). |

---

## 10. Divergências esperadas com a planilha (para comunicar ao dono)

Aritmética conferida na planilha (Jan a Abr), sem dados reais:

| Mês | Venda | Custo OS | Comissão 7% | Subtotal planilha | Subtotal pela regra D-04 | Diferença |
|---|---|---|---|---|---|---|
| Jan | 40.093,00 | 18.231,00 | 2.806,51 | 16.248,98 | 19.055,49 | 2.806,51 |
| Fev | 63.582,00 | 25.130,00 | 4.450,74 | 29.550,52 | 34.001,26 | 4.450,74 |

- A diferença é exatamente a comissão de novo: a planilha desconta a comissão duas vezes [EVID aritmético; causa real [HIP], validar com cliente].
- "Fixo motor 8.000" é premissa; o sistema mostra despesas pagas reais, que podem ser maiores ou menores.
- Comissão 7% (planilha) x comissão real paga (sistema): valores diferentes por construção.
- "Diferença (Moacir)" não tem equivalente no sistema (D-06).
- CUSTO OS pode incluir terceiros na planilha (D-02, validar).

Consequência: o relatório NÃO vai bater com a planilha, e isso é esperado. Entregar ao dono uma tabela de reconciliação "planilha x sistema" com esta explicação, depois de ter dados reais do ano.

---

## 11. Riscos e contingências

| ID | Risco | Tratamento |
|---|---|---|
| ANU-01 | Definição diferente da planilha. | D-04; rótulos e tooltips explicam; reconciliação para o dono. |
| ANU-02 | Dupla contagem de comissão. | Coluna única; invariante de custos (teste 2). Contingência: se não separar comissão com confiança, coluna "Pessoal (inclui comissões)" com rótulo e sem coluna "Comissões". |
| ANU-03 | Fixo pago atrasado infla margem do mês corrente. | Mês corrente parcial com aviso (US-04). |
| ANU-04 | Regime misto (competência x caixa). | Nota no rodapé: "Venda por conclusão; custos e comissões por pagamento". |
| ANU-05 | Média das margens. | Razão das somas (D-13; teste 4). |
| ANU-06 | Impostos. | D-17; nota no rodapé. |
| ANU-07 | `enforceReportAccess` ausente na Visão Geral. | D-12, aplicado ao novo relatório, validar. |
| ANU-08 | OS legadas. | D-15; contagem visível. |
| ANU-09 | 12 meses móveis (gráfico atual) x ano civil. | Paridade por mês (teste 1); nota "Ano civil". |
| ANU-10 | Fuso e último dia do mês. | Dia civil BRT; teste 7. |
| ANU-11 | Pagamentos históricos com data deslocada (COM-OV-05/07). | Fora do escopo do relatório; registrar que meses antigos podem mudar quando a regra de pagamento for corrigida. |
| ANU-12 | Cache. | Chave com `organization_id` e `year`, se houver. |

Contingências técnicas: se a identificação de comissão for ambígua (categoria "Salários" compartilhada), usar a contingência de ANU-02 e registrar o achado para a equipe técnica. Não criar regra nova para resolver.

---

## 12. Validações com o cliente (não bloqueiam a implementação)

- V1: Explicação da dupla contagem de comissão na planilha (seção 10).
- V2: CUSTO OS inclui terceiros/mão de obra? (D-02)
- V3: Comissão entra no mês do pagamento ou da conclusão da OS? (D-03)
- V4: Meta de 35% é fixa ou varia por ano/mês? (D-10)
- V5: Dez sem projeção mensal é aceitável no MVP? (D-09) — **principal desvio do brief**.
- V6: O que são SEM NOTA, GARANTIAS e THIAGO e entram em venda ou custo? (D-08, fase 2)
- V7: Piso/diferença: é pago pela oficina e em qual categoria? (D-06)
- V8: Relatório deve exigir licença/plano (`enforceReportAccess`)? (D-12)
- V9: Centavos é aceitável para conciliar? (D-19)

Se alguma validação mudar a regra, o relatório muda, mas a paridade com a Visão Geral continua sendo o critério técnico.

---

## 13. Sequência sugerida (PRs pequenos)

1. Função de banco e endpoint com testes de paridade, invariantes, tenant e permissão (sem UI).
2. Página com tabela, totais, seletor de ano e estados (US-01 a US-05, US-10).
3. Cartão de projeção do ano e cabeçalho com meta na sessão (US-02, US-06, US-08).
4. Gráfico e ajustes de mobile (US-07, AC-10.5).

Os passos 1 e 2 mudam números novos e exigem testes de paridade antes de merge.
