# Relatório de Clientes: pontos de melhoria

Status: proposta de arquitetura. Itens de produto (8–14) não são requisito aprovado.
Data: 2026-11-20.

**Fatia 4 (itens 8–13) implementada em 2026-11-20** (item 14, veículos no detalhe, NÃO feito: depende de hipótese sobre o vínculo OS–veículo). Migration 119 (`lastVisitAll`, `firstOrderDate`; aplicada no banco de dev) + util `server/utils/report-customers.ts` compartilhado entre a tela e `export-customers.post.ts`. Regras ADOTADAS por padrão, ainda a confirmar com o PO: **D7** em risco = última OS concluída há 90+ dias (histórico inteiro, ignora o período); **D8** cliente novo = primeira OS (qualquer data) dentro do período; **D9** período anterior = mesmo nº de dias imediatamente antes. Entregue: comparação com período anterior nos 4 cards, A receber, novos x recorrentes, em risco (card clicável + botão), concentração top 10, filtro "só com valor em aberto", exportação CSV/PDF da lista completa, ordenação por nº de OS (Fatia anterior) e ajuda contextual atualizada.

**Fatia 3 (item 7) implementada em 2026-11-20:** RPC `report_customers` (migration 118 + rollback em `supabase/rollbacks/`), endpoint chama a RPC (uma linha por cliente; busca/ordenação/paginação/resumo no endpoint), referência em `tests/support/report-customers-reference.ts`. SQL validado em transação com ROLLBACK no Postgres descartável da stack e2e; migration ainda NÃO aplicada em nenhum banco persistente.

**Implementado em 2026-11-20 (Fatias 1–2):** itens 1 (pago pelos recebimentos reais por OS, limitado ao total da OS; "Em aberto" = receita total − pago), 3 parcial (orçamento e cancelada fora; estorno segue em D4), 4, 5 (detalhe com recebido/em aberto), 6, 13. D3 decidida: receita total = `completed|invoiced|delivered`; receita estimada = `open|in_progress|waiting_for_part` (2 cards); `estimate` fora. D1 adotada pela recomendação técnica (Gasto = Pago + Em aberto, mesmas OS do período). Pendentes: item 2 (data de caixa), item 7 (RPC), D2 (aprox. de data), D4, D5 e itens 8–12, 14.

Escopo: `app/pages/app/reports/customers.vue`, `server/api/reports/customers.get.ts`, `app/components/reports/customers/{CustomersSummary,CustomersFilters,CustomersDetailSlideover}.vue`.

Documentos relacionados (não duplicados aqui):
- `docs/reporting/audits/2026-11-16-customers-debtors-sales-items-overview.md`: auditoria que já registra RPT-02 (OS não concluída entra), RPT-06 (Total pago ignora parcial), RPT-07 (detalhe ignora filtros e sem totalPaid), RPT-16 (OS sem cliente descartada e "Unknown"). Os itens 1, 3, 4 e 5 abaixo aprofundam esses achados. Manter os IDs RPT ao abrir tarefas.
- `tests/fast/reports/reports-customers-sales-items.test.ts` (bloco "3.8 customers"): testes de caracterização `[ATUAL]` que fixam o comportamento de hoje. Vão precisar de atualização consciente a cada mudança de regra.

Legenda: **[V]** evidência verificada no código. **[H]** hipótese, não verificada.

## 0. Achado de premissa: a visão geral não usa recebimentos reais

O pedido citava a visão geral como referência de "recebimentos reais". Verificado: a RPC `report_overview` (`supabase/migrations/20240101000117_create_report_overview_rpc.sql`) calcula receita a partir de `service_orders` por `entry_date` e despesas de `financial_transactions` (linha 11, 64-68). Não há leitura de receitas pagas (`type='income'`). [V]

O que a visão geral oferece como padrão reaproveitável é a forma: RPC `SECURITY INVOKER`, `p_organization_id` obrigatório, `EXECUTE` só para `service_role`, validação de permissão e organização no backend (`overview.get.ts:71-72`, SQL linhas 25-37, 49, 66), mais a referência de testes `tests/support/report-overview-reference.ts`.

A fonte de recebimento real hoje está em `server/api/reports/debtors.get.ts:110-144`: `financial_transactions` com `type='income'` e `status='paid'`, ligadas a `service_order_installments` via `service_order_installment_id`, somando pagamentos parciais por parcela. Existe também `financial_transactions.payment_date` (dia civil BRT do pagamento, migration `20240101000114`, ainda não commitada, aparece como não rastreada no git). O item 1 deve usar essa fonte, não a visão geral.

## Resumo do estado atual [V]

`customers.get.ts` carrega todas as OS e todos os clientes da organização (`:35-47`), filtra em JS (`:50-61`), agrupa por cliente (`:64-75`), busca por nome (`:83`), ordena (`:85-92`), calcula o resumo (`:94-98`) e pagina em memória (`:100`). O detalhe repete tudo e filtra por cliente (`:117-125`).

