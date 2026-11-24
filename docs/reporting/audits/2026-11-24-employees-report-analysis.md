# Análise do relatório "Funcionários" (2026-11-24)

Escopo: somente leitura. Branch dev em 2026-11-24. Nada foi executado (sem testes, sem consulta a dados reais).
Legenda: **[E]** evidência (arquivo:linha lido), **[H]** hipótese / depende do dono.

Arquivos lidos: `app/pages/app/reports/employees.vue`, `app/components/reports/employees/{EmployeesAccordion,EmployeesAccordionPanel,EmployeesFilters,EmployeesStats}.vue`, `server/api/reports/employees.get.ts`, `export-employees.post.ts`, `server/utils/employee-report.ts`, `server/utils/report-helpers.ts`, `server/utils/sales-item-commissions.ts`, RPCs `..117` e `..123` (trechos), `tests/fast/reports/reports-employees-commissions.test.ts`.

## 1. O que o relatório mostra hoje

- Página: filtros + acordeão com um item por funcionário selecionado (`employees.vue:63-97`). Sem funcionário selecionado, mostra estado vazio (`:75-85`). Seleção vive na URL (`useReportDateRange`, param `employees`).
- Cada painel abre e chama `GET /api/reports/employees` para 1 funcionário (`EmployeesAccordionPanel.vue:93-117`, `onMounted`; refaz ao mudar filtro `:124-132`).
- Cards (`EmployeesStats.vue:18-46`): só 3: Venda bruta, Despesas, Venda líquida (bruta - despesas, sem comissão, `employee-report.ts:362`).
- Abas (UTabs `variant="link"`, `:292`): OS trabalhadas, Comissões, Itens vendidos; exportação CSV/PDF por aba (`:231-284`).
- Filtros (`EmployeesFilters.vue`): período, funcionários, status da comissão (pago/pendente), tipo (comissão/bônus), status da OS, pagamento da OS (pendente/pago/parcial), forma de pagamento.
- Regras no servidor (`employee-report.ts`):
  - Base de data: `entry_date` da OS, comparada com `new Date(\`${entry_date}T00:00:00\`)` (`:173-177`). Bônus: `reference_date` (`:204-208`). Comissão de OS: entra se a OS passa nos filtros (`:210-212`).
  - Responsável: `responsible_employees` ou `employee_responsible_id` (`getResponsibles`, `sales-item-commissions.ts:118-142`).
  - Venda bruta / Despesas: soma dos ITENS atribuídos ao funcionário (`:345-346`), cada item contado cheio para cada responsável, sem rateio (comentário `:326-331`).
  - Comissão: só `record_type='commission'`, sem canceladas (`:352-356`, BL-10 resolvido). `otherEmployeesCommissions` com o mesmo predicado (`:332-343`, F1 resolvido).
  - Arredondamento: `roundMoney` em cada agregado.
- Resposta traz `summary.totalCommissions`, `otherEmployeesCommissions` e `orderCount`, mas a UI NÃO os exibe (`EmployeesStats.vue` só usa 3 campos) [E].

## 2. Resolvido desde a auditoria de 2026-11-16 (verificado no código atual)

RC-01/BL-10 (canceladas fora do total e do líquido por OS, `:354`, `:375`); RC-03/BL-13 (`matchesPaymentMethodFilter`, `:180`); RC-04 na parte de Funcionários (filtros já eram arrays); RC-10 (export usa `BUSINESS_TIME_ZONE`, `export-employees.post.ts:13`); RC-11 (rodapé de comissões = 30 no teste, `tests ...:99-103`); F1 otherEmployees (teste `:130`).

## 3. Achados abertos (consistência com Visão geral, Comissões e Clientes)

