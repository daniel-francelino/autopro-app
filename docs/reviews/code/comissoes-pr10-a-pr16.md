# Revisão de código agrupada: PR-10, 11, 12, 13, 14, 15a e 16 (comissões)

Revisão independente, somente leitura. Evidência: [V] verificado no código, [H] hipótese não confirmada, [I] inferência.
Fora de escopo: migration M-2 (outro agente) e PR-1..PR-9 (já revisadas).
Esta revisão foi INTERROMPIDA no limite de turnos. A seção "Não revisado" lista as lacunas.

## Veredicto por PR

| PR | Veredicto | Observação |
|---|---|---|
| PR-10 | Aprovada com ressalvas | Nenhum bloqueante. F-1 e F-2 são médios. D-1 segue bloqueado por falta de fórmula (não é defeito). |
| PR-11 | NÃO CONCLUÍDA | Só a lib pura foi lida. Modal, página e card não foram revisados (XSS não avaliado). |
| PR-12 | Aprovada com ressalvas | Sem defeito de correção encontrado. Ver F-6. |
| PR-13 | Aprovada | Precedência correta no engine. Consumidores fora do engine não verificados. |
| PR-14 | Aprovada com ressalvas | Mescla de `extra` correta. Cobertura de handlers verificada só em parte. |
| PR-15a | Aprovada com ressalvas | Todos os escritores de `employee_financial_records.payment_date` estão cobertos. Achados menores (F-3 a F-5, F-7). |
| PR-16 | NÃO REVISADA | Sem tempo. Ver "Não revisado". |

Bloqueantes: nenhum. Maiores: nenhum. Médios: F-1, F-2.

## Achados

### F-1 (Médio) PR-10: aviso e notificação disparam em qualquer edição, inclusive só de status [V]
- `server/api/service-orders/index.post.ts` (bloco `if (isUpdate)` após o salvamento, ~linhas 306-335): `commissionsStale` vira `true` se existir qualquer comissão não excluída da OS. Não depende dos campos alterados.
- Os chamadores que mudam só o status usam o mesmo endpoint: `app/components/service-orders/detail/Modal.vue:117` (avançar status), `app/pages/app/service-orders.vue:207`, `app/components/service-orders/NfseIssueModal.vue:140` (marcar `invoiced`).
- Efeito: avançar status ou emitir NFS-e de OS com comissão gera alerta e notificação "comissões podem estar desatualizadas". Isso é falso positivo, causa ruído e dessensibiliza o usuário.
- Recomendação: só marcar stale quando mudar campo que afeta o cálculo (itens, responsáveis, valores, data de entrada). Se a regra de negócio for "qualquer edição", registrar a decisão no plano.

### F-2 (Médio) PR-10: deduplicação frágil [V para a lógica, H para o efeito]
- `index.post.ts` (função `notifyCommissionsStale`): lê notificações existentes e depois insere, sem unicidade nem transação. Duas edições concorrentes podem duplicar a notificação para o mesmo destinatário [H].
- Sem nenhum evento `commission.recalculated`, qualquer notificação antiga (lida ou não) suprime as futuras para sempre. É coerente com Q-A ("até novo recálculo"), mas exige que todo recálculo emita o evento. O recolhimento KF-26 e o PR-12 não emitem (ver F-6), então uma OS pode ficar sem renotificação mesmo após mudança [I].
- Positivos [V]: a falha da checagem e da notificação é capturada e só gera `console.error`, não bloqueia a edição. O autor é excluído. Destinatários = usuários ativos que são dono, admin de sistema ou têm `financial.update` (`server/utils/notifications.ts:41-80`), todos filtrados por `organization_id`. A inserção usa uma linha por destinatário, em lote.
- Texto da notificação: o número da OS vem do usuário, mas não encontrei `v-html` em notificações [V, busca por `v-html` com "notif" em `app/` sem resultado]. Sem vazamento de dados sensíveis no corpo.

### F-3 (Menor) PR-15a: `formatPaymentDate` usa o fuso do navegador para instantes ISO [V]
- `app/utils/payment-date.ts:208-218`: o servidor trabalha em BRT (filtros, extrato, histórico), mas a tela exibe pelo fuso local. Usuário fora de BRT pode ver dia diferente do filtro e do histórico.
- O formato legado `YYYY-MM-DD` é tratado sem deslocamento (correto).
- Recomendação: formatar com `timeZone: 'America/Sao_Paulo'` para ficar consistente com `dayKeyBRT`.

