# Auditoria e plano de melhorias: relatório de Custos

Data: 2026-11-21. Método: leitura estática de código, migrações e testes (nada executado, sem acesso a banco ou produção). Não substitui `2026-11-16-costs-profit-purchases-suppliers.md`; atualiza o estado do Custos e propõe o plano no padrão já aplicado à Visão Geral, Clientes e Comissões. IDs novos: prefixo `CUS-`. Referências cruzadas: RPT-xx (auditoria de 2026-11-16), BL-xx (backlog), D1.x (decisões).

Convenção: FATO = verificado no código citado. HIPÓTESE = não verificado (depende de dados ou execução).

Nota de estado: algumas afirmações da auditoria de 11-16 já mudaram. `includeRawData` não existe mais no handler (RPT-13/BL-05 resolvido, teste `reports-costs-profit.test.ts:110`). O Custos NÃO foi migrado para a base única de receita nem para RPC; segue no código antigo.

## 1. O que o Custos calcula hoje e de onde

Endpoint `server/api/reports/costs-profit.get.ts`; tela `app/pages/app/reports/costs.vue` + `app/components/reports/costs/*`. Nota: `utils/profit-report-helpers.ts` (caminho real: `server/utils/profit-report-helpers.ts`) NÃO é usado pelo Custos; serve só ao Lucro (`profit-cash-flow`, `profit-by-order`).

Fontes (FATO, `costs-profit.get.ts:40-59`): leitura integral, por organização, de `financial_transactions`, `service_orders` e `financial_categories` (todas as linhas, sem filtro de período no banco; filtro em JavaScript).

Cálculo:
- Despesas: `type='expense'`, status diferente de cancelado (`partial`/`overdue`/nulo viram `pending` via `normalizeReportStatus`), data = `due_date` (vencimento) no período (`:70-96`). Filtros opcionais: categoria, busca por descrição/categoria, status.
- Receita: soma de `service_orders.total_amount` com status completed/invoiced/delivered, data = `entry_date` (data de entrada), e filtro de status do relatório aplicado a `payment_status` da OS (`:98-105`).
- `totalCosts` = soma das despesas filtradas; `netProfit = totalRevenue - totalCosts`; `profitMargin` = lucro / receita (`:107-110`).
- Quebra por categoria (`category_id`, nulo = "Sem categoria"), percentual sobre `totalCosts`, evolução diária por `due_date`, detalhe por categoria (`:112-183`).
- Não usa: `completion_date`, `payment_date`, `expense_group`, `total_cost_amount`, comissões em aberto, `total_taxes_amount`, `discount`, taxa de maquininha.
- Cards (`CostsSummary.vue:25-28`): "Receita bruta", "Custos totais", "Lucro líquido" ("resultado do período"), "Margem".
- Gate: permissão `reports.costs` e `enforceReportAccess(..., 'costs')` (`:16,19`); `costs` está em `RESTRICTED_REPORTS` (`server/utils/license.ts:88`).

## 2. Divergências em relação a Visão Geral e Comissões

Visão Geral (RPC `report_overview`, migração 117) e Comissões (RPCs 121, `report-overview-commissions.ts`) seguem D1. Custos segue o modelo anterior à D1.

