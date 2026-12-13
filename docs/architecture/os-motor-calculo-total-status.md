# Motor de cálculo da OS: total, payment_status e status (COM-4)

Data: 2026-11-16. Autor: software-architect. Escopo: definição por escrito, sem alterar código de produção.
Origem: `docs/engineering/comissoes-pendencias.md` (COM-4, "Respostas do responsável (2026-11-16)"), testes P10-01, P10-02, P10-22 (`tests/fast/service-orders/pr10-edit-liberated-os.test.ts:115-119`) e KF-37 (`tests/fast/service-orders/service-order-edit.test.ts:129-133`).

Convenção deste documento: **[FATO]** foi verificado no código (arquivo:linha). **[HIPÓTESE]** é inferência. **[DECISÃO]** precisa do responsável.

## 1. Resumo e decisão recomendada

Situação verificada [FATO]:

- O servidor grava `total_amount`, `total_taxes_amount`, `total_cost_amount`, `discount`, `status` e `payment_status` exatamente como o cliente envia (`server/api/service-orders/index.post.ts:136-152`, via `keepExisting`). Só `commission_amount` e `items[].commissions` já são sobrescritos pelo servidor (`index.post.ts:194-212`).
- A fórmula de total existe uma única vez, inline no modal (`app/components/service-orders/CreateModal.vue:362-418`). O servidor não tem cópia. Os relatórios e o `OSFinancialCard` apenas leem o valor gravado.
- `payment_status` já é derivado no servidor, a partir do `status` das parcelas, em `server/utils/service-order-payment-status.ts:31-41`, chamado por 6 fluxos. O único ponto que ainda aceita o valor do cliente é a edição da OS (`index.post.ts:137`), que é o KF-37.
- `terminal_fee_amount` não é calculado em lugar nenhum: só é lido/zerado (`payment.delete.ts:178`) e o front nem o envia.

Decisão recomendada:

1. Criar um motor puro `lib/utils/service-order-totals.ts` (mesma convenção do `lib/utils/employee-commission-engine.ts`, já importado por app e server), que calcula `subtotal`, `discount` efetivo, `total_amount`, `total_taxes_amount`, `total_cost_amount` e normaliza `items[].total_price`. Front e servidor chamam a mesma função.
2. No servidor, recalcular e ignorar o que o cliente mandou para esses campos **somente quando o corpo da requisição altera itens, desconto ou impostos** (ou na criação). Chamadas só de status (`orderData: { status }`, usadas em 3 telas) não recalculam, para não reescrever totais históricos.
3. `payment_status`: na edição, nunca vir do corpo. Criação = `pending`; edição = valor persistido. A derivação continua centralizada em `recalculateServiceOrderPaymentStatus`, que passa a comparar o **recebido real** (soma dos recebimentos pagos, líquidos de estorno) com o `total_amount` bruto, em vez de só olhar o `status` das parcelas.
4. `status`: aplicar uma regra apenas de segurança, sem inventar etapas: validar contra a lista de valores existentes, manter `cancelled` somente pelo fluxo de cancelamento (já é assim), e só aceitar as transições que o código já usa. O restante é decisão do responsável (seção 7).
5. Entregar em passos pequenos, com modo sombra (registrar divergência sem recusar) antes de impor. Isso destrava P10-01, P10-22 e KF-37 de imediato; P10-02 depende da regra de status.

## 2. Onde cada valor é calculado hoje

Todos os totais abaixo, exceto os da linha "motor de comissão", nascem no front.