| ID | Sev | Título |
|----|-----|--------|
| EMP-01 | Alta | Base de data é a entrada da OS; padrão atual (Visão geral/Comissões/Clientes) é a conclusão (`COALESCE(completion_date, entry_date)`) |
| EMP-02 | Alta | Sem filtro de status padrão: OS cancelada, orçamento e em aberto entram em Venda bruta e na contagem |
| EMP-03 | Média | Cards (itens) e coluna "Venda bruta" da aba OS (total da OS inteira) não reconciliam; export idem |
| EMP-04 | Média | Filtro "Parcial" (pagamento da OS) nunca casa; "Pendente" inclui parciais |
| EMP-05 | Média | Picker exclui desligados (RC-08 ainda aberto) |
| EMP-06 | Média | Múltiplos responsáveis: item contado cheio para cada um; soma entre funcionários infla a oficina |
| EMP-07 | Média | Comissão do item (aba Itens) inclui canceladas/pendentes sem distinção; diverge do card de comissão |
| EMP-08 | Média | Comissão sem vigência/pagamento: sem split pago x a pagar, sem data de pagamento nem vencimento |
| EMP-09 | Baixa | Parse de data com `new Date('...T00:00:00')` no TZ do servidor (RC-13 aberto); sem `dayKeyBRT` |
| EMP-10 | Baixa | Período só com `dateFrom` fica aberto até o infinito (RC-02 parcial) |
| EMP-11 | Baixa | Descontos/taxas da OS não aparecem em nenhuma fórmula do relatório |
| EMP-12 | Baixa | Mapas de status sem `cancelled`; filtro de status da OS sem "Cancelada" (RC-14 aberto) |

### EMP-01 (Alta) Base de data diverge
- [E] `employee-report.ts:173-177` usa `entry_date`. A RPC de Comissões e a Visão geral usam `CASE WHEN status IN ('completed','invoiced','delivered') THEN COALESCE(completion_date, entry_date)` (`..123:57-58`; `..117:55-56`). `completion_date` nem é lido neste relatório (grep: 0 ocorrências em `employee-report.ts`).
- Impacto: OS entrada em out e concluída em nov aparece em out em Funcionários e em nov em Visão geral/Comissões; totais por funcionário não batem entre telas no mesmo período.
- [H] Decisão do dono: confirmar que a regra "por conclusão" vale aqui (os relatórios já melhorados seguem; hoje não há decisão registrada para Funcionários). Comissões também tem `dateField` entry/generation/payment, Funcionários não.

### EMP-02 (Alta) Status considerados
- [E] Sem filtro, `orderPassesFilters` (`:173-182`) aceita qualquer status. CHECK de status inclui `estimate` e `cancelled` (migration 063). O filtro de status da OS não oferece `cancelled` (`EmployeesFilters.vue:70-78`), então OS cancelada só some se o usuário selecionar outros status. Visão geral conta só concluída/faturada/entregue como receita e ignora cancelada (`..117:10-15, 62`).
- Impacto: Venda bruta, Despesas e contagem de OS incluem orçamentos e canceladas por padrão. Risco financeiro: sobrestima o faturamento do funcionário.
- [H] Qual conjunto é o padrão (só concluídas/faturadas/entregues como Visão geral, ou também abertas)? Pergunta ao dono.

### EMP-03 (Média) Cards x tabela x export
- [E] Cards = soma dos itens atribuídos (`:345-346`). Aba OS: `totalAmount = order.total_amount` da OS inteira (`:395`) e `netAmount = total - custo - comissão` (`:399`). Export aba OS usa `summary.grossSales` no rodapé (`export-employees.post.ts:137-139`) mas as linhas mostram `totalAmount` da OS; soma das linhas != rodapé quando há OS com outros responsáveis, itens sem comissão ou desconto.
- Aba OS tem "Líquido" subtraindo comissão; card "Venda líquida" não subtrai (`:358-362`); o export omite o Líquido. Três definições de "líquido" na mesma tela.
- Teste necessário: soma da coluna == card == rodapé para OS com 2 responsáveis.

