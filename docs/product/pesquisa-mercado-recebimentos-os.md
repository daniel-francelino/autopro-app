# Pesquisa de mercado: recebimentos e comissão em Ordem de Serviço

- **Data:** 2026-11-16
- **Status:** pesquisa e recomendação para o Product Owner. Nada foi implementado nem aprovado.
- **Relacionado:** `docs/product/os-acoes-de-recebimento-revisao-ux.md`
- **Método:** buscas públicas com termos genéricos (nenhum dado do projeto ou do usuário foi enviado). Páginas lidas com WebFetch quando possível; quando não, usou-se o trecho do resultado de busca.
- **Legenda:** **[F]** = fato com fonte (URL). **[H]** = hipótese ou inferência minha. **[N]** = não verificado publicamente.

---

## 1. Resumo executivo

1. **O mercado trata sinal como "adiantamento registrado na OS e abatido na conclusão"**, não como um tipo de recebimento separado com seu próprio botão. Odoo e Alterdata iShop fazem assim. [F]
2. **Um único ponto de entrada com estados** é o padrão de referência. Odoo tem um "Register Payment" por documento, com estados visíveis (*Em pagamento*, *Parcialmente pago*, *Pago*) e a escolha de *Manter aberto* ou *Marcar como totalmente pago* quando o valor é menor. Stripe tem "Charge customer" com valor limitado ao "saldo restante". [F]
3. **Comissão de mecânico é liberada na conclusão/faturamento da OS**, e não no sinal. Duas fontes diretas (CIGAM e Fullbay) apontam isso. Depois de liberada, a comissão fica travada para edição. [F]
4. **Pagamento acima do plano não vira "avulso" no mercado.** Stripe trata excesso como **crédito do cliente**, aplicado automaticamente na próxima fatura. [F]
5. **Estorno é feito por lançamento reverso**, não por exclusão. Stripe documenta o livro-razão imutável; QuickBooks, pelo que foi encontrado, usa exclusão do pagamento (menos auditável). [F]
6. **Permissões no mercado são, na prática, por "visão"** (atendimento x técnico) e não por campo. Não encontrei documentação pública que confirme um controle fino de "ver custo/margem" por usuário em Shopmonkey. [F parcial / N]

**Prioridade recomendada (detalhe na seção 6):**
1. Botão "Receber" contextual por estado da OS (opção B do documento de revisão). Impacto alto, esforço baixo-médio.
2. Sinal como "Adiantamento" com saldo "Recebido / Restante" visível na OS, abatido na conclusão. Impacto alto, esforço baixo.
3. Comissão liberada na conclusão (padrão sugerido), com trava de edição após liberação e aviso, sem recálculo silencioso de comissão paga. Impacto alto, esforço médio, exige `financial-auditor`.
4. "Crédito do cliente" para pagamento acima do plano, no lugar de "avulso". Impacto médio, esforço médio.

---

## 2. Comparativo de concorrentes

### 2.1 Brasil

| Produto | Sinal / adiantamento | Parcial / parcelas | Comissão | Permissões | Fonte |
|---|---|---|---|---|---|
| **Alterdata iShop** | [F] Sinal informado na aba Totais/Sinal da OS, **só na criação ou edição**; exige forma de pagamento do tipo "Vale" (sem "Totalizador"). Ao finalizar, o sinal já aparece como pago e é abatido; cobra-se o restante. Se a OS for cancelada, escolhe entre crédito (vale) ou devolução. | [F] Restante é lançado como pagamento normal. | [N] Artigo não menciona. | [N] Não menciona. | https://ajuda.alterdata.com.br/shopbase/ishop-sinal-na-ordem-de-servico-284692510.html |
| **CIGAM (ERP)** | [N] Não tratado. | [N] | [F] Comissão gerada **no encerramento da OS** (config. GF-GE-2704). Edição de percentuais só enquanto nenhum lançamento financeiro da OS tiver apontamento fora de "Aberto". Usuário com direito específico (GERGM) altera percentuais. | [F] Direito específico para editar comissão. | https://www.cigam.com.br/wiki/index.php/GF_-_Como_Fazer_-_Comiss%C3%B5es_em_Ordem_de_Servi%C3%A7o |
| **Gestão Fácil, Ofi, Autoforce, Mecanizou** | [N] Buscas não retornaram documentação verificável sobre sinal, parcelas ou comissão. Mecanizou apareceu só como marketplace de autopeças (integração com a loja, sem detalhe financeiro). | [N] | [N] | [N] | — |

