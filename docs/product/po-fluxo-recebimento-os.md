# PO — Fluxo de recebimento na OS: decisão de produto

- **Papel:** Product Owner (somente documentação; nenhum código, teste ou schema alterado)
- **Data:** 2026-11-16
- **Status:** decisões do dono registradas em 2026-11-16 (seção 7). Nada implementado. Onde as seções 3 a 6 divergirem da seção 7, **vale a seção 7**.
- **Base:** [revisão de UX](os-acoes-de-recebimento-revisao-ux.md), [análise de negócio](analise-negocio-recebimentos-os.md), [pesquisa de mercado](pesquisa-mercado-recebimentos-os.md).
- **Convenção:** **[E]** evidência nos documentos ou no código. **[H]** hipótese. **[DONO]** decisão estritamente de negócio, com recomendação do PO. Quando digo "o analista" ou "o pesquisador", refiro-me aos documentos acima.
- **Verificação extra feita pelo PO (leitura):** `cancel.post.ts` já bloqueia o cancelamento da OS com pagamento registrado (409 "Cancel the payment first", linhas 61-100), inclusive com sinal. Ou seja, a pergunta "cancelar OS com sinal" já tem comportamento: bloquear até estornar. O que falta é a **UX desse caminho** e o destino do dinheiro.

---

## 1. Diagnóstico em uma frase

O problema não é só de rótulo. **O caminho certo (sinal, concluir, receber o restante) fica indisponível na tela**, porque o botão "Receber" depende de `payment_status === 'pending'`, e o sinal muda o status para `partial` [E analista 1.3, a confirmar com E2E OS-G-04]. Sobra "Receber avulso", que ao ser usado trava a criação do plano (KF-28). Logo, os três botões confundem porque, no estado em que o usuário mais precisa, só um deles existe e é o errado.

**Decisão de sequência:** corrigir o fluxo (P0) **antes** de redesenhar o botão. Um botão único herdaria os estados impossíveis.

---

## 2. Princípios de produto (valem para todas as decisões abaixo)

1. O usuário pensa em **"receber um pagamento"**. O sistema decide a forma (adiantamento, plano, parcela) pelo estado da OS.
2. **Um controle principal de recebimento por tela**, que só aparece quando há algo a receber. Variações ficam dentro do fluxo, não no cabeçalho. [F mercado: Odoo, Stripe]
3. **Recebido e Restante** sempre visíveis e iguais em todo lugar. [F mercado]
4. **Um nome por conceito.** "Sinal" e "Adiantamento" são o mesmo dinheiro: fica **Adiantamento**.
5. A UI só oferece o que o servidor aceita. A regra de estado vive no servidor; a tela deriva dela (saldo e existência de plano), não de `payment_status`.
6. Comissão só nasce quando o total é final (OS concluída). Dinheiro pode entrar antes; direito à comissão não.
7. Estorno é lançamento reverso e auditável, nunca "excluir para corrigir".

---

## 3. Fluxo recomendado por estado da OS

Definições: **saldo** = total da OS menos tudo recebido. **Plano** = parcelas criadas por "Receber pagamento". Botão principal sempre com o rótulo **"Receber pagamento"**; o que muda é o que ele abre.

| Estado | O que o usuário vê | O que faz | Vocabulário final (pt-BR) |
|---|---|---|---|
| **Orçamento** (`estimate`) | Nenhum controle de recebimento | Nada. Converte em OS primeiro | — |
| **Aberta / Em andamento** | Botão "Receber pagamento" (ou "Receber adiantamento", ver nota) e, no resumo, "Adiantamento recebido: R$ X / Total previsto: R$ Y" | Informa valor e forma. Dinheiro entra no caixa. **Não gera comissão** | "Receber adiantamento", "Adiantamento recebido", "Total previsto" |
| **Aguardando peça** | Igual a Em andamento | Igual. Caso típico de adiantamento para comprar peça | idem |
| **Concluída, sem recebimento, sem plano** | "Receber pagamento" | Abre o modal único: à vista ou parcelado. Cria o plano e libera comissão conforme o modo vigente | "Receber pagamento", "À vista", "Parcelado" |
| **Concluída, com adiantamento, saldo > 0, sem plano** (hoje inalcançável) | "Receber pagamento" e linha "Adiantamento recebido R$ X, Restante R$ Y" | Modal mostra "Restante a receber" já abatido o adiantamento; cria plano **só do restante** (reconcilia o adiantamento) | "Restante a receber" |
| **Concluída, com plano, parcelas em aberto** | Botão "Receber pagamento" (abre a **próxima parcela em aberto**, valor editável até o saldo da parcela). No card Pagamentos, cada parcela mantém "Pagar parcela" / "Receber restante" | Paga a próxima parcela ou escolhe outra no card. Pagamento menor que a parcela é parcial (parcela continua aberta) | "Receber pagamento", "Pagar parcela", "Receber restante" |
| **Concluída, paga** | Sem botão de recebimento. Selo "Paga" | Só consulta e, com permissão, estorna | "Paga" |
| **Cancelada** | Sem botão. Se havia adiantamento, nunca chega aqui sem estorno (ver 4.5) | — | "Cancelada" |

