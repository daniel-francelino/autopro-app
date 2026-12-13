# Relatório de Clientes: receita, OS pagas, pagamentos em aberto e parcelamento

Status: estudo de regra de negócio (somente leitura; nenhum código, teste ou schema foi alterado). Data: 2026-11-20.
Legenda: **[V]** verificado por leitura de código/migration (com `arquivo:linha`). **[H]** hipótese, depende de dado ou ambiente não inspecionado. **[D]** decisão pendente do dono do produto.
Nada foi executado (sem testes, sem SQL em banco). Nenhuma regra nova foi inventada: o que falta virou **[D]** na seção 5.

## 0. Documentos já existentes (referenciados, não duplicados)

- `docs/architecture/relatorio-clientes-melhorias.md`: decisões D1 a D9 do relatório (D1 = competência x caixa; D4 = estorno). Este estudo **responde com evidência** a pergunta da D4 (seção 1.4) e **detalha** a D1 para pagamento/parcelamento.
- `docs/engineering/pendencias-implementacao-recebimento-os.md`: estado do fluxo de recebimento (D1 a D7, KF-24, KF-76). Fonte do modelo de adiantamento/plano.
- `docs/reporting/audits/2026-11-16-customers-debtors-sales-items-overview.md`: RPT-02, RPT-04, RPT-05, RPT-06, RPT-16 tocam o mesmo tema. Parte das linhas citadas lá está defasada (o relatório foi refeito em RPC nas migrations 118/119); aqui as linhas foram reverificadas.
- `docs/architecture/reports-phase5-completion-payment-date-design.md`: origem de `payment_date` e flags `*_approx`.
- Não revisados neste estudo (existem, podem conter regra já decidida): `docs/product/analise-negocio-recebimentos-os.md`, `po-fluxo-recebimento-os.md`, `plano-implementacao-recebimento-os.md`. **Conferir antes de decidir a seção 5.**

## 1. Como funciona hoje

### 1.1 Modelo de pagamento da OS [V]

| Elemento | Comportamento verificado |
|---|---|
| `service_orders.payment_status` | Só `pending`, `partial`, `paid` (CHECK em `20240101000018_create_service_orders.sql:74`). É **derivado**, não digitado: `recalculateServiceOrderPaymentStatus` (`server/utils/service-order-payment-status.ts:41-66`) soma transações `income`/`paid`/não excluídas ligadas às parcelas da OS; 0 => `pending`; recebido >= total - 1 centavo => `paid`; senão `partial`. Compara com o total **bruto**. |
| `service_order_installments` | `kind` = `down_payment` (adiantamento), `installment` (plano), `extra` (avulso). `status` permitido no banco: `pending`, `paid`, `overdue`, `partial` (migrations 019:47 e 068:15). |
| Parcela pendente | **Não tem transação financeira**: só ao pagar nasce a transação (`process-payment.post.ts`, comentário em ~L202-206, insert L208-225). Logo, "a receber" não existe em `financial_transactions`, só em parcelas. |
| Adiantamento | `down-payment.post.ts:13,60`: só em OS `open`, `in_progress` ou `waiting_for_part`. Cria linha `down_payment` `paid` + transação `paid` (L67-110). |
| Plano / avulso | `process-payment.post.ts:74` e `receive-extra-payment.post.ts:63` exigem `status === 'completed'` **exatamente** (não aceitam `invoiced`/`delivered`). |
| Pagar parcela | `installments/[installmentId]/pay.post.ts`: aceita pagamento parcial (status da parcela vira `partial`, L235); grava `due_date = payment_date = dia efetivo` (L95-98, "relatórios ainda leem due_date como data de caixa"). Parcela já paga => 409 (L70). |
| `expected_payment_date` | Existe na OS (gravado em `index.post.ts:160`); só o relatório Devedores o usa como vencimento da OS sem plano (`debtors.get.ts:203`). |
| Cancelar OS | `cancel.post.ts:61-100`: recusa (409) se há `payment_status != pending`, parcelas ou transação de caixa. **OS cancelada nunca tem dinheiro recebido ativo**, portanto excluí-la do relatório é seguro. |

### 1.2 Estorno, desfazer e cancelamento [V]

