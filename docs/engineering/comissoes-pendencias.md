# Comissões: pendências consolidadas

- Data: 2026-11-16
- Para quem: desenvolvedores que vão resolver os itens e o responsável pelo produto que vai decidir os pontos de negócio.
- Escopo: consolida as pendências dos documentos de comissões (revisões de código e de testes, desenhos, cenários, segurança, auditorias, plano, priorização, estado de execução) e o que sobrou do `pending.md` sobre comissões.
- Este documento não altera código, testes, schema ou dados. Nada foi commitado. Nenhuma migration foi aplicada. Produção não foi acessada.

## Como ler

- **ID do item:** `COM-n`. A numeração agrupa por categoria; a ordem de execução está na seção 4 (ondas).
- **Origem:** preserva os IDs dos documentos (M-1, SEC-01, KF-26, P0-1, D-01, FIN-3 etc.). Siglas de documento estão na seção 7.
- **Prioridade:** herdada da severidade do relatório de origem. P0 vira Alta; P1 vira Média; P2 vira Baixa. Maior vira Alta; Médio vira Média; Menor, Baixa e Informativo viram Baixa. Quando um item vem de mais de um documento, vale a maior. Prioridade não é prazo.
- **Verificação:** a coluna "Arquivo" traz `(verificado)` quando o trecho foi conferido nesta rodada por leitura ou busca. Sem a marca, a referência vem do relatório de origem e não foi reconferida.
- **Caminhos de código:** relativos à raiz do repositório (`server/`, `app/`, `lib/`, `tests/`, `supabase/`).
- **Fato x hipótese:** itens marcados `[H]` são hipóteses do relatório de origem. Itens com "a confirmar" dependem de verificação ou de decisão.
- **Status:** "Pendente" (sem decisão ou sem correção), "Decisão" (bloqueado por resposta do usuário), "Adiado" (adiado pelo usuário), "Aceito" (risco aceito, sem correção planejada).

---

## 1. Resumo

### Contagem de pendências por categoria

| Categoria | Descrição | Itens |
|---|---|---|
| A | Decisões do usuário e bloqueios | 13 |
| B | Defeitos e achados de revisão ainda abertos | 23 |
| C | Segurança e isolamento | 6 |
| D | Integridade de dados e financeiro | 13 |
| E | Lacunas de teste e validação | 16 |
| F | Migrations, dados de produção e entrega | 18 |
| G | Bugs correlatos fora do escopo | 6 |
| H | Riscos aceitos e decisões de não corrigir | 6 |
| I | Adiados pelo usuário | 3 |
| **Total de pendências** | | **104** |

### Contagem por prioridade

| Prioridade | Itens |
|---|---|
| Alta | 18 |
| Média | 41 |
| Baixa | 45 |
| **Total** | **104** |

### Marcados como RESOLVIDO ou OBSOLETO (não são pendência)

- 32 itens (seção 3). Exemplos: P0-1, P0-2, P0-3, P1-2, P1-3, P2-2, P2-3, KF-25, KF-26, KF-40, KF-44, M-1 da PR-1, M-1 da PR-2.
- 2 itens encerrados por decisão de descarte: US-04 e US-18 (sem ação).

### Os 5 itens que mais bloqueiam ou arriscam

1. **Modo `full` sem decisão sobre o destino (COM-1, COM-2).** Comissão é liberada e paga antes do recebimento. Há R$ 42.676,39 em pendentes (D-16), e o destino dos pendentes de OS não quitadas não foi decidido (Q1). Quando a OS é estornada ou cancelada em `full`, a regra ainda está em aberto (FIN-3).
2. **Pagamentos em duplicidade e despesas órfãs em produção (COM-77, COM-78, COM-79).** D-01 (R$ 3.337,74), D-02 (R$ 4.301,11) e D-03 (R$ 2.555,29). A recuperação depende das decisões Q3 e Q4 do financeiro.
3. **Despesa de comissão excluída pela tela Financeiro sem estorno (COM-44, D-6).** O registro fica `paid` sem despesa ativa. A regeração pode permitir pagar o mesmo valor de novo.
4. **Lost update de saldo (COM-43, R-1, P1-4 adiado).** Pagamento, estorno e recebimentos leem e gravam o saldo sem atomicidade. O lock em memória só vale dentro de uma instância.
5. **Total e status da OS vindos do cliente (COM-4, D-1, KF-37).** Editar uma OS liberada não recalcula nada. Esse é o caminho dos pagamentos a maior (D-05, D-06).

**Bloqueio de deploy:** a M-2 (COM-72) só pode rodar depois do deploy do código da PR-15a, na ordem do runbook. Se a ordem for invertida, todo pagamento novo aparece no dia anterior.

---

## 2. Pendências por categoria

### A. Decisões do usuário e bloqueios

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-1 | Destino dos pendentes de OS não quitadas em modo `full`: pagar, reter ou descontar. Inclui 17 OS sem recebimento com comissão paga (D-07) e 336 pendentes em estoque, R$ 42.676,39, 313 deles em OS quitadas e `full` (D-16). | PRIO Q1, D-07, D-16, P0-4 | Alta | P0-4 foi decidido como "manter `full` sem mudança"; o destino dos pendentes ficou com o financeiro. | Decisão da diretoria e do financeiro (Q1). Depois de COM-2. | [PRIO](../product/comissoes-priorizacao.md) (seções 3.1, 5 e 6) |
| COM-2 | **[RESOLVIDO 2026-11-15]** Mensagem do bloqueio 409 orienta estornar a comissão antes (o estorno pede motivo): `OS_PAID_COMMISSION_BLOCK_MESSAGE` em `server/utils/service-order-paid-commission-guard.ts`. A regra de `full` segue em COM-1/FIN-3. Pendência original: FIN-3: o que fazer com comissão já liberada quando o recebimento é estornado ou a OS é cancelada/excluída em `full`. A OS já bloqueia cancelar/excluir com comissão paga (409, ver RES-17). Falta a regra para os demais casos (opções A, B, C). | PENDING FIN-3; KF-40; PRIO P1-2; DI-10 (citado, não lido) | Alta | Depende de decisão de negócio. A recomendação do analista é a opção A. | Decisão do responsável; depois `financial-auditor` e `data-integrity-auditor` medem OS afetadas (ver COM-51). | [pending](pending.md) (FIN-3) |
| COM-3 | **[RESOLVIDO 2026-11-15]** Conta sugerida (preferencial, senão primeira ativa estável) em `server/utils/commission-pay-account.ts`; teste `tests/fast/commissions/a4-a5-pay-account-and-types.test.ts`. Pendência original: Conta bancária sugerida no pagamento individual de comissão. Hoje o servidor escolhe a primeira conta ativa, sem ordem. Falta a regra de sugestão e o campo "forma preferencial" em tela (select). | ESTADO (NÃO feito 1); PLANO Q-G e 7.1 item 6; CEN-PR0 (h); PRIO P1-11, US-16 | Média | PR-3 foi adiada: a Q-G não se aplica como decidida, porque o pagamento de comissão não tem forma de pagamento escolhida. | Decisão do usuário sobre o critério da conta sugerida. Depois, PR-3. | `server/api/reports/commissions/[id]/pay.post.ts:62-76` (relatório SEC) |
| COM-4 | **[RESOLVIDO 2026-11-15]** Motor B1/B4/B5/B6 implementado (total e impostos no servidor, `payment_status` derivado, etapas validadas); testes `tests/fast/service-orders/service-order-edit.test.ts`, `service-order-payments.test.ts`, `pr10-edit-liberated-os.test.ts`. B2 (drift de total das OS antigas) é só o script `docs/engineering/queries/b2-drift-total-os.sql`, NÃO executado. FA-03/FA-04 da auditoria seguem como achados. Pendência original: D-1: `total_amount` e `status` da OS vêm do cliente na edição (`keepExisting`), e `payment_status` também (KF-37, P0). Falta a fórmula de total (hoje só `subtotal - desconto` inline em `CreateModal.vue`) e a regra de status. Bloqueia P10-01, P10-02 e P10-22 (`it.todo`). | ESTADO (NÃO feito 2); CEN-PR10-11 (D-1); RT-PR5-16 (B2); PRIO US-10, P1-1, Q7; KF-37 | Alta | Não se inventa fórmula de negócio. A parte de notificação e aviso já foi entregue (RES-12). | Decisão do usuário sobre fórmula de total e regra de status. Depois, a PR-10 server-side. | `server/api/service-orders/index.post.ts:136-137,148` (verificado: `keepExisting('status')`, `keepExisting('payment_status')`, `keepExisting('total_amount')`) |
| COM-5 | Definição de "OS anterior ao cutover" (não existe no código): aviso no recálculo (US-06) e aviso no preview (P8-10 e P8-11). | ESTADO (NÃO feito 3); CEN-PR8-9 (D-3); PRIO US-06 | Média | Não há data ou flag de cutover. A PR-8 foi entregue sem o aviso. | Decisão do usuário sobre a data ou a regra do cutover. Bloqueia COM-87. | Não existe no código (conforme CEN-PR8-9 e ESTADO) |
| COM-6 | **[RESOLVIDO 2026-11-15]** Botão "estornar e regerar" no `app/components/service-orders/OSCommissionsRecalcModal.vue` (contrato em `app/utils/commission-regenerate.ts`). SEM atomicidade: ver M1 (aberto). Pendência original: Regerar comissão após estorno sem ponto de entrada na tela. O backend aceita `referenceDate`, mas nenhuma tela chama o modo de regeração. Falta o fluxo "estornar e regerar" e o campo de data com tooltip. | ESTADO (NÃO feito 5); CEN-PR8-9 (D-7, P8-16); PRIO US-06 (datas do regerado) | Alta | Decisão de fluxo de tela. Sem ela, a correção de comissão paga lançada errada depende de API. | Decisão do usuário sobre onde o fluxo entra; implementação no modal de recálculo. | `server/api/service-orders/[id]/generate-commissions.post.ts` (backend); `app/components/service-orders/OSCommissionsRecalcModal.vue` (modo sem chamador) (relatório) |
| COM-7 | Confirmar que a M-1 não será criada. As colunas de motivo, ator e data já existem (`deleted_at`, `deleted_by`, `deletion_reason`, `deletion_source`). | ESTADO (NÃO feito 4); PLANO Q-D; DESENHO-ESTORNO A-1 e seção 5 | Média | Q-D ficou aberta. A PR-4 foi entregue sem migration. | Confirmação do usuário (aceite da proposta sem migração). | `supabase/migrations/20240101000084_add_deletion_audit_to_employee_financial_records.sql` (relatório) |
| COM-8 | **[RESOLVIDO 2026-11-15]** Teste de caracterização: `tests/fast/commissions/commissions-release.test.ts` (describe "COM-8 / COM-14", 3 testes). Decisão: comportamento intencional. Pendência original: Recebimento após estorno libera nova comissão pendente pelo fluxo automático, porque `existingRecords` agora ignora soft-deletados. Falta confirmar se é a regeração pretendida ou efeito colateral. | RC-PR8-9 M-1; ESTADO (NÃO feito 6) | Alta | Mudança no ramo automático, sem teste de caracterização. O produto precisa confirmar. | Confirmação do responsável pelo produto; teste de caracterização no ramo automático. | `server/utils/service-order-commissions.ts:372-378` (relatório) |
| COM-9 | **[RESOLVIDO 2026-11-15]** Testes: `tests/fast/commissions/commissions-release.test.ts` (describe "COM-9", 3 testes). Pendência original: Pendente de responsável sem plano na data da OS é recolhido pelo pagamento automático (efeito da vigência por versão). Falta confirmar com o negócio. | RC-PR10-16 F-6 (risco ligado à PR-16) | Média | Depende da regra de vigência em uso. Hipótese de impacto. | Confirmação do negócio. | `server/utils/service-order-commissions.ts:816-830` (relatório) |
| COM-10 | **[RESOLVIDO 2026-11-15]** Pagamento individual do relatório restrito a comissão e bônus: `server/api/reports/commissions/[id]/pay.post.ts:16`; teste `tests/fast/commissions/a4-a5-pay-account-and-types.test.ts`. Pendência original: Pagamento individual aceita qualquer `record_type` (advance, salary, discount). O lote já restringe a comissão e o bônus. Falta decidir se o individual também restringe. | SEC SEC-06; CEN-PR1-2 (O-7); CEN-PR0 (f) | Baixa | Hipótese de regra de negócio, sem escalada de privilégio. | Decisão do product-owner e do financial-auditor. | `server/api/reports/commissions/[id]/pay.post.ts:44-53` (relatório) |
| COM-11 | Rastreabilidade: comissão com várias regras grava snapshot `null` (campos de regra só com uma regra). Falta decidir se o detalhamento por regra é necessário. | PRIO P2-9, Q16; CEN-PR0 (b) | Baixa | Q16 está "a verificar". Sem preenchimento retroativo (Q8). | Decisão do produto (Q16). | `server/utils/service-order-commissions.ts:202,221-225` (relatório) |
| COM-12 | **[RESOLVIDO 2026-11-15]** KPI e gráfico com total = pago + pendente (canceladas fora): `server/api/reports/commissions.get.ts:149,171` e `export-commissions.post.ts:176`; testes `tests/fast/reports/commissions-report-us12.test.ts` e `reports-consistency.test.ts` (R22). Pendência original: Relatório: o KPI "total" inclui `cancelled`, enquanto paid e pending não. Logo, total não é paid mais pending quando há cancelada. Falta fixar o critério. | RC-PR7 R7-03; CEN-PR7 (D-2) | Baixa | Consistente entre KPI e gráfico. É definição de produto. | Decisão do produto. | `server/api/reports/commissions.get.ts:152-158` (relatório) |
| COM-13 | **[RESOLVIDO 2026-11-15]** Texto aprovado aplicado; teste literal em `tests/fast/service-orders/pr10-edit-liberated-os.test.ts:199`. Pendência original: Texto da notificação de OS editada com comissão liberada (texto final pendente de aprovação). | CEN-PR10-11 (D-12); PRIO P1-1 | Baixa | O envio existe; falta aprovar o texto. | Aprovação do texto pelo product-owner. | `server/api/service-orders/index.post.ts:379-410` (verificado: função `notifyCommissionsStale`; texto não lido) |

