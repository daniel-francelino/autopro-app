# Plano de implementação: modo de lançamento de comissões na organização

Status: plano (sem alteração de código). Data: 2026-11-14.
Base: `docs/business/commission-launch-mode-org-setting.md` (seção 9.1 = decisões aprovadas).
Legenda: [V] verificado no código nesta análise; [H] hipótese/decisão de desenho a confirmar.

## 1. Fatos verificados que moldam o plano

- [V] Único ponto que cria OS: `server/api/service-orders/index.post.ts:233-235` (`insert(orderPayload)`, ramo "create" do mesmo handler do update). Grep em `server/`, `supabase/`, `app/`, `scripts/` por `insert/upsert` em `service_orders` e `rpc(...service_order...)` só achou esse insert (os `rpc` encontrados são `next_service_order_number`, que só gera número). Não há duplicar/converter orçamento/importação em SQL.
- [V] `orderPayload` não define `commission_release_mode`; hoje toda OS nasce com o DEFAULT `'proportional'` da coluna (migração `20240101000074`, NOT NULL + CHECK).
- [V] `process-payment.post.ts`: lê `releaseCommissionsInFull` (`:40`), grava `full` na OS em `:82-92` e o evento `commission.release_mode_changed {to:'full'}` em `:94-103`, tudo antes das validações (`:105-132`). Dois caminhos de liberação: reconciliação sem plano (`:136-154`, chama `releaseServiceOrderCommissions` em `:139`) e caminho normal (liberação ao final do handler, após criar parcelas).
- [V] `releaseServiceOrderCommissions` (`server/utils/service-order-commissions.ts:248`) lê o modo da própria OS (`:430`, `:452`), nunca da org. Isso deve permanecer. Outros chamadores: `generate-commissions.post.ts`, `installments/[installmentId]/pay.post.ts`, `installments/[installmentId].delete.ts`, `receive-extra-payment.post.ts`, `service-order-receipt-reversal.ts`. Todos usam o modo gravado na OS, portanto não mudam.
- [V] "Comissão liberada" = linha em `employee_financial_records` com `record_type='commission'` e `service_order_id` = OS; status só `paid|pending` (CHECK em `...000020`). O motor consulta essas linhas por `service_order_id`+`organization_id` sem filtro de status (`:434-439`).
- [V] `server/api/organizations/index.put.ts`: whitelist `allowedFields`, sem validação de valores, sem `recordAudit`, `.eq('id', organizationId)` com org da sessão, permissão `settings.update`. Sem evento de auditoria hoje.
- [V] Mecanismo de auditoria: `recordAudit(event, {before, after, resourceType, resourceId, action, extra})` em `server/utils/audit/record.ts:47`; anexa diff `{campo:{from,to}}` à linha de auditoria da requisição (mesmo request_id). Não lança e não faz I/O. Já usado em `service-orders/index.post.ts:224,243` e `process-payment.post.ts:144`. Serve para "quem/quando/antes/depois" sem tabela nova, desde que se passe `before` (ler a org antes do update) e `after`.
- [V] Convenção de migrações: `supabase/migrations/2024010100NNNN_descricao.sql`, sequencial; última = `20240101000109`; próxima = `20240101000110`. Cabeçalho com Migration/Description, `ALTER TABLE public.x`, CHECK nomeado `<tabela>_<coluna>_check`, `COMMENT ON COLUMN` (modelo: `...000074` e `...000096`).
- [V] Testes existentes que tocam o comportamento (precisam ser atualizados):
  - `tests/fast/service-orders/service-order-payments.test.ts:171-173` (envia `releaseCommissionsInFull`, espera `full`).
  - `tests/fast/financial/financial-payments.test.ts:483-506` (P41, "one-way por desenho", usa `releaseCommissionsInFull`).
  - `tests/fast/os-history/f1-handlers-review-fixes.test.ts:184-192` (evento `release_mode_changed` como primeiro evento, chave `commission_release_mode:o1:RID`).
  - `tests/e2e/service-orders/commission.e2e.ts:89` (espera `full` via switch).
  - Fixtures com `commission_release_mode: null` em vários testes (fake-supabase não aplica NOT NULL; ver risco R-T1).
  - `tests/fast/settings/handlers.test.ts` existe (verificar se cobre `organizations/index.put`; [H]). Não há pasta de testes para organizations.
  - `tests/fast/os-history/f2-unit-static.test.ts:61,314` marca `commission_release_mode` como campo excluído do diff de histórico (não afetado, a menos que o insert passe a emitir evento).
