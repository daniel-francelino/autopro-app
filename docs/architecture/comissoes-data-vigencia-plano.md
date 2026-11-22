# Data de vigência das comissões: plano de arquitetura

- Data: 2026-11-21
- Autor: software-architect (somente leitura; nenhum código, teste, schema ou dado alterado; nenhuma migration criada ou aplicada; produção não acessada)
- Status: **PLANEJADO / NÃO IMPLEMENTADO.** Números de migration abaixo são "a definir" (a próxima livre é depois da 123).
- Legenda: **[V]** verificado no código nesta análise; **[H]** hipótese; **[D]** decisão do usuário.
- Não repete: `docs/architecture/comissoes-duas-visoes-plano.md` (este plano altera D1, D5 e a ordem das fases dele; ver seção 5), `docs/architecture/comissoes-decisoes-snapshot-notificacao-fuso.md` (fuso BRT via `lib/utils/brazil-time.ts`, reaproveitado aqui), `docs/engineering/comissoes-pendencias.md` (COM-1/COM-2 seguem lá; este plano não decide o modo `full`).

## 0. Requisitos do usuário (fechados) e premissas

Vigência = data prevista/devida de pagamento da comissão. Regra geral na organização, com duas opções (A: dia fixo do mês seguinte; B: N dias após um evento), configurável na tela de configurações no mesmo lugar do modo de liberação, padrão "dia 5 do próximo mês", visível no detalhe da OS, no relatório de Comissões no lugar de "Referência", e backfill do histórico por migration.

Suposição a confirmar [D0]: "relatório da OS" = relatório de Comissões (`app/pages/app/reports/commissions.vue`). Se for outro relatório, a seção 4.3 muda.

## 1. Fatos verificados (base do plano)

- [V] Modo de liberação: coluna `organizations.commission_release_mode` (migration 110, `varchar(20) NOT NULL DEFAULT 'full'` + CHECK). Gravado por `server/api/organizations/index.put.ts` (lista branca de campos linha 44-49, validação 58-63, `AUDITED_FIELDS` linha 10, que gera auditoria). Lido por `GET /api/organizations` com `select('*')` (`index.get.ts:13`): coluna nova aparece sem mudar o GET.
- [V] Tela: `app/pages/app/settings/company.vue`, schema zod linha 58, opções linha 62, estado do form linha 105, campo "Liberação de comissão" linhas 784-811 (USelect + tooltip), logo antes de "Agendamento automático na OS". Cópia por OS: migration 74 (`service_orders.commission_release_mode`), sincronizada por `syncOrderReleaseModeFromOrg` (`server/utils/service-order-reconcile.ts:46`) só enquanto a OS não tem comissão.
- [V] PONTO ÚNICO DE GERAÇÃO de comissão: `insertCommissionRecord` dentro de `releaseServiceOrderCommissions` (`server/utils/service-order-commissions.ts:670-683`, `record_type:'commission'`, `status:'pending'`). TODOS os chamadores passam por ela: `service-orders/index.post.ts:438` (concluir OS), `[id]/process-payment.post.ts:345` e `reconcilePaidOrder` (`service-order-reconcile.ts:105,171`), `[id]/generate-commissions.post.ts:86`, `installments/[installmentId]/pay.post.ts:290`, `installments/[installmentId].delete.ts:206`, `receive-extra-payment.post.ts:140`, `service-order-receipt-reversal.ts:177`. Recálculo = mesma função (remove pendentes e reinsere, linhas ~779-831).
- [V] `reference_date` da comissão NÃO é a data de geração: é `recordReferenceDate || order.entry_date || hoje` (`:680`); `recordReferenceDate` só vem do modo manual (`referenceDate` validada entre a entrada e +3 meses, `:486-503`). Ou seja, na prática `reference_date` = data de ENTRADA da OS. Isso afeta o backfill (seção 6, risco R3).
- [V] Bônus: único outro insert em `employee_financial_records` (`server/api/bonuses/[id]/generate.post.ts:138-152`, `record_type:'bonus'`, `service_order_id:null`, `reference_date: resolveDueDate(referenceMonth, bonus.due_day)`). Ou seja, `reference_date` do bônus JÁ é uma data de vencimento. `pay.post.ts`, `pay-commissions-bulk.post.ts` e `pay-entries-bulk.post.ts` só fazem UPDATE (não geram registro).
- [V] `employee_financial_records` (migration 20): `reference_date date NOT NULL`, `record_type` em (`salary,commission,advance,bonus,discount`), `status` em (`paid,pending`) [cancelado/excluído = `deleted_at`, migration 84, e rótulo derivado no relatório]. Índice existente `(organization_id, reference_date)`. `payment_date` é `timestamptz` (migration 111). Sem triggers declarados em migrations para a tabela [H: confirmar `updated_at` por trigger genérico em banco].
- [V] Detalhe da OS: `OSCommissionsCard.vue` exibe descrição, "Pago em" (linha 159-161), badge e valor; os registros vêm de `server/api/service-orders/[id].get.ts:50` com `select('*')`: coluna nova chega ao front sem mudar a consulta.
- [V] Relatório de Comissões: coluna "Referência" `commissions.vue:178` (`accessorKey: 'reference_date'`, `meta: dateFieldHighlight('generation')`), célula linha 699, `sortBy` padrão `reference_date` (linha 59), `isOldCommission(reference_date)` (linhas 20, 244, 364). RPC `report_commissions` (migration 123): `reference_date` em `is_old` (linha 88-89: `hoje_BRT - reference_date > p_old_days`), `ORDER BY ... k.reference_date` (linha 148), base de data `generation` (linha 79), bônus usa `reference_date` como dia (linhas 77, 80, 81). Exportação lê `reference_date` em TS (`export-commissions.post.ts:21,85,199,201`).
- [V] `computeUnlaunchedCommissions` / `report_commission_base` NÃO usam `reference_date` do registro para decidir direito: usam `entry_date/completion_date` da OS (plano das duas visões, 4.2). Não dependem da vigência.
- [H] Nenhum teste existente asserta o payload exato do insert de comissão com `toEqual` (COM-60 indica `toMatchObject` em 155 ocorrências); confirmar com `grep` na implementação.

