# Auditoria de segurança: modo de comissão como configuração da organização

- Data: 2026-11-14
- Escopo: diff do working tree (branch `dev`) da feature descrita em `docs/engineering/commission-launch-mode-implementation-plan.md`
- Tipo: revisão estática, somente leitura. Sem acesso a produção, sem testes ativos.
- Arquivos analisados:
  - `server/api/organizations/index.put.ts`
  - `server/api/organizations/index.get.ts` (sem alteração; o PaymentModal passou a consumi-lo)
  - `server/api/service-orders/index.post.ts`
  - `server/api/service-orders/[id]/process-payment.post.ts`
  - `app/components/service-orders/PaymentModal.vue`
  - `supabase/migrations/20240101000110_add_commission_release_mode_to_organizations.sql`
  - Apoio: `server/utils/organization.ts`, `server/utils/require-org-permission.ts`, `server/utils/audit/record.ts`, `server/plugins/audit-log.ts`

## Veredito

**Aprovado, sem findings bloqueantes.** Autorização, whitelist, validação e isolamento de tenant estão corretos nos três pontos de escrita. Os findings abaixo são de severidade Baixa ou Informativa, e a maioria já existia antes desta feature.

## Controles verificados (evidência)

| # | Controle | Resultado | Evidência |
|---|---|---|---|
| V1 | `PUT /api/organizations` exige `settings.update` | OK | `index.put.ts:11`: `requireOrgPermission(authUser.id, 'settings.update', event)` roda antes de qualquer leitura ou escrita. Owner e admin de sistema ignoram a checagem (`require-org-permission.ts:86-106`), como no restante do sistema. Teste ORG-3 (403 e org intacta). |
| V2 | Organização vem só da sessão no PUT | OK | `index.put.ts:14` usa `resolveOrganizationId`, que lê `user_profiles.organization_id` por `user_id` (`organization.ts:20-23`). O update é limitado por `.eq('id', organizationId)` (`:75`). `id` e `organization_id` vindos do body não são lidos. Teste ORG-4. |
| V3 | Whitelist e mass assignment no PUT | OK | `allowedFields` (`:18-40`) não inclui `id`, `is_active`, `is_internal`, `suspended_*`, `onboarding_completed`, `default_bank_account_id` nem `deleted_*`. Teste ORG-8. |
| V4 | Validação no servidor de `commission_release_mode` | OK | Enum estrito com `includes` (`:49-54`). `null`, arrays, objetos e strings fora do enum geram 400. Há também uma segunda barreira no banco: `CHECK (commission_release_mode IN ('proportional','full'))` e `NOT NULL` na migration 110. |
| V5 | Criação de OS com o modo da org da sessão | OK | `index.post.ts:234-243` lê `organizations` por `organizationId` da sessão e grava o valor no payload. O payload é montado campo a campo (`:121-151`), sem spread do body. Por isso o cliente não consegue definir `commission_release_mode`, nem na criação nem na edição. |
| V6 | `process-payment`: isolamento de tenant | OK | A OS é buscada com `.eq('organization_id', organizationId)` (`process-payment.post.ts:112-118`). Em `syncOrderReleaseModeFromOrg`, a leitura da org (`:28-32`), a contagem de comissões (`:42-47`) e o update (`:53-59`) usam todos o `organizationId` da sessão. Permissão exigida: `orders.pay` (`:75`). |
| V7 | `releaseCommissionsInFull` ignorado | OK | O campo foi removido da desestruturação (`:88-93`). Não sobrou nenhuma referência no servidor (grep). Mandar o campo no body não tem efeito. Testes D7 em `f1-handlers-review-fixes.test.ts:186`. |
| V8 | Auditoria da mudança de modo | OK | `recordAudit` com antes e depois só quando o valor muda (`index.put.ts:82-89`). A camada 1 (`server/plugins/audit-log.ts:77`) também registra o corpo de toda requisição que não é GET. Testes ORG-5, ORG-6 e ORG-7. |

Testes executados localmente: `npx vitest run tests/fast/settings/organizations-put-commission-mode.test.ts tests/fast/service-orders/commission-mode-sync.test.ts`, com 2 arquivos e 42 testes, todos aprovados. A suíte completa não foi executada nesta auditoria.

## Findings

### SEC-CM-01: `GET /api/organizations` devolve `select *` a qualquer membro autenticado (Baixa; já existia)

