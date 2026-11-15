# US-14 (P1-9): análise de impacto da M-2 (`employee_financial_records.payment_date` de `date` para `timestamptz`)

- Data: 2026-11-15. Autor: data-integrity-auditor. Modo: somente leitura do repositório (sem produção, sem execução de migration, sem alteração de código/schema/dados).
- Contexto: `docs/product/comissoes-priorizacao.md` (P1-9, US-14, D-11), `docs/engineering/comissoes-plano-implementacao.md` (4.10, 5, 5.1, Q-H).
- Legenda: **[V]** verificado no código (arquivo:linha); **[H]** hipótese a confirmar em teste/ambiente; **[I]** inferência/recomendação.
- Decisões aplicadas: Q-H (agrupamento por dia em `America/Sao_Paulo` fixo; exibição do horário individual no fuso do navegador); D-11 (os 186 pagamentos deslocados NÃO são corrigidos); antigos migrados para 12:00 de Brasília.

---

## 0. Resumo executivo

1. **[V] Nenhum objeto de banco depende do tipo da coluna**: sem view, função, índice, CHECK ou RLS sobre `payment_date` (só a definição em `supabase/migrations/20240101000020_create_employee_financial_records.sql:35`; índices 93-118 não incluem a coluna; RLS 133-156 filtra só `organization_id`; trigger 123-126 só toca `updated_at`). Nenhuma migration posterior (054, 078, 084, 085) toca a coluna.
2. **[V] Nenhum filtro no banco sobre `payment_date`** (não há `.gte/.lte/.eq('payment_date', ...)` em `server/`). Todo filtro por dia é feito em JS depois de `fetchAllOrganizationRows`, numa função única (`server/utils/commission-date-filter.ts`). Isso torna a mudança barata no back.
3. **RISCO MAIOR [V+I] (bloqueante para a ordem de deploy):** após a M-2, qualquer escrita que continue mandando `'YYYY-MM-DD'` é interpretada pelo Postgres como **00:00 no TimeZone da sessão** (Supabase/PostgREST usa UTC por padrão [H]) = **21:00 do dia anterior em BRT**. Exibido no navegador/agrupado em BRT, **todo pagamento novo cairia no dia anterior** (regressão pior que o bug atual, que só afeta pagamentos após 21h). Hoje há 4 caminhos que gravam `'YYYY-MM-DD'` (seção 1.1). Portanto: **o código compatível precisa ir para produção ANTES da M-2**.
4. **RISCO MAIOR [V]:** todos os formatadores do front que exibem `payment_date` fazem `split('-')`; com o valor retornado pelo PostgREST (`2026-11-15T15:00:00+00:00`) eles exibem lixo (`15T15:00:00+00:00/11/2026`). Mesmo efeito no servidor: `toDay` corta os 10 primeiros caracteres (dia **UTC**, não BRT), `formatOptionalDate` usa o fuso do processo Node, e o histórico da OS corta o prefixo `YYYY-MM-DD`.
5. **[I] Estratégia recomendada:** gravar sempre um ISO **com offset de Brasília** (`2026-11-15T21:30:00-03:00`). Esse formato funciona nos dois schemas: em `timestamptz` grava o instante exato; em `date` o Postgres descarta hora/offset e grava o dia BRT [H: confirmar em `tests/db`]. Isso corrige P1-9 já antes da M-2 e elimina a janela de incompatibilidade.
6. **[I] ALTER em uma etapa é suficiente**: a reescrita da tabela com `ACCESS EXCLUSIVE` dura segundos para o volume esperado (demo: 2.309 linhas, `supabase/seeders/demo/demo.meta.json:34`; volume de produção a medir com a query V-0). Duas etapas (coluna nova, cópia, troca) não compensam a complexidade.

---

## 1. Inventário de leituras e escritas de `employee_financial_records.payment_date`

Nota: `payment_date` também existe em outras tabelas (`service_order_installments`, `purchases`, `billing_invoices`, `subscriptions.next_payment_date`) e esses usos **não** são afetados pela M-2 [V]: `server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts`, `process-payment.post.ts`, `down-payment.post.ts`, `receive-extra-payment.post.ts`, `service-order-receipt-reversal.ts:142,162`, `purchases/**`, `admin/**`, `billing/**`, `stripe/**`, `app/pages/admin/**`, `app/pages/app/products/purchases.vue`, `OSInstallmentsCard.vue`.