| Valor | Onde | Fórmula real | Observação / divergência |
|---|---|---|---|
| `items[].total_price` | `CreateModal.vue:365-376` | `max(qty,0) * max(unit_price,0)`, sem arredondar | Item só entra se tiver descrição e `qty > 0` (`:383`). Servidor confia no `total_price` enviado. |
| `items[].total_price` (leitura) | `app/utils/service-orders.ts:127-129`; `lib/utils/employee-commission-engine.ts:324-329`; `server/utils/service-order-commissions.ts:103-109`; `OSFinancialCard.vue:12` | `total_price ?? total_amount`, senão `unit_price * qty` | Quatro leitores com pequenas diferenças: em `app/utils/service-orders.ts:128` o fallback dispara quando o total é 0 (`||`); no engine só quando é `null` (`??`). Item de total 0 explícito é lido diferente. |
| subtotal | `CreateModal.vue:386-388` | soma de `total_price` | Sem arredondamento. |
| `discount` | `CreateModal.vue:397` (`max(form.discount,0)`); enviado em `:950` | valor digitado, só limitado a >= 0 | Não é limitado ao subtotal. O servidor grava como veio (`index.post.ts:150`). |
| `total_amount` | `CreateModal.vue:399-401` | `max(subtotal - discount, 0)` | Impostos NÃO entram no total (são custo). Desconto maior que subtotal zera o total, mas o `discount` gravado continua maior (divergência com o motor de comissão, ver abaixo). |
| `total_cost_amount` | `CreateModal.vue:390-395` | soma de `cost_price * qty` dos itens normalizados | Servidor grava o enviado (`index.post.ts:149`). O motor de comissão lê o custo por item (`employee-commission-engine.ts:331-333`), ignorando `total_cost_amount`. |
| `selected_taxes[].calculated_amount` | `CreateModal.vue:403-414` | `total_amount * rate / 100` (todas tratadas como percentuais; `tax.type` é só repassado) | A taxa vem do catálogo no front (`:329`) e é gravada como snapshot. Servidor não reconsulta. |
| `total_taxes_amount` | `CreateModal.vue:416-418` | soma de `calculated_amount` | Base dos impostos é `total_amount` (já com desconto). Zero se `apply_taxes = false`. |
| lucro estimado (exibição) | `CreateModal.vue:584-589`; `OSFinancialCard.vue:20-25` | `total_amount - total_cost - total_taxes - comissão` | Duas cópias iguais entre si. Os relatórios de lucro NÃO subtraem impostos (linha abaixo). |
| `commission_amount` (preview) | `CreateModal.vue:444-465, 575-582`; `app/utils/service-orders.ts:218-288` | `computeEmployeeOrderCommission` com `discount` e `total_taxes_amount` da tela | Usa `fresh > 0 ? fresh : valor armazenado` (`:577-579`). |
| `commission_amount` (servidor) | `index.post.ts:194-212`; `server/utils/service-order-item-commissions.ts:42-114` | mesmo motor `lib/utils/employee-commission-engine.ts:249-295`; soma dos `commission_total` dos itens, arredondada | Já é recalculado no servidor, porém com `discount` e `total_taxes_amount` vindos do cliente (`index.post.ts:197-198`). Sem itens/responsáveis, 0 (`:211`). |
| `commission_amount` (liberação/recálculo) | `server/utils/service-order-commissions.ts:160-200, 347-348` | mesmo motor; entra `order.discount` e `order.total_taxes_amount` gravados | Reutiliza os valores persistidos: um total_taxes errado contamina todas as comissões futuras. |
| fração recebida na liberação | `service-order-commissions.ts:369-373` | modo `full`: 1; senão `min(1, recebido / total_amount)`, `recebido` = soma de `service_order_installments.amount` com `status = 'paid'` (`:358-367`) | Parcela `partial` não conta. Depende de `total_amount`. |
| `terminal_fee_amount` | coluna `supabase/migrations/20240101000018_create_service_orders.sql:137`; `payment.delete.ts:178` (zera) | Não calculado. A taxa por parcelas existe em `payment_terminals.rates` (`20240101000010_create_payment_terminals.sql:31-34`), sem uso para a OS | Campo existe, nunca é escrito com valor. |
| duplicar OS | `detail/Modal.vue:270-290`; `pages/app/service-orders.vue:207-250` | envia `total_amount` e `discount` do original, mas não `total_taxes_amount` nem `total_cost_amount` | O servidor cai no default 0 (`index.post.ts:147,149`). A OS duplicada tem impostos e custo zerados e `total_amount` coerente só por cópia. Dado legado possivelmente inconsistente. |
| receita (relatórios) | `server/api/reports/overview.get.ts:63-72`; `dashboard-stats.get.ts:116-119`; `costs-profit.get.ts:103-108`; `profit-report-helpers.ts:145-147` | soma de `total_amount` de OS com status `completed/invoiced/delivered` (profit helper: sem filtro de status por padrão) | Regime de competência. Lê o valor gravado, não recalcula. |
| lucro por OS (relatório) | `profit-report-helpers.ts:116-130, 145-148, 172-173` | `total_amount - total_cost_amount - commission_amount` | Não subtrai `total_taxes_amount`: diverge do lucro estimado do modal. |
| devedores / clientes | `reports/debtors.get.ts:166-180`; `reports/customers.get.ts:69-70` | pendente = `total_amount` da OS sem plano; "pago" = `total_amount` se `payment_status = paid` | Dependem de `payment_status` correto; `partial` não entra no "pago". |
| bônus / relatório de funcionário | `server/utils/bonuses.ts:204-205`; `employee-report.ts:390-391` | leem `total_amount` e `total_cost_amount` gravados | Dependem do valor gravado. |