### EMP-04 (Média) Pagamento "Parcial"
- [E] `normalizeReportStatus` mapeia `partial` para `pending` (`report-helpers.ts:173-179`). O filtro compara `paymentStatusFilters.includes(normalizeReportStatus(...))` (`:179`), então o valor `partial` oferecido na UI (`EmployeesFilters.vue:83`) nunca casa e `pending` inclui parciais. O badge "Parcial" (`EmployeesAccordionPanel.vue:203-204`) nunca aparece, pois `paymentStatus` já vem normalizado (`:407`).
- Verificar se Comissões/Devedores tratam parcial do mesmo modo (a RPC usa `o_norm_payment`, não verificado aqui).

### EMP-05 (Média) Desligados
- [E] `employees.vue:36` chama `/api/employees` sem `include_terminated=true`; o endpoint filtra desligados por padrão (`server/api/employees/index.get.ts:17-27`). A API do relatório já devolve todos em `employees` (`employee-report.ts:156`, mas só é usada com `employeeId` vazio). Não dá para auditar ex-funcionário; URL com id antigo mostra "Funcionário" genérico (`employees.vue:50`).

### EMP-06 (Média) Rateio de múltiplos responsáveis
- [E] Comentário em `:326-331`: cada responsável recebe o item inteiro. Soma de Venda bruta de todos os funcionários > faturamento real. Comissões de outros aparecem só como coluna (`otherEmployeesCommission`) e não na UI da aba OS (não há coluna correspondente, `columnsByView.orders`). Visão geral/Comissões não rateiam por funcionário da mesma forma.
- [H] O dono quer "venda atribuída" cheia (crédito integral) ou rateada? Pergunta aberta.

### EMP-07 (Média) Comissão por item
- [E] `commissionRecordsForItems` (`:226`) filtra `amount>0` e tipo comissão, mas NÃO exclui `cancelled`; `hasPersistedCommissionRecords` fica verdadeiro com só registro cancelado e o item mostra comissão do JSON `item.commissions` (`:247-270`). Divergente do card de total (exclui canceladas). Também mistura pago/pendente.
- [H] Impacto depende de existirem OS com comissão só cancelada; sem medição.

### EMP-08 a EMP-12 (resumo)
- EMP-08 [E]: `employee_financial_records` tem `payment_date` e `due_date` (migrations 111, 125, 126; vigência decidida em `comissoes-vigencia-decisoes-2026-11-21.md`), mas `EmployeeFinancialRecord` (`employee-report.ts:27-36`) só lê `reference_date`. A aba Comissões mostra "Referência" (= entrada da OS, F4 do doc de vigência), sem data de pagamento nem vencimento. A visão de Comissões já usa vigência/`pending_completed`; Funcionários não. A decisão V5 (colunas de vigência em relatórios) está bloqueada por D1/D11/D15 do doc; não replicar antes.
- EMP-09 [E]: `:174,205` e `report-helpers.ts:30-40` usam Date local do servidor; Comissões usa dia BRT. Seguro hoje (colunas `date`), frágil.
- EMP-10 [E]: `:114-115` sem a regra "só dateFrom = dia único" (RC-02); `assertValidDateRange` só valida formato e ordem (`report-helpers.ts:56-68`). A UI sempre define período padrão (`useReportDateRange.ts:8`), então o risco é por URL/API.
- EMP-11 [E]: grep de `discount|taxes` em `employee-report.ts`, `sales-item-commissions.ts`: 0. Tipos têm `total_taxes_amount`/`commission_amount` (`server/types/reports.ts:131`), não usados. [H] Se `item.total_amount` já é líquido de desconto, não há erro; não verificado. Confirmar com `docs/architecture/os-motor-calculo-total-status.md`.
- EMP-12 [E]: `orderStatusLabelMap` (`EmployeesAccordionPanel.vue:199-202`) sem `cancelled`/`overdue`; fallback mostra código cru em UBadge neutro.

## 4. Lacunas de negócio (dono de oficina)

