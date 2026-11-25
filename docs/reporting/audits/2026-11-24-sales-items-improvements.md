# Itens Vendidos: análise de melhorias (2026-11-24)

Escopo: somente leitura. Referência: Funcionários, Comissões, Anual, Visão Geral e decisões de 2026-11-24.
Legenda: [V] verificado no código; [H] hipótese (precisa de dado/teste). Não repete o que já está feito (views `salesView`/`scope`, status fixo, base de data conclusão com fallback, export com `scope`, filtro de status só em Personalizado).

Auditoria anterior (2026-11-16-customers-debtors-sales-items-overview.md) tem RPT-02, RPT-08 e itens de export; abaixo marco o que continua aberto.

## 1. Inventário atual [V]

- Página `app/pages/app/reports/sales-items.vue`: abas Por OS concluída / Personalizado (l.383), toggle Item/OS (l.434-453), busca (`q`), tabela infinita (20 por página, `AppDataTableInfinite`), export CSV/PDF (l.455), slideover de detalhe.
- Cards (`SalesItemsSummary.vue:23-27`): só 3 (Receita total, Custo total, Comissão total). Sem seção, sem hint, sem skeleton, sem erro.
- Colunas item: Cliente, OS, Item, Responsável (avatares com tooltip), Custo, Comissão, Valor, ação "olho". Colunas OS: Cliente, OS, Itens, Responsável, Custo, Comissão, Valor (l.242-264).
- Filtros: período (rótulo por base), cliente, funcionário, OS, categoria, custo (com/sem), origem do custo, status da OS (só Personalizado), status e forma de pagamento da OS.
- Servidor `sales-items.get.ts`: permissão `reports.sales` (l.167), `enforceReportAccess` (l.171), tudo por `organization_id` via `fetchAllOrganizationRows`. Filtra, agrupa, ordena, soma e pagina em memória (l.258-521). Summary: receita, custo, comissão, lucro, qtd, itens, OS (l.511-519). Gráfico `topItemsByQuantity` calculado (l.609) mas a página não usa.
- Export `export-sales-items.post.ts`: mesmas regras de escopo; 7 colunas; rodapé com "Total de Linhas" e "Total da Comissão" (l.517-520).

## 2. Lacunas e inconsistências

### Vs. padrões dos outros relatórios
- G1 [V] Cards sem seções/hint/skeleton/erro: Funcionários usa hint por card, skeleton e aria (`EmployeesStats.vue:276-329`). Aqui o R$ 0,00 aparece enquanto carrega e o erro do `useAsyncData` nunca é tratado (`sales-items.vue:190` só lê `data`/`status`).
- G2 [V] `totalProfit` é calculado no servidor (l.515) e a página não mostra. Lucro só aparece no slideover (`SalesItemsDetailSlideover.vue:219,412`). Não há "Ganho sobre peças" (venda − custo) nem "Ganho líquido" (após comissão) na lista nem nos cards. Itens/OS/quantidade também não têm card.
- G3 [V] Tabela sem colunas de Data (rotulada pela base), Categoria (chip), Status e Pagamento (badges), Ganho, "Abrir OS". O servidor já devolve `date`, `categoryName`, `status`, `paymentStatus`, `profit`, mas a tabela só tem 7 colunas. `sortByMap` (l.150-159) tampouco mapeia date/profit/category/status, então `sortBy` válido no servidor nunca é usado.
- G4 [V] Slideover sem link "Abrir OS" (grep `to=`/`href` vazio).
- G5 [V] Rótulo "Receita total" (Summary l.24) é soma de itens sem desconto: nos outros relatórios é "Venda bruta". Termo conflita com "receita" da Visão Geral (total_amount da OS).
- G6 [V] Gráfico: `topItemsByQuantity` existe e não é renderizado; além disso não agrega por item (RPT-15 aberto: mesmo item em várias OS aparece várias vezes, l.609-613).
- G7 [V] Sem total de rodapé coerente: export só imprime linhas e comissão, não receita, custo, ganho (compare Funcionários: rodapé = soma das linhas = card).