Nota sobre o rótulo em OS não concluída: recomendo manter o botão como **"Receber adiantamento"** enquanto a OS não está concluída, e **"Receber pagamento"** depois. Motivo: antes da conclusão o total pode mudar e o usuário precisa entender que não está "fechando a conta". É o único lugar onde o rótulo muda com o estado; o ponto de entrada continua um só. A palavra "sinal" sai da interface (permanece só no código e no histórico antigo, ver 5.2).

### 3.1 Tratamento do "avulso" / excedente

Decisão: **o botão "Receber avulso" deixa de existir como ação independente.** Seus casos reais ficam cobertos assim:

| Caso real | Como o usuário faz | Observação |
|---|---|---|
| Cliente paga antes de a OS concluir | Adiantamento | Já existe |
| Cliente quer pagar um valor que não casa com a parcela | **Pagamento parcial da parcela** ("Receber restante") ou valor menor no "Receber pagamento" | Já existe |
| Cliente quer pagar uma parcela diferente da próxima | Botão da parcela no card Pagamentos | Já existe |
| Cliente paga **mais** que o saldo | **Bloqueado** na tela e no servidor: o valor máximo é o saldo. Excesso é tratado fora do sistema (devolver troco) por ora | Fecha KF-27. Crédito do cliente fica como melhoria futura (E6), pois exige modelo novo |
| OS concluída sem plano e o usuário quer registrar entrada | "Receber pagamento" (cria o plano e reconcilia) | Fecha KF-28 pelo fluxo |

O endpoint `receive-extra-payment` pode permanecer por compatibilidade com OS antigas, mas **sem ponto de entrada novo na tela** e, no servidor, com o teto no saldo e a exigência de plano existente (ou tratado como adiantamento na reconciliação). Detalhe técnico fica com o Tech Lead; a regra de produto é: avulso nunca bloqueia o plano e nunca excede o saldo.

---

## 4. Decisões sobre as perguntas em aberto do analista

### 4.1 Comissão antes de `completed` (perguntas 1 e 2 do analista, itens 4a/4b do doc de UX)

**Decisão: comissão só é liberada (automática ou manualmente) com a OS `completed`.** A comissão estimada continua visível na OS; o registro financeiro só nasce na conclusão. Vale também para o modo `full`: `full` passa a significar "100% a partir da conclusão", nunca antes.

Justificativa:
- Convergência de três fontes: o código hoje não gera comissão no sinal [E]; CIGAM gera na conclusão e Fullbay sobre o faturado [F]; o risco real (comissão paga sobre base provisória, KF-38, KF-40) existe em qualquer caminho antes da conclusão, não só no sinal [E analista 2.3].
- Resolve a classe de problema com uma regra, em vez de uma chave por caminho.
- Preserva o comportamento real atual do sinal (não gera), então não muda nenhuma OS existente.

**[DONO]** Confirmar que nenhuma oficina precisa pagar comissão antes da conclusão. Recomendação: sim, confirmar; o ganho de segurança supera o raro caso contrário. Se aparecer demanda real (venda com entrada), tratar como feature futura (ver 5.1).

### 4.2 "Avulso": continua existindo? (pergunta 3)