---

## A. Correção (alta prioridade)

### 1. "Total pago" ignora pagamento parcial e não há "em aberto" [V]
- Problema: `totalPaid` soma o `total_amount` inteiro só se `payment_status==='paid'` (`customers.get.ts:71`). OS com pagamento parcial conta zero. Não existe coluna de valor em aberto.
- Evidência: `customers.get.ts:71`; colunas em `customers.vue:114-122` sem saldo; `normalizeReportStatus` trata `partial` como `pending` (`server/utils/report-helpers.ts:173-179`); CHECK `payment_status IN ('pending','paid','partial')` (migration `...0018:73-74`). Teste de caracterização c1 2500/1300 fixa o valor atual.
- Impacto: financeiro. Subestima o recebido e esconde o saldo devedor. Risco de confundir faturamento, caixa recebido e lucro (CLAUDE.md seção 5).
- Proposta: derivar `totalPaid` da soma de `financial_transactions` income/paid por cliente (via OS e parcelas, como em `debtors.get.ts:137-144`) e `outstanding = total da OS - recebido` (nunca negativo; definir tratamento de excesso). Reaproveitar a lógica do devedor em um único ponto (função SQL ou util) para que Clientes e Devedores não divirjam.
- Riscos: financeiro alto (divergência com Devedores se houver duas implementações); estorno (item 3); `payment_date_approx` (backfill) afeta recorte por data; regressão nos testes `[ATUAL]`.
- Esforço: M. Depende de: decisão D1 e D2, item 3.

### 2. Filtro de data por `entry_date` mistura competência e caixa [V]
- Problema: período filtra por `entry_date` da OS (`customers.get.ts:54-59`). "Total gasto" é competência (valor da OS). "Total pago" com dados reais seria caixa (data do pagamento). No mesmo período, as duas colunas medem coisas diferentes e podem não conciliar.
- Evidência: `customers.get.ts:54-59`; `payment_date` existe em `financial_transactions` (migration `...0114:14,20`). Auditoria RPT-13 e linha 107 já apontam fragilidade de fuso na comparação por `Date` local; o debtors usa `dayKeyBRT` (`debtors.get.ts:107-108`).
- Impacto: financeiro e de interpretação. O usuário pode ler "pago" como "pago pelas OS do período" ou "recebido no período".
- Proposta: decidir a semântica por coluna (D1). Opções: (a) tudo por competência, ou seja, "pago" = recebido até hoje das OS do período; (b) colunas de competência por `entry_date` e coluna de caixa por `payment_date`, com rótulos explícitos. Em ambos, comparar chaves `YYYY-MM-DD` BRT em vez de `Date` local.
- Riscos: financeiro; mudança de números visíveis. Esforço: S para código, M para alinhar com stakeholder. Depende de: D1.

### 3. Só `cancelled` é excluído; sem estorno/reversão [V parcial]
- Problema: apenas `status==='cancelled'` sai (`customers.get.ts:51`). OS em orçamento (`estimate`) ou andamento entram em "Total gasto" (confirmado pelo teste `[ATUAL]` linha 35 e pela auditoria RPT-02). Estorno de pagamento: não há tratamento no relatório.
- Evidência: `customers.get.ts:51`. Busca por `reversed_at/estorno/reversal` nas migrations só retorna auditoria de exclusão (`...0075`) e permissões (`...0113`); não encontrei coluna dedicada de estorno. [H] Como o estorno é representado (exclusão lógica da transação, lançamento negativo, mudança de status) precisa ser confirmado com o fluxo de recebimento antes de implementar.
- Impacto: financeiro. Totais inflados por orçamentos; recebido inflado se estorno não for descontado.
- Decisão do stakeholder: orçamento (`estimate`) não entra nos totais; excluir `estimate` além de `cancelled` na base de OS.
- Proposta: definir a base de OS (D3: quais status contam, alinhado com a visão geral `completed|invoiced|delivered`, RPC linha 52) e mapear o modelo de estorno (D4) antes de somar recebimentos. Filtrar `deleted_at IS NULL` nas transações.
- Riscos: financeiro alto; mudança de números. Esforço: M. Depende de: D3, D4.

### 4. Cliente removido aparece como "Unknown" [V]
- Problema: `name: client?.name || 'Unknown'` (`customers.get.ts:80`). Clientes soft-deletados não estão em `clientsMap` (`:42-46` filtra `deleted_at`). Texto em inglês; também faz a busca por "unknown" funcionar.
- Evidência: `customers.get.ts:42-46,80`; auditoria RPT-16 (OS sem `client_id` também é descartada em `:66`).
- Impacto: baixo financeiro, médio de UX. Histórico de OS de cliente removido fica sem identidade.
- Proposta: buscar clientes incluindo removidos (ou só os ids necessários) e exibir "Cliente removido" (pt-BR, e eventualmente com o nome original em cinza). Decidir se OS sem cliente vira linha "Sem cliente" ou se o descarte é informado no resumo (D5).
- Riscos: tenant (a consulta continua escopada por `organization_id`); regressão leve. Esforço: S.

