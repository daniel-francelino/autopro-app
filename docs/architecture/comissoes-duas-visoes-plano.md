# Relatório de Comissões em duas visões: plano de arquitetura

- Data: 2026-11-21
- Autor: software-architect (somente leitura; nenhum código, teste, schema ou dado alterado; nenhuma migration aplicada)
- Legenda: **[V]** verificado no código nesta análise; **[H]** hipótese; **[D]** depende de decisão do usuário/financeiro.
- Não repete: `docs/engineering/comissoes-pendencias.md` (COM-1/COM-2 seguem lá), `docs/architecture/comissoes-decisoes-snapshot-notificacao-fuso.md`, `docs/engineering/comissoes-plano-implementacao.md`.

## 0. Decisão já tomada pelo usuário

- Visão 1 "Por pagamento" (padrão, `dateField=payment`): comissões geradas para pagamento; o que está pago e o que não está.
- Visão 2 "Por conclusão da OS" (`dateField=completion`): para quem lança, conferir o que falta lançar.
- Cards e filtros mudam por visão. Troca por abas `UTabs variant="link"`. Some o seletor "Filtrar por" e as bases `entry`/`generation`.

## 1. Arquitetura alvo

### 1.1 Recomendação: DOIS endpoints, UM parâmetro de URL `view`

| Peça | Decisão |
|---|---|
| URL | `view=payment` (padrão) \| `view=completion`, via `useReportQueryParam('view', 'payment')`, igual a `mode` em `profit.vue:74` [V]. |
| Abas | `UTabs v-model="view" variant="link"` no topo da página (acima dos filtros), com uma linha de descrição por aba, como `ProfitFilters.vue:73` [V]. |
| Endpoints | `GET /api/reports/commissions` (Visão 1, contrato atual, RPC `report_commissions`) e NOVO `GET /api/reports/commissions-by-completion` (Visão 2). |
| Página | `commissions.vue` vira casca: abas + `v-if="view==='payment'"` (conteúdo atual) + `<ReportsCommissionsCompletionView v-else />`. |
| Visão 2 | Componente autocontido novo, com composable, filtros, cards e tabela próprios. |

Por que dois endpoints (e não um com `view`): o Lucro já faz assim (`profit.vue:81` escolhe a URL pelo `mode`) [V]. As visões têm contratos diferentes (itens de `employee_financial_records` versus linhas calculadas OS×funcionário), motores diferentes (RPC SQL versus motor de planos em TS) e ações diferentes (pagar/excluir só existem para registros reais). Um endpoint único forçaria uniões de tipos e um `if (view)` dentro de um handler de 210 linhas que hoje é simples.

Trade-off aceito: duplica a casca de auth/parse de filtros (mitigável extraindo `parseCommissionFilters()` para `server/utils/`). O ganho é não arriscar a Visão 1, que já tem testes de caracterização e reconciliação.

Alternativa recusada: fazer tudo em RPC SQL. O direito de comissão vem do motor de planos (`resolveEffectiveCommissionRules`, `computeEmployeeEntitlements`, overrides por log de ajustes) em TS. Reescrevê-lo em SQL cria uma segunda fonte da regra de negócio, sem teste de paridade barato. Recusado.

### 1.2 Componentes

Alterar:
- `app/pages/app/reports/commissions.vue` (890 linhas): adicionar `view`, abas, remover `dateField` do estado e do body de exportação, passar `view` ao export. Manter o corpo da Visão 1 no lugar (diff mínimo); extrair para componente só em fase posterior, se desejado.
- `CommissionsFilters.vue`: remover o "Filtrar por"; manter Período (rótulo "Data do pagamento"), Funcionário, Status da comissão, Tipo; mover forma de pagamento da OS e status da OS para um bloco "Mais filtros" (secundário).
- `CommissionsStats.vue`: cards da Visão 1 (ver 4.1); remover `PAID_BASE_LABELS` e a ramificação por `dateField`.
- `useReportDateRange.ts`: o `dateField` deixa de ser exposto à tela de comissões. Cuidado: é compartilhado com outros relatórios [H: conferir consumidores antes de remover; o mais seguro é só não usá-lo em comissões].

