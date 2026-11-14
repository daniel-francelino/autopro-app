# Refatoração: acesso aos dados e relatórios do funcionário ("ficha do funcionário")

Status: **adiada por decisão do responsável pelo produto (2026-11-12).** O modelo atual permanece: quem tem acesso às telas de funcionário vê os dados de todos, não só os próprios. A Fase 7 do controle de acesso segue como planejada (D12: `reports.employees` e `reports.commissions` no servidor, botões escondidos no detalhe do funcionário). Este documento fica como referência para uma eventual retomada; as seções 6 a 8 estão em aberto e **não** valem como decisão. Não altera código, migração, baseline nem banco.
Origem: observação do responsável pelo produto durante a Fase 7 do [plano de controle de acesso](access-control-rollout-plan.md): o relatório de funcionário dentro do detalhe do funcionário deveria servir a duas pessoas, o próprio funcionário e quem vai ao cadastro dele consultar seus dados, e hoje não serve bem a nenhuma das duas.

## 1. Intenção (informada pelo responsável pelo produto)

1. O **funcionário** vê os dados dele (comissões, bônus, relatório).
2. **Alguém com acesso** vai direto ao cadastro do funcionário e vê os relatórios dele.

A intenção não está escrita em nenhuma regra do código. Tudo abaixo que parece regra de negócio (quem vê o quê) é **proposta**, não decisão.

## 2. Como funciona hoje (verificado no código, 2026-11-12)

**Duas telas mostram dados por funcionário, com portas diferentes:**

| Tela | Para quê | Rotas que chama | Guard no servidor hoje (HEAD) |
|---|---|---|---|
| `/app/reports/employees` (`EmployeesAccordionPanel.vue`) | Relatório geral, um funcionário por vez | `GET reports/employees`, `POST reports/export-employees` | **nenhum** (só estar logado na organização) |
| `/app/settings/employees/[id]` (detalhe do cadastro) | Ficha de um funcionário | `GET employees/:id/commissions`, `GET reports/employees`, `GET employees/:id/bonuses`, `GET employees/:id/commission-plans`, `GET reports/commissions/:id`, `POST reports/export-employees` | `employees.read`, **nenhum**, `bonuses.read`, `commissions.read`, **nenhum**, **nenhum** |

**O que isso significa:**
- A mesma informação (relatório de um funcionário) é lida por duas rotas com regras diferentes. `employees/:id/commissions` exige `employees.read`; `reports/employees` com o mesmo `employeeId` não exige nada.
- Qualquer membro logado da organização, até sem `employees.read`, lê o relatório de **qualquer** funcionário e exporta (`employeeId` vem da query, sem escopo por dono). O isolamento entre organizações existe; entre funcionários da mesma organização, não.
- **Não existe tela de "meus dados" para o funcionário.** O servidor já liga o login ao cadastro (`user_profiles.employee_id`, carregado em `users/initial-data`), mas o front nunca o usa para mostrar os dados do próprio funcionário.
- A role global `employee` (27 ações em produção, sem perfis) não tem `employees.*` nem `reports.employees`: um funcionário com login **não consegue abrir a ficha dele**, porque a tela exige `employees.read`.
- Em produção só a `marcineia` abre a ficha (tem `employees.read`; **não** tem `reports.employees`). Hoje ela vê o relatório e exporta nessa tela porque a rota não tem guard.

## 3. Por que o plano atual (D12) não resolve

O plano de controle de acesso (D12, divergências V2 e V4 do [mapa de rotas](../security/access-control-route-map.md)) mandava o servidor exigir `reports.employees` e `reports.commissions` e **esconder** o relatório da ficha de quem não tem esses códigos. Efeito: a `marcineia` perderia na ficha o que vê hoje, e o funcionário continuaria sem ver nada. Isso trata o sintoma (uma rota sem guard) e não o problema: **a ficha do funcionário depende de códigos de relatório geral**.

Decisão final de 2026-11-12: o responsável optou por **manter o modelo atual** (quem acessa as telas de funcionário vê todos) e **seguir com o D12** na Fase 7. A suspensão dessas rotas, cogitada durante a análise, foi **revogada**. A seção 8 descreve apenas o que seria a alternativa.

