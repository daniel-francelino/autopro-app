# Runbook M-2 (US-14): `employee_financial_records.payment_date` de `date` para `timestamptz`

- Migration: `supabase/migrations/20240101000111_employee_financial_records_payment_date_timestamptz.sql`
- Reversão (manual, fora das migrations automáticas): `supabase/rollbacks/20240101000111_employee_financial_records_payment_date_timestamptz.down.sql`
- Base: `docs/data-integrity/audits/comissoes-us14-payment-date-impacto.md` (seção 5), `docs/engineering/comissoes-plano-implementacao.md` (5.3).
- Regras: registros antigos viram 12:00 de Brasília do mesmo dia (dia preservado). D-11: os 186 pagamentos com dia deslocado NÃO são corrigidos. NULL continua NULL.
- Esta migration NÃO foi executada em nenhum ambiente por quem a escreveu.

## 1. Ordem obrigatória

1. Deploy do CÓDIGO da PR-15a em produção (grava ISO com offset de Brasília; lê `date` e `timestamptz`). Sem isso, depois da migration todo pagamento novo aparece no dia anterior (`YYYY-MM-DD` vira 00:00 UTC = 21:00 BRT do dia anterior).
2. Confirmar que o código está estável e que um pagamento novo grava o dia correto (com a coluna ainda `date`).
3. Backup/snapshot.
4. Migration (janela de baixo uso).
5. Validação + smoke.

## 2. Passo a passo

1. **Pré-requisito**: PR-15a em produção. Confirme o commit/versão implantada.
2. **Backup**: confirme snapshot/PITR do Supabase concluído (anote o horário). Opcional: `pg_dump -t public.employee_financial_records --data-only` local.
3. **Antes**: rode V-0, V-1a, V-2a, V-4a, V-5a, V-6a (abaixo). Salve as saídas em arquivo FORA do banco.
4. **Janela**: sem pagamento de comissão em andamento (a migration faz ACCESS EXCLUSIVE na tabela; segundos para o volume esperado, medir em V-0). `lock_timeout` = 5s: se falhar por lock, é seguro repetir (idempotente).
5. **Aplicar**: fluxo normal de migrations (`supabase db push`) ou `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20240101000111_employee_financial_records_payment_date_timestamptz.sql`.
6. **Depois**: rode V-0 (tipo = `timestamp with time zone`), V-1b, V-2b, V-3, V-4b, V-5b, V-6b e compare com o "antes".
7. **Smoke na UI**: seção 4.
8. **Divergência** em qualquer item: reverter (seção 5).

## 3. Queries de validação (somente leitura)

Todas usam `AT TIME ZONE 'America/Sao_Paulo'` explícito (independem do TimeZone da sessão).

### V-0 volume, contagens por organização e tipo (antes e depois; contagens idênticas)
```sql
SELECT count(*) AS total, count(payment_date) AS com_data,
       count(*) FILTER (WHERE status = 'paid' AND payment_date IS NULL) AS pagos_sem_data,
       count(*) FILTER (WHERE status = 'pending' AND payment_date IS NOT NULL) AS pendentes_com_data,
       pg_size_pretty(pg_total_relation_size('public.employee_financial_records')) AS tamanho
FROM public.employee_financial_records;

SELECT organization_id, count(*) AS total, count(payment_date) AS com_data
FROM public.employee_financial_records GROUP BY 1 ORDER BY 1;

SELECT record_type, count(*), count(payment_date) FROM public.employee_financial_records GROUP BY 1 ORDER BY 1;

SELECT data_type FROM information_schema.columns
WHERE table_schema='public' AND table_name='employee_financial_records' AND column_name='payment_date';
```

### V-1a assinatura do dia por linha (ANTES, coluna `date`)
```sql
SELECT md5(string_agg(id::text || ':' || payment_date::text, ',' ORDER BY id)) AS assinatura,
       count(payment_date) AS n, sum(amount) FILTER (WHERE payment_date IS NOT NULL) AS soma
FROM public.employee_financial_records;
```
### V-1b (DEPOIS): `assinatura`, `n` e `soma` IDÊNTICOS ao V-1a
```sql
SELECT md5(string_agg(id::text || ':' || ((payment_date AT TIME ZONE 'America/Sao_Paulo')::date)::text, ',' ORDER BY id)) AS assinatura,
       count(payment_date) AS n, sum(amount) FILTER (WHERE payment_date IS NOT NULL) AS soma
FROM public.employee_financial_records;
```

### V-2a totais por organização e dia (ANTES)
```sql
SELECT organization_id, payment_date AS dia, count(*) AS n, sum(amount) AS total
FROM public.employee_financial_records WHERE payment_date IS NOT NULL AND deleted_at IS NULL
GROUP BY 1, 2 ORDER BY 1, 2;
```
### V-2b (DEPOIS): resultado linha a linha igual ao V-2a
```sql
SELECT organization_id, (payment_date AT TIME ZONE 'America/Sao_Paulo')::date AS dia, count(*) AS n, sum(amount) AS total
FROM public.employee_financial_records WHERE payment_date IS NOT NULL AND deleted_at IS NULL
GROUP BY 1, 2 ORDER BY 1, 2;
```