### 1.1 Escritas

| # | Arquivo:linha | O que grava hoje | Efeito após M-2 sem mudança de código | Ação |
|---|---|---|---|---|
| W1 | `server/api/reports/commissions/[id]/pay.post.ts:57` (valor), `:97` (reserva) | `normalizeIsoDateOrNull(body.paymentDate)` (`:19-26`: aceita `YYYY-MM-DD` ou converte qualquer data para **dia UTC** via `toISOString`) ou `new Date().toISOString().split('T')[0]` (**dia UTC**: origem do P1-9) | `'YYYY-MM-DD'` vira 00:00 UTC = 21:00 BRT do dia anterior [V+H] | Gravar instante: "agora" = instante real; dia escolhido = 12:00 BRT desse dia (seção 3) |
| W2 | `server/api/reports/commissions/[id]/pay.post.ts:116` (`due_date`), `:148` (`transaction_date`), `:194` (histórico) | mesmo `paymentDate` | colunas `date`: continuam recebendo o dia UTC (bug P1-9 permanece) | Derivar dia BRT do instante (seção 3) |
| W3 | `server/api/reports/commissions/[id]/pay.post.ts:249` | `payment_date: null` no desfazer | sem efeito | nenhuma |
| W4 | `server/api/financial/pay-commissions-bulk.post.ts:80-82` (`today` UTC, `dataPagamento`, `dateStrategy`), `:131-133` (`reference_date` ou `dataPagamento`), `:140` (reserva) | `'YYYY-MM-DD'` | igual a W1 | igual a W1; `reference_date` → 12:00 BRT do dia |
| W5 | `server/api/financial/pay-commissions-bulk.post.ts:170` (`due_date`), `:195` (`transaction_date`), `:220`/`:321` (histórico) | mesmo valor | igual a W2 | igual a W2 |
| W6 | `server/api/financial/pay-commissions-bulk.post.ts:269` | restaura `registro.payment_date` lido do banco | ok nos dois schemas (devolve o mesmo literal lido) [V] | nenhuma; teste BLK-14 deve cobrir valor ISO |
| W7 | `server/api/financial/pay-entries-bulk.post.ts:63` (`today` UTC), `:138-142` (sincroniza registro do funcionário ao pagar a despesa vinculada), `:187` (histórico) | `'YYYY-MM-DD'` UTC | igual a W1 (este caminho é fácil de esquecer: não está nos arquivos de comissão) | Gravar instante real; histórico com dia BRT |
| W8 | `server/api/financial/pay-entries-bulk.post.ts:114` | `transaction_date: lancamento.due_date || today` | coluna `date`, fora da M-2; `today` é dia UTC | [I] mesma correção do `today` (dia BRT) |
| — | `server/api/bonuses/[id]/generate.post.ts:136-152` | insere bônus `pending` **sem** `payment_date` | sem efeito [V] | nenhuma |

Não há outros escritores [V] (grep de `payment_date` em `server/`, `lib/`, `supabase/functions` restrito à tabela). `supabase/seeders` não contém `payment_date` [V].

### 1.2 Leituras e exibições

