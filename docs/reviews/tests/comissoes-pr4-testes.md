# Revisão independente dos testes da PR-4 (US-01 estorno na exclusão de comissão paga)

Revisor: test-reviewer. Sem alteração de código/testes. Sem mutação executada (apenas mutação mental). Sem E2E.

## Execução real

`pnpm vitest run tests/fast/commissions`

```
 Test Files  12 passed (12)
      Tests  278 passed | 5 expected fail (283)
   Duration  32.44s
```

Os 5 `it.fails` são anteriores à PR-4 e não estão nos arquivos pr4-*: 4 em commissions-release.test.ts (KF-36, KF-24, KF-25, KF-26) e 1 em pr1-pay-individual.test.ts:147 (PAY-05, lost update do saldo no pagamento, risco O-1 aceito). Nenhum `it.fails` novo na PR-4. Não rodei os arquivos OSH-125 e KF-44 isoladamente (estão fora do diretório pedido); revisados por leitura do diff.

## Veredicto: APROVADO COM RESSALVAS

A suíte detecta bem os defeitos de lógica do estorno e do lote (claim condicional, desfazer por delta, isolamento por org, idempotência, falha crítica). Os 4 ajustes de teste do developer são legítimos. A ressalva central é que o P4-37 e o lock em memória dão uma garantia MENOR do que o nome sugere (ver A-1). Nenhum achado bloqueia o merge dos testes; A-1 deve ser decidido com o usuário e registrado como risco.

## Achados

### Alta

**A-1. P4-37 passa por causa de um lock em memória; prova serialização intra-processo, não segurança concorrente do saldo.**
- Evidência: `server/utils/bank-balance.ts` (diff) `withAccountLock` usa `Map` de módulo; comentário do próprio código admite "Não protege entre instâncias". Teste: `pr4-delete-bulk.test.ts:304-318`.
- O fake roda num único processo e a leitura+escrita do saldo (`applyBalanceDeltaUnlocked`) continua read-modify-write. O teste só prova que, no mesmo processo, dois lotes sobrepostos não perdem atualização. Em produção com mais de uma instância/lambda (ou vs. Postgres), o lost update continua possível. O teste passa a ser verde para um defeito que ainda existe em produção.
- O lock cobre só o caminho do estorno. O pagamento (pay individual/lote) continua sem lock: PAY-05 (`pr1-pay-individual.test.ts:147`) segue `it.fails` documentando exatamente o mesmo lost update. Logo, estorno x pagamento concorrentes na mesma conta continuam perdendo atualização e NÃO há teste para esse cenário.
- Não verifiquei por mutação que P4-37a falha sem o lock (hipótese do developer, plausível: o fake intercala nos `await`). Se falhar, o teste é eficaz contra o defeito intra-processo (positivo).
- Recomendação ao Test Engineer/developer: (1) registrar o risco em known-failures/pending; (2) preferir atualização atômica (`current_balance = current_balance + delta` via RPC) e teste de integração contra Postgres; (3) enquanto isso, renomear/comentar P4-37 como "intra-processo"; (4) adicionar teste misto estorno x pagamento (provavelmente `it.fails` com referência a PAY-05); (5) teste unitário de `applyBalanceDelta` (serialização por conta, contas distintas em paralelo, rejeição não envenena a fila, conta de outra org devolve null).

### Média

**M-1. P4-37b (lote x individual) tem ramo possivelmente morto e depende de aquecimento.** `pr4-delete-bulk.test.ts:320-335`. O warm-up de import (linha 322) é um paliativo de temporização legítimo, mas o vencedor tende a ser sempre o mesmo, de modo que um dos dois ramos do `if (bulkWon)` provavelmente nunca executa. As asserções finais (1 estorno, 1 update de saldo, saldo 1060) são comuns aos dois ramos e fortes; o risco é só de cobertura do ramo perdedor. Sugestão: forçar determinismo (hook no fake para ordenar) ou dois testes, um por perdedor.

