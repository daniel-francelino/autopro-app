# Análise de negócio — Recebimentos na OS (sinal, avulso, plano) e comissão

- **Papel:** Business Analyst (somente leitura de código; este é o único arquivo criado)
- **Data:** 2026-11-16
- **Base:** [os-acoes-de-recebimento-revisao-ux.md](os-acoes-de-recebimento-revisao-ux.md)
- **Convenção:** **[E]** = evidência lida no código (arquivo:linha). **[I]** = inferência por leitura, sem execução. **[H]** = hipótese a validar. Nada foi executado nem alterado; nenhum dado de cliente foi acessado.

---

## 0. Resumo executivo

1. **A hipótese 1.3 está confirmada por leitura [E]**: um "Receber avulso" numa OS concluída sem plano impede para sempre a criação do plano (`process-payment` devolve 409). Já está catalogado como **KF-28 (P1, aberto)**.
2. **Achado novo, mais grave e mais provável de ser a causa raiz da confusão [I]**: depois de um **sinal**, o `payment_status` vira `partial`, mas o botão "Receber" do cabeçalho só aparece com `payment_status === 'pending'`. Ou seja, no fluxo principal (sinal -> concluir -> receber o restante) o botão que cria o plano **some**, sobra só "Receber avulso", e o clique natural nele cai no bloqueio do item 1. A reconciliação do sinal em `process-payment` fica praticamente inalcançável pela tela.
3. **Comissão por sinal (1.4): o endpoint de sinal NÃO gera comissão [E]**. A comissão observada pelo usuário tem outras origens plausíveis (seção 2). Nenhuma foi reproduzida.
4. **A configuração proposta (1.5) é viável e coerente com o padrão atual**, mas as opções S1/S2/S3 tratam um sintoma (sinal) de um problema maior: **a comissão é calculada sobre o total vigente da OS e nunca é editada**. Recomendo tratar primeiro a trava de estado da comissão (não liberar enquanto a OS não for `completed`), não uma configuração nova.
5. **"Avulso" só deve existir quando já houver plano** (ou com regra explícita de abatimento). Hoje o servidor também não limita o valor (KF-27).
6. **Permissões:** a lacuna de leitura do detalhe sem `orders.read` está confirmada [E]; é defeito de autorização, independente da UX.

---

## 1. Hipótese 1.3 — avulso antes do plano bloqueia `process-payment`

### 1.1 Evidência [E]

| Fato | Onde |
|---|---|
| `process-payment` recusa (409 "já tem plano") se existir **qualquer** linha com `kind !== 'down_payment'` | `server/api/service-orders/[id]/process-payment.post.ts:143` |
| `receive-extra-payment` aceita OS `completed` sem checar plano e grava `kind = 'extra'` | `receive-extra-payment.post.ts:64`, `:77` |
| O próprio comentário do endpoint admite o risco ("an `extra` row ... would be misread as 'a plan already exists'") | `receive-extra-payment.post.ts:21-25` |
| `installment_count` só é gravado por `process-payment` (linha ~299); sinal e avulso **não** o alteram | `process-payment.post.ts:294-301` |
| Após o avulso, `payment_status` é recalculado a partir do recebido: `partial` se recebido < total | `service-order-payment-status.ts:64-66` |
| Botão "Receber" exige `payment_status === 'pending'` **e** `!installment_count` | `OSHeader.vue:54-60`; `OrderCard.vue:90-96` |
| Já catalogado como defeito aberto | `docs/testing/known-failures.md` KF-28 (P1), KF-27 (P1, sem limite de valor), KF-34 (P1, devedores) |

### 1.2 Conclusão