### B. Defeitos e achados de revisão de código ainda abertos

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-14 | **[RESOLVIDO 2026-11-15]** KF-36 virou teste normal (4 testes): `tests/fast/commissions/commissions-release.test.ts:286-310` (regra zero remove pendentes com motivo e confirmação; com pago, 409). Pendência original: KF-36: recálculo manual de funcionário sem regra aplicável apaga pendentes. A revisão confirma diff e motivo (PR-8), mas o teste continua `it.fails`. Remover pendente quando a regra zera é o desenho atual (P8-27). Falta decidir: remover ou recusar. | KF-36; RT-PR5-16 (lista de `it.fails`); CEN-PR8-9 (P8-27) | Alta | A regra zero tem desenho próprio e o KF pede outra solução. Sem decisão, o teste não fecha. | Decisão do usuário. Depois converter `it.fails` em teste normal. | `tests/fast/commissions/commissions-release.test.ts:285` (verificado) |
| COM-15 | Exportação de comissões diverge da tela: bônus sem OS não é exportado (a tela inclui), e o total do export soma todos os tipos sem arredondamento. | RC-PR7 R7-01; ESTADO (item 8) | Média | Pré-existente, fora da PR-7. | Ajuste de código depois da decisão de COM-12. | `server/api/reports/export-commissions.post.ts:105-108,172,207` (relatório) |
| COM-16 | KF-32: comissão pendente de OS excluída some do relatório, mas continua em `employee_financial_records`. | KF-32; CEN-PR7 (P7-14) | Média | O `it.fails` foi mantido de propósito, para não passar sem querer. | Decisão de produto sobre o que o relatório mostra para OS excluída. | `tests/fast/reports/reports-consistency.test.ts` (KF-32) (relatório) |
| COM-17 | Recolhimento automático de pendente (PR-12) não grava `commission.removed` no histórico da OS. Só vai para a auditoria. | RC-PR10-16 F-6; KF-26 (parcial) | Baixa | Risco menor; o contrato do teste não exige evento. | Decisão de produto se deve aparecer no histórico. | `server/utils/service-order-commissions.ts:756` (relatório) |
| COM-18 | Exclusão da OS: o contador `deletedCommissions` incrementa sem checar o resultado do delete. No cancelamento, a reversão segue se a confirmação falhar por erro de banco. | RC-PR5-6 P5-F2 | Baixa | Pré-existente. | Correção simples de código. | `server/api/service-orders/[id].delete.ts:95-111` (verificado: retorno do helper ignorado) |
| COM-19 | Mensagens 409 de cancelar e excluir OS em idiomas diferentes (novas em português, existentes em inglês). | RC-PR5-6 P5-F3; CEN-PR7 (P5-12, D-13) | Baixa | Cosmético. | Padronizar o texto. | `server/api/service-orders/[id]/cancel.post.ts` (relatório) |
| COM-20 | Exclusão em lote na tela: após sucesso parcial o modal fecha e limpa o motivo; itens NOT_FOUND e ALREADY_DELETED continuam selecionados ("fantasmas"); o texto "excluídas permanentemente" é impreciso para pagas. | RC-PR4B (menores) | Baixa | Ajuste de UI, pré-existente à entrega. | Ajuste de UI. | `app/pages/app/reports/commissions.vue:376-400` (relatório) |
| COM-21 | Idempotência do estorno depende do prefixo "Estorno" na descrição do extrato. Uma linha alheia com o mesmo prefixo suprime o crédito. Trocar por marcador estruturado. | RC-PR4A (menor); RT-PR4 (B-2) | Baixa | Heurística aceita no desenho; probabilidade baixa. | Decisão técnica do arquiteto (marcador em `notes`). | `server/utils/commission-paid-reversal.ts:120` (relatório) |
| COM-22 | Valor inválido do "Filtrar por" vindo da URL ou do localStorage fica no estado da UI. O servidor cai em `entry`, mas o seletor pode aparecer vazio. | RC-PR5-6 P6-O1 | Baixa | Observação; não bloqueante. | Normalizar no cliente. | `app/pages/app/reports/commissions.vue` (relatório) |
| COM-23 | Reversão da reserva: no individual, `payment_date: null` é fixo (perde a data original, se houver); no lote, o desfazer não filtra `status='paid'`. O bloco de desfazer está duplicado entre os dois handlers, com divergências de mensagem. | RC-PR1 m-2, m-7; RC-PR2 m-5, m-6 | Baixa | Riscos pequenos; refatoração não urgente. | Extrair helper único quando os handlers forem tocados. | `server/api/reports/commissions/[id]/pay.post.ts:245`; `server/api/financial/pay-commissions-bulk.post.ts:265-276` (relatório) |
| COM-24 | Individual: corrida com exclusão responde 409 "já paga" (deveria ser 404). Bônus recebe a mensagem "Esta comissão já está paga". | RC-PR1 m-4, m-5 | Baixa | Cosmético. | Ajuste de mensagem e código. | `server/api/reports/commissions/[id]/pay.post.ts:105` (relatório) |
| COM-25 | Recálculo geral: `items` e `commission_amount` da OS são gravados com o total de todos os funcionários, inclusive o de quem teve pagamento pulado. | RC-PR8-9 m-1 | Média | Pré-existente no desenho, mas o recálculo geral expõe mais. | Documentar ou manter o snapshot do funcionário pulado. | `server/utils/service-order-commissions.ts:334-348, 539-542` (relatório) |
| COM-26 | Timeline do recálculo geral é ambígua: o payload tem `employees`, mas o renderer mostra só "comissão de funcionário recalculada" com os totais. | RC-PR8-9 m-2 | Média | Renderer não atualizado. | Ajuste no renderer. | `server/utils/os-history/render.ts:218-228` (relatório) |
| COM-27 | Tela de comissões: `softRefresh()` roda dentro do `try` de uma ação já concluída. Falha no refresh mostra "Erro ao pagar/excluir", o que pode levar a repetir a ação. | RC-PR11 M1 | Média | Não corrigido. | Mover o refresh para fora do `try`, ou ignorar o erro do refresh. | `app/pages/app/reports/commissions.vue:297-298, 357-358, 373-374` (verificado) |
| COM-28 | Pagamento em lote: `catch` genérico, sem mensagem do servidor e sem reconciliação. Em timeout o resultado pode ser ambíguo. | RC-PR11 M2 | Média | Não corrigido. | Mostrar mensagem do servidor e recarregar a lista no erro. | `app/pages/app/reports/commissions.vue:321-325` (verificado) |
| COM-29 | `POST /commissions`: o rollback do plano não verifica o erro do `delete`. Em falha, fica um plano sem versão, e o nome único bloqueia a nova tentativa. O mesmo padrão aparece em `insertCommissionRuleVersion`. | RC-PR11 M3 | Média | Falha improvável, mas não tratada. | Verificar o erro e registrar; avaliar RPC transacional. | `server/api/commissions/index.post.ts:91-92`; `server/utils/employee-commission-plans.ts:466` (relatório) |
| COM-30 | Versões: o pré-check de duplicidade ignora `error`; `notes` não tem validação de tipo nem de tamanho. | RC-PR11 B1 | Baixa | Protegido pelo UNIQUE. | Ajuste pequeno. | `server/api/commissions/[id]/versions.post.ts:70-75,126` (relatório) |
| COM-31 | Atribuição de plano: aceita plano inativo; checagem de conflito sem transação (TOCTOU); consulta de categorias sem filtro de organização (defesa em profundidade). | RC-PR11 B2; RC-PR10-16 | Baixa | Risco baixo (operação rara). | Decidir se plano inativo pode receber atribuição; ajustar consulta. | `server/api/commissions/[id]/assignments.post.ts`; `server/utils/employee-commission-plans.ts:603` (relatório) |
| COM-32 | Pagamento de comissão a partir do card da OS não envia conta explícita (o servidor escolhe). O `withOrigin` já está aplicado. | RC-PR11 B3 | Baixa | Depende de COM-3. A confirmar: se o servidor resolve a conta. | Depois de COM-3. | `app/components/service-orders/detail/OSCommissionsCard.vue:55` (verificado: `withOrigin('os_detail', ...)`) |
| COM-33 | Acessibilidade e UX: banner de falha sem `role="alert"`; motivo sem limite visível; modal de recálculo sem proteção contra resposta atrasada e sem "tentar de novo" quando a prévia falha. | RC-PR11 B4 | Baixa | Não corrigido. | Ajuste de UI. | `app/components/reports/commissions/CommissionsBulkResultModal.vue:40-49`; `app/components/service-orders/OSCommissionsRecalcModal.vue:63-73` (relatório) |
| COM-34 | **[CÓDIGO FEITO 2026-11-15; M-2 PENDENTE]** Parte de código (A1) feita: exibição em BRT em `app/utils/payment-date.ts`. A migration M-2 AINDA NÃO foi aplicada; a Fase E é do usuário. Pendência original: Data de pagamento exibida no fuso do navegador (`formatPaymentDate`), enquanto totais e filtros usam BRT. Falta decidir se a exibição segue BRT. | RC-PR10-16 F-3; IMPACTO-US14 DA-1, DA-2 | Baixa | Q-H deixou a exibição individual no fuso do navegador. | Decisão de produto (DA-2). | `app/utils/payment-date.ts:2-12` (verificado) |
| COM-35 | Ordenação por data de pagamento compara strings cruas (legado `YYYY-MM-DD` com ISO). | RC-PR10-16 F-4 | Baixa | Risco baixo, já que o PostgREST devolve UTC. | Normalizar a chave de ordenação. | `server/utils/commission-date-filter.ts:63` (verificado) |
| COM-36 | O contrato do lote mudou (`skippedCount` virou alias; status `skipped` removido) sem registro para consumidores externos. | RC-PR2 m-1 | Baixa | Falta registro de mudança (changelog). | Registrar no changelog ou na PR. | `server/api/financial/pay-commissions-bulk.post.ts:303` (relatório) |