### Vs. Visão Geral e consistência de números
- C1 [V] Base de valor: Itens soma `item.total_amount` (l.331); Visão Geral soma `service_orders.total_amount` (RPT migration 117 l.159) e custo `total_cost_amount` (l.161). Desconto/impostos da OS não entram aqui (RPT-08 aberto). [H] Magnitude depende de `total_amount` do item já ser líquido de desconto; falta consultar dados. Decisão Q8 de Funcionários: manter "bruta, sem desconto da OS" e rotular.
- C2 [V] Custo: aqui cai para `products.unit_cost_price` quando o item não tem `cost_amount` (l.321-328, origem "Cadastro do produto"); a Visão Geral usa o custo gravado na OS (`total_cost_amount`). Paridade de custo só existe se a OS gravou custo no item [H: no `CreateModal.vue:184,483` o custo vem do item, mas OS antigas podem divergir]. Custo "sem comissão" também difere do `total_cost_amount` se este incluir algo além das peças [H].
- C3 [V] `totalValue = total_amount || unit_price*qty` na tela (l.331) vs `toNumber(total_amount, qty*unit)` no export (l.421): item brinde (total 0) vale cheio na tela e 0 no export. O teste atual caracteriza a divergência (`reports-customers-sales-items.test.ts:194`).
- C4 [V] Quantidade padrão: tela 1 (l.320), export 0 (l.419). Descrição: tela cai para `name` (l.417), export não (l.471).
- C5 [V] Export com rótulos em inglês ("Unknown client" l.409, "No responsible" l.474) vs "Cliente sem nome"/"Sem responsável" na tela. Export não envia/aplica `searchTerm` e a página não o repassa (l.334-351): o CSV pode ter mais linhas que a tela com busca ativa.
- C6 [V] Comissões: `employee_financial_records` é lido só com `id, employee_id, service_order_id, record_type, amount` (l.244), sem `status`. Registro cancelado conta como comissão (Funcionários corrigiu isso em EMP-03). Export busca todas as colunas (l.370-375, sem `columns`). Hipótese: existe `status` na tabela (usado em `employee-report.ts:57,82`). Alta chance de divergir de Comissões/Visão Geral.
- C7 [V] Comissão por item é reconstruída por 3 caminhos (sem registro = 0; gravada no item; rateio por `computeOrderItemCommissionMap`, l.347-385). Sem registro persistido a comissão é 0 mesmo havendo regra; o card diz "Comissão total" sem esclarecer que é só a lançada. Alinhar texto ao padrão "lançada (paga + pendente)".
- C8 [V] Linha da OS aparece inteira por responsável? Não: filtro de funcionário recorta itens e comissão, mas o custo/valor da OS agrupada reflete só os itens filtrados. Pode confundir contra o card de Funcionários ("OS inteira em cada um"). Precisa de hint.
- C9 [V] OS cancelada/orçamento: RPT-02 resolvido na view concluída; em Personalizado entram na soma sem aviso (status livre, aceitável) mas sem hint nos cards.
- C10 [V] Filtros: `availableOrders` sai de `filteredOrders` (l.594) já filtrado por todos os critérios, incluindo a própria seleção de OS: as opções encolhem conforme o usuário filtra. `availableStatuses` vem de todas as OS (l.600), `availableClients` e `availableResponsibles` listam todos (inclusive sem vendas). Funcionários inclui "seletor com desligados"; aqui não verificado.
- C11 [H] Em Personalizado a data é `new Date(\`${entry_date}T00:00:00\`)` (l.279): se `entry_date` vier com hora/offset o parse gera data inválida e a OS some do período. Na conclusão usa `dayKeyBRT` (seguro). Verificar tipo da coluna.
- C12 [V] Fallback de `completion_date` ausente (legado) não é sinalizado. Visão Geral expõe `completedWithoutCompletionDate`; aqui nada avisa que OS caíram pela entrada.

### Performance e segurança
- P1 [V] Cada chamada baixa TODAS as OS da organização (sem filtro de data/status na query) mais clientes, funcionários, produtos, categorias e registros financeiros (l.210-248), e refaz todo o cálculo. O "carregar mais" (página 2..n) e o detalhe (`openDetail`, l.296) repetem tudo. Custo cresce com o histórico. A Visão Geral e o Anual já usam RPC (migrations 117/122/128).
- P2 [V] Tenant/permissão: ok no padrão (permissão `reports.sales` + `enforceReportAccess` + org em todas as leituras). Export também (RPT-01 resolvido: l.317-322). Sem lacuna encontrada.
- P3 [V] Testes: `reports-customers-sales-items.test.ts` cobre scope (l.216-253), mas ainda tem casos `[ATUAL]` que congelam divergências (C3, comissão 0, l.174). Sem teste de paridade com a Visão Geral, de comissão cancelada, de desconto, nem de fronteira de data (23:59 BRT).

## 3. Melhorias priorizadas

### P0
1. **Cards em seções com hint, skeleton, erro e card de Ganho** (G1, G2, G5)
   - Proposta: seção "Vendas" (Venda bruta, Custo das peças, Ganho sobre peças, Itens/OS, Quantidade) e seção "Comissão e resultado" (Comissão lançada, Ganho líquido, margem pela razão das somas). Hint por card dizendo base (conclusão/entrada), "sem desconto da OS", "só comissão lançada". Skeleton enquanto `pending`; erro com "Tentar novamente"; cancelar resposta antiga.
   - Esforço M. Risco baixo (só front; `totalProfit` já existe). Dependência: nome dos cards (pergunta Q1).
2. **Excluir comissão cancelada** (C6)
   - Evidência: `sales-items.get.ts:241-247`, `export-sales-items.post.ts:370-378`. Proposta: ler `status`, ignorar `cancelled` nos dois endpoints, reaproveitar a regra de `employee-report.ts`. Teste: OS com comissão cancelada = 0.
   - Esforço S. Risco médio (altera valor mostrado; alinhado a Comissões). Dependência: confirmar coluna `status`.