### 5. Detalhe do cliente sem `totalPaid`/saldo e pode divergir da lista [V]
- Problema: `selectedCustomerDetail.stats` tem só `totalSpent`, `totalOrders`, `averageTicket` (`customers.get.ts:121-124`; tipo em `CustomersDetailSlideover.vue:14`). O front abre o detalhe enviando só `dateFrom/dateTo` (`customers.vue:84-89`), sem `orderStatusFilters` nem `paymentStatusFilters`. Logo, com filtros ativos na lista, o detalhe soma OS diferentes (confirmado em RPT-07 e no teste linha 49).
- Impacto: números do slideover não batem com a linha clicada.
- Proposta: repassar os mesmos filtros no `openDetail`, incluir `totalPaid` e `outstanding` no `stats`, e calcular lista e detalhe pelo mesmo código/RPC para garantir igualdade por construção.
- Riscos: baixo; regressão em testes `[ATUAL]`. Esforço: S. Depende de: itens 1 e 7 para a versão definitiva.

### 6. `summary` muda ao digitar na busca [V]
- Problema: `summary` é calculado sobre `items` já filtrados por `searchTerm` (`customers.get.ts:83` antes de `:94-98`). Os cards (Receita, Clientes ativos, OS) mudam ao buscar. A auditoria (linha 110) notou isso como "esperado, deve ser documentado". Aqui propomos tratar como defeito de leitura.
- Impacto: médio. O total do período deixa de bater com a visão geral só por ter digitado um nome.
- Proposta: calcular `summary` antes da busca (só período e filtros de status). Se quiser manter "total da busca", expor em campo separado (`searchSummary`) (D6).
- Riscos: baixo. Esforço: S.

---

## B. Desempenho

### 7. Carga total e agregação em JS [V]
- Problema: toda requisição lê todas as OS e clientes da organização (`customers.get.ts:35-47`, via `fetchAllOrganizationRows`, paginação em lotes), inclusive ao abrir detalhe (`skipList=true` ainda carrega tudo). Agrega, ordena e pagina em JS (`:64-100`). Custo cresce linearmente com o histórico da oficina. [H] Medição real não feita; só há evidência estrutural.
- Proposta: RPC Postgres `report_customers` no estilo do overview: `SECURITY INVOKER`, `p_organization_id`, `p_date_from/p_date_to`, filtros de status, `p_search`, `p_sort_by/p_sort_order` (lista fechada, sem SQL dinâmico concatenado), `p_page/p_page_size`; devolve `items`, `total`, `summary` (antes da busca) em JSON. Uma segunda função (ou parâmetro) para o detalhe por cliente. `EXECUTE` apenas para `service_role`; backend continua validando auth, permissão `reports.customers`, `resolveOrganizationId` e `enforceReportAccess`. Todas as tabelas filtradas por `organization_id = p_organization_id` e `deleted_at IS NULL`. Índices a avaliar: `service_orders (organization_id, client_id, entry_date)`; `financial_transactions` já tem `(organization_id, payment_date)` (migration `...0114:20`).
- Riscos: tenant (todo join com `organization_id`); regressão de regras (portar exatamente as decisões D1-D5); migration nova exige rollback em `supabase/rollbacks/`. Esforço: L. Depende de: D1-D5, itens 1-6 definidos, para não portar regra errada para SQL.
- Observação: fazer 1-6 em TypeScript primeiro e testar, depois portar para SQL reaproveitando os mesmos casos, reduz o risco de migrar defeito.

---

## C. Produto (melhorias futuras, não aprovadas)

Todos exigem aprovação do PO antes de entrar em backlog. Esforço relativo; todos dependem de D1 e do item 7 para não ficarem lentos.

