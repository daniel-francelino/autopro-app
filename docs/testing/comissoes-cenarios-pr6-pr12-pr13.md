# Cenários de teste: PR-6 (US-05), PR-12 (P2-3), PR-13 (P2-2)

Data: 2026-11-15. Camada: fast, helpers reais (`fake-supabase`, handlers reais). Sem E2E/navegador. Só design: nenhum teste ou código de produção foi alterado.
Fontes: plano 4.4/4.12/4.13/7.1, priorização (US-05, P2-2, P2-3, Q6, Q12), `comissoes-pr0-verificacao.md`.

Evidência [V] (lida no código): `commissions.get.ts:91-107` filtra por `service_orders.entry_date` (bônus por `reference_date`), usando `parseDateRange` (`report-helpers.ts:31`); `export-commissions.post.ts:109` repete o filtro (duplicado); `getApplicableCommissionRule` (`employee-commission-engine.ts:116`) escolhe a 1ª regra específica de categoria na lista inteira e depois a 1ª `is_default`. KF-25/26 estão como `it.fails` em `commissions-release.test.ts:304/310`.

Legenda red/green: RED = falha antes da implementação; GREEN = passa hoje (caracterização/regressão, deve continuar verde).

---

## PR-6 (US-05): seletor "Filtrar por"

Contrato proposto (a confirmar, ver D-1): query/body `dateField` = `entry` | `generation` | `payment`; ausente = `entry`. Fixture comum: OS-A entrada 2026-10-10, comissão `reference_date` 2026-10-10 (geração), paga com `payment_date` 2026-11-05; OS-B entrada 2026-11-03, comissão pendente.

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| DF-01 | fast/API | Fixture comum | GET commissions, dateFrom/To = nov, sem `dateField` | Só OS-B (padrão = entrada); OS-A ausente | Nenhum (reforça T0 de `reports.test.ts`/`reports-consistency.test.ts`) | GREEN |
| DF-02 | fast/API | Idem | `dateField=entry`, nov | Igual DF-01 | Nenhum | RED (param ignorado hoje passa por acaso; vale só junto de DF-03) -> tratar GREEN trivial |
| DF-03 | fast/API | Idem | `dateField=payment`, nov | OS-A (caso de referência) aparece; OS-A não aparece com entrada nov (DF-01) | Nenhum | RED |
| DF-04 | fast/API | Idem | `dateField=payment`, nov | OS-B pendente (sem `payment_date`) CONTINUA aparecendo | Nenhum | RED |
| DF-05 | fast/API | Idem | `dateField=payment`, out | OS-A não aparece (pago em nov); pendente OS-B aparece (sem data) | Nenhum | RED |
| DF-06 | fast/API | Idem | `dateField=generation`, out | OS-A aparece por `reference_date` out; OS-B não | Nenhum | RED |
| DF-07 | fast/API | Comissão com `reference_date` mês diferente da entrada (caso D-12) | `generation` no mês de `reference_date` vs. `entry` no mês da OS | Aparece só no filtro do respectivo campo | Nenhum | RED |
| DF-08 | fast/API | Bônus (sem OS) com `reference_date` e sem `payment_date` | Cada um dos 3 campos | Entrada/geração: por `reference_date` (comportamento atual); pagamento: usa `payment_date`, pendente continua (ver D-2) | Nenhum | RED |
| DF-09 | fast/API | Fixture comum, `dateField=payment`, nov | Ler `summary/KPI`, gráfico/série e itens paginados | Totais, KPI, gráfico e `total` de itens calculados sobre o MESMO conjunto filtrado (soma dos itens = KPI = soma do gráfico) | Possivelmente `reports-consistency.test.ts` (acrescentar parametrização por campo) | RED |
| DF-10 | fast/API | Idem | POST export-commissions com mesmo `dateField` | Linhas exportadas = itens do relatório; subtítulo/coluna indicam o campo | Nenhum | RED |
| DF-11 | fast/API | Idem | Export sem `dateField` | Igual ao padrão entrada (não muda quem não mexe) | Nenhum | GREEN |
| DF-12 | fast/API | Fixture | `dateField=xyz` / array / vazio | 400 de validação (ou fallback a `entry`, ver D-3); nunca consulta aberta nem 500 | Nenhum | RED |
| DF-13 | fast/unidade | Função de filtro única exportada (ex.: em `report-helpers.ts`) | Chamar com cada campo e com datas nulas | Relatório e exportação (e rota de export do funcionário, ver D-4) importam a MESMA função (teste: spy/identidade, ou mesmos resultados para matriz de casos); US-14 muda só nela | Nenhum | RED |
| DF-14 | fast/unidade | `payment_date` em limites: `2026-10-31T23:30:00-03:00` (= 01/11 02:30Z) e `2026-11-01T00:30:00-03:00` (03:30Z) | Filtro payment, out e nov | Primeiro cai em out, segundo em nov (limite em BRT, não UTC). Mesma matriz para `entry_date` string `YYYY-MM-DD` | Nenhum | RED para payment (ISO timestamptz); GREEN para entry |
| DF-15 | fast/unidade | `dateTo` = último dia do mês e `dateFrom` = dia 1 | Registros em 30/11 23:59 e 01/12 00:00 BRT | Inclusivo no último dia; exclui 01/12 | Nenhum | RED para payment; GREEN entry |
| DF-16 | fast/API | Só `dateFrom` (sem `dateTo`) | Qualquer campo | Mantém semântica de `parseDateRange` (dia único), idem nos 3 campos | Nenhum | GREEN/RED conforme campo |
| DF-17 | fast/API | Duas orgs com comissões em novembro | Org A com `dateField=payment` | Só registros da org A; nenhum da org B em itens, KPI, gráfico, export | Nenhum | GREEN (regressão; deve valer nos 3 campos) |
| DF-18 | fast/API | Comissão com OS soft-deleted ou sem OS (não bônus) | `payment` e `generation` | Decisão D-5: com `entry` exige OS; com os outros, definir. Teste fixa a decisão | Nenhum | RED |
| DF-19 | fast/unidade (front) | Composable/filtros | Alterar o seletor | Estado `dateField` enviado na query e no corpo do export; padrão `entry`; rótulo mostra "Filtrar por"; coluna principal da tabela troca (entrada / geração / pagamento) conforme o campo; sem browser: teste do composable e de função pura que mapeia campo -> coluna | Pode tocar teste de `useReportDateRange` se existir | RED |
| DF-20 | fast/API | Ordenação `sortBy=date` | Cada campo | Ordena pela data do campo selecionado (pendente sem pagamento por último); ver D-6 | Nenhum | RED |

