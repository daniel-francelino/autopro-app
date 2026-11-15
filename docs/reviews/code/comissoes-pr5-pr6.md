# Revisao de codigo independente: comissoes PR-5 (US-11) e PR-6 (US-05)

Escopo: somente leitura. Evidencia: git diff, leitura dos fontes e execucao de `npx vitest run tests/fast/commissions tests/fast/reports tests/fast/financial tests/fast/os-history` (39 arquivos, 1087 passed, 9 expected fail, 5 todo, 0 falhas). Nenhum codigo ou teste foi alterado.

## Veredicto

- PR-5: APROVADA COM RESSALVAS (1 achado Maior de corrida, correcao de uma linha; nenhum bloqueante).
- PR-6: APROVADA COM RESSALVAS (nenhum bloqueante nem maior; 3 menores e 2 observacoes).

## PR-5 (US-11): bloqueio 409 de cancelar/excluir OS com comissao paga

### Verificado OK
- 409 antes de qualquer escrita. `cancel.post.ts:124-133`: a leitura de comissoes e `assertNoPaidCommission` vem depois so de leituras (payment, parcelas, cashEntries nas linhas 40-98) e antes do primeiro delete/revert (loop na linha 140). `[id].delete.ts`: comissoes sao o passo 1 (linhas ~68-79), antes de parcelas, transacoes e do soft delete da OS.
- Registro estornado nunca apagado nem reestornado: a selecao agora tem `.is('deleted_at', null)` (`cancel.post.ts:130`, `[id].delete.ts:76`) e o delete fisico tambem (`cancel.post.ts:163`, `[id].delete.ts:109`). Fecha o risco de credito duplo descrito em P5-04.
- D-12 respeitado: a consulta filtra `record_type = 'commission'` (`cancel.post.ts:128`); bonus e adiantamento nao bloqueiam. O guard recebe so linhas ativas (`service-order-paid-commission-guard.ts:10-14`).
- Isolamento por org: `organization_id` na consulta de comissoes; OS de outra org cai no 404 antes.
- Mensagem unica, em portugues, acionavel (`service-order-paid-commission-guard.ts:4`). Diverge da redacao em ingles de `payment.delete` (cancel.post.ts ainda emite mensagens em ingles nas linhas 61/77/95), mas D-13 permitia texto proprio. Observacao apenas.
- Extras: limite de 500 para `reason` validado antes de qualquer escrita em `[id].delete.ts:42-44` e em `bulk-delete.post.ts:55`; truncamento da descricao do extrato em 300 (`commission-paid-reversal.ts:158`). Corretos e coerentes.
- Outros caminhos: grep em `server/api` nao encontra reabertura de OS, cancelamento em lote nem outro endpoint que mude OS para `cancelled` ou apague OS (so `cancel.post.ts`). `service-order-commissions.ts` (recalculo) nao apaga pagas (`:526`, guarda de paga). Nenhum caminho sem bloqueio encontrado.
- Testes: `tests/fast/commissions/pr5-cancel-delete-os.test.ts` passa.

### Achados

**P5-F1 (Maior, corrida): delete fisico da comissao nao e condicional ao status.**
Evidencia: `cancel.post.ts:163` e `[id].delete.ts:109` fazem `.delete().eq('id', commission.id).is('deleted_at', null)` sem `status`. Janela: o guard le a lista (pendente), um pagamento (`pay.post.ts:97` ou lote `pay-commissions-bulk.post.ts:140`) conclui em seguida, e o delete remove fisicamente uma comissao agora paga. A despesa e o debito no saldo permanecem sem registro de comissao (pago sem origem), o oposto do que a US-11 quer evitar. Como o `commission.financial_transaction_id` lido e nulo, o loop nao reverte o dinheiro. Janela estreita (ms a segundos), probabilidade baixa, impacto alto em integridade.
Correcao simples (mesmo padrao ja usado em `reports/commissions/[id].delete.ts`): acrescentar `.neq('status', 'paid')` (ou `.eq('status', commission.status)`) e `.select('id')`, e tratar 0 linhas como conflito (409 ou aviso). Em `cancel.post.ts` o resultado ja e checado so por `error`; usar tambem o numero de linhas afetadas para nao contar `deletedCommissions` nem registrar historico de comissao nao removida. Ressalva: mesmo com isso a OS poderia ser cancelada com um pagamento recem concluido; o ideal e reler as pagas depois do delete, mas isso e fora de escopo simples.

**P5-F2 (Menor, pre-existente): resultado do delete de comissao ignorado em `[id].delete.ts:109`.** `deletedCommissions++` incrementa sem checar erro (em `cancel.post.ts:163-165` o erro e checado para o historico, mas o contador tambem incrementa sempre). Auditoria pode superestimar. Nao introduzido pela PR.

**P5-F3 (Menor): inconsistencia de idioma/estilo entre mensagens 409 do mesmo handler** (portugues novo vs ingles existente). Cosmetico.

## PR-6 (US-05): filtro "Filtrar por" entrada/geracao/pagamento

