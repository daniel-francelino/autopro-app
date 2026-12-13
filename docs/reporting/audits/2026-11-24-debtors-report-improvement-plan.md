# Plano de melhorias: relatório de Devedores (cards de resumo, tabela e filtros)

Data: 2026-11-24. Status: proposta. Método: leitura estática (nada executado). Escopo aprovado: (1) cards de resumo, (2) tabela e filtros. Fora de escopo: ações de cobrança, auditoria das regras de cálculo. **Nenhum valor muda**: totais, filtros e regras da API ficam como estão. IDs: prefixo `DEB-`. FATO = verificado no arquivo citado; HIPÓTESE = depende de execução.

Referência de padrão: `app/components/reports/costs/CostsSummary.vue` (seções, `UPopover` hover/clique, hint), `CostsFilters.vue`, `app/pages/app/reports/costs.vue`.

## 1. Estado atual (evidência)

Tela `app/pages/app/reports/debtors.vue`; componentes `app/components/reports/debtors/{DebtorsSummary,DebtorsFilters,SelectionSummaryPopover,DebtorsDetailSlideover}.vue`; API `server/api/reports/debtors.get.ts`.

- Permissão: `definePageMeta` com `ActionCode.REPORTS_DEBTORS` (`debtors.vue:73-77`); API `requireOrgPermission('reports.debtors')` + `enforceReportAccess(..., 'debtors')` (`debtors.get.ts:86,89`).
- Dados: a API carrega integralmente OS, parcelas, clientes e recebimentos e agrega em JS (`:110-133`). Totais são calculados sobre TODOS os devedores filtrados (não só a página) (`:367-380`); paginação só da lista (`:382-383`). Cliente: `overdue` = parcelas com vencimento < hoje (BRT); status do cliente = pior item (`:286`).
- Resposta hoje: `totals {total, overdue, current, cancelled}`, `counts {clients, orders}`, `items[]` (cliente: `overdueAmount/currentAmount/cancelledAmount`, `daysOverdue`, `earliestDue`, `pendingItems[]`), `orderItems[]`, `filters.availableClients`, `pagination`, `sort` (`:385-397`).
- **Cards** (`DebtorsSummary.vue:19-47`): 3 cards fixos (Total a receber, Em atraso, Em dia), grid `grid-cols-2 sm:grid-cols-3`, sem hint/popover, sem contagem. `totals.cancelled` é devolvido pela API mas NÃO é exibido (`DebtorsTotals` em `debtors.vue:45-49` nem tem o campo). `counts` é recebido pelo componente mas não usado (`DebtorsSummary.vue:8-11`). Cores via classes `text-error`/`bg-error/10` montadas por string (aceitável, mas diferente do padrão Costs).
- **Filtros** (`DebtorsFilters.vue`): Período (`UiDateRangePicker`), Clientes, Status da pendência, Forma de pagamento, Status da OS (`UiTagFilter`). Linha 91 usa `space-y-3 grid`, linha 108 tem `<div />` vazio como espaçador. Não há botão "Limpar filtros" nem indicação de filtros ativos. Opção `estimate` em Status da OS (`:56`) nunca retorna dado, pois a API exclui `estimate` (`debtors.get.ts:196,229`) (FATO; confirmar com produto antes de remover). Período filtra por **vencimento** (`getEligibleDueInfo`, `:157-166`), mas o rótulo é só "Período".
- **Tabela** (`debtors.vue:316-432`, `AppDataTableInfinite`): colunas Cliente, Itens, Vencimento, Total devido, Status (+ "N dia(s)"), ação olho. Seleção com resumo (`SelectionSummaryPopover`). Alternância Cliente/OS por 2 botões só com ícone (`:345-364`): sem `aria-label` (o `UTooltip` não nomeia o botão) e alvo `size` padrão. Botão do olho `size="xs"` sem `aria-label` (`:424-430`). Coluna "Itens" mostra só contagem. Ordenação: `daysOverdue` e `status_col` existem no mapa (`:132-139`), mas `daysOverdue` não tem coluna; ordenar por "Status" usa a chave `status_col`→`status` (alfabético: "current" < "overdue", não por gravidade). Valor em atraso por linha existe na API (`overdueAmount`) e não é mostrado.
- **Defeito de encoding**: `formatPhone` retorna `'â€”'` quando não há telefone (`debtors.vue:236`) (FATO, mojibake). Hoje é inalcançável na prática (célula só chama se há telefone), mas é defeito.
- **Estados**: vazio e carregando vêm do `AppDataTableInfinite` (`:322,330-332`). **Não há estado de erro**: `useAsyncData` devolve `error`, mas a página não o usa (`:154`); 400 de período inválido (BL-23) ou 500 aparecem como "Nenhum devedor encontrado" (HIPÓTESE forte: `data` fica nulo). O vazio diz "Ótimo! Não há pendências" mesmo quando há filtros que escondem tudo.
- **Mobile** (HIPÓTESE, validar em 360 px): tabela de 6-7 colunas dentro de `overflow-auto` (`AppDataTableInfinite.vue:434,468`), rolagem horizontal dentro do card; página em si sem scroll horizontal esperado.
- `formatCurrency`/`getInitials` duplicados entre página, Summary e Filters.