**M-2. P4-41 é teste estático por regex sobre o `.vue`.** `pr4-delete-bulk.test.ts:385-414`. `expect(fn).toMatch(/reason/)` (linha 412) passa com qualquer comentário/variável contendo "reason"; `body:\s*\{[^}]*reason` falha com objeto aninhado. Aceitável como guarda barata, mas não prova que a UI envia o motivo. Cobertura real exige teste de componente/E2E (fora do escopo pedido).

**M-3. Cenário P4-26 sem teste.** `pr4-delete-readers.test.ts:5` declara "verificado por leitura" que `employee-commission-report.ts` e `employee-report.ts` filtram `deleted_at`. Nenhum teste protege essa afirmação; regressão futura passaria. Criar teste ou mover para P7 (como o próprio doc previa).

**M-4. Auditoria do lote asserida de forma frouxa.** `pr4-delete-bulk.test.ts:358-360`: `JSON.stringify(lastAudit)` contém os ids e regex `deletedCount|deleted_count`. Passa mesmo que os contadores estejam errados ou os ids estejam em campo errado (mutação: contadores trocados passaria). Asserir `lastAudit.extra` estruturado (deletedCount/failedCount/results). D-10 aberto justifica não asserir o nome da ação, não a estrutura.

### Baixa

- **B-1. Ramos de `commission-paid-reversal.ts` sem teste:** (a) `applyBalanceDelta` devolvendo null (conta inexistente/de outra org) -> STEP_FAILED; (b) despesa sem linha de extrato (`originals` vazio, linha 121/143): despesa é soft-deletada sem tocar saldo; (c) crédito negativo (extrato original `income` gera linha de estorno `expense`, linha 155); (d) despesa em mais de uma conta (loop `creditByAccount`). Mutação mental em (c) (`credit > 0` invertido) sobreviveria.
- **B-2. Idempotência P4-20 depende de prefixo de descrição "Estorno"** (`commission-paid-reversal.ts:120`); o teste (`pr4-delete-reversal.test.ts:434-444`) só cobre o caso feliz do prefixo. Heurística frágil, risco de design, não de teste.
- **B-3. Ordem de escritas e `failNext` com `skip`** dependem da execução sequencial e da ordem de chamadas (P4-04 `:157`, P4-35 `:260`, P4-36 `:285`). Está documentado no cabeçalho do arquivo; aceitável, mas qualquer paralelização do lote (otimização futura) quebra os testes de forma correta (sinal) ou confusa.
- **B-4. P4-34c aceita NOT_FOUND ou ALREADY_DELETED** (`:246`); regex ampla, não distingue. O handler sempre devolve NOT_FOUND para já excluído (a leitura filtra `deleted_at`); apertar para NOT_FOUND.
- **B-5. P4-33:** "201 ids" testa só ids distintos; não define se o limite se aplica antes ou depois da deduplicação (o handler deduplica antes: 201 com repetidos passa). Contrato ambíguo, sem teste.
- **B-6. `x-origin: commission_bulk` (`:350`)** é enviado mas a classificação de origem/fonte do histórico não é asserida.
- **B-7. Duplicação:** P4-05/P4-40, P4-12/P4-37 e os helpers `rec/tx/balance/expectI10` repetidos entre os arquivos; baixo custo, sem impacto de eficácia.

## Avaliação dos ajustes do developer em pr4-delete-bulk.test.ts

1. **Helper `bulk` com `undefined` (`:104-109`): legítimo.** Um default de parâmetro engolia `undefined` e enviava REASON; P4-31 "ausente" e P4-32 não testavam o que diziam. A correção torna o teste mais forte (agora distingue omitido de `undefined` explícito). Sem mascaramento.
2. **correlation_id UUID (`:42`): legítimo, com ressalva.** O histórico só reaproveita `request_id` se UUID; o fixture `'rid-1'` não era realista. A asserção de `correlation_id` único por lote (`:354`) é válida. Ressalva: o teste individual (`pr4-delete-reversal`) ainda usa `'rid-1'` e não asserta correlation_id; sem impacto.
3. **Contagem de updates em P4-36 (3, `:296`): legítimo.** Consistente com a semântica do fake nos testes individuais (P4-10a `:269`: escrita que falha não é registrada). Um retry geraria um 4º update bem-sucedido e seria detectado. Não enfraqueceu. Também é consistente com a ordem sequencial (`failNext skip:2`).
4. **Aquecimento de import em P4-37b (`:322`): aceitável como contorno de temporização**, não mascara defeito de produto, mas ver M-1.
5. **Lock em `bank-balance.ts` para o P4-37 passar: não é ajuste de teste, é mudança de produção motivada por teste.** O teste ficou eficaz contra o defeito que ele modela; o problema é a conclusão que se tira dele (A-1). O código de produção foi corrigido, não o teste mascarado, mas a correção é parcial.