| # | Arquivo:linha | Como lê | Efeito com `timestamptz` (PostgREST devolve `2026-11-15T15:00:00+00:00`) [H no formato exato] | Ação |
|---|---|---|---|---|
| R1 | `server/utils/commission-date-filter.ts:23-27` (`toDay`), `:37-38` (dateField=payment) | `slice(0, 10)` + `T00:00:00` local | pega o **dia UTC**: pagamento 21:30 BRT de 15/11 é filtrado como 16/11 (o mesmo erro do P1-9, agora no filtro) | Converter instante → chave de dia em `America/Sao_Paulo`; `YYYY-MM-DD` puro continua como dia |
| R2 | `server/utils/commission-date-filter.ts:51-58` (`commissionSortDate`) | string crua para `localeCompare` | ordenação por ISO UTC é cronológica correta; durante a janela (mistura `date`/ISO) também é consistente no prefixo | [I] devolver o instante normalizado (ISO UTC) para não misturar formatos |
| R3 | `server/api/reports/commissions.get.ts:56` (`parseDateRange`), `:98` (filtro), `:221` (sort) | usa R1/R2 | herda R1 | só via R1 |
| R4 | `server/api/reports/export-commissions.post.ts:112` (filtro), `:170` (sort), `:197` (`formatOptionalDate(record.payment_date)`) | R1/R2 + `server/utils/report-helpers.ts:266-275` | `formatOptionalDate` com `T` faz `new Date(iso)` + `Intl.DateTimeFormat('pt-BR')` **sem `timeZone`**: usa o fuso do processo Node (produção provavelmente UTC [H]) → dia errado após 21h BRT | Formatar com `timeZone: 'America/Sao_Paulo'` (exportação é documento; usar fuso fixo, coerente com Q-H) |
| R5 | `server/utils/report-helpers.ts:14-37` (`parseDateStart/End`, `parseDateRange`) | `new Date('YYYY-MM-DDT00:00:00')` no fuso do Node | Comparação atual é "dia local vs dia local"; correta só se R1 produzir o mesmo tipo de valor | [I] Comparar **chaves de dia** (`'YYYY-MM-DD'` string) em vez de `Date`, eliminando a dependência do TZ do servidor |
| R6 | `server/api/reports/commissions/[id].get.ts:306,324` | devolve `payment_date` cru como `paymentDate` | front recebe ISO | só front (F2) |
| R7 | `server/utils/employee-commission-report.ts:255` | devolve `String(record.payment_date)` como `paymentDate` | idem; filtros desse relatório usam `reference_date`/`entry_date` (`:144`, `:222-223`), não `payment_date` [V] | só exibição |
| R8 | `server/utils/employee-report.ts:174-208` | filtra por `entry_date`/`reference_date` | não usa `payment_date` [V] | nenhuma |
| R9 | `server/api/bonuses/[id]/financial-records.get.ts:57,94` | devolve `payment_date` cru | idem | só front (F3) |
| R10 | `server/api/service-orders/[id].get.ts:48` (`select('*')` das comissões) | cru para o front | idem | só front (F4) |
| R11 | Histórico da OS: `server/utils/os-history/events.ts:184-189` (`snapshotDate`: regex do prefixo `YYYY-MM-DD`), `:395` (`payment_date: snapshotDate(p.paymentDate)`); `server/utils/os-history/render.ts:76-79,124,257,448` | recebe o `paymentDate` passado pelo handler (W1/W4/W7), não lê a coluna | se o handler passar ISO UTC, grava o **dia UTC** no payload | Handlers passam a **chave de dia BRT** ao evento; payload continua `YYYY-MM-DD` (eventos antigos permanecem válidos) |
| R12 | Agrupamentos por dia | `reports/commissions.get.ts:162-186` agrupa por funcionário e status, **não por dia** [V] | não há agrupamento diário de `payment_date` hoje [V] | Q-H vale para filtros por período e qualquer total por dia futuro: usar R1 |
| R13 | `server/api/employees/[id]/export-commissions.post.ts` | não exporta `payment_date` [V] (grep sem ocorrência) | nenhum | nenhuma |

### 1.3 Front (exibição e entrada)