### C. Segurança e isolamento

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-37 | **[RESOLVIDO 2026-11-15]** `deleted_at`/conta ativa e conta sugerida em `server/utils/commission-pay-account.ts`; teste `tests/fast/commissions/a4-a5-pay-account-and-types.test.ts`. Pendência original: SEC-01: conta bancária excluída (soft delete) ou inativa pode ser usada no pagamento individual e no lote. A conta padrão pode cair numa conta excluída. Falta `deleted_at is null` nas leituras de conta e decisão sobre conta inativa. Não há teste com conta excluída. | SEC SEC-01, SEC-08; ESTADO (inclui SEC-01 na PR-3) | Média | O filtro de `deleted_at` é independente; a decisão sobre conta inativa depende de COM-3. | Corrigir o `deleted_at` já; decidir conta inativa com COM-3. | `server/api/reports/commissions/[id]/pay.post.ts:62-76`; `server/api/financial/pay-commissions-bulk.post.ts:88,92,161`; `server/api/bank-accounts/[id].delete.ts:22-28` (relatório SEC) |
| COM-38 | SEC-02: mensagens cruas do banco (PostgREST e Postgres) chegam ao cliente e à auditoria. Responder com mensagem genérica e código; detalhe só no log. | SEC SEC-02; RC-PR1 m-6; RC-PR2 m-2 | Baixa | Risco baixo (usuário autenticado com permissão). Falta decidir se a auditoria precisa da mensagem crua. | Ajuste de código e decisão sobre a auditoria. | `server/api/reports/commissions/[id]/pay.post.ts:104,271`; `server/api/financial/pay-commissions-bulk.post.ts:148,291,294,337` (relatório) |
| COM-39 | SEC-03: erros de leitura são descartados (indisponibilidade do banco vira "não encontrado"). Lote aceita ids sem formato e sem teto antes da normalização. | SEC SEC-03; RC-PR2 m-3 | Baixa | A resposta uniforme é intencional; falta observabilidade. | Validar formato dos ids; diferenciar erro de banco de ausência. | `server/api/financial/pay-commissions-bulk.post.ts:70,75,88,92,113,161` (relatório) |
| COM-40 | SEC-04: o update de saldo (individual, lote e `revertStatementOnAccount`) não confere linhas afetadas. | SEC SEC-04 | Baixa | Hoje não é explorável, porque a conta é validada antes com o mesmo filtro. | `.select('id')` e tratar zero linhas como falha. | `server/api/reports/commissions/[id]/pay.post.ts:134-140`; `server/utils/bank-balance.ts` (relatório) |
| COM-41 | Defesa em profundidade: `organization_id` no log de erro (SEC-05); FK composta ou trigger que garanta que conta, extrato e despesa são da mesma organização (SEC-07). | SEC SEC-05, SEC-07 | Baixa | Informativo. O isolamento hoje depende dos filtros da aplicação. | Avaliar em PR de banco separada (exige aprovação de schema). | SEC seção 4 (relatório) |
| COM-42 | Cobertura de isolamento: sem teste de que "outra organização" e "inexistente" dão a mesma mensagem no individual; sem `body.organization_id` no individual; sem teste negativo nas leituras do histórico. | SEC SEC-08 | Baixa | Riscos baixos; o relatório lista as asserções. | Acrescentar as asserções do relatório. | `tests/fast/commissions/` (relatório SEC) |