### Verificado OK
- Semantica (`commission-date-filter.ts`): `entry` mantem o comportamento anterior (bonus por `reference_date`, demais por `order.entry_date`); `generation` usa `reference_date` de todos; `payment` usa `payment_date`. Datas invalidas nao entram (`:42`), exceto no caso de pendentes em `payment` (ver abaixo). Comparacao por dia local, mesmo padrao de `parseDateRange`.
- Fallback de valor invalido: `normalizeCommissionDateField` volta para `entry` (servidor, lista e exportacao). Testado em `commissions-report-datefield.test.ts`.
- Ordenacao `sortBy=date` usa `commissionSortDate` por campo, igual na tela e na exportacao (`commissions.get.ts:221`, `export-commissions.post.ts:170`). Em `payment`, pendentes ficam com string vazia (ultimos em desc, primeiros em asc); aceitavel.
- KPI = grafico: ambos derivam de `commissionOnlyRecords` (`commissions.get.ts:142-173`), arredondados com `roundMoney`. Em relacao aos itens: a lista pode incluir bonus quando nao ha filtro de tipo, enquanto KPI e grafico so somam comissao (decisao ja existente, comentario na linha 137). `total` pode ser maior que `paid + pending` se houver status diferente de pago/pendente (cancelado); aceitavel, mas vale saber.
- Exportacao x tela: mesmo filtro, mesma ordenacao, subtitulo com o campo usado. Registros soft deleted agora excluidos em ambos (`nullColumns: ['deleted_at']`), alinhado com a PR-4.
- Tipagem: `payment_date` adicionado em `CommissionReportItem` e nas interfaces do servidor; `dateField` como `Ref<string>`; sem erros nos testes. `useReportQueryParam<string>` funciona com default `'entry'`.
- Regressoes em outras telas: `dateField` so e consumido por `commissions.vue`; as demais paginas de `useReportDateRange` desestruturam apenas seus campos. A chave compartilhada `autopro:report-params` ganha a entrada `dateField`, sem colisao com as outras chaves (`from`, `to`, etc., ja usadas por todas).

### Achados

**P6-F1 (Menor, decisao de produto): com `payment`, registro sem `payment_date` nunca e excluido** (`commission-date-filter.ts:35`). O texto da US-05 cobre pendentes. O efeito colateral: tambem entram cancelados e pagos legados sem `payment_date` (se existirem; os caminhos atuais gravam `payment_date` ao pagar, `pay.post.ts:97`, lote `:140`), e os pendentes de qualquer periodo e OS entram nos KPIs "Total" e "Pendentes". Aceitavel e documentado no cabecalho do arquivo, mas recomenda-se: (a) restringir a `status === 'pending'` para nao incluir cancelados/pagos legados (mudanca de uma linha: `if (!record.payment_date) return record.status` normalizado `=== 'pending'`), ou (b) confirmar com o produto e checar em producao se ha pagos sem `payment_date`. Hoje o `status` nao e recebido pela funcao.

**P6-F2 (Menor): subtitulo da exportacao sem espaco**: `export-commissions.post.ts:203` gera `Período (Geração):01/11/2026 a ...` (falta espaco depois de `:`).

**P6-F3 (Menor, a11y): seletor sem rotulo associado** (`CommissionsFilters.vue`, bloco "Filtrar por"). O rotulo e um `<p>` sem `for`/`id`; `USelect` nao recebe `aria-label`. Sugerido `aria-label="Filtrar período por"` ou `UFormField`. O destaque de coluna usa classe de texto (`text-primary`, `font-semibold`), nao depende so de cor.

**P6-O1 (Observacao): valor invalido vindo da URL/localStorage.** Servidor cai em `entry`, mas a UI mantem o valor invalido no estado; o rotulo mostra "Entrada da OS" (fallback correto) e nenhuma coluna e destacada, o seletor pode aparecer vazio. Normalizar no cliente seria melhor, nao bloqueante. O valor persiste no localStorage compartilhado entre sessoes (usuario que escolheu "Pagamento" volta com ele, mas o rotulo "(Pagamento)" no titulo deixa claro).

**P6-O2 (Observacao, escopo): mudancas nao pedidas na PR-6**: opcoes de forma de pagamento corrigidas (`transfer`, `bank_slip`, `check`) e `matchesPaymentMethodFilter` (`report-helpers.ts`), arredondamento dos KPIs, grafico por funcionario so com comissao, e a exportacao passou a ignorar bonus sem OS (ja ocorria antes). Sao correcoes coerentes e cobertas por testes, mas ampliam o diff; registrar no PR.

## Resumo de severidade

| ID | Severidade | PR | Resumo |
|---|---|---|---|
| P5-F1 | Maior | 5 | Delete fisico da comissao sem condicao de status: janela contra pagamento concorrente |
| P5-F2 | Menor | 5 | Resultado do delete ignorado (pre-existente) |
| P5-F3 | Menor | 5 | Mensagens em idiomas mistos |
| P6-F1 | Menor | 6 | `payment` inclui cancelados/pagos sem data, alem dos pendentes |
| P6-F2 | Menor | 6 | Subtitulo sem espaco |
| P6-F3 | Menor | 6 | Seletor sem rotulo acessivel |
| P6-O1/O2 | Observacao | 6 | Valor invalido no cliente; escopo ampliado |

Bloqueantes: nenhum.