| # | Arquivo:linha | Hoje | Efeito com ISO | Ação |
|---|---|---|---|---|
| F1 | `app/pages/app/reports/commissions.vue:214-218` (`formatDate` com `split('-')`), `:591` | `dd/mm/aaaa` | exibe `15T15:00:00+00:00/11/2026` [V lógica] | Novo formatador para instante no fuso do navegador (data e, se desejado, hora), com fallback para `YYYY-MM-DD` |
| F2 | `app/components/reports/commissions/CommissionsDetailSlideover.vue:99-104`, `:301`, `:645` | `split('-')` | idem | idem |
| F3 | `app/pages/app/financial/bonuses/[id].vue:139-144`, `:823` | `split('-')`, devolve o valor cru se falhar | idem | idem |
| F4 | `app/components/service-orders/detail/OSCommissionsCard.vue:6,129` via `app/utils/service-orders.ts:102-108` | `split('-')` | idem (atenção: `formatDate` de `utils/service-orders.ts` é usado por parcelas e outras datas `date`; NÃO alterar a semântica dele, criar função nova) | função nova só para `payment_date` |
| F5 | `app/components/reports/commissions/CommissionsPayConfirmModal.vue:26` (`todayIso = new Date().toISOString().split('T')[0]`), `:58-61` | "hoje" calculado em **UTC no navegador**: após 21h BRT o front já manda o dia seguinte | mesma origem do P1-9 do lado do cliente | Opção "hoje": não mandar data (servidor usa o instante); opção "data de referência": mandar `YYYY-MM-DD` e o servidor converte para 12:00 BRT |
| F6 | `app/components/reports/commissions/CommissionsBulkPayModal.vue:33,58` + `commissions.vue:293-299` | envia `dateStrategy` (`today`/`reference_date`), sem data | ok; servidor decide | só servidor (W4) |
| F7 | Tipos: `app/composables/useCommissionsReportList.ts:9`, `server/api/reports/commissions.get.ts:16`, `export-commissions.post.ts:21`, `commissions/[id].get.ts:80`, `employee-commission-report.ts:16`, `bonuses/[id]/financial-records.get.ts:20`, `commission-date-filter.ts:18`, `app/types/service-orders.ts:109,123` [V; 123/109 são de parcelas/comissão da OS, confirmar] | `string \| null` | continua `string` (ISO) | [I] comentar no tipo "instante ISO ou `YYYY-MM-DD` legado" |

Não há entrada de hora pelo usuário: só "hoje" ou "data de referência" [V]. Não há DatePicker para `payment_date` de comissão [V] (os `UiDatePicker` de `DownPaymentModal`, `PaymentModal`, `ExtraPaymentModal` são de recebimento da OS, outra tabela).

---

## 2. Outros `record_type` na mesma coluna

- CHECK permite `salary`, `commission`, `advance`, `bonus`, `discount` (`..._020...sql:69-70`) [V].
- **Somente `commission` e `bonus` são criados/pagos pelo código** [V]: grep por `'salary'`, `'advance'`, `'discount'` em `server/`, `app/`, `lib/` não encontra escritores desses tipos (o único `discount` é de OS, `service-orders/index.post.ts:150`). Linhas desses tipos em produção, se existirem, vieram de fora do app [H: medir com V-0].
- `bonus`: pago por W4 (`ELIGIBLE_RECORD_TYPES = {'commission','bonus'}`, `pay-commissions-bulk.post.ts:22`), por W1 (não filtra `record_type`, `pay.post.ts:44-53`) e por W7 (despesa vinculada). Exibido em R9/F3 e no relatório (R1, `dateField=payment` também filtra bônus). Recebe exatamente o mesmo tratamento; nenhum efeito específico.
- `salary/advance/discount`: a migração converte as linhas iguais às demais (12:00 BRT, dia preservado). Sem leitor específico. Efeito: nenhum [V/I].

---

## 3. Despesa e extrato vinculados (`date`)

- Tipos [V]: `financial_transactions.due_date date NOT NULL` (`..._021...sql:22`); `bank_account_statements.transaction_date date NOT NULL` (`..._022...sql:22`). Permanecem `date`.
- **Regra proposta [I]**: a partir do instante do pagamento `t`, gravar `dia = (t AT TIME ZONE 'America/Sao_Paulo')::date`, calculado no Node com `Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })` (mesmo padrão já usado em `server/api/reports/dashboard-stats.get.ts:46-61`). Assim despesa, extrato, `payment_date` (exibido em BRT) e histórico da OS mostram o mesmo dia.
- Data escolhida pelo usuário (`reference_date`): `t = <dia>T12:00:00-03:00`; dia gravado = o próprio dia escolhido.
- [I] Não passar o ISO cru para `due_date`/`transaction_date`: o cast `text → date` descartaria o offset e usaria o dia do literal; com ISO em UTC (`...Z`) isso daria o dia UTC. Sempre passar a chave de dia BRT.
- Fora do escopo, mas mesmo defeito: `pay-entries-bulk.post.ts:63` (`today` UTC usado em `:114`) e os `new Date().toISOString().split('T')[0]` de recebimentos da OS e compras (`installments/[installmentId]/pay.post.ts:49`, `process-payment.post.ts:149`, `down-payment.post.ts:67`, `receive-extra-payment.post.ts:69`, `purchases/[id]/pay.post.ts:37`) [V]. Registrar como achado separado; não mexer na US-14 salvo decisão.

