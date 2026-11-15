# Desenho técnico: US-08 (trilha de auditoria) e P2-4 (vigência por versão de regra)

Escopo: PR-14 / US-08 e PR-16 / P2-4. Somente análise; nenhuma alteração de código, schema ou migration.
Legenda: [V] verificado no código; [H] hipótese a confirmar na implementação; [I] inferência.
Referências: `docs/product/comissoes-priorizacao.md` (US-08, P2-4), `docs/engineering/comissoes-plano-implementacao.md` (Q-I), `docs/testing/comissoes-pr0-verificacao.md`.

---

## Parte A. US-08: trilha de auditoria

### A.1 Como a auditoria funciona hoje

- [V] Duas camadas. Camada 1: `server/plugins/audit-log.ts` grava uma linha por requisição `/api/**` (método de escrita, ator `ctx.userId`, rota, status, IP, `request_id`, corpo JSON sanitizado). Camada 2: `recordAudit(event, {before, after, extra, action, resourceType, resourceId})` em `server/utils/audit/record.ts` anexa `changes` à MESMA linha (mesmo `request_id`), sem I/O e sem lançar.
- [V] O plugin NÃO captura antes/depois sozinho. Ele só guarda o corpo da requisição (`readJsonBody`, redigido por `sanitize.ts`, teto `MAX_REQUEST_BYTES` = 32 KB). Antes/depois existe somente quando o handler chama `recordAudit`.
- [V] `recordAudit` com `before` e `after` grava diff campo a campo (`changed_fields` e `diff {from,to}`). Só `before` ou só `after` grava o snapshot inteiro (sem `created_at/updated_at/...`). `extra` é livre. Acima de 32 KB o conteúdo vira resumo (`truncated: true`) e o diff por campo se perde.
- [V] Ação derivada de rota + verbos conhecidos (`config.ts` `KNOWN_VERBS`, `ACTION_OVERRIDES`); ex.: `commission.pay_bulk`. GETs de detalhe de OS/plano/comissão entram com resposta (`DETAIL_GET_ROUTES`).
- [V] Conclusão: o documento de produto ("audit_logs só registra /api/users/*") está desatualizado. Toda a superfície de escrita de comissão/OS/parcela já tem pelo menos a linha da Camada 1; a lacuna é a qualidade do antes/depois (Camada 2).

### A.2 Cobertura por endpoint (somente escritas; [V] por leitura de `recordAudit` nos handlers)

Legenda: OK = antes e depois dos valores; PARCIAL = tem recordAudit mas sem antes/depois dos valores de comissão; SEM = só Camada 1.

| Endpoint | Estado | O que falta |
|---|---|---|
| `POST /api/service-orders` (criar/editar OS) | OK p/ OS (`before`/`after` da OS, linhas 230 e 261) | [H] comissões geradas/ajustadas como efeito da edição (responsáveis, itens) não aparecem; só a OS |
| `POST /api/service-orders/:id/generate-commissions` (gerar/recalcular/override) | OK (`before`/`after` por funcionário + motivo, referenceDate, override) | confirmar que `commissionsByEmployee` inclui id, status e valor por registro [H] |
| `POST /api/service-orders/:id/process-payment` | PARCIAL | antes/depois da OS ok; comissões criadas/alteradas só como `totalCommission` no `extra`, sem lista por registro |
| `POST /api/service-orders/:id/installments/:id/pay` | PARCIAL | só `before` da parcela, sem `after`; comissões liberadas pelo efeito não detalhadas (só `warnings`) |
| `DELETE /api/service-orders/:id/installments/:id` (estorno parcela) | PARCIAL | só `before`; falta efeito em comissão (estornadas/mantidas por pago) |
| `PATCH /api/service-orders/:id/installments/:id` | OK | `before` reduzido a id/status (intencional); ok |
| `POST /api/service-orders/:id/down-payment`, `receive-extra-payment` | PARCIAL | antes/depois da OS ok; sem comissões afetadas |
| `DELETE /api/service-orders/:id/payment` (estorno de pagamento) | PARCIAL | `extra.deleted` traz contagens, não ids/valores por comissão |
| `DELETE /api/service-orders/:id/financial-transactions/:tx` | PARCIAL | só `before`; sem `after`/efeito em comissão |
| `POST /api/service-orders/:id/cancel` | PARCIAL | antes/depois da OS ok; comissões canceladas dependem do conteúdo de `extra` (linha 206) [H] |
| `DELETE /api/service-orders/:id` | PARCIAL | `before` da OS + extra; comissões removidas [H] |
| `DELETE /api/reports/commissions/:id` | PARCIAL | `before` do registro + `auditExtra` (estorno); sem `after` |
| `POST /api/reports/commissions/bulk-delete` | PARCIAL | só `extra.results` (id/status/code/reversal); sem valor/funcionário/OS por registro |
| `POST /api/reports/commissions/:id/pay` | OK | status e valor antes/depois, saldo, transação |
| `POST /api/financial/pay-commissions-bulk` | PARCIAL | só `extra.results` (id/status/code); sem valor, funcionário, conta bancária, saldo |
| `POST /api/commissions` (criar plano), `PUT/DELETE /:id`, `POST /:id/versions`, `assignments`, `assignments/:emp DELETE` | OK | `versions.post` registra a versão e regras; ok |
| `POST /api/commissions/preview`, `POST /api/service-orders/:id/generate-commissions/preview`, `export-commissions` | N/A | somente leitura; Camada 1 basta. Não adicionar recordAudit (volume, sem valor de trilha) |