- [V] UI: `PaymentModal.vue` (`:70,73,225,335,341,429-448`); envio do payload tem dois ramos (saldo quitado envia só `releaseCommissionsInFull`; ramo normal envia com parcelas). `detail/Modal.vue:318,473` exibe o modo da OS.
- [H] Não verifiquei `company.vue` linha a linha nesta etapa (descrito na doc de negócio como `:738-760`, validação zod `:57`, carga `:97`); o developer confirma ao editar.

## 2. Decisões de desenho (propostas, sem bloqueio de negócio)

D1 [H]. Atualização do modo no pagamento. Ponto: depois de todas as validações do plano (404/409/balanceDue/linhas somando o saldo) e imediatamente antes da primeira chamada de liberação em cada um dos dois caminhos (reconciliação e normal). Isso elimina a gravação antes das validações (DI-10 parte 1, critério 9). Implementar como função auxiliar única (ex.: `syncOrderReleaseModeFromOrg`) para os dois caminhos, nada de duplicar.

D2 [H]. Definição de "nenhuma comissão liberada": `count(employee_financial_records where organization_id, service_order_id, record_type='commission') = 0`, a mesma chave que o motor usa. Qualquer linha (paid ou pending) conta como liberada. Consequência aceita: se o claw-back do modo proportional remover todas as linhas pending, a OS volta a "sem comissão" e o próximo pagamento pode reler o modo da org. Aceitável e coerente com "ainda não houve liberação"; registrar em teste para ficar explícito.

D3 [H]. Escrita condicional contra corrida: `update({commission_release_mode: orgMode, updated_by}).eq('id').eq('organization_id').neq('commission_release_mode', orgMode)`. Corrida org-muda-vs-pagamento fica determinística (vale o valor lido da org no instante do pagamento); corrida entre dois pagamentos na mesma OS é barrada pela unicidade do plano (409 existente) e pela idempotência do motor. Sem transação nova (não há; escopo mínimo).

D4 [DECIDIDO pelo stakeholder em 2026-11-14]. O evento de histórico `commission.release_mode_changed` NÃO é emitido na herança da org. A sincronização do modo no pagamento só atualiza a coluna da OS, sem evento no histórico da OS. A rastreabilidade fica no log de auditoria da mudança da configuração da org (quem, quando, antes/depois). O evento deixa de ser gravado por `process-payment` (remover a gravação em `:94-103`); testes que o esperam (f1 `:184-192`, chave `commission_release_mode:o1:RID`) devem ser atualizados para assertar que o evento não é emitido.

D5 [H]. Org como fonte: ler `organizations.commission_release_mode` via `organizationId` resolvido da sessão (nunca do body). Fallback defensivo para `'full'`?? NÃO: se a leitura falhar, retornar 500 em vez de assumir valor (regra financeira). Valor inválido no banco é impedido pelo CHECK.

D6 [H]. Sem trigger de banco. Defesa em profundidade seria um BEFORE INSERT copiando o modo da org, mas há um único ponto de criação [V] e o stakeholder pediu mudança em código; trigger só se o software-architect considerar necessário (não recomendado, aumenta superfície).

D7 [H]. Remover `releaseCommissionsInFull` do contrato: o servidor ignora o campo se ainda vier (clientes antigos em cache), sem erro e sem gravação. Teste cobrindo isso.

## 3. Pontos de decisão pendentes (bloqueantes?)

Nenhum ponto de negócio em aberto. Decisões confirmadas pelo stakeholder em 2026-11-14:
1. OS legadas sem nenhuma comissão liberada passam ao modo que a organização tiver configurado no momento do próximo pagamento (não necessariamente `full`; o padrão da migração é `full`). Nenhum dado é alterado na migração. O financial-auditor ainda valida o efeito.
2. Sem evento de histórico da OS quando o modo muda por herança (ver D4); a auditoria da config da org cobre a rastreabilidade.

## 4. Etapas, agentes e handoffs

Fluxo mínimo. Sem product-owner/product-researcher/marketing/SEO/GEO/customer-success/reporting-analyst/performance-engineer (justificativas na seção 7). `software-architect` dispensado: a decisão arquitetural (opção B) já foi tomada e o desenho (D1-D7) é pequeno; se o tech-lead preferir, revisão curta dos D1-D3 pelo próprio code-reviewer.

