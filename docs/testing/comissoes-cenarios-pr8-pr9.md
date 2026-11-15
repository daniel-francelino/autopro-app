# Comissões: cenários de teste PR-9 (US-09/P1-3) e PR-8 (US-06/P0-6)

Data: 2026-11-15. Camada: `fast` (project vitest), helpers reais, `tests/support/fake-supabase.ts` (`failNext(table, msg, {op})`, `writeOrder`, `concurrently`). Sem E2E nem navegador. Este documento só projeta cenários; nada foi implementado.

Fontes: `docs/product/comissoes-priorizacao.md` (US-06, US-09, P0-6, P1-3, Q2, Q15, P2-4), `docs/engineering/comissoes-plano-implementacao.md` (4.5, 7.1), `server/utils/service-order-commissions.ts`, `server/api/service-orders/[id]/generate-commissions.post.ts`, `tests/fast/commissions/pr0-characterization.test.ts` (CHAR-40/41/42), `commissions-release.test.ts` (C27-C34).

## 0. Estado atual verificado no código

- [V] Recálculo manual (`employeeId` + `reason`): apaga todos os pendentes do funcionário (L548-551, sem checar erro, sem `organization_id` no delete) e só depois insere (L553-555). Falha no insert deixa a OS sem comissão (CHAR-41).
- [V] Funcionário com registro `paid` na OS: `createError 400` "Não é possível recalcular..." (L526-532, C28). A decisão pede **409**. Altera C28.
- [V] Motivo vazio: 400 (C27). Só quando há `employeeId`. Não existe recálculo geral (sem funcionário) com motivo.
- [V] Evento `commission.recalculated` já existe por funcionário (L633), com `previous_amount`, `new_amount`, `reason`; ator vem do contexto do histórico. Não traz "registros removidos" nem lista antes/depois por funcionário numa OS multi-funcionário (um evento por chamada/funcionário).
- [V] `existingRecords` filtra `deleted_at is null` (L441). `reference_date` do novo registro = `order.entry_date` (L468); não há parâmetro de data.
- [V] Regras resolvidas com `referenceDate = toCommissionMonthStart(entry_date)` (L313) via `resolveEmployeeCommissionRulesForEmployees`; efeito de P2-4 (versões por `effective_from`) depende dessa função, fora do escopo de escrita.
- [V] Não existe endpoint de preview, nem definição de "cutover" (data/flag) no código. **Decisão em aberto D-3.**
- [V] A rota `generate-commissions.post.ts` exige `orders.update`. Preview deve exigir a mesma (ou mais fraca de leitura): D-6.
- [V] O fluxo automático (sem `employeeId`) usa delta e claw-back; não apaga tudo. PR-9 só reordena o fluxo manual (insert antes, delete depois). O fluxo automático com delta já insere sem apagar; só os testes de não-regressão se aplicam.

## 1. PR-9 (primeiro): insert antes, remoção depois

