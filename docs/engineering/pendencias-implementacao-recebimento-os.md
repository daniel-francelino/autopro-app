# Pendências e achados — implementação do Recebimento na OS

- **Data:** 2026-11-16. **Plano de origem:** [plano-implementacao-recebimento-os.md](../product/plano-implementacao-recebimento-os.md).
- **Escopo deste documento:** só o que foi **encontrado** e está **pendente** durante a implementação. O que já foi feito e aprovado está resumido na seção 1 apenas para contexto.
- **Convenção:** **[V]** verificado por leitura de código ou teste fast executado. **[I]** hipótese ainda não confirmada. O **código** já foi commitado fora desta sessão (commits `69efc16`, `15ec007`, `6517b6e`, `19aa590`); seguem **sem commit** os docs, as migrations `111`–`113`, `supabase/rollbacks/` e a alteração em `docs/testing/known-failures.md`. **Nenhum E2E foi executado** e nenhuma SQL foi aplicada em banco (decisão do dono: E2E fica para uma fase posterior).

---

## 1. Estado resumido (contexto)

| Item | Estado |
|---|---|
| P1 (reproduzir OS-G-04 em E2E) | **Não executado** (o `nuxt dev` não subiu em 300 s). D1 confirmado só por leitura e teste fast. |
| P2a, P2b, P3, P4 | Concluídos (evidência em `docs/testing/evidencia-p1-p2-recebimento-os.md` e `docs/engineering/notas-p3-parcelas.md`). |
| D3 + extensão (`orders.read` em detalhe, lista e `edit-data`) | Implementado e aprovado (security e code review). |
| Correção de UX do histórico (clientes e veículos sem `orders.read`) | Implementado (sem gate próprio ainda). |
| D1 (botão Receber após adiantamento) | Implementado e aprovado (financial-auditor, 2 rodadas). |
| D2 (tetos e KF-27/KF-28) | Implementado e aprovado (financeiro e integridade, 2 rodadas). |
| E1 (vocabulário) | Implementado, **sem gate** ainda. Pendências na seção 4. |
| D4 (trava de comissão) | Implementado e aprovado (2 rodadas). |
| D5 (recalcular ao editar) | Implementado; ressalvas F1–F7 **corrigidas** (seção 3). **Aguarda re-auditoria financeira.** |
| D6 passo 1 (migration `...113`) | Escrito e aprovado (security e integridade). **Não aplicado em banco.** |
| D7 (reconciliar ao concluir) | Implementado; bloqueante e demais achados **corrigidos** (seção 2). **Aguarda re-auditoria financeira.** |
| Code review independente do conjunto | **Concluído: aprovado com ressalvas, sem bloqueante** (achados na seção 10, I). 77 arquivos / 2530 testes fast passando. |
| Re-auditoria financeira D5+D7 | **Concluída: aprovado com ressalvas, sem bloqueante.** Apontou a divergência da regra de recebido no `process-payment`/helper (seção 11). |
| Seção 11 (adiantamento estornado + modo `full`), 1ª rodada | **Implementada** (2547 testes fast passando) e **auditada: aprovada com ressalvas** pelos dois gates (financeiro e integridade). Nenhum bloqueio de merge. |
| Seção 11, 2ª rodada (regra `full` = zero até o plano + achados DI-11) | **Em implementação** (developer do D7). Exige re-auditoria. |
| D6 passo 2, E2, E3, E4, E5 | Não iniciados. |

**Lista consolidada do que está pendente: seção 10.**

---

## 2. D7 — achados dos gates (correções implementadas, aguardando re-auditoria)

Os dois auditores (financeiro e integridade) concordaram. As correções abaixo **já foram implementadas** (fast: 77 arquivos / 2530 testes passando; 11 falhas esperadas) e **ainda não foram re-auditadas**. A coluna "Correção" descreve o que foi feito; confirmar na re-auditoria. A decisão "a linha `down_payment` paga é o plano, só flags, sem criar parcela" foi **aceita** pelo gate financeiro.

| ID | Prioridade | Achado | Correção prevista |
|---|---|---|---|
| D7-F1 | **Bloqueante** | O gatilho soma linhas `down_payment`/`extra` **sem olhar o status** (`server/utils/service-order-reconcile.ts`). Com adiantamento estornado (linha fica `pending`), concluir marca as flags, grava um evento "valor já recebido" falso e, no modo `full`, libera 100% da comissão **sem dinheiro recebido**. | Reconciliar só quando as linhas **pagas** cobrirem o total (recebido ≥ total − 0,01). Testes: adiantamento estornado em `full` e `proportional`. |
| D7-C | Alta | Duas conclusões simultâneas (duplo clique, duas abas) podem duplicar a comissão: sem trava otimista no update de conclusão e sem lock na liberação. Já existia; o D7 cria um chamador automático. | Trava por `updated_at` no update da conclusão (padrão DI-02); quem perde recebe 409. |
| D7-F2 | Média | Comissões criadas pelo D7 numa conclusão que só muda status não passam pela trilha de auditoria (`recordCommissionRecordChanges` só roda no bloco de edição). | Gravar a auditoria também na conclusão. |
| D7-F3 | Média | Concluir com saldo zero, reabrir, aumentar o total e concluir de novo deixa `is_installment=true` com saldo em aberto: o relatório de devedores pula a OS (`reports/debtors.get.ts:169`); o card esconde "Receber" enquanto o detalhe mostra; o `process-payment` perde o claim atômico DI-01. | Devedores somam linha residual quando há flag de plano e saldo; card só considera plano com parcela pendente. Não zerar flags na reabertura (disputaria com a trava DI-01). |
| D7-F4 | Média | O D7 só dispara na transição exata para `completed`. Salto direto para `invoiced`/`delivered` não reconcilia, embora esses status liberem comissão (D4). OS antigas já concluídas com adiantamento = total também não são reconciliadas. | Disparar na transição de status não liberável para liberável (lista do D4). OS antigas: decisão do dono já foi de **não** tratar legado. |
| D7-F5 | Baixa | O evento é gravado **antes** da liberação da comissão; se ela falhar, o histórico afirma algo que não ocorreu. | Gravar o evento por último. |
| D7-K | Baixa | A chave do evento é por OS, não por plano: plano refeito + reconclusão não gera evento novo. | Incluir total e recebido em centavos na chave. |
| D7-6 | Baixa | `installment_count` tem semânticas diferentes por caminho (D7 conta todas as linhas; `process-payment` grava só as linhas novas; exclusão de parcela recalcula todas). `index.post.ts:165-166` aceita `is_installment`/`installment_count` vindos do cliente (anterior ao D7). | Decidir a semântica única; avaliar parar de aceitar as flags do corpo. |