## 2. Modelo de dados

### 2.1 Colunas novas em `organizations` (uma migration aditiva, a definir: N1)

| Coluna | Tipo / default | Constraint | Uso |
|---|---|---|---|
| `commission_due_mode` | `varchar(20) NOT NULL DEFAULT 'next_month_day'` | CHECK `IN ('next_month_day','days_after')` | A = dia fixo do mês seguinte; B = N dias após o evento |
| `commission_due_day` | `smallint NOT NULL DEFAULT 5` | CHECK `BETWEEN 1 AND 28` | dia do mês da opção A |
| `commission_due_days` | `smallint NOT NULL DEFAULT 30` [D2: valor padrão de B] | CHECK `BETWEEN 0 AND 365` | N da opção B |
| `commission_due_base` | `varchar(20) NOT NULL DEFAULT 'completion'` | CHECK `IN ('completion','receipt')` | evento base (ver [D3]) |

Nomes: evitar "vigência"/`effective_from` em coluna, porque `effective_from` já significa vigência de REGRA de comissão (teste `pr16-effective-from`); o rótulo de tela é "Data de vigência", a coluna é `due_date`. Seguem o precedente da 110 (varchar + CHECK, NOT NULL com default, sem DML).

Por que 4 colunas e não um jsonb: CHECKs simples, consultáveis em SQL, auditáveis campo a campo pelo `AUDITED_FIELDS`. Dia 1 a 28 (e não 1 a 31): elimina o caso "dia 31 em fevereiro" na configuração; a função ainda faz clamp defensivo. Se o usuário quiser 29-31 [D4], o CHECK vira 1-31 e o clamp passa a ser regra visível ("último dia do mês").

Opção B precisa de uma base própria? A pergunta aberta [D3] define se `commission_due_base` existe. Recomendação: criar a coluna já no N1 (custo zero, evita nova migration), com a UI expondo só o que o usuário decidir.

### 2.2 Coluna nova em `employee_financial_records` (migration N2)

- `due_date date NULL`, `COMMENT` explicando "vigência".
- NULLABLE de propósito: (a) o `ADD COLUMN` NOT NULL sem default exigiria backfill na mesma transação e trava o rollout do código; (b) tipos `salary`, `advance`, `discount` não têm vigência; (c) código antigo (que não grava a coluna) continua inserindo durante a janela entre migration e deploy. Pode-se fechar com CHECK `NOT VALID` depois (`record_type NOT IN ('commission','bonus') OR due_date IS NOT NULL`) em fase posterior, opcional.
- Índice: `CREATE INDEX idx_efr_org_due_date ON employee_financial_records (organization_id, due_date) WHERE deleted_at IS NULL` (espelha o índice de `reference_date`). Criar `CONCURRENTLY` fora de transação em produção se a tabela for grande [H: ordem de milhares a dezenas de milhares de linhas; avaliar no impacto].
- Tipo `date` (dia BRT), e não `timestamptz`: vigência é um dia civil; evita a classe de bug da M-2 (COM-72).

### 2.3 Gravar como CÓPIA ou calcular? Recomendação única: CÓPIA gravada na geração

| Critério | Cópia (`due_date` na linha) | Calculada (da regra atual + data do evento) |
|---|---|---|
| Histórico | Preservado: mudar a regra da org não reescreve o passado | Muda retroativamente toda vez que a regra muda; quebra auditoria |
| Relatório/SQL | Filtro, ordenação e índice diretos | Depende de join em `organizations` + `service_orders` + regra por linha; sem índice |
| Backfill | Necessário (migration) | Nenhum, mas impossível representar "vigência = data do pagamento" do histórico |
| Custo | 1 coluna + 1 write point (já único, seção 1) | Lógica duplicada em TS e SQL |

