# OS — Ações de recebimento: revisão de UX e proposta de simplificação

- **Status:** proposta para decisão (nada implementado além do que está em "Já feito")
- **Data:** 2026-11-16
- **Origem:** feedback de uso — "Receber", "Receber sinal" e "Receber avulso" confundem o usuário.
- **Escopo:** cabeçalho do detalhe da OS (`OSHeader.vue`), card Pagamentos (`OSInstallmentsCard.vue`) e os endpoints de recebimento.
- **Evidência:** tudo na seção 1 foi lido no código. O que for hipótese está marcado como **[hipótese]**.

---

## 1. Situação atual (verificada no código)

### 1.1 Quatro formas de receber dinheiro numa OS

| Ação | Onde aparece | Quando aparece | Endpoint | O que faz de fato |
|---|---|---|---|---|
| **Receber** | Cabeçalho | OS `completed`, `payment_status = pending`, **sem plano** (`!installment_count`) | `POST /process-payment` | Cria o **plano de pagamento** (à vista ou parcelado). Concilia sinais já recebidos. Libera comissões. |
| **Receber sinal** | Cabeçalho | OS `open`, `in_progress` ou `waiting_for_part` | `POST /down-payment` | Registra adiantamento (`kind = down_payment`) antes de o total ser final. Dinheiro entra na hora. |
| **Receber avulso** | Cabeçalho | OS `completed` e `payment_status ≠ paid` | `POST /receive-extra-payment` | Registra um valor qualquer "por conta" (`kind = extra`), já quitado, sem casar com parcela. |
| **Pagar parcela / Receber restante** | Dentro de cada parcela, no card Pagamentos | Parcela não paga | `POST /installments/:id/pay` | Baixa total ou parcial de uma parcela do plano. |

Todos exigem a permissão `orders.pay`.

### 1.2 Por que confunde

1. **Três botões de "receber" no mesmo cabeçalho**, com nomes que não explicam a diferença ("Receber" vs "Receber avulso"). A diferença só faz sentido para quem conhece o modelo interno (plano × entrada × extra).
2. **O botão "Receber" some depois que o plano existe.** Logo após criar o plano, o único botão de receber que sobra no topo é o "avulso" — e o caminho normal passa a ser o botão dentro de cada parcela. O usuário não vê nenhuma relação entre os dois lugares.
3. **A palavra "sinal" só existe em OS não concluída**, e depois de concluída vira "adiantamento"/"Entrada" no card. O mesmo dinheiro tem dois nomes. (O banner azul "Adiantamento recebido: R$ …" foi removido do card Pagamentos em 2026-11-16, a pedido.)
4. **"Avulso" é jargão interno.** O próprio código o descreve como "o cliente paga um valor arbitrário por conta". Isso é "pagamento antecipado/por conta", não "avulso".
5. **O cabeçalho já está cheio.** Somam-se a eles Avançar status, Editar, Duplicar, PDF, Cancelar, Excluir, Histórico, Cancelar pagamento.

### 1.3 Risco funcional encontrado ao ler o código — **[hipótese, precisa de teste]**

- `process-payment` recusa criar plano se já existir **qualquer** linha que não seja `down_payment` (`409 "Esta ordem de serviço já tem um plano de pagamento registrado"`).
- `receive-extra-payment` cria uma linha `kind = extra` e está liberado em OS `completed` mesmo **sem plano**.
- Logo: numa OS concluída sem plano, se o usuário clicar em **"Receber avulso" antes de "Receber"**, o plano provavelmente deixa de poder ser criado. O próprio comentário do endpoint admite que uma linha `extra` "seria lida como plano já existente".
- O cabeçalho esconde "Receber" quando `installment_count` > 0; se esse campo contar a linha `extra`, o botão some. Se não contar, o botão aparece e o servidor devolve 409.
- **Ação:** reproduzir esse fluxo antes de decidir o desenho. Se confirmado, é defeito de negócio, independente da refatoração de UX. Não foi testado nesta análise.

### 1.4 Sinal e comissão — **impacto no fluxo do cliente** (observado em uso + leitura do código)

**Observação do usuário (2026-11-16):** ao receber o **sinal**, a comissão já é gerada. Como a OS ainda não está concluída, o total pode mudar depois, e a comissão gerada fica **desatualizada**.

