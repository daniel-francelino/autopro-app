# Comissões: plano de implementação (test-first)

- Data: 2026-11-15
- Autor: tech-lead (plano; nada executado, nenhum código, teste, schema ou dado alterado)
- Fonte de escopo: `docs/product/comissoes-priorizacao.md` (marcadores [DECIDIDO], [ADIADO], [DESCARTADA], [A VERIFICAR] definem o que entra). Apoio: `docs/engineering/pending.md`, `docs/testing/commission-p0-safety-net-scenarios.md`, `docs/testing/commission-safety-net-baseline.md`, `docs/engineering/pending-bulk-payment-rollback.md`.
- Legenda: **[V]** verificado no repositório nesta investigação; **[H]** hipótese; **[PO]** afirmação do documento de priorização, não reverificada aqui.
- Nomes de funcionários omitidos. Sem datas de entrega.

---

## 0. Fora de escopo (não implementar)

| Item | Marca | Tratamento |
|---|---|---|
| P0-7 / US-07 (cadastro duplicado), D-10 | ADIADO | Nada. |
| P1-4 (UNIQUE / RPC / lock de geração e liberação), P2-7 (lost update do log de ajustes) | ADIADO | Nada. Teste de concorrência de liberação (US-09) só **documenta** o risco conhecido, sem corrigir. |
| P2-1 / US-… parcial (FIN-4) | ADIADO | `it.fails` KF-24 permanece como está. |
| US-04 (aviso `full`), US-18 (alerta de regra ausente) | DESCARTADA | Nada. Garantir só que nenhum teste novo exija esses comportamentos. |
| P2-5, P2-6, P2-10, P2-12, P2-13, P2-14, D-xx | informativo / outros donos | Nada. |
| Itens de verificação (P1-8/US-13, P2-9/Q16, P2-11) | A VERIFICAR | Fase V: só verificação e relatório curto; implementação só após nova decisão. |

---

## 1. Achados da investigação (infraestrutura real de testes e do código)

Evidência [V]:

1. **Frameworks**: Vitest 5 (`vitest.config.ts`) com dois projects: `fast` (`tests/static/**` e `tests/fast/**`, sem Docker, Supabase falso em memória, TZ `America/Sao_Paulo`) e `db` (`tests/db/**`, exige Supabase local via `globalSetup`, `fileParallelism: false`). E2E: Playwright (`playwright.config.ts`, `tests/e2e/**`, stack Docker por `pnpm test:stack`). Comandos: `pnpm test` (fast), `pnpm test:db`, `pnpm test:e2e`.
2. **Helpers reais**: `tests/support/handler-harness.ts` (`fakeEvent`, `installNitroGlobals`, `installServerUtilsGlobals`, `callHandler`); `tests/support/fake-supabase.ts` (`createFakeSupabase`, `.tables`, `.writes`, `.failNext(table, msg)`); `tests/support/phase3-guard-fixture.ts` (`guardSeed`, `USERS`, personas e permissões); `tests/support/factories.ts` (para `db`: `createOrg`, `createBankAccount`, `createServiceOrder`...); `tests/support/bonuses-fixture.ts`; `tests/support/source-scan.ts` (testes estáticos). Padrão de mock: `vi.mock('../../../server/utils/supabase', () => ({ getSupabaseAdminClient: () => fake.client }))`.
3. **Limite do fake** (`tests/README.md`): só `select/eq/is/in/insert/update/delete/maybeSingle/single`; sem RPC, trigger, UNIQUE, joins. Falha simulada por etapa: truque já usado no OSH-152 (embrulhar `fake.client.from` e chamar `failNext` na n-ésima chamada da tabela). **[H]** Concorrência com `Promise.all` de duas chamadas reproduz o check-then-act porque as chamadas intercalam nos `await`; precisa ser confirmada na Fase 0 (o fake devolve linhas afetadas num `update ... .eq('status','pending')`?). Se não, estender o fake (mudança de helper de teste, não de produção) ou usar `tests/db`.
4. **Convenção de bug conhecido**: `it.fails('KF-nn ...')` + `known-failures.md`; catraca em `tests/static/baselines/*.json` que só encolhe (`UPDATE_BASELINE=1 pnpm test`). Ao corrigir, o Vitest avisa "unexpected pass" e a marca sai.
5. **Testes existentes que mudam** (comportamento atual caracterizado):
   - `tests/fast/os-history/f1-handlers-outside-os.test.ts`: `describe('reports/commissions/:id (DELETE) (OSH-125)')` (linha ~148) exclui paga e retorna 200 com evento `commission.removed` (`was_paid: true`, `reason: 'manual_delete'`); passa a exigir motivo (400 sem motivo) e soft delete. O teste "negócio recusa (já paga / conta inválida)" (linha ~119) espera 400 para já paga: passa a 409.
   - `tests/fast/financial/financial-payments.test.ts`: `C38` (linha ~271, pagar duas vezes = 400) e "commission already paid → 400" (linha ~275) passam a 409; `it.fails KF-44` (linha ~596, esperava 409 ao excluir paga) **muda de semântica**: o decisor escolheu excluir com estorno, não bloquear. KF-44 deve ser reescrito (não "ficar verde" como 409) e o item fechado em `known-failures.md` com referência à US-01. `it.fails KF-40` (linha ~395, cancelar OS com comissão paga) vira teste normal com US-11. Teste "without an account, uses the first active account" (linha ~290) é invertido pela US-16.
   - `tests/fast/commissions/commissions-release.test.ts`: `KF-36` (recalcular sem regra apaga pendente, linha ~285) relacionado à US-09; `KF-25`, `KF-26` (linhas ~304 e ~310) viram testes normais com P2-3; `KF-24` fica `it.fails` (adiado).
   - `tests/fast/commissions/commissions-release.test.ts` seção C27–C34 (recálculo manual e override): base para US-06 e P2-2.
   - `tests/fast/employees/commissions.test.ts` KF-32: fora de escopo, só não quebrar.
