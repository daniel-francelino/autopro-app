# Backlog priorizado: auditorias dos relatórios (2026-11-16)

Autor: product-owner (subagente). Gravado pela sessão principal a partir do relatório do agente.

Status: as decisões D1 a D9 foram tomadas pelo stakeholder entre 2026-11-16 e 2026-11-17 e estão marcadas "DECIDIDO" na seção 5. O restante do documento (itens, prioridades, ondas e histórias) segue como proposta para revisão do Product Owner. Tudo marcado como "Recomendação" e não decidido depende de aprovação. Alguns itens e ondas ainda citam as recomendações originais e precisam ser reconciliados com as decisões (ver seção 10).
Base: leitura das 7 auditorias listadas na seção 1. Nenhum código foi alterado, nenhum ambiente foi executado e nenhum teste foi rodado. A evidência de cada item é a das auditorias de origem (verificado, hipótese ou não verificado, conforme cada uma marca).
Escopo do uso: priorização e decisão de produto. Prazos não são comprometidos aqui; esforço é tamanho relativo.

---

## 1. Fontes e convenção de IDs

Os IDs de origem colidem entre arquivos (RC-01 existe em três auditorias; RPT-01 em duas). Por isso toda referência usa sigla + ID.

| Sigla | Arquivo | IDs de origem |
|---|---|---|
| COM | docs/reporting/audits/2026-11-16-commissions-employees.md | RC-01..15 |
| CST | docs/reporting/audits/2026-11-16-costs-profit-purchases-suppliers.md | RPT-01..20 |
| CLI | docs/reporting/audits/2026-11-16-customers-debtors-sales-items-overview.md | RPT-01..19 |
| SEG | docs/security/reports-audit-2026-11-16.md | REP-01..14 |
| PERF | docs/performance/audits/reports-2026-11-16.md | PERF-01..12 |
| FIN | docs/financial/audits/reports-2026-11-16.md | FR-01..15 (cita FA-03, FA-04, FA-05 de auditoria anterior) |
| CLAR | docs/business/reports-clarity-audit-2026-11-16.md | RC-01..20 (clareza para o dono) |

Total: 115 achados de origem, consolidados em 55 itens de backlog (BL-01 a BL-55). A tabela de rastreabilidade está na seção 8.

---

## 2. Resumo executivo

- **O problema central é de definição, não só de cálculo.** O menu de relatórios usa três ou quatro "lucros" e três "receitas" diferentes, sem aviso (CST RPT-02; FIN FR-01, FR-09; CLAR RC-01, RC-02). Corrigir um número isolado sem decidir a base pode criar nova divergência. A decisão D1 é o gargalo.
- **Cinco itens P0:** BL-01, BL-10, BL-11, BL-12 e BL-35 (este último bloqueado por D1).
- **Onda 1 sem decisão de produto:** cerca de 27 itens, incluindo correções de regra já declarada no código (cancelada, filtros, totais de exportação, datas) e rótulos que explicam a base atual sem mudar valores.
- **Nove decisões para o stakeholder (seção 5).** As mais urgentes são D1 (base de receita e lucro) e D2 (acesso às comissões dos colegas), por ser dado sensível.

---

## 3. Prioridade e critérios

**Prioridade**
- **P0:** número errado ou acesso indevido confirmado no código, com efeito direto em cobrança, pagamento de comissão ou lucro exibido ao dono. Corrigir antes do próximo ciclo.
- **P1:** divergência ou erro em cenário comum, ou risco de segurança médio. Próximo ciclo.
- **P2:** caso de borda, inconsistência de baixo impacto, UX, ou performance com risco ainda não medido.
- **P3:** cosmético, documentação, otimização sem medição.

**Colunas**
- **Valor:** valor de negócio (A alto, M médio, B baixo).
- **Exposição:** impacto se nada for feito (A, M, B).
- **Esforço:** tamanho relativo (S pequeno, M médio, L grande). Não é estimativa de prazo.
- **Risco de mudança:** chance de regressão ou de mudar número visível que o dono já usa (A, M, B).
- **Decisão:** código D# da seção 5 quando depende de stakeholder; "—" quando não depende.
- **Onda:** ver seção 6.

**Categorias:** B = bug ou regra de número; S = segurança e acesso; P = processamento (carga e performance); M = melhoria funcional; C = clareza para o dono; E = enabler (testes).

---

## 4. Backlog consolidado