**O que o código diz (verificado):**
- A regra de negócio documentada em `docs/service-orders/payment-flow-redesign.md` (§ comissão proporcional) é: a cada recebimento confirmado **ou revertido** (sinal, parcela, avulso), a comissão liberada é `round(comissão_total × valor_recebido / total_da_OS)` por funcionário. Ou seja, **o sinal conta como recebido para a comissão por desenho** (modo `proportional`; no modo `full`, a comissão inteira é liberada de uma vez, independente do quanto foi pago).
- `releaseServiceOrderCommissions` é chamado por: `process-payment`, `receive-extra-payment`, `installments/:id/pay`, exclusão de parcela, estorno de recebimento e `generate-commissions`.
- **O endpoint `down-payment.post.ts` NÃO chama essa função** — ele só grava o recebimento e recalcula o `payment_status`. Pela leitura do código, o sinal sozinho não deveria gerar comissão. **Isso diverge do que foi observado.** **[hipótese]**: a comissão pode estar sendo gerada por outro caminho (ex.: o total/percentual já calculado ao salvar a OS, outro recebimento no mesmo fluxo, ou a tela exibindo valor estimado). **Precisa ser reproduzido** (OS aberta → receber sinal → conferir `employee_financial_records` antes/depois) antes de qualquer decisão.
- Regras que tornam o problema real, independente de onde nasce a comissão:
  - Comissões já criadas **nunca são editadas nem apagadas**: o sistema só acrescenta um registro `pending` com a diferença. Se o recálculo exigir devolver algo já **pago**, vira apenas um **aviso para conciliação manual**.
  - Editar uma OS com comissão já liberada devolve `commissionsStale` e a tela mostra o aviso "comissões podem estar desatualizadas — Recalcular". Ou seja, a desatualização é conhecida e hoje depende de o usuário recalcular.
  - O sinal é aceito em OS `open`, `in_progress` e `waiting_for_part`, justamente quando **itens e total ainda podem mudar**.

**Cenário de risco (a validar):**
1. OS aberta, total R$ 1.000, comissão 10%. Cliente paga sinal de R$ 100.
2. Comissão proporcional gerada sobre o total vigente (R$ 10).
3. A OS é editada (total sobe para R$ 1.500). A comissão já gerada fica com base antiga; se alguém pagou a comissão, não dá para corrigir automaticamente.
4. Na conclusão, o `process-payment` reconcilia o sinal e libera comissão de novo; a divergência só some se alguém rodar o recálculo.

**Por que importa para esta refatoração:** juntar "sinal", "parcela" e "fora do plano" num botão único **não pode esconder** que cada um aciona comissão de forma diferente. Se o sinal gera comissão antes de o total ser final, o usuário precisa ser avisado no momento do recebimento, ou o sistema precisa adiar a comissão até a conclusão.

**Opções (decisão de negócio, não implementada):**
| Opção | Efeito |
|---|---|
| **S1. Sinal não gera comissão** | Comissão só nasce quando o total é final (conclusão) ou em recebimentos pós-conclusão. Elimina a desatualização na origem. |
| **S2. Manter, com aviso** | O modal de sinal informa "isto libera comissão proporcional; se o total mudar, será preciso recalcular". Reaproveita o aviso `commissionsStale`. |
| **S3. Manter e recalcular sozinho** | Editar OS com sinal recebido recalcula comissões **não pagas** automaticamente; as pagas continuam só com aviso. Mais código em área financeira. |

Recomendação preliminar: **S1** se o negócio aceita pagar comissão só depois de a OS concluir; senão **S2** como mínimo. Passar por `financial-auditor` antes de decidir.

### 1.5 Decisão do usuário: isso deve ser uma **configuração do sistema**, como a de comissões

**Pedido (2026-11-16):** o comportamento "o sinal gera comissão ou não" não deve ser fixo no código. Cada oficina escolhe, numa configuração da organização, do mesmo jeito que já existe a **Liberação de comissão**.

**Modelo existente a copiar (verificado no código):**
- Existe `organizations.commission_release_mode` com valores `proportional` | `full`, editado em **Configurações > Empresa** (`app/pages/app/settings/company.vue`, campo "Liberação de comissão", validado por `z.enum(['proportional', 'full'])`; salvo por `server/api/organizations/index.put.ts`).
- A OS **guarda uma cópia** (`service_orders.commission_release_mode`) no momento em que é criada (`index.post.ts`). Mudar a configuração depois **não altera OS antigas**.
- `process-payment.post.ts` (`syncOrderReleaseModeFromOrg`) realinha a cópia da OS com a configuração da organização **somente enquanto a OS ainda não tem nenhuma comissão liberada**. Depois que existe comissão liberada, o modo da OS fica travado.
- O modal de pagamento mostra o modo vigente (`COMMISSION_MODE_LABELS` em `PaymentModal.vue`).

**Proposta (a ser decidida, não implementada):** nova configuração da organização, ao lado da de liberação de comissão, por exemplo "Comissão sobre adiantamento (sinal)":