Criar:
- `app/components/reports/commissions/CommissionsCompletionView.vue` (Visão 2: filtros, cards, tabela).
- `app/composables/useCommissionsCompletionReport.ts` (carrega o payload único; ver 2.2).
- `server/api/reports/commissions-by-completion.get.ts`.
- `server/utils/commission-unlaunched-list.ts` (construtor das linhas OS×funcionário; ver 2.2).
- `lib/utils/commission-view.ts` (tipo `CommissionView`, normalização do `view` com fallback `payment`).

Chaves de URL: Visão 2 usa chaves PRÓPRIAS para filtros que mudam de semântica (`cOsStatus`, `launchState`), porque `useReportQueryParam` persiste em localStorage (`autopro:report-params`) e um `orderStatus=open` salvo na Visão 1 contaminaria a Visão 2 [V: persistência em `useReportQueryParam.ts`]. Compartilhar `from`, `to`, `employees` entre abas é desejável.

## 2. Contrato de API

### 2.1 Visão 1: `GET /api/reports/commissions` (existente)

Mantém parâmetros e resposta atuais [V]. Mudanças:
- O front deixa de enviar `dateField` (o servidor já cai em `payment` por padrão [V: `normalizeCommissionDateField`]). Manter o parâmetro aceito no servidor até a Fase 6 (compatibilidade e testes).
- `summary.pendingCompleted` passa a ser a base dos cards (já existe, migration 123 [V]). Se [D2] decidir que a tabela também só lista pendentes de OS concluídas, ver 3.2.
- Sem campos novos obrigatórios. Cards da Visão 1 saem do `summary` atual: `paid/paidCount`, `pendingCompleted.{total,count,overdue}`, `employeeCountWithCommission`, `totalCommissions`.

### 2.2 Visão 2: `GET /api/reports/commissions-by-completion` (novo)

Parâmetros: `dateFrom`, `dateTo` (obrigatórios; sem eles, 400, para não varrer a organização), `employeeIds[]`, `orderStatus[]` (subconjunto de `completed|invoiced|delivered`; valores fora disso são descartados), `paymentStatusFilters[]`, `paymentMethods[]`, `launchState` (`launched|unlaunched|all`), `searchTerm`, `sortBy` (`order|employee|remaining|entitled|completion`), `sortOrder`.

Resposta:
```
data: {
  summary: {
    orders: number                 // OS concluídas no período (com ao menos um responsável com direito)
    ordersLaunched: number         // OS×func com lançado > 0
    ordersUnlaunched: number       // OS com restante > 0
    launchedTotal: number          // soma lançada (pago + pendente; cancelado fora)
    unlaunched: { total, orders, releasableNow, awaitingReceipt }   // mesma semântica de UnlaunchedBreakdown.completed
  }
  items: Array<{ orderId, orderNumber, orderStatus, orderPaymentStatus, paymentMethod, completionDate,
                 employeeId, employeeName, entitled, launched, remaining, releasableNow,
                 releaseMode: 'full'|'proportional'|null, state: 'launched'|'partial'|'unlaunched' }>
  truncated: boolean
  employees: [{ value, label }]
}
```

