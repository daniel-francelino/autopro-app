# Plano de implementação: backlog das auditorias de relatórios (2026-11-17)

Origem: `docs/product/reports-audit-backlog-2026-11-16.md` (BL-01 a BL-58, D1 a D9).
Autor: agente `tech-lead` (plano gravado pela sessão principal, pois o subagente não pode gravar arquivos).

## 0. Restrições e convenções
- **Design e E2E:** sem `ux-ui-designer`, `design-review`, `/design-plan` nem `/design-review`. Sem E2E, sem browser, sem subir app ou stack. Mudanças de tela são só texto, rótulo ou condição de exibição, revisadas por `code-reviewer`.
- **Validação:** unit e handler com `npm test` (`vitest run --project fast`), usando `tests/support/handler-harness` e `fake-supabase`, no padrão de `tests/fast/reports/reports-consistency.test.ts`. Rodar `npx vitest run --project fast <arquivo>` e `npm test` completo uma vez no fim de cada fase.
- **Testes `tests/db`:** exigem stack. Podem ser escritos, mas só executados com autorização explícita. Sem ela, a migration é validada por revisão e marcada como "não executada".
- **Migrations:** numerar a partir de `20240101000114`, cada uma com `.down.sql` em `supabase/rollbacks/`. Não alterar as migrations 111 a 113 (não commitadas) nem `docs/engineering/pending.md`. Conferir o último número antes de criar.
- **Isolamento e regras financeiras:** toda consulta mantém `organization_id`, com teste negativo da org B; usar `roundMoney`; paridade numérica entre tela e export; não confundir faturamento, caixa e lucro.
- **Graphify:** `graphify update .` só ao fim de cada fase. O grafo está parcialmente desatualizado: usar como orientação e confirmar no código.
- **Commits:** um commit ou PR por fase, só com autorização do usuário.

**Módulos afetados:**
- `server/api/reports/*`: commissions, commissions/[id], costs-profit, customers, dashboard-stats, debtors, employees, overview, profit-by-order, profit-cash-flow, purchases, sales-items, suppliers e os export-*.
- `server/utils`: `report-helpers`, `report-export`, `profit-report-helpers`, `employee-commission-report`, `employee-report`, `commission-date-filter`, `supabase-pagination`, `license`, `financial-category-defaults`.
- `app/pages/app/reports/*.vue`.
- `server/api/service-orders/index.post.ts` (BL-56) e `process-payment` (BL-31).
- Tabelas `service_orders`, `financial_transactions` e `financial_categories`.

## 1. Agentes e papéis
| Agente | Papel |
|---|---|
| developer | Implementa uma fase por handoff. |
| test-designer | Cenários e critérios antes do código. |
| test-engineer | Escreve e roda testes focados. |
| test-reviewer | Gate de qualidade dos testes. |
| code-reviewer | Revisão independente do diff. |
| financial-auditor | Fórmulas, arredondamento, estados e dupla contagem (fases 2, 5, 6, 7). |
| data-integrity-auditor | Migrations, backfill, rollback, BL-31 e retenção (fases 0, 5, 7). |
| reporting-analyst | Paridade entre relatórios e bases/rótulos (fases 2, 3, 4, 6, 7). |
| security-analyst | Gates, CSV, erros e permissões (fases 1, 5, 6, 8). |
| software-architect | Desenho de BL-56/57 e BL-35 (fases 5, 7). |
| business-analyst | Glossário, textos, regra de bônus e 1.6a. |
| performance-engineer | BL-36, 38, 39, 40, 42 (fases 2, 8). |
| product-owner | Decisões e validação de textos. Não implementa. |

Não usar: ux-ui-designer, design-review, geo-specialist, marketing-strategist, seo-specialist, customer-success-specialist, product-researcher.

## 2. Pipeline padrão e gate de toda fase
1. test-designer define cenários e critérios.
2. developer implementa o mínimo.
3. test-engineer escreve testes (vermelho antes do fix, verde depois) e roda os focados.
4. Auditores da fase emitem parecer.
5. code-reviewer e test-reviewer revisam em paralelo.
6. Correção de bloqueantes e reexecução focada, depois `npm test` completo.
7. Atualizar `docs/testing/known-failures.md` se necessário e o status dos BL.

**Gate de saída:** testes da fase verdes e sem regressão no `npm test` completo; typecheck e lint dos arquivos tocados (se não existirem, registrar "não executado"); zero achados bloqueantes abertos; paridade tela x export comprovada por teste.