Recomendo cópia: o requisito 6 (histórico pago = data do pagamento) só é representável como dado gravado. O custo (uma coluna e um ponto único de escrita) é pequeno.

## 3. Regra de cálculo

### 3.1 Função única

`lib/utils/commission-due-date.ts` (pura, sem I/O, importável por `server/` e `app/`; padrão de `lib/utils/brazil-time.ts`):

```
computeCommissionDueDate(rule: { mode, day, days }, eventDayKey: 'YYYY-MM-DD'): 'YYYY-MM-DD'
```

- Trabalha só com chaves de dia (strings) e `Date.UTC` para aritmética de calendário; NUNCA converte instante dentro da função. O CHAMADOR obtém `eventDayKey` com `dayKeyBRT(instante)` (`America/Sao_Paulo` por Intl, decisão DA-3 do documento de fuso).
- A (`next_month_day`): mês do evento + 1, dia = `min(day, últimoDiaDoMês)`. Dezembro vira janeiro do ano seguinte. Exemplos: evento 2026-11-21, dia 5 vira 2026-12-05; evento 2026-12-31 vira 2027-01-05; dia 31 com evento em janeiro vira 28/02 (ou 29/02 em bissexto).
- B (`days_after`): evento + N dias corridos (dias corridos; dias úteis = fora de escopo [D5]). Evento 2026-01-31 + 30 = 2026-03-02.
- Teste de invariantes: o resultado é sempre estritamente posterior ao evento na opção A; B com N=0 é igual ao evento.

### 3.2 Evento base e ambiguidades (decisões do usuário, não inventar)

Fato [V]: a geração automática só ocorre com a OS em status liberável (`isCommissionReleasableStatus`, guard D4, `:660-662`), então no momento da geração a OS JÁ foi concluída. `completion_date` é gravada na primeira conclusão e nunca regravada (tema B do documento de migração, 11.2); legado pode ter `null`.

- [D3] Evento base de cada opção. Proposta de partida (a confirmar): A usa a CONCLUSÃO da OS ("dia 5 do mês seguinte à conclusão", palavras do usuário); B usa conclusão OU recebimento, escolha da organização (`commission_due_base`). Se for recebimento: em modo `proporcional` existe um evento por recebimento (cada top-up tem seu recebimento, sua vigência); em modo `full` a comissão nasce na geração do plano de pagamento, sem recebimento ainda, então "recebimento" não existe como evento; só seria definido se `full` + recebimento fossem proibidos juntos ou caíssem para a conclusão. Recomendo NÃO oferecer "recebimento" no v1 (fase 1 = só conclusão) e tratá-lo em fase posterior, porque exige decidir `full` (ligado a COM-1) e gera vigência diferente por linha da mesma OS.
- [D6] Evento em data passada: se a comissão é gerada tempos depois da conclusão (plano de pagamento gerado semanas após, regeração, estorno e regerar), a vigência calculada pode já estar no passado. Opções: (a) aceitar (a comissão já nasce "vencida"); (b) piso = hoje (BRT). Recomendo (a) por ser fiel à regra e auditável; (b) mascara o atraso e muda a regra sem pedido.
- Sem `completion_date` (legado ou OS que chegou a liberada sem ela [H]): fallback `dayKeyBRT(agora)` (dia da geração) e não a entrada, para não gerar vigência incoerente com a regra. [D7] confirmar.
- Regeração manual com `referenceDate` (modo manual do modal de recálculo): hoje o `referenceDate` é a data da comissão. Recomendo que NÃO desloque a vigência (a vigência segue a regra e o evento); ver [D8].
- Recálculo que substitui pendente do mesmo funcionário: recomendo HERDAR o `due_date` do pendente removido (a comissão "antiga" não muda por causa de regra nova nem por recálculo); se não há pendente anterior, calcula pela regra vigente. Implementação: ler o `due_date` dos registros que o laço já remove (linhas ~779-831) e passar a `insertCommissionRecord`. [D9] confirmar.
- Bônus: `due_date = reference_date` (já é o vencimento via `resolveDueDate`); não usa a regra da organização [D10].

## 4. Pontos de escrita, contrato de API e telas

### 4.1 Onde a vigência é gravada