6. **Auditoria já existe em parte [V]**: `server/plugins/audit-log.ts` + `server/utils/audit/*` gravam em `audit_logs` uma linha por escrita `/api/**` (POST/PUT/PATCH/DELETE), com ação derivada de `ACTION_OVERRIDES` (ex.: `commission.pay_bulk`, `service_order.update`), corpo sanitizado e resposta de GET de detalhe. Testes em `tests/fast/audit/*` e `tests/db/audit-logs.sql.test.ts`. **Contradiz** o enunciado do P1-5 ("`audit_logs` só registra `/api/users/*`") em termos de código; a evidência de produção (35 escritas, todas de usuários) é [PO]. O que o plugin **não** captura [H, a confirmar]: valores antes e depois por registro de comissão, nem identificação do registro afetado em rotas de lote. A US-08 começa por verificação (ver 4.5).
7. **Histórico da OS já tem eventos de comissão [V]** (`server/utils/os-history/events.ts`): `commission.released`, `recalculated`, `regenerated`, `removed`, `paid`, `entry_edited`, `entry_deleted`, `release_mode_changed`. O US-06 ("seguir o padrão de `commission.release_mode_changed`") deve **reaproveitar** `commission.recalculated` (ou estender seu payload), não criar tabela.
8. **Recálculo já aceita `reason`** [V] (`service-order-commissions.ts`, exigido quando há `employeeId`, e `commission_manual_adjustments_log`). O motor de override existe (`getActiveCommissionOverride`, log por funcionário, "último vence"): P2-2 é conferir precedência em `lib/utils/employee-commission-engine.ts` e `resolveCommissionPlanRules`.
9. **Permissões atuais [V]**: pagar (individual e lote) = `financial.update`; excluir comissão = `financial.delete`. A US-10 define destinatário "pela permissão de pagar comissão": **[H]** é `financial.update`, confirmar com o usuário (pergunta Q-A).
10. **Tabela `notifications` existe** (`supabase/migrations/20240101000046_create_notifications.sql`); só há handlers de leitura em `server/api/notifications/`. Não há utilitário de criação encontrado [H, confirmar com busca mais ampla na implementação].
11. **Migrations**: 109 arquivos em `supabase/migrations/`; última `20240101000110_add_commission_release_mode_to_organizations.sql`. `employee_financial_records.payment_date` é `date` (migration 20, linha 35).

---

## 2. Princípios de execução

1. Cada item segue **T0 caracterização → T1 testes novos em red → C código (green) → R revisão**. Em T0 nenhum teste falha; em T1 os testes novos falham pelo motivo certo; só então C.
2. Red de verdade: o teste novo deve falhar contra o código atual por razão funcional (não por erro de import). Em itens onde o teste ainda não pode compilar a assinatura, usar `it.fails`/`it.todo` com identificador do cenário e só virar normal no C.
3. Camada mais barata primeiro: unit (`lib/`, funções puras) → API handler com fake (`tests/fast`) → `tests/db` (somente se precisar de Postgres real: transação, tipo de coluna, RPC) → sem E2E/navegador neste plano (decisão do usuário: consome muitos recursos); telas validadas por teste de API/unidade e revisão de código.
4. Todo handler de escrita tocado ganha **teste de isolamento por organização** (P2-8): dado de org B, chamado por usuário de org A, retorna 404 e não altera nada.
5. Falha simulada **por etapa** em pagamento e estorno: despesa, extrato, saldo, update de status; mais **falha do desfazer**.
6. Rollback sempre por **valor movido**, nunca por saldo absoluto (US-02/03); teste com duas chamadas concorrentes na mesma conta que prove que o débito da outra não é sobrescrito.
7. Rede de segurança comum a todas as fatias: rodar o conjunto do baseline (`docs/testing/commission-safety-net-baseline.md`, 189 testes, comando lá registrado) mais `tests/fast/financial`, `tests/fast/os-history`, `tests/fast/audit`, `tests/fast/reports`. Nenhuma fatia pode reduzir esse total sem justificativa; nenhum teste existente é enfraquecido (alterações só nos pontos de 1.5).

---

## 3. Ordem de execução e fatiamento em PRs

Dependências principais:
- US-02, US-03 e P2-8 mexem nos mesmos arquivos (`pay.post.ts`, `pay-commissions-bulk.post.ts`, `[id].delete.ts`): fazer em sequência, não em paralelo.
- US-01 depende da migration M-1 (aprovada para escrita; execução em produção só pelo usuário); todo o resto de US-01 que não precisa de coluna (validação do motivo, estorno por valor movido, linha de estorno no extrato) pode ser desenvolvido e testado, mas só mesclado com a M-1 criada no repositório e testada localmente; a ativação em produção segue o runbook do usuário.
- US-15 (modal de lote) depende do formato de resposta da US-03 e dos itens "não elegíveis" da US-17: definir o **contrato de resposta do lote** na PR da US-03 (pagos, falhas com motivo, falha crítica, não elegíveis) e consumi-lo depois.
- US-16 depende de US-02 (mesmo handler).
- US-10 depende de US-06 (modal de recálculo) para a ação "exigir recálculo"; a parte server-side (status/total recalculados no servidor, rejeitar `cancelled`) e a notificação não dependem.
- US-06 (data de regeração) depende do desenho aberto (limite inclusivo e valor inicial).
- P2-4 depende de decisão de desenho e (talvez) de migration; vai por último junto com a verificação.

