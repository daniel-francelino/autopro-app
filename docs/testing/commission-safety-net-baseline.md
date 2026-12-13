# Baseline da rede de segurança de comissões

Data: 2026-11-14. Nenhum código de produção nem teste foi alterado.

## Comando executado

```
npx vitest run --project fast \
  tests/fast/commissions tests/fast/employees/commissions.test.ts \
  tests/fast/service-orders/commission-mode-sync.test.ts \
  tests/fast/settings/organizations-put-commission-mode.test.ts \
  tests/fast/access/phase5b-bank-commission-guards.test.ts \
  tests/static/commission-launch-mode-static.test.ts
```

Equivale a `pnpm test` (`vitest run --project fast`) com filtro de arquivos. Roda sem Docker e sem banco (Supabase falso em memória, conforme `tests/README.md`).

## Resultado

Total: 189 testes, 189 passaram, 0 falharam, 0 skipped, 0 todo. 8 arquivos, todos verdes.

O Vitest conta `it.fails` como passou. Os 5 `it.fails` abaixo estão dentro dos 189.

| Arquivo | Passou | Falhou | Skipped | it.fails |
|---|---|---|---|---|
| tests/static/commission-launch-mode-static.test.ts | 5 | 0 | 0 | 0 |
| tests/fast/access/phase5b-bank-commission-guards.test.ts | 26 | 0 | 0 | 0 |
| tests/fast/commissions/bonuses.test.ts | 16 | 0 | 0 | 0 |
| tests/fast/commissions/commissions-release.test.ts | 39 | 0 | 0 | 4 (KF-36, KF-24, KF-25, KF-26) |
| tests/fast/commissions/employee-commission-engine.test.ts | 50 | 0 | 0 | 0 |
| tests/fast/employees/commissions.test.ts | 11 | 0 | 0 | 1 (KF-32) |
| tests/fast/service-orders/commission-mode-sync.test.ts | 26 | 0 | 0 | 0 |
| tests/fast/settings/organizations-put-commission-mode.test.ts | 16 | 0 | 0 | 0 |

A contagem de `it.fails` vem de `grep` no código-fonte (as linhas de comentário que citam `it.fails` foram descartadas). O relatório JSON do Vitest não separa esse status.

## Falhas novas versus conhecidas

- Falhas novas: nenhuma.
- Falhas conhecidas (esperadas, `it.fails` abertos): KF-36, KF-24, KF-25, KF-26 em `commissions-release.test.ts` e KF-32 em `employees/commissions.test.ts`. Os testes não acusaram "unexpected pass". Isso indica que nenhum desses defeitos foi corrigido, e ele ainda existe. Não conferi o status de cada KF em `known-failures.md`.

## E2E

Não executado, como pedido. Comando: `pnpm test:e2e` (Playwright) ou `pnpm test:stack` (`scripts/test-stack.mjs`). O pré-requisito é Docker com o stack de teste (`docker-compose.e2e.yml`) e navegador do Playwright. Os testes do projeto `db` (`pnpm test:db`) também não foram rodados e exigem Docker com Postgres.

## Riscos e limitações

- O Supabase falso em memória não cobre RLS, triggers, constraints nem concorrência reais. O projeto `db` e o E2E não foram executados neste baseline.
- Os 5 defeitos conhecidos (KF-24, KF-25, KF-26, KF-32, KF-36) continuam abertos. Eles envolvem comissão parcial, remoção de responsável, regra que zera o valor, divergência de total pendente e exclusão silenciosa em recálculo manual. Qualquer mudança no modo de lançamento de comissão que toque esses fluxos pode ativar o "unexpected pass" (isso seria uma boa notícia) ou mascarar regressões nesses cenários.
- A execução foi única. Não medi estabilidade (flakiness) com repetições.