**Testes que faltam (D7):** adiantamento estornado + conclusão; adiantamento parcialmente estornado; conclusão só de status com auditoria; salto `in_progress → invoiced/delivered`; reabrir + aumentar total + concluir (card, detalhe e `process-payment` com flag órfã); `extra` pago + `down_payment` pago somando o total; falha dentro de `reconcilePaidOrder` depois do evento.

**Decisão do dono tomada (2026-11-16): ver a seção 11.** O `process-payment` manual tinha o mesmo defeito do adiantamento estornado no modo `full` (libera comissão sem caixa; `process-payment.post.ts:99-114`). A correção está **em implementação** (developer do D7), ainda sem re-auditoria.

---

## 3. D5 — ressalvas do financial-auditor (corrigidas, aguardando re-auditoria)

F1–F7 **implementadas** (sinal estruturado `reconciliationRequired`/`reconciliationEmployees`, aviso com nome do funcionário, auditoria gravada, `commissionsRecalculated` no response, toast e mensagem de conciliação no front, testes D5-4..D5-10) e o comentário de `OSHeader.vue` trocado (a falha preexistente de `f4-panel-ui` passou a verde). Itens residuais da própria correção estão na seção 10.

| ID | Prioridade | Achado |
|---|---|---|
| D5-F1 | Média | Funcionário **removido** da OS (ou inativo/excluído) com comissão **paga**: nenhum aviso de conciliação nem `commissionsStale` (o PR-10 antigo marcava stale). |
| D5-F2 | Média | O front diz "podem estar desatualizadas, revise e recalcule" quando há comissão paga acima do novo direito; recalcular não resolve comissão paga (409 / só consolida pendentes). Os `warnings` reais não aparecem na tela (`CreateModal.vue:~946`, `detail/Modal.vue:~563`). |
| D5-F3 | Baixa/Média | O recálculo é silencioso: sem toast e `commissionChanges` não vai para a auditoria (`recordAudit`, PR-14). |
| D5-F4 | Baixa | Acoplamento ao texto "Requer reconciliação manual" (duplicado entre `service-order-commissions.ts` e `index.post.ts`); reescrever/traduzir silenciaria o stale. |
| D5-F5 | Baixa | Modo `full` sem parcela paga: a edição não recalcula (gate "tem recebimento"); alinhar com o D7. |
| D5-F6 | Baixa | Lacunas de teste: idempotência (chamar duas vezes), F1 (a) removido e (b) inativo, F5; D5-4 e D5-6 não asseveram `commissionsStale`. |
| D5-F7 | Baixa | Resposta traz `commission_amount` antigo; aviso mostra UUID do funcionário; erro em inglês; delete/update de pendentes sem filtro `organization_id` (ids vêm de consulta com escopo, risco baixo). |

**Também incluído nessa tarefa:** trocar o comentário HTML em `OSHeader.vue:~169` para corrigir a falha **preexistente** de `tests/fast/os-history/f4-panel-ui.test.ts` ("Histórico" aparece duas vezes; vem do commit `e5917c1`, não desta sessão).

---

## 4. E1 — pendências de vocabulário (decisão do dono)

E1 trocou só texto e rótulos. Ficaram de fora de propósito:

- `server/utils/os-history/render.ts:177` ainda mostra "Sinal recebido" para `payment.down_payment_received`. Mudar o rótulo altera também a exibição dos eventos antigos (que não devem ser reescritos).
- `server/api/reports/debtors.get.ts:133` ainda devolve "Avulso".
- A linha "Entrada" (`kind='down_payment'`) em `OSInstallmentsCard.vue` e `PaymentModal.vue` não foi unificada com "Adiantamento".
- "Recebido" e "Restante" não foram adicionados a `OSHeader.vue`, `OrderCard.vue` nem `OSFinancialCard.vue` (seria exibição nova). Só `PaymentModal.vue` usa "Restante a receber".
- Descrições novas ("Adiantamento recebido - #N", "Recebimento fora do plano - #N") valem só para registros novos; buscar "sinal" no extrato não acha os novos. O financial-auditor **ainda não confirmou** que nenhum relatório depende do texto antigo (a busca do developer não achou filtro por esse texto).
- Seletores de E2E foram atualizados por busca/leitura, **sem execução**.

Sugestão registrada: padronizar `render.ts` e `debtors.get.ts` só para registros novos; deixar "Entrada" e "Recebido/Restante" para o E3.

---

## 5. D6 passo 2 — pendente (depende de decisões do dono e de nova migration)

Achados dos gates da migration `...113` (security-analyst e data-integrity-auditor):