### 2.2 Internacional (oficina automotiva)

| Produto | Sinal / depósito | Parcial | Comissão | Permissões | Fonte |
|---|---|---|---|---|---|
| **Shopmonkey** | [F, via trecho de busca; página retornou 403] Depósito registrado por "New Payment" no estimate; valor digitado é o do depósito. Cada pagamento aparece como **linha separada** no relatório. Depósito sincroniza com QuickBooks em *undeposited funds*. | [F] Vários pagamentos no mesmo invoice viram linhas separadas. | [N] Não encontrado. | [F, trecho] Por usuário, em Settings > Users: *Service Writer View Only*, *Technician View Only* ou *Both*. Não encontrei toggle de custo/lucro. | https://help.shopmonkey.io/en/articles/4743184-how-do-i-use-deposits ; https://help.shopmonkey.io/en/articles/4743116-how-do-i-use-the-service-writer-view |
| **Tekmetric** | [N] Não encontrado sobre depósito. | [F] Pagamentos parciais e totais no POS; todos ligados ao RO, à fatura e ao cliente. Estorno tratado dentro da plataforma. | [N] Não encontrado. | [N] | https://www.tekmetric.com/feature/payments-processing |
| **Fullbay** | [F, trecho] Página de pagamentos lista "collect prepayment in service order". | [N] | [F] Blog de cliente: comissão sobre **mão de obra faturada** ("labor only, and it must be invoiced"), não sobre paga ou só concluída. Não diz se depósito conta. | [N] | https://fullbay.com/blog/bringing-the-team-together-how-a-commission-structure-incentivizes-success ; https://www.fullbay.com/products/integrations/payments/ |
| **Help center de plano de comissão (AMT, produto não identificado na página)** | — | — | [F] Tipos: valor fixo, por hora, percentual (bruto ou líquido de descontos), por faixa de valor da fatura. Página não diz o gatilho (conclusão, fatura ou pagamento). | — | https://intercom.help/amt/en/articles/1859191-set-up-a-technician-pay-plan |

### 2.3 Financeiro geral (referência de UX de recebimento)

| Produto | Sinal / antecipação | Parcial | Estados / vocabulário | Estorno | Fonte |
|---|---|---|---|---|---|
| **Odoo 17 (Accounting)** | [F] Pagamento registrado pelo botão "Register Payment" no documento. | [F] Se o valor é menor: *Keep open* (fica aberto com faixa "Partial") ou *Mark as fully paid* (escolhe conta em "Post Difference In" para a diferença). | [F] Estados: *In payment*, *Partially paid*, *Paid*. Pagamento em lote: Actions > Register Payment. | [N] Não verificado nesta busca. | https://www.odoo.com/documentation/17.0/applications/finance/accounting/payments.html |
| **Odoo 17 (Sales, down payment)** | [F] Adiantamento criado a partir do pedido confirmado; na fatura final, o pedido mostra seção "Down Payments" e "Amount to invoice" para cobrar o restante. | — | [F] Não é possível deduzir adiantamento maior que o custo de produto que exige entrega antes. | — | https://www.odoo.com/documentation/17.0/applications/sales/sales/invoicing/down_payment.html |
| **Stripe Invoicing** | [N] Não aplicável (cobrança). | [F] "Charge customer" aceita qualquer valor **até o "Amount remaining"**. Estado *partially paid* visível ao cliente. Coluna "Amount remaining" na lista. | [F] *open*, *partially paid*, *paid*, *overdue* (prevalece sobre os demais quando vencido). | [F] Crédito de estorno via *credit note*; reversão por lançamento contrário. | https://docs.stripe.com/invoicing/partial-payments |
| **Stripe, saldo do cliente** | — | [F] Pagamento excedente vira **crédito do cliente**, aplicado automaticamente à próxima fatura finalizada; não é possível escolher a fatura de destino. | [F] Ledger imutável; só se edita *description* e *metadata* de um lançamento; desfazer = lançamento inverso. | [F] | https://docs.stripe.com/invoicing/customer/balance |
| **QuickBooks Online** | [F, secundário] Adiantamento em invoice é pedido em fóruns (sem solução nativa clara). | [F, trecho] Pagamento parcial é aplicado **às linhas na ordem**, da primeira à última. | [F] Estorno: Sales > All sales > tipo Payment > More > Delete. | [F] Exclusão (com audit log). | https://quickbooks.intuit.com/learn-support/en-us/reports-and-accounting/i-accidentally-clicked-on-partial-payment-for-an-invoice-how-do/00/1181083 |
| **Xero** | [F, fórum de usuários] Pagamento parcial é rateado entre todas as linhas; pedido de alocação por linha é recorrente. | — | — | — | https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/45255625-invoice-apportion-payment-to-specific-line-items (fonte secundária) |