---

## 4. Fuso: riscos e plano por ponto

| Risco | Evidência | Plano |
|---|---|---|
| TZ do processo Node em produção desconhecido | testes forçam `process.env.TZ = 'America/Sao_Paulo'` (`vitest.config.ts:5`) [V]; produção [H] provavelmente UTC | Nenhum cálculo de dia pode depender do TZ do processo: usar sempre `Intl` com `timeZone: 'America/Sao_Paulo'`. Testes T1 devem rodar também com `TZ=UTC` (senão o teste passa no fuso certo e falha em produção) |
| TimeZone da sessão do Postgres/PostgREST | padrão Supabase `UTC` [H] | Nunca gravar `YYYY-MM-DD` sem hora em `timestamptz`; sempre ISO com offset explícito. Na migration, usar `AT TIME ZONE 'America/Sao_Paulo'` explícito (não depende da sessão) |
| Formato devolvido pelo PostgREST | `timestamptz` serializado com offset da sessão, ex. `+00:00` [H] | Leitores aceitam qualquer ISO (`new Date(v)`) e também `YYYY-MM-DD` legado |
| Limites do dia no filtro | `toDay` usa dia UTC (R1); `parseDateRange` usa `Date` local (R5) | Comparar chaves `YYYY-MM-DD` em BRT: `from <= diaBRT(v) <= to`. Para `YYYY-MM-DD` puro, chave = o próprio valor. Equivale a `[from 00:00 BRT, to+1 00:00 BRT)` sem erro de 23:59:59.999 |
| Exibição no navegador (Q-H) | F1-F4 | Data/hora individual no fuso do navegador; totais e filtros em BRT fixo. Consequência aceita: usuário em outro fuso pode ver um pagamento das 23:30 BRT com data do dia seguinte ao do filtro; documentar no tooltip/legenda [I] |
| Horário de verão | Brasil sem DST desde 2019; `-03:00` fixo hoje | Calcular offset com `Intl` (não fixar `-03:00` em código de produção) ou aceitar o fixo documentado [decisão em aberto DA-3] |
| Migração 12:00 BRT | dia preservado em qualquer fuso de -11 a +11 | ok; navegador em fuso muito distante (≥ UTC+12) veria o dia seguinte [I, irrelevante] |

---

## 5. Migration M-2 proposta (para o developer escrever; NÃO executada)

Número: próximo após `20240101000110_add_commission_release_mode_to_organizations.sql` (último existente [V]); se a M-1 entrar antes, usar o seguinte. Nome sugerido: `2024010100011X_alter_employee_financial_records_payment_date_timestamptz.sql`.

### 5.1 Up (idempotente)

```sql
-- M-2 (US-14): payment_date date -> timestamptz. Linhas antigas: 12:00 America/Sao_Paulo do mesmo dia.
-- D-11: nenhum dia é corrigido. Idempotente: só altera se a coluna ainda for date.
SET lock_timeout = '5s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employee_financial_records'
      AND column_name = 'payment_date' AND data_type = 'date'
  ) THEN
    ALTER TABLE public.employee_financial_records
      ALTER COLUMN payment_date TYPE timestamptz
      USING ((payment_date + time '12:00') AT TIME ZONE 'America/Sao_Paulo');
  END IF;
END $$;

COMMENT ON COLUMN public.employee_financial_records.payment_date IS
  'Instante do pagamento (timestamptz). Dia contábil = (payment_date AT TIME ZONE ''America/Sao_Paulo'')::date. Registros anteriores à US-14: 12:00 BRT do dia original (D-11: sem correção).';
```