| Fatia (PR) | Conteúdo | Pronto quando |
|---|---|---|
| **PR-0** Fase 0 | Só testes de caracterização e ajuste/ampliação de helpers de teste (fake com contagem de linhas afetadas, utilitário de concorrência e de falha por etapa). Relatório de verificação V (P1-8, P2-9, P2-11, P2-2 comportamento atual, US-08 gap, US-17 bônus). | Nenhum código de produção alterado; baseline verde; relatório de verificação entregue; perguntas abertas respondidas ou registradas |
| **PR-1** US-02 + P2-8 (pay individual) | Reserva `pending→paid` condicional antes da movimentação; rollback por valor movido; 409 em "já paga"; `organization_id` nos writes | Testes red da 4.2 verdes; C38 e linha ~119 atualizados para 409; isolamento por org verde; baseline verde |
| **PR-2** US-03 + US-02 (lote) + P2-8 (lote) + US-17 | Erro de etapa isola o item; desfazer por valor movido; falha crítica com log; itens "já paga"; só comissão e bônus elegíveis; contrato de resposta | Testes de falha por etapa (incl. desfazer) verdes; `pending-bulk-payment-rollback.md`/FIN-1 atualizado; `no-empty` do lint no arquivo resolvido |
| **PR-3** US-16 | Conta obrigatória no envio (400 sem conta); UI sugere conta | Teste invertido do "primeira conta ativa" substituído; teste de API (400 sem conta) e revisão de código da UI |
| **PR-4** US-01 | Migration M-1 (arquivo, reversão e runbook; nunca executada em produção pelo agente); DELETE com estorno; exclusão em lote com único motivo | M-1 idempotente, com reversão e runbook, testada em ambiente local; OSH-125 e KF-44 reescritos; estorno atômico testado por etapa |
| **PR-5** US-11 | 409 ao cancelar/excluir OS com comissão paga | KF-40 vira teste normal; baseline verde |
| **PR-6** US-05 | Seletor "Filtrar por" no relatório | Casos de aceitação da 4.4 verdes; caso de referência (OS de outubro paga em novembro) coberto em teste de API |
| **PR-7** US-12 | Gráfico = KPI; "Sem pagamento"; boleto e cheque | Testes de consistência verdes (`reports-consistency`) |
| **PR-8** US-06 (+ regeração) | Modal com diff, motivo, pagos desabilitados, evento no histórico; data de regeração (se desenho decidido) | Cenários 4.5 verdes; nenhum `paid` alterado em teste |
| **PR-9** US-09 (P1-3) | Inserir novos pendentes antes de remover os antigos; falha mantém antigos | Teste de falha de insert e de falha na remoção verdes; teste concorrente documenta risco (sem corrigir) |
| **PR-10** US-10 | Servidor recalcula `status`/`total_amount`; rejeita `cancelled`; aviso; notificação | Testes de servidor e notificação verdes |
| **PR-11** US-15 | Modal de resultado do lote (pagamento e exclusão) | Teste de API do contrato de resposta e revisão de código do modal; seleção das falhas decidida |
| **PR-12** P2-3 | Recolher pendentes de funcionário removido; KF-25/26 normais | `it.fails` removidos; pagos intocados |
| **PR-13** P2-2 | Conferir e (se necessário) corrigir precedência do override | Teste de precedência verde |
| **PR-14** US-08 | Ponto único de gravação de auditoria com antes/depois | Desenho do arquiteto aprovado; testes de criar, editar, excluir comissão geram entrada |
| **PR-15a** US-14 análise | Análise de impacto 5.1 + testes T0 (sem migration) | Análise entregue e aceita pelo usuário |
| **PR-15b** US-14 | M-2 (arquivo, reversão, runbook) + código compatível com `date` e `timestamptz` + gravação/exibição em fuso | Testes `tests/db` de idempotência, reversão e dia preservado verdes; runbook entregue; execução em produção só pelo usuário |
| **PR-16** P2-4 | Vigência por data de entrada da OS | Pendências de desenho decididas; testes de vigência verdes |

A ordem de PRs acima prioriza dano financeiro ativo (pay, lote, exclusão) e só depois visibilidade e demais. US-08 foi posicionada depois de US-01/06 apenas porque estes precisam do evento do histórico e do motivo; se o arquiteto decidir o ponto único cedo, PR-14 pode subir e PR-1/2/4 já o usam. Esta é uma decisão de ordem a confirmar (pergunta Q-B).

---

## 4. Itens: testes, arquivos, riscos, aceitação

Cada item segue T0 (caracterização) → T1 (novos em red) → C (código) → R (revisão).

### 4.1 US-01 (P0-1): excluir registro pago com estorno e motivo. **Migration M-1 aprovada para escrita**

- **Arquivos prováveis [V]**: `server/api/reports/commissions/[id].delete.ts` (hoje só filtra por `organization_id` e apaga), exclusão em lote (localizar o endpoint chamado pela tela; **não encontrado nesta busca**: verificar na Fase 0), `server/utils/financial-transaction-deletion.ts` (padrão de soft delete de transação e fontes), `server/utils/os-history/events.ts` (`commission.removed`, `commissionRemovedPayload`), nova migration (colunas motivo/ator/data em `employee_financial_records`), `app/pages/app/reports/commissions.vue` e componentes (pedir motivo).
- **T0**: manter OSH-125 e KF-44 como estão e rodar. Acrescentar caracterização: excluir paga hoje deixa despesa, extrato e saldo intactos (estado órfão) e sem coluna de motivo.
- **T1 (red)**, camada API com fake:
  1. DELETE de `paid` sem motivo: 400, nada alterado.
  2. DELETE com motivo: despesa vinculada com soft delete, extrato com **nova linha de estorno de valor inverso** (original preservada), saldo restaurado, registro com `deleted_at`, motivo, ator, data; mesma permissão (`financial.delete`); evento `commission.removed` com `was_paid: true` e motivo.
  3. Cobre todos os `record_type` (comissão, bônus, adiantamento, salário).
  4. Paga sem despesa vinculada (órfã): soft delete com motivo, saldo inalterado, marca "sem despesa".
  5. Pendente: comportamento atual preservado (sem motivo exigido? **ver pergunta Q-C**).
  6. Falha simulada em cada etapa (reverter despesa, criar linha de estorno, atualizar saldo, soft delete do registro) e falha do desfazer: nada pela metade; falha do desfazer vira erro crítico com log.
  7. Concorrência: dois DELETE simultâneos do mesmo registro pago estornam uma vez.
  8. Lote: um único motivo para todos; falha parcial listada (contrato da US-15).
  9. Isolamento: registro de outra org retorna 404 sem estorno.
  10. Invariante I10 (helper `expectI10` de `financial-payments.test.ts`): saldo = soma do extrato.
- **Riscos**: estorno sem transação real (a RPC/transação completa foi adiada): depender de ordem de passos + desfazer por valor movido; migration em produção; deleção do extrato original **proibida** (preservar). Impacto em relatórios de caixa por conta de nova linha de extrato.
- **Aceitação**: critérios da US-01 e do complemento (extrato, lote, órfã) no documento.
- **Aprovações**: migration (ver seção 5); financial-auditor e data-integrity-auditor revisam o desenho de estorno antes do C.

### 4.2 US-02 (P0-2): pagamento idempotente

- **Arquivos [V]**: `server/api/reports/commissions/[id]/pay.post.ts` (ordem atual: despesa, saldo, extrato, e só depois update de status; rollback por `previousBalance` próximo da linha 191), `server/api/financial/pay-commissions-bulk.post.ts` (update na linha ~178-183, rollback `previousBalance` ~209).
- **T0**: C37, C38, "already paid" (400), conta de outra org, `OSH-152` (falha do passo final faz rollback e sem evento órfão), e testes de evento `commission.paid` (origem declarada/inferida).
- **T1 (red)**:
  1. Duas chamadas simultâneas (`Promise.all`) para o mesmo registro: exatamente 1 despesa, 1 linha de extrato, 1 débito de saldo; a perdedora recebe **409** "já paga".
  2. A reserva acontece antes da movimentação: assert da ordem de writes via `fake.writes` (update condicional com filtro `status=pending` antes do insert da despesa).
  3. Movimentação falha depois da reserva: registro volta a `pending`; saldo restaurado **pelo valor movido**.
  4. Rollback não sobrescreve débito concorrente: pagamento A falha enquanto pagamento B (outro registro, mesma conta) debita; saldo final = inicial − B.
  5. Sequencial "já paga": 409 (substitui C38 e linha ~119 do OSH).
  6. Eventos: a perdedora não grava `commission.paid`.