| Ponto | Arquivo | Mudança |
|---|---|---|
| Geração/top-up/recálculo/regeração (todos os chamadores) | `server/utils/service-order-commissions.ts` (`insertCommissionRecord`, `:670`) | Carregar a regra da org UMA vez por chamada de `releaseServiceOrderCommissions` (1 select em `organizations`), calcular `due_date` com `computeCommissionDueDate` e incluí-lo em `basePayload`. Herança do pendente removido conforme 3.2. |
| Bônus | `server/api/bonuses/[id]/generate.post.ts:138` | `due_date: resolveDueDate(...)` (mesmo valor de `reference_date`) |
| Pagamento individual/lote/entries | `pay.post.ts`, `pay-commissions-bulk.post.ts`, `pay-entries-bulk.post.ts` | NENHUMA. `due_date` não muda ao pagar; `payment_date` real é independente |
| Fallback de coluna ausente | mesmo padrão de `isMissingCommissionSnapshotColumn` (insert sem snapshot, `:651-657`) | Se a coluna não existir (código novo antes da migration), reinserir sem `due_date`. Ver ordem de deploy |

Mudança de regra na organização depois: nada retroativo. Só comissões geradas depois usam a regra nova (a regra é lida na geração). Auditoria: acrescentar os 4 campos a `AUDITED_FIELDS` em `organizations/index.put.ts:10` (função `normalizeAudited` precisa tratar número).

Edição manual de vigência por lançamento: FORA do requisito. Recomendada como fase futura (Fase 7, opcional): `PATCH` com permissão financeira, motivo obrigatório e auditoria; só para `pending`. Não entra na migração nem no v1.

### 4.2 Settings (GET/PUT organizations)

- GET: sem mudança de código (`select('*')`).
- PUT (`organizations/index.put.ts`): incluir as 4 colunas na lista branca (linhas 44-49); validar `mode` e `base` contra enums, `day` inteiro 1-28, `days` inteiro 0-365 (400 em pt-BR como a mensagem existente na linha 62); exigir coerência (`mode=next_month_day` ignora `days`, `days_after` ignora `day`, mas ambos persistem).
- Tela (`company.vue`): novo `UFormField` "Data de vigência da comissão" imediatamente após "Liberação de comissão" (linha 811): USelect de modo, e conforme o modo um `UInput type=number` de dia (1-28) ou de dias; tooltip explicando a regra e que "vale só para comissões geradas depois". Estender o schema zod (linha 58) e o `form` (linha 105). Defaults de tela = defaults da migration.

### 4.3 Telas e relatórios: quem muda e quem não

| Item | Muda? | O quê |
|---|---|---|
| Detalhe da OS (`OSCommissionsCard.vue`) | Sim | Linha "Vigência: dd/mm/aaaa" (formatDate sobre `due_date`, que é `date`, sem conversão de fuso) sob a descrição, ao lado de "Pago em". Tipo em `app/types/service-orders.ts`. Para comissão sem `due_date` (legado não migrado), omitir a linha |
| Relatório de Comissões, tabela (`commissions.vue:178,699`) | Sim [D0] | Trocar "Referência" por "Vigência" (`accessorKey: 'due_date'`), `sortBy` aceita `due_date` e passa a ser o padrão no lugar de `reference_date`; manter `reference_date` na linha apenas no detalhe/slideover |
| `isOldCommission`/"+45 dias" (`commissions.vue:20,244,364`; RPC `is_old`, 123:88-89; `pendingCompleted.overdue`) | Sim | Medido por `due_date` (resolve D5). Decisão confirmada em [D11]: passa a significar "vencida há mais de 45 dias", ou manter idade desde a geração? Recomendo vigência |
| Filtro "Período" na visão por pagamento (RPC `report_commissions`) | Sim | Pago: dia BRT de `payment_date` (como hoje). Pendente: `due_date` (hoje entra pela data da OS). Resolve D1 de forma nova (opção C, seção 5). Exige migration N3 que recria a função a partir do corpo da 123 SEM mudar a assinatura (lição do plano das duas visões, 3.2) |
| Bônus no filtro | Sim, trivial | Bônus pendente passa a usar `due_date` em vez de `reference_date` (iguais) |
| Exportação CSV/PDF (`export-commissions.post.ts:199,201`) | Sim | Coluna "Vigência" no lugar de "Referência" (cabeçalho e `formatOptionalDate(record.due_date ?? record.reference_date)`); filtro TS de data usa a mesma base do RPC; paridade com a tela é teste obrigatório |
| Visão Geral (comissões pendentes, `report-overview-commissions.ts`) | NÃO na v1 | Usa a competência da OS para custo estimado (tema C do documento de migração). Mudar para vigência é decisão de produto [D12] (afetaria o Custo estimado e a conciliação `commissions-overview-reconciliation.test.ts`) |
| `computeUnlaunchedCommissions`, `report_commission_base`, "a lançar" | NÃO | Dependem de OS e direito, não da vigência. Reutilizados pela Visão 2 sem mudança |
| Visão 2 "por conclusão" (plano das duas visões) | NÃO | Segue a data de conclusão da OS |

## 5. Impacto no plano das duas visões