### Etapa 0. Spec fechada (business-analyst, curta)
- Objetivo: converter a seção 9.1 + critérios 9 em critérios de aceite finais, incorporando D1-D7 e o inventário de pontos de criação (1 ponto). Atualizar a seção 9 do doc de negócio.
- Entrada: doc de negócio, este plano. Saída: critérios de aceite numerados no doc de negócio (sem duplicar). Dependência: nenhuma.
- Aceite: cada critério testável; a regra "OS nasce com modo da org / pagamento atualiza se nenhuma comissão liberada / fixo depois" explícita; OS existentes descritas.
- Handoff: "Fechar spec da feature commission-launch-mode (doc docs/business/...). Aprovado: 9.1. Incluir D1-D7 de docs/engineering/commission-launch-mode-implementation-plan.md. Não inventar regras; liste só dúvidas realmente bloqueantes."
- Observação: pode ser executada pelo tech-lead/sessão principal se o stakeholder aprovar o plano; etapa dispensável se este plano for aceito como spec.

### Etapa 1. Migração (developer, com revisão do data-integrity-auditor)
- Tarefa M1: `supabase/migrations/20240101000110_add_commission_release_mode_to_organizations.sql`:
  `ALTER TABLE public.organizations ADD COLUMN commission_release_mode varchar(20) NOT NULL DEFAULT 'full';` + `ADD CONSTRAINT organizations_commission_release_mode_check CHECK (commission_release_mode IN ('proportional','full'));` + `COMMENT ON COLUMN`. Cabeçalho no padrão de `...000074`.
- Atenção: DEFAULT `'full'` (todas as orgs usam full hoje, 9.1). Orgs novas também nascerão `full` pelo default. [H] Se o stakeholder quiser que orgs futuras nasçam `proportional`, separar default de backfill; hoje o texto aprovado diz padrão = `full`, então um só default. Registrar no comentário da coluna.
- Não altera `service_orders` nem `employee_financial_records` (zero DML em dados existentes). Add column com default constante em Postgres moderno é metadata-only (sem reescrita); [H] confirmar versão do Postgres do Supabase.
- Rollback (skill `state-transitions-migrations`, seção Migration Integrity): antes do deploy de código, a migração é aditiva e compatível com o código antigo (a coluna é ignorada). Ordem de deploy: 1) migração; 2) código. Reversão do código: reverter o deploy; a coluna pode ficar (inócua). Reversão completa: `ALTER TABLE ... DROP CONSTRAINT organizations_commission_release_mode_check; ALTER TABLE ... DROP COLUMN commission_release_mode;` só se nenhuma org tiver mudado para proportional e nenhuma OS dependa dela (as OS guardam o próprio modo, logo o drop não corrompe histórico). Fazer backup/snapshot conforme prática do projeto antes de aplicar em produção (não executar sem autorização).
- Validação: `npm run test:db` (projeto db) ou `test:stack` se disponível; checar que `SELECT count(*) FROM organizations WHERE commission_release_mode <> 'full'` = 0 após aplicar (em ambiente de teste).
- Aceite: migração aplica e reaplica limpa no stack de teste; CHECK rejeita valor inválido; todas as orgs existentes = `full`.
- Handoff: "Criar migração 20240101000110 conforme seção 4/Etapa 1 do plano; sem DML; padrão de cabeçalho da 000074."

### Etapa 2. API da organização (developer)
- Tarefa A1: `server/api/organizations/index.put.ts`: incluir `commission_release_mode` em `allowedFields`; validar no servidor `IN ('proportional','full')` (400 com mensagem pt-BR se inválido, só quando o campo vier no body); antes do update, ler a org (`select` por `id = organizationId`) para obter `before`; após update com sucesso, `recordAudit(event, { resourceType: 'organization', resourceId: organizationId, action?: ..., before: {commission_release_mode}, after: {commission_release_mode} })` apenas quando o valor mudou, para registrar quem (a linha de auditoria já tem usuário), quando, anterior e novo. Manter `updated_by`.
- Escopo: não corrigir a ausência de validação dos demais campos (fora de escopo); registrar como observação.
- Aceite: 403 sem `settings.update` (comportamento existente); 400 para valor inválido; update sempre filtrado pela org da sessão; auditoria com from/to; nenhuma alteração em OS ou comissões.
- Dependência: Etapa 1.