| ID | Prioridade | Achado / ação |
|---|---|---|
| D6-A1 | **Alta** | Mudanças feitas entre o passo 1 e o passo 2 não são espelhadas: revogar `orders.pay`/`orders.cancel`/`financial.delete` depois da migration não revoga o código novo (revogação perde efeito na virada); concessão nova do código antigo não leva o novo (perde acesso). **Correção:** migration de **ressincronização** nos dois sentidos, aplicada logo antes do deploy do servidor, mais query antes/depois na hora da virada. |
| D6-A2 | Média | Os 4 códigos novos já aparecem no editor de papéis (`roles/[id]/actions.post.ts`) e podem ser marcados sem efeito até o passo 2. Avisar ou esconder na UI. |
| D6-A3 | Média | **Perdas intencionais** no passo 2 que precisam de confirmação: (a) quem tem `financial.delete` sem `orders.cancel` deixa de excluir parcela com dinheiro recebido (decisão "se somam"); (b) restringir custo/margem/comissão a `orders.view_financials` tira essa visão de perfis que só têm `orders.read` (E5). **Confirmação explícita do dono ainda pendente para (b).** |
| D6-A4 | Baixa | Rollback fica incompleto na prática: o webhook do Stripe concede todas as actions ao papel admin de orgs novas (`stripe/webhook.post.ts:251-260`). Seguro, as actions ficam inertes. |
| D6-A5 | Baixa | O runtime (`require-org-permission.ts`) não filtra `role_actions.deleted_at`/`roles.deleted_at`; a migration filtra. O app nunca grava `deleted_at` nessas tabelas, então só afeta edição direta no banco. A query de contagem deve usar o critério do runtime. |
| D6-A6 | Baixa | Se algum dos 4 códigos existir soft-deleted, o `ON CONFLICT DO NOTHING` o mantém assim e o servidor responde "Permissão não reconhecida". Conferir com query read-only como gate de deploy. |
| D6-P3 | Baixa | O rollback apaga linhas `migration-113` que um admin desligou e religou (`updated_at > created_at` as identifica). |

**Recomendação do security-analyst para o passo 2:** virada direta (sem "novo OU antigo"); gate de deploy = confirmar que os 4 códigos existem no catálogo e aplicar a ressincronização antes. Rota a rota:

| Rota | Exigir |
|---|---|
| `process-payment`, `down-payment`, `receive-extra-payment`, `installments/:id/pay` | `orders.receive` (sem `orders.update`) |
| `payment.delete`, `financial-transactions/:tid.delete` | `orders.reverse_payment` |
| `cancel` | só `orders.cancel` (a rota nunca estorna recebimento; o "(quando estorna)" do plano não se aplica) |
| `installments/:id.delete` | sempre `orders.delete_installment`; mais `orders.reverse_payment` quando houver dinheiro recebido (transação `paid` vinculada) |
| `os-history/access.ts` (visibilidade financeira) | `orders.receive` (mesmo público de hoje) |
| `[id].get`, `edit-data`, `index.get`, `export-csv`, PDF (E5) | remover custo/margem/comissão no servidor sem `orders.view_financials` |
| `generate-commissions/preview` | avaliar também `orders.view_financials` |

No front: `canReceive` passa a `ORDERS_RECEIVE` e a exigência de `canUpdate` sai de `OSHeader.vue`, `OrderCard.vue`, `OSInstallmentsCard.vue` e `detail/Modal.vue`.

**Decisões do dono já registradas** (plano, seção 5.1): permissões `delete_installment` + `reverse_payment` se somam; `view_financials` na virada = dono/admin + quem tem `financial.read`; `111`, `112` e `113` publicadas juntas, antes do código. **Em aberto:** decisão 2 do plano (o que `view_financials` esconde) e D6-A3(b).

---

## 6. Releases seguintes (não iniciadas)

- **E2** (mensagens de bloqueio com atalho de estorno), **E3** (botão "Receber" contextual, modal único), **E4** (condicional) e **E5** (visibilidade de custo/margem/comissão; exige matriz papel × campo do dono e serializador no servidor).
- **Fora do escopo:** criar plano antes da conclusão (decisão pendente do dono; nada deste trabalho assume isso).

---

## 7. Riscos aceitos e dívidas conhecidas

| ID | Risco / dívida | Mitigação atual | Fechamento |
|---|---|---|---|
| FIN-5 (`docs/engineering/pending.md`) | Dois adiantamentos/avulsos simultâneos podem passar pelo teto e pela trava otimista (resíduo do DI-02, caso 1). | Travas leves (`updated_at`, flag `is_installment` atômica), query `docs/engineering/queries/d2-reconciliacao-alocado-recebido-acima-do-total.sql` (não executada). | RPC transacional com lock da OS (Release 2 em diante). |
| DI-01/02 | Falha no meio do laço do `process-payment` deixa plano parcial e a nova tentativa recebe 409 "já tem plano". Sem transação. | Reversão da flag no `catch`. | RPC transacional. |
| 409 falso | A trava otimista pode dar 409 quando outra escrita mexe em `updated_at` (trigger `trg_service_orders_updated_at`). | O usuário recarrega. | — |
| Flag órfã | OS legadas com `is_installment=true` sem linha `installment`. | Tratadas como legado; query `docs/engineering/queries/di01-os-flag-parcelado-orfa.sql` (não executada). | Dimensionar com a query. |
| KF-24 | `payment_status` soma transações; a comissão soma parcelas `paid` (parcela `partial` ignorada). | Sem piora nesta entrega. | Item próprio. |
| KF-29, KF-30 | Valores negativos/zero e arredondamento do valor gravado (F4 do gate). | Fora do escopo. | Itens próprios. |
| **KF-76 (novo)** | O `PATCH` de parcela (`installments/[installmentId].patch.ts:55-61`) aceita qualquer valor > 0 numa parcela pendente sem comparar com o total da OS; aumentar a parcela, ou reduzir o total depois do plano, faz `pay.post.ts` receber acima do total (contorna o teto do D2). Anterior ao D2. | Só registrado em `known-failures.md`. | Decisão do dono: corrigir agora (reaproveita `getAllocatedCents`/`assertWithinOpenBalance`) ou depois. |
| Concorrência na conclusão | Corrida adiantamento × conclusão pode deixar a OS `paid` sem comissão e sem flags (janela estreita). | — | Trava otimista do D7-C reduz; RPC fecha. |
| D4 | Quem recalculava/previa comissão em OS aberta passa a receber 409. Em OS reaberta, corrigir um pendente errado exige concluir de novo. | Comunicar. | A UI pode exibir o 409 de forma crua; tratar no E2. |
| D4 | Comissões já liberadas em OS abertas não são alteradas. | Query `docs/engineering/queries/d4-comissoes-liberadas-os-nao-concluidas.sql` (não executada) para contar e comunicar. | Rodar a query no ambiente local e comunicar. |
| D2 | Adiantamento em OS aberta com total 0 passa a ser recusado (teto contra o total atual; decisão do dono). | — | Comunicar à equipe. |

