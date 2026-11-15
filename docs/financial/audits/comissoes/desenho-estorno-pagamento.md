# Comissões: revisão de desenho do pagamento e do estorno (US-01, US-02, US-03)

Data: 2026-11-15. Autor: financial-auditor. Tipo: revisão de desenho, somente leitura de código e docs. Nada foi alterado em código, testes, schema ou dados; produção não foi acessada.

Legenda: **[V]** verificado no código ou migration (arquivo:linha); **[H]** hipótese a confirmar; **[I]** não verificado por limite de tempo/escopo.

Fontes: `docs/product/comissoes-priorizacao.md` (US-01 a US-03, P0-1 a P0-3), `docs/engineering/comissoes-plano-implementacao.md` (4.1 a 4.3, 5, 7.1), `docs/testing/comissoes-cenarios-pr1-pr2.md` (não relido em detalhe: [I] quanto ao alinhamento cenário a cenário).

---

## 0. Achados que mudam o plano (resumo)

| # | Achado | Evidência | Impacto no plano |
|---|---|---|---|
| A-1 | As colunas de auditoria de exclusão **já existem** em `employee_financial_records`: `deleted_at timestamptz`, `deleted_by varchar(200)`, `deletion_reason text`, `deletion_source varchar(100)` | [V] `supabase/migrations/20240101000020_create_employee_financial_records.sql:42-43`; `20240101000084_add_deletion_audit_to_employee_financial_records.sql:12-14`; já usadas em `server/api/bonuses/[id]/financial-records/[recordId].delete.ts:107-117` | **M-1 provavelmente desnecessária.** Motivo, ator e data cabem nas colunas existentes. Ver seção 5 (proposta Q-D) |
| A-2 | Após a US-01, o registro pago excluído fica com `status='paid'` e `deleted_at` preenchido (sem novo status, por decisão). Os bloqueios "existe comissão paga" **não filtram `deleted_at`** | [V] `server/api/service-orders/[id]/payment.delete.ts:48-54`; `server/api/service-orders/[id]/installments/[installmentId].delete.ts:~108-115`; `server/utils/service-order-receipt-reversal.ts:~72-79`. [I] `cancel.post.ts` e `[id].delete.ts` da OS | Sem `.is('deleted_at', null)` nesses bloqueios, o fluxo da US-11 ("estorna pelo P0-1 e depois cancela a OS") recebe **409 para sempre**. Incluir o filtro na PR-4 |
| A-3 | O relatório de comissões lê a tabela sem `deleted_at is null` | [V] por doc: plano 7.1 item 11 (`commissions.get.ts`). [I] `export-commissions.post.ts` e `server/utils/service-order-commissions.ts` (6 leituras, 3 menções a `deleted_at`, não verificado uma a uma) | Hoje a exclusão é física e o problema não aparece. Com soft delete, o pago excluído reaparece no relatório e soma com o regerado. **A correção do P1-6/PR-7 nesses leitores tem de entrar antes ou junto da PR-4** |
| A-4 | O próprio débito de saldo é leitura-escrita absoluta, não só o rollback | [V] `pay.post.ts:81-82,116-119` (saldo lido nas linhas 59-77, antes da despesa); `pay-commissions-bulk.post.ts:137-142,162` | Existe alternativa **sem RPC e sem migration**: update condicional `.eq('current_balance', saldoLido)` com conferência de 1 linha e nova tentativa curta. Reduz o risco aceito na seção 3. Proposta, decisão do usuário |
| A-5 | Há rotas que movimentam dinheiro de registro de funcionário fora do plano | Ver seção 4 | Incluir no escopo ou registrar como risco aceito |

---

## 1. Pagamento (individual e lote): ordem, rollback e ponto de falha

### 1.1 Estado atual [V]

Individual `server/api/reports/commissions/[id]/pay.post.ts`:
- Leitura e checagem `status === 'paid'` (41-50), sem reserva: check-then-act.
- Saldo lido uma vez na seleção da conta (59-77); `nextBalance = previousBalance - amount` (81-82).
- Ordem: despesa (93-114) → saldo absoluto (116-122) → extrato (124-143) → status `paid` sem `.eq('status','pending')` (145-159).
- Rollback: apaga o extrato (187), **regrava `previousBalance`** (190-192), soft delete da despesa (195-205); todos os erros engolidos.
- `softDeleteFinancialTransaction` não lança erro, só devolve `{ error }`, e não filtra `deleted_at is null` (`server/utils/financial-transaction-deletion.ts:48-57`); os chamadores no rollback não leem o retorno.