| Valor | Comportamento |
|---|---|
| `after_completion` (padrão sugerido: o mais seguro) | O sinal **não** gera comissão. Ela só nasce quando a OS conclui ou em recebimentos pós-conclusão (equivale à S1). |
| `on_receipt` | O sinal gera comissão proporcional ao recebido (comportamento descrito na seção 1.4). Com aviso no modal de sinal (S2). |

Regras a definir, seguindo o padrão do modo de liberação:
1. **Snapshot por OS:** a escolha é copiada para a OS na criação, para não mudar retroativamente o que já foi calculado.
2. **Quando pode mudar na OS:** só enquanto não houver comissão liberada, igual ao modo de liberação atual.
3. **Valor padrão para organizações existentes:** precisa de migração; o padrão deve reproduzir o comportamento de hoje até o usuário decidir. Como o comportamento real do sinal ainda não foi reproduzido (seção 1.4), **definir o padrão só depois do teste**.
4. **Interação com `commission_release_mode = 'full'`:** no modo `full` a comissão inteira já é liberada de uma vez; precisa ficar claro qual configuração vence quando houver sinal numa OS em modo `full`.
5. **Onde mostrar:** em Configurações > Empresa, junto da "Liberação de comissão", com o texto de ajuda no mesmo estilo; e no modal de sinal, uma linha informando o efeito para a OS em questão.
6. **Auditoria/histórico:** alteração da configuração deve ser registrada como a de liberação de comissão (verificar como `organizations/index.put.ts` registra hoje).

Observação sobre a tela enviada ("Configurações" da OS, com o toggle **Agendamento**): é uma configuração **por OS**, de outro tipo. A configuração proposta aqui é **da organização** (vale para todas as OS novas), não um toggle dentro da OS. Se o negócio quiser exceção por OS, isso é uma decisão separada.

---

## 2. Princípio de desenho proposto

> O usuário pensa em **"receber um pagamento"**. Quem decide se isso é sinal, parcela ou valor fora do plano é o **estado da OS**, não o usuário.

Consequências:
- **Um único ponto de entrada** para receber no cabeçalho.
- Os termos técnicos (`down_payment`, `extra`) não aparecem como botões; viram opções com texto de intenção.
- O que o sistema **não pode** oferecer num estado simplesmente não é listado (em vez de existir um botão que depois dá 409).

---

## 3. Proposta

### 3.1 Cabeçalho: um botão "Receber" que depende do estado

| Estado da OS | Clique em "Receber" | Opções extras (menu) |
|---|---|---|
| `open` / `in_progress` / `waiting_for_part` | Abre o fluxo de **adiantamento (sinal)** | — |
| `completed`, sem plano, `pending` | Abre **"Processar pagamento"** (à vista ou parcelado) | — |
| `completed`, com plano, parcelas em aberto | Abre "pagar próxima parcela" | "Escolher outra parcela" · "Receber valor fora do plano" |
| `completed`, `paid` / `cancelled` | Botão não aparece | — |

Implementação sugerida: `UButton` simples quando há uma única ação possível; `UDropdownMenu` (ou botão dividido) quando houver mais de uma.

### 3.2 Nomes (pt-BR) — proposta de vocabulário único

| Hoje | Proposto | Observação |
|---|---|---|
| Receber sinal / Adiantamento | **Adiantamento** em todo lugar | Mesmo termo no botão, no modal, no card e no histórico |
| Receber avulso | **Recebimento fora do plano** (ou "Pagamento por conta") | Decisão de negócio — ver seção 5 |
| Processar pagamento | **Receber pagamento** | Mantém a ação "montar o plano" |
| Pagar parcela / Receber restante | Manter | Já é claro dentro do card |

### 3.3 Card Pagamentos: segundo ponto de entrada (fase 2)

Botão **"+ Registrar recebimento"** no cabeçalho do card Pagamentos, abrindo o mesmo menu. É onde o usuário já olha as parcelas, e permite tirar o "avulso" do topo.

### 3.4 Restrições a preservar na refatoração

- Permissões: `orders.pay` para receber, `orders.cancel` para estornar. Sem a permissão o botão **não existe no DOM** (padrão atual de `canReceive`).
- Estados e regras vêm do servidor (409/400 acima); a UI só deixa de oferecer o que o servidor recusaria.
- Reconciliação de adiantamentos no `process-payment` e liberação de comissões não podem mudar de comportamento.
- Histórico da OS (`os-history/events`) mantém os mesmos eventos; só os textos de tela mudam.
- Os modais existentes (`DownPaymentModal`, `PaymentModal`, `ExtraPaymentModal`) podem ser reaproveitados; a mudança é de **quem abre quem**.