### D. Integridade de dados e financeiro

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-43 | R-1, lost update de saldo. Débito, reversão, lote e recebimentos leem e gravam o saldo em valor absoluto, sem atomicidade entre escritores. O lock em memória de `applyBalanceDelta` só serializa estornos dentro de uma instância, o que dá falsa sensação de segurança. Falta CAS ou RPC. Associados: PAY-05 (`it.fails`), P9-13 e P9-14 (`it.fails`), P1-4 (UNIQUE/RPC, adiado), P2-7 (ver COM-104). A revisão pede que P4-37 seja reclassificado como intra-processo e que haja teste misto estorno x pagamento. | ESTADO (riscos aceitos, R-1); DESENHO-ESTORNO §3 (R-1) e A-4; RC-PR1 m-1; RC-PR2 m-4; RC-PR4A Me-1; RC-PR4B M-1; RT-PR4 A-1; RT-PR1-2 M-4; PLANO 1.3; PRIO P1-4 | Alta | P1-4 foi adiado pelo usuário. Solução real exige RPC ou update atômico (migration). Risco aceito até lá. | Autorização do usuário para CAS ou RPC (migration), ou aceite formal do risco. Até lá, reclassificar os testes. | `server/utils/bank-balance.ts:30-55` (verificado: lock em 38-46, comentário de limite); `tests/fast/commissions/pr1-pay-individual.test.ts:147` (`it.fails`) |
| COM-44 | **[RESOLVIDO 2026-11-15]** Exclusão no Financeiro de despesa de comissão paga retorna 409 e a tela explica e leva ao estorno: `server/api/financial/[id].delete.ts:51`, `app/pages/app/financial/index.vue:607,648`; teste `tests/fast/financial/com44-delete-commission-expense.test.ts`. Limite: FA-08 (depende do vínculo na despesa). Pendência original: D-6: despesa de comissão excluída pela tela Financeiro (soft delete) sem estorno do extrato. O registro continua `paid`. Depois, a exclusão pela comissão não acha a despesa, não credita e a regeração pode permitir pagar de novo. Falta decidir: estornar o extrato ativo ou bloquear a exclusão pelo Financeiro (409). Ligados: KF-42 (excluir lançamento pago não devolve saldo) e a rota de bônus (COM-90). | RC-PR4A M-2; DESENHO-ESTORNO §2.4 e §4 (item 1); KF-42; CEN-PR7 (D-6, P4-07); RC-PR4B (contexto) | Alta | A própria revisão pede decisão do usuário antes da correção. | Decisão do usuário. Depois, `financial-auditor`. | `server/api/financial/[id].delete.ts:56-65` (relatório) |
| COM-45 | DELETE de comissão paga concorrente com pagamento em andamento. O pagamento reserva `paid` antes de vincular a despesa. Um DELETE nessa janela vê "pago sem vínculo", trata como órfão e responde 200. O pagamento desfaz; o cliente recebe sucesso enganoso. Mitigação parcial: o desfazer da reserva já filtra `deleted_at`. Sem teste. [H] | RC-PR4A Me-2; RC-PR4B Me-2 | Média | Janela curta; análise estática, não reproduzida. | Decidir mitigação (exigir vínculo ou data) ou aceitar; teste de concorrência. | `server/api/reports/commissions/[id]/pay.post.ts:96-110, 165-176` (relatório) |
| COM-46 | Falha crítica na finalização do estorno (individual e lote) não gera auditoria nem evento. O item crítico fica com marcador `in_progress` sem trilha. | RC-PR4A Me-3; RC-PR4B Me-1 | Média | Não corrigido. | Gravar auditoria antes de lançar, ou gerar evento. Decisão do arquiteto. | `server/utils/commission-paid-reversal.ts:259-265` (relatório); `server/api/reports/commissions/bulk-delete.post.ts:88-90,113` (relatório) |
| COM-47 | Recálculo geral (sem funcionário): falha no meio do laço deixa os funcionários 1 a N-1 já substituídos, sem log, sem evento e sem auditoria. O teste cobre só um funcionário. | RC-PR8-9 M-2; CEN-PR8-9 (P9-15) | Alta | Não corrigido (Maior). | Gravar log e evento dos concluídos antes de relançar; teste com dois funcionários. | `server/utils/service-order-commissions.ts:650-800` (relatório) |
| COM-48 | Notificação de OS editada: a deduplicação lê e depois insere, sem unicidade. Duas edições concorrentes podem duplicar a notificação. | RC-PR10-16 F-2; ESTADO (riscos) | Média | Não corrigido. O ESTADO trata como risco. | Decidir se é risco aceito ou corrigir (sem UNIQUE exige schema). | `server/api/service-orders/index.post.ts:379-410` (verificado: leitura e insert) |
| COM-49 | Auditoria por registro: lotes (pagamento e exclusão), process-payment, parcelas e estornos registram só contadores ou ids, sem valor antes e depois por registro. Falta o helper único de auditoria. | RC-PR2 m-7; US08 A.2 e A.4 (P1 e P2); ESTADO | Média | Gap identificado; PR-14 foi entregue só em parte. | Desenho aprovado pelo arquiteto (US08) e priorização. | `docs/architecture/comissoes-us08-p24-desenho.md` (relatório) |
| COM-50 | Auditoria de lote grande: o `changes` de lote de 200 itens passa de 32 KB (cerca de 43,9 KB no pagamento e 41,5 KB na exclusão), e o antes e depois por campo se perde. Os testes estão em `it.fails`. | ESTADO (riscos: auditoria grande); RT-PR5-16 (B1) | Média | Limite conhecido; falta decidir compactação ou teto. | Decisão sobre compactação e teto (US08 D6). | `tests/fast/commissions/pr14-audit-trail.test.ts:281,291` (verificado) |
| COM-51 | FIN-2 (dados): medir OS já editadas com `status = cancelled` que ficaram com recebimento ou comissão ativos. O código já rejeita a transição (RES-20). A medida depende de consulta de produção. | PENDING FIN-2; PLANO 4.7 | Média | Hipótese não medida. | Autorização do usuário para consulta somente leitura. | `server/api/service-orders/index.post.ts:78-79` (verificado) |
| COM-52 | FIN-1 no pagamento de lançamentos (`pay-entries-bulk`): desfazer por saldo absoluto, `catch` vazio (lint `no-empty`) e update de status sem `.eq('status','pending')`. O lote de comissões já foi corrigido (RES-19). | PENDING FIN-1; ESTADO (lint); PLANO 4.3; DESENHO-ESTORNO §4 (item 3) | Média | Fora do escopo de comissão, mas o mesmo padrão. | Decidir se entra em PR própria. | `server/api/financial/pay-entries-bulk.post.ts:162,165` (verificado: `catch {}`) |
| COM-53 | Arredondamento: o saldo é gravado sem arredondar no débito do lote, e há ponto flutuante (10 x R$ 0,10). | RC-PR2 m-4; KF-41 | Baixa | Impacto baixo. Corrigir junto com COM-23. | Ajuste pontual. | `server/api/financial/pay-commissions-bulk.post.ts:165` (relatório) |
| COM-54 | **[CÓDIGO FEITO 2026-11-15; M-2 PENDENTE]** Parte de código (A1) feita. A migration M-2 AINDA NÃO foi aplicada (Fase E, do usuário); o item só fecha depois dela (COM-72). Pendência original: Data do pagamento: instante exatamente em 00:00Z é lido como dia UTC (`snapshotDate`). Pagamento às 21:00:00.000 BRT em ponto também cai no dia anterior no histórico. Coberto pela M-2. [H] | RC-PR10-16 F-7; ESTADO (riscos: snapshotDate) | Baixa | Probabilidade baixa; depende da M-2. | Resolver com COM-72. | `server/utils/os-history/events.ts:187` (relatório) |
| COM-55 | Cancelamento de OS com várias comissões pendentes: se uma das seguintes ganhar 409 (virou paga), as anteriores já foram apagadas e a OS segue ativa. Risco aceito no ESTADO. | ESTADO (riscos: cancelamento com várias pendentes) | Baixa | Risco aceito. | Aceitar, ou reler as pendentes antes do loop. | `server/api/service-orders/[id]/cancel.post.ts:140-166` (verificado: loop com delete e 409 no meio) |

### E. Lacunas de teste e validação

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-56 | Testes PR-1 e PR-2: asserções condicionais no BLK-05 lote x individual (`if/else`); sem teste de evento para bônus com OS; BLK-14 só cobre `financial_transaction_id` nulo; BLK-08 não parametriza todos os casos; BLK-15 (leitura da conta antes da reserva) sem teste; sem teste isolado do retorno booleano de `revertStatementOnAccount`; L-1 a L-8 (comentários e fila de `failNext`). | RT-PR1-2 M-1 a M-4, L-1 a L-8; RT-PR1-2 (lacunas 1 a 4) | Média | Não há registro de correção. | test-engineer. | `tests/fast/commissions/pr2-pay-bulk.test.ts:229-230` (relatório) |
| COM-57 | E2E desatualizado: `skippedCount: 2` ainda é esperado. Com o contrato novo, "já paga" conta como falha. Não foi executado. | RC-PR2 M-2; CEN-PR1-2 (seção 6) | Média | E2E fora deste plano (decisão do usuário). | Atualizar com o test-engineer; executar quando o E2E for autorizado. | `tests/e2e/money-flows.e2e.ts:224` (verificado) |
| COM-58 | Testes PR-4: P4-37 valida lock intra-processo (ver COM-43); o ramo perdedor de P4-37b pode nunca executar; P4-26 sem teste (leitores de relatório); auditoria do lote asserida de forma frouxa (M-4); ramos sem teste em `commission-paid-reversal` (`applyBalanceDelta` nulo, sem extrato, crédito negativo, despesa em duas contas). | RT-PR4 M-1, M-3, M-4, B-1, A-1 | Média | Não tratado. | test-engineer. | `tests/fast/commissions/pr4-delete-bulk.test.ts:320-335, 358-360`; `tests/fast/commissions/pr4-delete-readers.test.ts:5` (relatório) |
| COM-59 | Testes PR-4 (menores): regex estático em P4-41; idempotência por prefixo sem caso negativo; P4-34c aceita dois códigos; P4-33 ambíguo sobre deduplicação; `x-origin` não asserido; helpers duplicados. | RT-PR4 M-2, B-2 a B-7 | Baixa | Não tratado. | test-engineer. | `tests/fast/commissions/pr4-delete-bulk.test.ts:385-414` (relatório) |
| COM-60 | Testes PR-5 a PR-16: `toMatchObject` em 155 ocorrências (payloads de escrita sem `toEqual`); `it.fails` de corrida pode passar por erro de setup (`pr1-pay-individual.test.ts:147`, `pr9-recalc-no-loss.test.ts:212,217`); testes estáticos por regex (`pr16-effective-from.test.ts`, `pr0-characterization.test.ts:206-209`, `pr4-leftovers.test.ts:164-165`); tamanho de `it.fails` dependente de constante. | RT-PR5-16 M1 a M3, B1 | Média | Não tratado. | test-engineer (segunda passada). | Vários (relatório RT-PR5-16) |
| COM-61 | Auditoria: 7 `it.todo` em `pr14` (cancelar OS, excluir OS, generate-commissions etc.) e guarda estática anti-regressão. Os `it.todo` de PR-10 (P10-01, P10-02, P10-22) dependem de COM-4. | RT-PR5-16 M4, B2 | Média | Não implementados. | Implementar ou registrar no backlog. | `tests/fast/commissions/pr14-audit-trail.test.ts:431-437` (relatório) |
| COM-62 | Mutação mental não concluída para pr5, pr8 (várias), pr9, pr11, pr12, pr13, pr15a e pr16. O mapeamento cenário para teste não foi feito. A revisão de testes foi por amostragem. | RT-PR5-16 (lacunas); ESTADO (revisão) | Média | Limite de uso na revisão. | Segunda passada do test-reviewer. | Relatório RT-PR5-16 |
| COM-63 | Testes de os-history enfraquecidos: `toEqual` virou `toMatchObject` em eventos de liberação, e chaves extras deixam de ser detectadas. | RC-PR8-9 m-3 | Média | Não corrigido. | Voltar a `toEqual` incluindo `reference_date` e `employees`. | `tests/fast/os-history/f1-release-events.test.ts:159-162`; `tests/fast/os-history/f3-p0.test.ts:369-370` (relatório) |
| COM-64 | Fidelidade do fake de upsert: `null === null` tratado como conflito; sem deduplicação dentro do lote; `onConflict` sem `ignoreDuplicates` não simulado. | RC-PR8-9 m-4; RT-PR5-16 | Baixa | Limite conhecido do fake. | Documentar o limite ou ajustar o fake. | `tests/support/fake-supabase.ts` (bloco upsert, relatório) |
| COM-65 | Testes de relatório (PR-7): sem teste para R7-01 (exportação) e R7-02 (detalhe de comissão excluída). | RC-PR7 (testes) | Baixa | Não entrou na entrega. | test-engineer. | `tests/fast/reports/commissions-report-us12.test.ts` (relatório) |
| COM-66 | Override (PR-13): consumidores das regras efetivas fora do engine não foram verificados. | RC-PR10-16 (PR-13) | Baixa | Não verificado. | Busca por consumidores de `resolveEffectiveCommissionRules`. | `lib/utils/employee-commission-engine.ts:459-477` (verificado) |
| COM-67 | P1-8 (detalhe em OS multi-item): falta teste de API (OS de 3 itens: lista completa, item atual marcado, soma batendo). Não fechar como atendido. | CEN-PR0 (a); PRIO P1-8, US-13; PLANO 4.16 | Média | Verificação pendente. Depende de decisão do que "completo" significa. | test-engineer (teste de API); decisão do produto. | `server/api/reports/commissions/[id].get.ts:229-264` (relatório PR-0) |
| COM-68 | P2-11: `fetchAllOrganizationRows` ordena por uma coluna (`reference_date`) sem desempate por id. Com mais de 1.000 registros e datas iguais, pode repetir ou omitir linhas. [H] Não reproduzido (o fake não pagina). | CEN-PR0 (c); PRIO P2-11 | Baixa | Hipótese. | Teste com seed de empates; correção trivial (id). | `server/utils/supabase-pagination.ts:64-68` (relatório) |
| COM-69 | Validações não executadas nesta rodada: `typecheck` completo; `eslint` não refeito após o último `--fix`; `tests/db` (exceto M-2, que rodou em transação com rollback no container local); E2E; queries em dados reais. A suíte `fast` foi reportada verde na última rodada. | ESTADO (validação final) | Média | Limite de ambiente e decisão do usuário (sem E2E). | Rodar `typecheck`, `lint` e `tests/db` antes do merge. | ESTADO |
| COM-70 | Documentação desatualizada: `known-failures.md` ainda lista KF-25, KF-26, KF-33, KF-40 e KF-44 como abertos; o plano (4.7) cita um `it.todo` de FIN-2 que não existe; o próprio arquivo tem alterações não commitadas. (DOC-1 de `pending.md`.) | PENDING DOC-1; ESTADO; RC-PR10-16 (D-13) | Baixa | O arquivo estava com alterações em andamento. | Atualizar depois do commit. | `docs/testing/known-failures.md:131-132, 150, 153-154, 159` (verificado) |
| COM-71 | Detecção de duplicidade pelo código 23505 (UNIQUE) não verificada em Postgres real; só a mensagem foi simulada no fake. | ESTADO (riscos) | Baixa | Depende de UNIQUE, adiado (P1-4). | Teste em `tests/db` quando houver UNIQUE. | ESTADO |