---

## 8. Não verificado (limites da evidência)

- **Nenhum E2E executado**, inclusive OS-G-04, `commission.e2e.ts`, `permissions-isolation.e2e.ts` e os E2E editados pelo E1 (só por busca de texto). A fase de E2E precisa cobrir também: o botão "Receber" aparecendo no cabeçalho e no card após adiantamento parcial; o histórico escondido sem `orders.read`; modal de pagamento com plano criado por outro usuário.
- **Nenhuma SQL executada** (migration `...113`, rollback, queries read-only em `docs/engineering/queries/`). Falta validar sintaxe e contagens no banco local: `JOIN (VALUES ...)`, bloco `DO $$` do rollback, contagem de roles por código, trigger de `updated_at`, filtro `is_installment.is.null`, comparação de `updated_at` em microssegundos.
- **Testes só contra fake Supabase em memória.** O estorno nos testes de D2 é simulado em memória, não por endpoint real.
- **Typecheck:** erros preexistentes e não relacionados: `app/composables/useAuth.ts(155)`, `server/api/admin/geo/site-check.get.ts(20)`, `server/api/reports/commissions/bulk-delete.post.ts(137)`. Nenhum erro novo nos arquivos desta entrega na última rodada.
- **Duas falhas não explicadas** numa rodada intermediária (`guard-matrix.test.ts` e `phase5a-financial-guards.test.ts`) sumiram na rodada seguinte sem alteração; provável efeito de edição concorrente de outros agentes, não investigado.
- O projeto `static` do vitest não existe no config, então `tests/static` não foi executado como projeto à parte (o teste `tests/static/action-catalog.test.ts` rodou por caminho direto).
- Performance do recálculo de comissão ao editar (D5) e da conclusão (D7) **não foi medida**.
- Não verificados na auditoria do D7: `OSInfoCard.vue:161` ("Pagamento parcelado" com `installment_count=1`), `pay.post.ts` quitando linha `down_payment` pendente após o D7, recuperação via `generate-commissions`, `receive-extra-payment` em corrida com a conclusão.

---

## 9. Antes de qualquer deploy

1. Ler e aplicar localmente as migrations `111`, `112`, `113` e rodar `docs/engineering/queries/d6-migration-113-contagem-permissoes.sql` antes e depois.
2. Rodar as queries read-only listadas na seção 7 e comunicar os números.
3. Executar a fase de E2E (seção 8).
4. Receber o resultado da re-auditoria financeira de D5+D7 e do code review do conjunto (seção 10, A) e corrigir os achados.
5. Para o passo 2 do D6: ressincronização (D6-A1), gate de catálogo (D6-A6) e confirmação do dono sobre D6-A3(b).
6. Publicar `111`, `112` e `113` juntas, **antes** do código.

---

## 10. Lista consolidada do que está pendente

### A. Gates e revisões ainda não concluídos
- [x] **Re-auditoria financeira de D5 e D7: concluída** (aprovado com ressalvas). Confirmado: o estorno de adiantamento/extra deixa a linha `pending` (`partial` se sobrar parte) e `payment.delete.ts` apaga as linhas e zera as flags; F1 do D7 fechado; paridade de comissão (mesma função `reconcilePaidOrder`); aviso de comissão paga órfã é só ruído (estorno e exclusão de pagamento já devolvem 409 antes); devedores sem duplicidade no caminho novo. Ressalvas abertas: ver seção 11 (regra de recebido) e R1/R2 abaixo.
- [ ] **Nova rodada de gates** (financial-auditor e data-integrity-auditor) depois da implementação da seção 11, porque mexe no caminho principal de recebimento.
- [ ] Ressalvas menores da re-auditoria: **R1** (baixa): card mostra "Receber" para OS com plano totalmente pago, reaberta e com total aumentado, mas `process-payment` devolve 409 "já tem plano" e o detalhe esconde o botão (sem risco financeiro; o residual aparece em devedores, mas não há caminho para cobrá-lo). **R2** (baixa): recebimento acima do total com edição de itens na mesma requisição: o D7 avisa "a comissão não foi liberada automaticamente", mas o bloco do D5 libera em seguida (mensagem contraditória). **Devedores, anterior ao escopo**, em OS com `is_installment=false`: (a) adiantamento pago e status `partial` mostra o total cheio (superestima), (b) adiantamento estornado com flag falsa conta total da OS e linha pendente (duplica).
- [x] **Code review independente do conjunto: concluído** (aprovado com ressalvas; achados abertos na seção I abaixo). Revisou o HEAD `19aa590`, não as mudanças futuras.
- [ ] **Gate da correção de UX do histórico** (clientes e veículos sem `orders.read`): só tem teste do helper; nenhuma revisão independente.
- [ ] **Gate do E1:** confirmação do financial-auditor de que nenhum relatório/extrato/exportação depende dos textos antigos ("Sinal recebido", "Recebimento avulso").
- [ ] **Re-auditoria de segurança** do D3 estendido já foi aprovada; **não há** segurança sobre `PaymentModal`/E1.
- [ ] **Revisão de design** (manual do dono): vocabulário, modal único, 360/768/1280, acessibilidade.