[V] Nenhum endpoint de escrita de comissão/OS/parcela/pagamento/estorno está sem `recordAudit`. [H] Não há endpoint de "recálculo" separado: é o `generate-commissions` (override/recalculateAll).

### A.3 Ponto único mínimo reaproveitável

Gap real: os efeitos em registros de comissão (`employee_financial_records`) criados/alterados/removidos por helpers compartilhados (`releaseServiceOrderCommissions`, reversões em `service-order-receipt-reversal.ts`, `financial-transaction-deletion.ts`) não chegam à trilha por registro.

Proposta (sem migration, sem novo padrão): um helper puro em `server/utils/audit/` (ex.: `commission-changes.ts`) com:

```
recordCommissionRecordChanges(event, changes: Array<{ id, employee_id, service_order_id?, op: 'create'|'update'|'delete'|'reverse', before?: {status, amount}, after?: {status, amount} }>)
```

- [I] Implementação: chama `recordAudit(event, { extra: { commission_records: compact(changes) } })` fundindo com o `extra` já existente do handler. Observação: `setAuditContext` precisa mesclar (não sobrescrever) `extra`; [H] verificar em `context.ts`; se sobrescrever, o helper deve acumular em `event.context.audit` e o handler passa o resultado final.
- Fonte dos dados: os helpers de domínio já calculam o diff (`buildCommissionRecalcDiff`, resultados de reversão); devem apenas RETORNAR a lista de mudanças por registro (campo novo no retorno, aditivo) e os handlers a repassam ao helper. Nenhuma mudança de contrato externo da API.
- Compactação: só id, funcionário, op, status e valor antes/depois (tuplas curtas), para caber nos 32 KB. Limite de N itens (ex.: 200) com `total` e `omitted`; o corpo completo continua no banco financeiro.

### A.4 Lista de endpoints a cobrir, prioridade e esforço

| Prio | Endpoint | Mudança | Esforço |
|---|---|---|---|
| P1 | `pay-commissions-bulk` | por registro: id, funcionário, OS, status e valor antes/depois, conta, saldo | M |
| P1 | `reports/commissions/bulk-delete` | por registro: id, funcionário, valor, status antes, reversão | M |
| P1 | `process-payment` | lista de comissões criadas/alteradas (por helper) | M |
| P1 | `installments/:id/pay` | `after` da parcela + comissões afetadas | S |
| P1 | `installments/:id DELETE` e `payment.delete` | comissões revertidas/mantidas por registro (ids, valores, motivo "pago não alterado") | M |
| P2 | `reports/commissions/:id DELETE` | adicionar `after` (status/estorno) | S |
| P2 | `financial-transactions/:tx DELETE`, `down-payment`, `receive-extra-payment`, `cancel`, `service-orders/:id DELETE` | comissões afetadas via helper | S cada |
| P2 | `service-orders` POST (edição) | comissões afetadas por mudança de responsáveis/itens [H] | S/M |
| P3 | `generate-commissions` | garantir id/status/valor por registro e `zeroReason` ('no_plan_on_date') no `extra` | S |

Esforço total estimado: M/L (helper + retorno aditivo nos 3 utils + 9 handlers). Sem migration.

### A.5 Riscos

- [V] Volume: o teto de 32 KB já existe; lote grande estoura e o diff vira resumo. Mitigar com tuplas compactas e limite de N com contagem.
- [V] Dados sensíveis: `redact` mascara chaves sensíveis (senha, cartão, certificado). Valores de comissão e nomes não são mascarados; considerar não gravar nome (usar id). Conta bancária: gravar só id.
- [H] Escrita assíncrona (fila `enqueueAudit`); `recordAudit` não bloqueia, mas falha de gravação é silenciosa (log no console). Aceitar como risco residual, ou validar com teste do formato.
- Auditoria não substitui o histórico da OS (`os-history`); não duplicar conteúdo: histórico é para o usuário, `audit_logs` é para o administrador.

### A.6 Testes (US-08)