### Etapa 3. Criação de OS (developer)
- Tarefa C1: em `service-orders/index.post.ts`, no ramo create (`:229-245`), ler o modo da org (por `organizationId`) e incluir `orderPayload.commission_release_mode` antes do insert. Update (`isUpdate`) não toca o modo. Único ponto de criação [V]; reconfirmar com grep no momento da implementação.
- Aceite: OS nova grava o modo vigente da org; editar a OS não altera o modo; mudar a org depois não altera OS existentes.
- Dependência: Etapa 1.

### Etapa 4. process-payment (developer)
- Tarefa P1: remover leitura de `releaseCommissionsInFull` e o bloco `:76-103` (gravação antes das validações + evento). Ignorar o campo se vier (D7).
- Tarefa P2: função auxiliar de sincronização (D1-D4), chamada logo antes da liberação nos dois caminhos: lê modo da org; conta comissões da OS (D2); se zero e modo da OS difere, atualiza condicionalmente (D3), sem emitir evento de histórico (D4 decidido); usar o `order` já carregado, e refrescar o `commission_release_mode` lido pelo motor (o motor relê a OS, então basta persistir antes de chamá-lo).
- Cuidado [V]: no caminho normal as parcelas são inseridas antes da liberação; a sincronização deve ficar após as inserções e antes da liberação, ou antes do loop de parcelas mas depois de todas as validações de entrada (`:156-163`). Preferir logo após `submittedTotal` ser validado (antes de gravar parcelas), pois é ainda uma operação "sem efeito colateral financeiro". Developer escolhe e justifica; ambos satisfazem o critério 9 se vierem após as validações.
- Aceite: falha de validação (409/400/404) nunca altera o modo da OS; com comissão já liberada o modo não muda; sem comissão, a OS assume o modo da org; o motor usa o modo resultante.
- Dependência: Etapas 1 e 3.

### Etapa 5. UI (developer; ux-ui-designer opcional leve)
- Tarefa U1: `company.vue` card "Sistema" (decidido pelo stakeholder): novo campo de seleção (`USelect`/radio) com rótulos "Conforme o recebimento" (`proportional`) e "Integral ao gerar o pagamento" (`full`) e texto curto de consequência (estorno desfaz pendente vs. não desfaz). Sem confirmação nem motivo (9.1). Desabilitado sem `canUpdate`; incluir no schema zod (`enum`) e na carga (fallback `'full'`, igual ao default de banco); enviar no payload do PUT.
- Tarefa U2: `PaymentModal.vue`: remover `releaseCommissionsInFull`, `commissionReleaseModeAlreadyFull`, switch (`:429-448`) e os dois envios (`:335`, `:341`). Exibir texto informativo "Comissão: <rótulo do modo da empresa>". Fonte do modo exibido: o modo da OS (`props.order.commission_release_mode`) quando já fixo, e o modo da org quando a OS ainda não tem comissão liberada. [H] Mais simples e verdadeiro: o front só tem o modo da OS; para refletir o que será aplicado, expor o modo da org (ex.: no payload já carregado do detalhe da OS ou via composable de organização existente). Developer verifica o que já está disponível no front antes de criar endpoint novo; se nada existir, mostrar o modo da OS com a legenda. Esta decisão de UI é a única com possível dependência de dados novos; escalar ao tech-lead se exigir endpoint novo.
- Tarefa U3: `detail/Modal.vue`/`app/types/service-orders.ts`: sem mudança funcional esperada (continua lendo o modo da OS); extrair mapa de rótulos pt-BR em um local único reutilizável se já houver um (não criar abstração nova sem uso duplo).
- Aceite: usuário sem `settings.update` vê o campo desabilitado; salvar persiste e recarrega; modal não oferece override.
- Dependência: Etapas 2 e 4.
- `ux-ui-designer`: dispensável (decisão de layout já tomada: card Sistema). `design-review`: **dispensado por decisão do stakeholder** (mudança de UI pequena). Não validar em navegador/ambiente. A validação da UI é só em código: revisão do `code-reviewer` e testes automatizados existentes/atualizados (rótulos "Conforme o recebimento" / "Integral ao gerar o pagamento", campo desabilitado sem `settings.update`, modal sem switch de override).

