# Comissões PR-0: relatório de verificação (Fase V)

- Data: 2026-11-15. Somente leitura de código e testes de caracterização. Nenhum código de produção, schema ou dado alterado.
- Legenda: **[V]** verificado no código/teste com arquivo:linha; **[H]** hipótese; **[I]** inferência.
- Plano: `docs/engineering/comissoes-plano-implementacao.md`.

## Testes e helpers entregues

- `tests/support/fake-supabase.ts`: `failNext(table, msg, { op, skip })` (falha por etapa/operação, n-ésima chamada; sem opts o comportamento antigo é mantido); `update/delete(values, { count })` e `FakeWrite.affected` (linhas afetadas).
- `tests/support/concurrency.ts` (novo): `concurrently(...)` e `writeOrder(fake, tables?)`.
- `tests/fast/commissions/pr0-characterization.test.ts` (novo, 32 testes, CHAR-01..CHAR-60). Reaproveita os existentes (C37/C38/C42, OSH-122/125, KF-40/44, C27-C34) sem duplicar.
- **O fake JÁ reproduz concorrência** [V]: `Promise.all` de dois handlers intercala nos `await` (CHAR-04, CHAR-17, CHAR-21, CHAR-42 provam dupla despesa/débito/duplicação). Não foi preciso o project `db`.
- Limite do fake [V]: `range(from,to)` ignora o offset (`fake-supabase.ts`, `range`), então paginação real (>1000 linhas) não é testável nele.

## (a) P1-8 detalhe da comissão em OS multi-item
- [V] `server/api/reports/commissions/[id].get.ts:229-264`: o `breakdown` só inclui itens com comissão **do funcionário do registro** (`matchedCommission` por `employee_id`, linha 233-236); itens sem comissão dele são omitidos. Não lista "todos os itens da OS".
- [V] `isCurrentRecord` (linha 260) compara nome do item e valor (tolerância 0,01), não id; item_name gravado na geração é `#número` (service-order-commissions.ts:476), nome genérico por OS, não por item. Em multi-item com valores iguais pode marcar mais de um item [I].
- [V] `relatedCommissions` (linhas 181-188) lê `employee_financial_records` da OS **sem filtro `deleted_at`**.
- Não foi escrito teste de API do detalhe (fora do que coube). Veredito: **não fechar P1-8 como atendido**; o desenho atual não corresponde a "lista completa + soma bate". Depende de decisão do PO sobre o que "completo" significa [H].

## (b) P2-9 / Q16: regra usada gravada (snapshot)
- [V] O motor novo grava `commission_plan_id/rule_id/rule_version_id/rule_name/amount_snapshot` (`service-order-commissions.ts:472-488`), só quando **uma única regra** contribuiu (`:202,:222-225`); com várias regras ficam `null` (plano só se único, `:221`). Testes CHAR-43 e CHAR-44.
- [V] Correção ao plano: as colunas de regra/plano vêm da migration **20240101000085** (citada no próprio código, `:479`); a 054 cria os campos de snapshot legado (tipo, percentual, base, item_name, item_amount, item_cost).
- [V] Fallback: se as colunas não existirem (`isMissingCommissionSnapshotColumn`, `:108,:496`) insere sem snapshot.
- Sem preenchimento retroativo (confirmado: não há código para isso).

## (c) P2-11 estabilidade da ordem em fetchAllOrganizationRows
- [V] `server/utils/supabase-pagination.ts:64-68`: `order` por **uma coluna**, sem desempate; `range` por offset.
- [V] Relatório de comissões: `employee_financial_records` ordena só por `reference_date` (`commissions.get.ts:72`; idem `export-commissions.post.ts:77`, `employee-commission-report.ts:183`, `employee-report.ts:148`); `service_orders` só por `created_at`; `employees` sem order (`commissions.get.ts:80-84`).
- [H] Com mais de 1000 linhas e empates de data o Postgres pode repetir/omitir linhas entre páginas. Não verificável no fake (comparador estável e `range` sem offset). CHAR-60 fixa o estado atual (uma coluna). Achado aberto; correção trivial (`id` como segundo order) fora do escopo da PR-0.
- [V] `commissions.get.ts:68-73` lê `employee_financial_records` **sem `deleted_at is null`** (liga com P1-7 bônus soft-deletado).