**Observação:** Shopmonkey e Tekmetric não publicam, nas páginas acessíveis, a regra de comissão sobre pagamento parcial. Isso não prova que não exista, só que não é público. [N]

---

## 3. Padrões de UX para "um único ponto de entrada"

### 3.1 Vocabulário observado

| Conceito | Termo mais usado no mercado | Termo no projeto hoje |
|---|---|---|
| Dinheiro antes da conclusão | **Adiantamento** (Odoo), **Sinal** (Alterdata), **Deposit** (Shopmonkey), **Prepayment** (Fullbay) | Sinal, Adiantamento, Entrada (mistura) |
| Registrar qualquer recebimento | **Register Payment** (Odoo), **Charge customer** (Stripe), **New Payment** (Shopmonkey) | Receber, Receber sinal, Receber avulso, Pagar parcela |
| Valor ainda devido | **Amount remaining** (Stripe), **Payment Difference** (Odoo) | "Restante" |
| Estado do documento | *Partially paid*, *Paid*, *In payment* | `payment_status` (pendente, parcial, pago) |
| Dinheiro a mais do cliente | **Customer credit balance** (Stripe), crédito na loja (Alterdata) | "Avulso" / "por conta" |

**Recomendação de vocabulário [H]:** *Adiantamento* (sinal antes da conclusão), *Receber pagamento* (botão único), *Restante a receber* (saldo), *Saldo do cliente* (excedente). Evitar "avulso".

### 3.2 Padrão de decisão do botão [F]

- Odoo e Stripe **não** oferecem vários botões de recebimento no topo do documento. Oferecem uma ação principal; as variações (manter aberto, marcar como pago, valor parcial) aparecem **dentro do próprio fluxo de pagamento**, como escolha de desfecho.
- A ação principal muda conforme o estado (Stripe: só aparece com saldo; Odoo: só em documento *Posted*).

### 3.3 Padrões a copiar

1. **Um controle principal, com estado.** Botão só aparece se houver algo a receber. [F Odoo/Stripe]
2. **Mostrar sempre "Recebido" e "Restante"** na OS, com a mesma linha em todo lugar. [F Stripe/Odoo]
3. **Parcial pede desfecho explícito.** Ou o saldo fica aberto, ou é baixado com motivo (Odoo: *Keep open* / *Mark as fully paid*). [F]
4. **Excedente vira crédito**, não pagamento solto. [F Stripe]
5. **Estorno como lançamento reverso**, mantendo o registro original. [F Stripe]

### 3.4 Padrões a evitar

1. **Exclusão de pagamento para corrigir** (QuickBooks). Dificulta auditoria. [F]
2. **Rateio automático do pagamento parcial entre linhas** sem escolha (Xero, QuickBooks). Gera ajuste manual depois. [F, fórum]
3. **Dois nomes para o mesmo dinheiro** (o que o projeto tem hoje: "sinal" e "adiantamento"). [H, pelo próprio documento]

---

## 4. Comissão de técnico sobre parcial e sinal

### 4.1 O que o mercado faz (fatos)

- **Gatilho na conclusão ou fatura:** CIGAM gera comissão **no encerramento da OS** [F]. Fullbay calcula sobre **mão de obra faturada** [F].
- **Não sobre pagamento:** Nenhuma das duas fontes diz que a comissão espera o cliente pagar. Fullbay diz explicitamente "invoiced", não "paid" [F].
- **Trava após liberação:** CIGAM só permite editar percentuais enquanto nenhum lançamento da OS saiu de "Aberto" [F].
- **Ajuste por reversão:** Fullbay cita "comeback repairs" (retrabalho) que mexem na comissão para cima ou para baixo, por ajuste na fatura [F].
- **Sinal:** Alterdata trata o sinal como pagamento já abatido na conclusão, sem falar de comissão [F].

### 4.2 Hipóteses (para validar com a oficina)

- **[H]** A prática mais comum é liberar comissão quando a **OS é fechada/faturada**, não no sinal. Isso reforça a opção **S1** (ou o padrão `after_completion` proposto).
- **[H]** O mercado usa "faturado" (total da OS), e não "recebido". A regra atual do projeto (comissão proporcional ao recebido) é diferente. Vale considerar uma **quarta opção, "comissão sobre faturado na conclusão"**, mais simples de auditar e alinhada com Fullbay e CIGAM. Se o negócio quiser proteger a oficina de cliente que não paga, a comissão proporcional ao recebido continua válida, mas com regra explícita.
- **[H]** Proporcional ao recebido exige recálculo a cada pagamento, que é exatamente a fonte da desatualização observada.