3. **Paridade de valor/custo com a Visão Geral ou rótulo explícito** (C1, C2, C3)
   - Proposta conservadora: manter "Venda bruta (itens, sem desconto da OS)" como em Funcionários, unificar `totalValue` entre tela e export (usar a mesma função), tratar total 0 como 0, e criar teste de reconciliação (Itens × Visão Geral para as mesmas OS, mostrando a diferença = desconto/impostos/custo de produto). Não mudar fórmula sem decisão.
   - Esforço M. Risco médio. Dependência: Q2.
4. **Export coerente com a tela** (C3, C4, C5, G7)
   - Mesma função de normalização de item para ambos, textos pt-BR, `searchTerm` repassado (ou rotular que a busca não vale), colunas Data (base rotulada), Categoria, Status, Ganho; rodapé com Venda, Custo, Comissão, Ganho = soma das linhas; subtítulo informa a view e a base de data.
   - Esforço M. Risco baixo/médio (testes de export `[ATUAL]` mudarão).

### P1
5. **Colunas e badges no padrão** (G3, G4): Data com rótulo da base, Categoria em `UBadge subtle`, Status e Pagamento em uma linha à esquerda (mesmos mapas de `utils/report-sales-items`), Ganho sobre peças e Ganho líquido, coluna "Abrir OS" em nova aba (também no slideover). Ajustar `sortByMap`. Esforço M, risco baixo.
6. **Paginação/agregação no servidor** (P1): primeiro filtrar OS por data/status na query (`gte/lte` na base da view, `in` status) e buscar só clientes/produtos/registros das OS retornadas; depois considerar RPC como nas migrations 117/122/128. Cachear a lista na paginação (evitar recomputar por página; devolver só o necessário no detalhe). Esforço L (parcial: M com filtro na query). Risco médio (paridade numérica; manter teste antes/depois). Medir antes.
7. **Hints de escopo em Personalizado e filtro por funcionário** (C8, C9, C12): texto "inclui canceladas/orçamentos conforme status", aviso "N OS sem data de conclusão usadas pela entrada", e explicação do recorte por funcionário.
8. **Corrigir listas de filtro** (C10): `availableOrders` independente da seleção/filtros de OS; status/cliente só do conjunto relevante; incluir funcionários desligados.
9. **Testes de paridade** (P3): reconciliação com Visão Geral, comissão cancelada, desconto, fronteira de data BRT, scope custom com `entry_date` com hora (C11). Remover marcações `[ATUAL]` que congelam bugs.

### P2
10. **Gráfico** (G6): top itens agregando por descrição (como a Visão Geral), por receita e quantidade, com abas simples; ou remover `charts` do payload se não for exibido. Esforço S/M. Risco baixo.
11. **Lucro por categoria / por responsável** (visão resumo) reaproveitando a agregação. Esforço M. Só após P0/P1.
12. **Alertas de qualidade** do custo: card "Itens sem custo" (origem `none`) com atalho para o filtro. Esforço S.
13. **Tratar `entry_date` com hora** (C11) usando `dayKeyBRT`. Esforço S (se confirmado).

## 4. Perguntas ao dono (poucas)

- Q1. Nome e definição de "Receita total": manter como "Venda bruta (sem desconto da OS)", como em Funcionários? Conservador: sim, renomear e explicar no hint.
- Q2. Desconto da OS e impostos devem reduzir o resultado deste relatório (ganho líquido) ou ficam fora, como em Funcionários (Q8)? Conservador: ficar fora e mostrar a diferença para a Visão Geral no hint.
- Q3. Custo: manter o fallback para o custo do cadastro do produto quando o item não tem custo (origem "Cadastro do produto")? Conservador: manter, mas sinalizar com a contagem de itens sem custo informado na OS.

Demais pontos usam a opção conservadora (comissão cancelada fora, textos pt-BR, export igual à tela).

## 5. Ordem de implementação em fatias

1. Fatia 1 (front, sem mudar valores): skeleton e erro com "Tentar novamente" + cards em seções com hint (usar `totalProfit`) + rótulos de base. Teste de componente/E2E leve.
2. Fatia 2 (colunas): Data, Categoria chip, Status/Pagamento, Ganho, "Abrir OS", `sortByMap`.
3. Fatia 3 (valor): comissão cancelada fora; função única de normalização (valor, qtd, descrição) em `server/utils` compartilhada por tela e export; testes de paridade.
4. Fatia 4 (export): colunas/rodapé/pt-BR/busca; atualizar testes `[ATUAL]`.
5. Fatia 5 (filtros): listas independentes da seleção, desligados, avisos de fallback.
6. Fatia 6 (performance): filtro na query, depois RPC se a medição justificar.
7. Fatia 7 (gráfico e extras).

Referências: `app/pages/app/reports/sales-items.vue`, `app/components/reports/sales-items/{SalesItemsSummary,SalesItemsFilters,SalesItemsDetailSlideover}.vue`, `server/api/reports/sales-items.get.ts`, `server/api/reports/export-sales-items.post.ts`, `server/utils/sales-items-scope.ts`, `supabase/migrations/20240101000117_create_report_overview_rpc.sql`, `app/components/reports/employees/EmployeesStats.vue`, `docs/product/reports-employees-decisions-2026-11-24.md`.
