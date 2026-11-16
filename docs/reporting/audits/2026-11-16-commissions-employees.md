# Auditoria de relatorios: Comissoes e Funcionarios (2026-11-16)

Escopo: leitura estatica (sem ambiente). Arquivos:
- server/api/reports/commissions.get.ts, export-commissions.post.ts, employees.get.ts, export-employees.post.ts
- server/utils/commission-date-filter.ts, employee-report.ts, report-helpers.ts
- app/pages/app/reports/commissions.vue, employees.vue; app/composables/useCommissionsReportList.ts, useReportDateRange.ts
- app/components/reports/employees/EmployeesAccordionPanel.vue, commissions/CommissionsStats.vue

Nao verificado: dados reais, PDF renderizado, sales-items-commissions.ts, componentes de filtros/graficos, testes existentes (tests/fast/reports/commissions-report-datefield.test.ts existe; conteudo nao lido).
Linhas referem-se ao estado da branch dev em 2026-11-16.

## Resumo

| ID | Sev | Titulo |
|----|-----|--------|
| RC-01 | Alta | Relatorio de Funcionarios soma comissoes CANCELADAS no total e na comissao por OS (diverge da regra D8 do relatorio de Comissoes) |
| RC-02 | Alta | Filtro de periodo do Funcionarios nao tem a regra "so dateFrom = dia unico" e ignora dateField; periodos divergem do relatorio de Comissoes |
| RC-03 | Media | Filtro "Sem pagamento" (no_payment_method) nao funciona no relatorio de Funcionarios |
| RC-04 | Media | Filtros multi-valor de status/tipo (comissao) so funcionam com exatamente 1 valor (lista, KPIs e export) |
| RC-05 | Media | Export de Comissoes: total do rodape mistura bonus + comissao, divergindo dos KPIs da tela |
| RC-06 | Media | Export de Comissoes aplica regras diferentes da tela (bonus sem OS excluido; sort por OS ignorado; contagem) |
| RC-07 | Media | Grafico "por funcionario" agrupa por NOME (homonimos somam juntos; "Unknown" mistura orfaos) |
| RC-08 | Media | Picker de funcionarios do relatorio exclui desligados (/api/employees filtra termination_date) |
| RC-09 | Media | Modo dateField=payment: comissoes pendentes sem payment_date entram em QUALQUER periodo |
| RC-10 | Baixa | Export de Funcionarios formata "Gerado em" sem timezone de negocio (usa TZ do servidor) |
| RC-11 | Baixa | Export de Funcionarios (view comissoes): rodape "Total de Comissoes" = so comissao, linhas incluem bonus/canceladas |
| RC-12 | Baixa | summary.count conta bonus e canceladas; label/uso ambiguo; summary duplicado (total/totalCommissions) |
| RC-13 | Baixa | Parse de datas com `new Date('YYYY-MM-DDT00:00:00')` (TZ local do servidor) e comparacao Date vs string-dia misturadas |
| RC-14 | Baixa | Mapas de status de OS na UI sem "cancelled"/"overdue"; fallback mostra codigo cru |
| RC-15 | Info | Busca por nome (searchTerm) existe na API/export mas nao e exposta na UI; carga total em memoria (3 tabelas inteiras por request) |

## Achados

### RC-01 (Alta) Comissoes canceladas contadas no relatorio de Funcionarios
Evidencia:
- server/utils/employee-report.ts:348-352 `totalCommissions` filtra apenas `record_type==='commission'`, sem excluir `status==='cancelled'`.
- employee-report.ts:369-374 `commissionsByOrderId` soma todos os registros (inclui cancelados); 394 `netAmount = total - custo - employeeCommission`.
- employee-report.ts:353 `otherEmployeesCommissions` tambem inclui cancelados.
- Contraste: server/api/reports/commissions.get.ts:142-150 (D8: total = pago + pendente, canceladas fora).
Impacto: mesmo funcionario/periodo mostra totais diferentes entre os dois relatorios; liquido por OS subtraido de comissao cancelada. Export "Total de Comissoes" (export-employees.post.ts:79) herda o erro.
Correcao sugerida: excluir `cancelled` dos agregados (manter na listagem como linha com badge).
Teste de regressao: fixture com 1 comissao paid (100), 1 pending (50), 1 cancelled (30) para o mesmo funcionario/OS; asserir `summary.totalCommissions===150`, `ordersView[0].employeeCommission===150`, e igualdade com `/api/reports/commissions` summary.total no mesmo periodo/dateField=entry.