### Etapa 6. Relatórios e leituras (developer, verificação; reporting-analyst dispensado)
- Verificação: `server/api/reports/commissions/[id].get.ts:354` lê o modo da OS, continua válido; `detail/Modal.vue:318` idem. Nenhuma query lê o modo da org para cálculo de comissão (regra: motor lê só da OS).
- Aceite: grep final confirma que `organizations.commission_release_mode` só é lido em (a) PUT org, (b) criação de OS, (c) sincronização em process-payment, (d) carga da tela de empresa/modal.

### Etapa 7. Testes (test-designer -> test-engineer -> execução; test-reviewer)
- test-designer: cenários (ver seção 5) agrupados por camada (unit/fast com fake-supabase; db para CHECK/default; um E2E atualizado). Handoff: "Cenários e matriz de impacto para feature commission-launch-mode; atualizar testes listados na seção 1 do plano; não enfraquecer asserts."
- test-engineer: atualizar os 4 testes existentes (service-order-payments `:171`, P41 em financial-payments `:483-506`, f1-handlers-review-fixes `:184-192`, e2e commission `:89`), criar testes novos (org PUT, criação de OS, sincronização, UI se houver padrão de teste de componente).
- Execução: `npm run test` (projeto fast) focado nos arquivos afetados primeiro; depois `npm run test` completo; `npm run test:db` para a migração; E2E só do arquivo `commission.e2e.ts` se o stack estiver disponível. Não declarar aprovado sem execução.
- test-reviewer: revisar a suíte alterada (P41 reescrito não pode virar asserção trivial; P41 deve passar a caracterizar "modo fixo após 1ª liberação" e "irreversível" continua válido).
- Aceite: todos os cenários da seção 5 cobertos e verdes; nenhum assert removido sem substituto.

### Etapa 8. Revisão de código (code-reviewer, independente)
- Escopo: diff completo. Foco: tenant (org da sessão), whitelist/validação, ordem das gravações em process-payment, ausência de leitura da org no motor, escrita condicional (D3), compat do evento de histórico, remoção completa de `releaseCommissionsInFull` (grep), migração.
- Aceite: sem achados bloqueantes; achados médios resolvidos ou justificados.

### Etapa 9. Auditorias especialistas (apenas as justificadas)
- `financial-auditor` (necessário): regra move dinheiro. Verificar que (i) OS com comissão já liberada não muda de modo, (ii) OS existentes sem liberação passam a `full` (consequência declarada), (iii) go-live não altera registros existentes, (iv) KF-40/FIN-3 permanece aberto e agora com exposição ampla (toda OS em `full` por padrão; já era o uso real, logo exposição inalterada na prática).
- `data-integrity-auditor` (necessário): migração (NOT NULL/CHECK/default, sem DML), ordem de deploy, DI-10 parte "gravação antes das validações" fechada, corrida D3, claw-back em D2. Usar a skill `state-transitions-migrations`.
- `security-analyst` (necessário, escopo estreito): isolamento por tenant no PUT/criação/sincronização (teste org-a vs org-b), permissão `settings.update`, validação de entrada (mass-assignment: campo na whitelist), integridade do log de auditoria.
- Dispensados: `reporting-analyst` (relatórios só leem o modo da OS, sem mudança), `performance-engineer` (+1 select por criação/pagamento, sem evidência de gargalo), `software-architect`, especialistas de marketing/SEO/GEO/CS/produto.

### Etapa 10. Ship/readiness (tech-lead ou sessão principal, `/ship`)
- Checklist: migração revisada e com plano de rollback; testes executados com evidência; achados bloqueantes zerados; doc atualizada; stakeholder ciente da consequência de OS existentes sem liberação. Ordem de deploy: migração antes do código. Sem commit/deploy sem autorização.

## 5. Cenários de teste mínimos (alimentam o test-designer)