Pré-condição comum (CHAR-40/41): OS `o1` org-a, pago 1000, regra 10% revenue (direito 100), funcionário `e1`, `reason` presente. Ação: `releaseServiceOrderCommissions({employeeId:'e1', reason})` salvo indicação.

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| P9-01 | fast / util | pendente antigo `p1` = 50 | recálculo manual | ordem de escrita: `insert` antes de `delete` em `employee_financial_records`; fim: só o novo (100); `p1` removido | **CHAR-40 invertido** (muda a ordem esperada para insert -> delete); C29 permanece | Red (ordem atual é delete->insert); Green após reordenar |
| P9-02 | fast / util | pendente antigo `p1` = 50 | `failNext('employee_financial_records','boom',{op:'insert'})` | rejeita 500; `p1` continua (50), nenhum registro novo; nenhum delete executado | **CHAR-41 invertido** (hoje afirma 0 registros; passa a afirmar `p1` preservado) | Red/Green |
| P9-03 | fast / util | `p1` pendente 50 | insert ok, `failNext(..., {op:'delete'})` | resultado reportado como **falha** (lança erro ou `ok:false`; D-1), NUNCA fica sem comissão: novo (100) existe; `p1` ainda existe (duplicidade temporária documentada) | novo | Red (hoje delete falho é ignorado, sem erro) |
| P9-04 | fast / util | P9-03 | mesmo | mensagem/warning identifica os ids antigos que sobraram para limpeza; total duplicado visível (150) e documentado em comentário no teste como risco aceito | novo | Red |
| P9-05 | fast / util | 2 pendentes antigos (30+20) | recálculo manual ok | os 2 antigos removidos só depois do insert; 1 registro novo = 100 | amplia C29 (mantém) | Red na ordem |
| P9-06 | fast / util | 2 pendentes, falha ao remover o 2º | recálculo | falha reportada; novo existe; 1º removido, 2º permanece; sem perda total | novo | Red |
| P9-07 | fast / util | `p1` pendente + `p2` **paid** | recálculo manual por funcionário | recusa (ver P8-14); pago intacto (id, amount, status, paid_at); nada escrito | C28 (muda 400->409) | Green parcial |
| P9-08 | fast / util | OS mista: e1 só pendente, e2 pago, recálculo sem `employeeId` (fluxo automático) | liberação | registros pagos de e2 nunca alterados/removidos; comportamento delta preservado | caracterização | Green (não-regressão) |
| P9-09 | fast / util | novo valor < 0,01 (direito zero) com `p1` pendente | recálculo manual | não insere; remove `p1` (zero comissão legítima); sem erro; evento reflete 0 | novo | Green após correção (não pode exigir insert para remover) |
| P9-10 | fast / util | registro antigo com `deleted_at` preenchido + pendente ativo | recálculo | soft-deletado ignorado: não entra no `previous_amount`, não é removido nem recontado; só o ativo é substituído | novo | Green (caracteriza L441) |
| P9-11 | fast / util | delete de antigos com `organization_id` de outra org (registro de org-b com mesmo `service_order_id`) | recálculo org-a | delete só atinge ids da org-a (delete com `organization_id`); registro org-b intacto | novo | Red (delete hoje só filtra `id`; efeito real só se id colidir, caracterizar a query) |
| P9-12 | fast / util | pendente 50, direito 100, `released` igual ao existente (50) | recálculo | resultado consistente (1 registro final); não deixa duplicata quando valor não muda | novo | Green |
| P9-13 | fast / util concorrência | OS sem registros; pago 1000 | `concurrently(run(), run())` sem employeeId | total = 200 (direito 100). Documentado como risco conhecido **P1-4** (sem UNIQUE/RPC) com `it.fails` afirmando total 100 | **CHAR-42 convertido ou duplicado** em `it.fails` (hoje afirma 200); mantê-lo como caracterização OU trocar, não ambos (D-2) | `it.fails` (red intencional); remove só quando P1-4 existir |
| P9-14 | fast / util concorrência | `p1` pendente; duas recalculações manuais simultâneas do mesmo funcionário | `concurrently` | caracteriza: pode terminar com 2 novos (200) ou menos; documentar, sem asserção forte de correção | novo (`it.fails`) | `it.fails` |
| P9-15 | fast / endpoint | falha de remoção dos antigos (P9-03) via `generate-commissions.post.ts` | POST | resposta de erro (não 200 limpo); `recordAudit` before/after mostra duplicidade; nenhum `commission.recalculated` de sucesso gravado com valores errados (D-1) | novo | Red |
| P9-16 | fast / util | recálculo manual com `employeeId` e entitlement zerado sintetizado (L395-410) | recálculo | não insere; remove pendentes; paid recusa; mantém comportamento atual | caracterização | Green |

Observação de implementação (para o developer): a falha na remoção pode ser de `error` retornado pelo supabase (não exceção). O teste P9-03 usa `failNext(..., {op:'delete'})`; verificar que o fake devolve `{error}` para delete.

## 2. PR-8: preview, confirmação, aplicação

### 2.1 Contrato proposto (em aberto onde marcado)

Preview (somente leitura): `POST /api/service-orders/:id/generate-commissions/preview` (D-4: POST com corpo opcional vs `GET`; sugestão POST para aceitar `employeeId`, `override`).

Corpo: `{ employeeId?: string, override?: {action, commissionPlanId} }`. Sem `reason`.

Resposta `200`:
```
{ data: {
    orderId, entryDate,
    preCutover: boolean,            // aviso; D-3 define a regra
    totalCurrent, totalNew,
    employees: [{
      employeeId, employeeName,
      currentAmount,                 // soma dos registros ativos (pendentes + pagos)
      newAmount,                     // direito a liberar com o mesmo motor da aplicação
      paidAmount, hasPaid,
      recalculable: boolean,         // false se há paid
      notRecalculableReason?: 'paid',
      recordsToRemove: [{ id, amount, status:'pending' }],
      newRecord: { amount } | null,  // null quando zero
      zeroCommission: boolean,       // sem plano na data
      zeroReason?: 'no_plan_on_date'
    }],
    warnings: string[]
} }
```
Garantias: zero escritas (nenhum insert/update/delete, nenhum evento, nenhum log); mesma função de cálculo da aplicação (sem duplicar motor).