- Evidência: `server/api/organizations/index.get.ts:6-16`. O endpoint chama `requireAuthUser` e `resolveOrganizationId`, mas não chama `requireOrgPermission`. O `.select('*')` devolve a linha inteira.
- Campos expostos além do necessário: `created_by`, `updated_by` e `deleted_by` (e-mails de quem editou), `suspended_by` (e-mail do owner da plataforma) e `suspended_reason`, `is_internal`, `is_active`, `onboarding_completed`, `default_bank_account_id`, além de `commission_release_mode`. Os dados cadastrais (CNPJ, endereço, contatos) já aparecem para os funcionários no orçamento impresso, então a sensibilidade deles é baixa.
- Mitigação existente: enquanto a org está suspensa, `resolveOrganizationId` devolve 403 (`organization.ts:34-36`). A reativação limpa `suspended_reason` e `suspended_by` (`admin/organizations/[id]/reactivate.post.ts:26`). Por isso o vazamento de dados de suspensão é improvável na prática.
- Impacto desta feature: **o raio de exposição não aumentou.** O endpoint já era acessível a qualquer membro e já era consumido por `app/components/service-orders/quote/Modal.vue:47`. O PaymentModal só adiciona mais um consumidor. O que muda é que um usuário com `orders.pay` e sem `settings.read` passa a depender dele, e isso dificulta restringir o GET no futuro.
- Recomendação (não bloqueante): trocar `select('*')` por uma lista explícita de colunas, sem os campos `*_by`, `suspended_*`, `is_internal` e `deleted_*`. Outra opção é devolver o modo efetivo da org no `GET /api/service-orders/:id`, que o modal já chama (`PaymentModal.vue:244`), e eliminar a dependência do GET da organização.

### SEC-CM-02: uma regra financeira fica sob `settings.update` (Informativa; risco aceito)

- Quem tem `settings.update` consegue mudar a forma de liberação das comissões (integral ou proporcional) de todas as OS novas e das OS ainda sem comissão liberada. Isso afeta valores a pagar a funcionários.
- O stakeholder decidiu que `settings.update` basta, e a decisão foi aplicada corretamente (V1). Recomendação: registrar essa decisão em `docs/security/access-control-route-map.md` e revisar quais papéis não-admin recebem `settings.update`.

### SEC-CM-03: os demais campos da whitelist do PUT não têm validação de tipo ou formato (Baixa; já existia, fora do escopo)

- Evidência: `index.put.ts:42-47` copia `body[field]` sem validar tipo, tamanho ou formato. Exemplos: `logo_url` aceita qualquer string, `initial_service_order_number` aceita qualquer valor, `tax_id` não é validado. O banco barra tipos e tamanhos incompatíveis (`varchar(n)`, `int`) e a falha vira 500. Se o body for `null`, `body[field]` lança TypeError e o resultado também é 500.
- O campo novo (`commission_release_mode`) está corretamente validado.
- Recomendação: um schema (por exemplo zod) no PUT, espelhando o que `company.vue:58` já valida no cliente.

### SEC-CM-04: a herança do modo pela OS não gera evento no histórico da OS (Informativa; decisão de design D4)

- `syncOrderReleaseModeFromOrg` altera `service_orders.commission_release_mode` sem gravar `commission.release_mode_changed` (`process-payment.post.ts:13-19`). A rastreabilidade vem de três fontes: a auditoria da mudança na org (V8), `service_orders.updated_by` e a linha de auditoria da requisição `process-payment`.
- Não dá para reconstruir de forma direta, pela OS, quando o modo dela mudou. Para uma reconstituição forense, é preciso cruzar com o log de auditoria da organização. Isso é aceitável dado que a decisão foi documentada.

### SEC-CM-05: mensagens de erro do banco devolvidas ao cliente (Informativa; padrão já existente)

- Em `index.put.ts:66,80` e `process-payment.post.ts:49,63`, `createError({ statusMessage: error.message })` repassa mensagens do PostgREST e do Postgres. Isso pode revelar nomes de colunas e constraints. O padrão é o mesmo do resto da base. Recomenda-se tratá-lo de forma global, fora desta feature.

## Fora do escopo e não verificado

- A janela de corrida entre a contagem de comissões e o update em `syncOrderReleaseModeFromOrg`, com dois `process-payment` concorrentes na mesma OS, é uma questão de integridade de dados e não de segurança. Fica a cargo do `data-integrity-auditor`, se necessário.
- Não foi verificado quais papéis seed ou customizados têm `settings.update` concedido.
- As políticas RLS da tabela `organizations` não foram reavaliadas. Os endpoints usam o client admin (service role), e o isolamento depende do filtro explícito por `organizationId`, que foi verificado.