Notas [V/I]: `date + time` gera `timestamp` sem fuso; `AT TIME ZONE 'America/Sao_Paulo'` interpreta como BRT e devolve `timestamptz` (independe do TimeZone da sessão). NULL continua NULL. Reescreve a tabela e os 6 índices sob `ACCESS EXCLUSIVE` [I]; `lock_timeout` faz falhar rápido em vez de enfileirar escritas se houver transação longa. Rodar em janela de baixo uso.

### 5.2 Down (reversão, idempotente)

```sql
SET lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'employee_financial_records'
      AND column_name = 'payment_date' AND data_type = 'timestamp with time zone'
  ) THEN
    ALTER TABLE public.employee_financial_records
      ALTER COLUMN payment_date TYPE date
      USING ((payment_date AT TIME ZONE 'America/Sao_Paulo')::date);
  END IF;
END $$;
COMMENT ON COLUMN public.employee_financial_records.payment_date IS NULL;
```

Perde apenas a hora (esperado). Pagamentos feitos após a M-2 voltam com o dia BRT correto. Só é seguro reverter com o código compatível (seção 7) em produção, que aceita os dois tipos.

### 5.3 Queries de validação (somente leitura; executar e guardar o resultado fora do banco)

V-0 volume e distribuição (antes):
```sql
SELECT count(*) AS total, count(payment_date) AS com_data,
       count(*) FILTER (WHERE status = 'paid' AND payment_date IS NULL) AS pagos_sem_data,
       count(*) FILTER (WHERE status = 'pending' AND payment_date IS NOT NULL) AS pendentes_com_data,
       pg_size_pretty(pg_total_relation_size('public.employee_financial_records')) AS tamanho
FROM public.employee_financial_records;
SELECT record_type, count(*), count(payment_date) FROM public.employee_financial_records GROUP BY 1 ORDER BY 1;
SELECT data_type FROM information_schema.columns
WHERE table_schema='public' AND table_name='employee_financial_records' AND column_name='payment_date';
```

V-1 assinatura do dia por linha (antes):
```sql
SELECT md5(string_agg(id::text || ':' || payment_date::text, ',' ORDER BY id)) AS assinatura,
       count(payment_date) AS n, sum(amount) FILTER (WHERE payment_date IS NOT NULL) AS soma
FROM public.employee_financial_records;
```
V-1 (depois) deve dar exatamente o mesmo `assinatura`, `n`, `soma`:
```sql
SELECT md5(string_agg(id::text || ':' || ((payment_date AT TIME ZONE 'America/Sao_Paulo')::date)::text, ',' ORDER BY id)) AS assinatura,
       count(payment_date) AS n, sum(amount) FILTER (WHERE payment_date IS NOT NULL) AS soma
FROM public.employee_financial_records;
```
(`string_agg` ignora NULLs dos dois lados igualmente.)

V-2 totais por dia por organização (antes: `payment_date`; depois: `(payment_date AT TIME ZONE 'America/Sao_Paulo')::date`), comparar linha a linha:
```sql
SELECT organization_id, payment_date AS dia, count(*), sum(amount)
FROM public.employee_financial_records WHERE payment_date IS NOT NULL AND deleted_at IS NULL
GROUP BY 1, 2 ORDER BY 1, 2;
```

V-3 (só depois) todas as linhas migradas às 12:00 BRT; deve ser 0 logo após a migration (antes de novos pagamentos):
```sql
SELECT count(*) FROM public.employee_financial_records
WHERE payment_date IS NOT NULL
  AND (payment_date AT TIME ZONE 'America/Sao_Paulo')::time <> time '12:00';
```

V-4 D-11 inalterado (antes e depois, mesmo número; esperado ~186 e R$ 17.225,33 se o critério do PC-02 for este [H]: confirmar com o critério original):
```sql
SELECT count(*), sum(r.amount)
FROM public.employee_financial_records r
JOIN public.financial_transactions t ON t.id = r.financial_transaction_id
WHERE r.status = 'paid'
  AND <dia_de_r> = (t.created_at AT TIME ZONE 'America/Sao_Paulo')::date + 1;
-- antes: <dia_de_r> = r.payment_date ; depois: (r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date
```

