# Comissões: decisões de snapshot multi-regra (COM-11), texto da notificação (COM-13) e fuso da M-2 (DA-2/DA-3)

Data: 2026-11-15. Autor: software-architect. Escopo: análise e recomendação; nenhum código, teste ou migration foi alterado.
O `status` da OS (COM-4) está fora deste documento (ver `docs/architecture/os-motor-calculo-total-status.md`).
Legenda: [V] verificado no código/documento (arquivo:linha); [H] hipótese, não verificada.

## 1. Resumo das recomendações

| Ponto | Recomendação | Migration | Decisão residual do responsável |
|---|---|---|---|
| COM-11 | Manter `null` nos campos de regra do registro quando houver várias regras. Fechar Q16 como atendido para regra única. Se o detalhamento por regra for desejado, gravá-lo no payload de auditoria/histórico (PR-14), não em coluna nova. Sem preenchimento retroativo (Q8). | Não | Confirmar que o relatório/cliente não precisa ver, por registro, as regras de uma comissão multi-regra. |
| COM-13 | Manter um único texto, sem variante por comissão paga, com redação mais clara. O modelo de notificação não tem título (só `body`). Texto proposto na seção 3. | Não | Aprovar o texto (e dizer se quer a variante "com comissão paga", que exige verificar o recálculo antes). |
| DA-2 | Exportação em BRT fixo. Já é assim hoje no dia (`formatOptionalDate`). Corrigir só o "gerado em" do export, que usa o fuso do processo. | Não | Nenhuma (apenas confirmar). |
| DA-3 | Usar Intl com `America/Sao_Paulo` (utilitário `lib/utils/brazil-time.ts`), não `-03:00` fixo. É o que o código, os testes e a migration já usam. A anotação "usar offset fixo salvo decisão contrária" em COM-75/respostas do responsável deve ser invertida. | Não | Confirmar a inversão (Intl em vez de offset fixo). |
| Extra (M-2) | A decisão "só a data, em Brasília" não está cumprida na tela: `app/utils/payment-date.ts` usa o fuso do navegador. Ajustar para `dayKeyBRT`. | Não | Nenhuma. |

## 2. COM-11: snapshot de comissão com várias regras

### Fatos verificados
- [V] `computeEmployeeEntitlements` calcula `singleRule` só quando `distinctRuleIds.size === 1` (`server/utils/service-order-commissions.ts:207-209`). Com várias regras, `commissionType`, `commissionPercentage`, `commissionBase`, `commissionRuleId`, `commissionRuleVersionId`, `commissionRuleName` e `commissionAmountSnapshot` ficam `null` (`:223-225`, `:229-232`). `commissionPlanId` só se preenche se todas as regras são do mesmo plano (`:228`).
- [V] O comentário da função documenta isso como decisão de desenho: o ledger `employee_financial_records` tem uma linha agregada por funcionário por evento de liberação (`:148-159`).
- [V] O insert grava `snapshotPayload` na linha agregada (`:627-643`) e tem fallback sem snapshot se as colunas não existirem (`:651-657`).
- [V] O cálculo já sabe a regra de cada item: `computeEmployeeOrderCommission` devolve `perItem` e `allMatches` (`:199-206`), e `service-order-item-commissions.ts:98-107` monta `item.commissions[]` com `commission_rule_id`/`commission_rule_version_id` por item. [H] Se esse `item.commissions` é persistido por item e consultável depois: não verifiquei a persistência.
- [V] O evento de histórico `commission.released` leva `rule_name` (`service-order-commissions.ts:668-673`), que fica `null` no caso multi-regra.
- [V] `docs/testing/comissoes-pr0-verificacao.md:21-25`: testes CHAR-43/CHAR-44 fixam o comportamento; colunas de regra vêm da migration `20240101000085` (`...000085_create_employee_commission_plans.sql:399,430`). Sem código de preenchimento retroativo.
- [V] Q8 (decidido): sem preenchimento retroativo (`docs/product/comissoes-priorizacao.md:281`). Q16 está "a verificar" (`:289`) e a verificação do PR-0 já responde: o motor novo grava a regra, mas só para regra única.
- [V] Recálculo: usa as regras vigentes e recalcula o direito (`calculateCommissionEntitlements`, `:243+`). O snapshot não é insumo do recálculo, é só rastreabilidade. [H] Conclusão baseada na leitura parcial; o fluxo de reconciliação não foi relido por inteiro.