## 2. Problemas (ranqueados)

| ID | Sev | Problema | Guia |
|---|---|---|---|
| DEB-01 | Alta | Sem estado de erro; falha parece "sem devedores" | UX: error feedback / empty vs error |
| DEB-02 | Alta | Botões só com ícone (Cliente/OS, olho) sem nome acessível; alvo pequeno | a11y: labels em todo controle; alvo 44 px |
| DEB-03 | Média | Cards sem hint/detalhe, `cancelled` e contagens (`counts`) não exibidos, ao contrário dos demais relatórios | padrão Costs/Comissões |
| DEB-04 | Média | Cards não dizem a base de cálculo (por parcela, vencimento no período, hoje em BRT) | consistência de rótulos |
| DEB-05 | Média | Sem faixas de atraso nem maior devedor (decisão de cobrança depende disso) | produto (opcional, ver §4) |
| DEB-06 | Média | Filtros sem "Limpar", sem contador de ativos; "Período" ambíguo (é vencimento) | filtros em tela densa |
| DEB-07 | Média | Tabela mostra atraso só como texto; sem valor vencido por linha; ordenação por "Status" alfabética | tabela operacional |
| DEB-08 | Baixa | Mojibake `'â€”'` (`debtors.vue:236`) | defeito |
| DEB-09 | Baixa | Layout do filtro (`space-y-3 grid`, `<div />` espaçador); helpers duplicados | manutenção |
| DEB-10 | Baixa | Opção "Orçamento" em Status da OS sempre vazia | confirmar com produto |

Bloqueiam merge: DEB-01, DEB-02. O restante é melhoria.

## 3. Layout alvo

### 3.1 Cards de resumo (`DebtorsSummary.vue`)

Padrão Costs: `section` com título `h2` (`text-xs uppercase`), grade `grid-cols-2 gap-3 lg:grid-cols-4`, cada card dentro de `UPopover` (`mode` hover/clique via `useMediaQuery('(hover: hover)')`, `tabindex="0"`), valor, rótulo, sub (contagem) e hint. Em 360 px: 2 colunas (valor `text-base`, sub com `line-clamp-2`). Seção única "Pendências a receber" (e opcional segunda "Faixas de atraso", §3.1.2).

#### 3.1.1 Cards (sem mudança de API)

| Card | Valor | Sub | Hint (pt-BR) |
|---|---|---|---|
| Total a receber | `totals.total` | `{counts.clients} clientes · {counts.orders} OS` | "Soma de tudo que está pendente nas parcelas e nas OS sem parcela, dentro do período de vencimento e dos filtros. Parcelas parcialmente pagas contam só o que falta. Igual a Em atraso + Em dia." |
| Em atraso | `totals.overdue` | `{pct}% do total` (overdue/total, 0 se total 0) | "Parcelas com vencimento anterior a hoje. A classificação é por parcela, não pelo pior item do cliente." |
| Em dia | `totals.current` | `{pct}% do total` | "Parcelas que vencem hoje ou depois." |
| Cancelado (informativo) | `totals.cancelled` | "fora do total" | "Parcelas canceladas dentro dos mesmos filtros. É informativo: não entra em Total a receber, Em atraso nem Em dia." |