### F. Migrations, dados de produção e entrega

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-72 | M-2 (`payment_date` de `date` para `timestamptz`): escrita, não aplicada. Ordem obrigatória: (1) deploy do código da PR-15a; (2) backup ou PITR; (3) V-0, V-1a, V-2a, V-4a, V-5a e V-6a salvas fora do banco; (4) migration em janela de baixo uso; (5) V-0, V-1b, V-2b, V-3, V-4b, V-5b e V-6b; (6) smoke às 21h30 BRT. Se a migration rodar antes do código, pagamentos novos caem no dia anterior. | ESTADO (produção); RUNBOOK-M2 §1 a §6; IMPACTO-US14 §0 e §7; PRIO P1-9, US-14 | Alta | Só o usuário executa; o agente não executa. | Autorização do usuário; janela sem pagamentos em andamento. | `supabase/migrations/20240101000111_employee_financial_records_payment_date_timestamptz.sql` (verificado); `supabase/rollbacks/20240101000111_employee_financial_records_payment_date_timestamptz.down.sql` (verificado); [runbook](runbooks/comissoes-m2-payment-date.md) |
| COM-73 | Queries V-0 a V-6 não executadas em dados reais. O critério de V-4 (DA-5) não está confirmado: esperado cerca de 186 pagamentos e R$ 17.225,33, e o critério original não está no repositório. | RUNBOOK-M2 §3; IMPACTO-US14 DA-5; PRIO D-11 | Alta | Só em produção; executa o usuário. | Usuário executa e guarda as saídas; confirmar o critério de V-4. | [runbook](runbooks/comissoes-m2-payment-date.md) §3 |
| COM-74 | Hipóteses de compatibilidade a confirmar em banco local: gravar ISO com offset em coluna `date` grava o dia BRT; formato devolvido pelo PostgREST; cast de ISO para date. [H] Não testado. | IMPACTO-US14 DA-6, §0 (item 5) e §4; RC-PR10-16 F-8 | Média | Hipótese. | Teste em `tests/db` (stack local). | [impacto US-14](../data-integrity/audits/comissoes-us14-payment-date-impacto.md) |
| COM-75 | Decisões em aberto da US-14: DA-1 (exibir hora ou só data), DA-2 (exportação em BRT fixo ou fuso do navegador), DA-3 (offset fixo `-03:00` ou cálculo por Intl), DA-4 (corrigir `today` em UTC fora da M-2). | IMPACTO-US14 §8 | Média | Não decididas. | Decisão do usuário antes da execução da M-2. | [impacto US-14](../data-integrity/audits/comissoes-us14-payment-date-impacto.md) §8 |
| COM-76 | Trabalho não commitado: migration M-2, rollback, runbook, PRs de comissões e documentos estão no working tree. | ESTADO ("Nada foi commitado"); git status (snapshot) | Média | Decisão de commit e de escopo do usuário. | Commit e revisão de escopo pelo usuário. | git status (snapshot) |
| COM-77 | D-01: pagamentos em duplicidade de agosto (R$ 1.696,89) e novembro (R$ 1.640,85), total R$ 3.337,74. Recuperação por desconto na folha ou estorno, caso a caso. | PRIO D-01 (P0-1; Q3, Q4) | Alta | Depende de decisão do financeiro (Q4). | Q3 e Q4 do financeiro; dados só com backup e conferência. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-78 | D-02: 16 despesas órfãs de comissão (vínculo nulo), R$ 4.301,11 (14 com extrato). Vincular ou estornar, após a análise de D-01 e de COM-44. | PRIO D-02 (P0-1) | Alta | Depende de COM-77 e COM-44. | Financeiro. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-79 | D-03: 14 registros com duas despesas ativas em 23/02/2026, R$ 2.555,29 a mais. Soft delete da despesa não referenciada, após conferência. | PRIO D-03 (P0-2) | Alta | Requer conferência financeira. | Financeiro. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-80 | D-04: OS29 com pendente duplicado de um pago (R$ 81,22). Soft delete do pendente, após conferência. | PRIO D-04 (P1-4) | Média | Requer conferência. | Financeiro e dono do código. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-81 | D-05: OS4947 com pendente acima da OS (R$ 84,30 devido contra R$ 100,50 pago). | PRIO D-05 (P1-1) | Média | Depende de Q7. | Q7 (diretoria e financeiro). | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-82 | D-06: 68 pares editados após liberação, com pagamento a maior (R$ 1.272,54). | PRIO D-06 (P1-1) | Média | Depende de Q7. | Q7; recuperação ou aceite. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-83 | D-08: OS5235 (parcela pendente de R$ 6.000,00 apagada) e OS5225 (parcela de R$ 710,00 apagada e relançada como paga). | PRIO D-08 (Q17) | Média | Depende do cliente. | Cliente, via product-owner (Q17). | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-84 | D-09: 425 comissões pagas sem extrato bancário (set/2025 a mar/2026), R$ 47.207,79. Não ajustar saldo sem confirmação. | PRIO D-09 (PD-06) | Média | Financeiro precisa confirmar se o saldo real reflete os pagamentos. | Financeiro. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-85 | D-13: 22 OS com comissão acima do valor da OS (R$ 242,98); 4 OS acima (OS5255, OS5246, OS5242, OS5120); OS4985 com R$ 23,40 sem destino. | PRIO D-13 (Q7) | Baixa | Ajuste por OS depois de Q7. | Q7. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-86 | D-14: 135 registros pós-migração sem plano (R$ 10.864,10). A origem não foi investigada. [H] | PRIO D-14 (PB-10) | Média | Origem não identificada. | Tech-lead investiga antes de qualquer alteração. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-87 | D-15: 669 pares em OS anteriores ao cutover com valor diferente das regras atuais (+R$ 65.277,39 e -R$ 25.493,97). Não recalcular em massa. | PRIO D-15 (P0-6; Q2) | Alta | Depende de COM-5 (cutover) e da decisão de regra. | Decisão de regra (Q2) e de cutover (COM-5). | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-88 | D-18: pendente de funcionário excluído (R$ 35,00). Tratar caso a caso. | PRIO D-18 | Baixa | Caso a caso. | Financeiro. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-89 | P2-13: 5 colunas legadas em `employees` ainda existem em produção; migration 099 não aplicada. Não aplicar sem aprovação. | PRIO P2-13 | Baixa | Aguarda tech-lead e arquiteto. | Aprovação de schema. | [PRIO](../product/comissoes-priorizacao.md) §3.3 |

### G. Bugs correlatos fora do escopo

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-90 | Bônus: a rota própria de exclusão apaga registro pago sem estornar quando a transação vinculada não é encontrada (KF-48, P0). A rota também apaga o extrato sem reivindicação contra concorrência, o que contraria o complemento da US-01 (preservar o original). Ligada a D-15 (rota de bônus). | KF-48; DESENHO-ESTORNO §2.1 e §4 (item 2); CEN-PR7 (D-15); PRIO US-01 | Alta | Fora do fluxo de comissão, mas o mesmo tipo de registro (US-01 vale para todo `record_type`). | Decisão de escopo; aplicar o mesmo desenho de estorno da US-01. | `server/api/bonuses/[id]/financial-records/[recordId].delete.ts:75-121` (relatório); `tests/fast/bonuses/financial-records.test.ts:200-208` (verificado: `it.fails` KF-48) |
| COM-91 | Bônus: KF-49 (`referenceMonth` em qualquer dia gera registros duplicados no mês), KF-50 (`effectiveFrom` e `referenceMonth` sem validação de formato e dia) e KF-51 (exclusão de atribuição não idempotente). | KF-49, KF-50, KF-51 | Média | Não corrigidos; `it.fails` ativos. | Decisão de normalização (dia 01) ou rejeição. | `tests/fast/bonuses/generate.test.ts:185`; `tests/fast/bonuses/progress.test.ts:157`; `tests/fast/bonuses/value-versions.test.ts:117`; `tests/fast/bonuses/assignments.test.ts:193` (verificado) |
| COM-92 | Filtro "Sem pagamento" do relatório de funcionários e filtros de forma de pagamento fora da tela de comissões: `no_payment_method` x `no_payment` (EmployeesFilters e `employee-report.ts`); `bank_transfer` inexistente em EmployeesFilters, SalesItemsFilters e DebtorsFilters. | RC-PR7 R7-04; ESTADO (item 10); RC-PR5-6 (fora de escopo) | Média | Fora do escopo da PR-7. | Reaproveitar `matchesPaymentMethodFilter` em outra PR. | `server/utils/employee-report.ts:180`; EmployeesFilters (linha 92) (relatório) |
| COM-93 | Escritas com "hoje em UTC" fora da M-2: `purchases/[id]/pay.post.ts:37`, `service-orders/[id]/down-payment.post.ts:67`, `installments/[installmentId]/pay.post.ts:50`, `process-payment.post.ts:150`, `receive-extra-payment.post.ts:69`; e `pay-entries-bulk.post.ts:63` (alimenta `due_date` e o extrato). Entre 21h e 24h BRT, o dia gravado é o seguinte. | RC-PR10-16 (escritores fora da PR-15a); IMPACTO-US14 §3 (DA-4) | Média | Mesmo defeito do P1-9, em outras tabelas; a M-2 não corrige. | Ticket separado (decisão DA-4). | Arquivos listados (verificados por busca) |
| COM-94 | Exportação de comissões do funcionário (`employee-commission-report.ts`): bug correlato citado no ESTADO, sem detalhamento no documento de origem. | ESTADO (item 10) | Baixa | Detalhe não descrito; a confirmar. | Levantar o defeito antes de planejar. | `server/utils/employee-commission-report.ts` (a confirmar) |
| COM-95 | Saldo bancário x extrato com quebras de encadeamento em 5 contas (P2-14). Fora de comissões; encaminhado ao financeiro. | PRIO P2-14 | Baixa | Fora de escopo. | Encaminhar ao financeiro. | [PRIO](../product/comissoes-priorizacao.md) §3.3 |