### Alternativas
| Alternativa | Prós | Contras |
|---|---|---|
| A. Manter `null` (estado atual) | Zero mudança, sem migration, contrato do relatório preservado. Um valor errado nunca é gravado (não há "regra principal" arbitrária). | Não há como saber, olhando só o registro, quais regras geraram o valor. `null` é ambíguo: "legado/sem regra" e "várias regras" têm o mesmo aspecto. |
| B. Coluna jsonb com a lista de regras aplicadas (ex.: `commission_rules_snapshot`) | Rastreabilidade completa por registro, consultável. | Exige migration (coluna nova, a 000085 não cobre) e mudança em tipos, relatório e fallback `isMissingCommissionSnapshotColumn`. Duplica o que o `item.commissions` já calcula. Cria um segundo "formato de verdade" ao lado das colunas escalares. Sem retroativo, a coluna nasce vazia para as 1.903 legadas. |
| C. Campo resumo (ex.: `commission_rule_name = 'Várias regras (3)'`) | Barato, diferencia "multi" de "sem regra" na tela. | Mistura texto de exibição com dado de rastreio; `commission_rule_id` seguiria `null`, então não resolve auditoria. Se exigir coluna nova, também é migration; se reaproveitar `commission_rule_name`, o campo passa a ter dois significados e pode quebrar quem espera nome real de regra. |
| D. Registrar a lista de regras aplicadas no payload de auditoria/histórico (PR-14) e manter `null` no registro | Sem migration. Rastreabilidade por registro é exatamente o escopo da PR-14, que já planeja cobrir recálculo/liberação (`docs/testing/comissoes-pr0-verificacao.md:40-41`). Aproveita o dado que o cálculo já tem em memória. Aditivo: não muda contrato do relatório. | Rastreio fica na trilha de auditoria, não no registro. Só vale daqui para frente (coerente com Q8). Depende do payload do evento aceitar o campo extra [H: schema do payload de `service_order_events` não verificado]. |

### Recomendação
Alternativa A agora, com D como complemento dentro da PR-14 se o responsável quiser o detalhamento. Justificativa:
1. A necessidade de negócio (Q16) é "o registro grava a regra usada". Isso já vale quando há uma regra, que é o caso comum; o multi-regra é a exceção documentada.
2. Uma coluna nova (B/C) tem custo (migration, tipos, relatório, fallback, testes) desproporcional a um benefício ainda não pedido por ninguém, e sem retroativo (Q8) só cobre registros futuros de qualquer forma.
3. O detalhamento por item já existe como cálculo (`item.commissions`); se for preciso reconstruir, a combinação `commission_rule_version_id` por item + payload de auditoria basta, sem coluna agregada.
4. Não gravar uma "regra principal" no multi-regra: seria dado enganoso e quebraria a reconciliação com `commission_amount_snapshot`.

### Impacto
- Migration: nenhuma (A e D). B/C exigiriam uma nova migration (coluna jsonb ou text em `employee_financial_records`), com rollback correspondente.
- Testes: A não muda nada (CHAR-43/44 seguem válidos). D exige novo teste de caracterização do payload da auditoria no caso multi-regra, na PR-14.
- Documentação: fechar Q16 em `docs/product/comissoes-priorizacao.md` como "atendido para regra única; multi-regra sem detalhamento por registro (decisão)"; COM-11 passa a "decidido".

## 3. COM-13: texto da notificação de OS editada com comissão liberada

### Fatos verificados
- [V] Texto atual: `As comissões da OS #${ctx.orderNumber} podem estar desatualizadas após a edição. Revise e recalcule.` (`server/api/service-orders/index.post.ts:418`). É o único produtor de `createNotifications` no `server/` (busca em `server/`: 1 ocorrência além da definição).
- [V] `createNotifications` aceita só `body`, `linkPath`, `category`, `source` (`server/utils/notifications.ts:3-10`); a tabela guarda `type: 'system'`. Não existe título. [V] A UI mostra "AutoPro" como remetente fixo e o `body` abaixo (`app/components/NotificationsSlideover.vue:117,126-128`). Portanto o "título" da pergunta é, na prática, "AutoPro" (fixo) e não é editável por este texto.
- [V] A notificação dispara quando a edição mudou insumos do cálculo (itens, desconto, impostos, responsáveis, data de entrada) e existe QUALQUER registro `commission` não excluído da OS, de qualquer status (`index.post.ts:306-321`, `:366-373`). Ou seja, o código não distingue comissão pendente de paga.
- [V] Destinatários: dono, admin e quem tem `financial.update`, exceto o autor (`notifications.ts:37-80`, `index.post.ts:384`). Uma notificação por destinatário e OS até o próximo `commission.recalculated` (`:375-413`). Link para a OS (`:383`).
- [V] Convenção pt-BR do projeto nos textos de servidor: frases completas com acentuação, "OS #número", tom neutro e direto, imperativo curto (ex.: texto atual; mensagem de `commissions/index.post.ts:96` com "Atenção: ..."). Sem emojis.