- **Estorno de um recebimento** (`server/utils/service-order-receipt-reversal.ts`): faz **soft delete** da transação (L104-111), reverte saldo bancário, recalcula a parcela (`pending`/`partial`/`paid`, L126-143) e o `payment_status` (L169). Não cria lançamento negativo. Bloqueado se há comissão já paga (L73-88).
- **Desfazer o pagamento inteiro** (`payment.delete.ts`): apaga parcelas e transações, zera `is_installment`/`installment_count` e recalcula (L121-176).
- **Excluir parcela**: soft delete com auditoria (`installments/[installmentId].delete.ts`, migration 076). É o caminho real de "cancelar parcela".
- **Parcela `status='cancelled'`**: os CHECK das migrations 019/068 **não** permitem esse valor e nenhum código de escrita o grava (busca em `server/api/service-orders` e `server/utils/service-order-*.ts`). O ramo "cancelado" de Devedores (`debtors.get.ts:250-276`) é, na prática, código morto **[H: confirmar com query no banco, pode haver constraint alterada fora das migrations lidas]**. Idem `payment_status='cancelled'` tratado na RPC (`...118:46`, `...119:36`).
- **Consequência para o relatório**: como todo estorno é soft delete e as leituras filtram `deleted_at IS NULL`, o "recebido" **já reage automaticamente** a estorno/desfazer. **Responde à D4** do doc de melhorias: estorno = transação some, sem lançamento negativo [V].

### 1.3 Cálculo atual do Relatório de Clientes [V]

Fonte: `supabase/migrations/20240101000119_report_customers_client_history.sql` (RPC `report_customers`) e `server/utils/report-customers.ts`.

- **Base de OS** (L38-47): `completed|invoiced|delivered` (concluídas) e `open|in_progress|waiting_for_part` (estimadas); `entry_date` entre `p_from` e `p_to`; `deleted_at IS NULL`; `client_id` não nulo. `estimate` e `cancelled` fora.
- **Receita total** (L89) = soma de `total_amount` das concluídas. **Receita estimada** (L90) = soma das estimadas.
- **Recebido por OS** (L53-66): soma de **todas** as transações `income`/`paid`/não excluídas ligadas à OS direto (`t.service_order_id`) ou via parcela (`i.service_order_id`), **sem filtro de data**.
- **Pago por OS** (L68-71): se `payment_status = 'paid'`, vale o `total_amount` inteiro (legado, ignora transações); senão `LEAST(total, recebido)`.
- **Total pago** (L91): `SUM(amount_paid)` **só das concluídas**. Estimadas nunca contribuem.
- **Em aberto** (`report-customers.ts:90`) = `Receita total - Total pago`. Filtro de situação de pagamento: `paid` x `pending` (partial/overdue/nulo viram `pending`, L33-37).
- Textos de tela: o card Receita total diz "Não é dinheiro recebido" e o Em aberto remete a Devedores para vencimentos (`CustomersSummary.vue:91,137`).

### 1.4 Onde diverge de Devedores, Fluxo de Caixa e Visão Geral [V]

| Tema | Clientes | Devedores (`debtors.get.ts`) | Fluxo de Caixa (`profit-cash-flow.get.ts`, `profit-report-helpers.ts:80-95`) | Visão Geral (migration 117) |
|---|---|---|---|---|
| Âncora de data | `entry_date` da OS | `due_date` da parcela / `expected_payment_date` ou `entry_date` da OS (L157-166, 203) | `due_date` da transação (não lê `payment_date`) | `entry_date` (receita), `due_date` (despesa) |
| Que OS entram | concluídas (receita) + em andamento (estimada, separada) | qualquer status exceto `cancelled`/`estimate` (L196): **OS aberta/em andamento sem pagamento entra por inteiro como dívida** | n/a (transações, inclusive lançamentos manuais sem OS) | concluídas / estimadas, separadas |
| Vencido x a vencer | **não distingue** | distingue por item (`overdue`/`current`, L164) | n/a | n/a |
| Parcela futura | conta em "Em aberto" | conta como `current` (a vencer), só se o vencimento cai no período filtrado (L160-161) | só vira receita quando paga (parcela pendente não tem transação) | n/a |
| Recebido | de todas as datas, para as OS do período | n/a (só desconta o recebido por parcela, L140-145, L238-240) | só o que tem `due_date` no período | n/a |
| Entrada/adiantamento em OS em andamento | **invisível** (seção 2, caso 1) | OS sem pagamento total: residual = total - linhas, a entrada paga reduz a dívida (L209-213) | aparece (transação paga) | n/a |
| OS `paid` legado sem transação | conta o total como pago | não é dívida (L197) | **não aparece** (sem transação) | n/a |
| Linha cancelada/paga no residual | n/a | residual subtrai **todas** as linhas, qualquer status (L188-192, 209-213): linha cancelada esconderia dívida (RPT-04, ainda válido) | n/a | n/a |