De onde vem:
1. `loadCommissionBase(supabase, org, from, to, orderStatuses)` já existe e aceita filtro de status da OS [V: `report-overview-commissions.ts:205`]. Para a Visão 2, passar sempre só os status concluídos, o que dá `orderIds`, `launched` (por OS|funcionário) e `orderStates`. Sem migration.
2. `fetchCommissionOrdersByIds` (lotes de 50 [V]) e `computeUnlaunchedCommissions`.
3. Refatorar `computeUnlaunchedCommissions` de forma ADITIVA: hoje ele só soma por OS (`orderRemaining`, `orderReleasable` dentro do laço [V:165-172]). Extrair o miolo para uma função que também devolve `rows[]` (OS, funcionário, direito, lançado, restante, liberável). A função atual passa a ser um fold sobre essas linhas, com resultado idêntico. É a única forma de a lista e o card "Sem comissão lançada" não divergirem da Visão Geral.
4. Linhas "lançadas": o laço atual só considera funcionários com direito (`entitlements`). Para o card "Com comissão lançada" e a coluna "Lançado", iterar a UNIÃO de direitos e `launched` keys. Funcionário com lançamento mas sem direito calculado (regra removida, funcionário inativo) vira linha com `entitled=0` e destaque "sem direito calculado" [H: o motor ignora funcionários inativos via `activeEmployeeIds`; confirmar na implementação].

Filtros em memória após o cálculo (funcionário, pagamento da OS, forma de pagamento, situação, busca): `paymentStatus`/`payment_method` exigem as colunas na consulta de OS (`ORDER_COLUMNS` hoje não as traz [V]); acrescentar `payment_status, payment_method, number`.

Paginação/ordenação: em TS, sobre o conjunto completo, com resposta ÚNICA (sem infinite scroll no servidor) e teto de linhas (proposta: 1000, com `truncated=true` e aviso na tela pedindo para estreitar o período). Justificativa: o custo está no cálculo do motor, não no fatiamento; paginar no servidor recalcularia tudo a cada página. A tabela pagina no cliente. Totais do `summary` são sempre sobre o conjunto completo, nunca sobre o truncado.

Custo/performance [H, sem medição]: hoje o card "A lançar" já executa esse caminho em cada GET da Visão 1 em `payment`/`completion` (`commissions.get.ts:155-180` [V]). O custo é O(OS do período): 1 RPC + ceil(N/50) consultas de OS + regras por mês de entrada + planos de override em cache. Para um mês típico é aceitável; é preciso MEDIR com um período de 3 meses em volume realista antes de liberar. Efeito colateral positivo: na Visão 1 o cálculo de "a lançar" deixa de ser necessário (os cards novos não o usam), o que REDUZ o custo da Visão 1. Isso permite remover o bloco `unlaunched` de `commissions.get.ts` na Fase 6.

SQL ou TS: TS (ver 1.1). Sem RPC nova para a lista. A única SQL envolvida (`report_commission_base`) já existe.

Segurança: reusar `requireOrgPermission(..., 'reports.commissions')`, `resolveOrganizationId`; todas as consultas já filtram `organization_id`. Sem cache entre requisições (evita vazamento entre tenants).

## 3. Banco de dados

### 3.1 Migration 123 (criada, não aplicada em nenhum banco)

Recomendação: MANTER como está (aditiva, só `CREATE OR REPLACE` com a mesma assinatura, rollback `.down.sql` existente [V]) e aplicá-la antes da Fase 1 ir para produção. Não editar nem estender. O front já tem fallback quando `pendingCompleted` vem nulo (`CommissionsStats.vue:82-87` [V]); sem a 123 o card "Pendentes" mostra todos os pendentes e a Visão 1 fica incorreta para a decisão do usuário. Por isso a 123 é pré-requisito de release da Fase 1, não de desenvolvimento.

Observação [V]: a 123 repete o corpo inteiro da função da 121 com acréscimos; toda nova mudança em `report_commissions` deve partir do corpo da 123 (a última), nunca da 121.

### 3.2 Migration 124 (só se [D2] for "sim")

Necessária apenas se a decisão for que a TABELA e o TOTAL da Visão 1 também excluam pendentes de OS não concluídas. Hoje a tabela lista todos os pendentes e só o card usa o recorte [V], o que gera divergência visível (card diz X, tabela soma Y).

