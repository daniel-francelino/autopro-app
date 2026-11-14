# Design Review: autopro-app (100 rotas, 3 perfis)

Data: 2026-11-13 · Ambiente: stack Docker local + app em `http://127.0.0.1:3300` (seed demo) · Viewports: 360/390/768/1024/1440/1920
Perfis: `public` (sem login), `admin` (admin da oficina), `limited` (funcionário CAMILA, restrito)
Método: `.claude/tools/design-audit.mjs` (heurístico) em cada rota + revisão das capturas pelo agente `design-review`. Evidência bruta (não versionada): `.design-audit/runs/<perfil>/<slug>/` (`report.md` + `screenshots/`).

**Veredito:** Precisa de trabalho. Acessibilidade e responsividade pontuais; o visual é consistente.

Contraste e foco vêm de heurística: são pistas, não veredito. Nada aqui foi testado com teclado ou leitor de tela reais.

## Leitura correta dos números do script

- "3 high · 2 medium" repetido em quase toda página vem do shell comum (foco, nome acessível, `<img>` sem dimensões, tap targets).
- O script conta o mesmo problema várias vezes quando a contagem muda entre viewports. Picos de 5, 6 e 7 high (sales-items, financial, debtors) são as mesmas 2 categorias repetidas. Há só 2 categorias high reais no app (foco e nome acessível), mais overflow na landing.
- **Nenhuma rota `/admin/*` foi auditada.** As 11 rotas têm screenshot idêntico (md5) e mostram o dashboard da oficina: o admin da oficina é redirecionado. É preciso uma sessão de super-admin da plataforma (causa do redirecionamento ainda não confirmada no código).
- Em `public`, `/403`, `/subscription`, `/onboarding` e `/checkout` redirecionam para `/login`. Auditadas de fato: `/`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/pricing`, `/perguntas-frequentes`.

## Bloqueadores

1. **Sem indicador de foco no shell e nos controles.** 16 a 21 de 25 elementos amostrados sem foco visível em quase todas as páginas `/app`, `/`, `/pricing`, `/perguntas-frequentes`. WCAG 2.4.7 (AA). Correção: `:focus-visible` global com o ring do tema Nuxt UI; procurar `outline: none` sem substituto. Causa no CSS ainda não localizada (hipótese). Evidência: `runs/admin/admin_users/report.md`.
2. **Botões/links de ícone sem nome acessível.** 1 no shell (não identificado) e muitos nas listas: `/app/financial` 70 a 85 (ações por linha), `/app/reports/sales-items` 18 a 22, `/app/reports/debtors` 16 a 19. WCAG 4.1.2. Correção: `aria-label` em todo `UButton` só com ícone. Evidência: `runs/admin/app_financial/report.md` e `screenshots/desktop-1440.png`.

## Alta

3. **Landing `/` com overflow horizontal em 768 e 1024** (951px e 1051px). Culpados: `div.lp-cta-rings`, `div.lp-orbit`, `nav`. Correção: `overflow-x: clip` na seção dos anéis decorativos e `max-width: 100%`. Evidência: `runs/public/root/screenshots/tablet-768.png`.
4. **`/app/reports/debtors` em 360: KPIs com valor cortado** ("R$ 56.160...", rótulos truncados, terceiro card sozinho; filtro de período "01/11/2…"). Valor financeiro truncado induz erro. Correção: grid de 1 coluna abaixo de ~400px, `break-words` no valor, `truncate` só em rótulo. Evidência: `runs/admin/app_reports_debtors/screenshots/mobile-360.png`.
5. **Hydration mismatch em toda rota `/app`** (`Hydration completed but contains mismatches`, 6 erros por página). Provável valor dependente de cliente no shell (data, `window`, permissão). Correção: `<ClientOnly>` ou `useState`. Causa específica não identificada.
6. **`/app/forbidden` com texto de placeholder:** "Migracao em andamento ... Origem legada: old_project/src/pages/error/403.jsx". É a tela que o usuário restrito mais vê. Correção: copy real em pt-BR com ação (voltar ao início / falar com o administrador). Evidência: `runs/admin/app_forbidden/screenshots/mobile-390.png`.

## Média

7. **Tap targets <44px no mobile:** 4 no shell, 38 a 42 em relatórios, 90 a 96 em `/app/financial`. Correção: `size="lg"` no mobile; menu "..." por linha.
8. **`<img>` sem width/height** (1 a 2 por página, inclusive landing e login): risco de CLS.
9. **Contraste aproximado abaixo de AA (pista):** landing ~7 a 9 de ~118 textos; `/app/financial` ~2 de 120. Nós não identificados.
10. **Páginas públicas sem `<h1>`** (`/login` e outras que reportam `headings`). Um h1 por página, pode ser `sr-only`.
11. **Tabelas largas no mobile** (`/app/financial`, `/app/financial/accounts`) rolam dentro do contêiner (correto), mas sem pista visual de colunas escondidas.
12. **Filtros empilhados no mobile:** `/app/reports/sales-items` ocupa ~10 selects antes dos dados. Correção: accordion/slideover com resumo dos filtros ativos. Evidência: `runs/admin/app_reports_sales-items/screenshots/mobile-390.png`.

## Detalhes

- Detalhe: `/app/settings/subscription` com perfil limited gera 12 erros de console (6 hydration + 6 requisições 403). A tela chama o servidor sem gate; usar `workshop.can(...)`.
- Detalhe: textos sem acento em telas legadas ("Migracao").
- Detalhe: `debtors.vue` e `sales-items.vue` não gateiam a leitura no cliente (só a exportação em sales-items). Confirmar se o servidor exige a permissão (não verificado).

## Admin vs limited

- Nenhum high diferente entre os perfis. `/app/financial` tem 6 high nos dois.
- Diferença real de UI: em `financial/{accounts,bonuses,commissions,machines}`, `products/categories`, `appointments` e `settings/roles`, o admin tem 4 medium e o limited 2 (as ações de linha somem para o restrito; confirmado em `runs/limited/app_financial_accounts/screenshots/mobile-390.png`).
- `reports/employees` (2 high admin vs 3 limited) e `appointments` (2 vs 3): causa não investigada.
- Código: nenhum `.vue` que usa `ActionCode.` deixa de importar de `~/constants/action-codes`. `financial/index.vue` usa `workshop.can(ActionCode.FINANCIAL_*)`.

## O que está bom (preservar)

- Cards com raio e espaçamento uniformes, paleta violeta do tema, KPIs com cores semânticas.
- Zero overflow horizontal em todas as telas `/app`; tabelas rolam dentro do contêiner.
- Navegação coerente: sidebar colapsável no desktop, bottom nav no mobile, item ativo destacado.
- Status "Pago/Pendente" com ícone + texto + cor.
- Perfil restrito esconde ações sem quebrar o layout.
- `/login`, `/signup`, `/forgot-password` com 0 high.

## Não verificado

- Todas as rotas `/admin/*` e qualquer papel de super-admin.
- Rotas com `[id]` (`financial/bonuses/[id]`, `financial/commissions/[id]`, `admin/organizations/[id]`, OS, clientes).
- Fluxos e modais: criar/editar, filtros abertos, slideovers, exclusão, checkout, onboarding, estados de erro/vazio/loading/disabled, teclado real.
- Contraste nó a nó; gates de permissão no servidor; só `financial/index.vue` e `sales-items.vue` foram lidos.
- Causa no código do foco ausente e do hydration mismatch.
- `/app/billing/*` e `/app/subscribe`: capturas não comparadas.

## Tabela página × (high / medium)

| Página | public | admin | limited |
|---|---|---|---|
| `/` (landing) | 5 / 6 | n/a | n/a |
| `/pricing` | 2 / 4 | n/a | n/a |
| `/perguntas-frequentes` | 2 / 3 | n/a | n/a |
| `/reset-password` | 1 / 4 | n/a | n/a |
| `/login` (= /403, /subscription, /onboarding, /checkout) | 0 / 5 | n/a | n/a |
| `/admin/*` (11 rotas, redirecionadas) | n/a | 3 / 2 (artefato) | não rodado |
| `/app` | n/a | 3 / 2 | 3 / 2 |
| `/app/forbidden` | n/a | 3 / 2 | 3 / 2 |
| `/app/financial` | n/a | 6 / 4 | 6 / 4 |
| `/app/financial/accounts` | n/a | 3 / 4 | 3 / 2 |
| `/app/reports/sales-items` | n/a | 7 / 2 | 7 / 2 |
| `/app/reports/debtors` | n/a | 5 / 3 | 5 / 3 |
| `/app/reports/employees` | n/a | 2 / 2 | 3 / 2 |
| `/app/appointments` | n/a | 2 / 4 | 3 / 2 |
| `/app/settings/subscription` | n/a | 3 / 2 | 3 / 4 (+12 erros de console) |
| `/app/customers` | n/a | 2 / 2 | 2 / 2 |
| `/app/subscribe` | n/a | 2 / 2 | 2 / 2 |