| Aspecto | Visão Geral / Comissões (hoje) | Custos (hoje) | Divergência |
|---|---|---|---|
| Receita, data | `COALESCE(completion_date, entry_date)` nas finalizadas (117:53-56); fallback contado em `completedWithoutCompletionDate` | `entry_date` (`:99`) | OS concluída em mês diferente do de entrada cai em meses distintos nos dois relatórios |
| Receita, status | completed/invoiced/delivered; estimada (open/in_progress/waiting) separada (117:142-143) | completed/invoiced/delivered, mas filtrada por `payment_status` quando há filtro de status (`:104`) | Com status "Pago"/"Pendente" a receita muda de definição (caixa misturado com competência) |
| Despesa, data | `due_date` com `paid`/`pending` separados (117:79); payment_date existe (114) mas o RPC da Visão Geral ainda usa `due_date` na série diária | `due_date` (`:83`) | Mesma data (vencimento), porém a decisão D1.6 (caixa pela data de pagamento) não foi aplicada em nenhum dos dois; coluna `payment_date` já existe e é gravada |
| Despesa, status | Pagas e pendentes em totais separados | Soma pagas + pendentes juntas em "Custos totais" (padrão sem filtro) | Custos mistura caixa realizado com a pagar |
| Grupos de despesa | Exclui `parts_materials`, `debt_financing`, `investment`, `owner_withdrawal` do Resultado (`expense-groups.ts:5-17`; 117:73) e lista à parte | Soma todos os grupos; ignora `expense_group` | Custos inclui compra de peças, investimento, financiamento e retirada do sócio como custo; Visão Geral não |
| Custo de peças da OS | `total_cost_amount` das OS finalizadas (117:144) | Não usa | Lucro do Custos não desconta peças (D1.5 decidiu custo pela OS) |
| Comissões | Pagas dentro das despesas; pendentes e "a lançar" como custo estimado | Só as pagas (entram como despesa na categoria Salários, `pay-commissions-bulk.post.ts:168-172`) | Comissão pendente/a lançar ausente |
| Impostos/descontos | Linhas informativas na base única (`report-revenue-base.ts:16-20,50-58`) | Ignorados | Sem aviso |
| Taxa de maquininha | Decisão D1.7: só avisar | Sem aviso (grep em `index.vue` e `costs.vue` não encontrou texto) | Aviso ausente |
| Base compartilhada | `report-revenue-base.ts` (helper puro, doc: migração um relatório por vez) e RPC | Código próprio, JS | Terceira definição de lucro |
| Filtro `dateField` | Comissões tem (`commissions.get.ts:63`) | Não tem | Aplicável a receita (conclusão x entrada) e despesa (vencimento x pagamento) |

Exemplo numérico dos testes atuais (`reports-costs-profit.test.ts:81-103`, fixture): sem filtro receita 2950, custos 330, lucro 2620; com `status=paid` receita cai para 1450 porque filtra `payment_status` da OS; com `categoryIds=cat1` custos 230 e lucro 2720 (receita não acompanha).

## 3. Achados

| ID | Sev | Tipo | Resumo |
|---|---|---|---|
| CUS-01 | Alta | FATO | Lucro/margem com filtro de categoria ou busca (RPT-01 / BL-11 ainda aberto) |
| CUS-02 | Alta | FATO | "Lucro líquido" mistura receita por entrada, despesas por vencimento (pagas e pendentes) e ignora custo de peças |
| CUS-03 | Alta | FATO | Grupos fora do Resultado (peças, investimento, financiamento, retirada) entram como custo |
| CUS-04 | Média | FATO | Data da receita é `entry_date`, não conclusão (D1.3) |
| CUS-05 | Média | FATO | Filtro de status aplicado a duas fontes diferentes (RPT-11) |
| CUS-06 | Média | FATO | Despesa pela data de vencimento, não pagamento (D1.6/BL-57) |
| CUS-07 | Média | FATO | Sem aviso de rótulo (base, taxa de maquininha, comissões a lançar) |
| CUS-08 | Média | FATO | Sem quebra por grupo de despesa, apesar de `expense_group` existir |
| CUS-09 | Média | FATO | Carga integral das três tabelas por requisição e agregação em JS |
| CUS-10 | Baixa | FATO | `availableCategories` ignora período e busca (RPT-17) |
| CUS-11 | Baixa | FATO | Percentual por categoria sobre total filtrado e evolução diária sem preencher dias |
| CUS-12 | Baixa | FATO | Fuso: datas `T00:00:00` locais do servidor |
| CUS-13 | Baixa | FATO | Testes caracterizam o comportamento atual; falta teste de paridade com Visão Geral |
| CUS-14 | Baixa | HIPÓTESE | Despesa de compra paga ou comissão pode duplicar custo conforme categoria |
| CUS-15 | Baixa | FATO | Chave de licença 'costs' compartilhada com os relatórios de Lucro |

