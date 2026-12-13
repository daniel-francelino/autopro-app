# Revisão de código: PR-4 parte B (exclusão em lote com estorno e tela)

Revisor independente, somente leitura. Evidência: leitura estática dos arquivos e `npx vitest run tests/fast/commissions` (12 arquivos, 278 passaram, 5 expected fail). Hipóteses marcadas [H].

## Veredicto

APROVADO COM RESSALVAS. Nenhum bloqueante. Um achado Maior de escopo/decisão (lock em memória) e um Maior já conhecido, adiado para a PR-5 (cancel/delete da OS).

## Verificações pedidas

| Ponto | Resultado |
|---|---|
| Extração não mudou o individual | OK. `[id].delete.ts` mantém leitura por org, validação de motivo antes de escrever, delete físico condicional ao status (409 se 0 linhas) e mesmos eventos/auditoria. Mudanças aditivas: `.is('deleted_at', null)` na leitura (soft-deletado agora 404), `readBody` tolerante a ausência de corpo, `auditExtra` com o resultado do estorno. Os 3 `CommissionReversalError` viram o mesmo status/mensagem. Lógica E2..E8 em `commission-paid-reversal.ts:47-222`. Os testes pr4-delete-reversal passam. |
| Contrato do lote | OK. 1..200 ids deduplicados (`bulk-delete.post.ts:27-52`), HTTP 200 com `results` por item na ordem de entrada. |
| Motivo só se houver pago da própria org; sem vazamento | OK. A leitura prévia filtra `organization_id` e `deleted_at` (`:57-63`); o 400 do motivo só considera `byId` (`:66`). Pago de outra org vira NOT_FOUND com a mesma mensagem de inexistente. Teste `:234`. Todo write leva `organization_id`. |
| Isolamento de falha, desfazer, crítica | OK. try/catch por item (`:86-118`); `conflict`->ALREADY_DELETED, `step`->STEP_FAILED, `critical`->REVERSAL_FAILED; os demais itens seguem. Desfazer em ordem inversa pelo valor movido, para na 1ª falha (`commission-paid-reversal.ts:195-204`). |
| Concorrência | OK para a porta lógica: claim condicional `status='paid' AND deleted_at IS NULL` com 1 linha (`:48-58`); lotes sobrepostos e lote x individual testados. Pendente: delete condicional ao status, nunca apaga pago. Fora do estorno, o saldo continua leitura+escrita (ver M-2). |
| M-1 da 4a | Parcial por desenho. Resolvidos: `process-payment.post.ts:48` e `service-orders/index.get.ts:157` (e `payment.delete.ts` já filtra). Continuam SEM filtro, para a PR-5: `service-orders/[id]/cancel.post.ts:123-128` e `:158` (delete físico) e `service-orders/[id].delete.ts:69-74` e `:104`. Confirmado que não foram tocados. |
| Auditoria/eventos | OK. 1 `commission.removed` por comissão de OS excluída, pós-loop, dentro de `recordWithContext` (não derruba o lote), chave idempotente por registro, motivo `paid_reversal`/`manual_delete`. Auditoria agregada inclui critical. Item que falha não gera evento. |
| Consumidores do DELETE individual | Nenhuma tela quebra. Único chamador de `DELETE /api/reports/commissions/:id` no app é `app/pages/app/reports/commissions.vue:345`, que agora envia `reason`. `OSCommissionsCard.vue` só usa `pay-commissions-bulk` (`:53`); `bonuses/[id].vue` só usa `/pay` (`:225`). O 400 sem motivo não atinge nenhum chamador existente (clientes externos/API: não verificado). |

## Achados

