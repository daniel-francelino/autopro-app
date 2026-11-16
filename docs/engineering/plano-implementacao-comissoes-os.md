# Plano de implementação: comissões e motor de cálculo da OS (rodada 2026-11-16)

- Data: 2026-11-15 (documentos de origem datados de 2026-11-15/16).
- Escopo: planejamento. Nenhum código, teste, migration ou dado foi alterado. Nada foi commitado nem aplicado.
- Fontes (não duplicadas aqui; IDs `COM-n`, `Q1..Q14`, `DA-n`, `KF-n`, `P10-nn` preservados):
  - [PEND] `docs/engineering/comissoes-pendencias.md` (inclui "Respostas do responsável" e "Decisões complementares").
  - [OS] `docs/architecture/os-motor-calculo-total-status.md` (COM-4).
  - [SNAP] `docs/architecture/comissoes-decisoes-snapshot-notificacao-fuso.md` (COM-11, COM-13, DA-2, DA-3).
  - Contexto: `docs/engineering/pending.md`, `docs/testing/known-failures.md`, migration `supabase/migrations/20240101000111_...timestamptz.sql` e rollback em `supabase/rollbacks/` (M-2).
- Restrição do usuário: este plano NÃO usa `ux-ui-designer` nem `design-review`. Fluxos de UI são validados manualmente pelo usuário (seção 7).
- Legenda: [V] verificado no código nesta rodada; [H] hipótese.

## 1. Consolidação

### 1.1 O que já está decidido e vira trabalho
| ID | Decisão (fonte: PEND "Respostas" e "Decisões complementares") | Natureza |
|---|---|---|
| COM-4 | Motor reutilizável; servidor recalcula totais; `payment_status` derivado; regras de `status`; Q1 a Q14 | Código + teste, sem migration |
| COM-3 + COM-37 | Conta sugerida: preferencial, senão primeira ativa estável; usuário troca no modal; conta excluída/inativa não aceita | Código + teste |
| COM-6 | Botão "estornar e regerar" no `OSCommissionsRecalcModal.vue`, data no modal com tooltip | Código (UI) |
| COM-8, COM-14, COM-9 | Comportamento atual confirmado; faltam testes (KF-36 vira teste normal; caracterização pós-estorno; pendente anterior ao plano) | Só teste |
| COM-10 | Restringir só `reports/commissions/[id]/pay.post.ts` a comissão e bônus; Financeiro continua pagando todos | Código + teste |
| COM-12 | KPI total sem canceladas (total = pago + pendente), em `reports/commissions.get.ts` e gráfico | Código + teste |
| COM-13 | Texto aprovado, sem variante | 1 string + teste |
| COM-44 | Bloquear exclusão no Financeiro de despesa ligada a comissão paga, com modal que leva ao estorno | Código + teste |
| COM-2 | Bloqueio 409 já existe (RES-17); conferir que a mensagem orienta ao estorno com motivo | Verificação |
| Fuso DA-2/DA-3, M-2 | Intl `America/Sao_Paulo`; só data em Brasília; corrigir `app/utils/payment-date.ts` e "gerado em" do export | Código + teste |
| COM-11 | Guardar lista de regras quando há várias, só para registros futuros | Depende de aprovação de schema |

### 1.2 Encerrados ou sem ação de sistema (não entram no plano)
COM-5 (descartado; COM-87 deixa de depender dele), COM-7 (resolvido, sem M-1), COM-43 (risco aceito, sem RPC), COM-1 e COM-77 a COM-79 (análise caso a caso depois), COM-102 (adiado), COM-98/99/100/101 (aceites). COM-54 é resolvido pela M-2. COM-34 e COM-75 (DA-1 a DA-3) são absorvidos pela fase de fuso (A1).