### CUS-01 (Alta, FATO) Lucro e margem incoerentes com filtro de categoria/busca
Evidência: filtros de categoria e busca aplicados só às despesas (`costs-profit.get.ts:87-95`); `filteredOrders` não os considera (`:98-105`); `netProfit` em `:109`. Teste que fixa o comportamento: `reports-costs-profit.test.ts:101-103` e `it.todo('BL-11...')` na linha 104. Impacto: com categoria Aluguel (230) o lucro exibido é 2720, sem significado.

### CUS-02 (Alta, FATO) "Lucro líquido" não é lucro nem caixa
Evidência: `:107-110`; card rotulado "Lucro líquido / resultado do período" (`CostsSummary.vue:27`). Receita bruta por entrada; despesas incluem pendentes (padrão sem filtro de status, `:70-76`); nenhum desconto de `total_cost_amount`. Visão Geral subtrai custo de peças e separa pagas/pendentes. Duas telas do mesmo menu mostram lucros diferentes para o mesmo período (RPT-02 / BL-45).

### CUS-03 (Alta, FATO) Grupos fora do Resultado entram como custo
Evidência: `costs-profit.get.ts` não lê `expense_group` (select de categorias só `id, name, icon, color`, `:56`); `expense-groups.ts:5-17` marca `parts_materials`, `debt_financing`, `investment`, `owner_withdrawal` com `inResult:false`; backfill atribui `Fornecedores` -> `parts_materials` (migração 116). Impacto: compra de equipamento ou retirada do sócio reduz o "lucro" do Custos, mas não o da Visão Geral. Para `parts_materials` o contrário também importa: se o Custos passar a descontar `total_cost_amount` da OS, manter essas despesas somaria peças duas vezes.

### CUS-04 (Média, FATO) Data da receita
`:99` usa `entry_date`. Visão Geral usa conclusão com fallback (117:53-56) e conta o fallback. Colunas `completion_date`/`completion_date_approx` existem (migração 114; 018). Sem aviso de aproximação.

### CUS-05 (Média, FATO) Um filtro de status, duas fontes
`:74` (status da despesa) e `:104` (`payment_status` da OS; `partial` e `overdue` viram pending). Com status "Pago" a receita exibida é a das OS pagas, mas o resumo se chama "Receita bruta". BL-19 (premissa de `partial`) segue válido. Persistência do RPT-11.

### CUS-06 (Média, FATO) Despesa por vencimento
`:83`, `:141`. `payment_date` já é gravado nos caminhos de pagamento (`financial/[id].put.ts:52`, `index.post.ts:189-201`, `pay-entries-bulk.post.ts:134`, `pay-commissions-bulk.post.ts:137`). Registros legados sem a data: HIPÓTESE sobre backfill (migração 114 declara "backfill futuro"; não verifiquei se foi executado). O helper de base já tem `resolveCashDate` (`report-revenue-base.ts:107-111`) com fallback para vencimento.

### CUS-07 (Média, FATO) Sem avisos
Nenhum texto de base/limitação em `CostsSummary.vue` (apenas "no período" e "resultado do período"). Decisão D1.7 exige "não inclui taxa de maquininha". Também ausentes: comissões pendentes/a lançar fora do total; data aproximada.

### CUS-08 (Média, FATO) Sem agrupamento por grupo/comportamento
D1.6a (BL-58) previa Custos agrupando por grupo. `expense_group` existe (116) e o RPC 117 já devolve `expensesByGroup`; o Custos só agrupa por categoria. Campo "Comportamento" (fixa/variável) não existe no schema lido (só `expense_group`): HIPÓTESE de que foi abandonado ou adiado; confirmar com o responsável.