- **Riscos**: fake pode não reproduzir interleaving/linhas afetadas (ver 1.3); 400→409 muda contrato para a tela (verificar tratamento de erro no front); não resolve duplicidade na liberação (adiado).
- **Aceitação**: US-02 do documento.

### 4.3 US-03 (P0-3) + US-17 (P1-12) + P2-8 no lote

- **Arquivos [V]**: `pay-commissions-bulk.post.ts` (`record_type` aceito sem filtro na linha ~95; catches vazios 196-214), `pending-bulk-payment-rollback.md` (FIN-1).
- **T0**: testes atuais do lote em `f1-handlers-outside-os.test.ts` (`bulkCommissions`) e `financial-payments.test.ts`; caracterizar que erro de insert/extrato/saldo é ignorado hoje (red documental em `it.fails`).
- **T1 (red)**:
  1. Falha simulada em cada etapa (insert do lançamento, extrato, update de saldo, update de status): o item falha, permanece `pending`, saldo intacto, os demais itens do lote seguem; resposta separa `pagos` e `falhas`.
  2. Falha do desfazer: item sai como **falha crítica**, com alerta de possível inconsistência, log servidor com id do registro, sem nova tentativa.
  3. Item que perde a corrida: lista de falhas com motivo "já paga"; só vira `paid` quem teve update com 1 linha e `status='pending'`.
  4. US-17: lote aceita comissão e bônus; adiantamento e salário aparecem como não elegíveis (listados na resposta, nada pago). **Antes do C**: verificar que bônus paga com mesmas regras de extrato, saldo e idempotência (pendência do documento); se não, é achado.
  5. Isolamento por organização (ids de outra org entram como falha/ignorados, nunca pagos).
  6. Rollback por valor movido sob concorrência na mesma conta.
- **Riscos**: mudança de contrato de resposta (consumido pelo front e pelo audit `commission.pay_bulk`); `no-empty` do lint (QLD-2) some junto.
- **Aceitação**: US-03 e US-17 do documento.

### 4.4 US-05 (P0-5): "Filtrar por"

- **Arquivos [V]**: `server/api/reports/commissions.get.ts` (filtro por entrada da OS), `server/api/reports/export-commissions.post.ts`, `server/api/employees/[id]/export-commissions.post.ts`, `app/composables/useReportDateRange.ts`, `app/composables/useCommissionsReportList.ts`, `app/pages/app/reports/commissions.vue`.
- **T0**: `tests/fast/reports/reports.test.ts`/`reports-consistency.test.ts` com o filtro atual (entrada da OS) fixam o padrão.
- **T1 (red)**: parâmetro de campo de data (entrada, geração, pagamento): caso de referência (OS de outubro paga em novembro aparece com filtro de pagamento de novembro e não aparece com filtro de entrada de novembro); padrão sem parâmetro = entrada da OS; **pendentes continuam aparecendo** com filtro de pagamento; totais/KPI/gráfico coerentes; exportação respeita o campo; isolamento por org; limites de mês (virada de mês em BRT).
- **Riscos**: exportação e relatório do funcionário devem usar o mesmo campo; coluna exibida muda com o filtro (UI). Interação com US-14 (`payment_date` timestamptz muda comparação por dia): US-05 deve ficar numa função de filtro única para a US-14 mexer em um só lugar.
- **Aceitação**: US-05. **Tela**: sem revisão visual; só revisão de código (`code-reviewer`).

### 4.5 US-06 (P0-6) e US-09 (P1-3): recálculo

- **Arquivos [V]**: `server/utils/service-order-commissions.ts` (recalcula, apaga pendentes, `commission_manual_adjustments_log`), `server/api/service-orders/[id]/generate-commissions.post.ts`, `server/utils/os-history/events.ts` (`commission.recalculated`/`regenerated`), `app/components/reports/commissions/CommissionsDetailSlideover.vue`, componentes do card da OS (localizar o botão "Recalcular").
- **T0**: C27–C34 de `commissions-release.test.ts`; `KF-36`; testes de `commission.recalculated`.
- **Desenho prévio** (software-architect, curto): endpoint de **pré-visualização** (diff sem escrita) separado do de aplicação, ou parâmetro `dryRun`. Decidir antes de T1.
- **T1 (red) US-06**: diff por funcionário (valor atual, novo, a remover); motivo obrigatório (400); pagos aparecem como não recalculáveis e **nenhum `paid` é alterado**; OS mista recalcula só pendentes; evento no histórico com ator, data, motivo e resumo antes/depois por funcionário; botão por linha paga desabilitado com tooltip (condição de desabilitar em teste unitário/de API e revisão de código, sem navegador); aviso para OS anterior ao cutover (somente nelas); regeração: data informada vira `reference_date`, `created_at` intocado, aceita só dentro de (OS, OS + 3 meses] (inclusividade pendente).
- **T1 (red) US-09**: falha de insert dos novos: antigos permanecem; falha na remoção dos antigos depois do insert: resultado reportado como falha, OS nunca fica sem comissão; teste concorrente de liberação documenta delta duplo como **risco conhecido** (`it.fails`/comentário, sem corrigir).
- **Riscos**: pendentes duplicados temporários; diff deve usar o mesmo motor da aplicação (reutilizar `resolveCommissionPlanRules`/motor, sem duplicar cálculo).
- **Aceitação**: US-06 e US-09.

### 4.6 US-08 (P1-5): trilha de auditoria