- Unit de `buildChanges`/helper: compactação, limite N, `truncated`, mesclagem de `extra`.
- Por endpoint P1: handler chamado com mocks, afirma `changes.extra.commission_records` com ator, ação, ids e valores antes/depois.
- Teste estático/contrato: todo handler de escrita em `server/api/{commissions,reports/commissions,service-orders,financial/pay-commissions-bulk}` chama `recordAudit` (guarda anti-regressão).

---

## Parte B. P2-4: vigência por versão de regra (Q-I)

Decisão Q-I: só versões de regra com `effective_from` por mês; SEM vigência na atribuição; SEM M-3; mês passado e futuro aceitos (primeiro dia do mês); sem plano/versão na data = comissão zero registrada no diff; pagamento já feito nunca muda.

### B.1 O que já existe [V]

- `resolveEffectiveCommissionVersion` (`lib/utils/employee-commission-engine.ts:96-101`): maior `effective_from <= referenceDate`; `null` se nenhuma.
- A data de entrada da OS já é usada em `calculateCommissionEntitlements` (`service-order-commissions.ts:284`: `toCommissionMonthStart(order.entry_date)`) e em `service-orders/index.post.ts:171`. Esse cálculo alimenta geração, liberação, recálculo e preview do diff (`previewCommissionRecalculation`). O diff já carrega `zeroReason: 'no_plan_on_date'` (linhas ~403-416).
- Banco: `UNIQUE (plan_id, effective_from)` (migration 85, linha 115) e coluna `date NOT NULL` com comentário "month (day 1)".
- `versions.post.ts`: `effectiveFrom` default = mês atual, sem nenhuma validação de formato/dia; só checa duplicidade exata no mesmo plano. `commissions/index.post.ts` cria a versão inicial (usa `currentCommissionMonthStart`).
- `assignments.post.ts:64`: conflito de categoria/padrão contra as OUTRAS atribuições do funcionário, só em `referenceDate = mês atual`.

### B.2 Lacunas (o que falta)

1. [V] `effectiveFrom` sem validação: aceita qualquer string. Dia diferente de 1 quebra a resolução: uma versão com `2026-03-15` não vale para uma OS de março, pois o motor compara com o dia 1 (`toCommissionMonthStart`). Formato inválido vira erro 500 do banco.
2. [V] Conflito por período: ao criar uma versão (hoje) não se checa conflito algum. Uma versão futura/passada que cobre a mesma categoria que outro plano do mesmo funcionário passa. A checagem em `assignments.post.ts` só olha o mês atual.
3. [V] Atribuição não tem data: `resolveEmployeeCommissionRules` usa atribuições `active` hoje. Efeito aceito pelo Q-I: quem é atribuído hoje a um plano com versão antiga passa a ter regra em OS antigas; quem é desatribuído perde regra em OS antigas (comissão zero). Isso é exatamente a origem de D-15 e continua assim; não é bug do P2-4, mas deve estar explícito na UI/documentação.
4. [H] Pontos que ainda usam mês atual como referência e podem divergir da data da OS: `commissions/preview.post.ts` aceita `referenceDate` do corpo, default mês atual (ok para simulação, mas o preview "da OS" deve passar `entry_date`); `commissions/[id]/rules.get`, `impact.get`, `employees/[id]/commission-rules.get` (consulta por data atual: ok, rotular como "vigente hoje"). Confirmar que a tela de OS (CreateModal/Detail, `app/utils/service-orders.ts`) não calcula no cliente com mês atual [H].
5. [V] "Sem versão na data" para o funcionário não gera registro explícito além do `zeroReason`; garantir que `no_plan_on_date` apareça no diff e no histórico quando a causa for versão futura (plano atribuído, mas versão começa depois da OS).

### B.3 Mudanças mínimas

1. Validação de `effectiveFrom` em `versions.post.ts` e `commissions/index.post.ts` (helper único em `employee-commission-plans.ts`): regex `YYYY-MM-DD`, data real, dia 01 (400 caso contrário, ou normalizar para o dia 1; recomendado rejeitar). Aceitar passado e futuro, sem limite arbitrário [I]; opcional: aviso (não bloqueio) quando o mês é anterior ao cutover/há OS com comissão paga no período (`warnings` na resposta).
2. Validação de conflito por período ao criar versão: para cada funcionário com atribuição ativa no plano, simular as regras efetivas em cada "ponto de mudança" ≥ `effectiveFrom` (o próprio `effectiveFrom` e cada `effective_from` posterior de qualquer plano atribuído a ele) e rodar `findCommissionConflicts` (já existe) contra as regras dos outros planos. 409 com lista de funcionários/categorias/mês em conflito. Os pontos de mudança finitos tornam isso exato, sem varrer meses.
3. Reaproveitar o mesmo helper em `assignments.post.ts`: trocar o único `referenceDate` atual pela checagem em todos os pontos de mudança (do mês atual em diante, e também passados, pois o cálculo de OS antigas passa a usar a nova atribuição). Decisão em aberto (D1 abaixo).
4. Garantir o `referenceDate` = `entry_date` nas quatro operações: geração (`index.post.ts`), liberação (`releaseServiceOrderCommissions`), recálculo e preview (`previewCommissionRecalculation`). [V] já é assim via `calculateCommissionEntitlements`. Mudança: teste de contrato que impede uso de `currentCommissionMonthStart` nesses caminhos; e `commissions/preview.post.ts` documentado como simulação por data.
5. `zeroReason` com duas causas distintas no diff: `no_plan_on_date` (sem atribuição/plano ativo) e, se útil, `no_version_on_date` (plano atribuído, mas nenhuma versão ≤ data). Mudança aditiva, [I] opcional.
6. Pago nunca muda: [V] regra do P0-6/US-06 (pago desabilitado no diff). Teste de regressão: mudar versão/atribuição e recalcular OS com comissão paga mantém o registro pago intacto.