### B. Resíduos das correções do D5 (baixa prioridade)
- [ ] O aviso de comissão paga órfã (D5-F1) agora aparece também nos `warnings` de outros chamadores do release (pagar parcela, extra, excluir parcela, estorno): mais ruído, informação correta. Decidir se mantém.
- [ ] O alerta de conciliação de `detail/Modal.vue` não é limpo no `onRecalcDone`, só no `close` (pode ficar visível até fechar o modal).
- [ ] Modo `full` com comissão já liberada e **sem parcela paga**: a edição não recalcula pendentes (só o aviso de stale cobre). Segue o D5-F5, mas pode exigir decisão do dono.
- [ ] O toast "Comissões pendentes recalculadas" só aparece quando o release mexeu em algum registro (edição sem mudança de valor não mostra).
- [ ] Teste `phase5a-financial-guards.test.ts` (extend-recurrence) deu timeout de 30 s na suíte completa e passou isolado (60/60): possível flaky por carga; observar.

### C. Resíduos do D7 e do D2
- [ ] Premissa não verificada: se o estorno real **não** deixar a linha pendente, o D7-F1 não protege (ver A).
- [ ] `debtors.get.ts`: a linha residual usa a data de vencimento da OS (`expected_payment_date` ou `entry_date`); confirmar que é o desejado para relatórios por período.
- [ ] D7 não reconcilia OS **antigas** já concluídas com adiantamento = total (decisão do dono: não tratar legado) e a UI não tem rede de proteção manual quando `payment_status = paid`.
- [ ] `installment_count` com semânticas diferentes por caminho (D7-6) e `index.post.ts` aceitando `is_installment`/`installment_count` do corpo: decidir semântica única e parar de aceitar do cliente.
- [ ] Não verificados no D7: `OSInfoCard.vue:161` ("Pagamento parcelado" com `installment_count=1`), `pay.post.ts` quitando a linha `down_payment` pendente depois do D7, recuperação via `generate-commissions`, `receive-extra-payment` em corrida com a conclusão.
- [ ] `process-payment` manual: defeito do adiantamento estornado em modo `full` — **decisão tomada, correção em implementação** (seção 11).
- [ ] **KF-76** (`PATCH` de parcela sem teto): decidir se corrige agora.
- [ ] **Concorrência** (FIN-5, DI-01/02, corrida adiantamento × conclusão): só mitigada por travas leves; RPC transacional (lock da OS) é a solução definitiva.
- [ ] F4 do gate de D2 (arredondamento do valor gravado, KF-30) e KF-24 / KF-29 seguem abertos.

### D. Release 2 restante — D6 passo 2 (não iniciado)
- [ ] Migration de **ressincronização** (D6-A1) aplicada antes do deploy do servidor.
- [ ] Gate de catálogo (D6-A6): os 4 códigos existem e `deleted_at IS NULL`.
- [ ] Servidor passa a exigir os códigos novos, rota a rota (tabela da seção 5); front: `canReceive = ORDERS_RECEIVE` e remover a exigência de `canUpdate` em `OSHeader.vue`, `OrderCard.vue`, `OSInstallmentsCard.vue`, `detail/Modal.vue`.
- [ ] Esconder ou avisar sobre os 4 códigos no editor de papéis até o passo 2 (D6-A2).
- [ ] Testes por rota (sem permissão 403; só código antigo após a virada; só `orders.receive` recebe pelo cabeçalho), estendendo `tests/fast/access/phase6a-os-payment-guards.test.ts`.
- [ ] Revisão de `os-history/access.ts` (gate financeiro do histórico → `orders.receive`).
- [ ] Query antes/depois: ninguém perdeu acesso; contar perfis afetados pela regra "se somam" (D6-A3a).

### E. Release 3 e futuro (não iniciados)
- [ ] **E2:** mensagens de bloqueio com atalho de estorno (exige `orders.reverse_payment`); tratar o 409 de recálculo/preview de comissão em OS aberta, hoje exibido de forma crua; tratar o 409 do teto de adiantamento/avulso.
- [ ] **E3:** botão "Receber" contextual (modal único com a próxima parcela pré-selecionada); unificar a linha "Entrada" com "Adiantamento"; exibir "Recebido/Restante" no cabeçalho, card e financeiro; 360/768/1280 px.
- [ ] **E4** (condicional) e **E5** (visibilidade de custo/margem/comissão; serializador no servidor em `[id].get`, `index.get`, `export-csv`, PDF; matriz papel × campo do dono).
- [ ] **E1 residual:** `render.ts:177` ("Sinal recebido"), `debtors.get.ts:133` ("Avulso") para registros novos.
- [ ] E6, E7, E8 e criar plano antes da conclusão (fora de escopo).

### F. Decisões do dono ainda em aberto
1. **D6-A3(b):** aceitar que perfis só com `orders.read` percam a visão de custo, margem e comissão (E5).
2. **Decisão 2 do plano:** o que `orders.view_financials` esconde.
3. **KF-76:** corrigir o `PATCH` de parcela agora ou depois.
4. ~~**Modo `full`** no `process-payment` manual~~ — **decidido** (seção 11).
5. **Rótulos residuais** do E1 (histórico antigo, devedores): padronizar só para registros novos?
6. **Aviso de comissão paga órfã** nos outros fluxos (seção 10, B): manter?
7. **Concorrência:** quando entra a RPC transacional.