### Avaliação do texto atual
- Clareza: "após a edição" não diz quem editou nem o que mudou; "Revise e recalcule" é bom, mas não diz onde.
- Tom: correto e neutro. "podem estar desatualizadas" é honesto (o sistema não recalcula sozinho).
- Falha principal: não informa que a ação é feita dentro da OS (o clique abre a OS, então isso é tolerável).
- Ambiguidade: "Revise" sem objeto; o leitor pode entender que revisa a OS.

### Proposta (para aprovação)
O modelo não tem título; o cabeçalho exibido é "AutoPro". Proposta de `body`:

- Texto A (recomendado, único, sem consulta extra):
  `A OS #123 foi editada e as comissões já geradas podem estar desatualizadas. Abra a OS, revise os valores e recalcule as comissões.`
- Variante B (opcional, "com comissão paga"):
  `A OS #123 foi editada e tem comissões já pagas que podem estar desatualizadas. Abra a OS e revise antes de recalcular.`

Recomendação: aprovar só o Texto A. Motivos:
1. A variante B exige que o código consulte o `status` dos registros (hoje o select traz só `id`, `index.post.ts:314`) e dois ramos de texto/teste. Custo pequeno, mas só se justifica se o comportamento do recálculo sobre comissão paga estiver claro. [H] O recálculo trata pendente/paga (o comentário `service-order-commissions.ts:152-153` cita reconciliação pending/paid), mas não verifiquei se ele altera valor já pago; a frase "revise antes de recalcular" pressupõe um risco que não confirmei.
2. O Texto A é verdadeiro para qualquer status e não promete nada sobre o recálculo.
3. Se o texto mudar, o impacto é de um teste de string. Hoje [H] os testes do PR-10/11 podem comparar o texto atual (cenários D-12 em `docs/testing/comissoes-cenarios-pr10-pr11.md:94`); ajustar a expectativa junto.

### Impacto
- Migration: nenhuma. Código: uma string em `index.post.ts:418` (e, se houver B, um select de `status` e um ramo). Testes: atualizar a asserção do `body` nos testes de notificação da OS.

## 4. DA-2 e DA-3: fuso da exportação e offset BRT (M-2)

Decisão já tomada: M-2 exibe só a data, em Brasília.

### Fatos verificados
- [V] Utilitário único: `lib/utils/brazil-time.ts:1-2` define `BUSINESS_TIME_ZONE = 'America/Sao_Paulo'` e o comentário diz "calculado por Intl (sem offset fixo)". `dayKeyBRT` (`:31-45`) e `noonBRTIso` (`:53-61`) usam `Intl.DateTimeFormat` com esse fuso. Não há `-03:00` fixo no código de produção (busca por `-03:00`: só testes e comentários).
- [V] Testes cobrem DA-3 explicitamente: `tests/fast/utils/brazil-time.test.ts:57-59` (2018-12-01T02:30Z = dia 01 em Brasília com horário de verão; offset fixo daria dia 30/11) e `:93` (`noonBRTIso('2018-12-01')` = 14:00Z). Rodam com TZ do processo em `America/Sao_Paulo` e `UTC` (`tests/support/tz.ts`).
- [V] A migration usa o fuso nomeado, não offset fixo: `supabase/migrations/20240101000111_employee_financial_records_payment_date_timestamptz.sql:30` (`(payment_date + time '12:00') AT TIME ZONE 'America/Sao_Paulo'`) e o comentário da coluna `:35`. O teste de banco usa o mesmo fuso (`tests/db/payment-date-timestamptz-migration.test.ts:27,49`).
- [V] Exportação: `formatOptionalDate` converte por `dayKeyBRT` (`server/utils/report-helpers.ts:268-278`) e o export de comissões a usa para `payment_date` (`export-commissions.post.ts:197`). Logo DA-2 (BRT, independente do navegador/servidor) já está cumprido para as datas. `commission-date-filter.ts:7,24-26` também usa `dayKeyBRT`.
- [V] Inconsistências remanescentes:
  - `formatDateTime` do export ("gerado em", `export-commissions.post.ts:35-43`, usado em `:175`) formata sem `timeZone`, ou seja, no fuso do processo. [H] Em produção o processo roda provavelmente em UTC (comentário em `tests/support/tz.ts:1`), o que mostraria o horário 3 h adiantado. Não é payment_date, mas é o mesmo tipo de defeito e fica no mesmo documento exportado.
  - `app/utils/payment-date.ts:1-11` exibe o instante ISO com `getDate()/getMonth()` do navegador, contrariando a decisão "em Brasília" (a nota do arquivo diz "usa o fuso do navegador"). Para usuário fora de Brasília, um pagamento às 22:00 BRT apareceria no dia seguinte. [V] Isso já era a consequência aceita da antiga "Q-H" (`docs/data-integrity/audits/comissoes-us14-payment-date-impacto.md:102`), mas a decisão nova a substitui.
  - `formatDateKey`/`formatDayLabel` (`report-helpers.ts:53-60`) usam fuso local; fora da M-2, mencionado só para registro.
