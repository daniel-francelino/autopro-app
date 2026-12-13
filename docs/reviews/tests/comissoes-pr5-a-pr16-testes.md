# Revisão independente dos testes de comissões, PR-5 a PR-16

Revisor: test-reviewer. Somente leitura; nenhum código ou teste alterado.
Profundidade: revisão por amostragem dirigida (execução completa + inspeção de infraestrutura, it.fails/it.todo, TZ e testes estáticos). Mutação mental detalhada de cada arquivo pr5..pr16 NÃO foi concluída (limite de uso); ver "Não verificado".

## Veredicto
APROVADO COM RESSALVAS. A suíte executa verde e a infraestrutura (fake, TZ) é coerente; os riscos abertos são lacunas e fragilidades de manutenção, nenhum falso positivo bloqueante comprovado.

## Execução real
Comando: `pnpm vitest run tests/fast/commissions tests/fast/reports tests/fast/service-orders tests/fast/notifications tests/fast/utils`
Saída: `Test Files 36 passed (36) | Tests 938 passed | 19 expected fail | 10 todo (967) | Duration 69.53s`.
Trecho do log: `[PR14-S1] pay 200 ids: changes=43900 bytes` e `[PR14-S2] delete 200 ids: changes=41480 bytes` (ambos > 32 KB, por isso o it.fails passa).
O teste tests/db/payment-date-timestamptz-migration.test.ts NÃO foi executado (projeto "db", exige banco).

## Achados
### Média
- M1 Testes estáticos por regex/leitura de fonte: tests/fast/commissions/pr16-effective-from.test.ts:15,136 (varre arquivos), pr0-characterization.test.ts:206-209, pr1-pay-error-message.test.ts:41, pr4-delete-bulk.test.ts:386, pr4-leftovers.test.ts:164-165 (`not.toMatch(/permanentemente/)`). Frágeis a renomeação/refatoração e passam se o texto for movido para outro arquivo (falso positivo por ausência). Aceitável como guarda complementar, nunca como única prova.
- M2 Uso intenso de toMatchObject (155 ocorrências em pr*.test.ts), p.ex. pr5-race.test.ts:83 `toMatchObject({ status: 'paid' })`. Não checa campos extras (ex.: paid_at, valores, organization_id). Recomenda-se toEqual em payloads de escrita e contagem de writes. Não foi possível comparar com o histórico para provar enfraquecimento toEqual->toMatchObject.
- M3 it.fails de corrida (pr1-pay-individual.test.ts:147, pr9-recalc-no-loss.test.ts:212,217) passam por qualquer falha, inclusive erro de setup, e não só pela asserção de saldo. Risco de ficarem "verdes" por motivo errado. Sugestão: asserir primeiro as pré-condições fora do trecho que deve falhar.
- M4 pr14: 7 it.todo (linhas 431-437) cobrindo auditoria de handlers de escrita (cancel, delete OS, generate-commissions, etc.) e a guarda estática anti-regressão. Lacuna real de rastreabilidade (CLAUDE.md: auditabilidade).

### Baixa
- B1 it.fails de tamanho (pr14:281,291) dependem de constante 32 KB e de payload 43.9 KB/41.5 KB; ao mudar o formato do changes viram "unexpected pass" (comportamento desejado, mas sem ligação a KF listado no teste).
- B2 pr10-edit-liberated-os.test.ts:113-115 P10-01, P10-02, P10-22 em it.todo bloqueados por D-1 (total_amount/status vindos do cliente). Risco de integridade financeira permanece sem teste.
- B3 tests/support/tz.ts: ver análise abaixo; ok, mas depende de o pool ser forks.

## Análise por tema
- Fake-supabase (tests/support/fake-supabase.ts): upsert com onConflict + ignoreDuplicates descarta chaves existentes (linhas 111-115), affected é registrado em update/delete (126,132), failNext por tabela (203). Limitação: upsert sem ignoreDuplicates não é simulado como conflito; não há lock real, portanto testes de "reserva condicional" provam apenas a lógica sequencial do handler, não concorrência (por isso as corridas reais ficam em it.fails/tests/db). Testes que dependem da ordem de writes devem asserir ordem explícita (insert antes de remover); não verifiquei arquivo a arquivo.
- TZ: tz.ts atribui process.env.TZ em beforeAll e restaura em afterAll; brazil-time.test.ts:25 tem sanity (`processOffsetMinutes()` = 0 em UTC, -180 em SP), o que prova a efetividade quando o teste roda. vitest.config.ts:5 fixa TZ default SP. Eficaz se o pool for forks/threads com Node recalculando o cache de fuso (o sanity do próprio arquivo falharia caso contrário). pr15a usa useProcessTimeZone em 94, 243, 342; confirmar que cada bloco tenha o mesmo sanity (só verifiquei brazil-time).
- it.fails: 19 expected fail registrados na execução (KF-24/27/28/29/30/31/32/34/36/37/38/39, PAY-05, P9-13/14, PR14 S1/S2). Conferência de que todos constam em docs/testing/known-failures.md não foi feita; há alteração não commitada nesse arquivo.
- it.todo: 10 (7 em pr14, 3 em pr10).

## Lacunas / não verificado
- Mutação mental por arquivo pr5, pr8*, pr9, pr11, pr12, pr13, pr15a, pr16 (reserva condicional, 409, soma/estorno, permissões, organization_id, deleted_at): não concluída. Recomenda-se segunda passada focada.
- Mapeamento cenário-documento -> teste (docs/testing/comissoes-cenarios-*.md) não feito exceto pelos todo acima.
- tests/db/payment-date-timestamptz-migration.test.ts não rodado nem lido.
- notifications: apenas pr10-notifications-util.test.ts existe; não lido.

## Recomendações ao Test Engineer
1. Converter toMatchObject em toEqual nos payloads de escrita críticos (pago/estorno/organization_id).
2. Fortalecer it.fails de corrida com pré-condições separadas.
3. Implementar ou rastrear os it.todo de pr14 e pr10 em backlog.
4. Reduzir dependência de regex estática ou complementar com teste de comportamento.