- Popover do Total: detalhe `Em atraso` / `Em dia` / soma (mesmo padrão `details` de Costs).
- Cor: manter semântica (primary, error, success, neutral/muted para cancelado); usar `UIcon` + classes semânticas como em Costs, sem hex.
- Card "Cancelado": ocultar se `0`? Decisão do usuário (Q3).
- Estado de carregamento: `USkeleton` nos valores enquanto `status==='pending' && page===1` (prop `loading`); hoje os valores mostram R$ 0,00 durante o carregamento (HIPÓTESE: `totals` vazio => 0).

#### 3.1.2 Cards que exigem API aditiva (opcionais, Q1)

Campo novo `summary` em `debtorsReport` (aditivo; `totals`/`counts` intactos):

```
summary: {
  overdueByAge: { d1_30, d31_60, d61_90, d90plus }: { amount, count }   // por PARCELA, bucket de item.daysOverdue
  topDebtor: { clientId, clientName, totalOwed } | null                 // maior totalOwed entre debtors filtrados
  itemsCount: { overdue, current }                                      // nº de parcelas/itens pendentes
  oldestOverdueDays: number                                             // max daysOverdue
}
```

- Cálculo: no mesmo ponto de `sumByStatus` (`debtors.get.ts:368-380`), sobre os mesmos `debtors.flatMap(d => d.pendingItems)`, com `roundMoney`. Invariante: soma das faixas === `totals.overdue`. `topDebtor`: respeita `clientIds`/busca/filtros (já é o array `debtors` pós-filtro). Faixas: dia 1-30, 31-60, 61-90, 91+ (`item.daysOverdue` já existe em `PendingItem`).
- Cards: "Maior devedor" (nome + valor, sub "x% do total"), "Mais antigo em atraso" (`N dias`), e 4 faixas num popover do card Em atraso (ou segunda seção "Atraso por faixa" com 4 cards). Se não aprovado, entregar só §3.1.1.

### 3.2 Filtros (`DebtorsFilters.vue`)

- Manter os 5 filtros e o `UiTagFilter`; reorganizar grade: `grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3` (Período, Clientes, Status da pendência, Forma de pagamento, Status da OS), removendo `<div />` e o `space-y-3` redundante.
- Renomear rótulo "Período" para "Vencimento no período" (mantém o valor; só esclarece). Ver Q4.
- Cabeçalho do card: "Filtros" + `UBadge` com número de filtros ativos (exclui período default) + `UButton` "Limpar filtros" (`variant="ghost"`, `color="neutral"`, `icon="i-lucide-x"`), visível só com filtros ativos; limpa `clientIds`, `statusFilters`, `paymentMethodFilters`, `orderStatusFilters` (período volta ao padrão? Q5). Também reseta a busca? Q5.
- `label` associado a cada controle: trocar `<p>` por `<label for>`/`UFormField` onde o componente aceitar `id`; no `UiTagFilter` garantir `aria-label` (verificar o componente).
- Remover `getInitials` duplicado (extrair para `app/utils/report-debtors.ts` ou util já existente).
- Mobile: colapsar filtros em `UCollapsible` em < `sm`, aberto por padrão no desktop (opcional, só se Costs/Comissões fizerem igual; conferir `CostsFilters.vue`).

### 3.3 Tabela (`debtors.vue`)