## 3. Fases

### Fase 0. Base de testes e verificação de premissas (BL-54, investigação de BL-31)
Não depende de decisão. Bloqueia todas as outras.
- **test-designer:** especificar uma fixture única com: OS completed, invoiced, delivered, cancelled, estimate, partial e in_progress; parcelas pagas, vencidas, a vencer e canceladas; despesas pagas e pendentes; comissões pendentes, pagas e canceladas, além de bônus; compras com e sem fornecedor, e devoluções; item com total 0; org B para isolamento; FA-03 e FA-04 (`lib/utils/service-order-totals.ts`), se ainda relevantes.
- **test-engineer:** implementar a fixture em `tests/support`, reaproveitando a de `reports-consistency.test.ts`; cobrir handlers hoje sem teste (costs-profit, purchases, suppliers, customers, sales-items, export-*); testes de caracterização, com defeitos conhecidos como `it.fails` ou `todo`.
- **data-integrity-auditor (só leitura):** parecer sobre BL-31 (`process-payment.post.ts`: `due_date` x data efetiva, e se a UI permite data diferente) e sobre REP-14 (retenção de comissão excluída).
- **developer (grep, sem alterar):** consumidores de `includeRawData`; telas ou links que enviam só uma data (D7); gravação de linhas de item canceladas com `deleted_at` nulo (BL-16); como o recebimento parcial é gravado (BL-19).
- **Aceite:** fixture e caracterização verdes (ou `todo` explícito), e pareceres registrados.
- **Risco:** o fake-supabase não reproduz a semântica SQL. Asserir sobre o resultado do handler, não sobre a SQL.
- **Paralelo:** designer e engineer rodam junto com as verificações do developer e do auditor.
- **Gate:** test-reviewer aprova a fixture antes de qualquer correção de número.

### Fase 1. Segurança e hardening (BL-01, 05, 06, 07, 08)
Depende da Fase 0 (grep de `includeRawData`). Paralela às Fases 2, 3 e 4. Coordenar em `report-export.ts` e `export-sales-items`.
- **BL-01:** chamar o gate de plano em `export-sales-items.post.ts`, igual à listagem. Aceite: 403 sem plano e 200 com plano.
- **BL-05:** remover `includeRawData` ou restringir a dono/admin, conforme os consumidores. Aceite: o payload não traz transações nem OS completas.
- **BL-06:** `organization_id` nas consultas de clients e vehicles em `commissions/[id]`, e colunas explícitas no lugar de `select *` em employees. Aceite: teste de isolamento.
- **BL-07:** erro de banco não vai ao cliente (mensagem genérica e log no servidor); export sem dados responde 400.
- **BL-08:** escape CSV para espaço antes de "=", "\r" e negativos, com tabela de casos.
- **Agentes:** developer, test-engineer, security-analyst, code-reviewer, test-reviewer.
- **Risco:** BL-05 pode quebrar um consumidor desconhecido. Só remover com grep limpo; senão restringir.
- **Gate extra:** nenhum achado de segurança alto ou médio aberto. A correção da chave `'costs'` do gate nos relatórios de lucro pode entrar aqui se o security-analyst recomendar.

### Fase 2. Bugs de número sem decisão pendente (BL-10, 12, 13, 14, 16, 18 parcial, 21, 23 parcial, 29, 36)
Depende da Fase 0. Um commit lógico por item, nesta ordem:
1. **BL-10:** Funcionários exclui comissão cancelada, reaproveitando a regra de Comissões. Teste de paridade nos três pontos: total, líquido por OS e rodapé do export.
2. **BL-12:** Devedores classifica por parcela (100 vencido + 900 a vencer dá 100 em atraso). Helper de "hoje" isolado; o helper BRT chega na Fase 3 sem mudar a assinatura.
3. **BL-16:** residual da OS só com linhas válidas, e revisão da tolerância de 0,01. Aplicar a defesa por status mesmo se a premissa não for confirmada.
4. **BL-13:** `no_payment_method` x `no_payment`, reusando `matchesPaymentMethodFilter`.
5. **BL-14:** filtros multi-valor de status e tipo em lista, KPIs e export de Comissões.
6. **BL-21:** item com total 0 igual na lista e no export.
7. **BL-29:** seletor de Comissões inclui funcionários desligados.
8. **BL-36:** `.order('id')` como desempate na paginação. performance-engineer revisa.
9. **BL-18 parcial:** OS cancelada nunca entra na receita do Lucro. Orçamento fica para a Fase 7.
10. **BL-23 parcial:** `dateFrom > dateTo` e data inválida respondem 400. A exigência das duas datas fica na Fase 6.

