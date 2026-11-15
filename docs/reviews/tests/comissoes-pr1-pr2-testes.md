# Revisão independente de testes: Comissões PR-1 e PR-2

- Data: 2026-11-15. Revisor: test-reviewer. Nenhum código/teste alterado; sem commit; sem E2E.
- Escopo: `tests/fast/commissions/pr1-pay-individual.test.ts`, `pr1-pay-error-message.test.ts`, `pr2-pay-bulk.test.ts`, `pr0-characterization.test.ts` (restante), diffs de `tests/fast/financial/financial-payments.test.ts`, `tests/fast/os-history/f1-handlers-outside-os.test.ts`, `tests/support/fake-supabase.ts`, `tests/support/concurrency.ts`.
- Critérios: `docs/testing/comissoes-cenarios-pr1-pr2.md` (31 cenários), plano 4.2/4.3, priorização US-02/03/17/P2-8.
- Método: leitura dos testes e handlers + mutação MENTAL (nenhuma mutação executada; produção intacta).

## Veredicto: APROVADO COM RESSALVAS

Os testes P0 detectam os defeitos financeiros relevantes (duplo pagamento, rollback por valor absoluto, falta de organization_id, reserva fora de ordem, desfazer silencioso). Nenhum achado bloqueante. Há asserções condicionais, dependência da ordem de escritas e duas proteções sem cobertura efetiva.

## Execução real

`pnpm vitest run tests/fast/commissions`

```
 Test Files  7 passed (7)
      Tests  188 passed | 5 expected fail (193)
 Duration  10.94s
```

`pnpm vitest run tests/fast/financial/financial-payments.test.ts tests/fast/os-history/f1-handlers-outside-os.test.ts`

```
 Test Files  2 passed (2)
      Tests  106 passed | 4 expected fail (110)
```

Os "expected fail" são `it.fails` (PAY-05 e pré-existentes de outros arquivos); nenhum "unexpected pass".

## Mutação mental (proteção removida: o teste falha?)

| Mutação | Teste que pega | Resultado |
|---|---|---|
| Remover `.eq('status','pending')` ou `length !== 1` da reserva (pay.post.ts:100/105, bulk:143/151) | PAY-01, PAY-02, BLK-02, BLK-05 | pega |
| Reservar antes de validar conta (individual) | PAY-10 (`writes` vazio) | pega |
| Rollback regravando saldo absoluto | PAY-04 (delta 130 != 100), BLK-03 (935 != 905) | pega |
| Remover `organization_id` de qualquer escrita/reversão | PAY-11, BLK-10 | pega |
| Desfazer continuar após falha (retry) | PAY-06, BLK-04 `noRetry` | pega |
| Reversão gravando `payment_date: null` fixo | BLK-14 | pega |
| Reversão gravando `financial_transaction_id: null` fixo | nenhum (BLK-14 usa original null) | NAO pega (M-3) |
| Remover `record_type === 'commission'` do evento de histórico (pay:187, bulk:314) | nenhum (bn1 sem `service_order_id`) | NAO pega (M-2) |
| Remover pré-checagem `status==='paid'` (pay:53) | nenhum (cai na reserva, mesmo 409) | equivalente, aceitável |
| Remover lista de elegíveis (bulk:21-22) | BLK-07, BLK-11 | pega |

## Achados por severidade

### Alta
Nenhum.

### Média

- **M-1: asserções condicionais em BLK-05 lote x individual.** `pr2-pay-bulk.test.ts:229-230` usa `if (paidCount === 0) ... else ...`; um ramo nunca roda por execução e a desestruturação invertida (`:224-227`) é difícil de ler. O escalonamento é determinístico; deveria afirmar o vencedor esperado de cada variante. Hoje uma troca de vencedor passa.
- **M-2: proteção `record_type === 'commission'` do evento de histórico sem teste efetivo.** BLK-08 (`pr2:270-277`) e BLK-13 usam `bn1` sem `service_order_id`, então o evento não seria gerado de qualquer forma. Falta bônus COM `service_order_id` no lote e no individual.
- **M-3: BLK-14 (`pr2:130-136`) só cobre `financial_transaction_id` originalmente null.** Não prova restauração de valor original não nulo (`bulk:270`); só `payment_date` é provado.
- **M-4: concorrência simulada com fake síncrono (limite real).** `concurrently` é `Promise.all`; o fake aplica cada query atomicamente e há UM único escalonamento (lockstep). Reproduz bem a reserva condicional (update atômico, como no Postgres), mas não prova nada sobre read-modify-write do saldo nem outros intercalamentos. PAY-05 `it.fails` documenta o lost update corretamente. Documentar o limite em `tests/support/concurrency.ts`; validar com Postgres real quando a RPC (P1-4) existir.