**Decisão: não como botão nem como conceito visível.** Ver 3.1. Motivo: nenhum dos concorrentes pesquisados tem "recebimento avulso"; todos têm um ponto de entrada e tratam excesso como crédito. Os casos reais são cobertos por adiantamento e parcial de parcela. **[DONO]** apenas confirmar com 3 a 5 oficinas se existe caso real fora dos listados (validação na seção 9).

### 4.3 Sinal maior que o total final (pergunta 4)

**Decisão: aceitar o bloqueio atual (409) na conclusão, mas com mensagem útil e caminho na tela.** Quando o adiantamento recebido excede o total final (OS editada para menos), a tela mostra "Adiantamento maior que o total da OS em R$ X. Estorne ou ajuste o valor para concluir o recebimento" com atalho para estornar o adiantamento. Reembolso automatizado ou crédito fica fora do escopo agora.
**[DONO]** Se a oficina devolve o dinheiro ao cliente ou mantém crédito. Recomendação: devolução manual com estorno registrado, por ser o que o sistema já permite sem modelo novo.

### 4.4 Excedente em geral (parte da pergunta 3)

**Decisão:** teto no saldo (ver 3.1). Crédito do cliente (Stripe) é a solução de mercado, mas é modelo novo em área financeira: fica como épico futuro (E6), não bloqueia nada.

### 4.5 Cancelar OS com sinal recebido (pergunta 5)

**Decisão: manter o bloqueio atual [E: `cancel.post.ts`] e melhorar a UX.** Ao clicar em "Cancelar OS" com adiantamento ou pagamento, a tela explica: "Esta OS tem R$ X recebidos. Estorne o pagamento (registrando a devolução ao cliente) antes de cancelar", com botão "Estornar pagamento". Isso evita o erro cru 409.
**[DONO]** Se, ao cancelar, o adiantamento deve virar crédito do cliente (como o Alterdata oferece: vale ou devolução) em vez de devolução. Recomendação: devolução apenas agora; crédito junto do épico E6.

### 4.6 Permissões (pergunta 6, 7 e seção 8 do doc de UX)

Decisões, em ordem de severidade:

| # | Decisão | Natureza |
|---|---|---|
| 1 | O detalhe da OS (`GET /service-orders/:id`) exige `orders.read` no servidor | Defeito de segurança. **Não é decisão de negócio**; pode ir direto |
| 2 | Excluir parcela que reverte dinheiro exige também `orders.cancel` (segregação: quem não pode estornar não pode desfazer recebimento por outro caminho) | Recomendação do PO; confirmar com o dono |
| 3 | Receber exige **apenas `orders.pay`**, no front e no servidor. Remove a exigência de `orders.update` no front | Recomendação do PO: perfil de caixa só com `orders.pay` deve conseguir receber. **[DONO]** confirmar |
| 4 | Custo, margem e comissão no detalhe só para quem tem permissão financeira. A definição do conjunto exato é matriz papel x campo, feita com o analista | **[DONO]** define quem vê o quê. Recomendação: mecânico e atendimento não veem comissão de colegas nem margem |
| 5 | Exportar PDF sem permissão própria: **diferir**. Só tratar se o PDF expuser custo/margem; se não expõe, não é prioridade | Baixo risco; verificar conteúdo do PDF |
| 6 | O menu do "Receber pagamento" mostra apenas o que o usuário pode fazer; sem `orders.pay`, nada de recebimento existe no DOM (padrão atual) | Critério de aceite |
| 7 | O aviso de efeito sobre comissão (se existir) só aparece para quem vê comissão | Critério de aceite; hoje pode nem existir (ver 5.1) |

Padrão de papéis (atendimento, técnico, financeiro/dono) do pesquisador é **hipótese de mercado [H]**; usar como ponto de partida da matriz, não como fato.

---

## 5. Arbitragem das divergências entre analista e pesquisador

### 5.1 Configuração de comissão do sinal (`after_completion` | `on_receipt`)

- **Analista:** não criar agora; tratar a regra por estado (comissão só em `completed`); criar a flag só se houver demanda comercial.
- **Pesquisador:** padrão `after_completion` com trava e aviso; trata a configuração como direção natural.
- **Pedido original do usuário:** configuração da organização.