### G. Fase de E2E (adiada por decisão do dono)
Rodar, quando houver ambiente: OS-G-04 (reproduzir o defeito do D1 antes e depois), OS-G-05, `installments-extra-down-payment`, `receive-payment`, `commission`, `commission-preview`, `permissions-isolation`, `status-editing`, `money-flows`, `detail-quote`. Cobrir também: botão "Receber" no cabeçalho e no card após adiantamento parcial; histórico escondido sem `orders.read`; modal de pagamento com plano criado por outro usuário; conclusão com saldo zero (card Pago e comissão pendente criada); duas conclusões simultâneas.

### I. Achados do code review independente (HEAD `19aa590`)

| ID | Prioridade | Achado | Ação sugerida |
|---|---|---|---|
| CR-1 | **Média** (**decidido na seção 11**) | A regra de recebido/saldo diverge entre 3 lugares. O helper do front e `process-payment` (`sumPriorDownPayments`) contam `down_payment`/`extra` **sem filtrar status**; `reconcileOrderOnCompletion` conta só `paid`. Com adiantamento 100% estornado (linha pendente, `payment_status` pending) o helper dá saldo 0: o botão "Receber" some e o `process-payment` cairia em "só reconciliar" sem receber nada; a saída é pagar a linha pendente. O helper documenta isso como intencional (`service-order-receivable.ts:41-43`). | Confirmar com o dono/PO e registrar no `known-failures`; adicionar teste da combinação botão × reconcile. |
| CR-2 | Baixa | `OSHeader.vue` passa `installments: props.installments ?? []`. Array vazio é truthy: se o detalhe ainda não carregou as parcelas, `hasInstallmentPlan` dá false e "Receber" aparece mesmo com plano (o 409 do servidor protege; só UX). | Passar `undefined` até carregar, ou esconder o botão. |
| CR-3 | Baixa | O `OrderCard` infere plano só por `installmentsProgress` (`total > paid`): adiantamento pendente (estornado) conta como plano e o card esconde o botão que o detalhe mostraria (consequência de CR-1). O teste card × detalhe só cobre flag órfã com adiantamento pago. | Cobrir no teste de paridade. |
| CR-4 | Baixa | `index.post.ts:348-351`: `update({appointment_id}).eq('id', ...)` sem `organization_id` e o erro do update é ignorado. Anterior ao conjunto (commit `ed8aeb6`); id vem de registro recém-criado na própria org. | `.eq('organization_id', organizationId)` oportunista. |
| CR-5 | Baixa | Se `reconcileOrderOnCompletion` falhar depois do update de flags (`service-order-reconcile.ts:150-155`), ficam `is_installment=true` e `installment_count` sem comissão nem evento (sem rollback). | Registrar como risco aceito ou mover o update de flags para depois do release. |
| CR-6 | Baixa | Comentário desatualizado em `down-payment.post.ts:15` ("COM-4, D2…" e menções a sinal); `os-history/render.ts:182` mantém o título "Sinal recebido" (inconsistência de terminologia na timeline); em `OSHeader.vue` o comentário "Estornar pagamento exige orders.cancel (D5, V6)" ficará obsoleto com o D6 passo 2. | Atualizar comentários; decidir o rótulo do histórico (já listado em E1 residual). |
| CR-7 | Baixa | `ORDER_STATUSES_THAT_CAN_RECEIVE_A_DOWN_PAYMENT = ['open','in_progress','waiting_for_part']` duplicada em `down-payment.post.ts`, `OSHeader.vue` e `OrderCard.vue`. Já existia, não regrediu. | Centralizar quando conveniente. |

Verificado sem problema pelo reviewer: isolamento de tenant nas queries novas, trava otimista (teste "C" injeta a concorrência de verdade), devedores com linha residual, D4, migration `...113` e rollback, e os testes novos por amostragem (sem falsos positivos óbvios). Observou que os endpoints do D2 ainda exigem `orders.pay` (esperado até o D6 passo 2) e a migration `...113` está inerte.

### H. Pendências de repositório (ver também a seção 11, item de documentação)
- [ ] **Commits:** o código já está commitado fora desta sessão (`69efc16`, `15ec007`, `6517b6e`, `19aa590`). Pendente de commit: `docs/` novos, `docs/testing/known-failures.md`, `docs/engineering/queries/`, `docs/engineering/pending.md`, migrations `111`–`113` e `supabase/rollbacks/`. Conferir se os commits de código contêm tudo do D1–D7 e do front (`git show --stat`), e se o histórico de commits ficou coerente com o plano (D3, D1, D2 e E1 em PRs separados; D4, D5, D7 e D6 depois).
- [ ] Atualizar `docs/product/plano-implementacao-recebimento-os.md` (critérios de pronto que citam E2E agora dependem da fase de E2E; gate de merge das releases 1 e 2 = testes fast) e `docs/testing/e2e-service-orders.md` quando o E2E rodar.
- [ ] `graphify update .` se o grafo for usado nas próximas etapas (não rodado).

---

## 11. Decisão do dono: adiantamento estornado, linha pendente e regra do modo `full` (2026-11-16)

**Status:** decidido; **em implementação** (developer do D7); **sem re-auditoria** ainda. Depois de implementar, rodar financial-auditor e data-integrity-auditor, porque mexe no caminho principal de recebimento.

### 11.1 O cenário

