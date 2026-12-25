# Itens vendidos: visão "Anual" (especificação proposta)

Data: 2026-12-23. Situação: **implementada em 2026-12-25** com as recomendações da seção 7, ainda sem confirmação do cliente; falta conferir a tela e os números em ambiente com dados.
Origem: análise por leitura de código. Nada foi executado nem conferido em banco.
Plano de implementação: [sales-items-annual-view-plan.md](../engineering/sales-items-annual-view-plan.md).

## 1. Pedido

O cliente quer ver a **venda anual de um funcionário**, com:

- uma visão "Anual" no relatório de Itens vendidos (`/app/reports/sales-items`);
- filtro por **um ou mais funcionários** e por **uma ou mais categorias** (ex.: motor, cabeçote);
- estrutura parecida com a aba Anual do relatório de Lucro (12 meses + total do ano).

Por que não no relatório de Lucro: o lucro desconta despesas fixas e variáveis da empresa inteira, que não pertencem a um funcionário ou categoria. Um lucro filtrado seria enganoso.

## 2. O que já existe

| Necessidade | Hoje |
|---|---|
| Filtro por vários funcionários e várias categorias | Existe (`SalesItemsFilters.vue`, `/api/reports/sales-items`) |
| Total do ano de um funcionário | Já dá para obter: "Por OS concluída", período 01/01 a 31/12, filtro Funcionário |
| Quebra mês a mês | **Não existe** |
| Layout de 12 meses | Existe no Lucro (`app/components/reports/annual/AnnualView.vue`) |

Ou seja: o que falta é a visão mês a mês. A pergunta "quanto o funcionário vendeu no ano" pode ser respondida hoje (com a ressalva da seção 5.1).

## 3. Proposta de tela

Terceira aba ao lado das atuais: `Por OS concluída | Personalizado | Anual` (`salesView=annual` na URL).

**Filtros:** Ano (corrente e 4 anteriores), Funcionário (múltiplo), Categoria (múltipla). Os demais filtros (cliente, OS, custo, pagamento) ficam ocultos nesta aba no primeiro momento.

**Cartões do ano:** Venda, Custo das peças, Comissão lançada, Ganho líquido, Nº de OS.

**Gráfico:** barras de Venda e Ganho líquido por mês.

**Tabela:**

| Mês | Nº OS | Qtd. itens | Venda | Custo das peças | Ganho sobre peças | Comissão lançada | Ganho líquido | Margem % |
|---|---|---|---|---|---|---|---|---|
| Janeiro ... Dezembro | | | | | | | | |
| **Total do ano** | | | | | | | | |

- Clicar no mês abre "Por OS concluída" com o período daquele mês e os mesmos filtros, para ver os itens.
- Mês corrente marcado como "parcial"; mês futuro mostra "—", nunca R$ 0,00.
- A tabela tem rolagem horizontal própria no celular.

## 4. Regras de cálculo

Reaproveitar as regras atuais de "Por OS concluída", sem criar regra financeira nova.

| Item | Regra |
|---|---|
| OS incluídas | Status `completed`, `invoiced`, `delivered`, não excluídas |
| Mês da venda | Data de conclusão (dia de Brasília); sem ela, data de entrada |
| Venda | Total da OS rateado entre os itens (desconto já incluído) |
| Custo das peças | Custo gravado no item; sem ele, o do cadastro do produto |
| Ganho sobre peças | Venda − Custo das peças |
| Comissão | **Lançada** (paga + pendente), só dos funcionários filtrados |
| Ganho líquido | Ganho sobre peças − Comissão |
| Margem | Ganho líquido ÷ Venda. No total: soma ÷ soma, nunca média dos meses. Sem venda: "—" |

Nomenclatura: usar "Ganho líquido", **não "Lucro"**, porque despesas fixas e variáveis não entram.

A comissão aqui difere da aba Anual do Lucro, que usa apenas comissão **paga**. Os dois números podem ser diferentes para o mesmo mês, e a tela precisa dizer isso na dica da coluna.

## 5. Pontos de atenção

### 5.1 De quem é a venda (decisão mais importante)