Conclusão [V]: existem três "réguas" (competência por OS, vencimento por parcela, caixa por transação) sem reconciliação entre si. O cabeçalho do código já admite isso para a data de caixa (`pay.post.ts:95-96`).

## 2. Casos concretos

Exemplos numéricos são ilustrativos. O comportamento descrito em "Hoje" é **[V]** pelo SQL/código citado, salvo marcação.

| # | Caso | Hoje (Clientes) | Problema / ambiguidade |
|---|---|---|---|
| 1 | **Entrada em OS em andamento**: OS `in_progress` 1.000, adiantamento 300 pago | `amount_paid` é calculado (300) mas só entra em `total_paid` se concluída (`...119:91`). Aparece só em "Receita estimada 1.000". O cliente com R$ 300 já pagos não mostra nenhum recebido. | Dinheiro em caixa fora do relatório; cliente pode parecer "sem pagamento". Ao concluir (D7 reconcilia), passa a contar. Falta regra de exibição. [D1] |
| 2 | **Parcelas a vencer x vencidas**: OS concluída 1.000 em 4x250; 1 paga | Em aberto = 750, sem separar o que já venceu do que ainda não é exigível. Debtors separa. | Cliente em dia com parcelas futuras aparece como devedor no card "Em aberto" e no filtro "só com valor em aberto". Mistura inadimplência com carteira a receber. [D2] |
| 3 | **Parcelas em meses fora do período** | OS de jan filtrada em jan: recebido conta **todas as datas até hoje**; parcelas de fev a dez compõem "Em aberto". Relatório de jan muda com o tempo (relatório de período fechado não é reprodutível). | Fluxo de Caixa de jan mostra só o que entrou em jan; Devedores de jan mostra só parcelas que vencem em jan. Três números para "jan". [V] Falta regra de qual vale. [D1] |
| 4 | **Pagamento parcial** (parcela `partial`; OS `partial`) | Correto: soma a transação. `partial` e `overdue` do `payment_status` viram `pending` no filtro (`...119:33-37`). | Filtro "Pendente" mistura "nada pago" e "parcialmente pago". Ambiguidade só de rótulo/filtro. [D4] |
| 5 | **Recebimento acima do total** | `LEAST(total, recebido)` esconde o excesso (L70). Não existe indicação. | Excesso (troco/crédito/erro) some do relatório; Fluxo de Caixa o conta cheio. Novos recebimentos têm teto (D2 do doc de recebimento), mas KF-76 (`installments/[installmentId].patch.ts:55-61`) ainda permite exceder **[V: registrado como não corrigido]**. Se há OS assim em produção é **[H]**. [D5] |
| 6 | **Estorno / desfazer recebimento** | Automático: transação some, "Total pago" cai, "Em aberto" sobe (seção 1.2). | Correto para competência. Mas o Fluxo de Caixa do mês original também perde o valor retroativamente (soft delete, sem lançamento negativo); relatório de caixa de mês fechado muda. Registrar como regra aceita ou não. [D6] |
| 7 | **Parcela cancelada** | Não existe `cancelled` válido no banco (1.2). O equivalente real é excluir a parcela: o valor volta ao saldo da OS e conta como "Em aberto". | Se o negócio quer "renegociar/perdoar" parcela, hoje não há como distinguir de dívida. Em Devedores, linha cancelada hipotética esconderia dívida (RPT-04). [D7] |
| 8 | **Data de pagamento aproximada** (`payment_date_approx`, migration 114) | A RPC não usa `payment_date` (só soma). Flag é irrelevante hoje. | Passa a importar se o relatório ganhar "recebido no período" (Opção C): sem backfill confiável a data de caixa é inferida. Hoje Fluxo de Caixa também não lê `payment_date`. [D8] |
| 9 | **OS `paid` legado sem transação** | Conta `total_amount` inteiro como pago (L69). | Cliente aparece quitado sem lastro em caixa; Fluxo de Caixa não tem essa receita. Quantidade em produção é **[H]**; a doc de recebimento decidiu não tratar legado (D7-F4) **[V no doc]**. [D9] |
| 10 | **OS `invoiced`/`delivered` com saldo** | Contam como concluídas na receita. Porém o plano e o avulso só são aceitos com `status = 'completed'` (`process-payment.post.ts:74`, `receive-extra-payment.post.ts:63`). Pagar parcela existente não tem trava de status [V por ausência no `pay.post.ts`]. | OS que avança para faturada/entregue **antes** de ter plano não consegue criar o plano. Se o sistema de fato permite essa ordem de eventos é **[H]**. [D10] |
| 11 | **Recebimento ligado à OS sem parcela** | A RPC soma por `t.service_order_id` mesmo sem parcela. O `payment_status` ignora esses lançamentos (só parcelas, `service-order-payment-status.ts:30-51`). | Clientes pode mostrar "pago" que a OS não reconhece. Existência de tais linhas é **[H]** (migration 073 fez backfill de vínculos). |
| 12 | **Total da OS editado após recebimento** | Se o total cai abaixo do recebido, `LEAST` limita; se sobe depois de `paid`, o legado `paid` continua valendo o novo total inteiro como pago. | Se o `payment_status` é recalculado ao editar o total: **[H] não verificado**. |
| 13 | **Taxa de maquininha / valor líquido** | Compara-se bruto (`service-order-payment-status.ts:62`). Se a transação grava valor líquido, o OS nunca fecha: **[H]**. | Confirmar com o dono qual valor a transação grava. [D11] |
| 14 | **OS em andamento no Devedores x Clientes** | Clientes: estimada, fora de "Em aberto". Devedores: entra por inteiro como dívida (`debtors.get.ts:196-220`). | Mesmo cliente, números opostos para OS em andamento. [D3] |