### CUS-09 (Média, FATO) Carga integral por requisição
`:40-59` busca todas as linhas das três tabelas; inclui `service_orders` completo (com `items` JSON) só para somar `total_amount`. BL-40. Paginação com ordem não única em `fetchAllOrganizationRows` (BL-36): HIPÓTESE de linhas repetidas/perdidas acima de 1.000 registros, não reproduzida; as colunas de ordenação passadas aqui são `due_date` e `created_at`.

### CUS-10 (Baixa, FATO) `availableCategories`
`:78-80` derivado de `expenseList` (só status): lista categorias sem custo no período/busca (RPT-17).

### CUS-11 (Baixa, FATO) Gráficos
Evolução só com dias que têm despesa (`:139-146`), sem dias zerados; percentual por categoria ignora que o total já está filtrado (`:126`). Sem teto de intervalo (BL-39), mas aqui não há loop diário.

### CUS-12 (Baixa, FATO) Fuso
`new Date(`${due_date}T00:00:00`)` com fuso do servidor (`:83,99`). Comparação data x data é coerente (conclusão da auditoria 11-16); o risco é só se `parseDateStart/End` e as datas se desalinharem em servidor não BRT. HIPÓTESE de impacto real; Visão Geral usa dia civil BRT no banco.

### CUS-13 (Baixa, FATO) Testes
`reports-costs-profit.test.ts` cobre o comportamento atual com marcadores `[ATUAL]`; não há teste de paridade Custos x Visão Geral, nem de `expense_group`, `payment_date` ou `completion_date` no Custos. `reports-consistency.test.ts` existe; não li se cobre Custos.

### CUS-14 (Baixa, HIPÓTESE) Duplicidade de custo
Compra paga ao fornecedor pode ou não gerar despesa em `financial_transactions` (RPT-03/BL-33; `purchases/[id]/pay.post.ts` aparece na lista com `payment_date`, não li se cria despesa). Se criar e a categoria for "Fornecedores"/`parts_materials`, aparece no Custos e a peça também está em `total_cost_amount`. Verificar antes de decidir D9.

### CUS-15 (Baixa, FATO) Gate
`enforceReportAccess(..., 'costs')` em `costs-profit.get.ts:19`, `profit-by-order.get.ts:22`, `profit-cash-flow.get.ts:20`. Teste `reports-costs-profit.test.ts:115` registra 403 para plano starter. A separação da chave está em pending (RPT-3, tarefa técnica); fora do escopo desta melhoria.

## 4. Plano de melhorias (ordem de execução)

Padrão: RPC no banco (`report_costs`, `SECURITY INVOKER`, `EXECUTE` só `service_role`, `p_excluded_groups`), endpoint fino que valida permissão/licença/organização, regra derivada no TypeScript, base de receita e caixa compartilhada com a Visão Geral, aviso de rótulo, filtro `dateField`. Cada passo com teste de paridade antes de remover o código antigo; rollback em `supabase/rollbacks/`.

Passo 0 (não depende de decisão, só texto e código seguro)
1. Aviso de rótulo no Custos: base de cada número, "não inclui taxa de maquininha" (D1.7), data aproximada quando houver. Resolve CUS-07 e parte de CUS-02. Esforço S.
2. CUS-01 conforme BL-11 (ocultar receita, lucro e margem quando houver filtro de categoria/busca, mantendo despesas). BL-11 marca "Confirmar com PO"; é a ação imediata já recomendada.
3. CUS-10: derivar `availableCategories` de período + status.

Passo 1 (depende de decisão A, B abaixo)
4. Classificar por grupo: despesas pagas/pendentes separadas, `parts_materials`/investimento/financiamento/retirada fora do Resultado e listadas à parte, igual a `report_overview`. Resolve CUS-03 e CUS-08.
5. Receita pela base única (`completion_date` com fallback e contador; sem filtro de pagamento na receita). Resolve CUS-04 e CUS-05: o filtro de status passa a valer só para despesa.