### H. Riscos aceitos e decisões de não corrigir

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-96 | Duplicidade temporária no recálculo: se a remoção dos antigos falhar depois do insert, ficam pendentes duplicados (o 500 lista os ids). Aceito no desenho. | ESTADO (riscos); RC-PR8-9 (P9-03, P9-04 em CEN-PR8-9) | Média | Aceito no desenho do P1-3. | Aceite formal do responsável; reavaliar com COM-43. | `server/utils/service-order-commissions.ts:681-701` (relatório) |
| COM-97 | Queda do processo entre a reserva e a conclusão do pagamento deixa registro `paid` sem despesa ou extrato (e possivelmente com débito), sem retry. [H] Consulta de detecção sugerida: `paid` sem `financial_transaction_id`. | RC-PR1 m-3; DESENHO-ESTORNO §1 | Baixa | Trade-off aceito. | Incluir a consulta no runbook; aceite formal. | `server/api/reports/commissions/[id]/pay.post.ts` (relatório) |
| COM-98 | Pagamento de comissão de OS não quitada em modo `full` mantido sem trava e sem aviso (US-04 descartada). Risco em curso aceito pelo responsável. | PRIO P0-4, US-04, Q1 | Alta | Decisão do usuário (2026-11-14). | Revisar se o cenário mudar; ver COM-1. | [PRIO](../product/comissoes-priorizacao.md) §3.1 |
| COM-99 | Zero silencioso para item ou funcionário sem regra; sem comissão para desligado sem regra aprovada; sem preenchimento retroativo de comissões legadas (1.903 registros, R$ 202.342,28). | PRIO P1-13, US-18, Q8, Q9, D-17, D-21, P2-9 | Baixa | Decisão do usuário. | Aceito. | [PRIO](../product/comissoes-priorizacao.md) §3.2 e §6 |
| COM-100 | Dados históricos aceitos sem correção: D-11 (186 pagamentos com dia deslocado, R$ 17.225,33), D-12 (11 registros com mês diferente da entrada), D-19 (25 transações sem conta) e D-20 (128 comissões de desligados). | PRIO D-11, D-12, D-19, D-20 | Baixa | Decisão registrada. | Aceito; documentar como conhecido. | [PRIO](../product/comissoes-priorizacao.md) §5 |
| COM-101 | Arredondamento e tolerância de centavos aceitos (impacto de R$ 0,50 em produção). Regra de valor fixo por unidade e taxa de 0,01% confirmadas como intencionais. | PRIO P2-5, P2-6; RC-PR7 R7-05 | Baixa | Informativo. | Aceito. | [PRIO](../product/comissoes-priorizacao.md) §3.3 |

### I. Adiados pelo usuário

| ID | O que falta | Origem | Prioridade | Por que está pendente | Decisão ou gatilho | Arquivo |
|---|---|---|---|---|---|---|
| COM-102 | P0-7 / US-07 / D-10 / Q5: cadastro duplicado de funcionário. 162 comissões pagas (R$ 39.974,00) no cadastro duplicado e 28 comissões sem regra (R$ 12.757,07). A prioridade mantém a origem (P0). | PRIO P0-7, US-07, D-10, Q5 | Alta | Adiado pelo usuário em 2026-11-14 (responsabilidade de quem criou o cadastro). | Retomar quando o dono do cadastro decidir (Q5). | [PRIO](../product/comissoes-priorizacao.md) §3.1 |
| COM-103 | P2-1 / FIN-4 / KF-24 / Q11: recebimento parcial não libera comissão. Hoje não há parcela `partial` em produção. | PRIO P2-1; PENDING FIN-4; KF-24 | Baixa | Adiado pelo usuário em 2026-11-15, para a análise de mercado. | Análise de mercado do responsável; depois product-researcher e product-owner. | `tests/fast/commissions/commissions-release.test.ts:295` (verificado: `it.fails` KF-24) |
| COM-104 | P2-7: log de ajustes manuais com lost update. Adiado junto com P1-4 (UNIQUE e RPC), cujo item está em COM-43. | PRIO P2-7, P1-4 | Baixa | Adiado pelo usuário em 2026-11-15. | Retomar com COM-43. | [PRIO](../product/comissoes-priorizacao.md) §3.3 |

---

## 3. Marcados como RESOLVIDO ou OBSOLETO (não são pendência)

Achados que os próprios documentos posteriores ou o código atual mostram corrigidos. Quando a correção é parcial, o resíduo aparece entre parênteses e está em outro item.

| ID | Origem | Evidência de correção | Resíduo (item) |
|---|---|---|---|
| RES-1 | RC-PR1 M-1 (helper de erro escondia o aviso de inconsistência) | `lib/utils/commission-pay-error-message.ts:16-17` repassa a mensagem com "inconsist"; `tests/fast/commissions/pr1-pay-error-message.test.ts:24-27` asserta isso | nenhum |
| RES-2 | RC-PR2 M-1 (front ignorava `results[]` do lote) | `app/pages/app/reports/commissions.vue:700` usa `CommissionsBulkResultModal`; `app/components/service-orders/detail/OSCommissionsCard.vue:9,55-66` usa `summarizeCommissionBulkResult` | COM-27, COM-28 |
| RES-3 | RC-PR4A M-1 e RC-PR4B M-2 (leitores de comissão sem `deleted_at` em cancelar e excluir OS, process-payment e listagem) | `service-orders/[id]/cancel.post.ts:130`; `service-orders/[id].delete.ts:76`; `process-payment.post.ts:49`; `service-orders/index.get.ts:157` | nenhum |
| RES-4 | RC-PR4A A-2 (bloqueios por comissão paga sem `deleted_at`) | `service-orders/[id]/payment.delete.ts:55-56`; `installments/[installmentId].delete.ts:116`; `server/utils/service-order-receipt-reversal.ts:75-80` | nenhum |
| RES-5 | RC-PR5-6 P5-F1 (delete físico da comissão sem condição de status) | `server/utils/service-order-paid-commission-guard.ts:21-38` (delete com `neq('status','paid')`; 409 se 0 linhas), usado em `cancel.post.ts:149` e `[id].delete.ts:95` | COM-18 |
| RES-6 | RC-PR4A (menores: `reason` sem limite; descrição do extrato acima de 300) | Limite de 500 em `bulk-delete.post.ts:55` e em `[id].delete.ts:42-44`; truncamento em `commission-paid-reversal.ts:158` (conforme RC-PR5-6) | nenhum |
| RES-7 | RC-PR4A (front chamava o DELETE sem motivo) | `commissions.vue` envia o motivo (conforme RC-PR4B e RT-PR4 P4-41) | nenhum |
| RES-8 | RC-PR7 R7-02 (detalhe abria comissão excluída) | `server/api/reports/commissions/[id].get.ts:155` com `.is('deleted_at', null)` (verificado) | teste (COM-65) |
| RES-9 | RC-PR5-6 P6-F1 (filtro de pagamento incluía cancelados e pagos sem data) | `server/utils/commission-date-filter.ts:43` (verificado): sem data, só entra se `pending` | nenhum |
| RES-10 | RC-PR5-6 P6-F2 (subtítulo da exportação sem espaço) | `server/api/reports/export-commissions.post.ts:203` (verificado) | nenhum |
| RES-11 | RC-PR5-6 P6-F3 (seletor sem rótulo acessível) | `app/components/reports/commissions/CommissionsFilters.vue:118` (verificado: `aria-label`) | nenhum |
| RES-12 | RC-PR10-16 F-1 (aviso e notificação em qualquer edição, inclusive só de status) | `server/api/service-orders/index.post.ts:308-310` (verificado: `commissionInputsChanged`) | aviso e notificação seguem (COM-4, COM-48) |
| RES-13 | RC-PR10-16 F-5 (data de pagamento inválida virava "agora") | `server/api/reports/commissions/[id]/pay.post.ts:24-25` (verificado: 400) | nenhum |
| RES-14 | CEN-PR0 (d) e RC-PR10-16 (PR-13): override só com catch-all perdia para a regra específica do plano (P2-2) | `lib/utils/employee-commission-engine.ts:473-474` (verificado: `coversAll`) | consumidores (COM-66) |
| RES-15 | KF-25 e KF-26 (P2-3): recolhimento de pendente de funcionário removido | `tests/fast/commissions/commissions-release.test.ts:305,312` viraram teste normal; não constam mais na lista de `it.fails` (RT-PR5-16); RC-PR10-16 aprova PR-12 | evento no histórico (COM-17) |
| RES-16 | KF-44 (excluir comissão paga) | PR-4 implementada (estorno com motivo); `it.fails` removido (RT-PR4, nota) | `known-failures.md` (COM-70) |
| RES-17 | KF-40 (cancelar OS com comissão paga) e P1-2 | PR-5: 409 no cancelar e no excluir; `it.fails` removido | regra de `full` (COM-2) |
| RES-18 | KF-33 (gráfico somava comissão cancelada) | PR-7: cancelado fora do gráfico (RC-PR7); não consta mais em `it.fails` | nenhum |
| RES-19 | FIN-1, no lote de comissões (`pay-commissions-bulk`) | PR-2: falha isolada e crítica sinalizada; desfazer pelo valor movido (RC-PR2) | `pay-entries-bulk` (COM-52) |
| RES-20 | FIN-2, no código (status `cancelled` na edição) | `server/api/service-orders/index.post.ts:78-79` (verificado: rejeita a transição) | medição de dados (COM-51) |
| RES-21 | P1-12 (lote aceitava qualquer `record_type`) | `pay-commissions-bulk.post.ts:22` (`ELIGIBLE_RECORD_TYPES`), conforme RC-PR2 | individual (COM-10) |
| RES-22 | P1-10 (lote mostrava sucesso mesmo com falhas) | Modal de resultado (RC-PR11; `commissions.vue:700`) | COM-27, COM-28 |
| RES-23 | P1-2 (cancelar ou excluir OS com comissão paga) | PR-5 (409, US-11) | COM-2 (regra de `full`) |
| RES-24 | P1-3 (recálculo apagava antes de inserir) | PR-9: insert antes do delete (RC-PR8-9) | P1-4, COM-43; COM-47 |
| RES-25 | P0-1, P0-2 e P0-3 (estorno com motivo; pagamento idempotente; lote sem falha silenciosa) | PR-4 (estorno), PR-1 (reserva condicional), PR-2 (lote isolado e desfazer) | COM-43 a COM-46 |
| RES-26 | P0-5 (período do relatório: "Filtrar por") | PR-6 (`dateField`; RC-PR5-6) | COM-22 |
| RES-27 | P0-6 (recálculo com diff, motivo e pagos desabilitados) | PR-8 (preview, modal e aplicação; RC-PR8-9 e RC-PR11) | COM-5, COM-6, COM-47 |
| RES-28 | P1-6 e P1-7 (gráfico = KPI; "Sem pagamento"; boleto e cheque) | PR-7 (RC-PR7) | COM-15, COM-92 |
| RES-29 | Q-K e Q-F (409 com mensagem amigável; itens com falha seguem selecionados) | `lib/utils/commission-pay-error-message.ts:14`; `commissions.vue` (`nextCommissionSelection`, RC-PR11) | nenhum |
| RES-30 | P2-8 (`organization_id` nos writes dos handlers de comissão) | Revisões de segurança e de testes (SEC; RT-PR1-2; RT-PR4) | COM-41, COM-42 |
| RES-31 | P2-4 (vigência por versão de regra) | PR-16 aprovada com ressalvas (RC-PR10-16; RC-PR11) | COM-9, COM-31 |
| RES-32 | RC-PR8-9 m-5 (bloqueio de pago mudou de 400 para 409) | OBSOLETO: nenhum consumidor compara o código 400 (CEN-PR0 (i)) | nenhum |