Aplicar: mantém `POST /api/service-orders/:id/generate-commissions`. Contrato:
- `reason` obrigatório (400 sem motivo ou só espaços) **em todo recálculo manual**, também geral (hoje só com `employeeId`; D-5).
- `employeeId?`: recálculo "sozinho" por linha.
- `referenceDate?: 'YYYY-MM-DD'`: só na regeração após estorno (D-7); validação `entry_date <= referenceDate <= entry_date + 3 meses`; fora = 400.
- Linha paga: **409** (hoje 400).
- Resposta: `{ data: { orderId, commissions, totalCommission, warnings, recalculationLogEntry, diff } }`.
Evento `commission.recalculated`: ator, data, `reason`, e `before`/`after` por funcionário (D-8: um evento agregado por aplicação com `employees[]`, ou um por funcionário como hoje).

### 2.2 Cenários

Pré-condição comum: OS `o1` org-a, regra 10% revenue, funcionários e1/e2, org-a admin com `orders.update`.

| ID | Camada | Pré-condição | Ação | Esperado | Teste existente alterado | Red/Green |
|---|---|---|---|---|---|---|
| P8-01 | fast / endpoint | e1 pendente 50 (direito 100); e2 sem registro | preview | por funcionário: current/new/recordsToRemove; e1 {50,100,[p1]}; e2 {0,100,[]} | novo | Red (rota inexistente) |
| P8-02 | fast / endpoint | qualquer | preview e comparar tabelas antes/depois | zero escritas em `employee_financial_records`, `service_orders` (nem `items`, `commission_amount`, `commission_manual_adjustments_log`), `os_history`; `writeOrder` vazio | novo | Red. **Atenção:** `releaseServiceOrderCommissions` hoje atualiza `service_orders.items/commission_amount` antes de qualquer coisa (L379-382); preview NÃO pode reutilizar essa função sem extrair o cálculo puro |
| P8-03 | fast / util | mesma OS | `newAmount` do preview = valor realmente inserido pela aplicação | igualdade de valor por funcionário (mesmo motor) | novo | Red |
| P8-04 | fast / endpoint | e1 tem `p1` pendente e `p2` paid | preview | e1: `recalculable:false`, `notRecalculableReason:'paid'`, `p2` não consta em `recordsToRemove`, `p2` contabilizado em `paidAmount` | novo | Red |
| P8-05 | fast / endpoint | OS mista: e1 pendente, e2 paid | aplicar sem `employeeId`, com motivo | e1 atualizado; e2 intacto (id, amount, status, paid_at); resultado lista e2 como ignorado | amplia C28/C30 | Red/Green |
| P8-06 | fast / endpoint | aplicar sem `reason` / `reason:'  '` | POST | 400 e zero escritas; vale com e sem `employeeId` | **C27 estendido** (hoje só com employeeId; D-5) | Red para o caso sem employeeId |
| P8-07 | fast / endpoint | aplicar com `reason:'conferência'` | POST | pendentes substituídos; `commissions` retorna novos; `commission_manual_adjustments_log` ganha entrada com motivo | C29 permanece | Green |
| P8-08 | fast / endpoint | aplicação bem-sucedida | POST | `os_history` ganha `commission.recalculated` com: `reason`, ator (email/nome), data, antes/depois por funcionário (valores `snapshotMoney`), removidos | novo; amplia OSH existentes | Red (falta lista antes/depois e removidos; D-8) |
| P8-09 | fast / endpoint | mesma requisição repetida (mesmo `scope`) | POST 2x | idempotência: um evento (chave de idempotência), sem duplicar linha de histórico | novo | Green |
| P8-10 | fast / endpoint | OS com `entry_date` anterior ao cutover | preview | `preCutover:true` | novo | Red; **bloqueado por D-3** |
| P8-11 | fast / endpoint | OS posterior ao cutover | preview | `preCutover:false`/ausente (aviso somente nas anteriores) | novo | Red; D-3 |
| P8-12 | fast / endpoint | OS com `entry_date` anterior ao cutover | aplicar | recálculo permitido normalmente (flag é só informativa; não bloqueia) | novo | Green |
| P8-13 | fast / endpoint | e1 com `p1` pendente, sem pagos | aplicar `employeeId:'e1'` | só e1 afetado; e2 intacto (C30 mantido) | C30 permanece | Green |
| P8-14 | fast / endpoint | e1 com registro paid | aplicar `employeeId:'e1'` + motivo | **409**; nada alterado (registros, OS, log, histórico) | **C28 alterado: 400 -> 409** | Red |
| P8-15 | fast / endpoint | e1 só paid; preview com `employeeId:'e1'` | preview | `recalculable:false` por linha (base para botão desabilitado + tooltip no front); condição de desabilitar coberta por teste unitário do predicado, sem navegador | novo | Red |
| P8-16 | fast / util | e1 pendente + estorno do pago (registro paid virou removido via estorno PR-4) | regerar com `referenceDate` = entry_date + 10 dias | novo registro com `reference_date` = data informada; `created_at` = agora (não alterável); amount = direito | novo | Red; D-7 |
| P8-17 | fast / util | OS `entry_date`=2026-03-10 | `referenceDate`=2026-03-10 | aceito (limite inferior inclusivo) ou 400 (exclusivo): **D-9**. Spec do produto diz "posterior à data da OS"; plano diz "(OS, OS+3m]" | novo | Red; depende de D-9 |
| P8-18 | fast / util | idem | `referenceDate`=2026-06-10 (OS + 3 meses exatos) | aceito (limite superior inclusivo) | novo | Red |
| P8-19 | fast / util | idem | `referenceDate`=2026-06-11 | 400; zero escritas | novo | Red |
| P8-20 | fast / util | idem | `referenceDate`=2026-03-09 | 400; zero escritas | novo | Red |
| P8-21 | fast / util | idem | `referenceDate` inválida ('abc', '2026-13-40', vazio) | 400 | novo | Red |
| P8-22 | fast / util | idem | sem `referenceDate` | `reference_date` = `entry_date` (valor inicial; comportamento atual L468); preview/resposta expõe esse valor inicial | caracteriza (já existe implícito) | Green |
| P8-23 | fast / util | virada de mês/ano e fevereiro (OS em 31/01; +3 meses) | `referenceDate` 30/04 e 01/05 | cálculo de +3 meses consistente (fim de mês sem overflow); 3 meses de 31/01 = 30/04 ou 31/04->30/04 (D-10) | novo | Red |
| P8-24 | fast / util | `created_at` do registro regerado | regerar com data | `created_at` não aceita override do body (campo ignorado/400); `reference_date` e só ela muda | novo | Red |
| P8-25 | fast / util | `referenceDate` enviada em recálculo SEM estorno prévio (sem registro estornado) | POST | D-7: ou ignorado ou aceito; definir. Sem decisão, não testar | novo | Aberto |
| P8-26 | fast / util | Q15/P2-4: dois planos do funcionário: plano A vigente até 2026-02-28, plano B de 2026-03-01; OS `entry_date` 2026-03-10 | preview | usa regras do plano B (vigente na data de entrada); mock de `resolveEmployeeCommissionRulesForEmployees` recebe `referenceDate` = mês da `entry_date` | novo (caracterização; **apenas caracterizar**, sem implementar P2-4) | Green (L313 já passa data) / Red onde P2-4 ainda não resolver por `effective_from` |
| P8-27 | fast / util | `entry_date` antes da vigência de qualquer plano | preview | `newAmount=0`, `zeroCommission:true`, `zeroReason:'no_plan_on_date'`; o zero entra no diff e na aplicação remove pendentes; evento registra 0 | novo | Red (diff não existe; zero sintetizado L395 existe) |
| P8-28 | fast / util | mesmo | aplicar | pendentes removidos, nenhum insert, log com `new_amount:0`; pagos intactos | amplia P9-16 | Green |
| P8-29 | fast / endpoint | usuário sem `orders.update` | preview e aplicar | 403 em ambos; zero leitura de dados de comissão | novo (padrão `phase4b-registry-guards`) | Red para preview |
| P8-30 | fast / endpoint | usuário com `orders.update` sem permissão de pagar comissão | aplicar | permitido (recalcular não é pagar; D-6) | novo | Green |
| P8-31 | fast / endpoint | OS e registros de org-b; usuário de org-a | preview e aplicar | 404 (OS não encontrada); nenhum dado de org-b no corpo (nomes, valores) | novo | Red para preview |
| P8-32 | fast / endpoint | `employeeId` de org-b/ não responsável da OS | preview e aplicar | não vaza; 404/400; nada escrito | novo | Red |
| P8-33 | fast / util | aplicar | verificar tabelas | nenhum `status` virou `paid`; nenhum `payment_date`, `bank_transactions`, saldo de conta, extrato escrito; nenhuma parcela/saldo tocado (nada paga nem estorna) | novo | Green (guarda) |
| P8-34 | fast / endpoint | preview em OS com registros `deleted_at` preenchido | preview | ignorados em `currentAmount` e `recordsToRemove` | novo | Red |
| P8-35 | fast / endpoint | OS inexistente / `deleted_at` | preview e aplicar | 404 | novo | Red para preview |
| P8-36 | fast / endpoint | falha no insert dos novos na aplicação | POST | 500; antigos preservados (liga com P9-02); nenhum evento `recalculated` gravado | novo | Red |
| P8-37 | fast / endpoint | OS sem responsáveis | preview | `employees:[]` com warning (paralelo a C34), sem erro | novo | Red |
| P8-38 | fast / endpoint | `recordAudit` na aplicação | POST | auditoria com `before`/`after` e `reason` (já existe); preview NÃO audita escrita | caracteriza | Green |