| Necessidade | Situação | Classe |
|---|---|---|
| Faturamento por funcionário | Existe por funcionário (Venda bruta), sem total consolidado nem visão lado a lado | [E] parcial |
| Comissão paga x a pagar | Dados existem (status pago/pendente, `payment_date`); card de comissão nem é exibido (`totalCommissions` calculado e descartado) | [E] |
| OS por status / quantidade de OS | `orderCount` calculado e não exibido; sem quebra por status | [E] |
| Ticket médio por funcionário (venda bruta / OS) | Não existe; os dados necessários estão no resumo | [E] ausente; relevância [H] |
| Ranking / comparação entre funcionários | Acordeão isolado; sem tabela comparativa | [H] |
| Comparação com período anterior | Não existe (Visão geral/Clientes?: não verificado se já têm) | [H] |
| Produtividade (OS concluídas, tempo médio de execução) | Não existe; `completion_date` e `entry_date` permitem calcular | [H] |
| Lucro/margem do funcionário (venda - custo - comissão) | Existe só como "Líquido" na aba OS (3 definições, ver EMP-03) | [E] |
| Bônus separado de comissão | Existe filtro de tipo; total só de comissão | [E] |

## 5. UX/UI frente ao padrão (Custos/Devedores/Comissões)

- Cards: 3 cards soltos `w-60` com tooltip `UTooltip` em ícone (`EmployeesStats.vue:51-76`). Padrão atual: cards em seções com hint/popover (CostsSummary/DebtorsSummary). Tooltip por hover não funciona em toque (360px); falta `aria-label`/botão focável.
- Sem estado de carregamento nos cards: durante o fetch mostram R$ 0,00 (`summary` null vira 0, `:21`), indistinguível de zero real [E].
- Erro: só toast (`EmployeesAccordionPanel.vue:112-114`); sem estado de erro inline nem "Tentar novamente"; a tabela fica vazia com texto "Nenhuma OS encontrada" mesmo após falha [E].
- Corrida: refetch por mudança de filtro sem cancelamento; resposta antiga pode sobrescrever a nova [E, `:93-132`].
- Abas: estão dentro do painel (`variant="link"`), não no topo da página; sem contador por aba [E]. Com 3 abas com ícone + botão exportar, risco de estouro a 360px [H, não testado].
- Chips de status: `UBadge size="sm" variant="subtle"` sem `leading-icon` e sem `px-2.5 py-1` do padrão do card de OS [E, `:337-343`].
- Filtros por aba: todos os 7 filtros ficam sempre visíveis; filtros de comissão (status/tipo) afetam só a aba Comissões e o card de comissão, mas a UI não indica isso; filtro de OS afeta tudo. Padrão: filtros por aba [E/H].
- Tabela: 9 colunas, sem ordenação, sem total/rodapé, sem paginação (`:has-more="false"`, `:total="activeData.length"`, `:317-328`); sem link para a OS [E].
- Acessibilidade: ícone info sem foco; cores vermelho/verde/laranja como único indicador de sinal nos valores; acordeão do Nuxt UI traz foco básico [H].
- Cabeçalho de acordeão não mostra resumo (venda/comissão) com item recolhido, então comparar funcionários exige abrir um por um [E].

## 6. Performance

- [E] Cada abertura de painel carrega 5 tabelas inteiras da organização em memória (`employee-report.ts:119-150`: `service_orders` com itens, `employees`, `clients`, `product_categories`, `employee_financial_records`) e filtra em JS. Para N funcionários abertos = N cargas completas; o export repete. Cresce com o histórico (RC-15 ainda válido). O comentário de `employees.vue:29-33` já reconhece o custo.
- [E] `employees` e `clients`/`categories` completos só para mapear nomes. Sem paginação/limite de linhas na resposta e no export.
- [H] Medição não feita. A solução natural é a mesma dos relatórios melhorados: RPC SQL com `p_from/p_to` (padrão `report_commissions`), que também resolve consistência de data/status.

## 7. Testes