- O cenário descrito na hipótese **ocorre**, só que o mecanismo na tela é outro: o botão "Receber" não some por causa do `installment_count` (que continua vazio), e sim porque o avulso muda o `payment_status` para `partial`. O servidor recusaria de qualquer forma (409). Resposta à dúvida do documento original: **o campo `installment_count` não conta a linha `extra`**.
- Consequência de negócio: OS concluída, parcialmente paga, **sem plano**. Não há parcelas pendentes para "Pagar parcela". O saldo restante só pode ser recebido com mais avulsos, sem vencimento, sem parcelamento, sem previsão de caixa e (KF-34) mal representado em Inadimplência.
- Agravantes [E]: KF-27 (avulso sem teto: pode exceder o total e marcar `paid` sem fluxo de devolução); `receive-extra-payment` libera comissão proporcional (linha 138) sem auditoria de regra de negócio.

### 1.3 Achado novo: o próprio fluxo do sinal leva ao bloqueio [I — confirmar com E2E]

Fluxo: OS `in_progress` -> sinal R$ 300 de R$ 1.000 -> "Concluir".

- Após o sinal: `payment_status = 'partial'` (COM-4/D2; o próprio E2E `OS-G-04` espera `partial`, linha 34 de `installments-extra-down-payment.e2e.ts`).
- Concluir não recalcula o status (só edição que muda total/itens recalcula: `index.post.ts:265-269`). Segue `partial`.
- `canPay` exige `pending` -> **"Receber" não aparece**. Aparece "Receber avulso" (`completed` e `!= paid`).
- O E2E `OS-G-04` afirma o contrário ("o cabeçalho deve continuar oferecendo Receber pelo restante", linha 89-90), mas está **⬜ não executado** (`docs/testing/e2e-service-orders.md:303`).
- Implicação: a reconciliação do sinal em `process-payment` (linhas 147-182) e o `PaymentModal` com "Saldo a receber" só são alcançáveis se o sinal cobrir o total (`paid`) ou se algum outro caminho abrir o modal. A busca em `app/` mostra que o modal só abre pelo evento `@pay` do cabeçalho/`OrderCard`.
- **Se confirmado, é um defeito P0/P1 de fluxo**, e provavelmente a razão de "Receber", "Receber sinal" e "Receber avulso" parecerem a mesma coisa para o usuário: o caminho "certo" não está disponível no estado em que ele mais precisa.
- Ação sugerida: executar `OS-G-04` (ou reproduzir manualmente) antes de qualquer redesenho.

---

## 2. Hipótese 1.4 — o sinal gera comissão?

### 2.1 Evidência [E]

- `down-payment.post.ts` **não importa nem chama** `releaseServiceOrderCommissions` (imports linhas 1-10; fluxo até `recalculateServiceOrderPaymentStatus` na linha 115).
- `releaseServiceOrderCommissions` é a única função que insere `employee_financial_records` com `record_type='commission'` neste fluxo. Chamadores: `process-payment`, `receive-extra-payment`, `installments/:id/pay`, exclusão de parcela, estorno (`service-order-receipt-reversal.ts`) e `generate-commissions`.
- Não há trigger de banco gerando comissão: os únicos triggers nas migrations são de auto-update/auditoria (inspeção por grep nas migrations; não li cada trigger).
- A comissão é sempre calculada sobre o **total vigente** (itens atuais) e liberada em proporção ao recebido: `released = total_comissão * min(1, recebido/total)`; em modo `full`, a razão é fixada em 1 (`service-order-commissions.ts:370-372`, `:686`).
- O recebido para a comissão soma **parcelas `paid` de qualquer `kind`**, inclusive `down_payment` (`service-order-commissions.ts:360-368`). Logo, **qualquer** liberação posterior conta o sinal como recebido.

### 2.2 De onde pode vir a comissão observada [H, nenhuma reproduzida]