V-5 despesa/extrato coerentes com o registro (antes e depois, mesmo número de divergências):
```sql
SELECT count(*) FROM public.employee_financial_records r
JOIN public.financial_transactions t ON t.id = r.financial_transaction_id
WHERE r.payment_date IS NOT NULL AND t.due_date <> <dia_de_r>;
```

### 5.4 Runbook para o usuário (produção)

1. Pré-requisito: código compatível (seção 7, passos C1-C6) **já em produção** e estável; confirmar que novos pagamentos após o deploy gravam o dia BRT correto (pagar 1 comissão de teste após 21h BRT ou checar o literal gravado no log).
2. Backup: snapshot/PITR do Supabase confirmado; opcionalmente `pg_dump -t public.employee_financial_records` local.
3. Executar V-0, V-1, V-2, V-4, V-5 e guardar as saídas.
4. Janela de baixo uso (sem pagamentos de comissão em andamento). Executar o Up (5.1). Se falhar por `lock_timeout`, aguardar e repetir (é idempotente).
5. Executar V-0 (tipo deve ser `timestamp with time zone`), V-1 (igual), V-2 (igual), V-3 (0), V-4 e V-5 (iguais).
6. Teste de fumaça na UI: relatório de comissões (data de pagamento exibida em dd/mm/aaaa, filtro por "Pagamento" no período com o mesmo total do V-2), detalhe da comissão, card de comissões da OS, bônus, exportação.
7. Se qualquer verificação divergir: executar o Down (5.2), repetir V-1 (assinatura volta à original) e acionar o time. O código compatível tolera os dois tipos.

---

## 6. Testes necessários

T0 (caracterização, podem ser escritos já):
- W1/W4/W7 com relógio simulado em 2026-11-15T21:30-03:00 (`00:30Z` do dia 16): hoje gravam `2026-11-16` em `payment_date`, `due_date`, `transaction_date` e histórico. Rodar com `TZ=America/Sao_Paulo` e `TZ=UTC`.
- R1 com valor ISO `2026-11-16T00:30:00+00:00` e filtro 15/11-15/11: hoje fica de fora (dia UTC).
- F1-F4: formatador com ISO exibe lixo (teste de unidade da função).

T1 (após mudança):
- Escrita: o literal enviado ao banco tem offset BRT e o dia BRT; despesa/extrato/histórico com o dia BRT; data de referência vira `<dia>T12:00:00-03:00`.
- Leitura: R1 aceita `YYYY-MM-DD` e ISO (`Z`, `+00:00`, `-03:00`); limites 00:00 e 23:59:59.999 BRT do dia; resultado idêntico com `TZ=UTC` e `TZ=America/Sao_Paulo`. Exportação (`formatOptionalDate`) idem.
- Bônus no lote e despesa vinculada (W7) sem regressão; BLK-14 com `payment_date` original ISO restaurado.
- `tests/db` (stack local): (a) Up sobre linhas `date` preserva o dia (V-1 local) e 12:00 BRT (V-3); (b) Up duas vezes não falha; (c) Down devolve os dias originais; (d) [H] `INSERT/UPDATE` com `'2026-11-15T21:30:00-03:00'` em coluna `date` grava `2026-11-15` (confirma a compatibilidade com o schema antigo).

Testes existentes a revisar [V]: `tests/fast/reports/commissions-report-datefield.test.ts` (nota `:18` "US-14 não implementada"; fixtures `YYYY-MM-DD` continuam válidos como legado; acrescentar ISO), `tests/fast/commissions/pr2-pay-bulk.test.ts:132-136` (BLK-14), `tests/fast/financial/financial-payments.test.ts:266` (espera `payment_date: '2026-03-20'`: passará a ser instante; trocar a asserção para "dia BRT do valor" sem enfraquecer), `pr1-pay-individual.test.ts:108`, `pr2-pay-bulk.test.ts:120,460` (null: inalterados), `tests/fast/bonuses/financial-records.test.ts:54-58` (fixtures), `tests/fast/os-history/f1-*` e `tests/db/os-history-f1.test.ts:85` (payload `payment_date` segue `YYYY-MM-DD`: inalterado se a regra R11 for seguida).

---