**Arbitragem: o analista está certo para a primeira entrega.** Razões: (1) hoje só existe um valor útil (`after_completion` já é o comportamento real), logo a flag nasceria sem alternativa; (2) uma flag só para o sinal deixa abertos recálculo manual, `full` e avulso; (3) o mercado (CIGAM, Fullbay) não oferece essa opção; (4) a trava por estado resolve a causa. O pesquisador acerta no padrão e no destino; o pedido do usuário é preservado como **épico futuro condicionado a demanda** (E7), reaproveitando o padrão snapshot por OS e backfill descrito em 1.5 do doc de UX.
**Aviso no modal de sinal:** como o sinal não gera comissão, **não exibir aviso de efeito sobre comissão** (seria informação falsa, conforme o analista). Exibir, no máximo, uma linha neutra: "O adiantamento não gera comissão; ela é liberada na conclusão da OS". **[H]** vale para quem vê comissão (ver 4.6 item 7).

### 5.2 Ordem: P0 do analista x botão contextual do pesquisador

- **Analista:** corrigir fluxo e regras primeiro.
- **Pesquisador:** botão contextual e vocabulário primeiro (baixo esforço, alto impacto).

**Arbitragem: P0 primeiro, mas com duas entregas de UX que cabem junto sem risco.** O botão contextual só entrega valor se o servidor e a condição de visibilidade (saldo sem plano) estiverem certos. Entretanto, **o vocabulário único e o "Recebido / Restante" visível** são só texto e exibição, não dependem do backend e reduzem a confusão imediatamente: entram na mesma release do P0, sem esperar o botão. O botão contextual (E3) vem logo depois, já sobre a condição corrigida (E1).

### 5.3 Base da comissão: recebido (atual) x faturado (mercado)

- **Pesquisador:** sugere considerar comissão sobre o faturado na conclusão (C1/C3).
- **Analista:** assume a regra vigente D2 (proporcional ao recebido).

**Arbitragem: manter a regra atual (proporcional ao recebido, com a trava de estado).** Motivo: mudar a base da comissão é política financeira da oficina, fora do escopo desta correção e fora do que o PO pode alterar. O modo `full` já cobre quem quer pagar sobre o faturado. **[DONO]** apenas registrar, como pergunta de pesquisa com oficinas, se o padrão deveria ser `full`. Recomendação do PO: não mexer agora.

### 5.4 Avulso como "sinônimo de adiantamento" (analista 4.2) x "crédito do cliente" (pesquisador)

**Arbitragem:** curto prazo, o analista (avulso nunca bloqueia plano, teto no saldo, tratado como adiantamento na reconciliação). Longo prazo, o pesquisador (crédito do cliente), como E6, sem prazo.

### 5.5 Estorno por lançamento reverso x exclusão de parcela

O pesquisador aponta como padrão; o código atual já reverte recebimentos (`service-order-receipt-reversal.ts`) e o histórico guarda eventos. **Decisão:** não abrir épico novo; garantir apenas, no E5, que excluir parcela com dinheiro exija `orders.cancel` e deixe rastro no histórico. Avaliação mais funda fica com `financial-auditor`.

---

## 6. Backlog priorizado

Legenda de revisão: **FA** = financial-auditor, **SA** = security-analyst, **UX** = ux-ui-designer. Dependências indicadas por "depende de". Esforço e datas: não estimados nem prometidos (sem autorização para comprometer datas).

### 6.1 Defeitos (P0 / P1): não são melhorias de UX

#### D1 (P0) — Receber o restante após adiantamento fica indisponível [KF novo a catalogar]
**História:** como atendente, após concluir uma OS que tem adiantamento, quero ver o botão de receber o restante, para criar o plano do saldo.
**Critérios de aceite:**
1. Dado OS `completed`, sem plano, com adiantamento menor que o total (`payment_status = partial`), o botão "Receber pagamento" aparece.
2. O modal mostra Total, Adiantamento recebido e **Restante a receber**; criar o plano gera parcelas somando o restante.
3. O adiantamento é reconciliado (não duplicado) e a comissão é liberada conforme o modo.
4. A visibilidade usa saldo e ausência de plano, não `payment_status`.
5. E2E OS-G-04 executado e verde (hoje ⬜ não executado).
**Antes de começar:** reproduzir (analista 1.3 está como inferência **[H]**). Se não reproduzir, rebaixar e documentar.
**Revisão:** FA (reconciliação e comissão). **Depende de:** nada.