- **Colunas (visão cliente)**: Cliente (nome + telefone/e-mail) | Itens | Vencimento (mais antigo) | Em atraso (`overdueAmount`, texto `text-error` quando > 0, senão `—`) | Total devido | Status (+ dias). Visão OS: igual com OS no início. `overdueAmount`/`currentAmount` já vêm nas duas visões (`:287-288,353-354`): **sem mudança de API**. Ocultar "Em atraso" em < `md` (o valor aparece no detalhe e no popover de seleção) para manter 360 px legível.
- **Status**: badge + "N dia(s)" mantidos; singular "1 dia" / "N dias" (hoje "1 dia(s)").
- **Ordenação**: `Em atraso` ordenável exige novo `sortBy` na API (aditivo: aceitar `overdue_amount`, hoje valor desconhecido cai em `earliest_due`, `:94`). Ordenar por "Status" por gravidade (overdue primeiro) = ajuste no comparador, não muda valores; ambos opcionais (Q2). Padrão atual `earliestDue asc` (mais antigo primeiro) é bom; manter (nota: API `sortOrder` default `desc`, a página sempre envia).
- **Alternância Cliente/OS**: trocar os 2 botões de ícone por `UTabs` ou `UFieldGroup`/botões com texto curto ("Clientes (n)" / "OS (n)"), `aria-pressed`/`role="tablist"` conforme o componente, alvo >= 44 px no toque (`size="md"`, wrapper `min-h-11` em mobile). Contagem sai do tooltip e fica no rótulo.
- **Ação do olho**: `aria-label="Ver detalhes de {cliente/OS}"`, `size="sm"`, `min-h-11 min-w-11` em toque; linha inteira clicável (`@select`) se `AppDataTableInfinite` suportar, mantendo o botão como alternativa por teclado.
- **Estados**:
  - Carregando: `loading` atual do componente; adicionar skeleton nos cards.
  - Erro (DEB-01): usar `error` de `useAsyncData`; mostrar `UAlert` `color="error"` "Não foi possível carregar o relatório de devedores." + botão "Tentar novamente" (`refresh()`), e NÃO renderizar o vazio. Mensagem específica para 400 de período ("Período inválido: a data inicial não pode ser maior que a final").
  - Vazio sem filtros: "Nenhum devedor encontrado. Não há pendências em aberto." Vazio com filtros ativos: "Nenhuma pendência para os filtros selecionados." + botão "Limpar filtros" (hoje o texto "Ótimo!" aparece nos dois casos).
  - Carregar mais: manter `loadMore` infinito.
- Corrigir mojibake (`'—'`) e mover `formatCurrency`/`formatDate`/`formatPhone` para util compartilhado se já existir equivalente (verificar `app/utils` antes; não criar duplicata).

## 4. Mudanças de API (todas aditivas, nenhuma altera valores existentes)

| # | Mudança | Necessária para | Obrigatória? |
|---|---|---|---|
| A1 | `debtorsReport.summary` (§3.1.2): faixas de atraso, maior devedor, contagens de itens, mais antigo | cards extras | Não (Q1) |
| A2 | `sortBy=overdue_amount` (e opcionalmente `status` por gravidade) | ordenar "Em atraso" | Não (Q2) |
| A3 | `filters.availableClients` ignora `clientIds`/busca (é calculado antes do filtro, `:293-295`) e respeita status/forma/OS: manter assim (permite trocar de cliente). Sem mudança | - | - |

Itens 1-4 do §3.1.1 e a coluna "Em atraso" NÃO precisam de API.

## 5. Componentes Nuxt UI e acessibilidade

`UCard`, `UPopover`, `USkeleton`, `UAlert`, `UBadge`, `UButton`, `UTabs` (ou `UFieldGroup`), `UCollapsible` (opcional), `UTooltip`. Regras: cada controle com rótulo/`aria-label`; cards com `tabindex="0"` e popover abrindo também por foco/Enter (conferir comportamento do `UPopover` em modo hover no teclado; Costs usa o mesmo padrão e fica como referência); contraste >= 4.5:1 (não usar `text-muted` para valores); foco visível; alvos >= 44 px no toque; `prefers-reduced-motion` já coberto pelo Nuxt UI; texto de status não só por cor (badge tem rótulo). Cores só semânticas.

## 6. Comportamento preservado

- Gates: `ActionCode.REPORTS_DEBTORS` na página (manter o `import { ActionCode } from '~/constants/action-codes'`) e `reports.debtors` na API. Nenhuma ação nova é exposta (cobrança fora de escopo).
- Totais, classificação por parcela (BL-12), data "hoje" em BRT (BL-15), residual de OS com plano, parcial, cancelado separado (BL-17), arredondamento (F6), erro 400 de período (BL-23), isolamento por organização e licença (`starter` 403).
- Query string do relatório (`q`, `debtorsView`, `debtorStatus`, `sortBy`, `sortOrder`, `from`, `to`, `clients`, `paymentMethod`, `orderStatus`) mantida (links compartilhados).

## 7. Passos (PRs pequenos, por risco)