Cuidado crítico: NÃO adicionar parâmetro à função com `CREATE OR REPLACE`. Mudar a assinatura cria uma SOBRECARGA; como as duas têm `DEFAULT`, o PostgREST/`supabase.rpc` com argumentos nomeados fica ambíguo ("could not choose the best candidate function") [H, comportamento conhecido do PostgREST]. A 124 deve: (a) `DROP FUNCTION` da assinatura antiga e criar a nova, ou (b) não mudar a assinatura e fixar a regra dentro de `filtered` (`AND (norm_status <> 'pending' OR is_commission = false OR o_status IN (...))`). Recomendo (b), porque a Visão 1 é a única consumidora após a Fase 6.

Rollback: `supabase/rollbacks/20240101000124_*.down.sql` recriando o corpo da 123.

### 3.3 Fases sem migration

Fases 1, 3, 4 e 5 não exigem migration nova (a 123 já cobre os cards da Visão 1; a Visão 2 usa `report_commission_base` da 121). Fase 6 (limpeza das bases `entry`/`generation`) PODE ser feita sem migration (a RPC aceita e ignora `p_date_field` desconhecido? NÃO: `ELSE` cai em `completion`) e ganha com uma 125 que remove os ramos mortos; é opcional.

## 4. Regras de negócio por visão

### 4.1 Visão 1: "Por pagamento"

Base de data = `payment_date` convertido para dia BRT (`pay_day`) para pagos [V: 123 linha 56]. Pendentes não têm `payment_date`; ver [D1].

| Card | Fórmula | Fonte [V] | Status |
|---|---|---|---|
| Pagas no período | SUM(amount) de comissões (sem bônus) `status=paid` com `pay_day` no período; contagem = `paidCount` | `summary.paid` | Implementação |
| Pendentes (a pagar) | SUM(amount) de comissões `pending` de OS concluídas/faturadas/entregues | `summary.pendingCompleted.total` | Implementação; janela de data = [D1] |
| Pendentes há +45 dias | mesmo conjunto com `reference_date` há mais de 45 dias (BRT) | `pendingCompleted.overdue` | Implementação; base "reference_date" = [D5] |
| Funcionários / média | média = `totalCommissions / employeeCountWithCommission` | `summary` | Implementação |

Observação [V]: "+45 dias" usa `reference_date` do registro (geração da comissão), não a conclusão da OS nem o pagamento. O usuário disse "pendentes há +45 dias": confirmar se a idade conta da geração (hoje) ou da conclusão da OS.

Colunas: Funcionário, OS (+ status da OS), Valor, Status, Data do pagamento (`payment_date`, "—" se pendente). A coluna "Referência" some do destaque (não há mais base `generation`). Bônus: aparece na tabela (filtro Tipo), fora dos cards e do gráfico [V: `is_commission`].

Filtros: Período, Funcionário, Status da comissão (Paga/Pendente/Cancelada), Tipo, e secundários Status da OS e Pagamento/forma de pagamento da OS. Lembrar [V] que "forma de pagamento" filtra `service_orders.payment_method`, NÃO o pagamento ao funcionário; rotular "Forma de pagamento da OS".

### 4.2 Visão 2: "Por conclusão da OS"

Base de data = `COALESCE(completion_date, entry_date)` da OS concluída [V: `report_commission_base` linha 240-243]. Só status `completed|invoiced|delivered`.

| Card | Fórmula | Status |
|---|---|---|
| OS concluídas no período | contagem de OS (com responsáveis) na base | Implementação |
| Com comissão lançada | contagem de OS×func com `launched > 0` e soma `launched` | Implementação |
| Sem comissão lançada | contagem de OS com `remaining > 0` e soma do restante ("valor estimado") | Implementação; mesma função da Visão Geral |
| Total lançado | soma de `launched` (pago + pendente, cancelado fora) | Implementação |