Regra atual: o item pertence a quem tem **registro de comissão nele**; se nenhum funcionário tiver, pertence aos **responsáveis da OS**.

Consequências:

- Um responsável sem regra de comissão **não recebe o item** quando outro funcionário da mesma OS tem comissão nele. A venda anual dele fica menor do que o esperado.
- Item com dois funcionários conta o **valor cheio para cada um**. Somar os anos individuais dá mais que o total da oficina.
- Com dois funcionários selecionados, o item compartilhado conta **uma vez só**.

A tela deve explicar: "Venda dos itens em que o funcionário participou. Itens compartilhados contam para cada participante."

### 5.2 Funcionários desligados

A lista de filtro e os nomes consideram só funcionários não excluídos. Em anos passados, quem foi excluído não pode ser selecionado e aparece como "Responsável não encontrado". Proposta: incluir na visão anual os excluídos que tenham venda no ano, marcados como "(inativo)".

### 5.3 Categoria

- A categoria vem do item; sem ela, do produto.
- Com filtro de categoria ativo, itens **sem categoria ficam de fora**. Mostrar um aviso com o valor excluído, para o cliente perceber cadastro incompleto. Vale conferir quantos itens de motor e cabeçote estão sem categoria.

### 5.4 Conferência com o Lucro

Sem filtros, a Venda de cada mês deveria bater com a "Venda total" da aba Anual do Lucro. Divergências possíveis, **a verificar com dados reais**: OS com valor total e sem itens (não aparece em Itens vendidos), e diferença de fuso na virada do mês.

## 6. Implementação sugerida

1. **Extrair o cálculo** de `server/api/reports/sales-items.get.ts` (expansão de itens, rateio, comissão, filtros) para um utilitário em `server/utils/`, sem mudar o comportamento. A lista atual e a visão anual passam a usar o mesmo código.
2. **Endpoint** `GET /api/reports/sales-items-annual?year=&responsibleIds=&categoryIds=`: agrupa por mês e devolve 12 meses + totais. Mesma cadeia de proteção do atual: `requireAuthUser`, `requireOrgPermission('reports.sales')`, `resolveOrganizationId`, `enforceReportAccess(org, 'sales-items')`.
3. **Componente** `app/components/reports/sales-items/SalesItemsAnnualView.vue`, seguindo a estrutura de `AnnualView.vue`.
4. **Página:** terceira aba em `sales-items.vue`; na aba Anual, não buscar a lista paginada.
5. **Testes:** unitário da agregação mensal (bordas de mês, mês futuro, margem sem venda); rota com permissão e isolamento entre organizações; soma dos 12 meses igual ao total da lista para os mesmos filtros.

Desempenho: o endpoint atual carrega todas as OS e lançamentos da organização em memória a cada chamada. A visão anual herda esse custo; medir antes de otimizar.

Sem migração de banco.

### Critérios de aceite

- Total do ano = total de "Por OS concluída" para 01/01 a 31/12 com os mesmos filtros.
- Soma dos meses = total do ano, ao centavo.
- Vários funcionários e várias categorias filtram juntos, sem contar item duas vezes.
- Usuário sem `reports.sales` não acessa; dados só da própria organização.

## 7. Decisões pendentes

| # | Pergunta | Recomendação |
|---|---|---|
| 1 | "Venda do funcionário" é quem **ganhou comissão** no item ou quem é **responsável pela OS**? | Manter a regra atual e explicar na tela. Mudar afeta também a lista e o relatório de Funcionários |
| 2 | Com vários funcionários, mostrar total consolidado ou também uma linha por funcionário? | Consolidado primeiro; quebra por funcionário numa segunda etapa, sem linha de soma |
| 3 | Precisa comparar com o ano anterior? | Não no primeiro momento |
| 4 | Precisa exportar (CSV/PDF)? | Não no primeiro momento |
| 5 | Comissão lançada (paga + pendente) atende? | Sim, igual à lista de Itens vendidos |

## 8. Fora do escopo

Filtro por funcionário ou categoria no relatório de Lucro, meta de venda por funcionário, rateio do valor de itens compartilhados e separação por vendedor x mecânico (não há esse conceito no código analisado; o filtro é por "Funcionário").