### 4.1 Segurança e acesso (S)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-01 | P0 | A | A | S | B | — | 1 | Export de Itens vendidos não chama o gate de plano; a listagem chama e bloqueia com 403. Uma organização sem plano baixa os mesmos dados pelo export. Fontes: SEG REP-02; CLI RPT-01; FIN FR-13 (parte licença). |
| BL-02 | P1 | M | M | S | M | D4 (decidido: B) | 2 | Painel (dashboard-stats) exige só login. Faturamento do mês e OS recentes aparecem para qualquer membro. Ajustar após D4, sem quebrar a tela inicial. Fontes: SEG REP-01; CLI RPT-12 (parte permissão); FIN FR-14. |
| BL-03 | P3 | M | B | S | M | D3 (decidido: A, manter; aguarda revisão da licença, pending RPT-3) | 3 | Compras, Fornecedores e export de compras não têm gate de plano (coerente com a lista atual RESTRICTED_REPORTS). Relatórios de lucro usam a chave 'costs' para o gate. Só mudar após D3, porque bloquear cliente existente é mudança comercial. Fontes: CST RPT-04; SEG REP-03. |
| BL-04 | P3 | B | M | S | B | D2 (decidido: A, manter) | 2 | **Decidido em 2026-11-17: manter o acesso atual e só documentar; a visão "só as próprias comissões" fica em pending.md (RPT-2).** Descrição original: | Comissões de colegas aparecem com reports.sales ou reports.employees, sem precisar de reports.commissions. Dado sensível (remuneração). Fontes: SEG REP-04. Ver também FA-05 em sales-items (não lido nesta consolidação). |
| BL-05 | P1 | M | M | S | B | — | 1 | includeRawData devolve transações e OS completas, sem paginação e sem restrição de campos. A tela não usa o parâmetro. Verificar consumidores e remover ou restringir a dono/admin. Fontes: CST RPT-13; PERF-06; SEG REP-13 (marcado como não verificado pela auditoria de segurança, mas confirmado pelas outras duas nas mesmas linhas). |
| BL-06 | P2 | B | B | S | B | — | 1 | Hardening de escopo: consultas a clients e vehicles em commissions/[id] sem organization_id (risco baixo hoje, porque o id vem de OS já filtrada); employees com select *. Fontes: SEG REP-05, REP-11; PERF-10. |
| BL-07 | P2 | B | B | S | B | — | 1 | Mensagens de erro do banco vão ao cliente (REP-09). Export sem dados responde 500 em vez de 400 (REP-10). Fontes: SEG REP-09, REP-10. |
| BL-08 | P2 | B | B | S | B | — | 1 | CSV: escape incompleto (espaço antes de "=", "\r") e prefixo indevido em valores negativos. Fontes: SEG REP-07. Cobrir com testes. |
| BL-09 | P3 | B | B | S | B | — | 2 | Páginas reports/* sem requiredPermission; o gate fica só no menu (o servidor já protege). Fontes: SEG REP-12. |

### 4.2 Bugs de número e regra (B)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-10 | P0 | A | A | S-M | M | — | 1 | Funcionários soma comissões canceladas no total, no líquido por OS e no rodapé do export. O relatório de Comissões já exclui (regra D8 da própria auditoria). Corrigir alinhando com Comissões; teste de paridade. Fontes: COM RC-01, RC-11 (rodapé); FIN FR-10. |
| BL-11 | P0 | A | A | S | M | Confirmar com PO | 1 | Custos: com filtro de categoria ou busca, o "lucro" vira receita total menos a despesa filtrada, sem significado. Ação imediata: ocultar receita, lucro e margem quando houver filtro de categoria ou busca, mantendo as despesas. Também: lista de categorias não respeita o período. Fontes: CST RPT-01, RPT-17; FIN FR-02 (parte filtro). |
| BL-12 | P0 | A | A | S-M | M | — | 1 | Devedores: uma parcela vencida faz o saldo inteiro do cliente (ou da OS) ir para "Em atraso". Exemplo verificado no código: 100 vencido + 900 a vencer = 1.000 em atraso. A classificação deve ser por parcela, que é o que o próprio rótulo diz. Fontes: CLI RPT-05; FIN FR-04. |
| BL-13 | P1 | M | M | S | B | — | 1 | Funcionários: filtro "Sem pagamento" retorna vazio. O front envia no_payment_method e o código compara com no_payment. Reusar matchesPaymentMethodFilter, que já corrige Comissões. Fontes: COM RC-03. |
| BL-14 | P1 | M | M | S-M | M | — | 1 | Comissões: filtros de status e tipo com mais de um valor são descartados (lista, KPIs e export). Com "Pago + Cancelado" aparecem também pendentes. Aceitar listas na API e no export. Fontes: COM RC-04. |
| BL-15 | P1 | A | M | M | M | — | 1 (vencido e hoje); 2 (parse) | Datas fora do dia civil de São Paulo. Devedores e Compras calculam "hoje" e "vencido" com new Date e o fuso do servidor; compra que vence hoje já aparece vencida perto da meia-noite do servidor. Overview: período default e "novos clientes" pelo fuso do servidor. Export de Funcionários sem timeZone. Parse de datas repetido e frágil. Padronizar em dia civil BRT e comparar strings YYYY-MM-DD. Fontes: CLI RPT-03, RPT-13, RPT-18; CST RPT-05; COM RC-10, RC-13; PERF-09; FIN FR-09 (parte). Impacto do fuso do runtime é hipótese até verificar. |
| BL-16 | P1 | A | M | S | M | — | 1 | Devedores: o residual da OS desconta linhas de item de qualquer status (inclusive canceladas), e a tolerância de 0,01 esconde saldos reais. Confirmar se existem linhas canceladas com deleted_at nulo (hipótese da auditoria). Fontes: CLI RPT-04; FIN FR-06. |
| BL-17 | P1 | A | A | M | M | D5 (decidido: A) | 2 | Devedores: parcela cancelada sai da dívida sem aparecer em nenhum total. Depende da regra de negócio de "cancelar parcela" (D5). Fontes: FIN FR-05. |
| BL-18 | P1 | A | A | S | M | D1 (só orçamento) | 1 (cancelada); 2 (orçamento) | Lucro, modo OS, sem filtro de status (quando o usuário limpa "Todos"): OS cancelada e orçamento entram na receita. Ação imediata: cancelada nunca entra na receita. Excluir orçamento é recomendação, a confirmar em D1. Fontes: CST RPT-08; FIN FR-08. |
| BL-19 | P1 | A | A | M | M | Premissa a validar | 2 | Status "partial" é tratado como "pending" em todos os filtros. Efeitos: OS com recebimento parcial entra inteira em Devedores (sem parcela); Total pago de Clientes ignora parcial; em Custos, filtro "Pago" tira a OS parcialmente paga da receita. Validar como o recebimento parcial de OS sem parcela é gravado. Fontes: CLI RPT-06; FIN FR-15, FR-02, FR-03 (parte Total pago); CST RPT-11 (parte). |
| BL-20 | P1 | A | A | M | M | D1 (orçamento) | 2 | Clientes: "Receita total" e ticket incluem orçamento e OS abertas (só cancelada é excluída). Total pago ignora recebimento parcial (ver BL-19). Fontes: CLI RPT-02 (parte Clientes); FIN FR-03. |
| BL-21 | P1 | M | M | S | B | — | 1 | Itens vendidos: item com total_amount = 0 (brinde ou 100% de desconto) vira unit_price × quantidade na listagem. O export mantém 0. Os dois devem ser iguais. Fontes: CLI RPT-09. |
| BL-22 | P1 | A | A | M | M | — | 1 (total de Comissões); 2 (demais) | Paridade tela x exportação. Comissões: rodapé soma bônus junto com comissão; regras diferentes da tela (bônus sem OS; sortBy order ignorado; "Desconhecido" x "Unknown"). Funcionários: rodapé só comissão, linhas incluem bônus e canceladas. Itens: quantidade padrão 0 no export e 1 na tela; descrição e busca diferentes; valores sem roundMoney; comissão reimplementada (risco de drift). Compras: status sem whitelist; subtítulo com período incompleto. Fontes: COM RC-05, RC-06, RC-11; CLI RPT-10; FIN FR-13 (parte número); CST RPT-14. |
| BL-23 | P1 | A | M | M | M | D7 (decidido: C; Funcionários só pela data de conclusão) | 1 (dateFrom maior que dateTo, datas inválidas); 2 (regra de intervalo) | Intervalo de datas com regras diferentes. Só "de": Comissões = dia único; Compras = aberto; Fornecedores e export = dia único; Funcionários = aberto. Datas inválidas são ignoradas em silêncio e o relatório volta ao período completo. Overview itera dia a dia sem limite. Fontes: COM RC-02; CST RPT-07; CLI RPT-17; SEG REP-08. |
| BL-24 | P2 | M | M | M | M | D8 (decidido: B) | 2 | Comissões no modo "pagamento": pendentes sem payment_date entram em qualquer período. O KPI "Pendentes" não reconcilia com o filtro de data. Fontes: COM RC-09. |
| BL-25 | P2 | M | M | S | B | — | 2 | Clientes, drill-down (slideover): usa só datas, ignora os filtros de status ativos; o detalhe não tem total pago; o valor pode diferir da linha clicada. Fontes: CLI RPT-07. |
| BL-26 | P2 | M | M | S | B | — | 2 | Itens mais vendidos: ranking por linha de OS, não por item (o mesmo produto em três OS aparece três vezes). Título não diz que a ordem é por quantidade. Fontes: CLI RPT-15; CLAR RC-20. |
| BL-27 | P2 | A | M | M | M | D1 (desconto e impostos) | 2 | Base de OS em Itens vendidos e Clientes: Itens soma o item sem desconto e impostos da OS, e o summary inclui canceladas e orçamentos. Overview e Clientes usam total_amount da OS. OS sem cliente entra como cliente vazio em "Clientes ativos". Fontes: CLI RPT-02 (parte Itens), RPT-08, RPT-14, RPT-16; CLAR RC-08 (parte). |
| BL-28 | P2 | M | M | S-M | M | — | 2 | Agregações por nome ou descrição livre, em vez de id: gráfico de Comissões por nome (homônimos somam; orfãos viram "Unknown"); gráfico de Compras por nome de fornecedor; compras sem fornecedor somem em Fornecedores; quantidade 0 vira 1 nos itens de fornecedor. Fontes: COM RC-07; FIN FR-12; CST RPT-06, RPT-16. |
| BL-29 | P2 | M | M | S | B | — | 1 | Comissões: seletor de Funcionários exclui desligados (filtro de termination_date). Não dá para auditar comissão histórica de ex-funcionário em Funcionários. Incluir desligados ou usar a lista já retornada pelo relatório. Fontes: COM RC-08. |
| BL-30 | P3 | B | M | S | B | Confirmar com PO | 2 | Painel: contadores incompletos. "Em aberto" ignora waiting_for_part; "agendamentos de hoje" conta cancelados e concluídos. Fontes: CLI RPT-12 (parte contadores). |
| BL-31 | P1 | A | A | S (após investigação) | M | — | 1 (investigar); 2 (corrigir) | Recebimento de parcela já paga grava due_date = data da parcela em financial_transactions (process-payment.post.ts), enquanto o payment_date da parcela usa a data efetiva. Se a interface permite data diferente, o Fluxo de Caixa põe o caixa no mês do vencimento. Impacto depende de a UI permitir isso (hipótese). Encaminhar ao Tech Lead e ao data-integrity-auditor para confirmar. Fontes: FIN FR-07. |
| BL-32 | P3 | M | B | S | M | Recomendação (D1) | 3 | Comparação "mês anterior" e "trimestre anterior" usa o mês do início e ignora o fim do período. Período de 10 dias é comparado com mês inteiro. Fontes: CST RPT-15. |
| BL-33 | P1 | A | A | L | A | D1, D9 | 3 | Compras de peças não entram em Custos nem no Fluxo de Caixa. Pagar fornecedor nunca reduz o caixa exibido. Em Lucro pelas OS só entra total_cost_amount da OS (competência). Risco de dupla contagem se a decisão for somar; validar vínculo financial_transaction_id. Fontes: CST RPT-03; FIN FR-11. |
| BL-34 | P2 | M | M | M | M | D9 | 3 | Devoluções de compra (purchase_returns) não abatem total comprado em Compras e Fornecedores. Fontes: CST RPT-12; FIN FR-11 (parte). |
| BL-35 | P0 | A | A | L | A | D1 | 3 | Base única de receita e lucro. Hoje: Visão Geral mistura competência (OS por entrada) com caixa (despesa paga por vencimento); Custos mistura OS filtrada por pagamento com despesas pagas e pendentes; Lucro modo caixa usa vencimento (não data de pagamento); Painel usa OS concluídas no mês; Clientes inclui orçamentos. Overview tem itemsCost calculado e não usado. Fontes: CLI RPT-11; CST RPT-02, RPT-09, RPT-11; FIN FR-01, FR-09; CLAR RC-01, RC-02, RC-09 (data de referência da OS). Execução bloqueada por D1; pedir a decisão agora. |

### 4.3 Processamento e performance (P)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-36 | P1 | M | A | S | B | — | 1 | Paginação sem ordem total: ORDER BY em uma coluna não única e sem desempate. Com mais de 1.000 linhas, páginas podem repetir ou pular registros e totais ficam errados (hipótese, não reproduzida). Acrescentar .order('id') como desempate. Fontes: PERF-02. |
| BL-37 | P2 | M | M | S | B | — | 1 | Busca sem debounce: cada tecla dispara um relatório completo (hipótese; input não lido). Usar debounce de 400 ms ou buscar no Enter. Fontes: PERF-07. |
| BL-38 | P2 | M | M | S | B | — | 1 (após medir) | Cálculo de comissões por OS com filtro O(n·m) em memória (employee-commission-report). Trocar por Set ou busca em lote. Medir antes e depois. Fontes: PERF-04. |
| BL-39 | P2 | M | M | M | M | — | 3 | Exportações e relatórios sem limite de período ou linhas: PDF em memória com base64 em JSON; loops diários sem teto; sem rate limit verificado. Limitar e avisar antes de bloquear exports grandes que existem hoje. Fontes: SEG REP-06; PERF-05; CST RPT-18; CLI RPT-17 (parte). |
| BL-40 | P1 | A | M | L | M | — | 3 | Carga integral por requisição: todo relatório lê a tabela inteira da organização e filtra em JS (overview, dashboard, profit, debtors, comissões, funcionários). Custo cresce com o histórico, não com o período. Migrar filtro de período para o banco e fazer paridade numérica antes. Não há medição de volume; priorizar após BL-54. Fontes: PERF-01; PERF-03 (refetch por página); COM RC-15 (carga total em memória). |
| BL-41 | P2 | M | M | M | M | — | 3 | Payload e detalhes: includeRawData (ver BL-05); listas de filtro repetidas em toda página; slideovers de detalhe reexecutam o relatório inteiro; softRefresh dispara uma requisição por página carregada. Endpoints de detalhe por id e listas de filtro em endpoint separado. Fontes: PERF-06; PERF-08; PERF-03 (softRefresh). |
| BL-42 | P3 | M | B | M | B | — | 4 | Índices candidatos: service_orders (organization_id, created_at) e financial_transactions (organization_id, type, status, due_date). Só criar após medir com EXPLAIN em volume realista. Fontes: PERF-11. |

### 4.4 Melhorias funcionais (M)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-43 | P3 | B | B | S | B | — | 4 | Comissões: summary com aliases duplicados (total e totalCommissions, paid e totalPaid etc.) e count que inclui bônus e canceladas. Confirmar consumidores; remover ou documentar. Fontes: COM RC-12. |

### 4.5 Clareza para o dono (C)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-44 | P1 | A | A | S | B | Validar texto com donos | 1 | Rótulos provisórios, sem mudar valor: "Lucro líquido" ganha subtítulo com a base; Comissões "Pendentes - a receber" vira "a pagar ao funcionário" (Compras já diz "a pagar"); "Venda líquida" de Funcionários vira "Venda menos peças"; "Unknown" vira "Item sem descrição"; status de OS cancelada e vencida com rótulo (hoje cai no código cru). Fontes: CLAR RC-01, RC-02, RC-05, RC-07, RC-14, RC-19; COM RC-14. |
| BL-45 | P1 | A | A | S-M | B (texto) / A (cálculo) | D1 (cálculo) | 1 (texto); 3 (cálculo) | Explicar os modos e as bases. Modo OS desconta só peças mas a descrição diz "receita menos custos"; modo Caixa e modo OS não têm explicação; filtros de status mudam de sentido conforme o modo; "Pelas OS" ignora pagamento por padrão. Na Onda 1, só texto. Na Onda 3, o cálculo segue D1. Fontes: CLAR RC-03, RC-04; CST RPT-02 (parte rótulo). |
| BL-46 | P1 | M | M | M | B | Validar termos com donos | 1 | Glossário e tooltips padronizados e um nome por conceito (Receita bruta, Faturamento, Receita total, Venda bruta, Total gasto). Termos: margem, ticket médio, faturada, competência, caixa, "pp", cliente ativo. Fontes: CLAR RC-02 (glossário), RC-06, RC-07, RC-14 (tooltip). |
| BL-47 | P2 | M | M | S | B | — | 1 | "pp" na variação de margem: a conta é variação relativa em %, mas o rótulo diz pontos percentuais. Corrigir cálculo para diferença em pp (se o rótulo for mantido) ou trocar o rótulo. Fontes: CST RPT-10; CLAR RC-06 (parte). |
| BL-48 | P2 | M | M | M | B | — | 2 | Devedores: definir "Em dia" e "Pendente"; trocar a coluna "Itens" (contagem de pendências) por dado útil; mostrar o atraso mais antigo em dias. Fontes: CLAR RC-13. |
| BL-49 | P2 | M | M | S | B | — | 2 | Comissões: colunas com muitas datas e siglas ("Pgto OS", "Status Com.", Referência, Entrada OS, Pagamento). Dizer qual data filtra a lista e expandir siglas. Fontes: CLAR RC-15. |
| BL-50 | P2 | M | M | M | B | D1 (texto de resumo) | 3 | Comparativo, frases-resumo e estados vazios. Visão Geral sem comparativo; "Sem base anterior" e "Novo" pouco claros; estados vazios genéricos que mostram zeros; resumo em uma frase por relatório (proposta do CLAR, não aprovada). Fontes: CLAR RC-11, RC-16; CLAR seção "Resumos em uma frase" e "Estados vazios sugeridos". |
| BL-51 | P2 | M | M | M | B | D6 (decidido: A; falta validar com donos) | 3 | Alertas acionáveis e limiares: cores de margem (40% e 20%) e lista de alertas (vendido x recebido, lucro negativo, queda de margem, atraso acima de 30 dias, comissão pendente alta, categoria acima de P%). Nenhum limiar foi validado pelo PO. Fontes: CLAR RC-12 e seção "Alertas acionáveis". |
| BL-52 | P2 | M | B | S | B | — | 1 | Textos de métrica: margem com receita zero mostra "-" e não 0,0%; "Clientes ativos" vira "Clientes atendidos" (ou explicar); ticket médio com fórmula escrita. Fontes: CLAR RC-08 (nome), RC-10, RC-17. |
| BL-53 | P3 | B | B | S | B | — | 2 | Hierarquia da tela: 8 KPIs iguais sem ordem; Lucro abre com bloco de comparação antes dos números; "Itens mais vendidos" com título por quantidade. Fontes: CLAR RC-18, RC-20 (parte título). |

### 4.5b Datas e classificação decorrentes de D1 (conclusão da OS, pagamento da despesa, categoria)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-56 | P1 | A | A | M | M | D1 (1.3a, 1.3b) | 1 (gravar a data); 3 (relatórios passam a usar) | Gravar `service_orders.completion_date` quando a OS entra em completed, invoiced ou delivered pela primeira vez (dia civil BRT), em `server/api/service-orders/index.post.ts`, junto da transição que já existe. Se já houver data, não regravar. No recuo de status, perguntar ao usuário se mantém ou limpa a data, com mensagem de impacto (1.3a), e registrar a escolha no histórico. Carga das OS antigas: migration que copia `entry_date` para `completion_date` nas OS concluídas sem data (1.3b, decidido). Só depois os relatórios trocam a data de entrada pela de conclusão (BL-35). Gravar a data já na Onda 1 permite acumular dados corretos. Premissa: o campo hoje é sempre nulo (verificado no código, não no banco). Fontes: CLAR RC-09; decisão D1.3. |
| BL-57 | P1 | A | A | M | M | D1 (1.6) | 1 (gravar a data); 3 (Caixa passa a usar) | Despesas pagas sem data de pagamento. Criar `financial_transactions.payment_date` (data civil BRT), gravada quando o status vira `paid` e limpa se voltar; carga das despesas pagas antigas com a data de vencimento como aproximação (mesmo critério de 1.3b); cobrir todos os caminhos que marcam como paga (baixa manual, recorrência, pagamento de compra e de comissão). Hoje Visão Geral e Lucro (modo caixa) usam `due_date` (CST RPT-09; FIN FR-09). Premissa: ausência da coluna verificada só nas migrations. Fontes: decisão D1.6. |
| BL-58 | P2 | M | M | S-M | B | D1 (1.6a) | 3 | Classificar a categoria de despesa (fixa, variável etc.) no cadastro em `financial_categories`, para o Custos agrupar e exibir melhor. Dois campos: "Comportamento" (Fixa, Variável, Sem classificação) e "Grupo" (Pessoal, Instalações e utilidades, Operacional, Impostos e taxas, Marketing, Investimento, Retirada do sócio, Outros, Sem classificação), decidido em 1.6a (B2). Inclui: colunas no banco com restrição de valores, tela de cadastro de categoria, classificação das categorias padrão, aviso para classificar as demais, agrupamento no Custos e Investimento e Retirada fora do Resultado. Fontes: pedido do stakeholder. |

### 4.6 Enabler e documentação (E)

| ID | Prio | Valor | Exposição | Esforço | Risco mudança | Decisão | Onda | Item e fontes |
|---|---|---|---|---|---|---|---|---|
| BL-54 | P1 | A | A | M | B | — | 1 (início, junto das correções) | Testes de regressão e paridade. Fixture única com OS completed, cancelled, estimate, partial, parcelas, despesas, comissões, bônus e compras. Testes de paridade: mesmo filtro, mesmo número entre Overview, Custos, Lucro, Clientes, Itens, Painel e exports. Hoje não há teste de handler de Custos, Compras, Fornecedores, export, Clientes e Itens. Obrigatório antes de BL-10, BL-12, BL-35 e BL-40. Fontes: CST RPT-20; CLI (cobertura, seção de testes); CST RPT-02 (consistency test). |
| BL-55 | P3 | B | B | S | B | — | 4 | Documentação e imports: docs/reports/profit-report.md desatualizado (impostos, referências, "Custos não mudou"); imports implícitos que quebram teste unitário de handler. Fontes: CST RPT-19; CLI RPT-19. |

---

## 5. Decisões que o stakeholder precisa tomar

Cada decisão tem opções e uma recomendação. A recomendação é proposta do PO e não aprovação. Decisões tomadas pelo stakeholder são marcadas "DECIDIDO" com a data. Em 2026-11-17: **D1 a D9 todas decididas.** Pontos que continuam em aberto: ver a seção "Decisões em aberto após D1 a D9" na seção 10.

### D1. Definição única de receita e lucro (bloqueia BL-18, BL-20, BL-27, BL-33, BL-35, BL-45, BL-50)

Perguntas que precisam de resposta:
1. Base: competência (pelo serviço) ou caixa (pelo dinheiro que entrou e saiu)?
2. Valor: bruto ou líquido (descontos, impostos, comissão)?
3. Data de referência da OS: data de entrada (hoje no Overview e no Lucro) ou data de conclusão/entrega? Hipótese a validar: o sistema pode não ter data de conclusão confiável.
4. Status: orçamento e OS cancelada sempre fora? Recomendação: sim, sempre fora.
5. Custo de peças: entra no resultado pela OS (total_cost_amount) ou pelo pagamento da compra? Não pode entrar nas duas formas (dupla contagem).
6. Despesas: entram pelo vencimento, pela data de pagamento ou pela competência?
7. Taxa de maquininha: é custo que o relatório deve descontar? (hipótese da auditoria financeira: hoje nenhum relatório desconta.)

Opções:
- **A. Duas medidas nomeadas.** "Faturamento" (vendido, por competência, sem orçamento e cancelada, bruto com descontos e impostos mostrados à parte) e "Caixa" (entrou e saiu, pela data de pagamento). Um "Resultado" só aparece com a lista de custos que entraram.
- **B. Só caixa.** Recebido menos pago, pela data de pagamento. Simples para o dono, mas depende de lançar pagamentos na data certa e não mostra o serviço.
- **C. Só competência.** Vendido menos custo de peças e comissão menos despesas pela competência. Exige data de competência para despesas, que hoje é o vencimento.

**Recomendação: A.** Separa vendido e caixa, que é a confusão central do dono (CLAR RC-01, RC-02), e segue a regra do projeto de não confundir receita, caixa e lucro. Para o "Resultado", sempre mostrar as linhas somadas e os custos excluídos.

**DECIDIDO (2026-11-16), parte 1 (modelo): opção A, duas medidas nomeadas** ("Faturamento" por competência e "Caixa" pela data de pagamento; "Resultado" só com a lista de custos que entraram). Decidido pelo stakeholder, conforme a recomendação do PO.

Sub-perguntas da D1 (ainda abertas, respondidas uma a uma):
- 1.2 Valor: **DECIDIDO (2026-11-16): bruto, com descontos e impostos mostrados à parte** (opção A). O Faturamento é o total dos itens e serviços; descontos e impostos aparecem em linhas separadas, e o líquido é a diferença. Comissão e custo de peças não entram no Faturamento; só no "Resultado" (ver 1.5 e 1.6).
- 1.3 Data de referência da OS: **DECIDIDO (2026-11-16): data de conclusão** (proposta do stakeholder). Motivo: o dono lança os pagamentos quando a OS está concluída, e a data de entrada faz a OS aberta em um mês e concluída no seguinte cair no mês errado (CLAR RC-09). Regra: ao entrar em `completed`, `invoiced` ou `delivered` pela primeira vez, gravar `completion_date` (dia civil de São Paulo). Novo item BL-56. Evidência verificada no código (2026-11-16):
  - `service_orders.completion_date` existe (tipo `date`, nulo, com índice), mas nenhum endpoint, tela ou gatilho do banco a grava. Só a criação da OS repassa o valor existente (`index.post.ts:158`). Na prática ela é sempre nula. Dados reais do banco não foram consultados.
  - O status muda por um único caminho: `POST /api/service-orders` com `orderId` (`index.post.ts`), que já detecta a transição para status liberável (`isCommissionReleasableStatus`: completed, invoiced, delivered) e já tem controle de concorrência. É o ponto natural para gravar a data. Cancelamento tem rota própria.
  - O recebimento (`process-payment` e `receive-extra-payment`) exige `status = completed` (linhas 73 e 62), então a data de conclusão sempre vem antes do pagamento.
  - O status pode recuar (a whitelist permite) e pode pular de etapa; a regra de recuo e a carga das OS antigas estão em aberto (1.3a e 1.3b).
- 1.3a Recuo de status (concluída volta para em andamento): **DECIDIDO (2026-11-16), proposta do stakeholder:**
  - Ao recuar, o sistema pergunta ao usuário se quer **manter** ou **limpar** a data de conclusão, com mensagem explicando o impacto (a OS sai do faturamento do mês da conclusão se a data for limpa; permanece nele se for mantida).
  - Se a OS já tem `completion_date`, ela **nunca é regravada** automaticamente. Só é gravada quando está vazia (primeira conclusão, ou depois de o usuário limpar).
  - Requer tela de confirmação no recuo e o servidor receber a escolha (a API hoje não tem esse parâmetro). Registrar a escolha no histórico da OS (`service_order_events`).
  - Texto da mensagem de impacto: a validar com o PO (rascunho: "Esta OS está contada no faturamento de <mês>. Manter a data mantém o valor nesse mês; limpar remove a OS do faturamento até ser concluída de novo.").
- 1.3b OS antigas já concluídas sem data: **DECIDIDO (2026-11-16): opção A, usar a data de entrada como aproximação.** Uma migration única grava `completion_date = entry_date` só nas OS com status completed, invoiced ou delivered e `completion_date` nula. Os números históricos não mudam (hoje os relatórios já usam a entrada) e as OS novas passam a ter a data real. Cuidados para a execução: migration reversível com rollback (a migration deve registrar quais OS foram preenchidas, para poder desfazer), sem tocar em OS que já tenham data, e marcar que a data é aproximada (ex.: evento no histórico ou coluna de origem), a definir com o Tech Lead.
- 1.4 Status: **DECIDIDO (2026-11-16): opção A, só entram OS concluídas, faturadas ou entregues** (completed, invoiced, delivered). Orçamento, aberta, em andamento, aguardando peça e cancelada ficam fora do Faturamento. Coerente com a data de conclusão (1.3). OS em andamento podem ter indicador à parte ("em produção"), fora do Faturamento; a criar só se o PO pedir. Resolve a parte "orçamento" de BL-18, BL-20 e BL-27.
- 1.5 Custo de peças: **DECIDIDO (2026-11-16): opção A, pelo custo gravado na OS (`total_cost_amount`), na data de conclusão.** O Resultado da OS é faturamento menos peças menos comissão, por competência. O pagamento da compra ao fornecedor nunca soma no Resultado (evita dupla contagem). Se a compra paga aparece como saída no Caixa fica em D9 e BL-33 (hoje não aparece). Limite conhecido: o Resultado depende de o dono preencher o custo das peças na OS. Nota: o PO recomendava a opção C (A + compra paga como saída no Caixa); o stakeholder escolheu A, e a parte do Caixa segue em aberto.
- 1.6 Despesas: **DECIDIDO (2026-11-16): opção A, pelo caixa, na data de pagamento, só as pagas.** Conta pendente não reduz o Caixa e aparece à parte como "a pagar". Achado na verificação (2026-11-16): `financial_transactions` **não tem coluna de data de pagamento**. Só tem `due_date` (vencimento) e `status` (paid, pending, cancelled); nenhuma migration posterior adiciona `payment_date` ou `paid_at` (busca nas migrations, não consultei o banco). Por isso hoje o Caixa só pode usar o vencimento. Para cumprir a decisão é preciso criar e gravar a data de pagamento (BL-57).
- 1.6a Classificação da categoria de despesa (ideia do stakeholder): hoje `financial_categories` tem só nome, tipo (income/expense), ícone e cor; o relatório de Custos não diz se a despesa é fixa ou variável. **DECIDIDO (2026-11-16): formato B2, dois campos no cadastro da categoria: "Comportamento" e "Grupo"** (BL-58). Substitui a escolha anterior (B1, um campo só), por decisão do stakeholder.

  - **Comportamento:** Fixa (valor parecido todo mês), Variável (muda com o movimento) ou Sem classificação.
  - **Grupo** (proposta de valores, a ajustar na validação): Pessoal (salários, encargos, comissões, bônus), Instalações e utilidades (aluguel, energia, água, internet), Operacional (material de consumo, frete, ferramenta de uso diário), Impostos e taxas (tributos, taxa de maquininha, tarifas), Marketing (anúncios, brindes, material gráfico), Investimento (máquina, reforma, equipamento), Retirada do sócio (pró-labore, retiradas pessoais), Outros, Sem classificação.
  - Exemplo do ganho: salário é Pessoal e Fixa; comissão é Pessoal e Variável.
  - **Entra no Resultado do mês?** Sim, para todos os grupos, exceto **Investimento** e **Retirada do sócio**, que aparecem à parte e ficam só no Caixa. Nesses dois grupos o comportamento não se aplica.

  Regras: o Custos pode agrupar por comportamento e por grupo. Investimento e Retirada do sócio ficam no Caixa, mas fora do Resultado. As categorias padrão do sistema já nascem classificadas (lista exata a conferir com o Tech Lead; as padrão inferidas das regras do banco são aluguel, salários, fornecedores, impostos, marketing e outros). As personalizadas e as já existentes começam como "Sem classificação". O custo das peças da OS não passa por estes grupos (vem da OS, 1.5). "Impostos e taxas" prepara a 1.7 (taxa de maquininha). Lista de valores sujeita a ajuste fino na validação com donos de oficina.
- 1.7 Taxa de maquininha: **DECIDIDO (2026-11-17): opção A, não desconta agora; os relatórios avisam "não inclui taxa de maquininha".** Faturamento e Caixa seguem como estão. A evolução (descontar a taxa) fica registrada como pendência em `docs/engineering/pending.md` (RPT-1), para ser vista depois. Achado na verificação (2026-11-17, leitura de migrations e busca no código; não executado nem testado): o sistema **já tem** `payment_terminals.rates` (taxa em % por número de parcelas, por maquininha) e `service_orders.terminal_fee_amount` (valor da taxa na OS, padrão 0). Não confirmei se algum fluxo calcula e grava essa taxa, nem se os valores existentes no banco são confiáveis. Isso torna a evolução viável sem cadastro novo, mas exige verificar o cálculo e os dados antes.

### D2. Acesso às comissões dos colegas (BL-04)

Hoje, quem tem reports.sales ou reports.employees vê comissão de todos os funcionários, sem reports.commissions.

Opções:
- **A. Manter e documentar.** Quem vê o relatório de vendas vê a comissão de todos.
- **B. Ocultar a comissão sem reports.commissions.** Relatório mostra venda e peças, sem o valor de comissão para quem não tem a permissão.
- **C. Criar escopo "só as próprias comissões".** Exige nova permissão ou papel no catálogo; maior esforço.

**DECIDIDO (2026-11-17): opção A, manter e documentar.** Quem tem `reports.sales` ou `reports.employees` continua vendo a comissão de todos. Nada muda no código por esta decisão; BL-04 deixa de ser correção e vira apenas documentação do comportamento atual. Motivo do stakeholder: mais adiante deve existir uma "visão do funcionário" em que ele vê só as coisas dele (escopo das próprias comissões, opção C), tratada depois. Registrado como pendência em `docs/engineering/pending.md` (RPT-2), relacionada a AC-D1 (ficha do funcionário). Risco aceito: dado de remuneração visível a quem tem acesso a vendas ou funcionários.

Recomendação original do PO (não adotada): B. Remuneração é dado sensível e a permissão específica já existe. Atenção: quem hoje só tem reports.sales perde a coluna; avisar antes e decidir quem recebe reports.commissions. Não há escopo "só as próprias" no catálogo atual (SEG REP-04).

### D3. Gate de plano para Compras, Fornecedores e export de compras (BL-03)

Hoje: Clientes, Overview, Custos e Lucro têm gate de plano; Compras, Fornecedores e export de compras não têm. Não há vazamento entre organizações; o problema é de licença.

Opções:
- **A. Manter sem gate.** Coerente com a lista atual; sem risco de bloquear cliente.
- **B. Gatear como os demais relatórios.** Exige matriz de planos definida; pode bloquear cliente existente.
- **C. Gatear só o export.** Meio termo, mas cria a mesma situação que BL-01 em outro relatório.

**DECIDIDO (2026-11-17): opção A, manter sem bloqueio por enquanto.** Motivo do stakeholder: vai haver uma revisão da licença (matriz de planos), e o bloqueio só faz sentido depois dela. Registrado como pendência em `docs/engineering/pending.md` (RPT-3). BL-03 fica parado até a revisão. A correção da chave `'costs'` nos relatórios de lucro continua como tarefa técnica separada.

Recomendação original do PO (adotada): decidir a matriz de planos antes; enquanto isso, manter A. Se a matriz colocar Compras em plano pago, aplicar B com aviso prévio e prazo. Corrigir a chave 'costs' dos relatórios de lucro é tarefa técnica separada.

### D4. Painel (dashboard-stats) sem permissão de relatório (BL-02, BL-30)

Hoje, qualquer membro vê faturamento bruto do mês e OS recentes.

Opções:
- **A. Manter aberto a todos os membros.**
- **B. Omitir valores financeiros (faturamento, total de OS) sem reports.view ou financial.read; manter contadores operacionais.**
- **C. Responder 403 na rota inteira.** Quebra a tela inicial de quem não tem a permissão.

**DECIDIDO (2026-11-17): opção B.** O Painel omite os valores financeiros (faturamento do mês e total de OS) de quem não tem a permissão de relatórios (`reports.view`) nem a de financeiro (`financial.read`); os contadores operacionais (OS em aberto, agendamentos) continuam para todos os membros, e a tela inicial não quebra. Os códigos `reports.view` e `financial.read` existem no código (ex.: `requireOrgPermission(..., 'reports.view')` em `overview.get.ts`; `ActionCode.FINANCIAL_READ` no app); a lista exata a conferir com o Tech Lead. Quem vê o faturamento passa a depender só das permissões já concedidas, sem papel especial para técnico ou atendente: se um deles tem uma dessas permissões, vê o valor. Efeito a avisar antes de subir: usuários sem essas permissões deixam de ver o faturamento do Painel. Aplicar também a regra de data da D1 (data de conclusão) ao faturamento do Painel, hoje por data de entrada (`dashboard-stats.get.ts`, linhas 115 a 119); isso entra na BL-35.

Recomendação original do PO (adotada): B. Preserva a tela inicial e protege o número de faturamento.

### D5. Parcela cancelada em Devedores (BL-17)

Hoje, parcela cancelada desaparece do cálculo: a dívida some sem aparecer em nenhum total (FIN FR-05). Exemplo: OS de 1.000, parcela paga de 400 e parcela cancelada de 600; o relatório mostra 0 a receber.

Opções:
- **A. Cancelada não é dívida.** Sai do saldo a receber, mas aparece como "cancelado" em um total à parte.
- **B. Cancelada continua a receber até ser regularizada.**
- **C. Cancelada foi substituída por nova parcela.** Só exibe a nova; a antiga some do relatório (igual ao atual, mas explícito).

**DECIDIDO (2026-11-17): opção A.** Parcela cancelada não é dívida: sai do saldo a receber e aparece como "cancelado" em um total à parte em Devedores (por cliente, por OS e no resumo), nunca some sem aviso. O significado de "cancelar parcela" para o negócio (erro de lançamento, renegociação, perdão) não foi informado e segue sem ser inferido do código; a opção A atende erro e perdão, e em renegociação a parcela nova aparece normalmente como a receber. BL-17 pode ser executado na Onda 2.

Recomendação original do PO (adotada): A, com total "cancelado" visível. Não é aceitável sumir sem aviso em nenhuma das opções. Antes de decidir, o negócio precisa dizer o que "cancelar parcela" significa (erro de lançamento, renegociação, perdão). Essa resposta não pode ser inferida do código.

### D6. Limiares de alerta e cores (BL-51)

Valores hoje sem validação: margem verde acima de 40% e vermelha abaixo de 20%; alerta de atraso acima de 30 dias; queda de margem em X pp; comissão pendente alta; categoria acima de P% do total; vendido muito acima de recebido.

Opções:
- **A. Valores fixos do produto, validados com 3 a 5 donos de oficina antes de publicar.**
- **B. Configuráveis por organização.** Mais esforço e uma tela a mais.
- **C. Sem alertas; só informação.**

**DECIDIDO (2026-11-17): opção A.** Valores fixos do produto, validados com 3 a 5 donos de oficina antes de publicar. Até a validação, os limites ficam como "proposta" e não aparecem como regra de negócio. Os valores listados acima continuam sem validação. A opção B (configurável por organização) só volta se a validação mostrar limites diferentes entre oficinas. A validação com os donos não foi agendada nem tem responsável definido. BL-51 segue na Onda 3.

Recomendação original do PO (adotada): A. Publicar como "proposta" até validação; não apresentar como regra de negócio. B só se a validação mostrar que cada oficina tem limiar diferente.

### D7. Regra de intervalo de datas e referência de data em Funcionários (BL-23)

Opções para "só data inicial":
- **A. Dia único** (comportamento atual de Comissões e Fornecedores).
- **B. Aberto até hoje ou sem limite** (comportamento atual de Compras e Funcionários).
- **C. Exigir as duas datas;** API responde 400 com mensagem clara.

Sub-decisão: Funcionários ganha a escolha de referência de data (entrada da OS, referência, pagamento) como Comissões tem hoje?

**DECIDIDO (2026-11-17), regra do intervalo: opção C, exigir as duas datas.** Se faltar uma das duas, a API responde 400 com mensagem clara, em todos os relatórios e exports. Datas inválidas e "de" maior que "até" também passam a dar 400, em vez de serem ignoradas em silêncio. Antes de subir, verificar se algum link, tela ou atalho envia só uma data (premissa não verificada) e avisar sobre links antigos. **DECIDIDO (2026-11-17), sub-decisão, referência de data em Funcionários: opção B, só a data de conclusão da OS, sem escolha** (coerente com a D1.3 e o BL-56). Consequência a tratar: Comissões continua com a escolha entre entrada da OS, referência e pagamento, então os dois relatórios podem divergir para o mesmo funcionário e período se Comissões não usar a conclusão. Se o stakeholder quiser que batam, é preciso decidir a data de Comissões (pergunta ainda não feita; fica como pendência no BL-22 e no US-05). Funcionários só poderá usar essa data depois de o BL-56 gravar a `completion_date`.

Recomendação original do PO (adotada): C (simples de explicar ao dono e evita número diferente em links antigos). Para Funcionários, recomendar a mesma escolha de data de Comissões, para os dois relatórios baterem.

### D8. Comissões pendentes sem data de pagamento (BL-24)

No modo "data de pagamento", comissões pendentes (ainda não pagas) não têm data e hoje entram em qualquer período.

Opções:
- **A. Manter** (aparecem em qualquer período), com rótulo explícito.
- **B. Mostrar em um grupo "Pendentes sem data", fora dos totais do período.**
- **C. Excluir do modo pagamento.**

**DECIDIDO (2026-11-17): opção B.** No modo "data de pagamento", as comissões pendentes (sem data de pagamento) aparecem num grupo separado, "Pendentes sem data", em destaque e **fora** dos totais do período. O total do período fica só com o que foi pago nele, e o indicador "Pendentes" passa a reconciliar com o grupo. Os pendentes continuam visíveis em qualquer período escolhido. Resolve BL-24 (Onda 2); o rótulo "a pagar ao funcionário" segue o BL-44.

Recomendação original do PO (adotada): B. Pendente é valor a pagar hoje; não deveria mudar com o período, mas também não deve inflar um total "do período".

### D9. Compras: devoluções e fornecedor ausente (BL-33, BL-34)

Opções para devoluções:
- **A. Bruto,** rotulado "comprado bruto".
- **B. Líquido,** descontando purchase_returns.
- **C. Mostrar os dois,** rotulados.

Para compra sem fornecedor, **recomendação:** manter um grupo explícito "Sem fornecedor" nos dois relatórios (hoje some em Fornecedores).

**DECIDIDO (2026-11-17), devoluções: opção C, mostrar os dois, rotulados** (comprado bruto, devolvido e líquido) em Compras e em Fornecedores, descontando `purchase_returns`. **DECIDIDO (2026-11-17), compra sem fornecedor: opção A, grupo explícito "Sem fornecedor" nos dois relatórios** (Compras e Fornecedores), para os totais baterem. **D9 decidida por completo.** BL-34 e a parte de fornecedor ausente do BL-28 podem ser executados na Onda 3 (BL-33, sobre compra no Caixa, ainda depende de a compra paga aparecer ou não como saída: ver RPT-1 e 1.5).

Recomendação original do PO (adotada): **C.** Vincula-se a D1 para decidir se compra entra no resultado ou no caixa.

---

## 6. Ondas de entrega sugeridas

Ordem por valor, risco e dependência de decisão. Não são datas. Cada onda só começa quando a anterior tiver testes passando.

**Onda 1: quick wins sem decisão de produto (fazer primeiro)**
- Testes de base junto: BL-54 (início).
- Segurança e acesso: BL-01, BL-05 (após verificar consumidores), BL-06, BL-07, BL-08.
- Correções de regra já declaradas no código: BL-10, BL-12, BL-13, BL-14, BL-16, BL-18 (só cancelada), BL-21, BL-22 (só o total de Comissões), BL-23 (só dateFrom maior que dateTo), BL-29, BL-31 (investigação), BL-36, BL-37, BL-38 (após medir).
- Datas e fuso (parte de "hoje" e "vencido"): BL-15.
- Confirmação com PO antes de publicar: BL-11 (ocultar lucro com filtro).
- Clareza sem mudar valor: BL-44, BL-45 (só texto), BL-46 (validar termos), BL-47, BL-52.

Resultado esperado: os números que o dono usa para cobrança e comissão batem entre telas e com o arquivo exportado, e os rótulos deixam a base explícita.

**Onda 2: decisões pequenas e correções que dependem delas**
- Decisões: D2, D4, D5, D7, D8. D3 segue sem mudança.
- Itens: BL-02, BL-04, BL-09, BL-17, BL-19, BL-20 (parte sem orçamento depende de D1), BL-22 (demais partes), BL-23 (regra de intervalo), BL-24, BL-25, BL-26, BL-27, BL-28, BL-30, BL-48, BL-49, BL-53.

**Onda 3: base única de receita, lucro e compras, e performance grande**
- Decisões: D1, D9, D6.
- Itens: BL-35 (P0), BL-33, BL-34, BL-45 (cálculo), BL-32, BL-50, BL-51, BL-39 (com aviso aos clientes), BL-40, BL-41, BL-03 (só se D3 mudar).
- Pré-requisito: BL-54 completo, com testes de paridade de receita entre Overview, Custos, Lucro, Clientes, Itens e Painel.

**Onda 4: otimização medida e limpeza**
- BL-42 (índices, só após medir), BL-43, BL-55.

---

## 7. Histórias de usuário: "explicar os números ao dono da oficina"

Frente de produto que cobre os itens de clareza e as correções de número visíveis. Os critérios são para validação do PO. A validação com donos de oficina é sugestão, não aprovada. Não foi definida métrica de sucesso.

**US-01. Ver a base de cada número.** Como dono, quero ver em uma linha sob cada número o que entrou nele e o que ficou de fora, para não confundir vendido, recebido e lucro. Itens: BL-44, BL-45, BL-46, BL-53.
- Dado que abro a Visão Geral, quando vejo "Faturamento", então há uma linha com o período, os status considerados e a frase "não inclui orçamentos nem OS canceladas".
- Dado que "Lucro líquido" ainda existe antes da D1, então o subtítulo diz a base e os custos incluídos.
- Mesmo conceito tem o mesmo nome em todas as telas (ver glossário de BL-46).

**US-02. Entender como o resultado foi montado.** Como dono, quero ver a soma que resulta no número, para saber de onde ele veio. Itens: BL-35, BL-45. Depende de D1.
- A soma das linhas do detalhe é igual ao total exibido, centavo a centavo.
- Cada linha tem a base (data e status).
- Itens excluídos aparecem como contagem ("3 orçamentos e 1 OS cancelada não entraram").
- No modo caixa, o rótulo fala em "entrou" e "saiu", não em "vendido".

**US-03. Separar vendido, recebido e a receber.** Como dono, quero saber quanto vendi, quanto recebi e quanto ainda falta receber, para saber quanto dinheiro entrou de fato. Itens: BL-19, BL-20, BL-35.
- Dado OS de 1.000 com 400 recebidos, então vendido = 1.000, recebido = 400 e a receber = 600.
- "A receber" é vendido menos recebido, no mesmo recorte de data e status.
- Recebimento parcial conta o valor recebido, não zero.

**US-04. Saber quem me deve e o que está em atraso.** Como dono, quero ver o que está vencido e o que está em dia, por parcela, para cobrar o que realmente venceu. Itens: BL-12, BL-16, BL-17, BL-48.
- Dado cliente com parcela vencida de 100 e parcela a vencer de 900, então em atraso = 100 e em dia = 900.
- Saldo residual exato, sem tolerância que esconda diferença.
- "Vencido há N dias" é calculado no dia civil de São Paulo.
- Parcela cancelada segue D5 e aparece como "cancelado", nunca some sem aviso.

**US-05. Saber quanto devo de comissão.** Como dono, quero ver o que devo a cada funcionário e que os totais batem entre telas, para pagar certo. Itens: BL-10, BL-22, BL-13, BL-29, BL-49.
- Comissão cancelada não entra em nenhum total.
- Total de Funcionários = total de Comissões, para o mesmo funcionário, período e filtro de data.
- O rótulo de "Pendentes" de comissão é "a pagar ao funcionário".
- Funcionário desligado aparece no seletor para consulta do histórico.

**US-06. Ter o mesmo número na tela e no arquivo.** Como dono, quero que PDF e CSV tenham os mesmos números da tela, para usar com contador ou com o funcionário. Itens: BL-22, BL-21, BL-54.
- Mesmos filtros geram os mesmos totais e a mesma ordem na tela e no arquivo.
- Rodapé do arquivo = KPI da tela.
- Item com total 0 (brinde ou 100% de desconto) continua 0 na tela e no arquivo.

**US-07. Saber quanto sobra em cada serviço.** Como dono, quero ver quanto sobra de cada OS depois das peças e da comissão, sem achar que inclui aluguel e salários. Itens: BL-18, BL-45.
- Texto fixo: "Não inclui aluguel, salários nem outras despesas".
- OS cancelada nunca entra na receita.
- Ao limpar o filtro de status, orçamento e cancelada ficam fora (orçamento conforme D1).

**US-08. Não ver lucro sem sentido ao filtrar.** Como dono, quando filtro uma categoria de despesa, não quero ver um lucro que não corresponde a esse filtro. Itens: BL-11.
- Com filtro de categoria ou busca, receita, lucro e margem não aparecem (ou aparecem como "não se aplica").
- A despesa filtrada continua aparecendo.
- Teste: o resultado sem filtro não muda quando o filtro é aplicado e removido.

**US-09. Entender os termos.** Como dono, quero explicação curta para margem, ticket médio, "pontos percentuais", "em dia" e "a receber". Itens: BL-46, BL-47, BL-48, BL-52.
- Cada termo tem tooltip ou glossário.
- Variação de margem usa "pontos percentuais" com valor coerente, ou "%" com o cálculo relativo.
- Margem com receita zero mostra "-", não 0,0%.
- "Clientes ativos" é renomeado ou explicado.

**US-10. Saber por que a tela está vazia.** Como dono, quando não há dados, quero o motivo e o que fazer. Itens: BL-50.
- Estado vazio com motivo e ação, por exemplo: "Nenhuma despesa paga no período. O filtro está em 'Pago'; inclua 'Pendente' para ver contas a pagar."
- Não mostrar só zeros.

**US-11. Comparar com o período anterior sem enganar.** Como dono, quero comparar com o período anterior sabendo qual base foi usada. Itens: BL-32, BL-50.
- O rótulo mostra as datas do período de comparação.
- "Sem dados no período anterior" substitui "Sem base anterior" e "Novo".
- A regra do tamanho do período de comparação segue a decisão do stakeholder (recomendação: mesmo tamanho).

**US-12. Receber alertas com limiar aprovado.** Como dono, quero ser avisado de situações que pedem ação. Itens: BL-51. Depende de D6.
- Alerta só aparece com limiar aprovado.
- Cada alerta leva à tela de origem.
- Sem dados suficientes, o alerta não aparece.

**US-13. Ver os itens mais vendidos com clareza.** Como dono, quero saber quais serviços e peças mais saem. Itens: BL-26, BL-53.
- Produto em 3 OS (2 + 2 + 2) soma 6 e aparece acima de produto com 5.
- O título diz "por quantidade" (ou muda para valor, por decisão de produto).

---

## 8. Rastreabilidade: achado de origem para item de backlog

Todos os 115 achados de origem aparecem abaixo. "Fora" indica que o achado não virou item; o motivo está na seção 9.

**Comissões (COM)**
| Origem | Item(ns) |
|---|---|
| RC-01 | BL-10 |
| RC-02 | BL-23 |
| RC-03 | BL-13 |
| RC-04 | BL-14 |
| RC-05 | BL-22 |
| RC-06 | BL-22 |
| RC-07 | BL-28 |
| RC-08 | BL-29 |
| RC-09 | BL-24 |
| RC-10 | BL-15 |
| RC-11 | BL-10, BL-22 |
| RC-12 | BL-43 |
| RC-13 | BL-15 |
| RC-14 | BL-44 |
| RC-15 | BL-40 (carga); busca não exposta na UI: ver seção 9 |

**Custos, lucro, compras, fornecedores (CST)**
| Origem | Item(ns) |
|---|---|
| RPT-01 | BL-11 |
| RPT-02 | BL-35, BL-54 |
| RPT-03 | BL-33 |
| RPT-04 | BL-03 |
| RPT-05 | BL-15 |
| RPT-06 | BL-28 |
| RPT-07 | BL-23 |
| RPT-08 | BL-18 |
| RPT-09 | BL-35 |
| RPT-10 | BL-47 |
| RPT-11 | BL-19, BL-35 |
| RPT-12 | BL-34 |
| RPT-13 | BL-05 |
| RPT-14 | BL-22 |
| RPT-15 | BL-32 |
| RPT-16 | BL-28 |
| RPT-17 | BL-11 |
| RPT-18 | BL-39 |
| RPT-19 | BL-55 |
| RPT-20 | BL-54 |

**Clientes, devedores, itens, visão geral (CLI)**
| Origem | Item(ns) |
|---|---|
| RPT-01 | BL-01 |
| RPT-02 | BL-20 (Clientes), BL-27 (Itens) |
| RPT-03 | BL-15 |
| RPT-04 | BL-16 |
| RPT-05 | BL-12 |
| RPT-06 | BL-19 |
| RPT-07 | BL-25 |
| RPT-08 | BL-27 |
| RPT-09 | BL-21 |
| RPT-10 | BL-22 |
| RPT-11 | BL-35 |
| RPT-12 | BL-02 (permissão), BL-30 (contadores) |
| RPT-13 | BL-15 |
| RPT-14 | BL-27 |
| RPT-15 | BL-26 |
| RPT-16 | BL-27 |
| RPT-17 | BL-23 (validação), BL-39 (teto) |
| RPT-18 | BL-15 |
| RPT-19 | BL-55 |

**Segurança (SEG)**
| Origem | Item(ns) |
|---|---|
| REP-01 | BL-02 |
| REP-02 | BL-01 |
| REP-03 | BL-03 |
| REP-04 | BL-04 |
| REP-05 | BL-06 |
| REP-06 | BL-39 |
| REP-07 | BL-08 |
| REP-08 | BL-23 |
| REP-09 | BL-07 |
| REP-10 | BL-07 |
| REP-11 | BL-06 |
| REP-12 | BL-09 |
| REP-13 | BL-05 |
| REP-14 | Fora (seção 9) |

**Performance (PERF)**
| Origem | Item(ns) |
|---|---|
| PERF-01 | BL-40 |
| PERF-02 | BL-36 |
| PERF-03 | BL-40, BL-41 |
| PERF-04 | BL-38 |
| PERF-05 | BL-39 |
| PERF-06 | BL-05, BL-41 |
| PERF-07 | BL-37 |
| PERF-08 | BL-41 |
| PERF-09 | BL-15 |
| PERF-10 | BL-06 |
| PERF-11 | BL-42 |
| PERF-12 | Fora (seção 9) |

**Financeiro (FIN)**
| Origem | Item(ns) |
|---|---|
| FR-01 | BL-35 |
| FR-02 | BL-11, BL-19, BL-35 |
| FR-03 | BL-19, BL-20, BL-35 |
| FR-04 | BL-12 |
| FR-05 | BL-17 |
| FR-06 | BL-16 |
| FR-07 | BL-31 |
| FR-08 | BL-18 |
| FR-09 | BL-15, BL-35 |
| FR-10 | BL-10 |
| FR-11 | BL-33, BL-34 |
| FR-12 | BL-28 |
| FR-13 | BL-01, BL-22 |
| FR-14 | BL-02 |
| FR-15 | BL-19 |

**Clareza (CLAR)**
| Origem | Item(ns) |
|---|---|
| RC-01 | BL-35, BL-44 |
| RC-02 | BL-35, BL-46 |
| RC-03 | BL-45 |
| RC-04 | BL-45 |
| RC-05 | BL-44 |
| RC-06 | BL-46, BL-47 |
| RC-07 | BL-44, BL-46 |
| RC-08 | BL-27, BL-52 |
| RC-09 | BL-35 |
| RC-10 | BL-52 |
| RC-11 | BL-50 |
| RC-12 | BL-51 |
| RC-13 | BL-48 |
| RC-14 | BL-44, BL-46 |
| RC-15 | BL-49 |
| RC-16 | BL-50 |
| RC-17 | BL-52 |
| RC-18 | BL-53 |
| RC-19 | BL-44 |
| RC-20 | BL-26, BL-53 |

**Duplicados consolidados (um item, várias origens)**
- Comissão cancelada em Funcionários: COM RC-01, RC-11; FIN FR-10 → BL-10.
- Devedores "em atraso" por cliente: CLI RPT-05; FIN FR-04 → BL-12.
- Lucro com filtro: CST RPT-01, RPT-17; FIN FR-02 → BL-11.
- Export de Itens sem gate: SEG REP-02; CLI RPT-01; FIN FR-13 → BL-01.
- Painel sem permissão: SEG REP-01; CLI RPT-12; FIN FR-14 → BL-02.
- Parcela cancelada: FIN FR-05; CLI RPT-04 (linhas) → BL-17 e BL-16.
- Partial como pending: CLI RPT-06; FIN FR-15, FR-02, FR-03 → BL-19.
- Receita e lucro em quatro telas: CLI RPT-11; CST RPT-02, RPT-09, RPT-11; FIN FR-01, FR-09; CLAR RC-01, RC-02, RC-09 → BL-35.
- Data e fuso: CLI RPT-03, RPT-13, RPT-18; CST RPT-05; COM RC-10, RC-13; PERF-09; FIN FR-09 → BL-15.
- Export diferente da tela: COM RC-05, RC-06, RC-11; CLI RPT-10; CST RPT-14; FIN FR-13 → BL-22.
- Intervalo de datas: COM RC-02; CST RPT-07; SEG REP-08; CLI RPT-17 → BL-23.
- Agregação por nome: COM RC-07; FIN FR-12 → BL-28.
- includeRawData: CST RPT-13; PERF-06; SEG REP-13 → BL-05.
- Carga integral: PERF-01, PERF-03; COM RC-15 → BL-40.

---

## 9. Fora do backlog e premissas

**Fora deste backlog (sem item próprio)**
- SEG REP-14: comissão pendente excluída é apagada de fato, com rastro em audit_logs. Não é item de produto de relatórios; encaminhar ao data-integrity-auditor para confirmar retenção.
- PERF-12: gráficos sem risco grave. Nenhuma ação.
- COM RC-15 (parte busca): searchTerm existe na API e no export, mas não tem campo na UI. Item de feature sem demanda declarada; decidir só se houver pedido.
- FIN FA-03 e FA-04: aparentam corrigidos (lib/utils/service-order-totals.ts), mas sem teste que confirme. Incluir teste em BL-54 se ainda for relevante; não verificado nesta consolidação.
- FIN FA-05 (sales-items, linhas 395-399): referenciado como aberto. Não lido nesta consolidação; checar antes de BL-04.

**Premissas não verificadas (validar antes de executar)**
- Fuso horário do runtime do servidor (BL-15 e BL-25 dependem disso).
- Existência de linhas de item canceladas com deleted_at nulo (BL-16).
- Existência de OS "partial" sem parcela e forma de gravação do recebimento (BL-19).
- Data de conclusão da OS (D1.3): o campo existe, mas o código nunca o grava; confirmar no banco quantas OS concluídas têm `completion_date` preenchida (BL-56).
- Consumidores de includeRawData, incluindo integrações externas (BL-05).
- Efeito de exigir as duas datas em links existentes (D7).
- Volume real de organizações (BL-40, BL-42): nada foi medido.

**Limitações**
- Esforço e prioridade são relativos. Nenhum prazo foi prometido.
- Nenhuma decisão de produto foi aprovada. As recomendações exigem o stakeholder.
- Os achados herdados das auditorias não foram reverificados linha a linha; onde a fonte marca "não verificado", o item segue marcado.

---

## 10. Próximos passos sugeridos

**Decisões em aberto após D1 a D9 (2026-11-17)**
- ~~Data de referência de Comissões~~ **DECIDIDO (2026-11-17): opção A.** Objetivo: Comissões e Funcionários batem. Em Comissões, "Entrada da OS" é trocada por **"Conclusão da OS", que vira o padrão**; "Geração" e "Pagamento" continuam como opções. Verificado no código (`CommissionsFilters.vue` e `commissions.get.ts`, só leitura): hoje a escolha é entre "Entrada da OS", "Geração" e "Pagamento". Efeitos: com o padrão, Comissões e Funcionários batem para o mesmo funcionário e período; ao escolher Geração ou Pagamento, o rótulo deve deixar claro que os dois relatórios deixam de bater; a D8 continua valendo para o modo Pagamento. Linhas de bônus (hoje filtradas por `reference_date` no modo entrada) precisam de regra própria para o modo conclusão: **a definir na execução (BL-22), com confirmação do PO**. Depende do BL-56 (gravar `completion_date`); até lá, as OS antigas usam a data de entrada como aproximação (1.3b).
- BL-11 (ocultar receita, lucro e margem com filtro de categoria ou busca em Custos) e BL-30 (contadores do Painel): confirmação do PO, ainda sem resposta.
- BL-44 e BL-46 (rótulos e glossário): textos a validar com donos de oficina.
- D6: validação dos limites de alerta com 3 a 5 donos, sem data nem responsável.
- 1.3a: texto da mensagem de impacto ao recuar o status da OS.
- 1.6a: valores do campo Grupo (proposta) e lista exata das categorias padrão com o Tech Lead.
- Decisões que mudaram itens e ondas, a reconciliar na próxima revisão do backlog: D1 (BL-18, BL-20, BL-27, BL-33, BL-35, BL-45, BL-50 e novos BL-56, BL-57, BL-58); D2 (BL-04 vira só documentação); D3 (BL-03 parado); D4 (BL-02); D5 (BL-17); D7 (BL-23); D8 (BL-24); D9 (BL-28, BL-33, BL-34). A tabela de ondas (seção 6) e a rastreabilidade (seção 8) ainda não incluem BL-56 a BL-58.
- Pendências fora deste documento: `docs/engineering/pending.md`, seção RPT (RPT-1 a RPT-3).
- Premissas não verificadas da seção 9 continuam valendo.

1. Levar ao stakeholder, primeiro: D1 (bloqueia BL-35, o maior risco de interpretação), D2 (risco de dado sensível), D4 (faturamento visível a todos).
2. Autorizar a Onda 1, começando por BL-54 (testes de base) e BL-01, BL-10 e BL-12, que são P0 sem decisão de produto. BL-11 exige confirmação de comportamento com o PO.
3. Encaminhar ao Tech Lead a execução da Onda 1, e ao data-integrity-auditor a verificação de BL-31 antes de corrigir.
4. Manter BL-40 (carga integral) para depois de BL-54 e de uma medição de volume; não priorizar otimização sem medição.