### F-4 (Menor) PR-15a: ordenação por data de pagamento compara strings cruas [V]
- `server/utils/commission-date-filter.ts:204` (`commissionSortDate`): mistura `YYYY-MM-DD` (legado) e ISO com offset. O PostgREST devolve em UTC, então a ordem é praticamente correta. Antes da migration não há mistura. Risco baixo.

### F-5 (Menor) PR-15a: data inválida vira "agora" em silêncio [V]
- `server/api/reports/commissions/[id]/pay.post.ts:21-31` (`resolvePaymentMoment`): se `dayKeyBRT(raw)` for nulo (por exemplo `2026-13-45`), grava o instante atual sem erro 400. O lote usa `normalizeIsoDateOrNull` com o mesmo efeito. Risco: pagamento com data diferente da escolhida. Recomendação: rejeitar com 400 quando houver valor informado e inválido.

### F-6 (Menor/Risco) PR-12: recolhimento automático sem evento no histórico [V]
- `server/utils/service-order-commissions.ts:756`: funcionário com direito zero (KF-26) é recolhido sem `commission.removed` (contrato do teste). A trilha de auditoria (PR-14) registra via `commissionChanges`, mas o histórico da OS não.
- O recolhimento usa DELETE físico de pendentes (`:821-830`), consistente com o fluxo existente. Pagos nunca são tocados e a condição `status = 'pending'` está no DELETE (seguro contra corrida com pagamento). Escopo por `organization_id` e `service_order_id` [V].
- Risco ligado à PR-16 [H]: se a nova vigência deixar um responsável sem plano na data, qualquer pagamento automático apaga as pendências dele. Confirmar com o negócio que isso é desejado.
- Positivo [V]: a remoção só ocorre depois de todos os inserts dos responsáveis atuais (`:816-817`). Falha parcial vira `warnings`, não aborta.

### F-7 (Menor) PR-15a: `snapshotDate` trata meia-noite UTC exata como data [V]
- `server/utils/os-history/events.ts:187`: um instante pago exatamente em `T00:00:00Z` (21:00 BRT do dia anterior) seria lido como o dia UTC. Probabilidade muito baixa (a gravação usa 12:00 BRT ou o instante atual com milissegundos).

### F-8 (Informativo) PR-15a: esquema antigo [H]
- Com a coluna ainda `date`, gravar `nowInstantIso()` (UTC com `Z`) é convertido pelo Postgres para o dia UTC [H, não testado no banco]. Entre 21h e 24h BRT, "pagar hoje" cairia no dia seguinte. O código anterior já usava o dia UTC (`toISOString().split('T')[0]`), então não é regressão. Datas escolhidas (`noonBRTIso` = 15:00Z) caem no dia certo. Isso reforça a ordem do runbook: deploy do código e depois a migration. Com o esquema novo (timestamptz) o código funciona e lê os dois formatos.

## Busca de escritores e leitores de `payment_date` (PR-15a)

Escritores de `employee_financial_records.payment_date` [V, grep]:
- `server/api/reports/commissions/[id]/pay.post.ts:103` (instante) e `:255` (rollback para null). Coberto.
- `server/api/financial/pay-commissions-bulk.post.ts:144` (instante, meio-dia BRT quando há data escolhida ou referência) e `:273` (restaura o valor original). Coberto.
- `server/api/financial/pay-entries-bulk.post.ts:142` (`nowInstant`; evento usa o dia BRT `today`, `:189`). Coberto.
- Nenhum outro escritor encontrado. Em `bonuses.ts`, `commission-paid-reversal.ts`, `service-order-commissions.ts`, `server/api/commissions/*` e `server/api/bonuses/*` não há escrita de `payment_date`.
- Dependências no banco: nenhuma view, função, índice ou trigger referencia a coluna (grep em `supabase/migrations`).