Coluna "Valor estimado" = `max(0, direito - lançado)`, com o direito calculado pelas regras vigentes no MÊS DE ENTRADA da OS [V: `monthOf` usa `entry_date`]. É estimativa: o valor muda se a OS ou o plano mudar. Subdetalhe "liberável agora / aguardando recebimento" reaproveita `commissionReleaseRatio` (modos `full`/`proportional`) apenas para EXIBIR; esta tela não decide nem altera a regra de liberação (COM-1/COM-2 seguem com o financeiro).

Filtros: Período (conclusão), Funcionário, Status da OS (Concluída/Faturada/Entregue), Pagamento da OS, Situação da comissão (Lançada/Parcial/Não lançada). Sem bônus, sem status de comissão paga/pendente (isso é da Visão 1).

Ação por linha: link para a OS (onde a comissão é lançada/recalculada). Não criar ação de "lançar" aqui sem pedido explícito.

### 4.3 Perguntas abertas (decisão do usuário)

- [D1] Pendente sem `payment_date` na Visão 1. Opção A (hoje): entra pelo período da conclusão da OS. Opção B: "Pendentes" é um retrato atual (todas as pendentes de OS concluídas, qualquer período) enquanto "Pagas no período" respeita o período. A B é a mais natural para "o que ainda devo pagar" e para o card "+45 dias", mas mistura cards com e sem janela de data e exige rótulo explícito. Recomendo B; a Fase 1 mantém A (sem mudança de regra) até a decisão.
- [D2] A tabela e o total da Visão 1 devem excluir pendentes de OS não concluídas, como o card? (define a migration 124).
- [D3] "Pagas no período" quando o pagamento é em lote: [V] o lote grava `payment_date` pela estratégia `today` ou `reference_date` (`BulkDateStrategy`), isto é, a data pode ser retroativa. A visão mostra a data REGISTRADA do pagamento, não o dia do clique. Confirmar que é isso o esperado e, se o financeiro quiser o dia do clique, é outra coluna (não existe hoje) [H].
- [D4] Bônus: fica só na tabela e fora dos cards (regra atual)? Com Tipo=Bônus os cards zeram e a tabela lista; aceitar, ou somar bônus em card próprio?
- [D5] A idade "+45 dias" conta de `reference_date` (hoje) ou da conclusão da OS?
- [D6] Comissão proporcional versus `full` na Visão 2: o "valor estimado" deve mostrar o restante total (proposto) ou só o liberável agora? Exibir ambos evita decidir, mas o card principal precisa de um número.
- [D7] Consistência com "Custo bruto" da Visão Geral: a Visão Geral inclui "a lançar" de OS em andamento (`unlaunchedInProgress`) e a Visão 2 só OS concluídas; os totais só batem com `unlaunchedCompleted`. Aceitar e rotular? [V: a Visão Geral já separa `unlaunchedCompleted` de `unlaunchedInProgress`]
- [D8] OS concluída SEM nenhum responsável cadastrado: aparece (como "sem responsável") ou fica de fora? Hoje não gera linha [V: iteração por `entitlements`].
- [D9] Deve o corte de teto (1000 linhas) ser aceito, ou prefere paginação no servidor com custo maior?

## 5. Exportação (CSV/PDF)

Estado [V]: `export-commissions.post.ts` baixa TODAS as linhas de `employee_financial_records`, `service_orders` e `employees` da organização e filtra em TS com `matchesCommissionDateField`; a tela usa a RPC. Divergências já conhecidas no próprio código: bônus sem OS é excluído só na exportação (linha 115), `sortBy=order` não é aceito (linha 76), e o filtro de data é uma segunda implementação. Custo: lê a organização inteira a cada exportação.