**Encerrados por decisão (sem ação):** US-04 (aviso de pagamento em `full`, descartada em 2026-11-14) e US-18 (alerta de regra ausente, descartada em 2026-11-15).

---

## 4. Ordem de resolução (ondas) e dependências

Cada onda pode começar quando as decisões indicadas estiverem registradas. Dentro de uma onda, os itens podem ser feitos em paralelo, exceto quando há dependência explícita.

**Onda 0. Decisões (sem código).**
COM-2 antes de COM-1; COM-5 antes de COM-87; COM-3 antes de COM-32; COM-4 (fórmula) antes de COM-61; COM-6 (onde o fluxo entra) e COM-7 (confirmação da M-1); COM-8 e COM-14 (confirmar comportamento); COM-77 (critério de recuperação Q3 e Q4); COM-98 e COM-99 (confirmar aceites).

**Onda 1. Correções pequenas de código com risco financeiro (sem migration).**
COM-37 (`deleted_at` nas contas; o restante depende de COM-3); COM-47 (recálculo geral: log e evento dos concluídos); COM-46 (auditoria da falha crítica); COM-18 (contador da exclusão de OS); COM-40 (conferência de linhas no saldo); COM-53 (arredondamento); COM-44 depois da decisão; COM-45 depois da decisão de mitigação; COM-14 depois da decisão; COM-4 depois da fórmula.

**Onda 2. Dados em produção (somente depois das decisões e com backup e conferência do financeiro; quem executa é o usuário).**
COM-77 antes de COM-78; COM-44 antes de COM-78 (vincular ou estornar); COM-79; COM-80 a COM-84; COM-86 (investigar antes); COM-87 depois de COM-5 e Q2. COM-51 (medir OS canceladas) pode rodar em paralelo, como consulta somente leitura.

**Onda 3. Testes e cobertura.**
E (COM-56 a COM-71), junto de cada correção acima. COM-57 (E2E) depois de COM-2 e COM-4 se o contrato mudar. COM-70 (documentação) depois do commit (COM-76).

**Onda 4. Produção: M-2 (payment_date).**
COM-76 (commit) → COM-74 (verificar em banco local) → COM-75 (decidir DA-1 a DA-4) → COM-73 (V-queries antes) → deploy do código da PR-15a (já escrito) → COM-72 (migration, pelo usuário) → V-queries depois e smoke às 21h30. COM-54 é resolvido por esta onda.

**Onda 5. Bônus e correlatos.**
COM-90 (Alta; depende de decisão de escopo da US-01 para bônus); COM-91; COM-92; COM-93 (ticket separado, pode rodar em paralelo à onda 4); COM-94 (levantar antes de planejar); COM-95 (encaminhar).

**Onda 6. Visibilidade, UX e qualidade.**
COM-12 antes de COM-15; COM-16 (decisão de produto); COM-25, COM-26 (recálculo e timeline); COM-27 a COM-29 (tela e rollback do plano); COM-33; COM-34 e COM-35 (fuso e ordenação); COM-17; COM-19 a COM-24; COM-30, COM-31, COM-36; COM-64 a COM-68.

**Onda 7. Adiados e arquitetura.**
COM-43 (R-1 e P1-4): exige autorização para CAS ou RPC (migration) e precede COM-71 (teste de UNIQUE) e a reclassificação de P4-37 (COM-58). COM-48 (unicidade da notificação; exige schema se for corrigir). COM-49 e COM-50 (auditoria; desenho aprovado do arquiteto). COM-102 (cadastro duplicado; adiado). COM-103 (recebimento parcial; adiado). COM-104 (junto de COM-43).

**Dependências importantes:**
- COM-2 → COM-1.
- COM-5 → COM-87 e COM-6.
- COM-44 → COM-78.
- COM-77 → COM-78.
- COM-3 → COM-32 e a parte de conta inativa de COM-37.
- COM-4 → COM-61 (`it.todo` de PR-10).
- COM-75 → COM-72.
- COM-76 → COM-72 (o código precisa estar commitado e em produção antes da migration).
- COM-43 → COM-71, COM-104, COM-58.

---

## 5. Dúvidas que dependem do usuário

1. **Modo `full` (COM-1, COM-2, COM-98):** manter sem trava (decisão atual)? Qual é o destino dos pendentes de OS não quitadas (D-07 e D-16)? Qual opção do FIN-3 (A, B ou C) vale para comissão já liberada quando há estorno?
2. **Destino dos pagamentos em duplicidade (COM-77 a COM-79):** desconto na folha, estorno ou aceitar a perda, caso a caso (Q3 e Q4)?
3. **Fórmula da OS (COM-4):** como calcular `total_amount` e o status no servidor? O `payment_status` (KF-37) entra junto?
4. **Conta sugerida (COM-3):** qual critério: conta com a forma preferencial, primeira conta ativa ou outro? Conta inativa pode ser escolhida?
5. **Cutover e D-15 (COM-5, COM-87):** qual é a data ou regra do cutover? Para OS anteriores, o recálculo mantém o valor gravado ou usa as regras atuais?
6. **Regerar após estorno (COM-6):** onde o fluxo entra na tela? Quem informa a data?
7. **Re-liberação após estorno (COM-8):** é intencional que um recebimento depois de estorno gere nova comissão pendente?
8. **KF-36 (COM-14):** regra zero deve remover pendentes (desenho atual) ou recusar com confirmação?
9. **Despesa excluída pelo Financeiro (COM-44):** estornar o extrato ativo ou bloquear a exclusão (409)?
10. **Saldo com lost update (COM-43):** aceitar o risco como está, ou autorizar CAS ou RPC (migration)?
11. **M-2 (COM-72 a COM-75):** exibir só a data ou também a hora (DA-1)? Exportação em BRT fixo (DA-2)? Offset fixo ou por Intl (DA-3)? Quando executar a migration?
12. **Cadastro duplicado (COM-102):** manter adiado?

### Respostas do responsável (2026-11-16)

Registradas em conversa; cada linha libera ou muda o item indicado. Ainda não implementado.

| Item | Decisão | Efeito |
|---|---|---|
| COM-2 | Cancelar/excluir OS com comissão paga fica **bloqueado**, com aviso de que as comissões pagas precisam ser estornadas antes (o estorno pede motivo). | Bloqueio 409 já existe (RES-17); falta conferir que o aviso orienta ao estorno com motivo. |
| COM-1 | Estoque de pendentes (336, R$ 42.676,39) e COM-77 a COM-79: **análise caso a caso depois**, sem ação no sistema. | Sem implementação; segue como decisão financeira. |
| COM-4 | O servidor **recalcula `total_amount`** e ignora o valor do front, por motor de cálculo reutilizável (OS e servidor). **`payment_status` derivado dos recebimentos.** `status` (etapa da OS): regra não definida. | Libera P10-01/02 para o total e o `payment_status` (KF-37). `status` segue pendente. Falta localizar/definir a fórmula completa (itens, desconto, impostos). |
| COM-3 | Conta sugerida: **preferencial; se não houver, a primeira ativa; o usuário pode trocar no modal.** | Libera a PR-3. Inclui SEC-01 (conta excluída/inativa não aceita). Ordem da "primeira ativa" precisa ser estável. |
| COM-5 / COM-87 | **Sem aviso extra de cutover** (preview com diferença, confirmação e motivo bastam). | COM-5 descartado; COM-87 deixa de depender dele. |
| COM-6 | Fluxo "estornar e regerar" entra como **botão no modal de recálculo da OS**. | Implementar em `OSCommissionsRecalcModal.vue`; data informada no modal, com tooltip. |
| COM-8 | Recebimento após estorno gera **nova comissão pendente automática**: intencional. | Só falta teste de caracterização. |
| COM-14 | Regra zero **apaga as pendentes**, com o modal de confirmação (desenho atual). | Converter o `it.fails` KF-36 em teste do comportamento escolhido. |
| COM-44 | Excluir pela tela Financeiro despesa ligada a comissão paga fica **bloqueado**, com modal que explica e leva ao fluxo de estorno da comissão. | Implementar no Financeiro; não deve afetar a exclusão de despesas comuns. |
| COM-43 | **Aceitar o risco por ora** (sem RPC/migration). | Fica como risco aceito (H). |
| COM-72 a 75 | M-2 exibe **só a data, em Brasília**. Execução: o responsável decide na hora do deploy. | Fuso decidido abaixo (Intl `America/Sao_Paulo`, não offset fixo). |
| COM-102 | **Continua adiado.** | Sem mudança. |
| COM-7 | **Sem a migration M-1**: usar as colunas de exclusão já existentes (migration 84). Confirmado em 2026-11-16 (corrige a resposta anterior). | Nada a escrever; COM-7 resolvido. |
| COM-9 | Quem tem regra vigente na data da OS recebe a comissão; **tudo depende da vigência das regras** do funcionário. | Comportamento atual é coerente se a vigência for aplicada por data da OS; falta teste cobrindo o pendente anterior ao plano. |
| COM-10 | **Restringir** o pagamento individual do relatório a comissão e bônus, **sem afetar os pagamentos da tela Financeiro**, que paga os dois formatos. | Restringir só `reports/commissions/[id]/pay.post.ts`; testar que o Financeiro continua pagando todos os tipos. |
| COM-12 | KPI "total" **sem canceladas** (total = pago + pendente). | Ajustar `reports/commissions.get.ts` e o gráfico. |