| # | Item | Observação | Esforço |
|---|------|------------|---------|
| 8 | Clientes em risco/inativos (dias desde última visita) | Limite de dias é regra de negócio: pedir ao PO (D7). `lastVisit` hoje é `max(entry_date)` dentro do período filtrado (`customers.get.ts:73-74`); para inatividade precisa ser a última visita global. | M |
| 9 | Saldo devedor por cliente + filtro "com pendência" | Decorre do item 1; reaproveitar `debtors.get.ts`. Evitar duplicar a tela de Devedores: decidir se é filtro ou link. | S depois do item 1 |
| 10 | Novos vs recorrentes e concentração top 10 | Definição de "novo" (primeira OS? `created_at` do cliente?) é regra de negócio (D8). Auditoria RPT-13 alerta fuso em "clientes novos". | M |
| 11 | Comparação com período anterior | Definir período anterior (mesmo comprimento imediatamente anterior?) (D9). Dobra o custo de consulta sem a RPC. | M |
| 12 | Exportação CSV | Existe padrão em `export-sales-items.post.ts` [V arquivo citado na auditoria]. Exige mesma permissão e escopo de tenant; evitar injeção de fórmula em CSV (prefixar `= + - @`). | S-M |
| 13 | Ordenar por nº de OS | `totalOrders` tem `enableSorting: false` (`customers.vue:118`) e o servidor só aceita `name,totalSpent,totalPaid,lastVisit,averageTicket` (`customers.get.ts:22`). Mudança trivial no servidor atual e natural na RPC. | S |
| 14 | Contexto de veículos no detalhe | Verificar no detalhe o que já existe antes de propor [H, não inspecionei o slideover além dos KPIs]; vínculo OS-veículo precisa respeitar `organization_id`. | S-M |

---

## Decisões pendentes (exigem stakeholder)

- **D1 (principal): semântica competência vs caixa por coluna.** "Total gasto" por competência (`entry_date`) e "Total pago/Em aberto": por competência (recebido das OS do período) ou por caixa (`payment_date` no período)? Recomendação técnica a validar: competência para Total gasto, Ticket, OS; "Pago" e "Em aberto" calculados sobre as mesmas OS do período (conciliam: gasto = pago + aberto), com caixa tratado como relatório/coluna separada e rotulada. É recomendação, não regra.
- D2: tratamento de recebimento com `payment_date_approx = true` (data inferida por backfill) e de pagamento maior que o total da OS.
- D3: quais status de OS compõem "Total gasto" (hoje tudo exceto `cancelled`, inclusive orçamento). **Decidido parcialmente (stakeholder):** OS em orçamento (`estimate`) NÃO entram nos totais (lista, `summary` e detalhe). Falta definir os demais status (ex.: em andamento) — referência da visão geral: `completed|invoiced|delivered`.
- D4: como estorno/reversão de pagamento é representado e deve ser descontado do recebido.
- D5: OS sem cliente: grupo "Sem cliente" ou descarte informado.
- D6: `summary` deve ignorar a busca por nome? (proposta: sim).
- D7-D9: limite de inatividade, definição de cliente novo, definição de período anterior.

## Ordem de implementação sugerida (fatias)

1. **Fatia 0, decisões:** D1-D6 aprovadas e registradas (ADR curto). Sem isso, as fatias 2-4 mexem em números financeiros sem regra.
2. **Fatia 1, correções sem decisão financeira:** itens 4 (texto "Cliente removido"), 6 (summary pré-busca, se D6 aprovada) e 5 parcial (repassar filtros no detalhe). Baixo risco, atualiza testes `[ATUAL]`.
3. **Fatia 2, recebimentos reais:** itens 1, 2, 3, 5 completo, em TypeScript reaproveitando a lógica de `debtors.get.ts`, extraída para util compartilhado. Colunas "Total pago" e "Em aberto"; invariante gasto = pago + aberto.
4. **Fatia 3, RPC `report_customers`** (item 7), portando as regras já testadas; item 13 (ordenar por OS) entra aqui de graça. Migration + rollback.
5. **Fatia 4, produto** (8 a 14) priorizados pelo PO; 9 e 13 primeiro por serem baratos.

## Estratégia de testes

- Camada mais barata: testes `fast` com `tests/support/reports-world.ts` e `fake-supabase.ts` (já usados em `reports-customers-sales-items.test.ts`). Atualizar os `[ATUAL]` de forma explícita (trocar para `[REGRA]` com o valor novo e o motivo), sem enfraquecer asserções.
- Casos novos mínimos: OS com pagamento parcial (pago = parcial, aberto = resto); duas parcelas com recebimentos em datas distintas fora do período; transação estornada/excluída; OS orçamento; cliente soft-deletado; OS sem cliente; busca não altera `summary`; detalhe igual à linha da lista com filtros ativos; `selectedClientId` de outra organização continua sem vazar (já coberto, linha 44); plano starter 403 (linha 40).
- Para a RPC: seguir o padrão de `tests/support/report-overview-reference.ts`, ou seja, uma implementação de referência em TS e comparação de resultado entre ela e a saída da RPC/handler sobre o mesmo seed; incluir teste de dois tenants com cliente de mesmo nome. Verificar se há suíte de integração com Postgres real para a RPC antes de assumir que o fake cobre SQL [H].
- Rodar também com `TZ=UTC` e `TZ=America/Sao_Paulo` (sugestão da auditoria, linha 107) para os recortes de data.
- Revisão independente (`code-reviewer`) e `financial-auditor` para as fatias 2 e 3, por tocarem em valores recebidos.