Migração/db: coluna existe, NOT NULL, default `full`, CHECK rejeita `'x'`; linhas de orgs existentes = `full`; `service_orders` intacto.
PUT org: sem permissão 403; valor inválido 400; valor válido persiste e a auditoria registra from/to; não altera org-b quando logado em org-a; mudança não toca OS nem comissões; body sem o campo não altera o modo (nem gera auditoria).
Criação de OS: nova OS com org `full` grava `full`; com org `proportional` grava `proportional`; update de OS não altera o modo; org-a não lê modo de org-b.
process-payment: (a) sem comissão e org=full, OS proportional -> OS vira full, evento emitido, comissão liberada 100%; (b) sem comissão e org=proportional, OS full -> OS vira proportional (liberação proporcional ao recebido); (c) comissão já liberada (pending ou paid) -> modo da OS não muda mesmo se org mudou; (d) falha de validação (409 plano existente, 409 adiantamento > total, 400 soma errada, 404, status não concluído) -> modo da OS inalterado e sem evento; (e) campo `releaseCommissionsInFull` no body é ignorado; (f) caminho de reconciliação (saldo quitado) também sincroniza; (g) org muda entre criação e pagamento sem comissão -> vale a org no pagamento; (h) claw-back remove todas as pendentes e novo pagamento relê a org (D2, caracterização).
Motor: continua lendo o modo da OS (teste existente `commissions-release` e `f1-release-events` permanecem verdes).
UI: modal sem switch; texto com rótulo correto; card Sistema com select desabilitado sem permissão.
Regressão: P41 reescrito; suites de histórico `f1-*`/`f2-*`; `phase6a-os-payment-guards`.

## 6. Riscos

| ID | Risco | Severidade | Mitigação |
|---|---|---|---|
| R-1 | OS legadas sem liberação passam ao modo da org no próximo pagamento (padrão da migração `full`; confirmado pelo stakeholder) | Médio | Documentado; financial-auditor valida; migração não altera dados |
| R-2 | KF-40 (cancelar apaga comissão paga) e sem claw-back em `full`: exposição já existente, agora sem opt-out por OS | Alto (herdado) | Fora de escopo, registrado FIN-3 em `docs/engineering/pending.md`; informar no ship |
| R-3 | Mudança de config sem confirmação/motivo (decisão do stakeholder) | Baixo | Auditoria com antes/depois via `recordAudit`; teste de auditoria |
| R-4 | Corrida config x pagamento | Baixo | D3 (escrita condicional) |
| R-5 | `recordAudit` só anexa à linha de auditoria da requisição; se o middleware de auditoria falhar, perde-se o registro (nunca lança) | Baixo | Teste que verifica o contexto de auditoria definido; [H] confirmar que `/api/organizations` está coberto pelo middleware de auditoria |
| R-T1 | Fixtures com `commission_release_mode: null` não representam o banco (NOT NULL); ajustes podem causar falso verde | Baixo | test-reviewer; usar `'proportional'`/`'full'` nos novos testes |
| R-6 | Cache do front/clients antigos enviando `releaseCommissionsInFull` | Baixo | D7: servidor ignora |
| R-7 | PaymentModal precisa do modo da org (pode exigir novo dado no front) | Baixo | Etapa 5/U2: reaproveitar dados existentes; escalar se exigir endpoint |
| R-8 | FIN-1 (rollback silencioso em pagamento em lote) permanece, independente | Informativo | Fora de escopo |

## 7. Por que cada especialista entra ou não

Entram: developer (implementação), business-analyst (spec curta, dispensável se este plano for aprovado), test-designer/test-engineer/test-reviewer (regra financeira, testes existentes mudam), code-reviewer (revisão independente exigida por risco), financial-auditor, data-integrity-auditor, security-analyst.
Dispensados: design-review (decisão do stakeholder: UI pequena, validação só em código), product-owner/researcher (decisões fechadas), software-architect (desenho pequeno já definido), ux-ui-designer (layout decidido), reporting-analyst, performance-engineer, geo/marketing/seo/customer-success.

## 8. Ordem final e dependências

0 Spec (opcional) -> 1 Migração -> {2 API org, 3 Criação OS} em paralelo -> 4 process-payment (depende de 1 e 3) -> 5 UI (depende de 2 e 4) -> 6 Verificação de leituras -> 7 Testes (test-designer pode começar após a Etapa 0; test-engineer após 4) -> 8 Code review -> 9 Auditorias (financial, data-integrity, security em paralelo) -> 10 Ship. Após alterações significativas, `graphify update .` se o grafo for necessário.

## 9. Documentação a atualizar
- `docs/business/commission-launch-mode-org-setting.md`: seção 9 com critérios finais; marcar o que foi implementado.
- Comentários de `20240101000074_*.sql` não se editam (migração aplicada); documentar em `docs/finance/commissions-step8-engine-cutover.md` ou `docs/data-integrity/audits/comissoes-integridade.md` que DI-10 (gravação antes das validações e escolha por usuário) foi tratado; manter KF-40/FIN-3 abertos.
- Comentário em `service-order-commissions.ts:243-246` (menciona "set once... process-payment") ajustar para a nova regra.