---

## 4. Opções avaliadas

| Opção | Descrição | Prós | Contras |
|---|---|---|---|
| **A. Manter e só renomear** | Trocar rótulos e tooltips | Custo mínimo | Continuam 3 botões; não resolve a confusão estrutural |
| **B. Um botão "Receber" contextual (recomendada)** | Seção 3.1 + vocabulário 3.2 | Resolve a confusão; o cabeçalho encolhe; sem mudança de backend | Exige testes dos 4 estados e atualizar E2E |
| **C. B + entrada no card Pagamentos** | Seção 3.3 | Melhor descoberta; cabeçalho ainda mais limpo | Maior superfície de mudança |
| **D. Unificar os 3 modais num wizard** | Um fluxo "Receber" com passos | Experiência mais coerente | Refatoração grande em área financeira; só justifica se B não bastar |

**Recomendação:** B agora; C como segunda etapa; D só se houver evidência de que B não resolve.

---

## 5. Decisões que precisam de dono (não inventar regra)

1. **O "avulso" deve continuar existindo?** Se sim, para qual caso real: pagamento adiantado por conta, acerto de diferença, outro?
2. **Pode haver "avulso" em OS concluída sem plano?** Hoje o código permite, e isso pode bloquear a criação do plano (seção 1.3). O mais seguro seria só permitir "fora do plano" quando já houver plano — decisão de negócio.
3. **Nome final** de "avulso" (seção 3.2).
4. **Como o recebimento fora do plano deve afetar a comissão** — o endpoint chama a liberação de comissões, mas a regra de negócio não foi auditada. Passar por `financial-auditor` antes de mexer.
4a. **O sinal deve gerar comissão antes da OS concluir?** (seção 1.4: S1, S2 ou S3). Primeiro reproduzir o que foi observado, pois o endpoint de sinal não chama a liberação de comissão.
4b. **A regra do sinal será uma configuração da organização?** (pedido do usuário; seção 1.5). Definir valores, padrão para organizações existentes, snapshot por OS e interação com o modo `full`.
4c. **Revisão de permissões da OS** (seção 8): decidir quem vê e faz o quê antes de refatorar os botões de recebimento.
5. **Quem aprova:** é fluxo financeiro; recomenda-se `product-owner` + validação de `business-analyst`.

---

## 6. Plano de trabalho sugerido

1. Reproduzir e classificar o risco da seção 1.3 **e** o de comissão gerada pelo sinal (seção 1.4), com teste manual ou E2E.
2. Decidir os itens da seção 5 (inclui configuração do sinal, seção 1.5, e matriz de permissões, seção 8).
2a. Se a configuração for aprovada: migration + campo em `organizations` e em `service_orders`, tela em Configurações > Empresa, `down-payment` respeitando a regra, testes. Seguir a skill `migration` (compatibilidade e rollback).
3. `ux-ui-designer` (`/design-plan`): layout do botão contextual e do menu, estados e acessibilidade.
4. Implementar B (somente front; `OSHeader.vue` + `detail/Modal.vue`). Backend só se a decisão 2 exigir bloqueio no servidor.
5. Testes: cobrir os quatro estados da tabela 3.1 e as permissões; revisar `tests/e2e/service-orders/` que referenciam "Receber avulso"/"Receber sinal".
6. `design-review` em 360, 768 e 1280 px.

## 7. Critérios de aceite da refatoração

- No cabeçalho existe **no máximo um** controle de recebimento.
- Em cada estado da tabela 3.1, a ação oferecida nunca resulta em 409 por regra de estado.
- O mesmo termo é usado para o adiantamento no botão, no modal, no card e no histórico.
- Usuário sem `orders.pay` não vê nenhuma ação de recebimento.
- Receber/estornar continua sem recarregar o modal inteiro (safety loading).
- Valores, comissões e histórico idênticos aos de hoje para os mesmos cenários, **salvo** o que for decidido na seção 1.4.
- Quem recebe sinal é informado do efeito sobre a comissão (ou o sinal não gera comissão, conforme a decisão S1/S2/S3).

---

## 8. Revisão de permissões da OS (levantamento + o que decidir)

**Pedido (2026-11-16):** revisar as permissões na OS para saber **o que exibir, para quem e com qual permissão**. Esta seção é o levantamento do estado atual; a matriz "desejada" precisa ser preenchida pelo negócio.

### 8.1 Estado atual (verificado no código)