Divergências principais (todas [FATO]):

- D-A. Total só existe no front; servidor aceita qualquer número (inclusive total incoerente com `items`). É o caminho dos pagamentos a maior citado em COM-4.
- D-B. Quatro leitores do total do item com regras de fallback ligeiramente diferentes (`||` x `??`).
- D-C. Desconto não limitado ao subtotal: o total é limitado a 0, mas o motor de comissão rateia o `discount` bruto (`employee-commission-engine.ts:271-286`), podendo gerar `revenue` negativo.
- D-D. Arredondamento: o front não arredonda (`CreateModal.vue:376,412`); o banco grava `numeric(15,2)`; o motor de comissão usa `Number(toFixed(2))` (`employee-commission-engine.ts:75`). Pode haver centavos de diferença entre a tela e o gravado.
- D-E. Impostos: o lucro do modal e do `OSFinancialCard` os subtrai; os relatórios de lucro por OS não.
- D-F. Duplicação de OS zera impostos e custo (default do servidor).
- D-G. A comissão do servidor usa `discount`/`total_taxes_amount` do cliente, não valores recalculados.

## 3. payment_status hoje

Mapa de quem escreve [FATO]:

| Fluxo | Efeito em `payment_status` | Referência |
|---|---|---|
| Criar OS | valor do corpo, default `pending`; o modal envia `pending` na criação e o valor atual na edição | `index.post.ts:137`; `CreateModal.vue:926-928` |
| Editar OS | grava o valor do corpo (KF-37) | `index.post.ts:137` |
| Sinal (down payment) | deliberadamente não altera | `down-payment.post.ts:12-20` |
| process-payment (plano restante) | recalcula depois de gravar parcelas | `process-payment.post.ts:340`; ramo "já coberto pelo sinal" `:164` |
| Receber parcela (total ou parcial) | recalcula | `installments/[installmentId]/pay.post.ts:275` |
| Receber extra | recalcula | `receive-extra-payment.post.ts:130` |
| Excluir parcela | recalcula | `installments/[installmentId].delete.ts:198` |
| Excluir pagamento inteiro | recalcula (nenhuma parcela => `pending`); também zera `commission_amount` e `terminal_fee_amount` | `payment.delete.ts:173-180, 204` |
| Estorno de recebimento | recalcula | `server/utils/service-order-receipt-reversal.ts:169` |
| Cancelar OS | não altera `payment_status` | `cancel.post.ts:171-175` |

Regra atual da derivação (`service-order-payment-status.ts:38-41`): sem parcelas => `pending`; todas as parcelas `paid` => `paid`; alguma `paid` ou `partial` => `partial`; senão `pending`.

Valor comparado hoje: **nenhum total**. O resultado depende só do `status` das parcelas. Cada parcela vira `paid` quando a soma dos recebimentos pagos atinge o `amount` dela (tolerância 0,01, `pay.post.ts:73, 175-185, 247-249`). A garantia de que as parcelas somam o `total_amount` existe apenas na criação do plano (`process-payment.post.ts:147-191`, tolerância 0,01 e `balanceDue < -0.01` => 409).