### 1.3 Sobreposições e conflitos entre documentos
1. **COM-34 = DA-2 = ajuste de `payment-date.ts`**: o mesmo item aparece em PEND (COM-34, COM-75) e SNAP (DA-2, "Extra M-2"). Uma única tarefa (A1).
2. **DA-3 (offset fixo x Intl)**: COM-75 e a resposta de 2026-11-16 anotavam offset fixo; SNAP recomenda Intl e as respostas complementares adotam Intl. Prevalece Intl. [V] `lib/utils/brazil-time.ts` já usa Intl; nenhuma reescrita.
3. **COM-11**: SNAP recomenda manter `null` e gravar detalhe na auditoria (PR-14), sem migration; o responsável decidiu guardar a lista (diverge). Prevalece a decisão do responsável, mas o meio (coluna jsonb em `employee_financial_records` x payload de auditoria) não está fechado. [V] não existe coluna nem código para isso hoje.
4. **COM-4 / Q7**: [OS] recomendava 409 ao editar total de OS com recebimento; o responsável decidiu permitir e reclassificar. Prevalece a decisão: o passo 5 do plano de [OS] (guarda 409 e remoção do `test.fail` do e2e) NÃO se aplica. O aviso `commissionsStale` cobre a edição.
5. **COM-4 / Q8 a Q11**: [OS] propunha grafo restrito de transições (409 fora dele); o responsável decidiu validar só os valores existentes e permitir recuo. Logo, P10-02 ("status forjado não vence") precisa ser redefinido como "valor fora da lista é recusado".
6. **COM-4 / Q4 (lucro)**: decidido subtrair impostos também no relatório de lucro por OS. [V] `profit-report-helpers.ts` hoje não subtrai (D-E de [OS]). É mudança de resultado de relatório histórico: exige auditoria financeira (ver riscos).
7. **Data**: SNAP e [OS] citam respostas de 2026-11-16 mas estão datados de 2026-11-15/16; irrelevante, só registro.
8. **Itens de PEND sem decisão nova** (ondas 1, 2, 3, 5, 6 e 7 de [PEND] seção 4, ex.: COM-47, COM-46, COM-18, COM-40, COM-53, COM-27/28, COM-90 a COM-93): continuam no backlog de [PEND]; este plano só os cita quando tocam o mesmo arquivo.

### 1.4 Verificação do estado real no código [V]
- `lib/utils/service-order-totals.ts` não existe.
- `server/api/service-orders/index.post.ts:136-148`: `status`, `payment_status`, `total_taxes_amount`, `total_amount` ainda via `keepExisting`.
- `app/utils/payment-date.ts` ainda usa `getDate()/getMonth()` do navegador; `export-commissions.post.ts:35,175` ainda usa `formatDateTime` sem `timeZone`.
- `reports/commissions/[id]/pay.post.ts:68-80`: leitura de conta por `is_active`; sem ordenação de preferência visível nas linhas lidas [H: ordem e `deleted_at` da conta não conferidos linha a linha]; aceita `record_type` não restrito (conforme PEND COM-10).
- `server/api/financial/[id].delete.ts` e `profit-report-helpers.ts`: sem tratamento de despesa de comissão paga (COM-44) e sem imposto no lucro, conforme PEND/OS.
- Migration M-2 `...000111` e rollback existem, não rastreados. Próximo número livre de migration: 112.
- Grafo Graphify está desatualizado para os arquivos editados; usada leitura/grep direcionados. Rodar `graphify update .` depois do código.

## 2. Fases (ordem de dependência)

Fases A e B podem correr em paralelo; C depende de B; D depende de decisão; E é execução do usuário.

### Fase 0. Pré-requisitos e decisões (sem código)
| Item | Ação | Quem decide |
|---|---|---|
| P0.1 COM-76 | Revisar escopo e commitar o working tree (migration M-2, rollback, runbook, docs). Gate de COM-72. | Usuário |
| P0.2 COM-11 | Aprovar schema (D1 abaixo) | Usuário |
| P0.3 COM-4 | Confirmar D2 a D5 | Usuário |
| P0.4 COM-70 | Atualizar `known-failures.md` depois do commit (KF-25/26/33/40/44 resolvidos; KF-37/36 conforme fases) | developer |