Lote `server/api/financial/pay-commissions-bulk.post.ts`:
- Filtro de tipo só exclui `'adiantamento'` (113), valor inexistente no CHECK (`..._020...sql:69-70`).
- Insert da despesa (144-160), update de saldo (162) e insert do extrato (165-179) **sem leitura de `error`**: falha silenciosa (P0-3).
- Update de saldo (162) e de status (182-187) **sem `organization_id`**; status sem `.eq('status','pending')`.
- Rollback regrava `saldoAnterior` absoluto (209); catches vazios (205-222).

### 1.2 Ordem proposta (por registro; o lote aplica o mesmo por item)

| Passo | Operação | Falha neste passo: o que desfazer |
|---|---|---|
| P0 | Validações sem escrita: registro existe na org e `deleted_at is null`; `record_type` em lista de permitidos (`commission`, `bonus`) no lote; conta válida na org; `amount > 0` [H: hoje não há checagem de valor positivo] | Nada a desfazer; 404/400 (lote: item em falhas) |
| P1 | **Reserva**: `update employee_financial_records set status='paid', payment_date, updated_by where id, organization_id, deleted_at is null, status='pending'` com `.select('id')`; exigir exatamente 1 linha | 0 linhas: individual **409** "já paga"; lote: falha com motivo "já paga". Nada a desfazer |
| P2 | Insert da despesa (`status='paid'`, `employee_financial_record_id`, org) com leitura de `error` | Desfazer P1: `update set status='pending', payment_date=null where id, org, status='paid', financial_transaction_id is null` |
| P3 | Débito do saldo **pelo delta**: reler `current_balance` imediatamente antes; gravar `lido - amount` com `.eq('id').eq('organization_id')`. Recomendado (A-4): `.eq('current_balance', lido)` + conferir 1 linha + até N tentativas | Soft delete da despesa (P2) conferindo `error`; desfazer P1 |
| P4 | Insert do extrato com `previous_balance = lido` e `balance_after = lido - amount` **efetivamente aplicados em P3** | Crédito de `amount` no saldo pelo delta (reler e somar; não regravar `previousBalance`); soft delete da despesa; desfazer P1 |
| P5 | Vincular `financial_transaction_id` no registro (`where id, org, status='paid'`), 1 linha | Apagar o extrato criado em P4 (linha própria desta requisição, ainda não consolidada); crédito pelo delta; soft delete da despesa; desfazer P1 |
| P6 | Auditoria e evento `commission.paid` (não bloqueantes, como hoje: `pay.post.ts:161-181`) | Não desfaz o pagamento |

Observações:
- P5 é crítico: sem o vínculo, a US-01 tratará o registro como "órfão" e não estornará. Por isso P5 está no caminho que exige rollback. Alternativa equivalente: gravar o vínculo no próprio P1 não é possível (a despesa ainda não existe).
- Rollback sempre na ordem inversa e **pelo valor movido**, nunca por valor absoluto. O helper `revertStatementOnAccount` (`server/utils/bank-balance.ts:29-53`) já faz delta, mas não confere `error` do update e retorna em silêncio se a conta não for encontrada (36, 44): para uso em rollback, o resultado tem de ser conferido.
- **Falha do próprio desfazer** (US-03): o item vira **falha crítica**; log de servidor com `record_id`, `financial_transaction_id`, `bank_account_id`, `amount` e o passo que falhou; sem nova tentativa automática. No individual, a resposta 500 deve carregar o mesmo indicador [H: contrato a definir pelo arquiteto].
- Apagar a linha de extrato criada pela própria requisição no rollback (como hoje, `pay.post.ts:187`) preserva o invariante I10 (soma com sinal do extrato = variação do saldo, `tests/fast/financial/financial-payments.test.ts:123-125`). A regra "não apagar extrato" da US-01 vale para linhas de pagamentos concluídos, não para o rollback da mesma requisição. **Confirmar com o usuário** [H].
- Lote: a reserva por item (P1) já resolve a corrida "duas abas"; cada item segue P0-P6 isoladamente e falha só ele (US-03).