- **Arquivos [V]**: `server/plugins/audit-log.ts`, `server/utils/audit/{build,config,derive,record,sanitize,queue}.ts`, `tests/fast/audit/*`, `tests/db/audit-logs.sql.test.ts`, `docs/audit/audit-log-plan.md`.
- **Fase de verificação (obrigatória antes de T1)**: o plugin já grava toda escrita `/api/**`; confirmar (a) se está ativo em produção e por que só aparecem `/api/users/*` [PO], (b) se rotas de OS, parcela e comissão são cobertas com `resource_id` correto, (c) o que falta de fato: valores antes/depois e registros afetados em lote. A US-08 pode ser **menor** do que o documento supõe.
- **T1 (red)**: para criar, editar e excluir comissão (e parcela, e OS), existe linha com ator, ação, recurso, antes e depois; lote registra os ids afetados; falha de gravação de auditoria nunca quebra a resposta (propriedade já testada em `plugin.test.ts`, manter).
- **Riscos**: volume e dados sensíveis (sanitização); duplicidade com evento do histórico da OS (mantêm papéis distintos, não substituir).
- **Aceitação**: US-08. **software-architect** decide o ponto único (por exemplo, helper chamado pelos handlers, ou captura no plugin com contexto).

### 4.7 US-10 (P1-1): editar OS liberada

- **Arquivos [V]**: `server/api/service-orders/index.post.ts` (edição; aceita `status` e `total_amount` do cliente; FIN-2), front da edição da OS, `notifications` (migration 46), `server/utils/os-history`.
- **T0**: testes de edição existentes em `tests/fast/service-orders/` (localizar na Fase 0) e `f2-handlers-p0.test.ts` (`it.todo` do FIN-2).
- **T1 (red)**: (1) `total_amount` e `status` calculados no servidor, valor do cliente ignorado; (2) `status=cancelled` na edição rejeitado (resolve FIN-2); (3) OS com comissão liberada e editada: resposta sinaliza "comissões podem estar desatualizadas" e **nada é recalculado**; (4) notificação criada para o administrador da org e para usuários com a permissão de pagar comissão (um registro por destinatário, link para a OS, sem e-mail), apenas da mesma org; (5) sem comissão gerada: sem notificação; (6) edição sem permissão financeira continua permitida.
- **Riscos**: recálculo de `total_amount` no servidor precisa da mesma fórmula do front (verificar itens, descontos, impostos; não inventar regra); ruído de notificação em cada edição (decidir se notifica a cada edição ou uma vez).
- **Pendências**: texto da notificação e chave exata da permissão (Q-A).

### 4.8 US-11 (P1-2): cancelar/excluir OS com comissão paga

- **Arquivos [V]**: `server/api/service-orders/[id]/cancel.post.ts` (~120-157), `server/api/service-orders/[id].delete.ts` (~66-103), `payment.delete.ts` (já 409).
- **T0**: `KF-40` (`it.fails`, linha ~395 de financial-payments). **T1**: cancelar e excluir OS com comissão `paid` retornam 409 sem alteração de saldo, parcelas, comissões; OS só com pendentes continua cancelando como hoje; após estorno por US-01, cancelar passa. **Dependência**: o fluxo completo "estornar e depois cancelar" só testa de ponta a ponta depois da PR-4. **Risco**: FIN-3 (modo `full`, estorno de recebimento) é outro assunto e permanece fora.

### 4.9 US-12 (P1-6, P1-7): relatório coerente

- **Arquivos [V]**: `server/api/reports/commissions.get.ts` (soma do gráfico e bônus soft-deletado), filtro de forma de pagamento (`no_payment_method` x `no_payment`; localizar no back e no front), opções boleto e cheque.
- **T1**: gráfico = KPI com bônus soft-deletado no seed; arredondamento consistente; filtro "Sem pagamento" retorna OS sem forma; boleto e cheque filtram. Camada API/fake + unit da função de soma.

### 4.10 US-14 (P1-9): `payment_date` timestamptz. **M-2 aprovada para escrita, após a análise de impacto (5.1)**

- **Arquivos prováveis [V]**: `supabase/migrations/..._020` (coluna `date`), `pay.post.ts:149`, `pay-commissions-bulk.post.ts:184`, `reports/commissions.get.ts`, exportações, `reports/employees.get.ts`, histórico da OS, bonuses (mesma tabela). Lista completa de usos de `payment_date` em `employee_financial_records` a levantar com grep na análise de impacto.
- **T0 (antes da análise)**: caracterizar com `TZ=America/Sao_Paulo` e relógio simulado a 21h30 BRT: hoje `payment_date` sai com o dia seguinte (UTC). Caracterizar filtros por dia em relatório, exportação, relatório do funcionário, histórico.
- **T1**: pagamento às 21h30 BRT grava o instante e o dia BRT na exibição; relatório agrupa por dia no fuso de referência definido (decisão pendente); despesa e extrato vinculados com o dia definido; limites de dia nos filtros; migração de dados: antigos com 12h de Brasília, dia preservado (teste em `tests/db`: migration aplicada sobre linhas `date` mantém o dia). Bônus, adiantamento e salário (`record_type`) não regridem.
- **Aceitação**: US-14. **Aprovações**: seção 5. Sem correção do histórico (D-11).

### 4.11 US-15 (P1-10), US-16 (P1-11): telas de lote e conta

- **US-15**: consome o contrato da PR-2. Teste API já coberto em 4.3; Sem E2E (testar no contrato de API e revisar o código do modal): 5 selecionados, 3 falham: modal mostra 2 pagos e tabela de 3 falhas com motivo; falha crítica destacada; vale para pagamento e exclusão em lote. Pendência: falhas continuam selecionadas?
- **US-16**: T0 inverte o teste "uses the first active account". T1: sem `bankAccountId` retorna 400 de validação; conta de outra org 400; conta inativa 400; UI abre com conta sugerida (qual: pendência) e envia sempre explícita. Arquivos: `pay.post.ts:62-75`, front do modal de pagamento. Bônus e lote já exigem conta? verificar na Fase 0.

### 4.12 P2-2: override vence

- **Arquivos [V]**: `lib/utils/employee-commission-engine.ts`, `server/utils/service-order-commissions.ts` (log de override, "último vence"), `docs/finance/commissions-manual-override.md`.
- **T0 (verificação primeiro)**: escrever teste de caracterização "OS com override ativo e regra específica do plano padrão para a mesma categoria": registrar qual vence hoje (o documento diz que o comportamento atual não foi verificado). **T1**: se hoje a regra específica do plano vence, teste red de "override vence". Se já vence, só fica como teste de regressão. Riscos: mudar precedência altera recálculos (produção tem 0 OS com override [PO]).

### 4.13 P2-3: recolher pendentes de funcionário removido

