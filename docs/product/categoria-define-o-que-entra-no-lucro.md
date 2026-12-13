# O que entra no lucro: definir na categoria de despesa (análise)

- Data: 2026-11-26. Status: **decidido e implementado no código** (o dono pediu o campo na categoria, usado por todos os relatórios; ver `docs/engineering/migracao-grupos-categorias-financeiras.md`, seção 16.8). Entrou como campo `counts_in_result` obrigatório com padrão sugerido pelo grupo (variação da opção B, sem deixar categoria sem valor). O banco local ainda precisa ser migrado.
- Pergunta: em vez de o sistema decidir (por grupo) o que fica fora do lucro, deixar isso configurado na categoria de despesa.
- Evidência: código (`lib/utils/expense-groups.ts`, RPCs 117, 122, 128, 129 a 134, `overview.get.ts`, `costs-profit.get.ts`, `annual.get.ts`) e consulta de leitura ao banco de dev (organização de demonstração).

## 1. Como é hoje

- O dono já escolhe, **por categoria**, o **grupo** (13 grupos). Quatro grupos estão marcados no código como "fora do lucro" (`inResult: false`): Investimento, Retirada do sócio, Dívidas e financiamentos e Peças e materiais.
- Na prática, o dono decide o tratamento indiretamente, ao escolher o grupo. Mas o **grupo mistura duas coisas**: o tipo da despesa (para agrupar) e o tratamento no lucro (entra ou não). A lista dos quatro grupos fica fixa no código e é repassada a 6 RPCs (`p_excluded_groups`) e a 3 endpoints.
- Peso real no dev (pago em 2026): fora do lucro R$ 718 mil (pró-labore 268 mil, peças 155 mil, empréstimos 135 mil, cartão 83 mil, investimento 72 mil); dentro do lucro R$ 358 mil. **Esta configuração decide mais da metade do dinheiro que sai**, então precisa ser clara e auditável.

## 2. Opções

| Opção | Como funciona | Prós | Contras |
|---|---|---|---|
| A. Manter (por grupo) | Regra fixa no código. | Simples, consistente, sem migration. | Rígida: quem quer pró-labore como custo, ou terceirizado fora, não consegue sem trocar de grupo (e perde o agrupamento certo). |
| B. Flag obrigatória na categoria | Toda categoria tem "Entra no lucro? sim/não"; o grupo vira só rótulo. | Máxima flexibilidade e transparência. | Migração grande (todas as categorias precisam de valor), risco de mudar números sem querer, mais fácil errar. |
| **C. Flag opcional na categoria (recomendada)** | Campo `counts_in_result` com 3 estados: vazio = segue o grupo (como hoje); sim; não. | **Nenhum número muda até o dono mexer**; compatível com tudo que existe; resolve os casos que fogem da regra. | Duas fontes de regra (grupo e categoria): precisa de regra de precedência clara e aviso na tela. |

## 3. Recomendação: opção C, com salvaguardas

- **Precedência:** categoria (se definida) > grupo. Fórmula única nas RPCs: `COALESCE(categoria.counts_in_result, grupo_entra_no_lucro)`.
- **Aviso de dupla contagem:** colocar Peças e materiais **dentro** do lucro soma a compra de peças em cima do custo das OS (que já conta as peças). A tela deve avisar, e o relatório de Custos já mostra "Outras saídas pagas" para esse caso.
- **Mudança com efeito retroativo:** trocar a flag muda lucro de meses passados em todos os relatórios. Mostrar o impacto antes de confirmar (ex.: valor pago nos últimos 12 meses nessa categoria) e registrar na auditoria (`recordAudit`, já usado nas categorias).
- **Visibilidade:** coluna "Entra no lucro" na lista de categorias (padrão do grupo ou escolha do dono) e selo "Fora do lucro".
- **Ortogonal ao Comportamento:** fixa/variável (migration 133) continua independente. Para categorias fora do lucro, fixa/variável só importaria no futuro "mínimo para fechar o caixa" (nível 2 da análise de despesas fixas).
- **Categorias padrão:** só o dono altera a flag (como no Comportamento), sem mudar nome nem grupo.

## 4. Impacto técnico (estimativa, não executada)

1. Migration nova (`135`): `financial_categories.counts_in_result boolean NULL` (aditiva, sem backfill) e rollback manual.
2. RPCs que hoje recebem a lista de grupos: `report_overview` (117), `report_overview_monthly` (122), `report_annual_monthly` (128), `report_profit_monthly_extras` (129, 130, 132, 134): trocar o filtro por grupo pela fórmula acima (todas já estão no pacote ainda não enviado para produção, então podem ser editadas no lugar).
3. Código JS que repete a regra: `overview.get.ts`, `costs-profit.get.ts` (cálculo em memória, precisa ler a flag da categoria), `annual.get.ts` e `report-commission-competence.ts`. Criar um helper único `categoryCountsInResult` e remover as listas duplicadas.
4. Telas: campo no modal da categoria, coluna na lista, aviso de impacto; textos de ajuda de Visão Geral, Custos e Lucro.
5. Testes: as implementações de referência em `tests/support/*-reference.ts` e os testes de paridade entre Visão Geral, Custos, Lucro e Anual (a regra é a mesma em todos).
6. Tamanho: médio para grande (toca todos os relatórios financeiros). Deve passar por revisão do `financial-auditor` e do `reporting-analyst`.

## 5. Riscos

- Divergência entre relatórios se algum ficar com a regra antiga (por isso o helper único e os testes de paridade).
- O dono mexer sem entender o efeito (mitigado por aviso e impacto).
- Comparar períodos antes e depois da mudança de flag (os números antigos mudam): avisar na tela.
- Ainda não existe migração de produção dos temas já criados (133 e 134). Fazer a 135 **junto** no mesmo pacote evita dois deploys; se for depois, depende de 133 e 134 já aplicadas.

## 6. Decisões do dono

1. Opção A, B ou C (recomendo C).
2. Pró-labore e juros: continuam fora do lucro por padrão? (Hoje pró-labore e dívidas estão fora; juros já foram movidos para dentro no dev.)
3. Quem pode alterar a flag (mesma permissão do cadastro de categorias, `financial.update`)?
4. Mostrar o aviso de dupla contagem como bloqueio ou só como alerta?
5. Fazer no mesmo pacote de produção das migrations 133 e 134 ou numa entrega seguinte?