- **BL-11** (Custos oculta receita, lucro e margem com filtro de categoria ou busca): depende da confirmação do PO. Sem resposta, fazer só a lista de categorias respeitando o período.
- **Aceite:** teste vermelho antes e verde depois de cada item, paridade comprovada, e sem mudar número fora da lista (diff de snapshot do caso base).
- **Agentes:** developer, test-designer, test-engineer, financial-auditor (BL-10, 12, 16, 18, 21), reporting-analyst (paridade), code-reviewer, test-reviewer.
- **Risco:** o número visível ao dono muda (BL-10, BL-12). Mitigar com nota de release.
- **Paralelo:** itens em handlers distintos podem rodar em paralelo. `report-helpers.ts` é alterado por um item por vez.

### Fase 3. Datas e fuso (BL-15)
Depende da Fase 0. A hipótese do fuso do runtime não está verificada; blindar mesmo assim.
- Criar ou centralizar um helper de dia civil BRT em `report-helpers.ts`, comparando strings `YYYY-MM-DD`.
- Aplicar em: Devedores (vencido); Compras (vence hoje não é vencida); Overview (período default e novos clientes); export de Funcionários (`timeZone`); parse repetido em Comissões.
- **Aceite:** testes com `vi.setSystemTime` perto da meia-noite UTC e BRT. Compra que vence hoje não está vencida; parcela vencida ontem está.
- **Agentes:** developer, test-engineer, reporting-analyst, financial-auditor, performance-engineer (PERF-09), code-reviewer, test-reviewer.

### Fase 4. Clareza sem mudar valor, mais BL-37 e BL-38 (BL-44, 45 texto, 46, 47, 52, 37, 38)
Paralela às Fases 2 e 3. Conflito só em BL-47 (cálculo) e BL-38 (`employee-commission-report`).
- **business-analyst:** fechar o glossário (um nome por conceito) e o aviso "não inclui taxa de maquininha" (D1.7). O PO valida; sem validação, o texto fica marcado como provisório.
- **developer:** rótulos, subtítulos, tooltips e "Unknown" para "Item sem descrição"; rótulo para OS cancelada e vencida; margem com receita zero mostra "-"; "Clientes ativos" renomeado; Comissões "a pagar ao funcionário"; debounce de 400 ms na busca (BL-37); BL-38 com Set ou lote, com teste de equivalência de resultado.
- **BL-47:** corrigir a conta para pp ou trocar o rótulo. Recomendação: corrigir a conta e manter "pp". Confirmar com o PO.
- **Agentes:** developer, business-analyst, reporting-analyst, code-reviewer, test-reviewer. Sem agentes de design.

### Fase 5. Fundações de dados D1 (BL-56, BL-57) e correção de BL-31
Depende da Fase 0 e do parecer do data-integrity-auditor. Bloqueia as Fases 6 (Comissões e Funcionários por conclusão) e 7. Pode começar após o desenho, em paralelo com as Fases 2 e 3.
- **software-architect:** nota curta em `docs/architecture/` cobrindo: gravação de `completion_date` na primeira entrada em completed, invoiced ou delivered (dia civil BRT, nunca regravar), no ponto de transição de `server/api/service-orders/index.post.ts`; recuo de status com parâmetro manter/limpar e evento em `service_order_events`; `payment_date` em `financial_transactions`, em todos os caminhos que marcam como paga (baixa manual, recorrência, pagamento de compra e de comissão); marcação de data aproximada no backfill.
- **business-analyst:** texto da mensagem de impacto do recuo (1.3a), para aprovação do PO.
- **developer:** migrations 114 ou mais, com `.down.sql`; backfill de `completion_date = entry_date` só em OS concluídas sem data, registrando quais foram preenchidas, para o rollback poder desfazer; backfill de `payment_date` com `due_date` nas despesas pagas; endpoints; diálogo de texto de confirmação no recuo.
- **BL-31:** corrigir `process-payment.post.ts` conforme o parecer e alinhar com o `payment_date` do BL-57.
- **test-engineer:** handler (grava uma vez, não regrava, recuo manter/limpar, evento no histórico); todos os caminhos de pagamento gravam `payment_date`, e reabrir limpa; testes `tests/db` escritos, mas não executados sem autorização.
- **Auditores:** data-integrity-auditor (migrations, idempotência, rollback), financial-auditor (impacto no caixa), security-analyst (permissão do parâmetro de recuo).
- **Aceite:** nenhum relatório muda de número nesta fase. OS novas ganham `completion_date`. OS antigas ficam marcadas como aproximadas. O rollback desfaz só o que a migration preencheu.
- **Risco alto:** backfill errado ou irreversível, e caminho de pagamento esquecido. Inventário dos caminhos por grep antes de codar.
- **Gate extra:** parecer escrito "aprovado" do data-integrity-auditor.