## 3. Separação conceitual recomendada

Três conceitos, cada um com uma única definição e um rótulo próprio:

1. **Competência (valor das OS)**: `total_amount` por `entry_date`. É o que Receita total/estimada já fazem. Não é dinheiro.
2. **Recebido (caixa)**: dinheiro confirmado (`income`/`paid`/não excluído) das OS da lista. Dois sub-itens: recebido de OS concluída e **adiantamento em OS em andamento** (hoje invisível).
3. **A receber**: o que falta das OS concluídas, dividido em **vencido**, **a vencer** e **sem vencimento definido** (saldo sem parcela). Invariante proposta: por OS concluída, `total = recebido (limitado ao total) + vencido + a vencer + sem vencimento`; se o recebido passar do total, o excesso é sinalizado à parte, nunca absorvido silenciosamente.

### Opções

| | Opção A: mínima | Opção B: competência, recebido e a receber (vencido x a vencer) | Opção C: B + caixa do período |
|---|---|---|---|
| Colunas/cards | + "Adiantamentos recebidos (OS em andamento)"; renomear "Total pago" para "Recebido (OS concluídas)". "Em aberto" inalterado. | Receita total, Recebido, **A receber vencido**, **A receber a vencer**, **Sem vencimento**; Adiantamentos em andamento ao lado da Receita estimada. "Em aberto" = soma dos três. | B + card/aba "Recebido no período" por `payment_date` (independe da data da OS). |
| Filtros | Nenhum novo. | "Situação do recebimento": quitado / em dia (só a vencer) / vencido. Substitui o ambíguo "pendente". | B + data de recebimento. |
| SQL/RPC | Novo agregado `advance_received` = `amount_paid FILTER (WHERE NOT is_completed)`. Migration nova de RPC (mesma assinatura). | CTE de parcelas abertas por OS (`amount - recebido da parcela`, status `pending|overdue|partial`, `deleted_at IS NULL`), classificadas por `due_date` < `p_today`. **`p_today` deve vir do app** (`todayKeyBRT`) porque a RPC é `STABLE`. Saldo sem parcela = em aberto - vencido - a vencer (garante a invariante). Nova assinatura (parâmetro novo) ou novo campo; rollback em `supabase/rollbacks/`. | B + CTE sobre `financial_transactions.payment_date` com tratamento de `payment_date_approx` e legado sem data. Exige decisão de backfill. |
| Esforço | S | M | L |
| Reconcilia com Devedores? | Não | **Parcialmente**: mesma classificação vencido/a vencer; diferenças que restam e que precisam ser documentadas: OS em andamento e filtro por vencimento vs por entrada. | Também com Fluxo de Caixa só se este migrar de `due_date` para `payment_date` |
| Risco principal | Cliente continua sem ver "a vencer" x "vencido". | Mudança de número visível (Em aberto não muda; ganha desdobramento). Complexidade do SQL. | Depende de qualidade de `payment_date` legado; mais mudança de regra. |