Recomendação:
1. Body ganha `view`. Sem `view`, assume `payment`.
2. Visão 1: a exportação chama a MESMA RPC `report_commissions` em páginas (500 por vez, até esgotar) e formata. Elimina a segunda implementação e a leitura total. Mudança de comportamento visível: bônus sem OS passa a sair no arquivo (como na tela). Aprovar antes ([H: pode haver teste que fixa a exclusão atual]).
3. Visão 2: a exportação chama o mesmo `server/utils/commission-unlaunched-list.ts` do GET, sem o teto de 1000 (limite maior, p.ex. 5000, com aviso no arquivo).
4. Rótulo do cabeçalho do arquivo: "Visão: Por pagamento" / "Por conclusão da OS" (remove `dateFieldLabel` de 4 valores).
5. Se a Fase de exportação não couber junto da Fase 1, a exportação da Visão 1 continua como está (a base `payment` já bate com a tela [V: teste DF-11/CA-6]) e a aba 2 esconde o botão de exportar até a fase própria. Nunca exportar a Visão 2 com os dados da Visão 1.

Rota de exportação por funcionário (`employees/[id]/export-commissions.post.ts`) está FORA do escopo.

## 6. Impacto em testes

Hoje [V informado]: 6 testes de `tests/fast/reports/commissions-report-datefield.test.ts` já falham (estáticos, sobre o seletor "Filtrar por" e textos). O arquivo cobre 4 bases (DF-01..DF-13) que deixam de existir na UI.

| Teste | Ação |
|---|---|
| `commissions-report-datefield.test.ts` | Reescrever: manter DF-03/04/05, CA-3/CA-5/CA-6 e P6-F1 para `payment` (camada servidor); remover os estáticos do seletor; mover cenários de `entry`/`generation` para a Fase 6 (apagar junto com o código). Reescrever também o cabeçalho do arquivo, hoje histórico e contraditório. |
| `commissions-overview-reconciliation.test.ts`, `reports-overview-commissions.test.ts` | Não devem quebrar nas Fases 1 a 3. Na Fase 4, ao refatorar `computeUnlaunchedCommissions`, são a rede de segurança: devem passar SEM alteração. |
| `tests/support/report-commissions-reference.ts` | Espelho em TS da RPC usado pelo fake. Qualquer mudança de SQL (migration 124) exige mudar o espelho junto. |
| `tests/fast/commissions/pr0-characterization.test.ts` | Revisar só se a Fase 1 mexer em contrato da Visão 1. |
| `commissions-report-us12.test.ts` | Verificar (usa o endpoint da Visão 1) [H: sem alteração]. |

Novos testes, camada mais barata primeiro:
1. Unit (`tests/fast`): `computeUnlaunchedRows` com casos de tabela: lançado total, parcial, nenhum, funcionário só com lançamento, OS sem responsável, `full` versus `proportional`; INVARIANTE: soma das linhas == resultado de `computeUnlaunchedCommissions` (paridade com a Visão Geral).
2. Handler (L2, fake): `commissions-by-completion.get.ts` com filtros, 400 sem período, isolamento de organização (OS de outra org ausente), teto/`truncated`.
3. Estático: abas `view`, ausência de "Filtrar por", cards por visão; `view` inválido cai em `payment`.
4. Exportação: com `view=payment` e `view=completion`, as linhas do arquivo igualam `items` do GET com os mesmos filtros (teste de paridade).
5. SQL que o fake não executa: o fake usa o espelho TS, não o SQL [V]. Cobrir com `tests/db/report-commissions.sql.test.ts` no padrão de `tests/db/audit-logs.sql.test.ts` (Postgres local via docker, pulado sem `AUDIT_PG_URL`), semeando um caso por card da Visão 1 e comparando com o espelho TS (paridade SQL×TS). Obrigatório antes de aplicar a 123/124 em produção; é manual (`pnpm exec vitest run --project db`).

## 7. Plano de entrega

