# Revisão independente dos testes: modo de comissão da organização

Data: 2026-11-14. Revisor: test-reviewer. Escopo: working tree vs `docs/testing/commission-launch-mode-test-scenarios.md`.
[V] = verificado por leitura/execução; [H] = hipótese.

## Veredito: APROVADO COM AJUSTES (camada fast). E2E e DB não validados.

Execução [V]: `vitest run --project fast` focado (settings, service-orders, access phase6a/6b, financial-payments, undo-payment, os-history): 31 arquivos, 838 passed, 14 expected fail (preexistentes), 5 todo, 0 falhas. `tests/static/commission-launch-mode-static.test.ts`: 5/5. E2E não executado (conforme pedido).

## Asserções: nada enfraquecido indevidamente [V]
- `null` -> `'proportional'` nos seeds de OS: org seedada `proportional`, logo sync é no-op e valores esperados (40, 10%, 300) seguem iguais. Não mascara: o `null` nunca existiria no banco (NOT NULL + CHECK, migração `...000110`).
- P12 foi dividido em P12a/P12b (não removido); P41 reescrito em a/a2/b/c; os números originais (100, 0 após undo) foram mantidos.
- f1-handlers-review-fixes: agora exige 200, OS `full` (efeito) e ausência do evento (FV-4 atendido).
- f1-static OSH-144: isenção só para `commission.release_mode_changed` via `LEGACY_NOT_EMITTED`; ST-3 cobre o inverso. Regra geral preservada.
- Mudança de comportamento documentada (não é enfraquecimento): P41 antigo "one-way street após undo" virou "reversível se não restar comissão" (P41c, D2).

## Findings (priorizados)

| ID | Pri | Bloqueante | Evidência / ação |
|---|---|---|---|
| F-1 | P1 | Não | CRT-3 e SYN-15 são falso verde parcial: org-a é a 1ª linha do seed e `single()` do fake sem filtro devolve a 1ª; se o handler removesse `.eq('id', organizationId)` ainda passariam. CRT-3 só asserta que `from('organizations')` foi chamado (`commission-mode-sync.test.ts:211-217`). Ação: seedar org-b primeiro (ou ordem invertida) e/ou capturar o filtro `id=org-a`. |
| F-2 | P1 | Não | SYN-10b não asserta valor de comissão (FV-7), só modo e 1 write (`:153-162`). Adicionar `commission()===10`. SYN-10 (ambos os modos) usa recebido 100%, valor 100 é igual nos dois: só o modo prova a sync. |
| F-3 | P1 | Não | SYN-11 só indireto: nenhum teste prova que a sync ocorre antes de gravar parcelas/liberar além do valor final (SYN-1/2 cobrem liberação; SYN-9 cobre "sem write em falha"). Aceitável; ordem "antes de parcelas" não verificada. |
| F-4 | P2 | Não | ORG-5 usa `JSON.stringify(changes).toContain(...)`: não distingue before/after invertidos. Asserir `changes` estruturado. |
| F-5 | P2 | Não | Fake `.neq` é `r[col] !== val` (`fake-supabase.ts:136`): linha com `null`/chave ausente é atualizada, SQL não atualizaria (NULL<>x = NULL). Seeds novos não usam null (OK), mas D3 só é provada pela forma do update (SYN-6). Limitação conhecida (FV-2). |
| F-6 | P1 | Sim para ship (não para aceite fast) | E2E: `setCommissionMode` muta a org do worker (`scope: 'worker'`) e não restaura; testes seguintes herdam o último modo (OS-I-02/03 `proportional`, OS-I-04 `full`). Os que recebem 100% são agnósticos, mas há dependência de ordem. OS-I-03 é `test.fail` (KF-24): um erro de setup seria mascarado como "falha esperada". Ver F-7. |
| F-7 | P1 | Sim (rodar antes de ship) | E2E alterados por leitura e não executados (FV-9). Checar: `shop.api.put('/api/organizations')` requer `settings.update` no usuário do `shop`; seletor `getByRole('switch', {name:/comiss/i})` count 0; texto `Comissão: Integral ao gerar o pagamento`. |
| F-8 | P2 | Não | UI-1..3 e ST são só texto de fonte (FV-6); regex `USelect ... :disabled` e `method: 'PUT', body: form` frágeis a reformatação. Não declarar "UI testada". |

Checks sem problema [V]: seed nunca `null`; SYN-9 asserta org != modo da OS (FV-5); SYN-3/4/5/6 verificam filtros e writes; `failNext` consome a 1ª chamada da tabela alvo (ORG-9, CRT-4, SYN-13/14) e o handler não lê `organizations`/`employee_financial_records` antes dessa chamada (grep), então o 500 vem da leitura pretendida; f2-handlers-p0/f3-p0 usam throw/`breakEvents` em `service_order_events`, não consomem a falha da org (FV-3 ok); sem referências restantes a `releaseFull`/`Liberar 100%` fora do teste estático (FV-10 ok); camada fast correta; E2E mínimo.

## Lacunas
- DB-1/DB-2 (coluna NOT NULL default `full`, CHECK rejeita `'x'`/null): sem teste em `tests/db`. Migração está correta por leitura [V], mas não testada. Bloqueante apenas se a política exigir teste P0 de DB antes do ship; recomendado.
- DB-3, DB-4: não implementados. Não bloqueantes (P1); DB-4 documentaria F-5.
- SYN-16 (claw-back relê org): coberto por P41c. SYN-11: parcial (F-3). SYN-19: [H] concorrência, não testável em fake; não bloqueante. SYN-20: coberto por ST-1 (motor não referencia `organizations`) + testes existentes `commissions-release`; não bloqueante.
- ORG-11: não implementado (P2 caracterização). Não bloqueante.
- UI-4 (modal usa modo da org com fallback da OS): não coberto. P2, não bloqueante.
- E2E suspeitos money-flows / installments-extra-down-payment / status-editing / undo-cancel: grep [V] mostra que não assertam comissão parcial dependente de modo (undo-cancel/status-editing usam recebimento integral ou sem pagamento; money-flows e installments-extra-down-payment sem asserção de comissão). Risco baixo; não executados, então não confirmados. Não bloqueante, mas incluir na execução E2E.

## Bloqueantes para ship
1. Executar E2E de comissões (F-7) e, se houver stack, DB-1/DB-2. Nenhum bloqueante para aceitar a suíte fast.