- [V] COM-75 (`docs/engineering/comissoes-pendencias.md:168`) lista DA-2/DA-3 como em aberto e a seção de respostas (`:331`) diz "usar offset fixo -03:00 salvo decisão contrária"; o documento de impacto recomenda Intl (`...impacto.md:268`). O código e a migration já seguem Intl.

### Alternativas (DA-3)
| Alternativa | Prós | Contras |
|---|---|---|
| Offset fixo `-03:00` | Simples; o Brasil não tem horário de verão desde 2019. | Erra o dia para instantes entre 2018-10 e 2019-02 etc., quando houve DST (-02:00), por exemplo 00:00-00:59 locais (teste `brazil-time.test.ts:57-59`). Diverge da migration (que usa o fuso nomeado) e do banco (`AT TIME ZONE 'America/Sao_Paulo'`), gerando dia diferente entre app e SQL para datas antigas. Quebra a regra de "um único utilitário". Exigiria reescrever `brazil-time.ts` e os testes DA-3. |
| Intl `America/Sao_Paulo` (atual) | Correto historicamente e se o horário de verão voltar; igual ao banco; já implementado e testado; uma só fonte. | Depende do ICU/tzdata do runtime (Node tem ICU completo por padrão; [H] ambiente de deploy não conferido); custo de CPU de `Intl.DateTimeFormat` por linha é irrelevante para os volumes atuais (milhares de linhas) [H, sem medição]. |

### Alternativas (DA-2)
| Alternativa | Prós | Contras |
|---|---|---|
| Exportar em BRT fixo (atual) | Documento estável, independente de quem gera ou do servidor; bate com a tela decidida (Brasília) e com o filtro (`commission-date-filter.ts`). | Usuário fora de Brasília vê o dia de Brasília (aceito: o negócio é único em BRT). |
| Fuso do navegador | Coincide com o relógio do usuário. | O servidor gera o arquivo e não conhece o fuso do navegador sem enviá-lo no corpo; o mesmo relatório mudaria conforme quem exporta; divergiria dos filtros e totais em BRT. |

### Recomendação
- DA-3: Intl `America/Sao_Paulo`, sem offset fixo. Mantém uma única fonte (`lib/utils/brazil-time.ts`), coerência com a migration e risco histórico zero. O horário de verão não existe hoje, mas há pagamentos com datas antigas e o custo da alternativa correta já foi pago. Pedir ao responsável que confirme a inversão da anotação "offset fixo" de COM-75.
- DA-2: BRT fixo, já em vigor para as datas. Complemento: aplicar `timeZone: BUSINESS_TIME_ZONE` ao `formatDateTime` do export (`export-commissions.post.ts:35-43`) e ajustar `app/utils/payment-date.ts` para derivar o dia por `dayKeyBRT` (a decisão "só a data, em Brasília" fica cumprida na tela, no export e no banco). [H] Que `app/` possa importar de `lib/utils/` sem ajuste: `server/` já importa (`report-helpers.ts:3`); o lado `app/` não verifiquei.
- Ordem de deploy inalterada: continua valendo o bloqueio de COM-72 (código PR-15a antes da migration, runbook).

### Impacto
- Migration: nenhuma nova (a `...000111` já usa o fuso nomeado e o rollback também, `supabase/rollbacks/...down.sql:21`).
- Testes: manter `brazil-time.test.ts` (DA-3). Adicionar (a) teste de `formatPaymentDate` com `TZ=UTC` e `TZ=America/Sao_Paulo` para um instante às 21:30 BRT (deve exibir o dia 15), (b) teste do "gerado em" do export com TZ UTC. A cobertura de exportação em `tests/` não foi inspecionada; [H] pode haver teste que assume o fuso local.

## 5. Decisões residuais para o responsável

1. COM-11/Q16: confirmar que, em comissão multi-regra, o registro pode continuar sem regra individual (`null`), com o detalhamento (se desejado) só na trilha de auditoria da PR-14. Se a resposta for "preciso ver as regras no próprio registro", será preciso nova migration (jsonb); isso muda a estimativa.
2. COM-13: aprovar o Texto A (ou editá-lo). Dizer se quer a variante B (com comissão paga); nesse caso, antes verificar como o recálculo trata comissão já paga.
3. DA-3: confirmar Intl `America/Sao_Paulo` no lugar do offset fixo `-03:00` anotado nas respostas de 2026-11-16.
4. DA-2: confirmar exportação em BRT fixo (já é o comportamento) e autorizar os dois ajustes de fuso complementares (`payment-date.ts` na tela e "gerado em" no export) como parte da M-2.

Sem decisão residual técnica além dessas; nenhum item exige migration nova.