---

## 2. Estorno da exclusão de registro pago (US-01), sem transação/RPC

### 2.1 Estado atual [V]

- `DELETE /api/reports/commissions/:id` faz **delete físico** (`server/api/reports/commissions/[id].delete.ts:31-35`), sem motivo, sem estorno e lendo o registro sem `deleted_at` (22-27).
- FK `financial_transactions.employee_financial_record_id ... ON DELETE SET NULL` (`..._021_create_financial_transactions.sql:71-74`): o delete físico deixa a despesa ativa e solta. Isso explica as 16 despesas órfãs citadas no P0-1 [H: causa provável, consistente com o código].
- Padrões existentes de reversão **apagam a linha do extrato** e revertem o saldo por delta: bônus (`server/api/bonuses/[id]/financial-records/[recordId].delete.ts:85-94`), recebimento de OS (`server/utils/service-order-receipt-reversal.ts:89-101`), parcela (`installments/[installmentId].delete.ts:~127-134`). **Não existe no código** linha de estorno com valor inverso: a US-01 cria o primeiro padrão.
- CHECK do extrato: `transaction_type IN ('income','expense','transfer_in','transfer_out')` (`..._022_create_bank_account_statements.sql:64-65`). Não há tipo "estorno" e não há coluna de vínculo com a linha original.
- [V] Nenhum endpoint, view ou função do repositório lê `bank_account_statements` além dos escritores (busca em `server/`, `app/`, `supabase/migrations`). O impacto da nova linha em relatórios de caixa é baixo; o consumidor conhecido é o teste I10.

### 2.2 Forma da linha de estorno (proposta)

- `transaction_type = 'income'`, `amount` **positivo** igual ao efeito da linha original (`statementBalanceDelta`, `bank-balance.ts:15-23`), `financial_transaction_id` = id da despesa original, `transaction_date` = data do estorno, `description = 'Estorno: ' + descrição original`, `notes` com id do registro e motivo, `previous_balance`/`balance_after` efetivamente aplicados.
- Não usar `amount` negativo com tipo `expense`: passa no I10 (`signed` multiplica por -1), mas somas de despesa por tipo ficariam negativas [H].
- Linha original preservada.

### 2.3 Ordem proposta

| Passo | Operação | Falha neste passo: o que desfazer |
|---|---|---|
| E0 | Permissão `financial.delete` (atual, `[id].delete.ts:15`); ler registro por `id`, org e `deleted_at is null` (404 se outra org) | Nada |
| E1 | Se `status='pending'`: comportamento atual (Q-C). Se `paid`: exigir motivo não vazio, senão **400** sem escrita | Nada |
| E2 | **Reivindicação (porta de concorrência)**: `update set deleted_at=now(), deleted_by=ator, deletion_reason=motivo, deletion_source='employee_financial_records.paid_reversal.in_progress' where id, org, deleted_at is null` + `.select('id')`; exigir 1 linha | 0 linhas: 409 (outro DELETE ou já excluído). Resolve o cenário "dois DELETE estornam uma vez" sem migration e já tira o registro de pagamento e telas |
| E3 | Localizar despesa: `financial_transactions where id = registro.financial_transaction_id, org, deleted_at is null`. Se ausente (vínculo nulo ou despesa não encontrada): **órfã** → ir para E7 com `deletion_source='employee_financial_records.paid_delete_no_expense'`, sem mexer em saldo | Falha de leitura: desfazer E2 (`deleted_at=null, deleted_by=null, deletion_reason=null, deletion_source=null where id, deletion_source='...in_progress'`) |
| E4 | Ler as linhas de extrato da despesa (org). Para idempotência, se já existir linha `income` com o mesmo `financial_transaction_id` e prefixo "Estorno", não estornar de novo | Desfazer E2 |
| E5 | Crédito no saldo **pelo delta** de cada linha original (reler e somar; CAS recomendado, A-4), conferindo `error` e 1 linha | Desfazer E2 |
| E6 | Inserir a(s) linha(s) de estorno (2.2) com os saldos aplicados em E5 | Débito pelo mesmo delta (desfaz E5); desfazer E2 |
| E7 | Soft delete da despesa com o motivo do usuário e uma origem própria (ex.: nova constante `EMPLOYEE_FINANCIAL_RECORD_PAID_REVERSAL`, ou a existente `EMPLOYEE_FINANCIAL_RECORD_DELETE`, `financial-transaction-deletion.ts:18`), **conferindo o `error` devolvido** e filtrando `deleted_at is null` | Apagar a linha de estorno de E6 (é da própria requisição); débito pelo delta; desfazer E2 |
| E8 | Finalizar o registro: `deletion_source='employee_financial_records.paid_reversal'` (ou `...paid_delete_no_expense`) `where id, deletion_source='...in_progress'` | Dinheiro já estornado e registro já oculto: **não desfazer**. Reportar falha crítica com log; marcador "in_progress" fica pesquisável |
| E9 | Evento `commission.removed` com `was_paid: true` e motivo; `recordAudit` (não bloqueantes) | Não desfaz |