### Fase A. Correções independentes, sem migration (baixo e médio risco)
| Item | Arquivos/módulos | Risco | Aceitação | Teste (camada) |
|---|---|---|---|---|
| A1 Fuso M-2 (COM-34, COM-75, DA-2/3, COM-54) | `app/utils/payment-date.ts` (usar `dayKeyBRT` de `lib/utils/brazil-time.ts`), `server/api/reports/export-commissions.post.ts:35-43` (`timeZone: BUSINESS_TIME_ZONE`) | Fuso; deve ir a produção antes da migration (COM-72) | Instante 21:30 BRT exibe o dia correto com TZ=UTC e TZ=America/Sao_Paulo; legado `YYYY-MM-DD` inalterado; "gerado em" em BRT | unit `tests/fast` (matriz TZ em `tests/support/tz.ts`); manter `brazil-time.test.ts` |
| A2 COM-13 | `server/api/service-orders/index.post.ts:418` | Baixo | Texto aprovado literal | unit: atualizar asserção D-12 (PR-10/11) |
| A3 COM-12 (+COM-15 depois) | `server/api/reports/commissions.get.ts:152-158`, gráfico | Financeiro/relatório: muda KPI | total = pago + pendente; gráfico idem | unit/API em `tests/fast/reports` |
| A4 COM-10 | `server/api/reports/commissions/[id]/pay.post.ts:44-53` | Baixo; regressão no Financeiro | Individual recusa advance/salary/discount; Financeiro segue pagando todos | unit; teste negativo do Financeiro |
| A5 COM-3 + COM-37 (+COM-32) | `reports/commissions/[id]/pay.post.ts:62-80`, `financial/pay-commissions-bulk.post.ts:88,92,161`, modal de pagamento (select), campo de forma preferencial [H: onde fica o cadastro] | Financeiro; tenant (filtro `organization_id` e `deleted_at is null` nas contas) | Sugestão: preferencial, senão primeira ativa com ordenação estável (D6); conta excluída/inativa recusada; usuário pode trocar | unit com fake-supabase; teste com conta excluída e inativa; teste de tenant (COM-42) |
| A6 COM-44 | `server/api/financial/[id].delete.ts:56-65`, modal no Financeiro | Integridade: despesas comuns não podem ser afetadas; liga a KF-42 e COM-90 | Despesa ligada a comissão `paid` retorna 409 com mensagem; despesas comuns excluem como antes | unit; teste de não regressão |
| A7 Testes só (COM-8, COM-14, COM-9, COM-2) | `tests/fast/commissions/commissions-release.test.ts` (KF-36 `it.fails` vira normal), teste de caracterização do ramo automático pós-estorno, teste de pendente anterior ao plano, conferir mensagem de `cancel.post.ts`/`[id].delete.ts` | Nenhum em produção (salvo texto da mensagem COM-2) | `it.fails` KF-36 convertido; novos testes verdes | unit |