### Baixa

- **L-1: dependência da ordem de escritas e de `failNext(skip)`.** `skip:1` em `employee_financial_records` assume que o 2º update é a confirmação (PAY-03/06/11, BLK-01/04/10/11/12/13/15). BLK-11/12/13 assumem `insert skip:1` = 2ª despesa/2º extrato. Semântica do fake: com várias entradas na mesma tabela+op, só a primeira da fila é avaliada (`fake-supabase.ts`, `run`); BLK-04 "reversão da reserva" depende desse enfileiramento implícito. Mudança de ordem no código quebra por motivo de teste. Mitigado por PAY-02/BLK-02, que fixam a ordem explicitamente. Sugestão: comentar a semântica de fila em `failNext`.
- **L-2: PAY-05 `it.fails` (`pr1:144`) passa por qualquer falha de asserção.** O primeiro `expect` ([200,200]) é satisfeito hoje, então a falha esperada é de fato o saldo 860; aceitável, mas anotar o valor observado (900 ou 960).
- **L-3: BLK-03 não usa "falha no item do meio"** como descrito (falha é em cm1, o primeiro). Cobre o objetivo (delta + cadeia previous/after).
- **L-4: PAY-15 estático** (`pr1-pay-error-message.test.ts:41-43`) só conta ocorrências do helper; não verifica que estão no `catch`. Aceitável (fallback O-4).
- **L-5: comentários desatualizados.** `pr2:429-430` ainda diz "[H]" para `op:'select'`; `financial-payments.test.ts` e `f1-handlers-outside-os.test.ts` mantêm "Contrato PR-2 (a confirmar)".
- **L-6: duplicação leve.** PAY-12 repete casos de PAY-10; PAY-09 (f1) sobrepõe PAY-01 mas valida eventos. Aceitável.
- **L-7: BLK-04 `logged()` usa `toContain(id)`** com ids curtos; melhor asserir `record_id` estruturado.
- **L-8: teste ajustado "failure in the middle ... rollback" (`financial-payments.test.ts:343`)** trocou o gatilho para `values.financial_transaction_id`. Correto para a nova ordem; asserções finais não foram enfraquecidas.

## Cobertura dos 31 cenários

PAY-01..PAY-13 (pr1), PAY-09 (f1), PAY-14 (C37 inalterado), PAY-15 (`pr1-pay-error-message.test.ts`) e BLK-01..BLK-16 têm teste.

Lacunas relativas ao documento:
1. BLK-08 pede repetir também BLK-06, BLK-09 e BLK-11 para bônus; só BLK-01..05 e BLK-10 estão parametrizados.
2. Falha da leitura da conta ANTES da reserva (`op:'select'` skip 0) não testada (BLK-15 só cobre depois).
3. BLK-13: sem teste novo de auditoria/evento para bônus de OS ou item crítico.
4. O 409 vindo só da reserva (sem pré-check) no individual não é isolado (equivalente na prática).

## Pontos positivos

- Asserções de negócio fortes (saldo, I10, despesas vivas, extrato previous/after, filtros de organização por escrita).
- Reversão por delta testada nos dois handlers com injeção determinística.
- Falha do desfazer verifica o estado de cada passo, não só status 500/critical.
- PR-0 restante (CHAR-20..60) inalterado e verde.
- `fake-supabase.ts` retrocompatível; `affected` torna a reserva verificável.

## Recomendações ao test-engineer (não executadas)

1. M-1: asserir o vencedor esperado em BLK-05 lote x individual, sem `if/else`.
2. M-2: bônus com `service_order_id` no lote e no individual, esperando zero evento.
3. M-3: BLK-14 com `financial_transaction_id` original não nulo.
4. L-5: remover comentários "a confirmar" / "[H]".
5. M-4/L-1: documentar o limite do escalonamento único e a semântica de fila de `failNext`.
