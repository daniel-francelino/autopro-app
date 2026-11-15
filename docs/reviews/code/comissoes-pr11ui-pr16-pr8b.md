# Revisão de código: PR-11 UI, PR-16, PR-8B (comissões)

Complementa `docs/reviews/code/comissoes-pr10-a-pr16.md`. Revisão estática (sem execução de testes). O que não foi verificado está marcado como hipótese.

## Veredicto

Aprovado com ressalvas. Nenhum achado bloqueante. Nenhum achado Maior confirmado. Há 3 achados Médios, de robustez e UX.

## Escopo verificado sem achados

- XSS: não há `v-html` em `CommissionsBulkResultModal.vue`, `commissions.vue`, `OSCommissionsCard.vue` nem `OSCommissionsRecalcModal.vue`. `row.text`, o motivo, o nome do funcionário e o `errorMessage` do UAlert são interpolados e escapados. OK.
- Falha crítica: `CommissionsBulkResultModal.vue:41-49` mostra o banner de inconsistência e as linhas críticas em destaque. Há ícone e texto, então não depende só de cor. OK.
- Seleção: `commissions.vue:304` e `:411` usam `nextCommissionSelection`, que mantém só as linhas não processadas. `:162` limpa a seleção quando os filtros mudam. O modal avisa "Continuam selecionadas" (`CommissionsBulkResultModal.vue:62`). OK.
- Motivo da exclusão (PR-4): o botão fica desabilitado se há item pago e o motivo está vazio (`commissions.vue:705`, `:756`). O motivo é zerado ao abrir (`:389`) e após o sucesso (`:373`, `:410`). OK.
- Front de PR-16: todos os chamadores enviam `${month}-01` (`financial/commissions/FormModal.vue:78`, `VersionModal.vue:82`). Compatível com a validação do dia 01. Mês vazio gera "-01", que dá 400. Os formulários de bônus usam endpoints diferentes e não são afetados.
- PR-16 servidor:
  - Permissões: `commissions.create` / `commissions.update` em todos os endpoints.
  - Isolamento por organização: `fetchCommissionPlan` filtra por org; as categorias são validadas por org (`versions.post.ts:56-60`); o funcionário é validado por org (`assignments.post.ts:51-57`); `findCommissionScheduleConflicts` filtra os outros planos por org (`employee-commission-plans.ts:554-560`).
  - 409 por UNIQUE (`isUniqueViolation`): trata o código 23505 e tem fallback por regex.
  - `parseCommissionEffectiveFrom` exige o formato, o mês entre 1 e 12 e o dia 01. Como o dia é sempre 01, qualquer data aceita é real.
  - A varredura de conflito por período usa startDate mais os change points posteriores, o que está coerente com o desenho D1.

## Achados

### M1 (Médio): `softRefresh()` dentro do `try` de ação concluída
- Evidência: `commissions.vue:311` (pagar em lote), `:375` (excluir), `:418` (excluir em lote). Também `:341` e `:357`.
- Problema: se o refresh falhar depois de a mutação ter sido feita, o `catch` mostra "Erro ao pagar comissões" ou "Erro ao excluir...". O pagamento já foi feito, e o usuário pode tentar repetir.
- Em `handleBulkPay` o `catch` fixo (`:312-313`) pode aparecer junto do toast de sucesso.
- Hipótese: não verifiquei se `softRefresh` engole os erros por dentro. Se engole, o achado cai para Baixo.
- Sugestão: mover o refresh para fora do `try`, ou fazer o seu erro ser ignorado.

### M2 (Médio): `catch` do `handleBulkPay` sem mensagem do servidor nem reconciliação
- Evidência: `commissions.vue:312-314`.
- Problema: o toast é genérico, sem `statusMessage` (diferente de `handleBulkDelete`, que usa `deleteErrorMessage`, `:420`).
- Em timeout ou erro de rede o resultado é ambíguo (pode ter pago parcialmente). O código não atualiza a lista nem a seleção, e o modal de pagamento já foi fechado em `:303`. Isso só acontece no caminho de sucesso; no erro o modal continua aberto, o que facilita repetir.
- Hipótese: não verifiquei se o endpoint é idempotente por registro (`pay-commissions-bulk`).
- Sugestão: no `catch`, mostrar a mensagem do servidor e chamar `softRefresh` para reconciliar.