| Fase | Escopo | Arquivos | Migration | Aceite | Riscos | Rollback |
|---|---|---|---|---|---|---|
| 0 | Pré-requisitos: aplicar a 123 em banco local, rodar teste de paridade SQL×TS; fechar [D1] [D2] [D5] | `supabase/migrations/...123`, novo `tests/db/report-commissions.sql.test.ts` | 123 (existente) | 123 aplica e reverte limpa; paridade verde | 123 nunca executada em banco real [V] | `.down.sql` da 123 |
| 1 | Abas + Visão 1 (cards e filtros novos, sem "Filtrar por", `dateField` fixo `payment`); Visão 2 é aba com aviso "em breve" ou escondida por flag | `commissions.vue`, `CommissionsFilters.vue`, `CommissionsStats.vue`, `lib/utils/commission-view.ts`, reescrita de `commissions-report-datefield.test.ts` | Nenhuma nova (123 em produção antes do release) | `view` na URL; padrão `payment`; cards = fórmulas de 4.1; os 6 testes quebrados resolvidos | Regra de [D1] ainda em A; tabela × card divergem até [D2] | Reverter commit; sem dado alterado |
| 2 | Decisão [D2]: alinhar tabela/total da Visão 1 | migration 124 (opção b), espelho TS de referência, testes | 124 + rollback | soma da tabela == card Pendentes | Sobrecarga de função se mudar assinatura (3.2) | `.down.sql` da 124 |
| 3 | Exportação da Visão 1 via RPC paginada e `view` no body | `export-commissions.post.ts`, `commissions.vue` | Nenhuma | Arquivo == tela (teste de paridade); bônus sem OS decidido | Mudança de comportamento do bônus | Reverter commit |
| 4 | Backend da Visão 2: refator aditivo + endpoint | `report-overview-commissions.ts`, `commission-unlaunched-list.ts`, `commissions-by-completion.get.ts`, colunas extras em `ORDER_COLUMNS` | Nenhuma | Paridade com `computeUnlaunchedCommissions`; testes de reconciliação passam inalterados; medição de custo em 3 meses | Custo [H]; refator do motor compartilhado com a Visão Geral | Reverter commit (refator é aditivo) |
| 5 | UI da Visão 2 + exportação da Visão 2 | `CommissionsCompletionView.vue`, `useCommissionsCompletionReport.ts`, export | Nenhuma | Cards e linhas conforme 4.2; teto com aviso; export == tela | Chaves de URL contaminadas (usar chaves próprias) | Esconder a aba por flag; reverter commit |
| 6 | Limpeza (opcional): remover `entry`/`generation`/`completion` de `commission-date-filter.ts`, do espelho, da RPC e do bloco `unlaunched` de `commissions.get.ts` | `commission-date-filter.ts`, `commissions.get.ts`, `report-commissions-reference.ts`, testes | 125 opcional + rollback | Sem código morto; suíte verde | Remover o que algum outro consumidor use [H: conferir `grep dateField`] | `.down.sql` da 125 |

Podem ser feitas sem migration: Fases 1, 3, 4, 5 (a 123 é pré-requisito de RELEASE da Fase 1, não de desenvolvimento).

## 8. Riscos e hipóteses

Verificado [V]:
- Padrão de abas do Lucro: `ProfitFilters.vue:73` e `profit.vue:74,81`.
- A tabela lista só `employee_financial_records`; "a lançar" é só total calculado em TS (`commissions.get.ts:155-180`).
- A 123 mantém `pending` com todos os pendentes e acrescenta `pendingCompleted`; o front tem fallback.
- A exportação reimplementa o filtro em TS e lê a organização inteira.
- O fake de banco usa um espelho em TS da RPC, não o SQL.
- `useReportQueryParam` persiste em localStorage (risco de contaminação entre abas).
- Lote de pagamento aceita data retroativa (`reference_date`).

Hipóteses [H]:
- [H1] Custo do cálculo da Visão 2 aceitável para 1 a 3 meses; falta medir.
- [H2] Sobrecarga de função no PostgREST quebra `rpc` ao mudar a assinatura.
- [H3] Funcionários inativos/sem regra geram lançado sem direito; comportamento a confirmar no código do motor.
- [H4] Algum teste fixa a exclusão do bônus sem OS na exportação.
- [H5] `dateField` de `useReportDateRange` é usado por outros relatórios.
- [H6] O teto de 1000 linhas cobre o uso real.