- **D1 (pendente sem `payment_date` na visão por pagamento):** deixa de ser binário (A ou B). Com vigência existe a opção C: o período da Visão 1 filtra pagas por `payment_date` e pendentes por `due_date`. Recomendo C: resolve a ambiguidade sem "retrato" separado e dá sentido à janela ("o que vence/foi pago neste período"). O card "Pendentes (a pagar)" pode seguir sem janela (opção B) se o usuário preferir; a vigência permite ambos. Reabrir D1 com essas 3 opções.
- **D5 ("+45 dias" conta de `reference_date` ou da conclusão):** responde-se por vigência. Como `reference_date` é a ENTRADA da OS [V], a idade atual já é, na prática, "desde a entrada", e não da geração; mudar para vigência torna o sentido "vencida há 45 dias". Fecha D5 se o usuário aceitar [D11].
- **Fase "Visão 1" (Fase 1 do plano das duas visões) muda de pré-requisito:** a coluna Data na tabela e o filtro de pendentes por vigência dependem da vigência. A Fase 0 daquele plano (123 aplicada em banco local + teste de paridade SQL x TS) continua. A migration N3 desse plano substitui a "124 opcional" (D2) se a decisão de alinhar tabela e total for feita junto: uma única recriação da função, partindo do corpo da 123.
- **Nova ordem sugerida:** F0 decisões e 123 em banco local; **V1-V3 (vigência: dados, escrita, telas)**; depois Fase 1 (abas e Visão 1 com período por pagamento/vigência); Fases 3 a 5 inalteradas (a Visão 2 não depende da vigência); Fase 6 (limpeza) por último. Se o usuário preferir não bloquear a Fase 1, ela pode ir antes mantendo a regra atual de D1 e o filtro por vigência entra como mudança da RPC em V4.
- Espelho TS da RPC (`tests/support/report-commissions-reference.ts`) muda junto com a N3.

## 6. Migration de histórico (planejada; NÃO criar nem aplicar agora)

Ordem de arquivos (números a definir; cada um com rollback manual em `supabase/rollbacks/`):

- **N1** colunas em `organizations` (aditiva, sem DML).
- **N2** `employee_financial_records.due_date` + índice + backfill (ou backfill em arquivo próprio N2b para poder reaplicar/reverter separado; recomendo N2b separado porque DML e DDL têm ritmos de validação diferentes).
- **N3** recriar `report_commissions` (corpo da 123, mesma assinatura) usando `due_date`.

### 6.1 Regra do backfill (requisito 6)

Para `record_type IN ('commission','bonus')` (ver [D10] sobre bônus), `due_date IS NULL`:

```
due_date = CASE
  WHEN payment_date IS NOT NULL THEN (payment_date AT TIME ZONE 'America/Sao_Paulo')::date
  WHEN record_type = 'bonus'    THEN reference_date
  ELSE (date_trunc('month', reference_date) + interval '1 month' + interval '4 days')::date   -- dia 5 do mês seguinte
END
```

- `payment_date` real não é alterada. `AT TIME ZONE 'America/Sao_Paulo'` sobre `timestamptz` dá o dia BRT (mesmo fuso nomeado da migration 111 e do utilitário; sem offset fixo).
- Dia 5 vem do padrão da regra (A, dia 5); hardcoded no backfill porque é histórico e não depende da configuração da org (que pode ser nula/alterada). [D13] confirmar que o backfill é fixo (dia 5) e não a regra atual de cada org.
- Pendente com `payment_date` (anomalia) e `paid` sem `payment_date` caem nos ramos naturais (a regra acima é por presença de data, como o requisito pede); contar essas anomalias na consulta de impacto.
- Registros cancelados/excluídos (`deleted_at IS NOT NULL`): RECOMENDO preencher também (mesma regra), para a coluna ser total e relatórios históricos de excluídos (detalhe `[id].get.ts`) não verem `null`. Sem custo adicional relevante. Alternativa: deixá-los `NULL`; o relatório já os ignora. [D14] opcional.
- `salary`, `advance`, `discount`: ficam `NULL`.

### 6.2 Propriedades exigidas