## 4. Modelo proposto

Separar dois conceitos que hoje estão misturados:

| Conceito | O que é | Quem acessa | Código |
|---|---|---|---|
| **Relatório geral de funcionários** | Visão da organização, vários funcionários, tela `/app/reports/employees` | Quem tem a permissão de relatório | `reports.employees` (já existe) |
| **Ficha do funcionário** | Dados de **um** funcionário: comissões, bônus, planos, relatório e exportação dele | (a) o **próprio** funcionário; (b) quem tem `employees.read` e abre o cadastro | regra de acesso por funcionário (abaixo) |

**Regra de acesso da ficha** (helper único no servidor, `requireEmployeeAccess(userId, employeeId, event)`):
1. O perfil do usuário tem `employee_id` igual ao `:id` pedido: **permitido** (vê só o dele).
2. Senão, exige `employees.read` (mesma regra que a tela do cadastro já usa).
3. Senão, 403.
Admin e dono passam como hoje.

**Rotas da ficha** (todas sob `/api/employees/:id/`, usando o helper):
- `GET :id/commissions` (já existe, hoje `employees.read`)
- `GET :id/report` (novo): o relatório de um funcionário, reaproveitando `getEmployeeReport` (`server/utils/employee-report`)
- `POST :id/export-report` (novo): exportação, reaproveitando a lógica de `export-employees`
- `GET :id/bonuses`, `GET :id/commission-plans`, `GET :id/commission-rules` e o detalhe de uma comissão: ver pergunta P3
- `GET employees/me/...` (opcional, P5): atalho para o funcionário logado, sem precisar saber o próprio id

`reports/employees` e `reports/export-employees` **ficam como relatório geral** e passam a exigir `reports.employees`, mas só depois que a ficha deixa de usá-los (fase 4), para ninguém perder nada no meio.

## 5. Impacto nos usuários

| Perfil | Hoje | Depois |
|---|---|---|
| `marcineia` (`employees.read`) | Vê relatório e exporta na ficha; **não** vê `/app/reports/employees` (sem `reports.employees`) | Continua vendo e exportando na ficha, agora pela rota certa; a página de relatório geral continua como está |
| `anderson` (sem `employees.*`) | Não abre a ficha; lê relatórios de funcionário por rota sem guard | Passa a ser recusado nessas rotas se não for o próprio funcionário. Verificar se ele usa (não há registro de uso) |
| Funcionário com login (ex.: role `employee`) | Não vê nada dele | Vê a própria ficha (sujeito a P1) |
| Qualquer membro sem `employees.read` | Lê o relatório de qualquer funcionário (falha de acesso) | 403 |

Princípios do plano mantidos: **R1/R2** (nenhum código novo na opção recomendada, então não há concessão a fazer), **R3** (o servidor exige o que a tela já usa), impacto mínimo (quem usa hoje continua usando).

## 6. Decisões de negócio necessárias

Nada disto deve ser decidido pelo desenvolvimento.

- **P1. O funcionário pode ver os próprios valores?** Comissões e bônus são dados de remuneração. Opções: (a) **sim, só os dele** (recomendada, é a intenção declarada); (b) sim, mas só comissão, não bônus nem planos; (c) não, só quem tem `employees.read`.
- **P2. Quem tem `employees.read` pode ver os valores de todos?** Hoje, sim (`employees/:id/commissions`). Opções: (a) **manter** (recomendada, preserva o uso da `marcineia`); (b) criar um código novo (`employees.view_compensation`) e conceder a quem tem `employees.read` hoje (cumpre R2, sem perda, mas cria mais um código e uma migração).
- **P3. Bônus e planos de comissão de um funcionário.** Hoje exigem `bonuses.read` e `commissions.read`. Opções: (a) **o próprio funcionário vê os dele sem esses códigos; os demais seguem exigindo os códigos** (recomendada); (b) unificar tudo em `employees.read`; (c) manter como está, sem acesso próprio.
- **P4. O funcionário pode exportar os próprios dados?** Opções: (a) sim (b) não, só ver.
- **P5. Uma tela "Meus dados" no menu para o funcionário?** Opções: (a) **sim, reaproveitando a ficha em modo "próprio"** (recomendada); (b) só pela ficha, sem item de menu; (c) não agora.
- **P6.** Um funcionário com login pode ter role sem `settings.view`/`employees.read` e **não vê o menu Configurações**: a entrada "Meus dados" precisa existir fora dele (relacionado a P5).