### M3 (Médio): plano órfão possível no rollback de `POST /api/commissions`
- Evidência: `server/api/commissions/index.post.ts:91-92`.
- Problema: o resultado do `delete` do plano não é verificado. Se a limpeza falhar, fica um plano sem versão. Como o nome é único (`:73-75`), uma nova tentativa recebe "Já existe uma configuração com esse nome", confuso para o usuário.
- A falha do UNIQUE da versão é praticamente impossível para um plano recém-criado (`plan_id` novo). O risco real é outra falha, como uma falha ao inserir as regras.
- O rollback dentro de `insertCommissionRuleVersion` (`employee-commission-plans.ts:466`) também ignora o erro do `delete`.
- Sugestão: verificar o erro do `delete` e registrar log. Considerar uma RPC transacional, ou fazer o plano aparecer como inválido na lista.

### B1 (Baixo): `versions.post.ts:70-75` ignora o erro do pré-check
- O `{ data: existingVersion }` descarta o `error`. Em falha da consulta o fluxo segue, e o UNIQUE ainda protege (`CommissionVersionDuplicateError` → 409).
- `body.notes` não tem validação de tipo nem de tamanho (`versions.post.ts:126`, `index.post.ts:85`).

### B2 (Baixo): `assignments.post.ts`
- `fetchCommissionPlan` não exige `active`. É possível atribuir funcionário a um plano inativo, e o conflito é calculado contra os outros planos ativos. Hipótese: pode ser o comportamento desejado.
- Há TOCTOU entre a checagem de conflito e o insert. Duas atribuições concorrentes podem criar conflito. Não há constraint no banco. Risco baixo (operação administrativa rara).
- `buildCommissionConflictMessage` (`employee-commission-plans.ts:603`) consulta `product_categories` sem filtro de org. Os ids vêm de regras da própria org, então o risco é nulo na prática. Por defesa em profundidade, adicione `.eq('organization_id', organizationId)`.

### B3 (Baixo): `OSCommissionsCard.vue` `confirmPaySingle`
- `:55-58` chama `pay-commissions-bulk` sem `withOrigin(...)`. A página de relatórios envia `withOrigin('commission_bulk', ...)` (`commissions.vue:298`). Se a origem for usada na auditoria, o pagamento individual na OS fica sem origem. Hipótese: verificar o uso de `withOrigin`.
- `emit('paid')` é chamado também quando a falha vem como linha do resumo (bom, recarrega). Já no `catch` (`:71`) não há reconciliação em caso ambíguo.
- O corpo não envia `contaBancariaId`. O texto fala em "conta ativa da organização". Hipótese: o servidor resolve a conta. Não verifiquei.

### B4 (Baixo): acessibilidade e UX (por código)
- `CommissionsBulkResultModal.vue:40-49`: o banner de erro não tem `role="alert"`. Os leitores de tela não o anunciam ao abrir.
- Os campos de motivo (`commissions.vue:738`, `:774`) não têm `maxlength` nem contador. O de PR-8B tem 500. Hipótese: o servidor limita o tamanho.
- `OSCommissionsRecalcModal.vue`:
  - `loadPreview` não protege contra resposta atrasada (sem token de requisição). Reabrir o modal rápido para outro funcionário pode deixar a prévia antiga.
  - Se a prévia falhar, `diff` fica nulo, o botão fica desabilitado e não há botão de "tentar de novo".
  - Em modo `regenerate` sem `entryDate`, `referenceDate` fica vazio, e o botão fica desabilitado sem explicação (`:67-73`).

## PR-8B: resumo
O motivo é escapado, aparece só na interpolação do UTextarea e vai ao servidor após o `trim`. O botão é desabilitado enquanto carrega, sem prévia, sem registro recalculável, com motivo inválido ou data inválida. O fechamento é bloqueado durante o envio (`close`, `:123`). Mensagens de erro por status (409/400/5xx) estão adequadas, e o 5xx não vaza detalhe. Sem achados acima de Baixo.

## Arquivos
- `app/components/reports/commissions/CommissionsBulkResultModal.vue`
- `app/pages/app/reports/commissions.vue`
- `app/components/service-orders/detail/OSCommissionsCard.vue`
- `app/components/service-orders/OSCommissionsRecalcModal.vue`
- `server/utils/employee-commission-plans.ts`
- `server/api/commissions/index.post.ts`
- `server/api/commissions/[id]/versions.post.ts`
- `server/api/commissions/[id]/assignments.post.ts`