### M-1 (Maior, decisão) Lock em memória em `applyBalanceDelta` é mudança não pedida e dá proteção parcial
`server/utils/bank-balance.ts:35-55`.
- Correção do mecanismo [V]: sem deadlock (não reentrante, mas nenhum aninhamento), `.then(fn, fn)` + `tail = run.catch` impede que um erro quebre a fila, e o `delete` do mapa só ocorre se o tail for o atual (sem vazamento). Timeout: não há; uma chamada Supabase pendurada segura a fila daquela conta naquela instância [H].
- Eficácia: só serializa `applyBalanceDelta`, usado exclusivamente pelo estorno (`commission-paid-reversal.ts:131,138`). Os demais escritores de saldo (`pay.post.ts:135`, `pay-commissions-bulk`, recebimentos, `revertStatementOnAccount`) NÃO passam pelo lock; o lote já é sequencial. Ganho real: apenas dois estornos concorrentes na mesma instância e mesma conta. Em serverless/múltiplas instâncias não protege. Dá falsa sensação de segurança sobre a perda de atualização (Me-1 da 4a continua aberto).
- Recomendação: remover da PR (fora do escopo, benefício marginal) e tratar atomicidade por RPC/update atômico em PR própria; se mantido, documentar no desenho e registrar o limite. Não bloqueia.

### M-2 (Maior, conhecido, adiado) Leitores sem `deleted_at` em cancel/delete da OS
Ver tabela (M-1 da 4a). Risco real enquanto a PR-5 não sair: cancelar/excluir OS apaga fisicamente a comissão paga já estornada e as linhas de extrato, destruindo `deleted_by/deletion_reason`. Saldo permanece correto. Confirmar que a PR-5 está agendada antes do release de 4a/4b.

### Me-1 (Médio) Falha crítica sem evento nem resultado auditável no histórico da OS
Item `critical` fica soft-deletado com `deletion_source = ...in_progress` e não entra em `deletedRecords` (`bulk-delete.post.ts:88-90,113`), então não gera `commission.removed`. A auditoria agregada o registra (melhor que o individual, que lança antes do `recordAudit`, `[id].delete.ts`; Me-3 da 4a). Aceitável; sugerir evento/marcador pesquisável.

### Me-2 (Médio) DELETE x pagamento em andamento (4a Me-2) mitigado, não eliminado
`pay.post.ts:216-228`: o desfazer da reserva agora filtra `deleted_at` (evita pending+excluído). Persiste a janela em que o DELETE vê pago sem vínculo e responde `no_expense`, enquanto o pagamento falha no vínculo (`:163-175`) e desfaza tudo. Dinheiro consistente [H, estático]; cliente recebe sucesso enganoso. Sem teste.

### Menores
- `commissions.vue:376-400`: no sucesso parcial o modal fecha e `bulkDeleteReason` é limpo; o usuário precisa redigitar o motivo ao reabrir para os itens com falha. Itens NOT_FOUND/ALREADY_DELETED também permanecem selecionados (só `deleted` sai), ficando "fantasmas" após o refresh.
- `commissions.vue` modal em lote: texto "excluídas permanentemente" não vale para pagas (soft delete com estorno).
- `bulkDeleteHasPaid` usa estado local; se o status mudou no servidor entre a listagem e o clique, o 400 aparece só no toast (o modal não exibe o campo). Baixo.
- `pay.post.ts`: 400 -> 409 em "já paga" é mudança de contrato (UI usa `getCommissionPayErrorMessage`; testes pr1 passam). Registrar.
- `revertStatementOnAccount` agora retorna boolean; chamadores de cancel/delete/payment.delete da OS o ignoram (pré-existente).
- Tela: sem XSS. O motivo vai em corpo JSON, é `trim()`ado e mostrado apenas por `v-model` em UTextarea; toasts exibem `statusMessage` do servidor como texto (Vue escapa). `confirm-disabled` impede submissão sem motivo para pago nos dois fluxos (`:673,724`); o servidor revalida (400). Motivo sem limite de tamanho no servidor [H, não verificado se há limite no banco/`recordAudit`].

## Pontos positivos
Extração limpa sem divergência de comportamento; validação antes de qualquer escrita; isolamento multi-tenant consistente; auditoria agregada com resultados por item; testes cobrem lotes sobrepostos, lote x individual, crítico, multi-org e permissão (`financial.delete`).