## CHAR-20/21/22 (`pr0-characterization.test.ts:87-100`)

- CHAR-20 removido: substituído por P4-01..P4-16; coberto. Legítimo (o comportamento caracterizado, hard delete de pago, é o defeito a corrigir).
- CHAR-21 reescrito para `[200, 409]` + registro removido: NÃO enfraqueceu; fortaleceu (antes caracterizava o comportamento sem condicional; agora exige exatamente um vencedor e um 409, e P4-21 cobre o delete condicional contra pago). Mutação mental: remover `.eq('status', ...)` ou a checagem de linhas afetadas faria o teste falhar. Sem versão em HEAD (arquivo untracked) para comparar o original; avaliação baseada no texto atual.
- CHAR-22 removido (endpoint de lote inexistente): coberto por P4-30/P4-41. Legítimo.

## OSH-125 e KF-44

- OSH-125 (`f1-handlers-outside-os.test.ts:153-172`): reescrito corretamente; (a) exige linha mantida com `deleted_at`, evento com `was_paid`, `entity_id`, chave e sem id cru; (b) 400 sem motivo, nada gravado, zero eventos. Cobre também o `entity_id` que P4-16 não cobre (UUID). OK. Seed órfão: não exercita estorno ali, o que é coberto por P4-03.
- KF-44 (`financial-payments.test.ts:595-624`): `it.fails` trocado por (a) 400 e tudo intacto, (b) 200 + soft delete, despesa excluída, saldo 1060, 2 linhas de extrato, I10. Não é enfraquecimento: o requisito mudou (US-01: estorno, não 409). Dependência: `docs/testing/known-failures.md` precisa refletir KF-44 como fechado (está modificado no working tree; não verificado o conteúdo).
- Mudança de `record_type` `adiantamento` -> `advance` (linha 90) é correção de fixture ao CHECK real; sem enfraquecimento.

## Cobertura P4-01..P4-41

Cobertos: P4-01..P4-25 (P4-18/P4-19 nos arquivos reescritos) e P4-30..P4-41. P4-26: sem teste (M-3). P4-27..29: não usados (doc). Cobertura de requisito é boa; as lacunas são os ramos do B-1, o misto estorno x pagamento (A-1), o P4-26 e a auditoria estruturada (M-4).

## Pontos fortes (evidência)

- Escopo `organization_id` verificado em todo write (`expectAllScoped`, `:126-131`; `pr4-delete-reversal.test.ts:359-378`), incluindo caminho de falha.
- Desfazer por delta e não por saldo absoluto, com hook intrusivo e asserção `not.toBe(1000)` (P4-11 `:300-322`): detecta mutação "regravar saldo anterior".
- Falha crítica com id no log e sem retry (P4-10 a/b/c, P4-36).
- Pendente nunca apaga pago (P4-21 e CHAR-21).
- I10 (invariante de saldo = base + extrato) usado em vários cenários.
- Todos os testes de motivo/permissão/outra org asseveram `fake.writes` vazio.

## Remanescentes para o Test Engineer

1. Decidir e registrar A-1; teste misto estorno x pagamento; unit do lock/`applyBalanceDelta`.
2. Endurecer M-4 e B-4; dar cobertura aos ramos de B-1; resolver M-3.
3. Opcional: determinismo em P4-37b (M-1).