- **Idempotência:** `ADD COLUMN IF NOT EXISTS`; `UPDATE ... WHERE due_date IS NULL AND record_type IN (...)`; reexecutar não altera linhas já preenchidas. Índice com `IF NOT EXISTS`.
- **Fuso:** só `America/Sao_Paulo` nomeado.
- **Volume/lock:** `ADD COLUMN` nullable sem default é metadado (instantâneo, `ACCESS EXCLUSIVE` por milissegundos). O `UPDATE` único mantém `ROW EXCLUSIVE` (leituras e escritas continuam) mas reescreve todas as linhas afetadas (bloat e WAL). Para dezenas de milhares de linhas, um único UPDATE em janela de baixo uso é aceitável; acima disso, lotes por `organization_id` (ou por faixa de `id`) em transações curtas. Medir o volume antes (6.4). Se existir trigger de `updated_at` [H], o UPDATE alteraria `updated_at` de todas as linhas: preferir `SET session_replication_role`? NÃO (privilégio e risco). Alternativa: aceitar o `updated_at` alterado e documentar, ou verificar no banco antes. Confirmar na validação local.
- **Índice:** em produção, `CREATE INDEX CONCURRENTLY` não roda dentro de transação de migration; separar em arquivo próprio ou criar manualmente (runbook). Em tabela pequena, índice simples no N2 serve.
- **Ordem de deploy vs código (decisão: migration ANTES do código, código tolerante):** (1) N1 e N2 (aditivas, código antigo ignora as colunas); (2) deploy do código que grava `due_date` (com fallback se a coluna faltasse) e lê com `due_date ?? reference_date`; (3) N2b backfill (qualquer ponto depois de (1); idealmente ANTES de (4)); (4) N3 (RPC) + deploy das telas que usam a coluna. Linhas geradas entre (1) e (2) ficam com `NULL` e são cobertas por reexecutar o N2b (idempotente) logo após (2). Nunca subir a tela de relatório que ordena/filtra por `due_date` antes do N2b (linhas nulas somem do filtro).
- **Rollback manual:** `supabase/rollbacks/<N2b>.down.sql`: o backfill só preencheu uma coluna nova; rollback = `UPDATE ... SET due_date = NULL` (se N2b isolado) ou `DROP COLUMN due_date`+índice (N2), `DROP COLUMN`s do N1, e recriar a função com o corpo da 123 (N3 down). Sempre voltar o código antes. `due_date` preenchida pelo código novo após o deploy se perde no DROP (aceito: é derivável).
- **Acoplamento com a M-2 (COM-72):** a 111 muda o tipo de `payment_date`; o backfill usa `payment_date` como `timestamptz`. Se a 111 NÃO estiver aplicada no banco onde N2b rodar, o cast falha ou calcula errado. Pré-condição explícita: 111 aplicada (e o deploy da PR-15a feito) antes do N2b.

### 6.3 Risco de dados do backfill (R3)

Como `reference_date` = data de entrada [V], "dia 5 do mês seguinte à `reference_date`" para pendentes antigos significa "mês seguinte à ENTRADA", não à conclusão, enquanto a regra futura é "mês seguinte à CONCLUSÃO". Uma OS entrada em outubro e concluída em dezembro terá vigência 5/novembro (anterior à conclusão). Consequência: pendentes antigos aparecem já "vencidos". Alternativa tecnicamente melhor (não reabre o requisito, é pergunta): usar `COALESCE(completion_date da OS, reference_date)` no ramo sem pagamento. [D15] decidir antes de aplicar; a consulta de impacto 6.4 (item 4) mede a diferença.

### 6.4 Consultas de impacto (somente leitura; rodar por organização, em produção só com autorização)

1. Distribuição: `SELECT record_type, status, (payment_date IS NOT NULL) AS tem_pgto, (deleted_at IS NOT NULL) AS excluido, COUNT(*), SUM(amount) FROM employee_financial_records GROUP BY 1,2,3,4;`
2. Volume do UPDATE: contagem de linhas com `record_type IN ('commission','bonus') AND due_date IS NULL` (e tamanho da tabela, `pg_total_relation_size`).
3. Anomalias: `paid` sem `payment_date`; `pending` com `payment_date`.
4. Divergência R3: pendentes cuja `reference_date` e `COALESCE(o.completion_date, o.entry_date)` caem em meses diferentes, com soma.
5. Pós-backfill: `COUNT(*) WHERE record_type IN (...) AND due_date IS NULL` = 0 (ou só o excluído, se [D14]); pagos com `due_date <> (payment_date AT TIME ZONE 'America/Sao_Paulo')::date` = 0; pendentes com `due_date <> dia 5 do mês seguinte` = 0.
6. Impacto no relatório: comparar, para um período fechado, o total do card "Pendentes" e "+45 dias" antes e depois (base `reference_date` x `due_date`).

## 7. Testes