## (d) P2-2 precedência atual do override
- [V] `resolveEffectiveCommissionRules` (`employee-commission-engine.ts:467-483`) põe regras do override antes das padrão; `getApplicableCommissionRule` (`:116-125`) escolhe a primeira regra **específica de categoria em toda a lista** e só depois a primeira `is_default`.
- [V] Resultado (CHAR-50/51): override com regra da mesma categoria vence; **override só com catch-all PERDE para regra específica da categoria no plano padrão**. Isso contradiz o comentário `:454-461` (que diz que o catch-all do override vence). PR-13 não é "só teste": há comportamento a decidir/corrigir. Produção tem 0 OS com override [PO].

## (e) US-08 auditoria: o que já existe e o que falta
- [V] Camada 1: `server/plugins/audit-log.ts:92-139` + `utils/audit/build.ts:28-57` gravam toda escrita POST/PUT/PATCH/DELETE em `/api/**` com usuário, rota, ação derivada, corpo sanitizado (`build.ts:132-208`); GET de detalhe (`config.ts` DETAIL_GET_ROUTES, inclui `/api/reports/commissions/:p`); lote tem ação `commission.pay_bulk` (`config.ts:69`).
- [V] Camada 2: `recordAudit` (`utils/audit/record.ts:47-69`) anexa antes/depois. Chamada em: pay individual (before/after status, conta, saldo, `pay.post.ts:161`), pay lote (só contadores e ids/status por item, `pay-commissions-bulk.post.ts:253`), DELETE da comissão (`before` = linha inteira, `[id].delete.ts:53`), cancel, generate-commissions, planos, bônus, OS (index.post.ts:224,255).
- [V] Falta: (1) recálculo/liberação automática (`releaseServiceOrderCommissions` não chama `recordAudit` por registro; só o handler de generate-commissions registra diff); (2) edição de comissão (não há endpoint de edição de registro); (3) lote: sem valores antes/depois por registro; (4) pay individual de bônus/outros usa o mesmo handler, ok; (5) criação de comissão na liberação automática (disparada por process-payment) depende de o handler chamar `recordAudit` [H, não conferido].
- [H] Em produção só aparecem `/api/users/*` (35 linhas, [PO]); o código acima contradiz isso. Causa não verificável sem produção (plugin desativado? migração da tabela?). PR-14 é menor que o previsto: o gancho existe; falta cobrir recálculo/liberação e antes/depois do lote.

## (f) US-17 bônus no lote
- [V] Bônus usa o mesmo loop do lote (`pay-commissions-bulk.post.ts:96-226`): só pula `record_type === 'adiantamento'` (`:113`), sem filtro de tipo elegível.
- **[V] Achado que altera o plano**: o CHECK da tabela permite `salary, commission, advance, bonus, discount` (`20240101000020...sql:70`; nenhuma migration posterior o altera). O literal `'adiantamento'` **nunca ocorre**: registros `advance` (e `salary`, `discount`) são pagos pelo lote hoje (CHAR-11). O teste existente C42 usa `adiantamento` no seed e por isso não vê o defeito.
- [V] Bônus segue as mesmas regras (e os mesmos defeitos) do lote: despesa "Salários", extrato, saldo; sem reserva condicional, sem idempotência concorrente, erros de insert/saldo/extrato ignorados (CHAR-12/13/14/17), rollback por saldo absoluto (CHAR-15/16). Individual (`pay.post.ts`) também aceita qualquer `record_type`.
- Pré-condição da US-17: elegibilidade deve usar `commission` e `bonus` pelos valores reais do CHECK; `advance`, `salary`, `discount` como não elegíveis. Q-J: corrigir dentro da PR-2.

## (g) Exclusão em lote e criação de notificações
- [V] **Não existe endpoint de exclusão em lote.** A tela dispara `Promise.all` de `DELETE /api/reports/commissions/:id` (`app/pages/app/reports/commissions.vue:359-373`; CHAR-22). Falha de um item faz o `catch` genérico "Erro ao excluir comissões" sem listar quais foram excluídas. A US-01 (único motivo) e a US-15 exigem **novo endpoint de lote** (contrato a definir na PR-2/PR-4).
- [V] Notificações: `server/api/notifications/` só tem `index.get`, `read.post`, `read-all.post`; não há utilitário de criação (`grep from('notifications')` só acha leitura/atualização). A tabela (`20240101000046`) tem `user_id` varchar, `organization_id`, `type` CHECK `('system','user')`, `body`, `link_path`, `channels`, `category`, `source`, `sender_*`, `read_at`; INSERT só por service_role (sem policy de insert). PR-10 precisa criar o utilitário; **M-4 não é necessária** (tem `link_path`, `category`, `source`).