Sem migration: `UNIQUE(plan_id, effective_from)` e `date NOT NULL` já suportam tudo. Qualquer CHECK de "dia 1" no banco exigiria migration e NÃO é proposto; a validação fica na aplicação. [H] Versões existentes em produção com dia ≠ 1 devem ser consultadas (SELECT somente leitura) antes de rejeitar.

### B.4 Riscos

- D-15 (669 pares divergentes, +R$ 65.277,39 / -R$ 25.493,97): [V] vem de regras atuais aplicadas a OS antigas. A vigência por versão NÃO corrige isso por si: sem atribuição datada, o resultado depende da atribuição de hoje. Não recalcular em massa; novas versões com `effectiveFrom` passado mudam o valor sugerido de OS antigas (apenas no próximo recálculo/liberação, com confirmação e motivo).
- Versão retroativa (passado) com OS já liberadas: o próximo "Recalcular" mostra delta para valores pendentes; pagos permanecem. Exigir aviso na criação de versão com data passada.
- Conflito entre versões futuras de planos diferentes: sem a validação do item B.3.2 só aparece no dia em que a versão passa a valer (comissão duplicada ou erro de cálculo). É o risco principal.
- Performance: validação por ponto de mudança faz N consultas de versões/regras por funcionário; planos e funcionários por organização são poucos [H]; medir antes de otimizar.
- Concorrência: duas criações simultâneas na mesma data são barradas pelo UNIQUE do banco (erro 500 hoje; mapear para 409).

### B.5 Testes necessários

- Unit `resolveEffectiveCommissionVersion`: data anterior à primeira versão (null), exatamente no `effective_from`, entre versões, versão futura.
- Unit do validador de `effectiveFrom`: formato, dia ≠ 1, data inexistente, passado, futuro, vazio (default mês atual).
- Unit do conflito por período: mesma categoria em planos diferentes com vigências sobrepostas (conflito), sem sobreposição (ok), catch-all duplicado, versão futura que colide só depois.
- Integração `calculateCommissionEntitlements`: OS com `entry_date` em mês com versão A, outra em mês com versão B; OS anterior a qualquer versão = zero com `zeroReason`.
- Integração geração/liberação/recálculo/preview: mesma `entry_date` produz as mesmas regras nas quatro rotas.
- Regressão: comissão paga nunca alterada após criar versão retroativa e recalcular.
- Handlers: `versions.post` 400/409 e mensagem; `assignments.post` com conflito em mês futuro/passado; unique violation mapeada para 409.

---

## Decisões em aberto

- D1. `assignments.post.ts`: validar conflito apenas de hoje em diante (atual) ou também meses passados? Recomendação [I]: de hoje em diante mais todos os pontos de mudança futuros; passados apenas como aviso, porque OS antigas já têm comissões (e pagos) e o bloqueio travaria cadastros legítimos.
- D2. `effectiveFrom`: rejeitar dia ≠ 1 (recomendado) ou normalizar silenciosamente para o dia 1?
- D3. Limite para `effectiveFrom` no passado (ex.: antes do cutover ou de OS com comissão paga): bloquear, avisar ou liberar? Recomendação: avisar com contagem de OS afetadas.
- D4. Conteúdo do antes/depois por registro nos lotes (A.3): incluir nome do funcionário ou só id? Recomendação: só id (menos dado pessoal na trilha).
- D5. Dois motivos de zero (`no_plan_on_date` e `no_version_on_date`) ou um só?
- D6. Retenção/volume de `audit_logs` para lotes grandes: aceitar o teto de 32 KB com truncamento ou criar tabela de linhas por registro (exigiria migration, fora do escopo atual)?
- D7. Consultar produção (somente leitura) por versões com `effective_from` fora do dia 1 antes de ativar a validação (exige autorização de acesso a dados).