### Fase 6. Decisões já tomadas aplicadas (onda 2)
Depende das Fases 2, 3 e 5. Itens independentes em paralelo por handler. BL-22 e BL-23 tocam arquivos comuns: serializar.

| Item | Ação | Auditor extra |
|---|---|---|
| BL-02 | Painel omite faturamento e total de OS sem `reports.view` nem `financial.read`; contadores seguem | security |
| BL-04 | Só documentar (D2 A); sem código | business-analyst |
| BL-09 | `requiredPermission` nas páginas reports/* | security |
| BL-17 | Total "cancelado" por cliente, OS e resumo (D5 A) | financial |
| BL-19 | Tratar `partial` em Devedores, Clientes e Custos, após validar a gravação | financial, data-integrity |
| BL-20 | Clientes: receita e ticket só concluída, faturada e entregue; total pago com parcial | financial, reporting |
| BL-22 | Paridade tela x export restante. Comissões passa a ter "Conclusão da OS" como padrão (depende da Fase 5). Regra do bônus no modo conclusão: business-analyst propõe, PO confirma | reporting, financial |
| BL-23 | Exigir as duas datas, com 400 e mensagem, em todos os relatórios e exports. Funcionários só pela conclusão. Só após o grep de links | reporting |
| BL-24 | Grupo "Pendentes sem data" fora dos totais (D8 B) | financial |
| BL-25 | Drill-down de Clientes respeita filtros de status e mostra total pago | reporting |
| BL-26 | Itens mais vendidos agrupados por item | reporting |
| BL-27 | Base de OS em Itens e Clientes (desconto e impostos; sem canceladas e orçamentos; OS sem cliente) | financial |
| BL-28 | Agregação por id; grupo "Sem fornecedor" (D9 A) | reporting |
| BL-30 | Contadores do Painel (depende da confirmação do PO) | — |
| BL-48, 49, 53 | Textos e hierarquia sem redesenho | business-analyst |

- **Risco:** BL-19 e BL-27 mudam números visíveis, e BL-23 pode quebrar links antigos. Mitigar com nota de release.
- **Gate extra:** o reporting-analyst valida a matriz de paridade entre Overview, Custos, Lucro, Clientes, Itens, Painel e exports.

### Fase 7. Base única de receita e lucro, compras e Caixa (BL-35, BL-18 orçamento, BL-33, 34, 45 cálculo, 32, 50, 58)
Depende das Fases 5 e 6 verdes. Maior risco: desenho antes de código.
- **software-architect, financial-auditor e business-analyst:** especificação em `docs/architecture/` com as fórmulas por relatório.
  - **Faturamento:** competência, `completion_date`, completed, invoiced e delivered, bruto, com desconto e imposto à parte.
  - **Caixa:** pagamentos e despesas pagas por `payment_date`, com "a pagar" à parte.
  - **Resultado:** faturamento menos peças da OS menos comissão menos despesas, com Investimento e Retirada do sócio fora.
  - Sem taxa de maquininha (D1.7 A), com aviso.
- **developer:** helper compartilhado, migrando um relatório por vez (Overview, Lucro, Custos, Painel, Clientes, Itens), com teste de paridade que compara todos para o mesmo recorte.
- **BL-33 e BL-34:** Compras e Fornecedores mostram bruto, devolvido e líquido (D9 C). Compra paga como saída no Caixa só entra após resposta do PO (RPT-1), para evitar dupla contagem e conferir o vínculo `financial_transaction_id`.
- **BL-58:** migration e rollback, defaults das categorias padrão (conferir `server/utils/financial-category-defaults.ts`), campos no cadastro e agrupamento no Custos. Depende do PO fechar os valores de Grupo.
- **BL-32 e BL-50:** período anterior de mesmo tamanho (confirmar com o PO) e estados vazios.
- **BL-51 (alertas):** bloqueado até a validação dos limiares com 3 a 5 donos (D6).
- **Aceite:** soma das linhas igual ao total, ao centavo; excluídos aparecem por contagem; mesmo recorte dá o mesmo faturamento em todos os relatórios; Caixa só com pagos; Investimento e Retirada fora do Resultado.
- **Agentes:** software-architect, financial-auditor (independente do developer), data-integrity-auditor (BL-58), reporting-analyst, test-designer, test-engineer, test-reviewer, code-reviewer, product-owner (aceite dos textos).
- **Risco:** números históricos mudam; dupla contagem de peças; o Resultado depende de o dono preencher o custo da OS.
- **Mitigação:** migrar relatório a relatório, com paridade, rótulo da base visível e nota de release.

### Fase 8. Carga, limites e performance (BL-39, 40, 41, depois 42)
Depende da Fase 7 (paridade) e de medição.
- **performance-engineer:** levantamento por código e ordem de migração. EXPLAIN e índices (BL-42) só com autorização para usar banco real.
- **BL-40:** mover o filtro de período para a consulta, um relatório por PR, com paridade antes e depois na fixture.
- **BL-41:** endpoints de detalhe por id e listas de filtro separadas.
- **BL-39:** teto de período e linhas com 400 e mensagem. Verificar antes os exports grandes que já existem.
- **Agentes:** performance-engineer, developer, test-engineer, security-analyst, code-reviewer, test-reviewer.

### Fase 9. Limpeza (BL-43, 55; BL-03 só se D3 mudar)
- **BL-43:** confirmar consumidores do summary de Comissões antes de remover ou documentar os aliases.
- **BL-55:** atualizar `docs/reports/profit-report.md` e corrigir imports implícitos.
- **BL-03:** parado até a revisão de licença (RPT-3).
- **Agentes:** developer, code-reviewer.

### Resultado da Fase 0 (2026-11-17) e ajustes ao plano
Evidência: investigação do developer, parecer do data-integrity-auditor, matriz em `docs/testing/reports-phase0-scenario-matrix.md` e testes novos em `tests/fast/reports/` + `tests/support/reports-*.ts`. Gate do test-reviewer: **APROVADO COM RESSALVAS, sem bloqueantes** (`npx vitest run --project fast tests/fast/reports`: 210 passed, 15 expected fail, 21 todo, 1 failed = KF-34 obsoleto). Golden de `reports-consistency` inalterados; cada `it.fails` tem gêmeo [ATUAL] verde e falha pela causa certa. Sugestões abertas: S1 assertar status 404 em `commissions/[id]` da org B; S2 reforçar exclusão de D/H/G em Customers; S3 cobrir BL-22/BL-39 (bônus com OS válida); S4 alvos BL-19 (350) e BL-21 (850) dependem de validação do PO; S5 KF-32 (incluir comissão de OS excluída) é regra debatível, confirmar com PO; S6 atualizar a matriz (costs com gate, bônus fora do resumo, BL-22 não reproduz); S7 comentar que em BL-14 o que falha é `paid`.

Ajustes:
- **BL-05 (F1):** `includeRawData` só é lido em `costs-profit.get.ts:36`; nenhuma tela usa. Remover direto.
- **BL-16 (F2):** premissa NÃO confirmada: parcela não tem status cancelled (`pending/paid/overdue/partial`); cancelar OS é bloqueado com parcela viva. Sem "defesa por status"; resta revisar a tolerância 0,01 (`debtors.get.ts:190,218`).
- **BL-15 (F3):** nenhum `TZ` configurado no deploy (provável UTC; hipótese) e vitest fixa BRT, mascarando. Datas padrão de pagamento usam UTC (`toISOString().split('T')[0]`) em process-payment, installments/pay, purchases/pay, down-payment, receive-extra-payment: incluir na F3/BL-57. Padrão correto: `lib/utils/brazil-time.ts`.
- **BL-23 (F6):** nenhum link interno envia data única; `DateRangePicker` pode emitir `to` vazio; handlers tratam data única de formas diferentes; nenhum dá 400 para from>to.
- **BL-31 (F5):** confirmado. `process-payment.post.ts:238` grava `due_date` do lançamento = vencimento da linha (não a data efetiva) e `financial-income.ts:139` replica no extrato bancário. Corrigir com `effectiveDate`; backfill deve cobrir lançamentos E extratos. Demais caminhos de recebimento já usam a data efetiva.
- **BL-57 (F5):** ≥12 caminhos marcam transação como paga (recebimentos de OS, `financial/[id]/pay`, `pay-entries-bulk`, `financial/index.post` e `[id].put` com status livre, `commissions/[id]/pay`, `pay-commissions-bulk`, estornos). Premissa corrigida: `purchases/[id]/pay.post.ts` NÃO cria nem baixa `financial_transactions` (afeta BL-33).
- **BL-19 (F6):** Devedores já trata `partial` (confirmar por teste); faltam Clientes (total pago só `paid`) e filtro "Pago" de Custos.
- **REP-14:** comissão pendente é apagada fisicamente; rastro = evento `commission.removed` (só com OS) e `audit_logs` (retenção ~6 meses, best effort; lote sem snapshot por registro). Nova decisão PO: soft delete das pendentes ou retenção maior.
- **BL-43 (F9):** UI usa só aliases longos do summary de Comissões; 3 testes usam chaves curtas.
- **Novo BL (F6):** Compras (1350) × Fornecedores (1200): compra sem fornecedor some de Fornecedores.
- **Matriz x código:** `costs-profit` TEM gate de plano; summary de Comissões exclui bônus de propósito; BL-22 (rodapé do export somando bônus) não reproduz hoje; KF-34 (`it.fails`) está obsoleto (produção já desconta o sinal) e `tests/static/commission-launch-mode-static.test.ts` falha por mudança pré-existente na árvore (`service-order-reconcile.ts` lê `commission_release_mode`): ambos fora do escopo, tratar à parte.
- **Fixture:** add-ons M/N/O e isolamento via `failNext` ficaram como `todo`.

### Status de execução (2026-11-17, sem commit; `npm test`: 157/158 arquivos, 4070 testes verdes; única falha = `tests/static/commission-launch-mode-static`, pré-existente)
**Feito (código + testes, revisados):**
- F0: fixture/matriz/testes de caracterização; pareceres.
- F1: BL-01, 05, 06, 07 (exports e GET de relatórios), 08.
- F2: BL-10, 12, 13, 14 (+ front), 18 parcial (cancelada fora), 36; F1/F6 do auditor (outros funcionários, arredondamento em Devedores).
- F3: BL-15 (dia civil BRT em Devedores, Compras, Overview, export de Funcionários).
- F4 (parcial): BL-37, 38, 46 (texto), 44 (margem '-').
- F5: migration 114 (escrita, NÃO executada) + rollback; BL-56 (`completion_date`), BL-57 (`payment_date` em todos os caminhos), BL-31; S1/I2/I4.
- F6: BL-02, 09, 28 (+ paridade Compras×Fornecedores), 24, 23 parcial (from>to/inválida => 400), 17 (Devedores) + correções da revisão.
- F7: L7.0 helper `server/utils/report-revenue-base.ts` (sem uso nos relatórios) e L7.6 (BL-34: bruto/devolvido/líquido, API).

**Pendências (decisão, autorização ou lote futuro):**
1. Decisão PO: BL-11; BL-16 tolerância 0,01; BL-19 (alvo 350) e BL-21 (alvo 850) [`it.fails`]; KF-32; REP-14 (soft delete de comissão pendente); BL-22 (rodapé/bônus no modo conclusão; export soma bônus, KPI não); BL-30; BL-47; BL-33; BL-32/50; BL-58 (Grupo); D6/BL-51; recuo mantém ou limpa `completion_date`; devolução `pending` abate o líquido?; desconto no líquido; imposto no Resultado.
2. Autorização: executar migrations 114 (antes do deploy do código da F5), backfills 115/116 (adiados; dry run, backup, aval do auditor), `tests/db`, commit/PR (nenhum commit feito).
3. Fase 7 L7.1–L7.5 (Overview, Lucro, Custos, Painel/Clientes, Itens na base única): mudam números do dono; exigem antes identificar despesa de comissão paga (dupla contagem) e decidir imposto; BL-20/27, BL-18 orçamento, BL-35.
4. Fase 4 restante: BL-45, 47, 52, glossário (textos, validação do PO). Fase 8 (BL-39/40/41/42) e Fase 9 (BL-43, 55) não iniciadas.
5. Pequenas: BL-23 exigir as duas datas e endpoints `employees/[id]/commissions|export-commissions`; BL-29 (correção na UI do seletor); F2 itens vendidos de Funcionários; export de itens sem busca; telas para campos novos (BL-17, BL-24, BL-34 devolvido/líquido); `financial/service-invoices.vue` com `requiredPermission` sem middleware; erros de banco em `commissions/[id].delete`, `[id]/pay`, `bulk-delete`; flags `_approx` sem rotina de zeragem; edição só da data de lançamento pago não ajusta `payment_date`; extrato usa data do pagamento enquanto relatórios usam `due_date` (baixa manual) — nota de release; `CREATE INDEX` sem CONCURRENTLY; testes de mensagem 400 de `assertValidDateRange`; `tests/static/commission-launch-mode-static` e itens de revisão do test-reviewer (S1–S7).
6. Notas de release: números mudam em Devedores (vencido/em dia por parcela), Lucro (sem canceladas), Funcionários (comissão cancelada), Painel (sem faturamento sem permissão), exports CSV (prefixo `'`, erros genéricos), datas inválidas => 400.

## 4. Dependências e paralelização
```
F0 -> F1 || F2 || F3 || F4
F0 -> F5 (após desenho)
F2 + F3 + F5 -> F6 -> F7 -> F8 -> F9
```
Conflitos de arquivo só em `report-helpers.ts` e `report-export.ts`. Serializar as edições nesses dois.

## 5. Handoffs curtos
- **test-designer (Fase 0):** "Cenários e fixture única de relatórios (lista da Fase 0). Base: `tests/fast/reports/reports-consistency.test.ts`. Só unit e handler, sem ambiente nem E2E. Aceite: matriz de cenários com resultado numérico esperado."
- **developer:** "Implemente só os BL da fase X. Não tocar nas migrations 111 a 113 nem em `docs/engineering/pending.md`. Manter `organization_id`. Entregar a lista de arquivos e os testes que devem ficar verdes."
- **test-engineer:** "Testes vermelhos antes do fix, depois verdes. Rodar só `npx vitest run --project fast <arquivos>`. Não subir stack. Relatar comandos e resultados reais."
- **Auditores:** "Parecer com IDs, evidência verificada x hipótese e severidade. Não editar código."
- **Reviewers:** "Revisar o diff da fase contra os critérios, separando bloqueantes de sugestões."

## 6. Decisões pendentes do PO ou do usuário
1. **BL-11:** confirmar ocultar receita, lucro e margem com filtro de categoria ou busca em Custos (Fase 2).
2. **BL-30:** confirmar os contadores do Painel (Fase 6).
3. **Textos:** validar BL-44, BL-46 e a mensagem de impacto do recuo (1.3a) com os donos ou o PO.
4. **BL-22:** definir a regra de bônus no modo conclusão de Comissões.
5. **BL-47:** corrigir a conta para pp ou trocar o rótulo.
6. **1.6a:** valores finais de Grupo e lista das categorias padrão (BL-58).
7. **BL-33:** decidir se compra paga entra como saída no Caixa (RPT-1). Sem resposta, não implementar.
8. **D6:** validar limiares com 3 a 5 donos, sem responsável definido. BL-51 segue bloqueado.
9. **Execução de migrations e `tests/db`:** exigem stack. Sem autorização, só revisão.
10. **Commit e PR:** autorização por fase.

## 7. Premissas a verificar na Fase 0
- fuso do runtime;
- linhas de item canceladas com `deleted_at` nulo;
- OS `partial` sem parcela e como o recebimento parcial é gravado;
- `completion_date` sempre nula (confirmado só no código, não no banco);
- consumidores de `includeRawData`;
- links que enviam só uma data;
- volume real de dados (nada medido).

## 8. Riscos transversais
- Vários números visíveis mudam. Liberar por fase com nota de release.
- Conflito em arquivos compartilhados. Serializar ou revisar o merge.
- As migrations 111 a 113 não estão commitadas. Numerar as novas depois delas e avisar o usuário sobre colisão.
- O grafo graphify está desatualizado. Confirmar no código.
- O fake-supabase não valida SQL real. Registrar essa limitação nos PRs de migration e de paginação (BL-36).
