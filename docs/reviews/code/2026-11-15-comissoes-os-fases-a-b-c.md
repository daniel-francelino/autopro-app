# Revisão de código: comissões e motor da OS, fases A, B e C (mudanças não commitadas)

Escopo: diff do working tree (sem docs e sem migration M-2). Revisão independente, somente leitura.
Validação executada: `vitest run tests/fast/{commissions,service-orders,reports,financial,os-history,access}`: 76 arquivos, 2556 passam, 17 expected-fail, 11 todo, 0 falhas. Não rodei lint/typecheck nem o app no navegador.

Veredito: APROVADO COM RESSALVAS. Sem bloqueador de segurança ou tenant. 2 itens Médios a decidir antes do deploy.

## Achados

### M1 (Médio) Estornar e regerar não é atômico (OSCommissionsRecalcModal.vue, `confirm()`)
Evidência: o modal faz `DELETE /api/reports/commissions/:id` por comissão paga (cada um move saldo e extrato) e só depois `POST generate-commissions`. Se o 2º estorno ou o POST final falharem (400/409/rede), os pagamentos já estornados ficam estornados e nada é regerado. A mensagem cobre só falha de estorno ("N estorno(s) já concluído(s)"); falha do POST cai no `catch` genérico sem avisar que houve estorno.
Impacto: comissão sumida da OS até a pessoa regerar manualmente; dinheiro já devolvido ao saldo.
Recomendação: validar tudo que o POST valida (motivo, data, regra aplicável via preview) antes do 1º estorno; no `catch` do POST informar explicitamente que os estornos foram feitos. Ideal: endpoint servidor único.

### M2 (Médio) Permissão divergente no fluxo estornar e regerar
Evidência: botão em OSResponsiblesCard.vue usa `canUpdate`; o estorno exige `financial.delete` (`server/api/reports/commissions/[id].delete.ts:20`). Usuário com `orders.update` sem `financial.delete` recebe 403 no meio do fluxo (sem efeito parcial se for o 1º estorno, mas confuso).
Recomendação: exibir o botão só com as duas permissões, ou checar antes.

### M3 (Médio, hipótese) Recálculo a partir de itens legados (`server/api/service-orders/index.post.ts`, bloco `totalsRecalculated`)
Evidência: `computeServiceOrderTotals` descarta item sem `description/name` ou com `quantity <= 0` e zera `unit_price` ausente; `getItemTotal` no front mostra que existem itens lidos por `total_price`/`total_amount`. Qualquer edição que envie `discount`/`apply_taxes`/`items` numa OS legada recalcula a partir dos itens gravados e pode alterar `total_amount`. Não encontrei dado real que prove. Mitigação já prevista no plano: B2 (modo sombra, SELECT somente leitura) antes do deploy.

### B1 (Baixo) Taxa de imposto vem do cliente
`selected_taxes[].rate` é aceito como enviado (só `calculated_amount` é recalculado). Sem vazamento entre organizações, mas o cliente pode forjar alíquota. O plano define "snapshot gravado", então é coerente; registrar como risco aceito ou validar contra o cadastro da organização.

### B2 (Baixo) `recalculateServiceOrderPaymentStatus` sem filtro `type='income'`
`server/utils/service-order-payment-status.ts`: `[id].get.ts` soma só `type='income'`, o recálculo soma qualquer transação paga ligada à parcela. Hoje não há despesa com `service_order_installment_id`, mas alinhar com o GET evita divergência futura.

### B3 (Baixo) Mensagem do 409 do COM-44 cita só "comissão"
`financial/[id].delete.ts` bloqueia despesa ligada a qualquer `employee_financial_records` pago (inclui advance/salary/discount, que o Financeiro ainda paga). A mensagem e o modal falam de comissão e levam a Relatórios > Comissões; o estorno não restringe `record_type` (`commission-paid-reversal.ts`), então funciona, mas o texto é impreciso. Exclusão em lote (`financial/index.vue:640`, `Promise.all`) usa o mesmo endpoint: o guard vale, mas o 409 em lote cai no toast genérico (o modal COMMISSION_PAID_EXPENSE só trata a exclusão individual).