## (h) Q-G forma de pagamento e escolha da conta
- [V] O pagamento de comissão **não tem forma de pagamento**: `pay.post.ts` lê só `bankAccountId` e `paymentDate` (`:53-54`); o lote só `contaBancariaId`, `dataPagamento`, `dateStrategy` (`:69-72`).
- [V] Escolha da conta hoje: individual sem `bankAccountId` usa a **primeira conta ativa** (`pay.post.ts:67-78`, sem ordem definida no `limit(1)`); a tela de pagamento individual não envia conta (`commissions.vue:305,319`; `OSCommissionsCard.vue:53` e `bonuses/[id].vue:225` idem); o modal do lote seleciona `accounts[0]` por padrão (`CommissionsBulkPayModal.vue:36-37`).
- [V] `bank_accounts.preferred_payment_method` existe com CHECK `pix, cash, credit_card, debit_card, check, transfer, bank_slip` (`20240101000005...sql:24-27`); usado hoje em PaymentModal/ExtraPaymentModal/DownPaymentModal de OS; `FormModal.vue:32` é texto livre. Como não há forma escolhida no pagamento de comissão, a interpretação "a forma escolhida seleciona a conta" não se aplica; só vale "sugerir a conta cuja preferencial combina" com um critério a definir (ex.: forma `transfer`/`pix`) [H]. Pendência para o arquiteto/PO.

## (i) Tratamento de "já paga" (400) no front
- [V] Pagamento individual no relatório: `catch {}` sem ler status, toast genérico "Erro ao pagar comissão" (`commissions.vue:309-311,325-327`). Lote: `catch {}` genérico "Erro ao pagar comissões" (`:279-281`); o resultado por item (`results[].status`) **não é lido**, e o toast de sucesso aparece mesmo com falhas.
- [V] `OSCommissionsCard.vue:61-66` lê `data.statusMessage`; `bonuses/[id].vue:228-231` lê `data.statusMessage || statusMessage` (mostram a mensagem do servidor, hoje "Comissão já está marcada como paga").
- Conclusão: mudar para 409 **não quebra** nada (nenhum front compara 400), mas Q-K exige trabalho novo em `commissions.vue` (ler `statusCode === 409` e mensagem amigável) e no tratamento dos itens "já paga" do lote. No lote o "já pago" hoje é `skipped` com 200 (CHAR-18), não 400.

## Resumo das caracterizações (todas verdes)
Pagamento individual: ordem despesa, saldo, extrato, status (CHAR-01); update de status sem `status=pending` (02); saldo sem `organization_id` (03); concorrência dupla (04); falha por etapa restaura (05); rollback absoluto perde débito concorrente (06); falha do desfazer engolida (07); já paga = 400 (08). Lote: update sem org/status (10); elegibilidade (11); erros de insert/saldo/extrato ignorados (12-14); falha isola item (15); desfazer engolido (16); concorrência paga 2x (17); skipped (18). Exclusão: hard delete de paga deixa órfãos (20); DELETE concorrente 200/200 (21); sem endpoint de lote (22). Cancelar OS apaga comissão paga e estorna (30). Recálculo: delete antes de insert (40); falha de insert perde pendente (41); liberações simultâneas duplicam (42); snapshot (43/44). Override (50/51). Paginação (60).

## Execução (pnpm test = vitest project fast)
- `vitest run --project fast tests/fast/commissions/pr0-characterization.test.ts`: 1 arquivo, 32 passed.
- Conjunto de comissões + financial + os-history + audit + reports (36 arquivos): 1020 passed, 12 expected fail (`it.fails`), 5 todo, 0 failed.
- Suíte `fast` completa (após a extensão do fake): 103 arquivos, 2881 passed, 108 expected fail, 69 todo, 0 failed.
- Não rodados: `db`, E2E (decisão do usuário).

## Não coberto nesta PR-0 (pendente)
- Teste de API do detalhe multi-item (item a), por foco no que muda o plano; o relatório acima baseia-se em leitura.
- Caracterização de DELETE de OS com comissão paga, relatório `commissions.get` (soft-deletado) e isolamento por org do lote com `fake.writes` (parcialmente em CHAR-03/10).
