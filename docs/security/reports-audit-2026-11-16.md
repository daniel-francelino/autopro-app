# Auditoria de segurança dos relatórios — 2026-11-16

Autor: security-analyst (subagente). Gravado pela sessão principal a partir do relatório do agente.
Somente leitura. Não subiu ambiente nem rodou testes.

## Mudou desde 2026-11-12
Todos os handlers de `server/api/reports/**`, exceto `dashboard-stats`, agora exigem `requireOrgPermission`. A seção 3.2 de `access-control-audit-2026-11-12.md`, que dizia o contrário, ficou desatualizada.

## Pontos sólidos
- **Organização:** sempre vem da sessão via `resolveOrganizationId`. Nenhum query ou body escolhe a organização.
- **Isolamento:** `fetchAllOrganizationRows` sempre filtra `organization_id` (`server/utils/supabase-pagination.ts:50-53`).
- **Injeção:** não há `.rpc`, `.or` ou `ilike` com entrada do usuário; os filtros rodam em memória.
- **Parâmetros:** `sortBy` usa lista fixa, `pageSize` é limitado a 100 e o bulk-delete a 200.
- **Front:** sem `v-html`, `innerHTML` ou `localStorage` nas páginas e componentes de relatório.

## Achados
| ID | Sev. | Achado | Evidência | Remediação |
|---|---|---|---|---|
| REP-01 | Média | [já reportado; confirmado] `dashboard-stats` não checa permissão e mostra o faturamento bruto do mês a qualquer membro | `server/api/reports/dashboard-stats.get.ts:64-66`, `:115-119`, `:141-158`; é o V3 em `access-control-route-map.md:21` | Omitir `grossRevenue` (e o `total_amount` das OS) sem `reports.view` ou `financial.read`, em vez de responder 403 (para não quebrar a home). Depende do PO. |
| REP-02 | Média | [já reportado; confirmado] O export de vendas contorna o gate de plano | `export-sales-items.post.ts:315-318` não chama `enforceReportAccess`; o GET chama (`sales-items.get.ts:170`); `license.ts:88` | Chamar `enforceReportAccess(organizationId,'sales-items')` e testar 403 para Starter. |
| REP-03 | Baixa (decisão de plano) | [já reportado; confirmado] `purchases`, `suppliers` e `export-purchases` não têm gate de plano | Nenhum dos três importa `enforceReportAccess`; `RESTRICTED_REPORTS` (`license.ts:88`) não os inclui | Hoje é coerente com a lista. Confirmar a regra com o PO antes de gatear. |
| REP-04 | Média | Comissões de colegas aparecem com `reports.sales` ou `reports.employees`, sem precisar de `reports.commissions` | `sales-items.get.ts:395,414,507`; `export-sales-items.post.ts:486,491,511`; `employee-report.ts:144-149`; `export-employees.post.ts:56-79` | O PO decide: aceitar e documentar, ou omitir `commissionCost` sem `reports.commissions`. Não existe escopo "só as próprias" no catálogo. |
| REP-05 | Baixa | Consultas a `clients` (telefone, email) e `vehicles` sem filtro de organização | `commissions/[id].get.ts:177`, `:180` | Adicionar `.eq('organization_id', organizationId)` nas duas. |
| REP-06 | Média | Relatórios e exports carregam a base inteira da org, sem limite de período ou de linhas; o arquivo sai em base64 dentro do JSON. Rate limit não foi verificado | `supabase-pagination.ts:45-80`; `report-export.ts` (`buildReportDownloadData`) | Limitar período e linhas nos exports e aplicar rate limit nas rotas `export-*`. A médio prazo, filtrar data e status na própria query. |
| REP-07 | Baixa | `csvEscape` tem lacunas: não trata espaço antes de `=`; e, como toda célula vira string, valores como "-R$ 10" ganham o prefixo `'` | `report-export.ts:5-10` | Aplicar o prefixo após `trimStart`, trocar `\r` por espaço e cobrir com testes. |
| REP-08 | Baixa | Data inválida é ignorada em silêncio e o relatório volta o período completo; as listas de filtro não têm limite | `report-helpers.ts:16-26`; `qArr`/`toStringArray` | Validar `YYYY-MM-DD`, exigir `dateFrom <= dateTo`, limitar as listas e responder 400. |
| REP-09 | Baixa | Mensagens de erro do banco devolvidas ao cliente | `supabase-pagination.ts:68-71`; `commissions/[id].delete.ts:63`; `bulk-delete.post.ts:68` | Responder com mensagem genérica e registrar o detalhe no servidor. |
| REP-10 | Baixa | Export sem dados responde 500 em vez de 400 | `report-export.ts` (`throw new Error`) | Usar `createError(400)`. |
| REP-11 | Info | `employees` lido com `select('*')`; só `name` é usado e devolvido, então não vaza na resposta | `commissions.get.ts:84-88`; `export-commissions.post.ts:91-95` | Pedir só `columns: 'id, name'`. |
| REP-12 | Info | [já reportado; confirmado] Páginas `reports/*` sem `requiredPermission`; o gate fica só no menu (o servidor já protege) | ex.: `commissions.vue:47`; `access-control-route-map.md:215` | Adicionar `requiredPermission` por página. |
| REP-13 | Média | [já reportado; **não verificado**] `includeRawData` expõe transações e OS brutas | arquivo e linha não conferidos (o agente de reporting aponta `costs-profit.get.ts:185-188`) | Verificar; depois remover ou restringir a dono/admin. |
| REP-14 | Info | Comissão pendente excluída é apagada de fato; o rastro fica no audit log e no histórico da OS | `commissions/[id].delete.ts:53-60,89`; `bulk-delete.post.ts:97-104` | Pedir ao auditor de integridade que confirme a retenção de `audit_logs`. |

## Não verificado
- Policies RLS nas migrações (os relatórios usam o cliente service-role, sem RPC nem views).
- Rate limit ou middleware global.
- `includeRawData`.
- Campos devolvidos por `costs-profit`, `customers`, `overview`, `profit-*`, `purchases` e `suppliers`; deles só foram conferidos guard, gate de plano e as tabelas lidas.
- Cache no cliente (`useFetch`/`useAsyncData`). No servidor não foi encontrado cache nos handlers de relatório.
- `pay.post.ts` não foi revisado de novo; já está coberto por `docs/security/comissoes-pagamento-isolamento.md`.

## Prioridade sugerida
1. REP-02 (uma linha, sem decisão de produto).
2. REP-05 e REP-09 (aditivos, baixo risco).
3. REP-01 e REP-04 (precisam de decisão do PO).
4. REP-06 e REP-08 (avisar antes: podem bloquear exports grandes que existem hoje).
5. REP-13 (verificar primeiro).

## Referências
- `docs/security/access-control-audit-2026-11-12.md`
- `docs/security/access-control-route-map.md`
- `docs/security/comissoes-pagamento-isolamento.md`