### Decisões complementares (2026-11-16, segunda rodada)

Definição técnica: [os-motor-calculo-total-status.md](../architecture/os-motor-calculo-total-status.md) (COM-4) e [comissoes-decisoes-snapshot-notificacao-fuso.md](../architecture/comissoes-decisoes-snapshot-notificacao-fuso.md) (COM-11, COM-13, fuso). As respostas abaixo seguem a recomendação dos documentos, salvo onde indicado.

| Item | Decisão |
|---|---|
| COM-4, impostos (Q1) | Usar a taxa do snapshot gravado na OS; não reconsultar o cadastro. |
| COM-4, desconto (Q2) | Limitar ao subtotal, sem erro. |
| COM-4, arredondamento (Q3) | Itens e impostos a 2 casas (centavos). |
| COM-4, lucro por OS (Q4) | Subtrair impostos nos dois lugares (modal e relatório). **Exige ajustar o relatório de lucro por OS.** |
| COM-4, `payment_status` (Q5-Q7) | Compara o recebido com o total **bruto**; total 0 sem recebimento = `pending`; sinal não altera o status; editar itens, desconto ou impostos de OS com recebimento é permitido e **reclassifica** o status, com o aviso de comissão desatualizada. |
| COM-4, `status` (Q8-Q11) | Servidor valida os valores existentes (incluindo `delivered`, `waiting_for_part`, `invoiced`); `invoiced` só pelo fluxo de NFS-e; sem derivação automática; recuar de etapa é permitido, com o aviso de comissão. |
| COM-4, taxa de maquininha (Q12) | `terminal_fee_amount` considerado obsoleto por ora; fora do escopo. |
| COM-4, duplicar OS (Q13) | A cópia recalcula impostos e custo. OS já duplicadas ficam como estão. |
| COM-4, OS antigas (Q14) | Deixar como está; recalcula só quando alguém edita itens, desconto ou impostos. |
| COM-11 | **Guardar a lista de regras aplicadas** quando há várias (diverge da recomendação do agente, que era manter `null`). Vale só para registros futuros (sem preenchimento retroativo, Q8) e provavelmente exige campo novo: **depende de aprovação de schema** antes de escrever migration. |
| COM-13 | Texto aprovado: "A OS #123 foi editada e as comissões já geradas podem estar desatualizadas. Abra a OS, revise os valores e recalcule as comissões." Sem variante para comissão paga. |
| Fuso (DA-2, DA-3) | Usar Intl `America/Sao_Paulo` (corrige a nota anterior de offset fixo). Corrigir `app/utils/payment-date.ts` (fuso do navegador) e o "gerado em" da exportação (fuso do servidor), dentro da M-2. |

Sem resposta ainda: nenhuma pergunta aberta dos documentos de arquitetura. Pendente só a aprovação de schema do COM-11.

---

## 6. Fontes e limites desta consolidação

- **Lidos integralmente:** `comissoes-estado-execucao.md`; os 9 relatórios de revisão de código; os 3 relatórios de revisão de testes; `security/comissoes-pagamento-isolamento.md`; os 6 cenários de teste; `comissoes-pr0-verificacao.md`; `comissoes-priorizacao.md`; `comissoes-plano-implementacao.md`; `desenho-estorno-pagamento.md`; `comissoes-us14-payment-date-impacto.md`; `comissoes-us08-p24-desenho.md`; o runbook da M-2; a migration da M-2 e o rollback; `pending.md` (formato e seção FIN); `known-failures.md` (itens de comissões).
- **Conferido por leitura ou busca no código nesta rodada** (marcado "verificado"): trechos de cancelamento e exclusão da OS, helper de guarda de comissão paga, helper de erro do front, notificação de OS, filtros de tipo e de data, precedência do override, lock de saldo, leitores e bloqueios com `deleted_at`, subtítulo da exportação, modal de resultado, teste de KF-24, teste de KF-48, teste de KF-36, E2E de `skippedCount`, `known-failures.md`, `formatPaymentDate`.
- **Não lidos (citados pelos documentos):** `docs/data-integrity/audits/comissoes-integridade*.md` (DI-10 citado por FIN-3); `docs/engineering/pending-bulk-payment-rollback.md` (detalhe de FIN-1); `docs/testing/commission-safety-net-baseline.md`; `docs/finance/auditoria-arredondamento-comissoes-2026-09-10.md` (citado por KF-36).
- **Não executados:** nenhum teste, nenhum typecheck e nenhuma consulta a produção nesta consolidação.
- **Não verificado:** os números de produção (D-01 a D-21, 186 pagamentos, 669 pares etc.) vêm da priorização e não foram reconferidos. Números de linha citados como "relatório" podem ter deslocado.
- **Para não confundir:** pendências de outros temas do `pending.md` (AC, UX, QLD, TST, DOC-2, demais) não entram aqui. Em `known-failures.md`, os KF fora de comissões (KF-27 a KF-31, KF-34, KF-39, KF-41 exceto a referência em COM-53, e os de outros domínios) não entram.

---

## 7. Siglas de origem

| Sigla | Documento |
|---|---|
| RC-PR1 | [revisão de código PR-1](../reviews/code/comissoes-pr1-pagamento-individual.md) |
| RC-PR2 | [revisão de código PR-2](../reviews/code/comissoes-pr2-pagamento-lote.md) |
| RC-PR4A | [revisão de código PR-4 parte A](../reviews/code/comissoes-pr4a-estorno.md) |
| RC-PR4B | [revisão de código PR-4 parte B](../reviews/code/comissoes-pr4b-lote-estorno.md) |
| RC-PR5-6 | [revisão de código PR-5 e PR-6](../reviews/code/comissoes-pr5-pr6.md) |
| RC-PR7 | [revisão de código PR-7](../reviews/code/comissoes-pr7-relatorio.md) |
| RC-PR8-9 | [revisão de código PR-8A e PR-9](../reviews/code/comissoes-pr8a-pr9.md) |
| RC-PR10-16 | [revisão de código PR-10 a PR-16](../reviews/code/comissoes-pr10-a-pr16.md) |
| RC-PR11 | [revisão de código PR-11, PR-16 e PR-8B](../reviews/code/comissoes-pr11ui-pr16-pr8b.md) |
| RT-PR1-2 | [revisão de testes PR-1 e PR-2](../reviews/tests/comissoes-pr1-pr2-testes.md) |
| RT-PR4 | [revisão de testes PR-4](../reviews/tests/comissoes-pr4-testes.md) |
| RT-PR5-16 | [revisão de testes PR-5 a PR-16](../reviews/tests/comissoes-pr5-a-pr16-testes.md) |
| SEC | [segurança: isolamento no pagamento](../security/comissoes-pagamento-isolamento.md) |
| CEN-PR0 | [PR-0: verificação](../testing/comissoes-pr0-verificacao.md) |
| CEN-PR1-2 | [cenários PR-1 e PR-2](../testing/comissoes-cenarios-pr1-pr2.md) |
| CEN-PR4-5-7 | [cenários PR-7, PR-4 e PR-5](../testing/comissoes-cenarios-pr7-pr4-pr5.md) |
| CEN-PR6-12-13 | [cenários PR-6, PR-12 e PR-13](../testing/comissoes-cenarios-pr6-pr12-pr13.md) |
| CEN-PR8-9 | [cenários PR-8 e PR-9](../testing/comissoes-cenarios-pr8-pr9.md) |
| CEN-PR10-11 | [cenários PR-10 e PR-11](../testing/comissoes-cenarios-pr10-pr11.md) |
| ESTADO | [estado de execução](comissoes-estado-execucao.md) |
| PLANO | [plano de implementação](comissoes-plano-implementacao.md) |
| PRIO | [priorização do backlog](../product/comissoes-priorizacao.md) |
| DESENHO-ESTORNO | [desenho do pagamento e do estorno](../financial/audits/comissoes/desenho-estorno-pagamento.md) |
| IMPACTO-US14 | [impacto da M-2 (payment_date)](../data-integrity/audits/comissoes-us14-payment-date-impacto.md) |
| US08 | [desenho da trilha de auditoria e vigência](../architecture/comissoes-us08-p24-desenho.md) |
| RUNBOOK-M2 | [runbook da M-2](runbooks/comissoes-m2-payment-date.md) |
| PENDING | [pendências gerais](pending.md) |
| KF | [falhas conhecidas](../testing/known-failures.md) |

---

## Atualização 2026-11-15 (execução das fases A a C)

Resolvidos (evidência em cada linha): COM-2, COM-3, COM-4 (exceto B2 não executado), COM-6, COM-8, COM-9, COM-10, COM-12, COM-13, COM-14, COM-37, COM-44. Parcial: COM-34 e COM-54 (código A1 feito; migration M-2 não aplicada, Fase E do usuário).

Abertos novos (relatórios: [revisão de código](../reviews/code/2026-11-15-comissoes-os-fases-a-b-c.md), [auditoria financeira](../financial/audits/comissoes/2026-11-15-auditoria-mudancas-nao-commitadas-com4-a3-a6-b7.md)):

| ID | Pendência | Prioridade | Fonte |
|---|---|---|---|
| Decisão 2c / FA-01 | Duas definições de "recebido": `payment_status` (transações pagas) x fração de comissão (parcelas). Decidir o critério único. | Alta | FA-01 |
| FA-02 | SELECT/medição para vínculo antigo de parcelas (receita legada ligada só por `installments.financial_transaction_id`) fora do recebido do `payment_status`. [H] | Média | FA-02 |
| FA-05 | "Custo com comissão" em sales-items/employees diverge do lucro por OS (B7 subtrai impostos). | Média | FA-05 |
| M1 | "Estornar e regerar" não é atômico (`OSCommissionsRecalcModal.vue`, `confirm()`); sem teste do fluxo do modal. Vinculado a COM-6. | Média | revisão M1 |
| TS preexistente | Erros de tipo em `bulk-delete.post.ts:137`, `useAuth.ts:155`, `site-check.get.ts:20` (anteriores a esta rodada). | Baixa | typecheck |
| B2 | Script `docs/engineering/queries/b2-drift-total-os.sql` não executado. | Média | COM-4 |