Total PR-6: 20 cenários (6 GREEN de caracterização/regressão, o resto RED).

---

## PR-12 (P2-3): recolher pendente de funcionário removido

Pré-requisito: executar depois da PR-9 (ordem insert-antes-de-remover). Helpers de `commissions-release.test.ts` (`seed`, `run`, `records`, `sum`).

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| RM-01 | fast | OS paga integral, e1 saiu dos responsáveis (só e2), e1 com pendente 100 | `run()` (recalcular/gerar) | Pendente de e1 recolhido (soma 0); e2 recebe a sua | KF-25: remover `it.fails` (vira `it`) | RED |
| RM-02 | fast | KF-26: regra de e1 passa a render 0 (plano desativado), pendente 100 | Fluxo automático | Pendente recolhido | KF-26: remover `it.fails` | RED |
| RM-03 | fast | e1 removido com 1 `paid` 100 e 1 `pending` 50 | `run()` | `paid` intacto (id, valor, status, `payment_date`, transação); só o pendente recolhido | Nenhum | RED |
| RM-04 | fast | e1 removido, só `paid` | `run()` | Nada muda; nenhum DELETE/UPDATE chamado em linhas `paid` (assertar contagem do fake) | Nenhum | GREEN (ou RED se hoje há efeito colateral) |
| RM-05 | fast | e1 removido com pendente; e3 (ainda responsável) com pendente | `run()` | Só os pendentes de e1 recolhidos; e3 segue regras normais | Nenhum | RED |
| RM-06 | fast | Mesma OS, outra OS com e1 pendente (e1 ainda responsável lá) | `run()` na OS 1 | Pendente da OS 2 intocado (escopo por `service_order_id`) | Nenhum | RED/GREEN |
| RM-07 | fast | e1 removido com pendente de tipo `bonus`/sem OS ou de outra categoria | `run()` | Decisão D-7: bônus (sem OS) nunca recolhido por este fluxo | Nenhum | GREEN |
| RM-08 | fast | Modos de liberação: geração (sem pagamento da OS), por recebimento, recálculo manual com `reason` | `run()` em cada | Recolhimento ocorre nos três caminhos (generate, release, recalc), com a mesma regra | Nenhum | RED |
| RM-09 | fast | Duas org; e1 removido em org A; registro de org B com mesmo `employee_id` improvável/ id colidente | `run()` org A | Nenhuma linha de org B tocada; DELETE/UPDATE filtrados por `organization_id` | Nenhum | RED/GREEN |
| RM-10 | fast | Recolhimento coexiste com US-09: falha no insert da etapa nova | Injetar falha | Pendente do removido NÃO é recolhido se o insert falhou (ordem insert antes de remover) | Nenhum | RED (depende PR-9) |
| RM-11 | fast | Recolhimento ocorreu | Inspecionar eventos/log | Emite `commission.removed` para cada pendente recolhido (e nenhum para pagos) | Nenhum | RED |
| RM-12 | fast | e1 removido e depois re-adicionado | `run()` duas vezes | Idempotente: segunda rodada não duplica nem recolhe de novo; re-adição regenera pendente | Nenhum | RED |

Total PR-12: 12 cenários.

---

## PR-13 (P2-2): override vence a regra específica do plano (Q12)