| # | Origem possível | Base | Gera registro financeiro? |
|---|---|---|---|
| a | **Comissão estimada gravada ao salvar a OS**: `index.post.ts` calcula `commission_amount` e `items[].commissions` (linhas 160, 229-238) a cada criação/edição, independentemente de pagamento | [E] código; é o candidato mais provável para "a comissão já aparece" | Não (é estimativa na OS) |
| b | **"Gerar/recalcular comissões"** (`generate-commissions.post.ts`) não tem trava de status (apenas exige motivo e `orders.update`); com sinal recebido, libera proporcional | [E] ausência de gate de status | Sim |
| c | **Liberação anterior** por outro recebimento no mesmo ciclo (ex.: pagamento cancelado e refeito; avulso; `pay` de parcela) | [E] chamadores listados | Sim |
| d | **Modo `full`**: qualquer chamada de liberação paga 100% da comissão, mesmo sem recebimento relevante | [E] linha 370 | Sim |

Resposta direta: **o sinal, sozinho, não cria registro de comissão**. A percepção do usuário é compatível com (a) e (b). Teste mínimo: OS aberta -> anotar `employee_financial_records` (OS) -> receber sinal -> comparar; repetir com a OS já com "Recalcular" executado.

### 2.3 O risco real (independe de onde nasceu)

Verificado em `service-order-commissions.ts`:

- Registros existentes **nunca são editados nem apagados** no fluxo automático, só se acrescenta delta `pending`; pendentes podem ser reduzidos/removidos em estorno (linhas 736-785). Comissão **paga** que passa a exceder o liberado só gera aviso de reconciliação manual (linha 780).
- Editar a OS depois de recebido **não** reconcilia a comissão (KF-38, P0, aberto). Só avisa `commissionsStale` (`index.post.ts:352-387`).
- O sinal é aceito justamente enquanto itens/total ainda mudam (`down-payment.post.ts:12`).
- Modo `proportional` com total subindo: razão `recebido/total` cai, o direito sobe; se uma comissão foi **paga** sobre a base antiga, o sistema não corrige. Total descendo: pode pagar a mais, e o aviso só aparece na próxima liberação.

Risco financeiro: **pagamento de comissão sobre base provisória**, sem trava e sem reversão automática de valores pagos. Esse risco existe na OS aberta por qualquer caminho (b) ou (d), não só pelo sinal.

---

## 3. Avaliação de S1 / S2 / S3 e da configuração proposta (1.5)

### 3.1 Opções

| Opção | Avaliação de negócio | Risco / custo |
|---|---|---|
| **S1. Sinal não gera comissão** | Remove a desatualização na origem para o caso do sinal. **Hoje já é o comportamento do endpoint [E]**; o que muda é que o recebido do sinal continuará contando na próxima liberação (a comissão "alcança" o sinal na conclusão). Isso é desejável. | Baixíssimo. Mas **não resolve** os caminhos (b), (d) e (a). |
| **S2. Manter com aviso** | Só faz sentido se o sinal de fato gerar comissão, o que o código não faz. Vira texto de tela sobre algo que não acontece (informação enganosa) enquanto não se reproduzir o comportamento. | Médio: aviso incorreto compromete confiança. |
| **S3. Recalcular sozinho ao editar** | Fecha KF-38 para pendentes (valor real para o negócio). Pagas continuam só com aviso. Mexe em área financeira (auditoria `financial-auditor` obrigatória). | Alto em custo, mas é a correção estrutural certa para "comissão desatualizada". |

### 3.2 Configuração `after_completion` | `on_receipt`

Prós: segue o padrão já consolidado de `commission_release_mode` (org + snapshot por OS + sync até a primeira comissão), dá autonomia por oficina. Contras e furos:

1. **Configuração trata o sintoma, não a regra.** A pergunta de negócio verdadeira é "**a comissão pode ser liberada antes de a OS estar `completed`?**" (total final). Isso afeta sinal, "Recalcular", `generate-commissions`, avulso e pagamento de parcela, não só o sinal. Uma chave só para o sinal deixa os outros caminhos abertos.
2. **Interação com `full` (ponto 4 do doc):** `full` pinça a razão em 1 e libera 100% ao primeiro gatilho. Se o sinal só liberasse quando `on_receipt` e `full`, a comissão cheia sairia no primeiro sinal, o pior caso (pagável antes do serviço terminar). Regra recomendada: **a trava por estado vence o modo `full`**; `full` passa a significar "100% da comissão a partir de `completed`", nunca antes. Hoje (KF-40) o `full` já é alcançável sem recebimento e levou a erro grave no cancelamento (comissão paga apagada). Isso precisa ser decidido junto.
3. **Snapshot por OS:** adequado e consistente com o padrão. Atenção: a sincronização atual (`syncOrderReleaseModeFromOrg`) só roda em `process-payment`; para um novo parâmetro avaliado no `down-payment` (OS ainda aberta) o snapshot da criação pode estar velho. Definir **uma única regra**: valor copiado na criação da OS e travado após a 1ª comissão liberada (igual ao existente), sem sync oportunista.
4. **Migração/padrão:** o padrão deve preservar o comportamento atual. Como o sinal hoje não gera comissão, `after_completion` **já é o comportamento real do sinal**, então é o padrão seguro e não altera nenhuma OS existente. A OS existente deve receber o valor na migração (backfill) para não ficar `NULL`. Reforça que a `on_receipt` seria **comportamento novo**, não preservação.
5. **Recomendação sobre a configuração:** **não criar agora.** Se o dono do produto quiser a opção `on_receipt` por razão comercial (pagar vendedor na entrada), tratar como feature, depois de fechar KF-38 (reconciliação na edição) e a trava de estado. Do contrário a flag nasce com um único valor útil.

---

## 4. UX (seções 3 e 4 do documento) sob a ótica de regra de negócio

### 4.1 O que cada estado deve permitir

| Estado | Receber dinheiro? | Forma correta | Comentário |
|---|---|---|---|
| `estimate` | Não | — | Total não fechado e sem compromisso. |
| `open` / `in_progress` / `waiting_for_part` | Sim, só **adiantamento** | Sinal | Dinheiro entra no caixa; **não** libera comissão (decisão de política); total pode mudar. |
| `completed`, sem recebimento | Sim | **Criar plano** (à vista/parcelado) | Fluxo normal. |
| `completed`, com sinal e saldo > 0 | Sim | **Criar plano do saldo** (reconcilia o sinal) | **Hoje inalcançável pela tela [I]**. Tem de estar disponível. |
| `completed`, com plano e parcela aberta | Sim | **Pagar parcela** (total/parcial) | Já existe. |
| `completed`, com plano e quitado | Não | — | — |
| `completed`, com plano e quer pagar "por conta" | Sim | Pagar a parcela escolhida; ver 4.2 | — |
| `cancelled` | Não | Devolução de sinal é decisão em aberto | Fase 2 do redesenho previa bloquear cancelamento com sinal até decidir reembolso; confirmar se foi implementado antes de prometer. |

### 4.2 O "avulso" deve existir?

- **Como conceito, não como botão independente.** O caso real que ele cobre é "cliente quer pagar um valor que não casa com nenhuma parcela". Isso se resolve melhor com **pagamento parcial de parcela** (já existe: "Receber restante") ou **recebimento por conta aplicado a parcelas em ordem**.
- Se for mantido: **somente com plano existente** e **limitado ao saldo em aberto** (corrige KF-28 e KF-27). Sem plano, o caminho é "Receber" (criar plano). Com valor acima do saldo, exigir fluxo explícito de devolução/crédito, nunca `paid` silencioso.
- Alternativa mais simples e segura de curto prazo (decisão técnica de baixo risco): **tratar `extra` como o sinal** em `process-payment` (reconciliar `down_payment` e `extra` juntos) e **limitar ao saldo**. Assim, avulso antes do plano deixa de travar, e "avulso" vira sinônimo funcional de adiantamento pós-conclusão. É a primeira sugestão do próprio KF-28.
- Nome: "Recebimento fora do plano" só se o conceito continuar; senão, **"Adiantamento"** em qualquer estado (um nome só), como já proposto.