"Estornado" = pagamento cancelado e dinheiro devolvido ao cliente. O sistema **não apaga** a linha do adiantamento/avulso: ela volta para `pending` (ou `partial`, se sobrar parte) e passa a ser valor a receber (`service-order-receipt-reversal.ts:126-148`). `payment.delete.ts`, ao contrário, apaga as linhas e zera as flags.

Exemplo: OS de R$ 1.000 em modo `full`. (1) Adiantamento de R$ 1.000 pago. (2) Estornado: a linha de R$ 1.000 fica `pending`, R$ 0 em caixa. (3) OS concluída. Hoje o `process-payment` soma a linha pendente como "já recebida", calcula saldo zero, **só reconcilia** e, no `full`, **libera 100% da comissão sem dinheiro recebido**. O D7 já evita isso na conclusão (conta só linhas pagas); o `process-payment` manual e o helper do front ainda não.

### 11.2 Regras aprovadas

1. **Invariante:** a soma das linhas ativas (pagas + pendentes, incluindo o plano) **nunca excede o total da OS**.
2. **O plano desconta a linha pendente:** `plano = total − Σ(down_payment + extra de qualquer status)`. A linha pendente permanece na OS como valor a pagar (via pagamento de parcela); **nada é apagado automaticamente**. O cálculo de saldo do `process-payment` e do helper/modal do front (alocado, qualquer status) **permanece como está**.
3. **Defeito a corrigir:** quando o valor **alocado** cobre o total mas o **pago** não (ex.: linha pendente = total, saldo de plano 0), o ramo "só reconciliar" do `process-payment` **não pode reconciliar, liberar comissão nem gravar flags**. Resposta (409) com a mensagem: **"O valor total já está lançado em uma linha pendente. Receba a linha pendente para concluir o pagamento."**
4. **Botão "Receber":** não é oferecido nesse estado, no detalhe nem no card (alocado ≥ total ⇒ sem "Receber"; o card usa `installments_progress` total > paid). Card e detalhe devem concordar (teste de paridade).
5. **Reconciliação** (manual ou na conclusão) só quando as linhas **pagas** cobrirem o total (regra do D7).
6. **Comissão:**
   - **`full`:** libera a comissão **total** na **criação do plano** (`process-payment` criando linhas `installment`) ou na **conclusão com saldo zero pago** (D7), isto é, quando existe linha `installment` ativa **ou** as linhas pagas cobrem o total. **Adiantamento e avulso pagos antes do plano NÃO geram nenhuma comissão em `full`** (decisão do dono, confirmada em 2026-11-16: "nenhuma comissão até o plano"; pagamento adiantado só gera comissão proporcional no modo `proportional`).
   - **`proportional`:** libera conforme o que é pago.
7. O teto do D2 (`total − max(recebido, alocado)`) continua valendo.

### 11.3 Efeitos práticos e testes que mudam

- Quem estornou um adiantamento e quer cobrar de novo precisa **pagar a linha pendente** ou **excluí-la** (motivo obrigatório; permissão `financial.delete`) para o plano cobrir o total. Um atalho para isso fica para o E2/E3.
- Hoje o **avulso em modo `full` libera 100%** da comissão (testes KF-28e e "avulso com modo full" em `service-order-payments.test.ts`, bloco D2 complemento, e cenários `SYN-*` em `commission-mode-sync.test.ts`). Esses testes fixam a regra antiga e serão **ajustados** (mudança de regra aprovada, não enfraquecimento); cada ajuste deve vir explicado no relatório do developer.
- Cenários de teste exigidos: OS 1000 com adiantamento 1000 pago, estornado, concluída e "Receber" → bloqueado com a mensagem, sem comissão nos dois modos; adiantamento 400 pago + 600 pendente → sem plano (alocado = total), mensagem; adiantamento 300 pendente + total 1000 → plano de 700, soma 1000, linha de 300 continua pagável; pagar a linha de 300 libera a proporção em `proportional`; plano criado em `full` libera 100%; conclusão com saldo zero pago em `full` libera 100%.

### 11.4 Perguntas sobre editar ou excluir a linha estornada (verificado no código)

- **Excluir** (`installments/[installmentId].delete.ts`): exige `financial.delete` e motivo obrigatório; vale para qualquer status e tipo de linha; soft delete e recálculo do status; só devolve 409 se houver transação paga vinculada **e** comissão já paga (no estorno a transação foi cancelada).
- **Editar** (`installments/[installmentId].patch.ts`): exige `orders.update`; **só** parcela `pending`; altera `due_date` e `amount` (> 0). A API aceita a linha estornada, mas **sem comparar com o total da OS** (KF-76, aberto). Não foi verificado se a tela expõe o botão de editar nessa linha (o `OSInstallmentsCard.vue` mostra o excluir via `canDeleteInstallment`).
- **Decisão em aberto, pequena:** proibir a edição do valor das linhas `down_payment`/`extra` (deixando só excluir e pagar) para fechar o KF-76 nesses tipos de linha.

### 11.5 Pendências de documentação

- [ ] Registrar em `docs/testing/known-failures.md` (KF-24/KF-27/KF-28) a regra do `full` e a divergência corrigida.
- [ ] Atualizar `docs/product/plano-implementacao-recebimento-os.md` (seção 5.1) com a regra desta seção, para o D6 e o E3 considerarem; o E3 deve oferecer "pagar a linha pendente" e "excluir a linha pendente" de forma direta.

### 11.6 Resultado dos gates da 1ª rodada (seção 11) e decisão final sobre o `full`