### 4.3 Opções para o Product Owner

| Opção | Gatilho | Relação com o projeto | Risco |
|---|---|---|---|
| **C1. Conclusão/faturamento** (padrão sugerido) | OS concluída | `after_completion` (S1) | Oficina que paga comissão antes da conclusão perde a referência |
| **C2. Proporcional ao recebido** | Cada pagamento | `commission_release_mode = proportional` atual | Recálculo; desatualização; comissão paga com base que muda |
| **C3. Cheia na conclusão, independente de pagamento** | Conclusão | `full` atual | Oficina arca com inadimplência |

**Regras de mercado para qualquer opção [F/H]:**
- Congelar a base da comissão quando liberada; alteração posterior vira **lançamento de ajuste** (não edição). [F CIGAM: travar; H: ajuste por lançamento]
- Comissão já paga nunca é alterada automaticamente; só vira aviso para conciliação. (Já é a regra do projeto.)

---

## 5. Permissões: ver, receber, estornar

### 5.1 O que o mercado faz

- **Por visão (Shopmonkey) [F, trecho]:** usuário tem *Service Writer View* (vê custo e lucro) ou *Technician View* (sem isso). Modelo de **perfil de tela**, não de campo.
- **Direito específico para comissão (CIGAM) [F]:** editar percentuais exige um direito próprio (GERGM).
- **Ocultar custo na fatura ao cliente (ServiceTitan) [N]:** existe um artigo com esse título, mas o conteúdo não foi lido. Não usar como fato.
- **Acesso a custo e lucro do job (ServiceM8) [N]:** existe um artigo com esse título; conteúdo não lido.
- **Estorno:** Stripe exige lançamento reverso; QuickBooks usa exclusão. Não encontrei documentação pública de quem pode estornar em cada produto. [N]

### 5.2 Padrão recomendado [H]

Separar **três papéis de acesso** em vez de muitas permissões soltas:

| Papel de acesso | Vê | Recebe | Estorna | Comissão |
|---|---|---|---|---|
| Atendimento / operador | Restante, status | Não (ou só com `orders.pay`) | Não | Não |
| Técnico | Serviços, horas, status | Não | Não | Só a própria |
| Financeiro / dono | Custo, margem, comissão | Sim (`orders.pay`) | Sim (`orders.cancel`) | Sim |

- **Regra:** cada ação tem uma permissão, e a permissão é checada **no servidor**. O front só esconde.
- Isso fecha os pontos 3 e 4 da seção 8 do documento de revisão (`orders.pay` x `orders.update`; `financial.delete` sem `orders.cancel`). [H]

---

## 6. Soluções priorizadas (impacto × esforço)

| # | Solução | Impacto | Esforço | Base de mercado | Dono / skill |
|---|---|---|---|---|---|
| **1** | **Botão "Receber" contextual por estado** (opção B). Um controle principal; variações (parcela, fora do plano) dentro do fluxo. | Alto (resolve o problema central de UX) | Baixo-médio (front; backend já existe) | Odoo *Register Payment*; Stripe *Charge customer* com "Amount remaining" | `ux-ui-designer`; `product-owner` |
| **2** | **Adiantamento visível e abatido na conclusão**: OS mostra "Adiantamento recebido / Restante"; mesmo termo em botão, modal, card e histórico. | Alto | Baixo | Alterdata (sinal abatido na finalização); Odoo *Down Payments* | `ux-ui-designer`; `business-analyst` |
| **3** | **Comissão na conclusão (padrão `after_completion`) + trava de edição após liberação + aviso** no modal de sinal. Não recalcular comissão paga. | Alto (resolve a desatualização) | Médio; área financeira | CIGAM (gera na conclusão; trava); Fullbay (sobre faturado) | `financial-auditor`; `product-owner` |
| **4** | **"Saldo do cliente" para pagamento acima do plano**, no lugar de "avulso". Aplicado automaticamente ao próximo recebimento da OS ou do cliente. | Médio | Médio (modelo novo ou reaproveitar `kind = extra`) | Stripe customer credit balance | `business-analyst`; `financial-auditor` |