### 4.3 Botão único contextual (Opção B)

Correta como direção, **com ressalva**: só entrega valor se a regra por estado acima estiver certa no servidor. Hoje o botão "Receber" depende de `payment_status === 'pending'`, que é a causa do desaparecimento pós-sinal. O desenho do botão contextual deve usar a **existência de saldo devedor sem plano** como critério (saldo = total - recebido; sem linhas `installment`), não o `payment_status`. Os critérios de aceite da seção 7 do documento original ("nunca resulta em 409 por regra de estado") ficam inalcançáveis sem corrigir isso.

---

## 5. Permissões (seção 8) sob a ótica de negócio

Verificações adicionais feitas no código:

| Item | Resultado | Risco de negócio |
|---|---|---|
| Detalhe da OS sem `orders.read` | **Confirmado [E]**: `GET /service-orders/:id` só usa `requireAuthUser` + organização (`[id].get.ts:10-13`); retorna `select('*')` e comissões (`:48`, `:99`). Não há middleware de permissão (`server/middleware` só tem `owner-guard.ts`). Listagem/export exigem `orders.read` (export-csv linha 50). | Qualquer usuário autenticado da oficina, mesmo sem `orders.read`, lê custos, margem, comissões e valores recebidos pelo id. **Vazamento de informação financeira interna.** Encaminhar a `security-analyst`. |
| Recebimento: front exige `orders.update` + `orders.pay`, servidor só `orders.pay` | Confirmado [E] (`OSHeader.vue:54-56`; `down-payment.post.ts:25`) | Perfil só com `orders.pay` (ex.: caixa) fica sem botão na tela mas pode receber por API. Decidir uma regra única; para operação de caixa, `orders.pay` sozinho é o mais coerente. |
| Excluir parcela reverte dinheiro com `financial.delete` apenas | Confirmado [E] (`[installmentId].delete.ts:35`) | Quem não pode estornar pagamento (`orders.cancel`) consegue desfazer recebimento. **Controle por segregação de funções contornável.** |
| Comissão visível a todo quem abre a OS | Decorrência do detalhe sem checagem | Mecânico/atendente veem comissão de colegas. Decidir visibilidade por papel. |
| Aviso de efeito sobre comissão no modal de sinal | Se S2 não for adotado, o aviso nem existe | Exibir só a quem tiver acesso à comissão. |
| Nota de teste | `known-failures.md` (KF-09, seção de permissões) registra que rotas de dinheiro respondiam 200 sem permissão; os arquivos lidos hoje já chamam `requireOrgPermission` (down-payment, process-payment, extra, payment.delete, installments delete, generate-commissions). Verificar se esse trecho do KF-09 está desatualizado antes de reabrir. | Evitar retrabalho/duplicidade de achado. |

Ordem de severidade para negócio: (1) detalhe sem `orders.read`; (2) exclusão de parcela sem `orders.cancel`; (3) divergência `orders.pay` x `orders.update`; (4) visibilidade de comissão/custo; (5) PDF sem permissão.

---

## 6. Recomendação priorizada