### Fase B. Motor de totais e `payment_status` (COM-4), sem migration
Seguir o desenho de [OS] seções 6 e 8 com os desvios da seção 1.3 (itens 4 e 5).
| Passo | Conteúdo | Arquivos | Aceitação |
|---|---|---|---|
| B1 | Motor puro `computeServiceOrderTotals` (centavos, desconto limitado ao subtotal, imposto sobre snapshot gravado, itens e impostos a 2 casas) | novo `lib/utils/service-order-totals.ts` (nomes exportados específicos, sem `roundMoney`, conforme `employee-commission-engine.ts:36-41`) | Testes dourados do modal: itens, desconto, impostos, desconto > subtotal, arredondamento |
| B2 | Modo sombra (leitura): consulta SQL somente leitura comparando `total_amount` gravado x recálculo, para medir drift | consulta salva fora do banco; executa o usuário (autorização de leitura em produção) | Relatório de divergências; informa risco de COM-4 Q14 |
| B3 | Front usa o motor (um `computed`); unificar leitores de `total_price` (D-B) e lucro estimado com impostos | `app/components/service-orders/CreateModal.vue:362-418`, `app/utils/service-orders.ts:127-129`, `OSFinancialCard.vue` | Mesmos números exceto arredondamento/limite de desconto aprovados |
| B4 | Servidor recalcula quando criação ou corpo traz `items`, `discount`, `apply_taxes` ou `selected_taxes`; ignora valores do cliente; chamada só de status não recalcula; comissão consome valores recalculados (D-G); duplicar OS recalcula impostos e custo (Q13) | `server/api/service-orders/index.post.ts:136-212`, `server/utils/service-order-item-commissions.ts`, `detail/Modal.vue:270-290`, `pages/app/service-orders.vue:207-250` | P10-01 e P10-22 verdes; status-only não toca `total_*` |
| B5 | `payment_status`: remover do corpo da edição (criação = `pending`); edição de itens/desconto/impostos com recebimento reclassifica via `recalculateServiceOrderPaymentStatus`; derivação passa a comparar recebido real com total bruto; total 0 sem recebimento = `pending`; sinal não altera | `index.post.ts:137`, `server/utils/service-order-payment-status.ts:31-41` | KF-37 `it.fails` vira `it`; casos pending/partial/paid, estorno que rebaixa, 1 centavo, taxa de maquininha sem efeito |
| B6 | `status`: whitelist dos 7 valores existentes (`cancelled` só pelo fluxo próprio); `invoiced` só pelo fluxo de NFS-e; recuo permitido; sem derivação | `index.post.ts:62-158`, `NfseIssueModal.vue:140-143` | P10-02 redefinido e verde; ver D4 sobre como distinguir o fluxo NFS-e |
| B7 | Relatório de lucro por OS subtrai impostos (Q4) | `server/utils/profit-report-helpers.ts:116-130,145-148,172-173` | Lucro por OS = total - custo - impostos - comissão, igual ao modal; ver risco de mudança histórica |
Teste: unit em `tests/fast/service-orders` e `tests/fast/commissions`; sem E2E (decisão registrada, COM-57). Atualizar `tests/e2e/service-orders/status-editing.e2e.ts:162-166` apenas como texto/skip documentado, não executar.

### Fase C. COM-6 (estornar e regerar na tela)
| Item | Arquivos | Aceitação |
|---|---|---|
| C1 | `app/components/service-orders/OSCommissionsRecalcModal.vue` (botão, campo de data com tooltip), chamada ao `generate-commissions.post.ts` com `referenceDate` | Fluxo chama o modo de regeração existente; comissão paga estornada com motivo antes; data informada no modal |
Depende de B4 apenas se a regeração usar totais recalculados; caso contrário pode ocorrer em paralelo. Teste: unit do contrato com `referenceDate`; reaproveitar cenários PR-8 (P8-16).

### Fase D. COM-11 snapshot multi-regra (condicionada a D1)
| Item | Conteúdo | Aceitação |
|---|---|---|
| D.1 | Desenho final (jsonb em `employee_financial_records`, p.ex. coluna de regras aplicadas, x payload de auditoria PR-14 / COM-49) | Arquiteto emite decisão curta; ver D1 |
| D.2 | Migration nova `supabase/migrations/20240101000112_*.sql` + rollback em `supabase/rollbacks/`, `IF NOT EXISTS`, sem backfill (Q8) | Rollback testado em banco local; coluna nula nas 1.903 legadas |
| D.3 | Gravar a lista em `computeEmployeeEntitlements` (`server/utils/service-order-commissions.ts:207-232,627-657`), tipos, relatório e fallback `isMissingCommissionSnapshotColumn` | CHAR-43/44 atualizados; regra única mantém colunas atuais |
Teste: unit (fake-supabase) + `tests/db` para migration/rollback (padrão de `tests/db/payment-date-timestamptz-migration.test.ts`). Ordem: deploy do código tolerante a coluna ausente primeiro, depois migration (o fallback já existe [V no doc SNAP]).

### Fase E. M-2 em produção (execução do usuário; não é feita pelo agente)
Ordem obrigatória (resumo; detalhe no runbook `docs/engineering/runbooks/comissoes-m2-payment-date.md`): P0.1 commit, COM-74 (teste em banco local `tests/db`), A1 em produção junto da PR-15a, backup/PITR, queries V-0..V-6 salvas, migration `...000111` em janela, V-queries pós, smoke 21h30 BRT. Confirmar critério de V-4 (COM-73, DA-5). Decisão de execução: do usuário no deploy. Rollback: `supabase/rollbacks/...down.sql`.