### Recomendação (a validar) [hipótese de análise, não regra aprovada]

**Opção B**, entregue em duas etapas: (1) o desdobramento "vencido / a vencer / sem vencimento" mantendo "Em aberto" como total (não muda o número que o usuário já viu); (2) "Adiantamentos" em OS em andamento. Manter o relatório em **competência** (coerente com D1 adotada) e deixar "caixa do período" para a Opção C só se o stakeholder pedir, porque depende de `payment_date` confiável e de migrar o Fluxo de Caixa.

Motivos: resolve os casos 1, 2, 3 e 14 sem inventar regra de caixa; usa dado que já existe (parcelas e `due_date`); mantém a conciliação "Receita = recebido + a receber" já adotada na D1.

### Riscos da recomendação

- **Número "vencido" depende da data de hoje**: relatório não reprodutível de um dia para outro (aceitável se rotulado "posição em hoje").
- **Divergência residual com Devedores** (casos 14 e filtro por vencimento): precisa de nota na tela ou alinhamento em decisão do dono.
- **Linhas sem parcela** (casos 9 e 11): vão para "sem vencimento" ou ficam incoerentes; sem query de dimensionamento é **[H]**.
- **Performance**: RPC passa a varrer parcelas; hoje já varre todas as transações pagas da organização sem filtro de data (`...119:53-66`). Medir antes de afirmar problema.
- **Tenant**: todo join novo precisa de `organization_id` (padrão atual da RPC).

## 4. Pontos a registrar na ajuda da tela (sem decisão nova)

O texto atual de "Receita total" e "Em aberto" já diz "não é dinheiro recebido" e remete a Devedores. Se a opção A ou B for adotada, atualizar `app/constants/page-help.ts` e os `hint` de `CustomersSummary.vue:91,137` (que hoje afirmam que parcelas e vencimentos só existem em Devedores).

## 5. Decisões pendentes (dono do produto)

| ID | Pergunta | Opções |
|---|---|---|
| D1 | O adiantamento recebido em OS **ainda em andamento** deve aparecer no relatório? | a) Sim, em coluna/card próprio; b) Sim, somado ao "Total pago" mesmo antes de concluir; c) Não, só após concluir (comportamento atual) |
| D2 | "Em aberto" deve separar **vencido** de **a vencer**? | Sim / Não. Se sim: "vencido" = `due_date` anterior a hoje (dia civil BRT), como em Devedores? Sim / Não |
| D3 | OS em **andamento** com saldo deve contar como dívida em Clientes (como Devedores faz) ou continuar só como receita estimada? | a) Só estimada (atual); b) Também em "a receber"; c) Alinhar Devedores a Clientes |
| D4 | O filtro "Pendente" deve separar "nada pago" de "parcialmente pago"? | Sim / Não |
| D5 | Recebimento **acima** do total da OS: exibir o excesso? | a) Sim, coluna/alerta "crédito/excesso"; b) Não, limitar ao total (atual); c) Tratar como erro de dados |
| D6 | Estorno de recebimento deve **alterar retroativamente** o caixa do mês original (hoje sim, soft delete)? | Sim (aceito) / Não, exigir lançamento de estorno na data do estorno |
| D7 | Existe o conceito de **parcela cancelada/perdoada/renegociada** distinto de "excluída"? | Sim (qual tratamento: sai do a receber? vira perda?) / Não (excluir basta) |
| D8 | "Recebido no período" por data de caixa entra neste relatório? Em caso afirmativo, data **aproximada** (`payment_date_approx`) conta? | a) Não neste relatório; b) Sim, contando; c) Sim, mas aproximada à parte |
| D9 | OS `paid` legado **sem transação** conta como recebida? | a) Sim (atual); b) Sim, mas sinalizar; c) Não, só com transação |
| D10 | OS faturada/entregue **sem plano**: deve poder criar plano/avulso (hoje só `completed`)? | Sim / Não. E o relatório conta a OS como concluída mesmo assim? Sim / Não |
| D11 | O valor da transação de recebimento é o **bruto** da OS ou o líquido de taxa de maquininha? | Bruto / Líquido (então o "pago" compara com o quê?) |
| D12 | O relatório de um período fechado deve poder mudar depois (recebimentos posteriores, estornos)? | a) Sim, mostra posição de hoje (atual); b) Não, congelar por data de corte (exige "recebido até a data final") |
| D13 | Devedores e Clientes devem concordar em "quanto o cliente deve"? | Sim, mesma definição / Não, são visões distintas e rotuladas |