## 7. Lista ordenada de mudanças (código compatível com `date` e `timestamptz`)

C1. Utilitário único de fuso no servidor (ex. `server/utils/business-time.ts` ou dentro de `report-helpers.ts`, seguindo DF-13): `BUSINESS_TIME_ZONE = 'America/Sao_Paulo'`; `dayKeyInBusinessTz(value)` (aceita `YYYY-MM-DD` → o próprio; ISO → dia BRT via `Intl`); `paymentInstantIso(now)` (ISO com offset BRT); `noonBusinessIso(dayKey)` (`<dia>T12:00:00-03:00`). Reaproveitar o padrão de `dashboard-stats.get.ts:46-61`.
C2. `commission-date-filter.ts`: `toDay` → chave de dia via C1; comparação por chave string contra `from/to` (`YYYY-MM-DD`); `commissionSortDate` normalizado. Ajustar chamadas em `commissions.get.ts:56,98` e `export-commissions.post.ts:112` para passar as chaves (ou derivá-las de `parseDateRange` sem `Date` local).
C3. Escritores W1/W2 (`reports/commissions/[id]/pay.post.ts:19-26,57,97,116,148,194`), W4/W5 (`pay-commissions-bulk.post.ts:38,80-82,131-133,140,170,195,220`), W7 (`pay-entries-bulk.post.ts:63,140,187`): `payment_date` = instante (C1); `due_date`/`transaction_date`/histórico = chave de dia BRT.
C4. Exportação: `formatOptionalDate` (`report-helpers.ts:266-275`) com `timeZone: 'America/Sao_Paulo'` (ou função específica para `payment_date`, para não alterar outras colunas `date`, que hoje passam pelo ramo sem `T`).
C5. Front: formatador novo (ex. `formatPaymentInstant` em `app/utils/`) usando o fuso do navegador e fallback `YYYY-MM-DD`; aplicar em F1 (`commissions.vue:591`), F2 (`CommissionsDetailSlideover.vue:301,645`), F3 (`bonuses/[id].vue:823`), F4 (`OSCommissionsCard.vue:129`). Não alterar `formatDate` genéricos.
C6. Front F5 (`CommissionsPayConfirmModal.vue:26,58-61`): "hoje" não envia data; "data de referência" envia `YYYY-MM-DD` (servidor converte com C1).
C7. Testes T1 (seção 6) incluindo execução com `TZ=UTC`.
C8. Deploy de C1-C7 em produção (funciona com a coluna ainda `date`; já corrige P1-9 para novos pagamentos, dependente de [H] seção 6 T1-d).
C9. Arquivo da M-2 + Down + testes `tests/db`; usuário executa o runbook 5.4.
C10. Após estabilizar: remover comentário "US-14 não implementada" do teste e atualizar `docs/testing/known-failures.md` / priorização (P1-9 entregue; D-11 permanece documentado).

Ordem obrigatória [I]: **C1-C8 antes de C9**. O inverso (migration antes do código) faz todo pagamento novo aparecer no dia anterior (seção 0, item 3).

---

## 8. Decisões em aberto

- DA-1: Exibir também a **hora** do pagamento na UI (navegador) ou só a data? Para linhas migradas a hora "12:00" é artificial; recomenda-se exibir só a data ou ocultar a hora de registros anteriores à M-2 [I].
- DA-2: Exportação (XLSX/CSV) usa BRT fixo (recomendado, documento estável) ou o fuso do navegador?
- DA-3: Offset BRT: fixo `-03:00` (simples; Brasil sem DST desde 2019) ou calculado com `Intl` (robusto a retorno do horário de verão)? Recomendado `Intl` [I].
- DA-4: Corrigir junto (fora da US-14) o `today` UTC de `pay-entries-bulk.post.ts:63` (extrato `:114`) e dos recebimentos/compras (seção 3)? Mesmo defeito, outras tabelas.
- DA-5: Critério exato usado no PC-02 para os 186 pagamentos, para fixar a query V-4.
- DA-6: Confirmar em ambiente local o formato serializado do `timestamptz` pelo PostgREST e o cast `ISO com offset → date` (hipóteses [H] das seções 0 e 4).