### Fora deste plano (backlog que segue em [PEND])
COM-93 (escritas "hoje em UTC" em outras tabelas, DA-4: sem decisão registrada; recomendo decidir junto com A1), COM-47, COM-46, COM-48, COM-49/50, COM-90 a COM-92 e demais das ondas 1, 3, 5, 6 e 7.

## 3. Decisões que dependem do usuário (não inventadas)

### 3.0 Decisões registradas em 2026-11-15 (prevalecem sobre o texto original abaixo)
| ID | Decisão do usuário | Efeito no plano |
|---|---|---|
| D1 | (b) só payload de auditoria | Fase D (migration 112) **cancelada**; COM-11 grava a lista no payload de auditoria. Sem rollback/tests/db novos |
| D2 | "Recebido" = soma das transações pagas e não excluídas das parcelas da OS. **O sinal pode mudar o `payment_status`** | Reverte a premissa anterior "sinal não altera payment_status". B5 deve considerar o sinal no recebido. Pendente 2c: fração de comissão (`service-order-commissions.ts:358-373`) mantém regra própria ou usa a definição única? |
| D3 | Não fazer nada com o plano de parcelas; o usuário ajusta manualmente | B5 não recomputa/avisa parcelas; apenas reclassifica `payment_status` |
| D4 | Não restringir `invoiced` agora | Sem mudança de endpoint/servidor; fora do escopo |
| D5 | Nova regra de lucro por OS (subtrair impostos) vale também para meses já fechados | B7 retroativo; comparar antes/depois em amostra e avisar que valores históricos mudam |
| D6 | Ordem alfabética (nome), pega a primeira ativa | A5/COM-3 usa nome ASC como critério; local do campo "forma preferencial" segue em aberto |
| D7 | Ticket separado | DA-4/COM-93 fora da A1 |
| D8 | Export segue o mesmo critério da tela (total = pago + pendente, sem canceladas) | A3 cobre também o export (COM-15) |
| D9 | Autorizado SOMENTE leitura em produção (SELECT); nada de alterar dados | B2 e COM-51 liberados como consulta somente leitura |

### 3.1 Texto original (histórico)
- **D1 (COM-11)**: aprovar schema e o meio. Opções: (a) coluna jsonb nova em `employee_financial_records` (migration 112 + rollback), (b) só payload de auditoria sem migration (recomendação de [SNAP]). O responsável já disse "guardar a lista"; falta escolher (a) ou (b) e aprovar o schema se (a).
- **D2 (COM-4, definição de "recebido")**: [OS] propõe somar `financial_transactions` pagas e não excluídas das parcelas da OS (inclui sinal, exclui estornos). Hoje existem três definições (status das parcelas, `installments.amount` pagas na comissão, transações pagas em `pay.post.ts`). Aprovar a definição única para `payment_status`; e se a fração de comissão (`service-order-commissions.ts:358-373`) continua com a sua. Observação: o sinal não altera `payment_status` (decidido), mas conta no "recebido" a partir de qualquer recálculo posterior [OS seção 3]; confirmar que isso é o desejado.
- **D3 (COM-4)**: ao reclassificar `payment_status` após editar o total de OS com plano de parcelas, as parcelas deixam de somar o total. Nenhuma decisão cobre o que fazer com o plano (manter, recomputar, avisar). Precisa de regra de negócio antes de B5.
- **D4 (COM-4 Q9/Q10)**: "invoiced só pelo fluxo de NFS-e". [V por [OS]] `NfseIssueModal.vue` grava `invoiced` pelo mesmo endpoint da edição, então o servidor não distingue. Aprovar como separar (ex.: endpoint próprio ou marcador no corpo), ou aceitar restrição apenas de UI.
- **D5 (COM-4 Q4)**: confirmar que o relatório de lucro por OS pode mudar para períodos já fechados (valores históricos mudam ao subtrair impostos), ou se vale só daqui para frente.
- **D6 (COM-3)**: critério de ordem estável da "primeira ativa" (ex.: `created_at`, nome) e onde fica o campo "forma preferencial".
- **D7 (COM-93/DA-4)**: tratar "hoje em UTC" nas outras escritas dentro da A1 ou em ticket separado. Também confirmar DA-1 (só data, já decidido) e DA-4 formalmente.
- **D8 (COM-12 / COM-15)**: confirmar que o export segue o mesmo critério de total sem canceladas.
- **D9**: autorização para consulta somente leitura em produção (B2 e COM-51).