1. **Correções (baixo risco)**: DEB-08 mojibake; `aria-label` nos botões olho e Cliente/OS (DEB-02); singular "1 dia". Critério: nenhum snapshot de valores muda; lint/typecheck ok.
2. **Estado de erro e vazio contextual (DEB-01)**: `error`/`refresh`, `UAlert`, vazio com/sem filtros. Critério: forçar 500 e 400 mostra alerta, nunca "Nenhum devedor".
3. **Cards (§3.1.1)**: `DebtorsSummary.vue` com seções, popover, hints, contagens, Cancelado, skeleton. Props novas: `totals.cancelled` (adicionar ao tipo em `debtors.vue:45`), `loading`. Critério: valores iguais aos de hoje; Em atraso + Em dia = Total na tela.
4. **Filtros (§3.2)**: grade, "Limpar", contador, rótulos. Critério: limpar zera os 4 filtros e dispara uma só requisição; 360 px sem scroll horizontal.
5. **Tabela (§3.3)**: coluna "Em atraso", alternância com texto, alvos de toque. Critério: soma da coluna na página <= total; exportar/seleção continuam funcionando.
6. **API aditiva (A1/A2) + cards extras** só se aprovados (Q1/Q2). Critério: `summary.overdueByAge` soma = `totals.overdue`; contrato anterior intacto.

## 8. Testes

Proteção atual dos valores (não alterar asserts): `tests/fast/reports/reports-consistency.test.ts:123-157` (R13-R20: total 900, clientes 2, `overdue+current===total`, visões cliente/OS iguais, KF-34 sinal descontado `:215-217`, posição em aberto `:241-243`); `tests/fast/reports/reports-debtors-extended.test.ts` (3.12: totais por cliente, BL-12 150/1150, BL-17 cancelado, BL-23 400, BL-15 vence hoje, F6 arredondamento `:99-100`); `tests/fast/service-orders/debtors-residual.test.ts:42-77` (residual com plano, estorno, sinal).

Novos (só se houver mudança):
- A1: em `reports-debtors-extended.test.ts`, usando a fixture existente (overdue 150, current 1150): `summary.overdueByAge` soma 150 e cai na faixa correta; `topDebtor` = maior `totalOwed`; com `clientIds` o `topDebtor` respeita o filtro; `itemsCount` = nº de `pendingItems`; sem devedores: `topDebtor === null`, faixas zeradas.
- A2: `sortBy=overdue_amount` ordena por `overdueAmount`; valor inválido continua caindo em `earliest_due`.
- Regressão de contrato: `totals`, `counts`, `items[]`, `orderItems[]` com as mesmas chaves (teste de forma).
- Componente/estático: se houver teste estático de imports de `ActionCode` (`.vue` com `ActionCode.`), continua cobrindo `debtors.vue`; teste unitário simples para o cálculo de `%` (total 0 não gera NaN) e singular/plural "dia".

## 9. Verificação (design-review)

Viewports 360, 768, 1280. Checar: sem scroll horizontal da página; cards 2 colunas em 360; popover abre ao toque e ao passar o mouse; foco por teclado em cards, alternância, olho; estados carregando, vazio sem filtros, vazio com filtros, erro (bloquear a requisição); Limpar filtros; troca Cliente/OS preserva filtros; seleção + resumo continuam funcionando.

## 10. Decisões pendentes (perguntas)

- Q1. Quer os cards extras que exigem API (faixas de atraso 1-30/31-60/61-90/90+, maior devedor, mais antigo em atraso)? Quais faixas de dias?
- Q2. Quer ordenar por "Em atraso" e por gravidade de status (muda comparador/aceita novo `sortBy`)?
- Q3. Card "Cancelado": exibir sempre, só quando > 0, ou não exibir?
- Q4. Renomear "Período" para "Vencimento no período"? O padrão de período (`defaultFrom/defaultTo`, `useReportDateRange.ts:20-21`) esconde dívidas antigas fora do mês; devedores deveria abrir sem corte de data (ex.: tudo em aberto)? (muda o padrão, não a regra).
- Q5. "Limpar filtros": inclui período e busca, ou só os filtros de tag?
- Q6. Remover a opção "Orçamento" de Status da OS (a API nunca a retorna)?
- Q7. Coluna "Em atraso" na tabela: manter visível em telas pequenas ou só a partir de `md`?