#### D2 (P0) — Avulso antes do plano bloqueia a criação do plano (KF-28) e não tem teto (KF-27)
**História:** como usuário, quero que nenhum recebimento impeça de criar o plano e que nenhum recebimento ultrapasse o saldo.
**Critérios de aceite:**
1. Em OS `completed` sem plano, registrar recebimento "por conta" e depois "Receber pagamento" **cria o plano** do restante (sem 409).
2. Recebimento acima do saldo é recusado no servidor com mensagem clara.
3. Sem plano, o servidor não aceita `extra` fora do tratamento definido (reconciliação como adiantamento).
4. Testes `it.fails` ligados a KF-27/KF-28 passam a `it`.
5. **Pré-requisito:** consulta somente leitura que conte OS existentes em "recebido parcial, concluída, sem plano" (existe espaço em `docs/engineering/queries/`) e plano de tratamento dos dados antigos.
**Revisão:** FA. **Depende de:** nada; faz par com D1 (mesma release).

#### D3 (P0) — Detalhe da OS sem checagem de `orders.read`
**História:** como dono, quero que só quem pode ler OS veja custos, margem e comissões.
**Critérios de aceite:** `GET /service-orders/:id` retorna 403 sem `orders.read`; teste de permissão cobre o caso; isolamento por organização preservado.
**Revisão:** SA (obrigatória). **Depende de:** nada. Confirmar ausência de middleware global (analista 5).

#### D7 (P0) — Adiantamento que cobre o total antes da conclusão deixa a OS sem plano e sem comissão [anotado a pedido do dono em 2026-11-16; inferência por leitura, **não verificado no código**]
**Problema:** o adiantamento só é bloqueado quando passa do total, então um adiantamento igual ao total é aceito. Nesse caso o `payment_status` provavelmente vira `paid`, o botão "Receber" some e, ao concluir a OS, ninguém cria o plano. No modo `full` a comissão é liberada na criação do plano e nunca sai; no modo proporcional ela depende de recebimentos após a conclusão, e não haveria nenhum. O dinheiro entrou, mas a OS fica sem plano e sem comissão.
**Decisão do dono:** liberar a comissão ao concluir a OS. Se, ao concluir, o saldo já for zero, o sistema reconcilia sozinho: cria o plano à vista com a entrada já paga e libera a comissão. O usuário não precisa lembrar de nada.
**Critérios de aceite:**
- Concluir uma OS com saldo zero cria o plano à vista com a entrada (adiantamento) já paga, sem ação do usuário.
- A comissão é liberada nessa conclusão, conforme o modo da OS (`full`: integral; `proportional`: proporcional ao recebido, que aqui é 100%).
- Não duplica plano nem comissão se a conclusão for repetida ou revertida e refeita (idempotência).
- Histórico da OS registra a reconciliação automática.
- Valores e comissões idênticos aos do caminho manual para o mesmo cenário.
**Revisão:** FA (obrigatória: altera conclusão e liberação de comissão). **Depende de:** D4 (trava de comissão por estado). Confirmar o comportamento atual em `process-payment` e no fluxo de conclusão antes de implementar.
**Alternativa descartada:** manter o plano manual com botão "Finalizar recebimento". Mais um passo e fácil de esquecer.

#### D4 (P1) — Trava de estado da comissão
**História:** como dono, quero que comissão só seja liberada com a OS concluída, para não pagar sobre base provisória.
**Critérios de aceite:**
1. `generate-commissions` e qualquer liberação automática recusam OS não `completed` (409 com motivo).
2. `commission_release_mode = full` só libera a partir de `completed`.
3. Comissão estimada continua visível na OS aberta.
4. Comissões já liberadas em OS abertas **não** são alteradas automaticamente; comunicar a equipe.
**Revisão:** FA (obrigatória). **Depende de:** decisão do dono 4.1 **[DONO]**.