### RC-02 (Alta) Semantica de periodo diferente entre os relatorios
Evidencia:
- commissions: report-helpers.ts:33-39 `parseDateRange` (so `from` => dia unico). employees: employee-report.ts:114-115 usa `parseDateStart/End` direto => `from` sem `to` = aberto ate o infinito.
- employees filtra apenas por `entry_date` da OS (employee-report.ts:173-177) e `reference_date` para bonus (204-208); nao oferece dateField (generation/payment) como Comissoes.
- employees usa Date local vs `${entry_date}T00:00:00` (RC-13); commissions usa chave de dia BRT (commission-date-filter.ts).
Impacto: totais divergentes para o mesmo filtro; comissoes de OS fora do periodo de entrada nao aparecem em Funcionarios mesmo que geradas/pagas no periodo.
Teste: (a) so dateFrom => ambos retornam o mesmo conjunto (dia unico); (b) comissao com OS entrada em out e reference_date em nov, periodo nov: documentar/asserir comportamento esperado em ambos os relatorios (decisao de produto).

### RC-03 (Media) Filtro "Sem pagamento" quebrado em Funcionarios
Evidencia: employee-report.ts:180 `paymentMethods.includes(String(order?.payment_method || 'no_payment'))`, enquanto o front envia `no_payment_method` (ver comentario em report-helpers.ts:73-77, helper `matchesPaymentMethodFilter` usado em commissions.get.ts:120 e export-commissions:137).
Impacto: filtrar por "Sem pagamento" retorna vazio.
Correcao: reutilizar `matchesPaymentMethodFilter`.
Teste: OS com payment_method null, filtro `['no_payment_method']` => OS aparece (unit de getEmployeeReport).

### RC-04 (Media) Status/tipo multi-valor ignorados
Evidencia: useCommissionsReportList.ts:~84-85 e commissions.vue:456-457 enviam `status`/`recordType` apenas se `length===1`; API (commissions.get.ts:60,64) aceita so valor unico. Com 2 de 3 status selecionados o filtro e descartado (mostra tudo).
Impacto: selecionar "Pago + Cancelado" exibe tambem pendentes; KPIs (pago/pendente) refletem tudo. Em Funcionarios o filtro e array (correto), logo ha inconsistencia entre telas.
Correcao: aceitar `status[]`/`recordType[]` na API e export (usar `qArr`).
Teste: API com `status=paid&status=cancelled` => nenhum item pending; idem export.

### RC-05 (Media) Total do rodape do export mistura bonus
Evidencia: export-commissions.post.ts:177-179 soma `paid|pending` de TODOS os itens (commission + bonus). Tela: commissions.get.ts:138-148 soma apenas `record_type==='commission'` com comentario explicito de nunca misturar.
Impacto: PDF/CSV com recordType "Todos" e total maior que o KPI da tela.
Teste: dataset com 1 commission paid 100 + 1 bonus pending 40; export total deve ser 100 (ou rotular separadamente), igual ao KPI.

### RC-06 (Media) Regras do export divergem da tela
Evidencia:
- export-commissions.post.ts:113 exclui bonus sem OS (`!order?.entry_date`) mesmo com dateField generation/payment; tela (commissions.get.ts:98) inclui. Comentario admite "behavior change out of PR-6 scope".
- export-commissions.post.ts:74 sortBy sem `'order'`; tela aceita (commissions.get.ts:66) e a UI envia (commissions.vue:72-78) -> export ordena por data.
- Export nao envia/usa `employee 'Unknown'` igual: usa 'Desconhecido' (:152) vs 'Unknown' (commissions.get.ts:198).
Teste: mesmo conjunto de filtros em API e export => mesmos ids (comparar contagens); sortBy=order => ordem por numero natural.

### RC-07 (Media) Grafico por funcionario agrupado por nome
Evidencia: commissions.get.ts:163-168 chave `employeeName`. `employeeCount` (187) = numero de nomes distintos, alimenta KPI "Funcionarios".
Impacto: dois funcionarios homonimos viram um; ids orfaos viram "Unknown" unico.
Correcao: chavear por employee_id.
Teste: 2 funcionarios com mesmo nome => 2 entradas e employeeCount=2.

### RC-08 (Media) Desligados fora do picker de Funcionarios
Evidencia: employees.vue:23-27 usa `/api/employees`, que por padrao filtra `termination_date is null or > now()` (server/api/employees/index.get.ts:21-23). Relatorio de Comissoes usa `employees` sem esse filtro (commissions.get.ts:84-89,239).
Impacto: nao e possivel auditar comissoes historicas de ex-funcionario em Funcionarios, enquanto aparecem em Comissoes. Lista tambem sem paginacao (limite padrao do PostgREST pode truncar em orgs grandes).
Correcao: passar `include_terminated=true` ou usar a lista `employees` ja retornada por getEmployeeReport.
Teste: funcionario com termination_date no passado e comissoes no periodo deve aparecer no picker.