### Veredito

GO para a Fase 1, com condições:
1. Aplicar a 123 num banco local e passar o teste de paridade SQL×TS antes de qualquer release (Fase 0).
2. Manter a regra A de [D1] na Fase 1 (sem mudança de regra de negócio) e registrar [D1] [D2] [D5] como pendentes.
3. Aba "Por conclusão da OS" não é exposta ao usuário final até a Fase 5 (aviso ou flag).
4. Não editar a 121/123; qualquer SQL novo parte do corpo da 123 em migration nova.

NO-GO para a Fase 4 antes de medir o custo (H1) e de decidir [D6] [D8] [D9].

## 9. Registro de decisões (2026-11-22)

### [D2] Tabela/total da Visão 1 excluem pendentes de OS não concluídas? (bloqueia a Fase 2)

- Pergunta feita ao usuário: o card "Pendentes a pagar" conta só pendentes de OS concluídas/faturadas/entregues, mas a tabela lista todos os pendentes. A tabela e o total devem excluir os pendentes de OS não concluídas?
- Resposta literal do usuário: "Conta pela vigência da COMISSÃO".
- Interpretação: **[H] ambígua, NÃO fecha o D2.** Parece tratar do critério de data/idade (D5, e parcialmente D1: a contagem de pendentes e do "+45 dias" deve usar a vigência da comissão, `due_date ?? reference_date`, como a Fase 1 já faz), e não responde se OS não concluídas saem da tabela.
- Efeito: D5 tende a ficar resolvido como "vigência da comissão" (confirmar). D2 segue **PENDENTE**; Fase 2 (migration nova alterando a RPC) segue bloqueada. Nada de regra de negócio foi alterado com base nesta resposta.
- Pergunta de esclarecimento a fazer: "Pendentes a pagar" deve (a) contar todas as comissões pendentes pela vigência, inclusive de OS abertas, alinhando o card à tabela; ou (b) contar só OS concluídas e a tabela também?

### [D2] FECHADO (2026-11-22) — resposta do usuário: "Depende da view"

- **Visão 1 (Por pagamento):** "Pendentes a pagar" = TODOS os pendentes pela vigência da comissão (`due_date ?? reference_date`), inclusive de OS abertas. Card alinhado à tabela. Também fecha D5: idade "+45 dias" conta pela vigência.
- **Visão 2 (Por conclusão da OS):** o recorte é pela OS concluída (já é o desenho de 4.2).
- Consequência: **Fase 2 (migration 124 do plano) DESCARTADA.** `summary.pendingCompleted` deixa de ser usado pelo front; fica na RPC sem consumidor (remoção opcional na Fase 6).
- Implementado: `CommissionsStats.vue` usa `totalPending/pendingCount/pendingOverdue`; teste ajustado.

### [D1] FECHADO (2026-11-22) — Visão 1 filtra TUDO pela vigência

- Pedido do usuário: "na view 'por pagamento' deve exibir somente as comissões pelo período de vigência; hoje está exibindo por OS concluída".
- Decisão: Visão 1 usa `dateField=due` (vigência efetiva `COALESCE(due_date, reference_date)`) para pagas e pendentes (tela e exportação). A base `payment` (pagas por `payment_date`, pendentes pela conclusão da OS) deixa de ser usada pela UI. "Pagas no período" = pagas cuja vigência cai no período.
- Rótulo do filtro: "Vigência da comissão". Servidor mantém default `payment` (compatibilidade/testes); a tela envia `due` explicitamente. Sem migration (a 127 já suporta `due`).
- Atenção: supersede o texto 4.1 (base `pay_day`) e a fórmula de "Pagas no período" original.