Escritores NÃO cobertos pela PR-15a, mas de outras tabelas (não afetados pela migration; ainda usam o dia UTC) [V]:
- `server/api/purchases/[id]/pay.post.ts:37`
- `server/api/service-orders/[id]/down-payment.post.ts:67`
- `server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts:50`
- `server/api/service-orders/[id]/process-payment.post.ts:150`
- `server/api/service-orders/[id]/receive-extra-payment.post.ts:69`

Todos usam `new Date().toISOString().split('T')[0]` (dia UTC). Entre 21h e 24h BRT o "hoje" sai como amanhã. É preexistente e fora do US-14 (tabelas `date`), mas é o mesmo padrão de defeito. Sugiro ticket separado.

Leitores [V]:
- Nenhum `split('-')`, `slice` ou `new Date` direto sobre `payment_date` em `app/` e `server/` (grep). Leitores já ajustados: `formatOptionalDate` (`server/utils/report-helpers.ts`, usado em `export-commissions.post.ts:197`), `formatPaymentDate` no slideover, `bonuses/[id].vue:824`, `OSCommissionsCard.vue:130` e `commissions.vue:592`.
- `server/utils/employee-commission-report.ts:255` e `server/api/bonuses/[id]/financial-records.get.ts:94` repassam a string crua. O consumidor visual foi ajustado. Outros consumidores dessas respostas (relatórios PDF) não foram verificados.
- Filtro por data de pagamento: `commission-date-filter.ts:183-185` usa `dayKeyBRT`, correto para legado e ISO. Limites vêm de `parseDateRange` com componentes locais do servidor. Se o servidor não estiver em UTC ou BRT, `rangeKey` usa componentes locais da `Date`, mas isso é igual ao comportamento anterior [I].

## PR-11 (parcial)
- `lib/utils/commission-bulk-result.ts`: lógica pura lida. Códigos conhecidos nunca expõem a mensagem técnica (D-8). Seleção pós-lote remove só os `okIds` (Q-F). Não encontrei defeito. Caso de borda: `contradicts` com contagens zeradas mantém `incomplete = false` [I].

## PR-13
- `lib/utils/employee-commission-engine.ts:470-474`: override com catch-all (`is_default`) exclui as regras padrão. Sem catch-all, as regras do override vêm antes das padrão. Compatível com `getApplicableCommissionRule` (`:116-125`: regra específica primeiro, depois a padrão). Correto para a decisão "override vence".

## PR-14
- `server/utils/audit/commission-changes.ts`: mescla acumulativa com teto de 100 itens, contador total e flag de truncamento, nunca lança, sem nome de funcionário (sem vazamento de PII) [V]. `record.ts` mescla o `extra` anterior com o novo [V].
- Handlers que chamam `recordCommissionRecordChanges`: pay-commissions-bulk, bulk-delete, process-payment (2 pontos), installments pay e delete, payment.delete [V, grep]. Pagamento e exclusão individuais usam `recordAudit` com antes/depois (`pay.post.ts:184`), chamado depois do último passo confirmado.

## Não revisado (lacunas explícitas)
- PR-16 inteira: `server/utils/employee-commission-plans.ts`, `versions.post.ts`, `commissions/index.post.ts`, `assignments.post.ts`. Veredicto pendente.
- PR-11: `CommissionsBulkResultModal.vue` (XSS, renderização de `text`/`message`), `commissions.vue` (fluxo de seleção) e `OSCommissionsCard.vue` (além da linha 130).
- PR-10: `getCommissionStaleRecipients` com RLS e dados reais; `CreateModal.vue` apenas o diff do toast. O bloqueio de `status=cancelled` (`index.post.ts:77-79`) foi lido. Os chamadores de status não enviam `cancelled` [V].
- PR-14: `generate-commissions.post.ts`, `cancel.post.ts` e `[id].delete.ts` (OS) não foram verificados quanto a `commission_records`. Não verifiquei se `pay-entries-bulk` (que marca registro de comissão como pago, `:142`) gera trilha por registro. Não achei chamada [I].
- PR-15a: `CommissionsPayConfirmModal.vue` lido só no trecho de confirmação (`:57-63`); `useReportDateRange.ts` e `export-commissions` além do ponto de formatação.
- Os testes não foram executados. A compatibilidade com o esquema antigo e o novo foi avaliada só por leitura (F-8 é hipótese).