## 4. Riscos
| Área | Risco | Mitigação |
|---|---|---|
| Financeiro/comissões | B4 muda base de cálculo de comissão (desconto/imposto recalculados); OS liberadas com comissão paga | Motor roda só quando itens/desconto/impostos mudam; reaproveitar PR-10 (aviso, recálculo com diff, pagos protegidos); `financial-auditor` revisa; sem backfill |
| Financeiro | B7 altera lucro por OS em relatórios; A3 altera KPI | Confirmar D5/D8; comparar antes/depois em amostra; não confundir receita, caixa e lucro |
| Integridade | Parcelas deixam de somar o total após edição (D3); `payment_status` pode oscilar; lost update (COM-43 aceito) | Regra D3 antes de B5; `data-integrity-auditor` na consulta de drift (B2) |
| Migrations | Migration 112 (D) e M-2 (E): ordem código x schema; rollback; M-2 nunca antes do deploy A1/PR-15a | Rollback para cada migration; teste em `tests/db`; commit primeiro (P0.1); nenhuma aplicada pelo agente |
| Fuso | `app/` importar `lib/utils/brazil-time.ts` [H, `employee-commission-engine` já é importado pelo front]; ICU do runtime de deploy [H] | Teste matriz TZ; conferir bundle do front |
| Tenant isolation | Novas leituras de conta (A5) e consultas de recebido (B5) sem `organization_id`/`deleted_at` | Asserções COM-42; revisão `security-analyst` em A5 |
| Contrato API | Campos ignorados sem erro; novos 409 (A4, A6, B6) | Mensagens pt-BR; testes de não regressão no Financeiro |
| OS legadas | Primeira edição de OS legada/duplicada muda totais | B2 mede; Q14 aceito |

## 5. Especialistas recomendados por fase (apenas recomendação; sem `ux-ui-designer` nem `design-review`)
| Fase | Especialistas |
|---|---|
| 0 | usuário; developer (docs) |
| A1 | developer, test-engineer, code-reviewer |
| A2, A7 | developer/test-engineer |
| A3, A4 | developer, test-engineer, financial-auditor (A3), code-reviewer |
| A5 | developer, security-analyst (tenant/conta), test-designer + test-engineer, code-reviewer |
| A6 | developer, financial-auditor, test-engineer, code-reviewer |
| B1 a B7 | software-architect (D2 a D4), developer, financial-auditor (B4, B7), data-integrity-auditor (B2, B5), test-designer, test-engineer, code-reviewer, test-reviewer |
| C | developer, test-engineer, code-reviewer |
| D | software-architect (D1), developer, data-integrity-auditor (migration/rollback), test-engineer, code-reviewer |
| E | usuário executa; data-integrity-auditor valida as V-queries |

## 6. Estratégia de testes
- Camada mais barata: unit em `tests/fast` com fake-supabase; `tests/db` só para migrations (D e COM-74); sem E2E (decisão registrada, COM-57).
- Começar com testes focados por item, depois `tests/fast/service-orders`, `tests/fast/commissions`, `tests/fast/reports`, `tests/fast/utils`; por fim suíte `fast` completa.
- Antes do merge (COM-69): `typecheck`, `lint` e `tests/db`.
- Converter `it.fails`/`it.todo` apenas quando o comportamento existir: KF-36 (A7), KF-37 (B5), P10-01/P10-22 (B4), P10-02 redefinido (B6).
- Não enfraquecer asserções; novos testes devem preferir `toEqual` em payloads de escrita (COM-60).
- Após o código: `graphify update .`.