- **Arquivos [V]**: `server/utils/service-order-commissions.ts`; testes `KF-25`, `KF-26` em `commissions-release.test.ts` (linhas ~304 e ~310).
- **T1**: remover `it.fails` dos dois (viram normais, red até o C); adicionar: pagos nunca alterados; funcionário removido com comissão paga e pendente: só o pendente recolhido; regra que passa a render 0 recolhe pendente no fluxo automático (KF-26). **Risco**: interação com US-09 (ordem insert-antes-de-remover) e com o evento `commission.removed`. Executar depois da PR-9.

### 4.14 P2-4: vigência por data de entrada da OS. **BLOQUEADA (desenho)**

- **Arquivos [V]**: `lib/utils/employee-commission-engine.ts:91-101` (versão válida por mês), `server/api/commissions/[id]/assignments.post.ts` (conflito só no mês atual, linha ~64), `server/api/commissions/[id]/versions.post.ts` (`effectiveFrom` sem validação), tabela `employee_commission_plan_assignments` (sem data), `server/utils/employee-commission-plans.ts`.
- **T0**: caracterizar o motor com datas diferentes de OS e versões de regra; caracterizar conflito só no mês atual.
- **T1** (somente após o desenho): geração, liberação e recálculo usam o plano vigente na data de entrada da OS; sem plano na data: zero e registrado no diff do modal; validação de conflito por período (dois planos cobrindo o mesmo período para o mesmo funcionário); `effectiveFrom` validado; OS anteriores a uma mudança permanecem no plano antigo mesmo recalculadas; pagos intactos.
- **Pendências de desenho (documento)**: (1) vigência na atribuição é necessária ou as versões bastam, (2) conflito considera período da OS e `effectiveFrom`, (3) o que `effectiveFrom` aceita (mês, passado, futuro), (4) efeito sobre D-15 e OS já com pago, (5) qualquer migration em atribuições exige aprovação. **software-architect** produz o desenho; o usuário decide (1) e (3) antes de qualquer T1.

### 4.15 P2-8: `organization_id` + isolamento

- Aplicado nos handlers das PR-1, PR-2, PR-4, PR-5: todo `update`/`delete`/`insert` em `employee_financial_records`, `financial_transactions`, `bank_account_statements`, `bank_accounts` inclui `organization_id`. Teste padrão: seed com registro/conta de outra org, handler real, 404 (ou falha) e `fake.writes` sem escrita na linha da outra org; reusar `guardSeed` e o padrão "org-b" de `f1-handlers-outside-os.test.ts`. **security-analyst** revisa a PR-2 (lote, múltiplos ids) uma vez.

### 4.16 Fase V: verificações (sem implementação)

| Item | O que verificar | Saída |
|---|---|---|
| P1-8 / US-13 | Teste de componente/API do detalhe (`reports/commissions/[id].get.ts`) com OS de 3 itens: lista completa, item atual marcado (`isCurrentRecord`), soma dos itens bate com o valor | Passa: fechar P1-8 como já atendido, manter o teste como regressão. Falha: abrir achado |
| P2-9 / Q16 | Comissões geradas pelo motor novo gravam regra usada (campos de snapshot, migração 054; `commission_amount_snapshot` aparece na linha ~123 de `service-order-commissions.ts`)? | Relatório curto; sem preenchimento retroativo |
| P2-11 | Paginação `fetchAllOrganizationRows`: a consulta tem `order` por coluna única? Teste com seed de empates no `created_at` e página com `range` | Estável ou achado |
| US-08 | Gap do plugin (ver 4.6) | Decide o tamanho da PR-14 |
| US-17 | Bônus no lote segue mesmas regras | Confirma pré-condição |
| P2-2 | Precedência atual do override | Decide se PR-13 é só teste |

---

## 5. Migrations: aprovadas para escrita, execução em produção só pelo usuário

Atualização do usuário (2026-11-15): M-1 (US-01) e M-2 (US-14) estão **APROVADAS para serem escritas**. Regras:

- O `developer` apenas **cria os arquivos de migration no repositório** e roda em ambiente **local/teste** (`pnpm test:stack`, `pnpm test:db`). **Jamais contra produção.** Nem o agente nem o main session executam migration em produção; quem executa é o usuário, seguindo o runbook de cada migration.
- Cada migration entrega obrigatoriamente: (a) script **idempotente**; (b) script de **rollback/reversão**; (c) **checklist do usuário** (backup antes, janela, contagens antes/depois, queries de validação **somente leitura**); (d) **ordem de deploy**.
- Ordem de deploy: migration antes do código que depende dela; o código deve ser **compatível com o schema antigo e o novo** sempre que possível, para não quebrar durante a janela.
- Numeração: próximo número após `20240101000110_...` (confirmar o último no momento de criar).

| ID | Migration | Estado | Pré-requisito antes de escrever |
|---|---|---|---|
| M-1 (US-01) | Colunas em `employee_financial_records` para motivo, ator e data da exclusão (nomes e tipos propostos pelo software-architect; anuláveis, sem default pesado) | **APROVADA para escrita** | Verificar RLS, índices e views/funções que leem a tabela; código novo tolera a ausência das colunas (exclusão com estorno só ativa quando existirem) |
| M-2 (US-14) | `payment_date` de `date` para `timestamptz`; registros antigos migrados para **12h de Brasília** (dia preservado) | **APROVADA para escrita, só depois da análise de impacto obrigatória (5.1)** | Análise de impacto concluída e aceita pelo usuário |
| M-3 (P2-4, condicional) | Vigência em `employee_commission_plan_assignments` | **DESCARTADA (Q-I, 2026-11-15):** a vigência fica nas versões de regra, sem mudar a atribuição | Decisão e nova aprovação |
| M-4 (US-10, condicional) | Nenhuma esperada (usa `notifications`). Se faltar tipo/campo de link, nova aprovação | a confirmar | Verificar colunas e constraint de `type` na migration 46 |

### 5.1 Análise de impacto da US-14 (obrigatória ANTES de escrever a M-2)