Existentes (`tests/fast/reports/reports-employees-commissions.test.ts`, bloco 3.11 e F1): isolamento de tenant (org B), comissão cancelada fora do total e do líquido, rodapé do export = 30, `no_payment_method`, `otherEmployeesCommissions`. Permissões: `tests/fast/access/phase7a/7b`. Sem teste de componente Vue para Stats/Panel.

Lacunas:
1. Fronteira de período (dia inicial/final, só `dateFrom`, virada de mês em BRT).
2. Paridade com Comissões e Visão geral no mesmo período (base de data, status).
3. Filtros de status da OS e de pagamento ("Parcial"), cancelada/estimate.
4. OS com 2+ responsáveis (itens, coluna "outros") e soma da coluna == card == rodapé.
5. Comissão do item com registro só cancelado.
6. Export da aba OS (rodapé x linhas) e da aba Itens.
7. Funcionário desligado no picker; id de funcionário de outra org na query.
8. UI: estado de carregamento/erro, 360px, ordem das respostas (corrida).

## 8. Plano priorizado

Quick wins (sem decisão de negócio):
1. Exibir Comissões (pago/pendente) e Nº de OS nos cards, usando campos já retornados; cards em seção com hint por popover (padrão DebtorsSummary). (EMP-08 parcial)
2. Passar `include_terminated=true` no picker (EMP-05) e mostrar nome do funcionário vindo da API quando id órfão.
3. Skeleton nos cards enquanto carrega; estado de erro com "Tentar novamente"; proteger contra resposta fora de ordem. (UX)
4. Chips de status no padrão do card de OS; mapa de status com `cancelled` e centralizado. (EMP-12)
5. Corrigir o filtro "Parcial" ou removê-lo (EMP-04) após confirmar o tratamento em Comissões.
6. Excluir `cancelled` de `commissionRecordsForItems` (EMP-07) com teste.
7. Alinhar rótulos do "Líquido" e rodapé do export à tabela (EMP-03), sem mudar regra.
8. Testes das lacunas 1, 3, 4, 5, 6, 7.

Maiores (dependem de decisão):
A. Base de data por conclusão e filtro de status padrão (EMP-01/02), idealmente via RPC `report_employees` no padrão `..117/..123` (resolve performance, BRT e paridade de uma vez). Exige testes de paridade com Visão geral/Comissões.
B. Rateio de múltiplos responsáveis (EMP-06).
C. Visão consolidada/ranking (tabela comparativa com venda, nº de OS, ticket médio, comissão paga/a pagar) como aba/seção no topo, com UTabs no topo da página e filtros por aba.
D. Comparação com período anterior e produtividade.
E. Colunas de vigência/pagamento da comissão (aguardar V5 e decisões D1/D11/D15).

## 9. Perguntas ao dono (não assumir regra)

1. Para Funcionários, a base de data deve ser a conclusão da OS, como Visão geral e Comissões? Ou manter a entrada?
2. Quais status contam por padrão? Só concluída/faturada/entregue (como Visão geral), ou também em andamento? Canceladas e orçamentos devem sumir do total?
3. OS com mais de um responsável: venda cheia para cada um (hoje) ou rateada? Em que proporção?
4. "Venda líquida" do funcionário deve descontar a comissão dele? (hoje não; na aba OS sim)
5. Quais métricas são prioritárias: ticket médio, ranking, comparação com período anterior, produtividade (OS concluídas, tempo de execução)?
6. O dono quer ver comissão paga x a pagar aqui, e por vigência (depende de D1/D11/D15 de Comissões)?
7. Funcionários desligados devem aparecer no picker?
8. Desconto e taxas da OS devem entrar na venda do funcionário? (verificar antes se `item.total_amount` já os considera)
9. O filtro "Parcial" de pagamento deve existir como status próprio?
10. Gestor sem `reports.commissions` mas com `reports.employees` pode ver comissão de colegas? (BL-04 decidiu manter e documentar; confirmar para esta tela.)