## 7. Fases (cada uma é um lançamento independente e reversível)

| Fase | Conteúdo | Quem perde acesso |
|---|---|---|
| 0 | Esta documentação e as decisões P1 a P6 | ninguém |
| 1 | Helper `requireEmployeeAccess` com testes (própria ficha, `employees.read`, outro funcionário, sem vínculo, admin, dono, outra organização) | ninguém |
| 2 | Rotas novas `employees/:id/report` e `export-report` (aditivas); o helper também em `commissions`, `bonuses`, `commission-plans`, `commission-rules` conforme P3 | ninguém (só se acrescenta acesso próprio) |
| 3 | Front: a ficha (`settings/employees/[id].vue`) passa a chamar só as rotas `employees/:id/*`; remove `reports/employees`, `reports/export-employees` e `reports/commissions/:id` daí | ninguém (mesmo conteúdo, rota diferente) |
| 4 | **Só agora** guardar `reports/employees`, `reports/export-employees` e `reports/commissions/:id` GET com `reports.employees`/`reports.commissions`; as telas de relatório geral já os usam com esses códigos | quem hoje lê o relatório geral sem esses códigos (conferir o uso antes) |
| 5 | "Meus dados" (P5), conforme a decisão | ninguém |

A fase 4 é a que fecha a Fase 7 do plano de controle de acesso. Dependência do plano: o item 8.1 (roles `manager`/`employee` por organização) fica mais valioso depois da fase 5.

## 8. Alternativa para a Fase 7 do controle de acesso (não adotada)

Se esta refatoração fosse feita antes, ficariam **abertas (só organização, como no HEAD)** até a fase 4 deste documento:
- `GET reports/employees`
- `GET reports/commissions/:id` (também chamado do detalhe do funcionário)
- `POST reports/export-employees`
- `POST employees/:id/export-commissions` (sem tela; V12)

Elas permanecem no baseline `write-routes-without-permission.json` (as duas `POST`) e ficam anotadas no plano. As demais rotas da Fase 7 seguem normalmente.

## 9. Testes necessários (por fase)

- Fase 1 e 2: para cada rota da ficha, os cenários **própria ficha**, **ficha de outro funcionário sem `employees.read`** (403), **outro funcionário com `employees.read`** (200), **perfil sem `employee_id`** (403), **funcionário de outra organização** (404), admin e dono; sem escrita em qualquer caso.
- Fase 3: `vue-tsc` sem erros novos, `ActionCode` importado (teste estático existente) e verificação manual da ficha com a `marcineia` (relatório, exportação, detalhe de comissão).
- Fase 4: matriz 403/200 de `reports.employees` e `reports.commissions` como nas fases 3 a 7.

## 10. Riscos

- **Privacidade de remuneração (P1/P2):** expor valores ao próprio funcionário é decisão de negócio; errar para mais vaza salário, errar para menos frustra a intenção.
- **Funcionário "próprio" depende do vínculo `user_profiles.employee_id`:** um perfil com vínculo errado vê a ficha de outra pessoa. O `grant-access` já tem a recusa de sobrescrita (Fase 3), mas não há verificação de unicidade do vínculo; incluir no helper a checagem de que o funcionário pertence à mesma organização.
- **Duas fontes do relatório** (`reports/employees` e `employees/:id/report`) podem divergir. Mitigação: ambas chamam `getEmployeeReport`.
- **Gate de plano:** `reports.*` tem gate de plano em alguns códigos; a ficha não deve herdar esse gate (decisão a confirmar em P3).
- Contagens e perfis são de 2026-11-12; refazer a consulta de concessões antes de cada fase.