| Prioridade | Ação | Tipo | Motivo |
|---|---|---|---|
| **P0** | Reproduzir **OS-G-04** (sinal -> concluir -> "Receber"). Se confirmado, corrigir a condição de `canPay` para "saldo sem plano" em vez de `payment_status === 'pending'` | Defeito de fluxo | Libera o caminho correto e elimina o motivo do clique no "avulso". |
| **P0** | Fechar o 409 do KF-28: `process-payment` deve reconciliar `down_payment` **e** `extra` (ou o servidor recusar avulso sem plano); limitar avulso ao saldo (KF-27) | Defeito de regra | Evita OS sem plano. |
| **P0** | Detalhe da OS exigir `orders.read` no servidor | Segurança | Confirmado. |
| **P1** | Trava de estado da comissão: nenhuma liberação financeira automática ou manual enquanto a OS não estiver `completed` (inclui `generate-commissions`, e modo `full`); a comissão estimada na OS continua visível | Regra de negócio | Resolve a classe de problema (sinal, recalcular, `full`) sem nova configuração. |
| **P1** | KF-38: recalcular pendentes ao editar OS com recebimento; pagas só com aviso (equivale à S3 limitada) | Regra de negócio | Remove a "comissão desatualizada". Passar por `financial-auditor`. |
| **P1** | Excluir parcela exigir também `orders.cancel`; alinhar `orders.pay` x `orders.update` | Permissão | Segregação de funções. |
| **P2** | UX: botão "Receber" contextual (Opção B) usando as regras da seção 4.1; vocabulário único "Adiantamento" | UX | Só depois dos P0. |
| **P3** | Configuração de comissão do sinal | Feature | Só se houver demanda comercial real por `on_receipt`; decidir depois do P1. |

Desaconselho começar pela refatoração visual: com os defeitos P0, o botão único herdaria os estados impossíveis.

### Riscos da recomendação

- Mudar `process-payment` para tratar `extra` como entrada altera a base de OS já com avulso/sem plano (dados existentes). Precisa de levantamento read-only de quantas OS estão nesse estado antes da correção (consulta já existente em `docs/engineering/queries/`, se houver).
- A trava de comissão por estado muda quando o funcionário "vê" a comissão em OS já em andamento: comunicar à equipe; comissões já liberadas em OS abertas **não** devem ser tocadas automaticamente.
- Correções em `release/commissions` e `payment-status` são área financeira com cobertura de testes `it.fails`: respeitar a regra do repositório (trocar `it.fails` por `it` ao corrigir).

---

## 7. Perguntas em aberto para o dono do produto

1. **Comissão só após conclusão?** A comissão pode ser liberada (ou paga) antes de a OS estar `completed`? Se sim, em quais condições e com qual aviso?
2. **Modo `full`:** deve liberar 100% desde o primeiro recebimento ou apenas a partir da conclusão? (Hoje pode liberar antes e já causou perda no cancelamento, KF-40.)
3. **Avulso:** continua existindo? Para qual caso real? Só com plano? Teto no saldo? E sobra (cliente pagou a mais): crédito, devolução ou bloqueio?
4. **Sinal maior que o total final:** o fluxo de devolução existe hoje apenas como bloqueio (409 em `process-payment`). Aceita-se esse bloqueio ou precisa de reembolso na tela?
5. **Cancelar OS com sinal recebido:** deve bloquear até devolver? Está implementado? (o redesenho previa; confirmar.)
6. **Quem pode receber:** `orders.pay` sozinho basta (caixa) ou exige também `orders.update`? Excluir parcela exige `orders.cancel`?
7. **Visibilidade:** quem pode ver custo, margem e comissão no detalhe da OS?
8. **Pagamento de comissão sobre sinal** é desejado por alguma oficina (venda com entrada)? Se não houver demanda, a configuração da seção 1.5 não se justifica agora.
9. **Evidência do usuário:** a comissão que ele viu estava na tela de comissões (registro `pending`) ou no valor estimado da OS/itens? Ele clicou em "Recalcular/Gerar comissões" antes?

---

## 8. O que não foi verificado

- Nenhum fluxo foi executado (sem reprodução manual nem E2E). Os itens 1.3 (mecanismo exato na tela) e 2.2 permanecem como inferência a validar.
- Triggers/funções SQL foram checados por busca textual nas migrations, não lidos um a um.
- Não há comparação com dados reais (quantas OS estão em "partial sem plano"); recomendável uma consulta somente leitura antes de qualquer correção.
- Não foi auditado o texto de `docs/finance/` sobre comissão; a decisão "comissão proporcional ao recebido" (D2) foi tomada como regra vigente.
