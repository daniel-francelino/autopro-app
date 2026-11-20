# Ambientes: dev local, testes e produção

Atualizado em 2026-11-20. Referência rápida para saber **qual banco cada comando usa** e como subir o ambiente local com dados.

## Visão geral

| Ambiente | Para quê | Banco / API | Dados | Quem usa |
|---|---|---|---|---|
| **Dev local (persistente)** | Desenvolver e testar manualmente | Stack `autopro-dev`: gateway `127.0.0.1:54521`, Postgres `54522` | Oficina demo anonimizada, **persistem** em volume Docker | `.env` (padrão), `pnpm dev` |
| **Stack e2e (efêmera)** | Testes automatizados (`tests/db`, Playwright) | Stack `autopro-e2e`: gateway `54421`, Postgres `54422` | **Em memória**; `down` apaga tudo | `pnpm test:stack`, `pnpm test:db`, `make test-*` |
| **Produção** | Sistema real | Supabase hospedado (`*.supabase.co`) | Dados reais | `.env.prod` (uso explícito) |
| `supabase start` (CLI) | Alternativa oficial do Supabase | `127.0.0.1:54321` | Volume `supabase_db_autopro-app` (conteúdo não verificado) | Não usado no fluxo atual |

As três stacks locais usam portas diferentes e convivem no mesmo Docker.

## Arquivos de env

| Arquivo | Conteúdo | Versionado | Carregado automaticamente |
|---|---|---|---|
| `.env` | **Dev local**: Supabase da stack dev (`:54521`), Stripe em modo test | não (gitignore) | sim |
| `.env.prod` | **Produção**: Supabase hospedado + Stripe | não (gitignore) | **não** (o Nuxt só lê `.env.production`) |
| `.env.example` | Modelo sem valores | sim | não |
| `supabase/e2e/stack.env` | Portas e chaves de teste da stack e2e (valores só de teste) | sim | só pelos scripts da stack |
| `supabase/e2e/dev.env` | Idem para a stack dev (`:54521`/`:54522`, mesmas chaves) | sim | só pelos scripts `dev:stack:*` |

Regras:

- Nunca coloque credenciais de produção no `.env`. Para usar produção de propósito: `nuxt dev --dotenv .env.prod` (flag não testada neste projeto; confirme antes de depender dela).
- O `STRIPE_WEBHOOK_SECRET` do `.env` é o do endpoint cadastrado. Para webhooks locais use o segredo do `stripe listen`.
- `scripts/test-stack.mjs` inclui todo `.env*` no hash do build e2e. Mudar qualquer um só invalida o cache do build.
- O servidor dos testes e2e ignora o `.env` do projeto e recusa URL que não seja local.

## Dev local persistente (`docker-compose.dev.yml`)

Mesmo conteúdo do compose e2e, mas com projeto `autopro-dev`, portas `54521`/`54522` e volumes nomeados:
`autopro-dev_dev-db-data` (Postgres) e `autopro-dev_dev-storage-data` (arquivos do Storage).

| Comando | O que faz |
|---|---|
| `pnpm dev:stack:up` | Sobe a stack e aplica migrations novas (idempotente, controle em `public._e2e_migrations`) |
| `pnpm dev:stack:seed` | Carrega a oficina demo e cria os logins. **Apaga e recria a oficina demo**: use só para resetar |
| `pnpm dev:stack:down` | Derruba **preservando os dados** |
| `pnpm dev:stack:down -v` | Derruba **e apaga** os volumes (perde tudo) |
| `pnpm dev` | App em `http://localhost:3000`, lendo o `.env` |

Primeira vez (ou depois de `down -v`): `pnpm dev:stack:up` → `pnpm dev:stack:seed` → `pnpm dev`.
Depois de puxar migrations novas: só `pnpm dev:stack:up`. Os dados e testes manuais ficam preservados.

Login demo (senha `Demo@12345`, ou `DEMO_PASSWORD`):

| Login | Papel |
|---|---|
| `admin@demo.autopro.test` | admin da oficina |
| `funcionario@demo.autopro.test` | papel limitado real da oficina |

Os dados vivem no Docker Desktop da máquina. Desinstalar o Docker ou limpar volumes os apaga, e não há rotina de backup. Backup manual:
`docker exec autopro-dev-db pg_dump -U postgres -Fc postgres > backup.dump`.

## Stack e2e (efêmera)

Ver [tests/README.md](../../tests/README.md). Resumo: `docker-compose.e2e.yml`, Postgres em `tmpfs`, `pnpm test:stack` faz `down -v` no fim.
**Não guarde dados de teste manual nela.** Por isso existe a stack dev.

`pnpm stack:up` e `pnpm seed:demo` continuam existindo para a stack e2e. O `seed:demo` sem `--dev` carrega o demo nela.

## Seed demo (dados de produção anonimizados)

Fonte: `supabase/seeders/demo/demo.sql.gz` (gerado em 2026-11-09, **não há script de geração; não edite**) e `demo.meta.json`.
Detalhes e limites conhecidos: `supabase/seeders/demo/README.md`.

Cuidados:

1. **O dump é anterior a migrations novas.** Ele usa `jsonb_populate_record`, que deixa `NULL` nas colunas que não conhece. O `scripts/seed/load-demo.mjs` suspende o `NOT NULL` das colunas `NOT NULL DEFAULT` só durante a carga, aplica o `DEFAULT` onde ficou `NULL` e restaura a constraint (genérico, vale para migrations futuras).
2. Colunas novas ficam com o valor padrão da migration, não com dado real. Ex.: `organizations.commission_release_mode = full`, `auto_create_appointment = false`, flags de `payment_date`/aproximado da migration 114. Pagamentos antigos **não** ganham `payment_date` retroativo por esse caminho.
3. Valores, datas e status são reais; nomes, documentos, e-mails e UUIDs foram trocados.
4. O saldo atual das contas não bate com saldo inicial + extrato (herdado da produção). Não escreva testes que assumam isso sobre o seed.
5. Não vêm NF-e/NFS-e, maquininhas, compras e agenda.

## Problemas conhecidos

| Sintoma | Causa | Solução |
|---|---|---|
| `Invalid login credentials` em `localhost:3300` | `:3300` é o container `autopro-e2e-app` (build antigo, chaves da e2e, banco vazio) | Use `http://localhost:3000` (`pnpm dev`). Se não precisar, `pnpm stack:down` |
| `migrate` falha com "Auth/Storage não criaram seus schemas a tempo" | Container `storage` antigo perdeu a conexão com um banco recriado | `docker restart autopro-e2e-storage autopro-e2e-rest` (ou `autopro-dev-*`) e repita o `up` |
| 1ª requisição do `pnpm dev` demora minutos | Compilação inicial do Nuxt em projeto grande | Aguarde; as seguintes são rápidas |
| `seed:demo` falha com `null value in column ... violates not-null` | Dump antigo + coluna nova | Já tratado no `load-demo.mjs`; se aparecer, a causa é outra (ex.: coluna sem `DEFAULT`) |

## Verificação rápida

```bash
docker ps --filter name=autopro-dev --format '{{.Names}} {{.Status}}'
docker exec autopro-dev-db psql -U postgres -At -c "select count(*) from service_orders"   # demo = 1265
docker exec autopro-dev-db psql -U postgres -At -c "select max(name) from public._e2e_migrations"
```