Entregável do `data-integrity-auditor` + `software-architect` (leitura do repositório; sem acesso a produção), cobrindo:
1. **Outros `record_type`** na mesma tabela: bônus, adiantamento e salário usam `payment_date` (levantar por busca todos os usos em `server/`, `app/`, `lib/`, `supabase/`).
2. **Filtros e exportações** que comparam `payment_date` com `YYYY-MM-DD` (relatório de comissões, exportações, relatório do funcionário, histórico da OS, bônus): como cada um se comporta com timestamptz e como evitar deslocar o limite do dia.
3. **Fuso de referência** para agrupar totais por dia (navegador x organização; pergunta Q-H), para o total não variar por quem consulta.
4. **Despesa e extrato vinculados**, que usam `due_date` e datas do tipo `date`: qual dia gravam a partir do instante.
5. Views, funções, triggers, índices, políticas e tipos TypeScript que dependem da coluna; custo do `ALTER COLUMN ... TYPE` (bloqueio de tabela) e se convém fazer em duas etapas (coluna nova, cópia, troca) para janela curta, com código compatível com os dois tipos.
6. Migração de dados: antigos recebem 12h de Brasília (`America/Sao_Paulo`), dia preservado; os 186 deslocados **não** são corrigidos (D-11).

Os testes de caracterização (T0) da US-14 podem ser escritos durante a análise; a migration só depois.

### 5.2 Conteúdo mínimo por migration (entregue pelo developer)

- Arquivo de migration idempotente (`IF NOT EXISTS`, bloco `DO` conferindo o tipo atual) e arquivo de **reversão** separado (local combinado com o usuário; não executado automaticamente).
- Teste em `tests/db`: aplicar sobre dados de exemplo, reaplicar (idempotência), reverter, conferir contagens e que o dia se preserva (M-2) ou que linhas antigas ficam com colunas nulas (M-1).
- Runbook por migration em `docs/engineering/` (modelo abaixo preenchido com nomes reais).

### 5.3 Runbook de produção (modelo; o usuário executa)

1. **Pré-checagem (somente leitura)**: contagens por `record_type` e `status`; para M-2, contagem de linhas com `payment_date` não nulo, menor e maior data e amostra de 10 registros; guardar o resultado.
2. **Backup** do banco (ou ao menos de `employee_financial_records`) e confirmar que o restore funciona.
3. **Janela**: horário de baixo uso; avisar usuários; sem deploy de código em curso.
4. **Ordem de deploy**: (a) migration; (b) conferência; (c) só então o código que usa colunas/tipo novos. Se o código já publicado for compatível com schema antigo e novo, a ordem tolera falhas.
5. **Execução da migration** pelo usuário (nunca pelo agente).
6. **Conferência pós (somente leitura)**: mesmas contagens do passo 1 (iguais). M-1: colunas existem e estão nulas nas linhas antigas. M-2: tipo é `timestamptz`; o dia em `America/Sao_Paulo` de cada linha antiga é igual ao dia anterior (comparar com a cópia); nenhuma linha nula virou não nula.
7. **Smoke** em homologação primeiro: M-1 pagar e excluir com motivo; M-2 pagar às 21h30 e conferir o dia.
8. **Reversão** se houver divergência de contagem ou de dia: script de rollback; restore se necessário.
9. Registrar o resultado no runbook.

---

## 6. Agentes por fase (menor conjunto)

Ordem de acionamento pelo main session. O `tech-lead` não delega.

| Fase | Agente | Justificativa mínima |
|---|---|---|
| Fase 0 e V | `test-engineer` | Caracterização, extensão de helpers (fake com linhas afetadas e concorrência), verificações P1-8/P2-9/P2-11/P2-2 |
| Antes de T1 em cada item P0 | `test-designer` (uma vez para PR-1/2/4/5, uma para US-05/06/09/10, uma para US-14) | Cenários numerados com critério de aceitação e falhas por etapa |
| Antes do C de US-01/02/03 | `financial-auditor` + `data-integrity-auditor` (uma revisão conjunta do desenho de estorno e rollback) | Valor movido, extrato, saldo, estorno e integridade |
| Desenho | `software-architect` para US-08, P2-4 e nomes/forma da M-1 e do contrato de resposta do lote | Decisões estruturais |
| T1 (testes red) | `test-engineer` | Implementa testes red e depois verdes |
| C | `developer` | Implementa o menor código que satisfaz os testes |
| Revisão | `code-reviewer` ao final de cada PR; `test-reviewer` na PR-1, PR-2 e PR-4 (as de maior risco) e uma vez nas demais em lote | Revisão independente de código e de qualidade de teste |
| P2-8 | `security-analyst` | Uma revisão da PR-2 (isolamento do lote e do estorno) |
| Telas US-05/06/15/16 | Nenhum agente de UI. Sem `ux-ui-designer`, sem `design-review` e sem teste em navegador (decisão do usuário: consome muitos recursos). A UI é validada por teste de API/unidade e `code-reviewer` | Modais de diff e resultado, tooltips, seletor |
| US-14 | `data-integrity-auditor` e `software-architect` na análise de impacto | Antes de escrever a M-2 |

Não acionar: `ux-ui-designer`, `design-review` (decisão do usuário), `product-owner`, `product-researcher`, `geo-specialist`, `seo-specialist`, `marketing-strategist`, `customer-success-specialist`, `reporting-analyst` (a PR-6/7 é coberta por `test-designer`; acionar `reporting-analyst` só se a US-12 revelar divergência de totais), `performance-engineer`.

---

## 7. Perguntas que precisam de decisão do usuário antes de começar

Por item, o que bloqueia (do documento) e o que surgiu na investigação.

Respondidas pelo usuário em 2026-11-15 (exceto Q-D, que depende da proposta do arquiteto).