#### D5 (P1) — Comissão desatualizada ao editar OS com recebimento (KF-38)
**História:** como dono, quero que editar uma OS recalcule comissões ainda não pagas.
**Critérios de aceite:** ao editar total/itens com comissão pendente, pendentes são recalculadas; comissão paga nunca é alterada e gera aviso de conciliação; `commissionsStale` deixa de depender só do clique manual.
**Revisão:** FA (obrigatória). **Depende de:** D4.

#### D6 (P1) — Segregação de funções e alinhamento de permissões
**Critérios de aceite:** excluir parcela com dinheiro exige `orders.cancel` além de `financial.delete`; receber exige apenas `orders.pay` em front e servidor (decisão 4.6 item 3); testes cobrem perfil só `orders.pay`.
**Revisão:** SA e FA. **Depende de:** confirmação do dono (4.6).

### 6.2 Melhorias de UX (P2)

#### E1 — Vocabulário único e "Recebido / Restante" (entra com D1/D2)
**História:** como usuário, quero ler sempre os mesmos termos e o mesmo saldo.
**Critérios de aceite:**
1. "Adiantamento" substitui "sinal" no botão, modal, card, tooltip, histórico novo e testes E2E.
2. A OS mostra "Recebido", "Restante" e "Total" com a mesma conta em cabeçalho, card Pagamentos e card da lista.
3. "Receber avulso" não aparece mais; "Processar pagamento" vira "Receber pagamento".
4. Eventos antigos do histórico mantêm o texto original (sem reescrever histórico).
**Revisão:** UX (copy). **Depende de:** nada (só texto e exibição).

#### E2 — Mensagens de bloqueio com caminho (cancelar OS com recebimento; adiantamento maior que o total)
**Critérios de aceite:** em vez do 409 cru, a tela explica o motivo e oferece o atalho de estorno (4.3 e 4.5); nenhuma ação é executada sem confirmação; estorno exige `orders.cancel`.
**Revisão:** UX; FA (fluxo de devolução). **Depende de:** D2.

#### E3 — Botão "Receber pagamento" contextual (Opção B)
**História:** como usuário, quero um único controle de recebimento no cabeçalho.
**Critérios de aceite:**
1. No cabeçalho existe no máximo um controle de recebimento.
2. Em cada estado da seção 3, a ação oferecida nunca resulta em 409 por regra de estado.
3. Sem `orders.pay`, nenhuma ação de recebimento existe no DOM.
4. Safety loading mantido; valores, comissões e histórico idênticos aos de hoje para os mesmos cenários.
5. Testado em 360, 768 e 1280 px; E2E atualizados (referências a "Receber avulso/sinal").
**Revisão:** UX (`/design-plan`, `design-review`). **Depende de:** D1, D2, E1.

#### E4 — Ponto de entrada no card Pagamentos (Opção C)
**Critério:** botão "Registrar recebimento" no card abre o mesmo fluxo de E3. **Depende de:** E3. **Prioridade:** P3; só se a medição de E3 mostrar baixa descoberta.

#### E5 — Revisão de visibilidade de custo, margem e comissão (matriz papel x campo)
**Critérios de aceite:** matriz aprovada pelo dono; servidor omite os campos para quem não tem permissão; UI esconde o que o servidor não envia. **Revisão:** SA e UX. **Depende de:** D3; **[DONO]** define a matriz.

### 6.3 Condicionais e futuros (sem compromisso)

- **E6 — Crédito do cliente** para excedente e adiantamento de OS cancelada (modelo novo). FA obrigatória. Só após D1/D2 e com demanda confirmada.
- **E7 — Configuração "comissão sobre adiantamento"** (`after_completion` | `on_receipt`). Só se oficinas reais pedirem pagar comissão na entrada. Segue o padrão snapshot/backfill de 1.5. Depende de D4 e D5. FA e skill `migration`.
- **E8 — Permissão de exportação de PDF**, se o PDF expuser custo/margem.
- **Opção D (wizard unificado):** não planejar; só se E3 não resolver.

### 6.4 Sequência sugerida (sem datas)

1. **Release 1 (defeitos + texto):** D3, D1, D2, E1. Levantamento de dados antigos antes de D2.
2. **Release 2 (regra de comissão):** D4, D5, D6.
3. **Release 3 (UX):** E2, E3, depois E4 e E5.
4. Futuro: E6, E7, E8.