Lacunas verificadas:

- Editar o `total_amount` depois do plano criado (permitido enquanto `canEditServiceOrder` liberar: `app/utils/service-orders.ts:73-84`) deixa as parcelas somando outro valor e o `payment_status` não reflete a diferença.
- O e2e `tests/e2e/service-orders/status-editing.e2e.ts:162-166` registra que a edição do total de OS com pagamento é aceita pelo servidor (`test.fail`, KF-37/38/39). A guarda de edição é só do front.
- Três definições distintas de "recebido": status das parcelas (payment-status), soma de `installments.amount` com `status = 'paid'` (comissão, `service-order-commissions.ts:358-367`) e soma de `financial_transactions` pagas por parcela (`pay.post.ts:175-181`).

### Derivação proposta [HIPÓTESE, aguardando decisão 5 e 6]

Definir `recebido_liquido(OS)` = soma de `financial_transactions.amount` com `status = 'paid'`, `deleted_at is null`, ligadas às parcelas da OS (inclui sinal; exclui estornos, pois o estorno faz soft delete da transação, conforme `service-order-receipt-reversal.ts`), arredondada em centavos. Comparar com `total_amount` (bruto, o que o cliente deve):

- `recebido <= 0,00` => `pending`
- `0,00 < recebido < total - 0,01` => `partial`
- `recebido >= total - 0,01` => `paid`
- `total_amount = 0` com nenhum recebimento: `pending` (hipótese; sinalizar na pergunta 6).

Cobertura dos casos pedidos:

- Estorno: transação deixa de contar; o recalculo (já chamado em `receipt-reversal:169`) rebaixa `paid` para `partial` ou `pending`.
- Desconto: já está embutido em `total_amount` (`total = subtotal - desconto`); a comparação usa o total com desconto. Alterar desconto de uma OS com recebimento muda o total e pode transformar `paid` em `partial`: por isso a edição de total precisa de guarda no servidor (seção 6, passo 5).
- Taxa de maquininha: o cliente deve `total_amount`; a taxa é custo da empresa (valor líquido recebido no banco é menor). Comparar sempre o valor bruto cobrado, nunca o líquido da operadora. A taxa só afeta caixa/lucro, não o status de pagamento. [DECISÃO 7 se o responsável preferir o contrário]
- Arredondamento: trabalhar em centavos inteiros, tolerância de 1 centavo, igual ao padrão atual (0,01).
- Sinal antes de `completed`: hoje o sinal não altera `payment_status` por decisão explícita (`down-payment.post.ts:12-20`). Recomendação: manter. O recalculo só passa a considerar o sinal quando a OS estiver `completed` ou depois de qualquer recálculo existente.

Escrita única: continuar em `recalculateServiceOrderPaymentStatus` (já "single source of truth", `service-order-payment-status.ts:13-23`), mudando só a origem do dado. O handler `index.post.ts` deixa de escrever `payment_status`.

## 4. status (etapa da OS) hoje

Valores encontrados [FATO]:

| Valor | Onde aparece |
|---|---|
| `estimate` (Orçamento) | default do modal (`CreateModal.vue:144,215,851`); rótulos `app/utils/service-orders.ts:13-39` |
| `open` | default do servidor (`index.post.ts:136`); duplicação (`detail/Modal.vue:281`, `service-orders.vue:251`) |
| `in_progress` | rótulos; avanço |
| `waiting_for_part` | `EDITABLE_ORDER_STATUSES` (`app/utils/service-orders.ts:73`); `down-payment.post.ts:11`; filtros e export. Nenhuma tela do fluxo de avanço leva a ele |
| `completed` | exigido por `process-payment` (`:126-128`); entra na receita dos relatórios |
| `invoiced` | gravado por `NfseIssueModal.vue:140-143` após emitir NFS-e; conta como receita (`overview.get.ts:63`) |
| `delivered` | só lido em relatórios (`overview.get.ts:63`, `dashboard-stats.get.ts:116`); nenhum ponto do código grava |
| `cancelled` | somente `cancel.post.ts:171-175`; edição com `cancelled` retorna 400 (`index.post.ts:77-80`) |