## 6. Cenários de teste sugeridos (descrição; nada implementado)

Camada fast (fake Supabase/RPC), sobre `tests/fast/reports/reports-customers-sales-items.test.ts` e `reports-debtors-extended.test.ts`:

1. OS `in_progress` 1.000 com `down_payment` paga 300: hoje "Total pago" = 0 (caracterização `[ATUAL]`); após D1, valor esperado na coluna escolhida.
2. OS concluída 1.000, plano 4x250: 1 paga, 1 vencida, 2 a vencer: Em aberto = 750 e (após D2) vencido 250, a vencer 500, soma = Em aberto.
3. OS de janeiro com parcelas de fev a dez: período = janeiro; "Pago" inclui recebimentos de meses posteriores; documentar/assertar (D12).
4. Parcela `partial` (100 de 250): recebido 100; vencido/a vencer usa só o saldo 150.
5. Recebimento acima do total (dado forçado, KF-76): `totalPaid` = total; excesso sinalizado conforme D5.
6. Estorno de um recebimento (transação `deleted_at` preenchido): `totalPaid` cai e `payment_status` volta; Fluxo de Caixa do mês original perde o valor (D6).
7. Parcela excluída (soft delete): saldo volta ao "sem vencimento"/vencido conforme regra; não some do "Em aberto".
8. `payment_date_approx = true` com Opção C: recebimento com data aproximada em mês de fronteira (D8).
9. OS `payment_status = 'paid'` sem transação: contagem conforme D9; comparar com Fluxo de Caixa (sem receita).
10. Transação com `service_order_id` sem parcela: Clientes soma, `payment_status` ignora (caso 11): assertar a divergência atual.
11. Invariante: para cada OS concluída, `total = recebido + vencido + a vencer + sem vencimento` (propriedade, com 3 a 4 fixtures).
12. Paridade Clientes x Devedores: mesmo cliente, só OS concluída, mesmo conjunto: "vencido + a vencer" de Clientes = `totalOwed` de Devedores sem filtro de período.
13. Fuso: parcela vencendo hoje às 22:30 BRT (UTC já no dia seguinte) é "a vencer", não "vencido" (padrão do R18/RPT-03; `p_today` vindo de `todayKeyBRT`).
14. Isolamento por organização: parcelas e transações da org B não entram em nenhum agregado novo.
15. OS cancelada e orçamento continuam fora, mesmo com parcelas/transações.

Camada de integração/E2E (opcional, risco financeiro): receber adiantamento, concluir (D7), pagar parcelas, estornar, e conferir os três relatórios.

## 7. Limites desta evidência

- Nenhum dado de produção foi consultado; frequência dos casos 5, 9, 11 e 12 é desconhecida (queries read-only existentes em `docs/engineering/queries/` ainda não foram executadas).
- Não foi verificado se editar o total da OS recalcula `payment_status` (caso 12) nem o que a transação grava em taxa de maquininha (caso 13).
- `grafo` do graphify pode estar desatualizado para estes arquivos; a análise usou leitura direta do código.