Falha do desfazer em qualquer passo: falha crítica com log (`record_id`, despesa, conta, valor, passo), sem nova tentativa automática, igual à US-03. O marcador `deletion_source='...in_progress'` permite achar resíduos com consulta somente leitura.

Lote (um motivo para todos): aplicar E0-E9 por item, isolando falhas; endpoint novo (plano 7.1 item 4).

### 2.4 Pontos a decidir pelo usuário

- **Despesa soft-deletada com extrato ativo**: se a despesa foi excluída antes pela tela Financeiro (`server/api/financial/[id].delete.ts:64-71`, só soft delete, sem reverter saldo/extrato), o registro aponta para despesa excluída e o débito continua no extrato. Pela regra "órfã" da US-01 o saldo não é estornado, embora o débito exista. Usar o próprio `financial_transaction_id` (mesmo critério, não "outro critério") para achar o extrato ativo e estornar? **Decisão do usuário.**
- O bônus tem rota própria de exclusão com padrão diferente (2.1). A US-01 "vale para todo record_type": unificar as duas rotas no novo desenho ou documentar a divergência.

---

## 3. Riscos remanescentes aceitos e como documentar

| Risco | Situação | Mitigação possível sem RPC |
|---|---|---|
| R-1 Lost update de saldo entre registros diferentes (ou entre qualquer escritor de `bank_accounts.current_balance`: pagamento, lote, `pay-entries-bulk`, recebimentos de OS) | [V] todos fazem leitura-escrita no app (ex.: `pay-entries-bulk.post.ts:105-127`, `bank-balance.ts:38-52`). Reserva e delta não resolvem | CAS em `current_balance` (A-4). Sem CAS, o risco é aceito e o extrato fica como fonte de reconciliação |
| R-2 Queda do processo entre passos (sem transação) | Nenhum rollback roda | Marcadores pesquisáveis: registro `paid` com `financial_transaction_id is null` (pagamento interrompido entre P1 e P5); `deletion_source like '%.in_progress'` (estorno interrompido) |
| R-3 Falha do desfazer | Reportada como crítica, sem retry | Consulta de conferência pelo financeiro |
| R-4 Duplicidade na geração (P1-4 adiado) | Fora deste desenho | Já aceito no documento (D-04) |

Documentar em: `docs/engineering/pending.md` (FIN-x, um item por risco com a consulta de detecção somente leitura); `docs/testing/known-failures.md` se houver teste `it.fails` para R-1; e uma nota no runbook da PR. O teste de R-1 deve ficar explícito como "aceito", não como verde enganoso.

---

## 4. Rotas e etapas que movimentam dinheiro e o plano não cobre