---

## 7. Decisões do dono (2026-11-16)

| # | Tema | Decisão do dono | Efeito no backlog |
|---|---|---|---|
| 1 | Comissão e modo `full` | **No modo `full`, a comissão é liberada quando o plano de pagamento é criado** (o plano só existe com a OS `completed`, então a trava de estado se mantém). Nenhum recebimento anterior libera comissão. | D4: trava por estado; no `full` o gatilho é a criação do plano. `generate-commissions` também respeita a trava. |
| 2 | "Receber avulso" | **Extinguir como botão e limitar ao saldo.** Vira adiantamento/pagamento com teto no saldo restante, sem bloquear a criação do plano. | D2 (KF-27/KF-28) |
| 3 | Excedente e cancelamento com adiantamento | **Bloquear e orientar o estorno.** Devolução ao cliente é manual. Crédito do cliente (E6) fica para depois. | E2 |
| 4 | Permissões | **Criar permissões próprias**: `orders.receive` (receber), `orders.reverse_payment` (estornar), `orders.delete_installment` (excluir parcela) e `orders.view_financials` (ver custo, margem e comissão). | D6, E5 (ver abaixo) |
| 5 | Migração das permissões | **Conceder automaticamente** a quem já tem a permissão equivalente (`orders.pay`→`orders.receive`; `orders.cancel`→`orders.reverse_payment`; `financial.delete`→`orders.delete_installment`), sem mudar o acesso de ninguém na virada. | Migration de dados com rollback (skill `migration`) |
| 6 | Base da comissão (`proportional`) | **Continua proporcional ao recebido**, só após a conclusão. O adiantamento reconciliado na conclusão conta. | Sem mudança de regra |
| 7 | Configuração "comissão sobre adiantamento" | **Não criar agora** (E7 só com demanda real). | — |
| 8 | OS antigas "parcial, concluída, sem plano" | **Não tratar.** A regra nova vale só para as próximas OS; as antigas permanecem como estão. | Remove o levantamento read-only exigido em D2 |

### Pontos que o dono ainda precisa fechar (surgidos das decisões acima)
- **Nomes e escopo exatos das 4 permissões novas.** A decisão 4 não diz se `orders.delete_installment` e `orders.reverse_payment` se somam (excluir parcela com dinheiro exigir também estorno) ou se uma substitui a outra. Recomendação do PO: excluir parcela **com dinheiro recebido** exige as duas.
- **`orders.view_financials` esconde o quê?** Recomendação: custo, margem/lucro e comissões no detalhe e nas respostas da API; sem ela, esses campos não saem do servidor (nunca só ocultar no front).
- **Perfis padrão** que recebem `orders.view_financials` na virada (a decisão 5 cobre as três primeiras; esta é nova e não tem permissão equivalente hoje). Recomendação: dono/admin e quem já tem `financial.read`, se existir.
- **Revisão obrigatória:** `security-analyst` nas permissões (D3, D6, E5) e `financial-auditor` em D1, D2, D4, D5, E2.

### Histórico: pendências originais e recomendação do PO

| # | Decisão | Recomendação do PO | Motivo |
|---|---|---|---|
| 1 | Comissão só com OS concluída, inclusive no modo `full` | Sim | Evita pagar sobre base provisória; fonte de KF-38/KF-40 |
| 2 | Extinguir o "avulso" como ação visível; teto no saldo | Sim | Fecha KF-27/KF-28; mercado não tem equivalente |
| 3 | Excedente: crédito do cliente (futuro) ou devolução manual (agora) | Devolução manual agora | Sem modelo novo em área financeira |
| 4 | Adiantamento maior que o total: bloquear com atalho de estorno | Sim | O sistema já bloqueia; falta a saída na tela |
| 5 | Cancelar OS com adiantamento: manter bloqueio e orientar estorno | Sim | Já implementado; só melhora a UX |
| 6 | Receber exige só `orders.pay`; excluir parcela exige também `orders.cancel` | Sim | Perfil de caixa e segregação de funções |
| 7 | Quem vê custo, margem e comissão | Só perfil financeiro e dono | Evita exposição a colegas; matriz precisa do dono |
| 8 | Criar a configuração "comissão sobre adiantamento" agora? | Não | Só um valor útil hoje; condicionar a demanda real |
| 9 | Manter base da comissão proporcional ao recebido | Sim, por ora | Política financeira, fora deste escopo |
| 10 | Tratamento das OS antigas em "parcial, concluída, sem plano" | Levantar antes; tratar caso a caso | Evita corromper dados |