### B4 (Baixo, informativo) Contratos novos e mudanças de comportamento
- `POST /api/service-orders`: 400 "Status da OS inválido." (status fora da whitelist; `cancelled` na criação também); `payment_status`, `total_*`, `calculated_amount` do corpo ignorados; edição só de status não toca totais. Verificado nos chamadores do front (status-only, duplicar, CreateModal, NfseIssueModal): compatíveis.
- `pay.post.ts` (relatório): 400 para record_type fora de `commission|bonus`. Conferir se a tela de Relatórios > Comissões ainda exibe "Pagar" para advance/salary/discount (não verifiquei a UI).
- Pagar com conta informada inativa/excluída passa de aceito para 400 (`resolveCommissionPayAccount`); mensagem de erro mudou ("Conta bancária inválida, inativa ou excluída.") nos dois endpoints.
- `financial/[id].delete`: novo 409 com `data.code = COMMISSION_PAID_EXPENSE`.
- KPIs/export de comissões: total = pago + pendente (cancelada fora), conforme D8.
- Lucro por OS passa a subtrair impostos (D5, retroativo). Verifiquei que `profit-by-order.get.ts` e `overview.get.ts` também usam `total_cost_amount`; confirme que ambos passam por `calculateByOrderPeriodData` (não li esses dois arquivos a fundo).

## Verificações sem achado
- Tenant isolation: todas as leituras novas filtram `organization_id` (`commission-pay-account.ts`, guard em `[id].delete.ts`, recálculo de `payment_status`, transações e parcelas). Conta excluída é recusada (`deleted_at is null`). `organizations.default_bank_account_id` existe na migration 001.
- `payment_status`: recebido em centavos, tolerância de 1 centavo, total 0 sem recebimento = pending, sinal conta, estorno (soft delete) rebaixa. `index.post.ts` só reclassifica quando totais foram recalculados e depois do update confirmado.
- Motor `computeServiceOrderTotals`: centavos, desconto limitado ao subtotal, impostos sobre total líquido, custo = custo x quantidade. Comissão consome desconto e imposto recalculados (`discountForCommission`/`taxesForCommission`); status-only usa os valores gravados. `commissionInputsChanged` recebe o merge `{...existingOrder, ...orderPayload}` corretamente.
- Front: CreateModal delega ao motor via `computeDraftServiceOrderTotals` (mesma aritmética do servidor); `getItemsSubtotal` e `getItemTotal` unificados; duplicação (Modal.vue e service-orders.vue) envia `selected_taxes`. `formatPaymentDate` usa `dayKeyBRT` (legado `YYYY-MM-DD` inalterado, inválido = "—").

## Testes alterados: houve enfraquecimento?
Não encontrei asserção enfraquecida sem justificativa registrada. Alterações são mudanças de contrato decididas (D2, D4, D5, D8, COM-13) e há cobertura nova:
- `it.fails` KF-36, KF-37, KF-31, KF-39 viraram `it` normais com asserções positivas (e novos casos de preview, motivo obrigatório, 409 com pago).
- `reports-consistency` R22 e `commissions-report-us12`: total deixou de somar cancelada (D8), com teste novo dedicado.
- `payments.test.ts`: casos baseados em status de parcela foram trocados por casos baseados em transações (mesma cobertura de org e soft delete, mais 1 centavo e total 0). Perdeu-se o caso "parcela marcada paid sem transação" como paid; agora é pending, intencional (D2).
- `f2-handlers-p0`: o teste deixou de afirmar que `total_cost_amount`/`payment_status` do cliente são gravados (agora ignorados). Correto pela decisão, mas reduz a lista de `changes` esperada.
- P10-22 é teste estático por regex sobre o código-fonte (frágil a refactor); aceitável, mas não substitui os testes comportamentais P10-01/02.
- `phase5b-bank-commission-guards`: só adicionou `record_type: 'commission'` ao seed (necessário pela A4).
Lacuna: sem teste de integração para o fluxo do modal (apenas o contrato puro `commission-regenerate.ts` é testado); M1/M2 não têm cobertura.

## Arquivos principais
`server/api/service-orders/index.post.ts`, `lib/utils/service-order-totals.ts`, `server/utils/service-order-payment-status.ts`, `server/utils/commission-pay-account.ts`, `server/api/financial/[id].delete.ts`, `app/components/service-orders/OSCommissionsRecalcModal.vue`, `app/components/service-orders/detail/OSResponsiblesCard.vue`, `app/pages/app/financial/index.vue`, `app/utils/commission-regenerate.ts`.