Passo 2 (migração para RPC, depende do passo 1)
6. Criar `report_costs` (migração 123, sugerida): agregação por categoria/grupo/dia e detalhe por categoria no banco, eliminando a carga integral. Resolve CUS-09; incluir desempate por `id` na ordenação (BL-36). Execução com `EXPLAIN` antes de criar índices (BL-42).
7. Filtro `dateField` para despesa: vencimento x pagamento (`payment_date` com fallback e marcação `payment_date_approx`); padrão a decidir (decisão C). Resolve CUS-06.

Passo 3
8. Resultado do Custos = Faturamento - custo de peças da OS - despesas dos grupos no Resultado (pagas), com pendentes à parte; comissões pendentes/a lançar como "custo estimado" reutilizando `report-overview-commissions.ts`. Depende de A e D. Renomear "Lucro líquido" conforme glossário (BL-46).
9. Decidir/implementar compras no Custos (BL-33/D9) só depois de CUS-14 verificado.

## 5. Decisões do responsável

A. O Custos mantém um "Resultado" (receita - despesas) ou fica só com despesas (mais simples e elimina CUS-01/02/04/05) e o resultado fica na Visão Geral? A D1 prevê "Resultado" somente com a lista de custos que entraram; falta dizer se o Custos o repete.
B. Padrão de `parts_materials` no Custos: mostrar fora do Resultado, só informativo, como na Visão Geral (recomendado, evita dupla contagem com `total_cost_amount`)?
C. Data padrão da despesa no Custos: vencimento (hoje) ou pagamento (D1.6); aceitar `payment_date_approx` nos legados?
D. Comissões pendentes e a lançar entram no Custos como "estimadas" ou ficam só em Comissões/Visão Geral?
E. Campo "Comportamento" (fixa/variável, BL-58) continua desejado? Não existe no banco hoje.
F. Já decididas, sem ação: taxa de maquininha só avisa (pending RPT-1); sem bloqueio por plano em Compras/Fornecedores (RPT-3).

## 6. Testes de regressão recomendados

Fixture única (reaproveitar a de `reports-costs-profit.test.ts`), acrescentando: OS concluída em mês diferente da entrada, OS sem `completion_date`, despesa paga com `payment_date` diferente do vencimento, despesas dos grupos `parts_materials`, `investment`, `owner_withdrawal`, categoria sem grupo, cancelada, org B.
1. Paridade: soma de despesas pagas no Resultado de Custos = `paidExpenses` de `report_overview` (mesmo período).
2. Paridade: receita do Custos = `grossRevenue` da Visão Geral (mesma data de conclusão, fallback contado).
3. `categoryIds`/busca: receita/lucro/margem nulos ou idênticos ao sem filtro, conforme decisão A (substituir `it.todo` BL-11).
4. Status: filtro de status não altera receita.
5. Grupos: totais por grupo somam o total; grupos fora do Resultado não alteram o lucro.
6. `dateField` (quando implementado): despesa paga em novembro com vencimento em outubro cai no mês certo para cada modo; legado sem `payment_date` cai no vencimento e é sinalizado.
7. RPC: negação de execução para `authenticated`/`anon` e isolamento por organização (padrão `tests/db`).
8. Limite: filtro com `dateFrom > dateTo` retorna 400 (já coberto por `assertValidDateRange`; manter) e dia 31/mês, virada de mês BRT 23:00.
9. Detalhe por categoria: soma dos itens = total da categoria exibido na linha.
10. Rótulo: componente exibe aviso de maquininha e rótulo da base.

## 7. Limitações

Nada executado. Não li: `report-customers.ts`, tela Compras/Fornecedores, `purchases/[id]/pay.post.ts` (corpo), migração 121/122/120 além do cabeçalho, componentes `CostsCharts`/`CostsFilters`, `reports-consistency.test.ts`. Não verifiquei dados de produção nem se o backfill de `payment_date` foi aplicado. O grafo graphify não foi consultado (consulta direta ao código).