## 7. Checklist de validação manual (usuário, no navegador)
1. **Data de pagamento (A1)**: pagar comissão às 21:30 (ou simular) e conferir o dia exibido em Relatório de Comissões, slideover de detalhe, card da OS e bônus; mudar o fuso do computador e conferir que o dia não muda.
2. **Exportação (A1, A3)**: exportar comissões; conferir "gerado em" em horário de Brasília, datas de pagamento e total = pago + pendente (sem canceladas).
3. **Relatório e gráfico (A3)**: KPI total = pago + pendente; gráfico coerente; comissão cancelada fora.
4. **Pagamento individual (A4, A5)**: modal sugere a conta preferencial, senão a primeira ativa; trocar a conta funciona; conta excluída/inativa não aparece; pagar advance/salary/discount pelo relatório é recusado; Financeiro ainda paga todos os tipos.
5. **Pagamento em lote (A5)**: mesmas contas e recusa de conta inválida.
6. **Excluir despesa no Financeiro (A6)**: despesa ligada a comissão paga mostra modal explicativo e leva ao estorno; despesa comum exclui normalmente.
7. **Cancelar/excluir OS com comissão paga (COM-2)**: aviso orienta estornar antes (com motivo).
8. **Editar OS (B3, B4)**: alterar itens, desconto (inclusive maior que o subtotal), impostos; conferir total, impostos, custo e lucro estimado; recarregar e conferir valores gravados; abrir OS antiga e só mudar status sem alterar totais.
9. **OS com recebimento (B5)**: editar itens e conferir o `payment_status` reclassificado e o aviso/notificação de comissão desatualizada; estorno de recebimento rebaixa o status; OS com total 0 sem recebimento = pendente.
10. **Etapas da OS (B6)**: avançar e recuar etapas; `invoiced` só pela emissão de NFS-e; `delivered` e `waiting_for_part` aceitos.
11. **Duplicar OS (B4)**: cópia traz impostos e custo recalculados.
12. **Relatório de lucro por OS (B7)**: lucro por OS = total - custo - impostos - comissão; conferir contra o card da OS.
13. **Notificação (A2)**: editar OS com comissão gerada; texto exato aprovado, link abre a OS.
14. **Recalcular/regerar (C1)**: botão "estornar e regerar", data com tooltip, comissão paga estornada com motivo e nova pendente gerada.
15. **Comissão multi-regra (D)**: gerar comissão com várias regras e conferir o detalhe das regras onde for exibido; regra única continua igual.
16. **M-2 (E)**: após a migration, pagamentos novos e antigos no dia correto; smoke às 21:30 BRT.

## 8. Critérios de conclusão do plano
Todas as fases A a C concluídas e revisadas; D conforme D1; E executada pelo usuário; `known-failures.md` e `comissoes-pendencias.md` atualizados (itens de COM-2, 3, 4, 6, 8, 9, 10, 12, 13, 14, 34, 37, 44, 54 marcados como resolvidos com evidência); `graphify update .`; nenhum risco novo sem registro.

## 9. Status de execução (2026-11-15)
- Feito (código e testes, nada commitado): A (COM-2, COM-3/37, COM-10, COM-12, COM-13, COM-44, código de COM-34/54), B (COM-4: B1, B4, B5, B6; B7 lucro por OS), C1 (COM-6, botão estornar e regerar), testes COM-8/9/14. KF-31, KF-36, KF-37 e KF-39 viraram testes normais.
- Não executado: B2 (`docs/engineering/queries/b2-drift-total-os.sql`); migration M-2 e Fase E (do usuário); validação manual da seção 7.
- Abertos: decisão 2c/FA-01, FA-02, FA-05, M1 (estorno e regeração não atômicos), erros TS preexistentes (`bulk-delete.post.ts:137`, `useAuth.ts:155`, `site-check.get.ts:20`). Detalhes em [PEND](comissoes-pendencias.md) e nos relatórios `docs/reviews/code/2026-11-15-comissoes-os-fases-a-b-c.md` e `docs/financial/audits/comissoes/2026-11-15-auditoria-mudancas-nao-commitadas-com4-a3-a6-b7.md`.