Alvo: `getApplicableCommissionRule` e `resolveEffectiveCommissionRules` em `employee-commission-engine.ts`. Teste existente relacionado: `employee-commission-engine.test.ts:81-97` (regra por categoria vs. default) e `:302-303` (override `ovr` vs. `std`); caracterizações CHAR-50/51 da PR-0.

Notação: plano padrão P = {spec(c1), def}; override O.

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| OV-01 | fast/unidade | O só com catch-all (`is_default`); P com regra específica c1 | Resolver regras efetivas e aplicar para c1 | Vence a regra de O (catch-all do override) | CHAR-50/51: inverter a asserção que fixa o comportamento atual (override perde) | RED |
| OV-02 | fast/unidade | O com regra específica c1; P com específica c1 | Aplicar c1 | Regra de O | Nenhum (CHAR-51) | GREEN |
| OV-03 | fast/unidade | O com específica c1; P com específica c2 e default | Aplicar c2 | Decisão D-8: regra de P para c2 (override cobre só c1) ou nada se O é "total" | Nenhum | GREEN/decisão |
| OV-04 | fast/unidade | O só com catch-all; P com specs c1 e c2 | Aplicar c1 e c2 | Ambas retornam o catch-all de O | Nenhum | RED |
| OV-05 | fast/unidade | Sem override; P = {spec(c1), def} | Aplicar c1 e c2 | spec para c1, def para c2 (comportamento padrão intacto) | `:81-97` permanecem verdes | GREEN |
| OV-06 | fast/unidade | Plano padrão sem nenhuma regra; sem override | Aplicar | `null` | `:96-97` | GREEN |
| OV-07 | fast/unidade | Plano sem regra; O com catch-all | Aplicar | Regra de O | Nenhum | GREEN |
| OV-08 | fast/unidade | O com catch-all; categoria `null`/undefined | Aplicar | Catch-all de O | Nenhum | GREEN |
| OV-09 | fast/engine | OS multi-item: item c1 e item c2, O só com catch-all, P com spec(c1) | `computeEmployeeOrderCommission` | Todos os itens usam a regra de O; soma = base total x taxa de O | Nenhum | RED |
| OV-10 | fast/engine | Multi-item, O com spec c1 e P com spec c2 | Compute | c1 pela O, c2 pela P (conforme D-8) | Nenhum | GREEN/decisão |
| OV-11 | fast/engine | Várias entradas de override no log ("último vence"), a última é catch-all, anterior específica | Resolver | Respeita "último vence", e esse vence P | `:302-303` revisar | RED/GREEN |
| OV-12 | fast/integração | Mudança de precedência já em código; OS com comissões `paid` calculadas pela regra antiga | Gerar/recalcular a OS com override | Registros `paid` intactos (valor, status, id); só pendentes recebem a nova precedência | Nenhum | GREEN (regressão; nada recalcula pagos) |
| OV-13 | fast/integração | Override de e1 na OS X; e2 sem override na mesma OS | Recalcular | Override só afeta e1; e2 usa P | Nenhum | RED/GREEN |
| OV-14 | fast/integração | Override de org A; funcionário de org B | Resolver | Override isolado por `organization_id` | Nenhum | GREEN |
| OV-15 | fast/unidade | Ordem das regras invertida na lista de entrada | Aplicar | Resultado independe da ordem da lista (determinístico) | Nenhum | RED |

Total PR-13: 15 cenários.

---

## Decisões em aberto

- D-1: nome e valores do parâmetro (`dateField`: entry/generation/payment) e se a rota de export do funcionário (`employees/[id]/export-commissions.post.ts`) entra na PR-6 (plano a lista; só relatório/export geral foram inspecionados).
- D-2: bônus (sem OS) sob "Entrada da OS" e "Pagamento": segue `reference_date` (atual) ou `payment_date`?
- D-3: valor inválido do parâmetro: 400 ou fallback silencioso para entrada.
- D-4: relatório de funcionário usa a mesma função de filtro (DF-13)? Exige refator mínimo e a duplicação atual em `commissions.get.ts` e `export-commissions.post.ts`.
- D-5: com "Geração"/"Pagamento", comissão sem OS válida (soft-deleted) aparece?
- D-6: ordenação `date` segue o campo escolhido?
- D-7: pendente de bônus nunca é recolhido na P2-3 (assumido).
- D-8: override "vence" significa que a regra de O sobrepõe só para categorias que O cobre (spec ou catch-all) e P cobre o resto, ou O substitui o plano inteiro? OV-03/OV-10 dependem disso. Recomendação: O cobre as categorias que declara (spec primeiro, depois catch-all de O), P só onde O não cobre... mas catch-all de O cobre tudo, logo P nunca é usado se O tiver catch-all.
- D-9: US-14 (`payment_date` timestamptz): DF-14/15 assumem BRT; confirmar se a PR-6 já deve tratar ISO ou só caracterizar até a US-14.
- D-10: PR-13 muda precedência com 0 OS de override em produção [PO]: sem migração/backfill necessário (confirmar).