Transições e gatilhos atuais [FATO]:

- Avanço linear `estimate -> open -> in_progress -> completed`, disparado pelo usuário em três cópias da mesma função: `app/utils/service-orders.ts:86-91`, `detail/Modal.vue:102-107` (chamada `:117-120`), `pages/app/service-orders.vue:194-199` (chamada `:207-212`). Todas postam `{ orderId, orderData: { status } }` em `/api/service-orders`.
- Seleção livre no formulário de edição (`CreateModal.vue:925`): o usuário pode escolher outro valor, inclusive voltar de etapa. [HIPÓTESE: pela UI de seleção; as opções exatas do select não foram auditadas nesta pesquisa.]
- `invoiced`: gravado pelo `NfseIssueModal` (erro é engolido, `:144-146`).
- `cancelled`: apenas pelo endpoint próprio.
- O servidor não valida o conjunto de valores nem a transição na edição [FATO nas linhas `index.post.ts:62-158`: a única checagem é a de `cancelled`].
- Efeitos dependentes: `process-payment` exige `completed`; sinal exige `open/in_progress/waiting_for_part`; `canEditServiceOrder` (só front) libera edição por status+`payment_status`; avisos de comissão desatualizada (`commissionsStale`) são devolvidos em qualquer edição (`RES-12` em `comissoes-pendencias.md`).

### Recomendação para status [HIPÓTESE fundamentada; só vale após resposta às perguntas 8 a 11]

O mínimo que o código já pressupõe e que pode ser aplicado sem inventar etapa nova:

1. Whitelist no servidor dos valores existentes: `estimate, open, in_progress, waiting_for_part, completed, invoiced, delivered` (e `cancelled` só pelo fluxo próprio, como hoje).
2. `status` do corpo é tratado como "pedido de transição". Aceitar: manter o atual; avançar um passo na cadeia linear existente; os desvios que o código já suporta (`waiting_for_part` a partir de `open`/`in_progress`, `invoiced` a partir de `completed`). Qualquer outra transição responde 409 com mensagem clara. Isto formaliza o que as 3 telas já fazem.
3. Não derivar `status` automaticamente dos recebimentos: o código atual nunca faz isso, e `completed` é pré-requisito do recebimento (`process-payment.post.ts:126`), então derivar inverteria a dependência.
4. Recuo de etapa (voltar de `completed`) e transições para `delivered` ficam pendentes de decisão: não há regra no código.

## 5. Impacto em comissões e relatórios

Base de cálculo da comissão [FATO]:

- A comissão não usa `total_amount`. Usa os itens: `revenue_item = total_item - desconto_rateado`, `profit_item = max(0, revenue_item - custo_item - imposto_rateado)`, com rateio proporcional entre os itens elegíveis (`lib/utils/employee-commission-engine.ts:268-287`). Base `revenue` ou `profit` por regra (`:161-162`).
- Consequência: o motor de totais precisa devolver `discount` efetivo e `total_taxes_amount` recalculados ANTES do snapshot de comissão, hoje alimentado por valores do cliente (`index.post.ts:194-200`, divergência D-G). Ordem proposta: motor de totais, depois snapshot de comissão com os valores recalculados.
- `total_amount` entra na comissão só na proporção liberada (`service-order-commissions.ts:369-373`, `recebido / total_amount` no modo parcial).
- Se `total_amount` mudar em OS com comissão já liberada ou paga: fluxo já tratado por PR-10 (aviso `commissionsStale`, recálculo com diff, bloqueio de pagos). O motor não reabre comissão paga; reaproveita o mecanismo existente.

Relatórios: não confundir três conceitos [regra do CLAUDE.md]:

| Conceito | Fonte atual | Observação |
|---|---|---|
| Receita (competência) | `service_orders.total_amount` (OS `completed/invoiced/delivered`) | Motor de totais só garante que este número seja confiável. Não muda a definição. |
| Caixa (recebido) | `financial_transactions` pagas (modo "Resultado do Período", `profit-report-helpers.ts:100-110`) e `service_order_installments` | `payment_status` derivado não substitui o caixa; só o classifica. |
| Lucro | por OS: `total_amount - total_cost_amount - commission_amount` (`profit-report-helpers.ts:145-148`); modal: também subtrai impostos | Divergência D-E: decisão pendente (pergunta 4). Taxa de maquininha seria custo de caixa, não redução da receita. |

Regra de ouro: o motor calcula receita bruta contratada (`total_amount`) e custos informados na OS. Ele nunca produz caixa nem lucro realizado; relatórios continuam lendo `financial_transactions` para caixa.

## 6. Desenho do motor e plano de migração

### Local e convenção

`lib/utils/service-order-totals.ts`. Precedente: `lib/utils/employee-commission-engine.ts` é importado pelo front (`app/utils/service-orders.ts`) e pelo servidor (`server/api/commissions/index.get.ts:8`, caminho relativo). O comentário em `employee-commission-engine.ts:36-41` registra por que não usar `shared/` nem exportar nomes genéricos (`roundMoney`): `server/utils` tem auto-import global e já houve colisão de nomes. Portanto: arquivo em `lib/utils`, sem Supabase, sem dependências de Nuxt, nomes exportados específicos (`computeServiceOrderTotals`, `toCents`, `fromCents` prefixados ou internos).

### Assinatura (proposta)

```ts
interface ServiceOrderTotalsInput {
  items: Array<{ quantity: number|string|null, unit_price: number|string|null, cost_price?: number|string|null, description?: string|null, name?: string|null, /* demais campos preservados */ }>
  discount: number|string|null
  apply_taxes: boolean
  taxes: Array<{ tax_id: string, name: string, type: string, rate: number|string }>  // snapshot recebido
}
interface ServiceOrderTotals {
  items: Array<{ ...item, quantity, unit_price, cost_price, total_price }>  // normalizados
  subtotal: number
  discount: number            // efetivo
  total_amount: number
  total_cost_amount: number
  selected_taxes: Array<{ ...tax, calculated_amount: number }>
  total_taxes_amount: number
}
function computeServiceOrderTotals(input: ServiceOrderTotalsInput): ServiceOrderTotals
```

Regras (reproduzem o `CreateModal.vue` atual; itens marcados [DECISÃO] são mudanças de comportamento):

- Normalização do item igual a `CreateModal.vue:362-384` (quantidade e preço >= 0; descarta item sem descrição ou `qty <= 0`).
- `total_price = round2(qty * unit_price)`. [DECISÃO 3: hoje não arredonda]
- `subtotal = soma(total_price)`; `total_amount = max(subtotal - discount, 0)`.
- `discount` efetivo: `min(max(discount,0), subtotal)`. [DECISÃO 2: hoje não limita ao subtotal; sem esse limite, D-C persiste]
- `total_cost_amount = round2(soma(cost_price * qty))`.
- Imposto: `calculated_amount = round2(total_amount * rate / 100)`; `total_taxes_amount` = soma dos arredondados; zero se `apply_taxes = false`.
- Arredondamento: aritmética em centavos inteiros, "meio para cima", um único ponto de arredondamento por valor derivado, para casar com `numeric(15,2)` do banco e eliminar D-D.
- Fora do escopo da v1: `commission_amount` (continua em `computeServiceOrderItemsWithCommissionSnapshots`, que passa a receber os valores do motor) e `terminal_fee_amount` (sem regra definida; ver pergunta 12).

### Uso no front e no servidor

- Front: `CreateModal.vue` troca os computed de `normalizedItems`, `subtotal`, `totalCost`, `discountValue`, `totalAmount`, `selectedTaxes`, `totalTaxesAmount` por uma chamada ao motor (um `computed`). `OSFinancialCard` e `getItemTotal` passam a usar o leitor do motor para eliminar D-B.
- Servidor (`index.post.ts`): depois de montar `orderPayload` e antes do bloco de comissão (`:160`), se for criação, ou se o corpo trouxer `items`, `discount`, `apply_taxes` ou `selected_taxes`, chamar o motor com os itens/desconto/impostos efetivos (corpo, senão persistidos) e sobrescrever `items`, `discount`, `total_*` e `selected_taxes[].calculated_amount`. Campos recebidos do cliente para esses valores são aceitos e ignorados (sem 400), preservando o contrato (`OrderData` continua com os mesmos campos; o response não muda).
- Chamadas só de status (`orderData: { status }`) não recalculam totais (evita reescrever OS legadas, incluindo as duplicadas com imposto/custo zerados, D-F).