Total: PR-9 16 cenários (P9-01..P9-16) + PR-8 38 cenários (P8-01..P8-38) = 54.

## 3. Testes existentes que mudam

- CHAR-40 (ordem passa a insert -> delete) e CHAR-41 (antigos preservados): inversão intencional, mesma PR-9.
- CHAR-42: converter para `it.fails` com o valor correto (100) ou manter como caracterização (D-2). Não remover sem P1-4.
- C28 em `commissions-release.test.ts`: 400 -> 409 (PR-8).
- C27: estender para recálculo geral se D-5 aprovado.
- `tests/fast/os-history/*`: eventos de `commission.recalculated` precisam do novo payload (D-8) se mudar.

## 4. Decisões em aberto

- **D-1:** como reportar "falha ao remover antigos": lançar 500 ou retornar `ok:false`/warning com 200? Recomendação: erro 500 com ids restantes na mensagem; o novo já foi inserido e permanece.
- **D-2:** CHAR-42 vira `it.fails` ou fica como caracterização positiva (afirma 200)?
- **D-3:** definição de "OS anterior ao cutover" (data fixa em config/constante? `entry_date <` data? OU `created_at`?). Não existe no código. Bloqueia P8-10/11.
- **D-4:** preview como POST (corpo) ou GET; rota separada `.../preview` ou `dryRun`. O plano aceita ambos.
- **D-5:** motivo obrigatório também para recálculo geral (sem `employeeId`) pelo modal? O produto diz "todo recálculo". Hoje só por funcionário; a liberação automática (pagamento) continua sem motivo.
- **D-6:** permissão do preview e da aplicação (`orders.update`, ou uma permissão financeira de comissão).
- **D-7:** onde entra a data informada: parâmetro do mesmo endpoint de recálculo ou do fluxo "regerar após estorno"; vale só quando há estorno prévio? A pendência de produto cita "regerar a comissão".
- **D-8:** formato do evento `commission.recalculated`: um por funcionário (hoje) ou agregado com `employees[{before, after, removed}]`.
- **D-9:** limite inferior (data da OS) inclusivo ou exclusivo (spec: "posterior"; plano: "(OS, OS+3m]"; pendência do P0-6).
- **D-10:** cálculo de "3 meses" em fim de mês (31/01 + 3 meses = 30/04 ou 01/05?) e fuso (BRT).
- **D-11:** extração do cálculo puro do motor (sem os writes de `items`/`commission_amount` na linha 379) para o preview reutilizar sem duplicar; decisão do software-architect.
- **D-12:** P2-4 (versões por `effective_from`) fica fora; P8-26 apenas caracteriza o `referenceDate` passado ao resolvedor.

## 5. Riscos residuais

Pendentes duplicados temporários (P9-03/04), concorrência de liberação (P1-4 adiado, P9-13/14), a regra de "OS sem comissão" depende de D-1 e de o fake devolver `{error}` no delete (verificar ao implementar).