---

## 8. Riscos

| Risco | Mitigação |
|---|---|
| D1 é inferência do analista, não reproduzida | Reproduzir (OS-G-04) antes de implementar; se falso, ajustar escopo |
| Alterar `process-payment` afeta OS já com avulso sem plano | Consulta read-only de contagem; plano de migração dos dados; FA revisa; seguir regra de trocar `it.fails` por `it` |
| Trava de comissão muda a expectativa de quem já vê comissão em OS aberta | Comunicar antes; não alterar comissões já liberadas |
| Mensagem "adiantamento não gera comissão" conflitar com a observação do usuário (comissão vista) | Resolver a origem (analista 2.2, perguntas 9): pode ser estimativa da OS; esclarecer na tela que é "estimada" |
| Bloqueio de excedente frustra oficina que recebe "por conta" a mais | Validar com oficinas (seção 9); E6 como evolução |
| Refatorar o botão antes dos defeitos herda estados impossíveis | Sequência 6.4 |
| Permissões: reduzir `orders.update` do recebimento pode abrir acesso a perfis que hoje não recebem | SA revisa; teste por perfil |
| Mudança de vocabulário quebra E2E e treinamento | Atualizar testes na mesma entrega; nota de release |

---

## 9. Métricas de sucesso

Métricas são hipóteses de medição; precisam de instrumentação ou consulta que **[H]** ainda não existe.

| Métrica | Alvo sugerido (a validar) | Como medir |
|---|---|---|
| OS concluídas "recebido parcial sem plano" | Zero novas após D1/D2 | Consulta read-only recorrente |
| Erros 409 de recebimento por regra de estado | Zero por estado oferecido na UI | Logs do servidor |
| Chamados/feedback sobre "qual botão usar" | Queda qualitativa após E1/E3 | Registro de suporte |
| Tempo para receber o restante após conclusão | Menos cliques que hoje (contar na validação) | Teste de uso cronometrado |
| Comissão desatualizada (`commissionsStale`) | Redução após D4/D5 | Contagem de avisos e de "Recalcular" |
| Acessos negados corretamente (`orders.read`) | 100% dos perfis sem permissão recebem 403 | Teste automatizado |

---

## 10. O que validar com oficinas reais (3 a 5)

1. Quando a comissão é paga: na conclusão, no recebimento, ou antes (venda com entrada)? Alguma oficina paga comissão sobre sinal?
2. Existe o caso "cliente paga valor que não casa com nenhuma parcela"? Como é feito hoje?
3. O cliente costuma pagar a mais que o total? O que a oficina faz com o excesso (troco, crédito)?
4. Quando o cliente cancela após dar sinal: devolve tudo, retém parte, vira crédito?
5. Quem na oficina recebe dinheiro (caixa, atendente, dono)? Quem pode estornar? Quem pode ver custo e comissão?
6. Teste de uso: pedir para executar "sinal, concluir, receber restante" e observar onde trava; repetir com o vocabulário novo.
7. A comissão que o usuário viu ao receber sinal era um registro financeiro ou o valor estimado da OS? Clicou em "Recalcular"? (pergunta 9 do analista; define se há defeito adicional ou só texto confuso)

---

## 11. Não verificado / limites

- Nenhum fluxo foi executado; D1 e a origem da comissão observada seguem como hipótese.
- Lacunas de mercado (Gestão Fácil, Ofi, Autoforce, Mecanizou; comissão em Shopmonkey/Tekmetric) não têm fonte primária; as recomendações de comissão usam CIGAM e Fullbay como evidência parcial.
- Revisão de `financial-auditor` e `security-analyst` ainda não realizada; as decisões financeiras e de permissão acima são recomendações sujeitas a essas revisões e à aprovação do dono.
- O PO não aprova decisões de negócio nem compromete datas.