### Plano em passos pequenos

1. Criar `lib/utils/service-order-totals.ts` com testes unitários em `tests/fast/service-orders/` usando como dourado os cenários do modal (itens, desconto, impostos, arredondamento, desconto > subtotal). Sem mudar produção além do arquivo novo.
2. Modo sombra no servidor: calcular com o motor e registrar (log/auditoria) divergência entre recebido e recalculado, sem recusar nem sobrescrever. Mede o dano real. Leitura somente: consulta SQL de comparação `total_amount` x recálculo sobre OS existentes (sem escrita, sem backfill).
3. Front passa a usar o motor (resultado numérico idêntico exceto arredondamento/limite de desconto aprovados).
4. Servidor passa a sobrescrever totais, por regra do item 2 da seção 1. Reordenar o snapshot de comissão para consumir os valores recalculados. Destrava P10-01 e P10-22.
5. `payment_status`: remover a linha `index.post.ts:137` (edição preserva o persistido; criação `pending`). Destrava KF-37 (`it.fails` vira `it`). Em seguida, trocar a origem da derivação para o recebido real (seção 3) e adicionar guarda de servidor para alterar total de OS com recebimento (resposta 409), alinhada à decisão 6. Remover o `test.fail` do e2e `status-editing.e2e.ts:162-166` se a guarda for aprovada.
6. `status`: implementar whitelist e grafo de transições aprovados (perguntas 8 a 11). Só então P10-02 vira teste real.
7. Revisão independente e atualização do mapa de impacto (`graphify update .`) após o código.

### Destravar os testes

- P10-01 (`pr10-edit-liberated-os.test.ts:116`): enviar `total_amount` forjado e conferir que o gravado é o recalculado dos itens. Depende do passo 4.
- P10-22 (`:118`): teste estático que falha se `index.post.ts` tiver `keepExisting('total_amount'`, `'total_taxes_amount'`, `'total_cost_amount'`, `'discount'` ou `'payment_status'` sem passar pelo motor. Depende do passo 4 (e 5 para `payment_status`).
- P10-02 (`:117`): "status forjado não vence". Hoje só `cancelled` é recusado (`index.post.ts:77-80`). Só é definível depois da regra de status (passo 6).
- KF-37 (`service-order-edit.test.ts:129-133`): passo 5.

### Riscos

- OS já liberadas com comissão paga: o motor só roda quando itens, desconto ou impostos mudam. Nessas edições, vale o fluxo existente de PR-10 (aviso, recálculo com diff, pagos protegidos). Confirmar que o recálculo não altera comissão paga (`assertNoPaidCommission` e relacionados).
- Histórico: não reescrever `total_amount` de OS antigas (sem backfill). Recalcular apenas quando houver edição relevante; o histórico da OS (`buildOrderUpdateEvents`, `index.post.ts:232`) continua registrando a diferença antes/depois.
- Drift em OS existentes: edições futuras de OS legadas (duplicadas, com impostos zerados ou totais incoerentes) mudarão o valor gravado. O modo sombra do passo 2 quantifica isso antes de impor.
- Tenant isolation: o motor é puro, sem acesso a dados. Se a decisão 1 for reconsultar taxas no banco, filtrar por `organization_id` como o resto do handler (`index.post.ts:67`).
- Contrato da API: campos de entrada mantidos e ignorados; sem novo erro para clientes que enviam total. Novas respostas 409 aparecem só para transição de status inválida e para alteração de total de OS com recebimento (ambas dependem de aprovação).
- Concorrência: o recálculo de `payment_status` segue sujeito ao lost update já aceito (COM-43, risco aceito em 2026-11-16).