1. **`DELETE /api/financial/:id` sobre despesa de comissão** [V] `server/api/financial/[id].delete.ts:64-71`: só soft delete da despesa; não reverte saldo nem extrato e deixa o registro `paid` ligado a despesa excluída. Gera o estado "pago sem despesa ativa" que a US-01 depois trata como órfão. Definir: bloquear (409, encaminhar para a US-01) ou estornar igual.
2. **Exclusão de pagamento de bônus** [V] `server/api/bonuses/[id]/financial-records/[recordId].delete.ts:75-121`: apaga a linha do extrato (93), ignora erros de cada passo, sem reivindicação contra concorrência. Contraria o complemento da US-01 (preservar original).
3. **`pay-entries-bulk.post.ts`** [V] 136-142: ao pagar um lançamento vinculado, marca o registro `paid` sem `.eq('status','pending')` e com `payment_date = today`; rollback regrava saldo absoluto (162); insert do extrato e update de saldo sem leitura de erro (111-127). [H] As despesas de comissão nascem `paid`, então o caminho só é alcançado se alguma rota voltar a despesa para `pending` [I]. `server/api/financial/[id]/pay.post.ts` também regrava saldo absoluto no rollback (103) [V]; vínculo com registro [I].
4. **Bloqueios por comissão paga sem `deleted_at`** (A-2) e **leitores de relatório sem `deleted_at`** (A-3).
5. **Exclusão de pendente** continua física (Q-C), gerando despesas soltas apenas se houver despesa vinculada a pendente [H: não deveria existir].
6. **Geração/regeneração** lê existentes sem `deleted_at` (doc P1-4) [I em `service-order-commissions.ts`]: um registro soft-deletado pode bloquear a regeneração prevista em "excluir com estorno e regerar". Verificar antes da PR-4.
7. As 16 despesas órfãs já existentes em produção (registro apagado fisicamente) não são alcançadas pela US-01, que parte do registro. Ficam como dado legado para tratamento manual (D-02).

---

## 5. Proposta para a M-1 (Q-D) — **PROPOSTA, depende de aceite do usuário**

Verificações [V]:
- RLS: quatro políticas por `organization_id = current_user_organization_id()` (`..._020...sql:131-156`); colunas novas ou reutilizadas não exigem mudança. O backend usa cliente admin (`getSupabaseAdminClient`), então o isolamento depende dos filtros `organization_id` no código.
- Índices: todos parciais `WHERE deleted_at IS NULL` (`..._020...sql:93-118`): o soft delete já os tira dos índices de consulta; nenhum índice novo necessário.
- Views: nenhuma no repositório. Funções/triggers: só `set_updated_at` (`..._020...sql:123-126`). Nenhuma função SQL lê a tabela.
- Leitores no app: ver A-3 e seção 4, itens 4 e 6.

**Proposta principal (recomendada): sem migration nova.** Reutilizar:

| Necessidade da US-01 | Coluna existente | Tipo | Anulável |
|---|---|---|---|
| Data da exclusão | `deleted_at` | `timestamptz` | sim |
| Ator | `deleted_by` | `varchar(200)` (e-mail, padrão de `created_by`/`updated_by`) | sim |
| Motivo | `deletion_reason` | `text` | sim |
| Tipo de exclusão / "sem despesa" / em andamento | `deletion_source` | `varchar(100)`, sem CHECK | sim |

Valores propostos para `deletion_source`: `employee_financial_records.paid_reversal`, `employee_financial_records.paid_delete_no_expense`, `employee_financial_records.paid_reversal.in_progress` (transitório), mantendo `employee_financial_records.manual_delete` já existente.

**Alternativa (só se o usuário quiser marcação explícita em coluna):** `deletion_reversal_status varchar(30) NULL` com CHECK `IN ('reversed','no_expense','in_progress','reversal_failed')` e `deletion_reversed_amount numeric(15,2) NULL`. Idempotente (`ADD COLUMN IF NOT EXISTS`), sem default, linhas antigas nulas; reversão com `DROP COLUMN IF EXISTS`. Ganho: consulta mais simples; custo: migration e janela.

---

## 6. Limitações

- `docs/testing/comissoes-cenarios-pr1-pr2.md` não foi conferido cenário a cenário [I].
- Não verificados: `cancel.post.ts` e `[id].delete.ts` da OS quanto a `deleted_at` nos bloqueios; `export-commissions.post.ts`; `service-order-commissions.ts`; `financial/[id]/pay.post.ts` quanto ao vínculo com registro; suporte do fake a `.eq('current_balance', ...)` para o CAS [I].
- Números de linha marcados com `~` são aproximados.
- Nenhum teste executado.