### V-3 (só DEPOIS, antes de novos pagamentos): todas as linhas antigas às 12:00 BRT. Deve dar 0
```sql
SELECT count(*) FROM public.employee_financial_records
WHERE payment_date IS NOT NULL
  AND (payment_date AT TIME ZONE 'America/Sao_Paulo')::time <> time '12:00';
```
Se rodar depois de novos pagamentos, o valor será maior que 0 (esperado: pagamentos novos têm hora real). Nesse caso acrescente `AND payment_date < '<instante da migration>'`.

### V-4a / V-4b D-11 inalterado (mesmo número antes e depois)
Critério: pago e dia do registro = dia (BRT) de criação da despesa + 1. **DA-5 em aberto**: o critério exato usado no PC-02 para os 186 pagamentos (esperado ~186 e R$ 17.225,33) não está confirmado; confira com o critério original. Aqui o que vale é ANTES == DEPOIS.
```sql
-- V-4a (antes)
SELECT count(*), sum(r.amount)
FROM public.employee_financial_records r
JOIN public.financial_transactions t ON t.id = r.financial_transaction_id
WHERE r.status = 'paid' AND r.payment_date = (t.created_at AT TIME ZONE 'America/Sao_Paulo')::date + 1;

-- V-4b (depois)
SELECT count(*), sum(r.amount)
FROM public.employee_financial_records r
JOIN public.financial_transactions t ON t.id = r.financial_transaction_id
WHERE r.status = 'paid'
  AND (r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date = (t.created_at AT TIME ZONE 'America/Sao_Paulo')::date + 1;
```

### V-5a / V-5b despesa com a mesma data do registro (divergências iguais antes e depois)
```sql
-- V-5a (antes)
SELECT count(*) AS divergentes_despesa FROM public.employee_financial_records r
JOIN public.financial_transactions t ON t.id = r.financial_transaction_id
WHERE r.payment_date IS NOT NULL AND t.due_date <> r.payment_date;
-- V-5b (depois)
SELECT count(*) AS divergentes_despesa FROM public.employee_financial_records r
JOIN public.financial_transactions t ON t.id = r.financial_transaction_id
WHERE r.payment_date IS NOT NULL AND t.due_date <> (r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date;
```

### V-6a / V-6b extrato com a mesma data do registro (`bank_account_statements.transaction_date` é `date`, não muda)
```sql
-- V-6a (antes)
SELECT count(*) AS divergentes_extrato FROM public.employee_financial_records r
JOIN public.bank_account_statements s ON s.financial_transaction_id = r.financial_transaction_id
WHERE r.payment_date IS NOT NULL AND s.transaction_date <> r.payment_date;
-- V-6b (depois)
SELECT count(*) AS divergentes_extrato FROM public.employee_financial_records r
JOIN public.bank_account_statements s ON s.financial_transaction_id = r.financial_transaction_id
WHERE r.payment_date IS NOT NULL AND s.transaction_date <> (r.payment_date AT TIME ZONE 'America/Sao_Paulo')::date;
```

## 4. Smoke após a migration

1. Pagar uma comissão às 21h30 (Brasília) com a opção "hoje": a data exibida no detalhe/relatório deve ser a de HOJE (nem a seguinte, nem a anterior). Conferir também a despesa e o extrato gerados (mesmo dia) e o evento no histórico da OS.
2. Relatório de comissões: filtro por "Pagamento" no período; total igual ao V-2b do mesmo período.
3. Detalhe da comissão, card de comissões da OS, página do bônus e exportação: datas em dd/mm/aaaa (sem texto estranho tipo `15T15:00:00...`).
4. Desfazer pagamento: `payment_date` volta a NULL.

Se o smoke de 21h30 mostrar o dia errado, o código da PR-15a não está efetivo em produção: reverter (seção 5).

## 5. Quando reverter

Reverter se: (a) V-1b != V-1a, V-2b != V-2a, V-4/V-5/V-6 diferentes do antes; (b) smoke mostrar dia errado ou erro de formato; (c) erro de aplicação relacionado a `payment_date`.

Reversão: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20240101000111_employee_financial_records_payment_date_timestamptz.down.sql`; depois repetir V-1a (a assinatura volta à original, pois o dia BRT é preservado). Perde só a hora; pagamentos feitos após a M-2 ficam com o dia BRT correto. Manter o código PR-15a (aceita os dois tipos). Se a coluna já for `date`, o script não faz nada. Restore de snapshot só em último caso (perde escritas posteriores).

## 6. Checklist

- [ ] Código PR-15a em produção e estável
- [ ] Snapshot/PITR confirmado (horário anotado)
- [ ] V-0, V-1a, V-2a, V-4a, V-5a, V-6a executadas e salvas fora do banco
- [ ] Janela de baixo uso, sem pagamentos em andamento
- [ ] Migration aplicada (se houve erro de lock_timeout, repetida)
- [ ] V-0 mostra `timestamp with time zone`; contagens por organização iguais
- [ ] V-1b = V-1a (assinatura, n, soma)
- [ ] V-2b = V-2a (linha a linha, por organização)
- [ ] V-3 = 0
- [ ] V-4b = V-4a (D-11 inalterado)
- [ ] V-5b = V-5a e V-6b = V-6a (despesa/extrato)
- [ ] Smoke 21h30 ok (dia correto na tela, despesa, extrato, histórico)
- [ ] Smoke de telas e exportação ok
- [ ] Resultado registrado; atualizar `docs/testing/known-failures.md` (P1-9 entregue; D-11 permanece)