### RC-09 (Media) dateField=payment inclui pendentes sem data em qualquer periodo
Evidencia: commission-date-filter.ts:41 `if (!record?.payment_date) return String(record?.status||'')==='pending'` (ignora o range). Comentario (linhas 4-6) documenta, mas o KPI "Pendentes" fica independente do periodo e o texto da tela diz "no periodo".
Impacto: Pendentes inflado e nao reconciliavel com filtro de data; cancelados e pagos legados sem data somem.
Teste: periodo vazio no modo payment com 2 pendentes sem payment_date => hoje retorna 2; decidir regra e travar com teste.

### RC-10 (Baixa) Timezone no export de Funcionarios
Evidencia: export-employees.post.ts:11-19 `Intl.DateTimeFormat('pt-BR')` sem `timeZone`; export-commissions.post.ts:36-44 usa `BUSINESS_TIME_ZONE`.
Teste: com TZ=UTC e hora 01:00Z, "Gerado em" deve mostrar 22:00 do dia anterior (BRT).

### RC-11 (Baixa) Rodape do export de Funcionarios (comissoes)
Evidencia: export-employees.post.ts:77-80: linhas = `commissionsView` (inclui bonus e canceladas), total = `summary.totalCommissions` (commission, ver RC-01). Soma das linhas visiveis != total.
Teste: soma da coluna VALOR (nao cancelada, tipo commission) == total do rodape.

### RC-12 (Baixa) Campos redundantes e `count`
Evidencia: commissions.get.ts:152-161 duplica `total/totalCommissions`, `paid/totalPaid`, `pending/totalPending`; `count: normalizedRecords.length` inclui bonus/canceladas e nao e usado em CommissionsStats.vue. Pode confundir consumidores. Sugestao: remover alias nao usado ou documentar.

### RC-13 (Baixa) Datas e TZ
Evidencia: report-helpers.ts:16-26 cria Date local do servidor; commission-date-filter.ts:30-32 le componentes locais (consistente so se criacao e leitura no mesmo TZ -- ok hoje); employee-report.ts:174,205 constroi `new Date(`${x}T00:00:00`)` -- se `reference_date`/`entry_date` vierem como timestamp ISO (a coluna `payment_date` virou timestamptz na migration 111, nao entry/reference que sao `date`), resulta em Invalid Date e a linha e descartada silenciosamente. Hoje seguro (colunas `date`), mas fragil. Sugestao: usar `dayKeyBRT` e comparar chaves 'YYYY-MM-DD' (como em commission-date-filter).
Teste: entry_date '2026-11-30T23:00:00-03:00' nao deve ser descartado.

### RC-14 (Baixa) Labels de status de OS
Evidencia: commissions.vue:169-176 e EmployeesAccordionPanel.vue:~228-235 sem `cancelled`, `overdue`; badges caem em `String(status)` cru e cor neutral. Pgto OS 'cancelled' tambem sem label. Centralizar mapa (ja existe `formatStatusLabel` no server).

### RC-15 (Info) Performance/escopo
- Cada request de commissions.get.ts:71-89 e employee-report.ts:119-150 carrega tabelas inteiras da organizacao (records, service_orders com items, employees, clients, categories) e pagina em memoria (paginate, :230); cada abertura de acordeao de funcionario repete o carregamento completo. Cresce linearmente com o historico; sem medicao, apenas risco. Sugerir filtro por data no banco (reference_date indexado) quando necessario.
- `searchTerm` suportado na API/export mas sem campo na UI.
- Exports: nao ha limite de linhas (base64 na resposta JSON).

## Pontos verificados sem defeito
- Permissoes por `requireOrgPermission` e escopo `organizationId` em todos os 4 endpoints.
- Arredondamento via `roundMoney` nos agregados; KPIs/graficos de Comissoes usam a mesma definicao (comissao-only, pago+pendente).
- Datas exibidas usam `dayKeyBRT` (formatOptionalDate) no servidor; UI de comissoes usa split('-') apenas em colunas `date` (reference_date, entry_date); `payment_date` usa `formatPaymentDate` (timestamptz).

## Plano de testes sugerido (prioridade)
1. Paridade Comissoes x Funcionarios (RC-01, RC-02, RC-03): mesmo fixture, mesmo periodo => mesmo total por funcionario.
2. Paridade tela x export de Comissoes (RC-05, RC-06): mesmos ids/total/ordem para varios filtros e dateField.
3. Filtros multi-valor (RC-04).
4. Unit de datas na borda de TZ (RC-10, RC-13).