**Decisão do dono (2026-11-16):** no modo `full`, adiantamento/avulso antes do plano **não geram nenhuma comissão** (a 1ª rodada implementou "proporcional ao pago", que gerava, por exemplo, 30 de 100 com 300 pagos). Ajuste em implementação: em `full`, `receivedRatio` = 1 se existe linha `installment` ativa **ou** as linhas pagas cobrem o total (≥ total − 0,01); caso contrário 0. Isso também elimina o parâmetro `fullRelease` (DI-11-01).

**Confirmado pelo financial-auditor (aprovado com ressalvas):** soma das linhas ≤ total (plano = total − alocado, centavos); 100% em `full` só em criação do plano, `reconcilePaidOrder` e linha `installment` ativa; o cenário do dono (OS 1000, adiantamento 1000 estornado, concluir, Receber) devolve 409 antes de qualquer gravação, nos dois modos; os ajustes de teste são mudança de regra, não enfraquecimento; "regenerar pagamentos" (`payment.delete.ts`) apaga as comissões e recria o 100% ao refazer o plano.

**Achados dos gates:**

| ID | Prioridade | Achado | Estado |
|---|---|---|---|
| DI-11-01 | Alta | `fullRelease: true` em `reconcilePaidOrder` não muda nada no caso normal e libera 100% numa corrida (estorno entre a checagem e a liberação; o ramo de reconciliação não tem trava). | **Em correção** (regra `hasPlan || pago ≥ total`, sem `fullRelease`). |
| DI-11-02 | Alta (decisão do dono) | **Redução retroativa:** OS em `full`, sem linha `installment`, que já receberam 100% pela regra antiga têm a comissão **pendente reduzida** (agora a zero) no próximo evento automático (avulso, pagar linha, editar a OS, excluir linha, estorno). Vale também ao excluir a última linha `installment` de um plano criado em `full`. | **Em correção**: chamadas que só aumentam não reduzem pendentes em `full` sem plano; estorno e exclusão podem reduzir. **Pendente:** rodar o inventário `docs/engineering/queries/d11-full-sem-plano-comissao-acima-do-pago.sql` (leitura) antes do deploy e o dono decidir sobre a redução retroativa. |
| DI-11-03 | Média | Card × detalhe divergem: o detalhe trata como plano qualquer linha `installment`; o card só as pendentes (`plan_pending`). Caso: avulso 300 + plano 700 pago, avulso estornado (pendente/parcial) ou plano pago com total aumentado: card mostra "Receber", servidor devolve 409 "já tem plano". Ramo `!inst.kind` é código morto (`kind` é NOT NULL DEFAULT 'installment'). | **Em correção** (`plan_count` de qualquer status em `index.get.ts`). |
| DI-11-04 | Alta (já existia) | Relatório de devedores **conta em dobro**: adiantamento pago antes da conclusão e estornado, com `is_installment=false`, soma o `total_amount` da OS e a linha pendente (2000 em OS de 1000). Com adiantamento pago sem plano, a OS entra pelo total sem descontar o recebido. | **Em correção** (descontar as linhas ativas sempre). |
| DI-11-05 | Média | **KF-76 / edição da linha estornada** (`[installmentId].patch.ts:44-60`): aumentar o valor passa o alocado do total (e o `process-payment` responde com mensagem enganosa "adiantamento... é maior"); diminuir perdoa parte do adiantamento sem registro; o PATCH não mexe em `updated_at` da OS (a trava do D2 não o enfileira). | **Aberto — decisão do dono**: proibir editar o valor de linhas `down_payment`/`extra` (recomendado pelos dois auditores) ou aplicar teto no PATCH. |
| DI-11-06 | Média (já existia) | **Plano parcial** quando o laço de `process-payment` falha no meio (`:272-278`): o `catch` só desfaz a flag; linhas `installment` e transações pagas ficam, a nova tentativa recebe 409 "já tem plano", `full` libera 100% com plano que não cobre o total, devedores conta em dobro. | **Aberto**: soft delete das linhas/transações criadas na chamada, ou RPC transacional (Release 2 em diante). |
| DI-11-07 | Baixa | (a) `payment_status` usa transações pagas; a comissão usa linhas `paid` (linha `partial` conta 0: subliberação conservadora, KF-24). (b) `index.get.ts:59` busca as linhas da organização sem paginação: `allocated` pode truncar e o card mostrar "Receber" (o servidor bloqueia; só UX; devedores usa `fetchAllOrganizationRows`). (c) `total_amount`=0 sem linhas reconcilia e libera comissão numa OS de R$ 0 (só por chamada direta à API). (d) Excluir a linha estornada com outras linhas deixa `is_installment=true` (só trava otimista; documentado). (e) Mensagem do 409 diz "linha pendente" também para `partial`. | (e) em correção; (a)–(d) abertos. |

**Testes de regressão pedidos pelos auditores (ainda faltam):** corrida estorno × reconciliação em `full`; OS legada `full` com 100% pendente e recebido 30% + avulso (a comissão pendente não diminui); paridade card × detalhe com `[extra 300 pending, inst 700 paid]` gerando o progresso pela mesma agregação do `index.get.ts`; devedores com adiantamento 1000 estornado e `is_installment=false` → deve 1000; PATCH acima do total → 409 (depois da decisão); falha no 2º insert do laço → nenhuma linha/transação persistida; excluir a última linha `installment` em `full`; atualizar o espelho `serverStateError` com a regra do 409 de linha pendente.

**Decisões do dono ainda em aberto:** (1) KF-76/DI-11-05: proibir editar o valor de `down_payment`/`extra` ou aplicar teto no PATCH; (2) DI-11-02: aceitar a redução retroativa depois de ver o inventário; (3) DI-11-06: quando entra a correção do plano parcial / RPC.

**Também pendente:** `docs/product/plano-implementacao-recebimento-os.md` §5.1 ainda não registra a seção 11 (verificado pelos gates como não feito).