| Camada | Teste | Observação |
|---|---|---|
| Unit (mais barato) | `tests/fast/utils/commission-due-date.test.ts`: A em dia 5, dia 28; dia 31 clamp (jan→fev, ano bissexto 2028-02-29 e não bissexto 2027-02-28); virada de ano (dez→jan); B com N=0, N=30 atravessando fim de mês e de ano; evento às 22:00/23:30 BRT e 02:30Z no dia seguinte (via `dayKeyBRT` + função) rodando em `TZ=UTC` e `America/Sao_Paulo` (`tests/support/tz.ts`); invariante A > evento | Núcleo da regra |
| Handler/engine (fake) | `releaseServiceOrderCommissions` grava `due_date` com a regra da org (A e B), herda do pendente substituído, não muda ao pagar, bônus = `reference_date`, coluna ausente cai no fallback | Fake em `tests/support/fake-supabase.ts`; precisa linha de `organizations` com as colunas (`tests/support/organizations-fixture.ts`) |
| Handler PUT org | valida enums/limites, rejeita dia 0/29, 400 pt-BR, auditoria dos campos | Estende teste existente de `organizations` |
| Estático | `company.vue` tem o campo; `OSCommissionsCard.vue` exibe vigência; `commissions.vue` sem "Referência" na tabela | Padrão dos testes estáticos atuais |
| Relatório | atualizar `reports-overview-commissions`/`commissions-report-*` (espelho `tests/support/report-commissions-reference.ts`) para `due_date`; paridade export x tela | Quebram: `commissions-report-datefield.test.ts` (6 já falham; reescreve no plano das duas visões), testes que fixam `sortBy=reference_date` e `isOld` por `reference_date` [H] |
| Existentes que podem quebrar | fixtures/inserts de comissão sem `due_date` (benigno se a coluna é opcional); asserções de `toEqual` no payload de insert [H]; `commissions-overview-reconciliation` NÃO deve mudar | Rodar `tests/fast` focado em `commissions/` e `reports/` |
| SQL que o fake NÃO executa | `tests/db/commission-due-date-migration.test.ts` no padrão de `tests/db/payment-date-timestamptz-migration.test.ts` (Postgres local, pulado sem `AUDIT_PG_URL`): semeia pago às 21:30 BRT, pago 00:30 BRT, pendente de dezembro, bônus, excluído, anomalias; roda N2b duas vezes (idempotência); confere resultados e o rollback | Obrigatório antes de produção; manual (`pnpm exec vitest run --project db`) |
| SQL da RPC (N3) | extensão de `tests/db/report-commissions.sql.test.ts` previsto no plano das duas visões: paridade SQL x espelho TS por `due_date` | Reaproveita a mesma infra |

## 8. Plano de entrega em fases

| Fase | Escopo | Arquivos | Migration? | Critério de aceite | Risco | Rollback |
|---|---|---|---|---|---|---|
| V0 | Decisões [D0..D15] e consultas de impacto 6.4 (autorizadas) | só docs | Não | Decisões registradas; impacto medido | Decidir com dado errado | n/a |
| V1 | Função de cálculo + testes unit | `lib/utils/commission-due-date.ts`, `tests/fast/utils/commission-due-date.test.ts` | Não | Todos os casos da seção 7 passam em UTC e BRT | Baixo | Reverter commit |
| V2 | Dados: N1 (org) + N2 (coluna+índice), sem backfill | 2 migrations + 2 rollbacks, `tests/db/...` | Sim | Aplica e reverte limpo em banco local; código antigo segue funcionando | Índice em tabela grande | `.down.sql` |
| V3 | Escrita + settings: gravar `due_date` na geração e bônus; PUT e tela de configurações; auditoria | `service-order-commissions.ts`, `bonuses/[id]/generate.post.ts`, `organizations/index.put.ts`, `company.vue`, testes | Depende de V2 | Comissão nova tem `due_date` conforme regra; PUT valida; tela salva | Fallback de coluna ausente; regra lida por chamada (1 select extra) | Reverter commit (coluna fica sem uso) |
| V4 | Backfill N2b (reexecutável) | 1 migration + rollback + teste db | Sim | 6.4 itens 5 zerados; payment_date intacto | UPDATE grande; R3 (data-base) | `.down.sql` (SET NULL) |
| V5 | Telas: detalhe da OS, coluna Vigência no relatório, "+45 dias" e filtro de pendentes por vigência, exportação | `OSCommissionsCard.vue`, `commissions.vue`, `CommissionsFilters.vue`, `export-commissions.post.ts`, N3 (RPC) + espelho TS | Sim (N3) | Tabela, cards, CSV/PDF consistentes; paridade SQL x TS | Mudança visível de "+45 dias"; RPC (assinatura inalterada) | `.down.sql` da N3 (corpo da 123) + reverter código |
| V6 | (Opcional) Visão Geral por vigência [D12] | `report-overview-commissions.ts` | Não | Conciliação ajustada | Muda custos mostrados | Reverter commit |
| V7 | (Futuro) edição manual de vigência por lançamento | novo endpoint + modal | Não | auditoria e motivo | Abuso/manipulação | Reverter commit |

Dependem de migration: V2, V4, V5. V1 e V3 (código) não dependem para desenvolver, mas V3 só funciona em ambiente com V2.

### Veredito

**GO para V1 e V2** (função pura testada e colunas aditivas: sem efeito em dados ou telas), condições:
1. Fechar antes de V2: [D3] (evento base; não criar UI de "recebimento" sem decidir), [D4] (dia 1-28 ou 1-31) e o padrão de N em [D2], porque viram CHECKs.
2. Migration 111 (M-2) aplicada e código PR-15a em produção antes de qualquer backfill (V4).
3. Manter as colunas nullable; nenhum NOT NULL em V2.

