# Mapa de redundância comportamento -> teste (Fase 4, RASCUNHO)

> Status: **rascunho para revisão**. Nenhuma asserção foi removida. O documento `tests-organization.md` (§7.1, Fase 4) exige aprovação da matriz (§4) por `test-reviewer` e, para cada remoção, o teste que cobre o mesmo comportamento. Esta tabela é o ponto de partida: lista onde cada comportamento é provado hoje (nível de `describe`, `arquivo:linha` após a reorganização) e marca **candidatos** a redundância. "Candidato" é hipótese de leitura de títulos, não conclusão: o conteúdo das asserções não foi comparado linha a linha.

| Comportamento | Camada canônica (§4) | Prova hoje | Também repetido em | Situação |
|---|---|---|---|---|
| Sem sessão -> 401 em todo handler | `fast/access` | `tests/fast/access/guard-matrix.test.ts:39` (M1) | `tests/e2e/guest-flows.e2e.ts:90` (API fechada para visitante) | Candidato: o E2E confirma só navegador; manter 1 caso de smoke |
| Não-dono da plataforma -> 403 | `fast/access` | `tests/fast/access/guard-matrix.test.ts:51` | `tests/e2e/routing-by-profile.e2e.ts` (403 nas rotas do dono) | Candidato parcial: E2E também cobre redirecionamento |
| Permissão por papel (403) no financeiro | `fast/access` | `tests/fast/access/financial-permissions.test.ts` | `tests/e2e/service-orders/permissions-isolation.e2e.ts:160` (OS-K API, KF-09), `:20` (UI) | Candidato: manter 1 smoke de UI; a API já é provada em `fast` |
| Isolamento entre oficinas (filtro por organização) | `fast/<domínio>` + `db` | `tests/fast/service-orders/money-flows.test.ts:127`; `tests/db/database.test.ts` | `tests/e2e/money-flows.e2e.ts:230`; `tests/e2e/service-orders/permissions-isolation.e2e.ts:201` | Dois E2E repetem o mesmo tema; manter um |
| OS paga à vista: saldo, extrato, status | `fast/service-orders` | `tests/fast/service-orders/money-flows.test.ts:64` (F2); `tests/fast/service-orders/service-order-payments.test.ts:90` (P1-P8) | `tests/e2e/money-flows.e2e.ts:45`; `tests/e2e/service-orders/receive-payment.e2e.ts:12` (OS-F) | Candidato: E2E deveria provar só o caminho de UI, não o valor |
| OS parcelada / recebimento em partes | `fast/service-orders` | `tests/fast/service-orders/money-flows.test.ts:91` (F3); `service-order-payments.test.ts:188` (P17-P28), `:227` | `tests/e2e/money-flows.e2e.ts:90`; `tests/e2e/service-orders/installments-extra-down-payment.e2e.ts:155` (OS-G) | Candidato |
| Entrada extra / pagamento acima do saldo da parcela | `fast/service-orders` | `service-order-payments.test.ts:139` (P9-P16), `:284` (P29-P34) | `installments-extra-down-payment.e2e.ts:19` (OS-G, ex.: OS-G-10) | Candidato; o E2E é de caracterização da UI (botão desabilitado ou recusa do servidor) |
| Desfazer pagamento / cancelar OS | `fast/flows` + `fast/service-orders` | `tests/fast/flows/undo-payment.test.ts:45` (F4); `service-order-payments.test.ts:315` (P35-P44); `tests/fast/financial/financial-payments.test.ts:339` (E18) | `tests/e2e/money-flows.e2e.ts:140`, `:168`; `tests/e2e/service-orders/undo-cancel.e2e.ts:33` (OS-H) | Candidato |
| Estorno e parcelas (status, reagendar, apagar) | `fast/service-orders` | `tests/fast/service-orders/service-order-edit.test.ts:137` (E13-E16); `payments.test.ts:50-82` | `installments-extra-down-payment.e2e.ts` (OS-G-15) | Candidato parcial |
| Liberação da comissão proporcional ao recebido | `fast/commissions` | `tests/fast/commissions/commissions-release.test.ts:62` (C1-C6), `:98` (C7-C12), `:144` (C13-C18) | `tests/e2e/service-orders/commission.e2e.ts:15` (OS-I) | Candidato: manter 1 E2E de ponta a ponta |
| Pagar comissão ao funcionário | `fast/financial` | `tests/fast/financial/financial-payments.test.ts:235` (C37/C38), `:279` (C42) | `commission.e2e.ts:125`, `:159` | Candidato |
| Cálculo de comissão (regra, vigência, arredondamento) | `fast/commissions` | `tests/fast/commissions/employee-commission-engine.test.ts:104-216`; `commissions-release.test.ts:178` (C19-C26), `:276` (C35-C36) | `tests/e2e/service-orders/commission-preview.e2e.ts`, `detail-quote.e2e.ts` (OS-E-02/03) | Regra do doc §4: "cálculo nunca E2E"; os E2E aqui provam a exibição, revisar caso a caso |
| Relatórios batem com a fonte | `fast/reports` | `tests/fast/reports/reports-consistency.test.ts:88-321` (R1-R34) | `tests/e2e/money-flows.e2e.ts:269`; `tests/e2e/service-orders/reports.e2e.ts:36` (OS-J) | Candidato: E2E só confirma renderização |
| Pagar compra / lançamento financeiro | `fast/financial` | `financial-payments.test.ts:104` (P45), `:123` (P46), `:164` (P47), `:214` (P48) | `tests/e2e/money-flows.e2e.ts:196` (despesa avulsa) | Distintos; sem redundância aparente |
| Busca com caracteres especiais na lista de OS | E2E | `tests/e2e/service-orders/listing.e2e.ts` (busca com `%`, `_`, aspas...) | nenhum em `fast` | Único; manter |

## Pendências antes de remover qualquer asserção

1. Revisão da matriz por `test-reviewer`.
2. Para cada linha "Candidato": abrir os dois testes lado a lado e confirmar que a asserção do E2E (valor, status, saldo) é um subconjunto da do `fast/` (a tabela acima compara títulos e describes, não corpos).
3. Mutação manual (ou teste de mutação) em regra financeira antes de apagar do E2E.
4. Uma PR por domínio, revisão independente.
5. Os números de linha podem andar; os `describe` são a referência estável.