| # | Decisão | Afeta |
|---|---|---|
| Q-A | **[DECIDIDO]** Destinatários: administrador e quem tem a permissão de pagar comissão (chave exata confirmada no código pelo arquiteto, hipótese `financial.update`). **Uma notificação por OS até haver novo recálculo**; volta a notificar depois do recálculo. Texto a definir no desenho | PR-10 |
| Q-B | **[DECIDIDO]** Pagamento e lote primeiro (PR-1 a PR-3); US-08 depois, na ordem prevista | Ordem |
| Q-C | **[DECIDIDO]** Motivo só para registro **pago**. Pendente continua sendo excluído como hoje, sem motivo | PR-4 |
| Q-D | **ABERTA, adiada:** o arquiteto propõe os nomes das colunas da M-1 (criação já aprovada); o usuário aceita ao receber a proposta, antes da PR-4 | PR-4 |
| Q-E | **[DECIDIDO]** A data de regeração pode ser a própria data da OS (limite inclusivo, até 3 meses após). Valor inicial do campo: data de entrada da OS | PR-8 |
| Q-F | **[DECIDIDO]** Itens com falha **continuam selecionados** após fechar o modal | PR-11 |
| Q-G | **[DECIDIDO, com escopo novo]** A conta sugerida usa a **forma de pagamento preferencial da conta** (`bank_accounts.preferred_payment_method`); se nenhuma conta tiver a preferência correspondente, sugere a **primeira conta ativa**. O usuário confirma ou troca. **Extra:** no modal de criar/editar conta (`app/components/financial/accounts/FormModal.vue`, hoje `UInput` livre) o campo "Forma de pagamento preferencial" passa a ser um **select**. Verificado: a coluna já existe com CHECK de valores permitidos, então a troca é só de tela, sem migration (o arquiteto confirma a lista de valores). **Ponto a confirmar no desenho:** interpretação "a forma de pagamento escolhida no pagamento seleciona a conta cuja preferencial é igual"; o pagamento de comissão hoje não tem forma de pagamento escolhida, o que precisa ser verificado | PR-3 |
| Q-H | **[DECIDIDO]** Fuso fixo `America/Sao_Paulo` para agrupar totais por dia (não varia por quem consulta). A exibição do horário individual pode seguir o navegador. O usuário ainda aceita a análise de impacto antes da M-2 | PR-15b |
| Q-I | **[DECIDIDO]** Só versões de regra (`effective_from`), **sem vigência na atribuição e sem M-3**. Validar conflito por período e aceitar mês passado e futuro (primeiro dia do mês). Sem plano na data da OS: comissão zero, registrada no diff do P0-6. O pagamento já feito nunca muda | PR-16 |
| Q-J | **[DECIDIDO]** Se o bônus não seguir as mesmas regras, corrigir **dentro da PR-2** | PR-2 |
| Q-K | **[DECIDIDO]** O front trata o 409 mostrando uma **mensagem amigável** do tipo "Esta comissão já está paga" (texto final no desenho), tanto no pagamento individual quanto no item "já paga" do lote | PR-1 |

---

## 7.1 Achados da PR-0 que ajustam o plano (2026-11-15)

Fonte: `docs/testing/comissoes-pr0-verificacao.md`. PR-0 entregue de forma parcial (32 testes de caracterização, helpers do fake estendidos, `fast` 2881 passed, 0 failed).

1. **US-17/PR-2:** o lote só pula `record_type === 'adiantamento'`, valor que o CHECK da tabela não aceita (`salary`, `commission`, `advance`, `bonus`, `discount`). Hoje paga `advance`, `salary` e `discount`. Correção: **lista de permitidos** (`commission`, `bonus`). Bônus segue o mesmo caminho e os mesmos defeitos da comissão, corrigidos juntos (Q-J).
2. **PR-1/PR-2:** pagamento individual e lote pagam duas vezes sob concorrência; no lote, erros de insert/saldo/extrato são ignorados; rollback regrava saldo absoluto; updates de saldo e de status do lote sem `organization_id`. O fake já reproduz concorrência com `Promise.all`.
3. **P2-2/PR-13 exige correção de código**, não só teste: override só com catch-all perde para a regra específica de categoria do plano padrão (contraria a decisão "override vence").
4. **Exclusão em lote não tem endpoint** (a tela faz `Promise.all` de DELETEs). US-01 e US-15 criam endpoint e contrato novos (um motivo para todos).
5. **Notificações:** sem utilitário de criação; a tabela já tem `link_path`, `category`, `source`. **M-4 desnecessária** (descartada).
6. **Q-G reaberta (parcial):** o pagamento de comissão não tem forma de pagamento escolhida, então "forma escolhida seleciona a conta" não se aplica. **PR-3 fica adiada até decisão do usuário.** Não bloqueia PR-1, PR-2, PR-4 em diante. O select no modal de conta continua previsto.
7. **Q-K:** nenhum front compara 400; o `catch` é genérico e o lote ignora `results[]`. O front ganha tratamento de 409 e leitura de `results[]` (junto da US-15).
8. **P1-8 não pode ser fechado como atendido:** o detalhe só lista os itens do funcionário do registro e `isCurrentRecord` compara por nome e valor. Continua "a verificar" com teste de API.
9. **P2-9:** snapshot da regra só quando uma única regra contribui (colunas da migration 085).
10. **P2-11:** ordem por `reference_date` sem desempate por `id`, só hipótese; o fake ignora offset em `range`.
11. **PR-7/US-12:** `commissions.get.ts` lê `employee_financial_records` sem `deleted_at is null` (liga ao P1-6).
12. **PR-14/US-08:** plugin de auditoria e `recordAudit` já cobrem pagamento, DELETE, cancelar e generate. Faltam recálculo/liberação automática e antes/depois por registro no lote. Escopo menor que o previsto.
13. **Não caracterizado ainda:** API do detalhe multi-item, DELETE de OS com comissão paga, filtro de soft-delete no `commissions.get`, isolamento por organização completo do lote. Entram nas PRs correspondentes.

---

## 8. Critério de "pronto" global por fatia

1. Testes T0 verdes antes de qualquer mudança; testes T1 vistos falhando pelo motivo certo (registrar saída).
2. Após o C, todos os T1 verdes; os testes alterados (1.5) alterados **só** nos pontos previstos; nenhum `it.fails` removido sem correção correspondente.
3. `pnpm test` (project `fast`) verde; `pnpm test:db` verde quando a fatia tocar `tests/db`; sem E2E nem revisão em navegador (decisão do usuário); as fatias com tela (PR-3, 6, 8, 11) são validadas por teste de API/unidade e `code-reviewer`.
4. Isolamento por organização e falha por etapa cobertos nas fatias de escrita (PR-1, 2, 4, 5).
5. Revisão independente (`code-reviewer`; `test-reviewer` nas de maior risco) sem achados bloqueantes.
6. `docs/testing/known-failures.md` e `docs/engineering/pending.md` (FIN-1, FIN-2, FIN-3 quando aplicável) atualizados por fatia; baseline `docs/testing/commission-safety-net-baseline.md` regravado só se a contagem mudar e com justificativa.
7. Nada em produção, nada de dados reais, nenhum nome de funcionário em testes ou documentação.

## 9. Limitações deste plano

- Linhas de código citadas vêm de leitura parcial e podem se deslocar; confirmar na hora.
- Fake do Supabase pode não reproduzir concorrência; resultado da Fase 0 decide entre estender o fake e usar `tests/db`.
- O endpoint de exclusão em lote e o utilitário de criação de notificações não foram localizados nesta busca.
- Os números de produção (186 pagamentos deslocados, 35 escritas de auditoria etc.) vêm do documento de priorização, não foram reverificados (sem acesso a produção).