**Ordem sugerida:** 2 e 1 juntas (são baratas e destravam o entendimento), depois 3 (exige decisão de negócio e auditoria), por último 4.

**Também sugerido, sem prioridade ainda:** estorno por lançamento reverso (em vez de exclusão de parcela), e perfis de acesso da seção 5.2. Ambos exigem `security-analyst` e `financial-auditor`.

---

## 7. Copiar e evitar

| Copiar | Evitar |
|---|---|
| Um controle principal que muda com o estado (Odoo, Stripe) | Três botões de recebimento no cabeçalho |
| "Restante" sempre visível, com o mesmo valor em todo lugar (Stripe) | Termos internos ("extra", "down_payment") na tela |
| Adiantamento abatido na conclusão (Alterdata, Odoo) | Sinal que gera comissão antes do total ser final |
| Comissão travada após liberação (CIGAM) | Edição silenciosa de comissão já liberada |
| Excedente vira crédito do cliente (Stripe) | Pagamento "avulso" solto, sem casar com nada |
| Estorno como lançamento reverso (Stripe) | Excluir pagamento para corrigir (QuickBooks) |
| Permissão por perfil de tela (Shopmonkey) | Esconder só no front |

---

## 8. O que não foi possível verificar

1. **Gestão Fácil, Ofi, Autoforce e Mecanizou:** as buscas não retornaram documentação de sinal, parcela ou comissão. Não há fato público verificado aqui. Para isso seria preciso testar o produto ou pedir material ao fornecedor. [N]
2. **Shopmonkey:** a página de depósitos retornou 403 e o conteúdo veio de trecho de busca. Confirmar lendo a página no navegador. [N parcial]
3. **Comissão em Shopmonkey, Tekmetric e Fullbay sobre parcial/sinal:** não encontrada. [N]
4. **Permissões de estorno e de custo/margem** nos produtos internacionais: não encontradas em fonte primária. [N]
5. **Xero:** fontes são fóruns de usuários e terceiros, não a central de ajuda oficial. [N parcial]
6. **Plano de comissão (AMT):** o produto não está identificado na página. [N]
7. **Não foram lidos** os artigos de ServiceTitan e ServiceM8 sobre custo; apenas os títulos apareceram.

**Sugestão de validação:** entrevistar 3 a 5 oficinas (perguntar: quando a comissão é paga? sinal conta? quem pode estornar?) e pedir a 1 ou 2 clientes reais o print da regra de comissão. Isso resolve as lacunas 1 a 6 com fonte primária.

---

## 9. Fontes

Brasil
- Alterdata iShop, sinal na OS: https://ajuda.alterdata.com.br/shopbase/ishop-sinal-na-ordem-de-servico-284692510.html
- CIGAM, comissões em OS: https://www.cigam.com.br/wiki/index.php/GF_-_Como_Fazer_-_Comiss%C3%B5es_em_Ordem_de_Servi%C3%A7o

Internacional (oficina)
- Shopmonkey, depósitos: https://help.shopmonkey.io/en/articles/4743184-how-do-i-use-deposits (redireciona para https://support.shopmonkey.io/hc/en-us/articles/38744303810708; a página retornou 403)
- Shopmonkey, visão do atendimento: https://help.shopmonkey.io/en/articles/4743116-how-do-i-use-the-service-writer-view
- Tekmetric, pagamentos: https://www.tekmetric.com/feature/payments-processing
- Fullbay, comissão: https://fullbay.com/blog/bringing-the-team-together-how-a-commission-structure-incentivizes-success
- Fullbay, pagamentos: https://www.fullbay.com/products/integrations/payments/
- Plano de comissão (AMT): https://intercom.help/amt/en/articles/1859191-set-up-a-technician-pay-plan

Financeiro geral
- Odoo 17, pagamentos: https://www.odoo.com/documentation/17.0/applications/finance/accounting/payments.html
- Odoo 17, adiantamentos (vendas): https://www.odoo.com/documentation/17.0/applications/sales/sales/invoicing/down_payment.html
- Stripe, pagamentos parciais: https://docs.stripe.com/invoicing/partial-payments
- Stripe, saldo do cliente: https://docs.stripe.com/invoicing/customer/balance
- QuickBooks Online, desfazer pagamento: https://quickbooks.intuit.com/learn-support/en-us/reports-and-accounting/i-accidentally-clicked-on-partial-payment-for-an-invoice-how-do/00/1181083
- Xero, fórum (secundária): https://productideas.xero.com/forums/967115-invoices-quotes/suggestions/45255625-invoice-apportion-payment-to-specific-line-items