## 7. Perguntas abertas para o responsável

1. Impostos: o servidor deve usar a taxa enviada no snapshot (`selected_taxes[].rate`) ou reconsultar a taxa atual do cadastro (`/api/taxes`)? Recomendação: usar o snapshot na edição de OS existente e a taxa vigente na criação.
2. Desconto maior que o subtotal: limitar ao subtotal (total = 0, desconto efetivo = subtotal) ou rejeitar com 400?
3. Arredondamento: aprovado arredondar `total_price` por item e cada imposto a 2 casas (meio para cima), em vez de somar sem arredondar como o modal faz hoje?
4. Lucro: a OS deve subtrair impostos do lucro nos relatórios por OS (como faz o modal) ou o modal deve deixar de subtrair (como os relatórios)? Qual é o certo?
5. `payment_status` comparado com qual valor: `total_amount` bruto (recomendado) ou o valor líquido após taxa de maquininha?
6. OS com `total_amount = 0` e sem recebimento: `pending` ou `paid`? E o sinal antes de `completed` continua sem alterar `payment_status` (comportamento atual)?
7. Alterar itens, desconto ou impostos de OS que já tem recebimento (`partial` ou `paid`): bloquear no servidor (409) ou permitir e reclassificar o `payment_status`? Hoje só o front bloqueia.
8. Quais transições de `status` são válidas? Pode voltar de etapa (por exemplo `completed` para `in_progress`)? Se sim, com recebimento ou comissão liberada, é permitido?
9. `waiting_for_part` e `delivered`: fazem parte do fluxo oficial? Quem os grava (nenhum fluxo grava `delivered` hoje)?
10. `invoiced`: pode ser gravado apenas pelo fluxo de NFS-e, ou também pela edição manual?
11. O `status` deve ser derivado automaticamente de algum evento (por exemplo `completed` ao quitar)? O código atual não faz isso.
12. `terminal_fee_amount`: deve ser calculado (a partir de `payment_terminals.rates` por número de parcelas) e gravado, ou o campo está obsoleto? Se calculado, é custo de caixa (reduz o líquido), não reduz `total_amount`.
13. Duplicação de OS: deve passar a recalcular impostos e custo (hoje ficam 0)? E as OS duplicadas já existentes precisam de correção?
14. Corrigir OS legadas cujo `total_amount` gravado difere do recálculo: não corrigir (recomendado), ou executar um saneamento com autorização separada?

## 8. Critérios de aceitação

1. `lib/utils/service-order-totals.ts` existe, é puro, importado por `CreateModal.vue` e por `server/api/service-orders/index.post.ts`; nenhuma outra cópia da fórmula de total, imposto ou custo permanece (busca estática confirma).
2. Criar ou editar itens/desconto/impostos enviando `total_amount`, `total_taxes_amount` ou `total_cost_amount` forjados grava o valor recalculado (P10-01 implementado e verde).
3. Chamada só de status não altera nenhum `total_*` nem `discount` (teste).
4. Enviar `payment_status` no corpo da edição não altera o valor persistido (KF-37 passa de `it.fails` para `it`). Criação grava `pending`.
5. `payment_status` derivado do recebido real: casos `pending`, `partial`, `paid`, estorno que rebaixa, desconto aplicado, arredondamento de 1 centavo e taxa de maquininha sem efeito no status, todos cobertos por teste.
6. `commission_amount` e snapshot dos itens calculados com `discount` e `total_taxes_amount` recalculados (teste com valor forjado diferente).
7. Teste estático P10-22 verde: nenhum dos campos acima passa por `keepExisting`/`pickValue` sem o motor.
8. P10-02 só é considerado entregue após a regra de status aprovada e implementada; até lá segue `it.todo` com a referência a este documento.
9. Respostas e campos do contrato de `/api/service-orders` inalterados; tenant isolation preservado (consultas com `organization_id`); nenhuma migration, nenhum backfill.
10. Testes focados em `tests/fast/service-orders` e `tests/fast/commissions` verdes; revisão independente antes de liberar.