Códigos usados na tela da OS (`app/pages/app/service-orders.vue`): `orders.read`, `orders.create`, `orders.update`, `orders.pay` (`canReceive`), `orders.delete`, `orders.cancel`, `orders.history`, `financial.delete` (`canDeleteInstallment`), `service_invoice.create` (NFS-e). Nos cards: `financial.update` (pagar comissão, `OSCommissionsCard.vue`) e `financial.delete` + `orders.update` (estornar e regerar comissão, `OSResponsiblesCard.vue`).

| Ação / elemento | Permissão no front | Permissão no servidor | Observação |
|---|---|---|---|
| Ver listagem | `orders.read` | (listagem) / `export-csv`: `orders.read` | — |
| **Ver detalhe da OS** (inclui custos, comissões, parcelas) | — | **nenhuma checagem de `orders.read`** em `GET /service-orders/:id` (só autenticação + organização) | **[V] lacuna provável.** Qualquer usuário autenticado da organização que conheça o id recebe o detalhe completo. Verificar se há middleware global antes de classificar. |
| Criar OS / duplicar | `orders.create` | `orders.create` (`index.post.ts`) | — |
| Editar OS, avançar status | `orders.update` | `orders.update` | Avançar status usa o mesmo endpoint de edição. |
| Receber (plano), sinal, avulso, pagar parcela | `orders.pay` (+ `orders.update` no front) | `orders.pay` | O front exige também `orders.update`; o servidor só `orders.pay`. Diferença a alinhar. |
| Editar parcela pendente | `orders.update` | `orders.update` | — |
| **Excluir parcela** | `financial.delete` | `financial.delete` | Reverte recebimentos ligados à parcela, mas não exige `orders.cancel`. |
| Cancelar pagamento / desfazer recebimento | `orders.cancel` | `orders.cancel` | — |
| Cancelar OS | `orders.cancel` | `orders.cancel` | — |
| Excluir OS | `orders.delete` | `orders.delete` | Só OS "limpa" (sem pagamento/parcela/comissão paga). |
| Histórico da OS | `orders.history` | (verificar nos endpoints de histórico) | Sem a permissão o botão e a chamada não existem. |
| Pagar comissão | `orders.update` + `financial.update` | pagamento de comissão (`financial`/reports) | — |
| Recalcular/regerar comissão | `orders.update` (+ `financial.delete` para estornar e regerar) | `orders.update` | — |
| Emitir NFS-e | `service_invoice.create` | (NFS-e) | — |
| Exportar PDF (listagem e detalhe) | **nenhuma** | — | Qualquer um que veja a OS exporta. Decidir se precisa de permissão própria. |

### 8.2 Pontos a decidir / riscos

1. **Detalhe sem checagem de `orders.read` no servidor** (tabela acima): confirmar e, se for lacuna, tratar como defeito de segurança (autorização), independente da refatoração de UX. Encaminhar ao `security-analyst`.
2. **Quem vê custo, lucro e comissão** dentro do detalhe: hoje o detalhe traz `total_cost_amount`, comissões e margem para quem abre a OS. Definir se perfis operacionais (ex.: mecânico, atendimento) devem ver esses valores ou só quem tem permissão financeira.
3. **`orders.pay` x `orders.update`:** receber dinheiro exige as duas no front e uma no servidor. Escolher uma regra única.
4. **Excluir parcela (`financial.delete`) reverte dinheiro** sem exigir `orders.cancel`, que é a permissão de estornar pagamento. Avaliar se deve exigir ambas.
5. **Exportar PDF** sem permissão específica.
6. **Botão de recebimento único (seção 3.1):** as opções do menu devem aparecer **apenas** conforme a permissão de cada ação (ex.: usuário com `orders.pay` mas sem `orders.update`).
7. **Aviso de comissão (seção 1.4/1.5):** quem não tem acesso a comissão não deve ver o aviso de efeito sobre comissão no modal de sinal.
8. **Visibilidade por papel (dono, admin, operador):** `orders.history` já usa bypass para dono/admin via `workshop.can()`. Confirmar que as demais permissões seguem o mesmo bypass e que o servidor aplica o mesmo critério.

### 8.3 Entregável sugerido

Uma **matriz papel × ação × elemento de tela** (o que aparece, o que fica oculto, o que fica desabilitado), preenchida pelo negócio com apoio do `business-analyst`, e usada como critério de aceite da refatoração da seção 3. Conferir contra o servidor (nunca só o front). Auditar com `security-analyst` (autorização e isolamento por organização).

---

## 9. Já feito nesta rodada (fora desta proposta)

- Cursor `pointer` global em botões; Histórico ao lado de "Cancelar pagamento"; botão Exportar PDF no detalhe da OS; recarga silenciosa do detalhe após pagamentos/comissões.