**NO-GO para V4 (backfill) e V5 (telas)** até: R3/[D15] decidido, consulta de impacto 6.4 executada e teste `tests/db` verde, e a migration 123 aplicada e validada (o plano das duas visões já a exige).

## 9. Perguntas abertas (decisões do usuário)

- [D0] "Relatório da OS" = relatório de Comissões? (suposição).
- [D1] Reabrir D1 do plano das duas visões com a opção C (pagas por pagamento, pendentes por vigência).
- [D2] Valor padrão de N da opção B (proposto 30; só placeholder para o NOT NULL).
- [D3] Evento base: A usa só conclusão? B permite escolher conclusão OU recebimento? Em modo `full` não há recebimento na geração: o que fazer? (recomendo v1 só conclusão).
- [D4] Dia da opção A: 1-28 (recomendado) ou 1-31 com "último dia do mês"?
- [D5] B em dias corridos (proposto) ou úteis?
- [D6] Vigência calculada já no passado: aceitar (recomendado) ou piso em hoje?
- [D7] OS sem `completion_date`: usar o dia da geração (proposto) ou outra data?
- [D8] Regeração manual com data de referência: a vigência acompanha (não, recomendado) ou usa a data informada?
- [D9] Recálculo de pendente: herdar a vigência do removido (recomendado) ou recalcular pela regra vigente?
- [D10] Bônus: vigência = vencimento do bônus (`reference_date`), fora da regra da org? Entra no backfill (sim, proposto)?
- [D11] "+45 dias" = vencida há mais de 45 dias pela vigência (recomendado) ou idade desde a entrada (hoje)?
- [D12] Visão Geral (custo estimado) deve passar a usar vigência?
- [D13] Backfill fixo no dia 5 (proposto) ou conforme a regra de cada organização?
- [D14] Backfill de registros excluídos: preencher (proposto) ou deixar nulo?
- [D15] Backfill sem pagamento: "mês seguinte à `reference_date`" (pedido) ou à conclusão da OS (melhor semanticamente; `reference_date` é a entrada)?

## 10. Riscos e hipóteses

- R1 [V] A vigência de comissões antigas pendentes será "mês seguinte à entrada" e muitas aparecerão já vencidas; comunicar.
- R2 [V] Mudança da base de "+45 dias" altera números visíveis de "Pendentes há +45 dias".
- R3 (6.3) divergência entre a data-base do backfill e a da regra futura.
- R4 [H] Trigger de `updated_at` altera todas as linhas no UPDATE do backfill; verificar no banco.
- R5 [H] Tabela grande exigir índice `CONCURRENTLY` fora de transação.
- R6 [V] Há dois "defaults" de modo de liberação (DB `full`; engine usa `proportional` quando a OS não tem modo, `service-order-commissions.ts:659`); não replicar essa assimetria nas novas colunas (usar o default do banco e `NOT NULL`).
- R7 [H] Testes que fixam `reference_date` como ordenação padrão ou como base de `is_old` quebrarão e devem ser atualizados junto.
- R8 [V] 123 ainda não aplicada em nenhum banco: N3 parte do corpo da 123, nunca da 121.
- R9 Fase V3 adiciona 1 `select` em `organizations` por chamada de liberação (custo baixo; pode reutilizar a consulta de modo quando existir).

## 11. Andamento da implementação (2026-11-21)

| Fase | Estado |
|---|---|
| V1 função de cálculo | Feita (`lib/utils/commission-due-date.ts`) |
| V2 dados | Feita: migrations 124 (organização) e 125 (`due_date`); NÃO aplicadas |
| V3 escrita | Feita na geração (`service-order-commissions.ts`); telas por outro desenvolvedor |
| V4 backfill | Feita: migration 126 + rollback com corte por `created_at`; NÃO aplicada. Validada só em BEGIN/ROLLBACK local |
| V5 servidor | Feita: migration 127 (`report_commissions`), endpoint, exportação (coluna VIGÊNCIA), espelho TS, testes `commissions-report-due-date.test.ts` e `tests/db/report-commissions.sql.test.ts`. Telas (tabela, cards, seletor) pendentes |
| V6/V7 | Não iniciadas |

Decisões aplicadas (padrões do product-owner; o usuário pode sobrescrever): D15 backfill por `reference_date`; D13 dia 5 fixo; D14 preenche excluídos e cancelados; D10 bônus sem `due_date` no backfill, relatório usa `COALESCE(due_date, reference_date)`; D11 "+45 dias" por vigência (campos `pendingOverdue` e `pendingCompleted.overdue` mantidos); D8 regeração manual não altera a vigência; D1 janela dos pendentes inalterada.

Contrato do relatório: `items[].due_date` = vigência efetiva (sobrescreve o valor cru) e `items[].due_date_is_stored` (boolean); `dateField` aceita `payment` (padrão), `completion`, `entry`, `due` (canônico) e `generation` (alias de `due`); `sortBy=date` segue a vigência nesses dois.
