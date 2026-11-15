# Comissões: priorização do backlog com foco na reclamação em produção

- Data: 2026-11-13
- Autor: product-owner (proposta de priorização; nada aprovado por stakeholder)
- Entradas: `docs/financial/audits/comissoes/auditoria-comissoes-consolidada.md` (seção 9 prevalece sobre seções 2 e 3), `01` a `05`, `docs/data-integrity/audits/comissoes-integridade*.md`, `docs/reviews/code/comissoes-bugs*.md`.
- Escopo: este documento não altera código, testes, schema nem dados. Não compromete datas de entrega.

Legenda de evidência: **[V]** verificado em código e/ou snapshot de produção (somente leitura); **[H]** hipótese não comprovada; **[I]** inconclusivo.
Identificadores (BR, FC, DI, CR, PB, PF, PD, PC, KF) são os dos relatórios originais, preservados.

Decisões: revisão ponto a ponto em andamento com o decisor (Daniel Soares). Cada ponto decidido recebe a marca **[DECIDIDO AAAA-MM-DD]** no próprio item, e o texto original é ajustado para refletir a decisão. Teste e código só são criados para pontos decididos.

---

## 1. Resumo executivo

Os dados explicam a reclamação "as comissões não estão dando certo" por quatro causas, em ordem de peso:

1. **Valor que o cliente não consegue conferir.** O relatório filtra pela data de entrada da OS, com período padrão no mês corrente [V, CR-07]. Comissões pagas ou geradas no mês não aparecem na visão padrão. O cliente recalcula para "conferir" (111 recálculos) e isso gera divergência nova [V, PB-02].
2. **Pagamento duplicado ou refeito.** Comissão paga foi apagada fisicamente e paga de novo: R$ 3.337,74 em agosto e novembro, sendo R$ 1.640,85 em 06 e 12/11 (funcionário do cadastro principal) [V, PD-01]. A exclusão física ainda está disponível e foi usada em novembro.
3. **Comissão paga sem recebimento.** Modo `full` libera e paga comissão sem caixa. Em 17 OS sem nenhum recebimento já foram pagos R$ 4.247,35 [V, PB-07]. Desde 10/09, 60% das OS novas entraram em `full` [V, 9.9].
4. **Cadastro duplicado de funcionário** (vindo da migração de 19/08). O motor calcula a mesma comissão para os dois cadastros. São 162 comissões pagas (R$ 39.974,00) no cadastro duplicado [V, 9.8]. Esta é a origem de boa parte dos recálculos e da confusão do relatório.

**Correções de maior retorno com menor esforço (P0 de código):** exclusão de registro pago com estorno automático e motivo (decidido, esforço M); pagamento com update condicional a `status='pending'`; lote que não ignora erro de lançamento.

**Correções que o cliente percebe (P0 de produto):** clareza do período no relatório; confirmação com diff antes de recalcular.

**Decisões urgentes (sem elas o dano continua):** modo `full`, regra das OS anteriores ao cutover, cadastro duplicado, recuperação dos pagamentos em duplicidade.

**Mudanças em relação ao consolidado:**
- Pagamento parcial (T1 / BR-04 / FC-01 / DI-04 / KF-24) deixa de ser P0. Não existe parcela `partial` em produção [V, PB-04, PF-10]. Continua como decisão P2 (latente).
- "Perda de R$ 7.130,99 em 10/09" (PB-01) não é perda do cliente. Foi limpeza de cadastro duplicado, e 20 de 21 valores reapareceram em outro registro. Resta R$ 23,40 sem destino [V, 9.8].
- "A comissão não nasce" (doc 05, versão inicial) foi corrigida: o problema é visibilidade e duplicidade, não geração [V, 05 revisão].
- H-01 (exclusão de despesa pelo Financeiro deixa comissão "paga") não ocorre: 0 casos [V, DI integridade-producao].

---

## 2. Critério de priorização

| Prioridade | Quando se aplica |
|---|---|
| **P0** | Dano financeiro em curso, ou causa direta da reclamação que o cliente vê hoje. Inclui decisões de negócio urgentes. |
| **P1** | Risco confirmado (código ou dado) sem dano recorrente comprovado, ou correção de alto valor para o cliente, a fazer no próximo ciclo. |
| **P2** | Sem ocorrência em produção, risco latente, ou depende de decisão não urgente. |

Fatores: impacto no cliente em produção; risco financeiro e de integridade; esforço (S = pequeno, M = médio, L = grande; estimativa qualitativa, não prazo).

---

## 3. Priorização dos achados

### 3.1 P0

| ID (origem) | Achado | Evidência | Impacto no cliente | Risco fin./integridade | Esforço | Status |
|---|---|---|---|---|---|---|
| **P0-1** (PD-01, DI-08, CR-03, FC-09, BR-02) | `DELETE /api/reports/commissions/:id` apaga comissão paga, sem estorno de despesa, extrato ou saldo | [V] código; [V] prod: 16 despesas órfãs (R$ 4.301,11; 14 com extrato); 14 repagas (R$ 3.337,74) | Pagamento em dobro; sem trilha | Alto, em curso (nov/2026) | M (era S: estorno exige transação) | **[DECIDIDO 2026-11-14]** Estorno automático com motivo obrigatório (ver US-01). Pendências abaixo da US-01 |
| **P0-2** (CR-02, DI-03, FC-07, DI-02) | Pagamento individual e em lote faz check-then-act: update sem `.eq('status','pending')` e sem checar linhas afetadas | [V] código (`pay.post.ts:48,143-155`; `pay-commissions-bulk.post.ts:103,178-183`). [I] prod: 14 registros com 2 despesas em 23/02 (R$ 2.555,29), sem extrato; causa histórica não identificada (PF-01 ressalva) | Duplo clique pode pagar duas vezes | Alto (débito duplo possível) | S | **[DECIDIDO 2026-11-14]** Update condicional no código, sem migration. Reserva antes de movimentar dinheiro (ver US-02). RPC/transação completa fica para o P1-4 |
| **P0-3** (CR-01, DI-11) | Lote ignora erro de insert de lançamento e extrato e de update de saldo; marca como paga mesmo assim | [V] código (`pay-commissions-bulk.post.ts` ~118-165). [V] prod: 0 divergências (PC-08), não ocorre hoje | Comissão "paga" sem lançamento | Alto se ocorrer | S | **[DECIDIDO 2026-11-14]** Falha isola o item, desfaz sem sobrescrever saldo, falha crítica reportada (ver US-03) |
| **P0-4** (PB-07, BR-05, PF-04 relacionado) | Modo `full` libera 100% sem recebimento; ativação irreversível | [V] prod: 17 OS sem recebimento com R$ 5.953,30 liberados e R$ 4.247,35 pagos. 18 OS não quitadas com R$ 4.702,35 pagos (14 em lote de 06/11). 458 OS em `full` (34%); 154 de 256 OS novas desde 10/09 (60%) | Dinheiro ao funcionário antes do caixa | Alto, em curso | Nenhum (decidido manter) | **[DECIDIDO 2026-11-14]** Manter `full` sem mudança. Sem trava nem aviso no pagamento (US-04 descartada). Risco aceito; D-07 e D-16 seguem com o financeiro |
| **P0-5** (CR-07, PC-05, PF-05) | Relatório filtra por entrada da OS; período padrão = mês corrente. Comissão paga no mês de OS antiga "some" | [V] `commissions.get.ts:102-105`; `useReportDateRange.ts:8-17`. [H, consistente com o caso de recálculo em nov/2026] causa da queixa "não consta" | Cliente não confere; principal fonte visível da queixa | Médio (leva a recálculos) | S-M | **[DECIDIDO 2026-11-14]** Seletor "Filtrar por" (entrada da OS, geração, pagamento); padrão continua entrada da OS (ver US-05) |
| **P0-6** (BR-07, PF-03, PB-06) | Regras e atribuições atuais recalculam OS antigas. Atribuição sem vigência | [V] prod: 669 de 2.580 pares divergem do gravado (+R$ 65.277,39 / -R$ 25.493,97). [I] PB-06 (ordem de grandeza não confiável) | Qualquer "Recalcular" ou novo recebimento nessas OS gera delta; pagos não são estornados | Alto (latente) | M | **[DECIDIDO 2026-11-14]** Recalcular com diff, confirmação e motivo registrado no histórico; pago aparece desabilitado (ver US-06). Pendências abaixo da US-06 |
| **P0-7** (9.8; PB-02, PB-10) | Cadastros duplicados da migração ("X 2") com atribuição própria. Motor calcula para os dois | [V] prod: 162 pagas no duplicado (R$ 39.974,00); 94 OS com registros nos dois cadastros; 28 comissões sem regra no cadastro principal (R$ 12.757,07) | Pagamento "dividido" entre duas pessoas no relatório; origem dos recálculos | Médio/alto | Nenhum (adiado) | **[ADIADO 2026-11-14]** Ignorar por enquanto. Cadastro duplicado foi criado indevidamente por usuário, não é defeito do sistema. Sem mudança de código nem de dado (US-07 e D-10 adiadas) |

### 3.2 P1

| ID (origem) | Achado | Evidência | Impacto | Esforço | Observação |
|---|---|---|---|---|---|
| **P1-1** (FC-05, BR-06, DI-05, PF-02, FC-06) | Editar OS já liberada não reconcilia pendentes. `status` e `total_amount` vêm do cliente | [V] código. [V] prod: 68 pares editados após liberação; R$ 1.272,54 pagos a mais; OS4947 ainda pendente (R$ 84,30 vs R$ 100,50) | Pago a maior; OS diverge do relatório | M | **[DECIDIDO 2026-11-14]** Avisar e exigir recálculo; servidor recalcula `status` e `total_amount` (ver US-10). Dados históricos (D-05, D-06) pendentes |
| **P1-2** (BR-03, FC-08, DI-09, KF-40) | Cancelar ou excluir OS apaga comissão paga e estorna saldo. Contradiz `payment.delete` (409) | [V] código (`cancel.post.ts:120-157`; `[id].delete.ts:66-103`). [V] prod: 0 ocorrências | Saldo superavaliado se ocorrer | S | **[DECIDIDO 2026-11-14]** Bloquear com 409 (ver US-11). O usuário estorna a comissão pelo P0-1 e depois cancela a OS |
| **P1-3** (BR-08 / KF-36, DI-11, DI-02) | Recálculo manual apaga pendentes sem confirmação e sem transação | [V] código (`service-order-commissions.ts:388-403, 525-533`). [V] prod: 111 recálculos. Incidente 10/09 reinterpretado (PB-01) | Confiança no valor; comissão some se o insert falhar | M | **[DECIDIDO 2026-11-14]** Diff, confirmação e motivo vêm do P0-6. Proteção contra falha: inserir os novos pendentes antes e remover os antigos depois (ver US-09) |
| **P1-4** (DI-01, CR-15, DI-12, DI-07) | Geração e liberação sem transação, lock ou UNIQUE. Leitura de existentes ignora `deleted_at` | [V] código. [V] prod: 1 duplicata pendente/paga (OS29, R$ 81,22, 1 segundo de diferença) | Duplicidade sob concorrência | L | **[ADIADO 2026-11-14]** UNIQUE e RPC não entram agora. Risco mitigado por P0-2 e P1-3 e aceito como conhecido (1 duplicata em produção, D-04). Exige aprovação de schema quando for retomado |
| **P1-5** (9.7, PD-05, integridade) | `audit_logs` (desde 09/11) não registra escritas de OS, parcela ou comissão | [V] prod: 35 escritas, todas `/api/users/*` | Sem trilha para saber quem apagou | M-L (era S-M: cobre OS, parcela e comissão) | **[DECIDIDO 2026-11-14]** `audit_logs` passa a registrar escritas de comissão, OS e parcela (ver US-08). Pré-requisito para investigar incidentes |
| **P1-6** (CR-06, CR-08, FC-11, PC-04, PF-05) | Relatório soma bônus soft-deletado no gráfico; totais sem arredondamento | [V] prod: gráfico R$ 249.199,01 contra KPI R$ 248.699,01 (diferença de R$ 500,00) | Gráfico não bate com o total | S | **[DECIDIDO 2026-11-14]** Corrigir (ver US-12) |
| **P1-7** (CR-13, PC-06) | Filtro "Sem pagamento" nunca casa (`no_payment_method` contra `no_payment`). Faltam opções boleto e cheque | [V] prod: 203 OS sem forma invisíveis no filtro; 48 boleto e 64 cheque sem opção | Filtro devolve vazio | S | **[DECIDIDO 2026-11-14]** Corrigir e adicionar boleto e cheque (ver US-12) |
| **P1-8** (CR-14, PC-03) | Detalhe mostra o cálculo do primeiro item | [V] prod: 1.919 comissões em OS multi-item (82,6%; R$ 230.351,53) | Cliente não consegue conferir o valor | M | **[A VERIFICAR 2026-11-15]** Possivelmente já atendido: o endpoint do detalhe (`reports/commissions/[id].get.ts`) monta a lista de todos os itens da OS e marca o atual (`isCurrentRecord`), com o primeiro item só como reserva; a tela (`CommissionsDetailSlideover.vue:528`) percorre a lista. Falta verificar com OS de vários itens se o item marcado e a soma batem. Sem implementação até a verificação |
| **P1-9** (CR-11, PC-02) | Data de pagamento em UTC: após 21h BRT vira o dia seguinte | [V] prod: 186 pagamentos (R$ 17.225,33) com data deslocada | Caixa e competência deslocados | M (era S: exige migration de tipo de coluna) | **[DECIDIDO 2026-11-15, DIREÇÃO, sujeita a análise de impacto e aprovação de schema]** Converter `payment_date` de `date` para `timestamptz` e exibir no fuso do navegador; histórico não é corrigido (D-11). Ver US-14 |
| **P1-10** (CR-09, CR-10) | Lote mostra "sucesso" mesmo com falhas. Exclusão em lote não trata falha parcial | [V] código. Não mensurável em dados | Usuário acredita que pagou | S | **[DECIDIDO 2026-11-15]** Modal de resultado com resumo e tabela de falhas (ver US-15) |
| **P1-11** (CR-12, BR-14) | Pagamento individual usa a primeira conta ativa, sem escolha | [V] código (`pay.post.ts:62-75`). [I] prod: 25 transações sem conta (R$ 2.479,77) | Débito em conta não prevista | S | **[DECIDIDO 2026-11-15]** Conta obrigatória no envio, com conta sugerida e confirmação do usuário (ver US-16) |
| **P1-12** (DI-15) | Lote aceita qualquer `record_type` | [V] código (`pay-commissions-bulk.post.ts:95`). [V] prod: 3 registros salary, sem pagamento indevido | Adiantamento ou salário pago como comissão | S | **[DECIDIDO 2026-11-15]** Lote aceita comissão e bônus; demais tipos ficam não elegíveis (ver US-17) |
| **P1-13** (BR-08, BR-09; PB-03, PB-05) | Itens ou funcionários sem regra geram zero sem aviso | [V] prod: 80 de 697 pares com itens sem regra (R$ 177.330,02 em itens). 40 OS de funcionários desligados sem comissão (R$ 36.232 recebidos) [H] | Comissão menor que o esperado, sem explicação | Nenhum (decidido manter) | **[DECIDIDO 2026-11-15]** Manter zero silencioso (Q8) e não gerar comissão sem regra para desligados (Q9). US-18 descartada |

### 3.3 P2

| ID (origem) | Achado | Evidência | Observação |
|---|---|---|---|
| P2-1 (FC-01, BR-04, DI-04, KF-24, PF-10) | Recebimento parcial não libera comissão | [V] código. [V] prod: 0 parcelas `partial` | **[ADIADO 2026-11-15]** Registrado em `docs/engineering/pending.md` (FIN-4) para revisão do fluxo dos padrões de comissão, após a análise de mercado do responsável. Sem código agora |
| P2-2 (FC-02, FC-03, CR-04, PF-11) | Override: regras divergentes e precedência | [V] código. [V] prod: 0 OS com override | **[DECIDIDO 2026-11-15]** A regra do override **vence** a regra específica do plano. Intenção: permitir comissão fora do normal, por exemplo serviço extra. O comportamento atual do código não foi verificado nesta revisão; conferir a precedência antes de implementar e cobrir com teste |
| P2-3 (CR-05, DI-06, FC-10, PB-09, KF-25/26) | Pendente de funcionário removido da OS não é recolhido | [V] código; testes `it.fails` abertos. [V] prod: 0 casos | **[DECIDIDO 2026-11-15]** Corrigir agora (antes sugeria esperar o P1-4, que foi adiado). Recolher os pendentes do funcionário removido da OS; os `it.fails` KF-25/26 passam a testes normais após a correção. Pagos nunca são alterados |
| P2-4 (BR-07, BR-10, CR-16, PB-11) | Atribuição sem vigência; conflito validado só na atribuição; `effectiveFrom` sem validação | [V] código. [V] prod: sem conflito; 31 atribuições em 2 datas | **[DECIDIDO 2026-11-15]** (reverte o "adiado" anterior) O cálculo usa o plano que o funcionário tinha na **data de entrada da OS**, na geração, na liberação e no recálculo. Sem plano atribuído nessa data: comissão zero, registrada no diff do modal (P0-6). As versões das regras do plano já têm início por mês (`effective_from`, `employee-commission-engine.ts:91-101`), e o motor usa a versão válida na data da OS. A **atribuição** do plano ao funcionário (`employee_commission_plan_assignments`) não tem data (só `active`). A validação de conflito de categoria ao atribuir só considera o **mês atual** (`assignments.post.ts:64`). Revisado em 2026-11-15: a vigência por data nas versões já existe; ver pendência abaixo da tabela |
| P2-5 (BR-11, BR-12, PB-13) | `fixed_amount` mudou de semântica; base de rateio; taxa de 0,01% em 2 funcionários | **[DECIDIDO 2026-11-15]** Valor fixo é "por unidade vendida"; a taxa de 0,01% de 2 funcionários é intencional; desconto e imposto continuam rateados por funcionário (Q13, Q14). Devolução de item sem regra até aparecer o caso. Sem ação |
| P2-6 (FC-04, FC-13, FC-14, DI-13, PF-06, PF-14) | Arredondamento por `toFixed` e tolerâncias de centavo | [V] código. [V] prod: R$ 0,50 de impacto | **[DECIDIDO 2026-11-15]** Informativo, sem ação |
| P2-7 (DI-12) | Log de ajustes manuais com lost update | [V] código. [I] prod | **[ADIADO 2026-11-15]** Junto do P1-4, que foi adiado |
| P2-8 (DI-14) | Writes sem `organization_id` (defesa em profundidade) | [V] código. Sem exploração confirmada | **[DECIDIDO 2026-11-15]** Tratar quando os endpoints forem tocados pelo P0-1, P0-2 e P0-3, em vez de esperar o P1-4 (adiado). Não é P0 pela evidência, mas é requisito de isolamento; cobrir com teste de isolamento por organização |
| P2-9 (PB-10; 9.8) | Comissões sem regra gravada: 1.903 legadas (R$ 202.342,28); 28 do cadastro principal (R$ 12.757,07) | [V] prod | **[A VERIFICAR 2026-11-15]** Rastreabilidade (Q16). Conferir se as comissões do motor novo já gravam a regra usada (campos de snapshot, migração 054); só se não gravarem voltamos a decidir. Sem preenchimento retroativo (Q8). Os 28 do cadastro principal ficam sem ação, pois o Q8 manteve o zero silencioso |
| P2-10 (BR-17, CR-17) | Validação de entrada em endpoints de plano; docs desatualizados | [V] código | **[DECIDIDO 2026-11-15]** Higiene, sem prazo |
| P2-11 (CR-17 hipótese) | Paginação `fetchAllOrganizationRows` sem ordem única | [H] código. Relatório reproduziu 2.323 linhas, sem omissão | **[A VERIFICAR 2026-11-15]** Hipótese: verificar se a ordem da paginação é estável |
| P2-12 (PF-05 competência) | 1.140 comissões pagas (R$ 121.221,25) em mês diferente da entrada da OS | [V] prod | **[DECIDIDO 2026-11-15]** O seletor "Filtrar por" do P0-5 basta. Sem modelo de competência e sem correção (D-12 informativo) |
| P2-13 (PD-08) | 5 colunas legadas em `employees` ainda existem em produção; migration 099 não aplicada | [V] prod (snapshot). Motor não as lê | **[DECIDIDO 2026-11-15]** Encaminhar ao `tech-lead` e ao `software-architect`. Não aplicar nada sem aprovação. O decisor observou que esses campos legados podem causar confusão nas telas de comissão |
| P2-14 (PD-07, PF-15) | Saldo bancário x extrato: quebras de encadeamento em 5 contas | [V] prod. Causa não isolada | **[DECIDIDO 2026-11-15]** Fora de comissões. Encaminhar ao financeiro |

Complemento do P2-4 **[DECIDIDO 2026-11-15]**:
- Ao criar a regra/atribuição de comissão, o usuário **seleciona o período de início**.
- Deve haver **validação de conflito**: não pode haver duas regras cobrindo o mesmo período para o mesmo funcionário. Hoje o conflito só é validado na atribuição (BR-10, CR-16) e o `effectiveFrom` não é validado (P2-4).
- Uma mudança de plano com data de início vale só para OS cuja data de entrada é igual ou posterior a ela. OS anteriores continuam no plano antigo, mesmo recalculadas.

Revisão **2026-11-15** (após conferência no código, a pedido do decisor): o decisor indicou que a escolha do período de início já existe ao criar a regra do plano. Confirmado para as **versões das regras** (`effective_from`, por mês). Não existe para a **atribuição ao funcionário**. O decisor também observou que campos legados em `employees` (P2-13) podem ter causado confusão. A afirmação anterior de que as 31 atribuições existentes levariam OS antigas a comissão zero só valeria se a data de criação da atribuição virasse o início da vigência; com atribuições "válidas desde sempre" não há mudança para o histórico.

Pendência do P2-4 (a decidir no desenho): (1) se a vigência por data da **atribuição** é necessária ou se as versões de regra já bastam; (2) a validação de conflito de categoria deve considerar o período da OS e o `effectiveFrom` informado, não só o mês atual; (3) o que o `effectiveFrom` informado pode aceitar (mês, passado, futuro); (4) efeito sobre D-15 (669 pares divergentes) e sobre OS já com comissão paga, que não são alteradas; (5) qualquer migration na tabela de atribuições precisa de aprovação de schema.

---

## 4. User stories e critérios de aceitação (P0 e P1)

Os itens marcados como "condicionada a" só entram em desenvolvimento após a decisão indicada na seção 6.

### P0

**US-01 (P0-1). Excluir registro pago com estorno automático e motivo.** **[DECIDIDO 2026-11-14]** (substitui a proposta original de bloquear a exclusão)
Como gestor financeiro, quero excluir um registro já pago informando o motivo, e que despesa, extrato e saldo sejam estornados na mesma operação, para não deixar órfãos e ter trilha de auditoria.
- Vale para todo registro pago (`record_type`: comissão, bônus, adiantamento, salário), não só comissão.
- O `DELETE` de registro `paid` exige motivo. Sem motivo, retorna erro de validação (400) e não altera nada.
- Com motivo, na mesma operação: reverte a despesa, o extrato e o saldo, e faz soft delete do registro (`deleted_at`) guardando motivo, ator e data em colunas do próprio registro. Sem novo status.
- Falha em qualquer etapa do estorno não deixa o registro excluído nem o saldo alterado pela metade.
- A ação "Excluir" continua disponível na tela para registro pago, pedindo o motivo.
- Permissão: a mesma da exclusão atual, sem permissão nova.
- Restrição: as colunas de motivo, ator e data exigem migration de schema. **Não criar sem aprovação explícita.**
- Impacto em testes: o teste OSH-125 (`f1-handlers-outside-os.test.ts:148`) caracteriza o comportamento atual (exclui paga e retorna 200) e muda junto desta correção.

Complemento **[DECIDIDO 2026-11-14]**:
- Extrato: o estorno mantém a linha original e cria uma linha de estorno com valor inverso, restaurando o saldo. Não apaga a linha original.
- Lote: a exclusão em lote de registros pagos usa um único motivo para todos os itens selecionados.
- Registro pago sem despesa vinculada (órfã, ver D-02): faz o soft delete com motivo, sem estornar saldo, e registra que não havia despesa. Não tenta localizar a despesa por outro critério.

**US-02 (P0-2). Pagamento idempotente.** **[DECIDIDO 2026-11-14]**
Como gestor, quero que duplo clique ou duas abas não paguem a mesma comissão duas vezes.
- Dois `POST /pay` simultâneos no mesmo registro geram exatamente 1 despesa, 1 extrato e 1 débito de saldo.
- Mecanismo: update condicional no código (`.eq('status','pending')`, conferindo que 1 linha foi afetada), sem migration. Transação/RPC completa não entra aqui e fica para o P1-4.
- Ordem obrigatória: a reserva do registro (pending para paid) acontece **antes** de criar despesa, debitar saldo e gravar extrato. Hoje o update de status é o último passo (`pay.post.ts:146`, depois de 94, 117 e 125), então um update condicional posto ali não evitaria o débito da chamada perdedora. Se a movimentação falhar depois da reserva, a reserva é revertida.
- Rollback: não restaurar o saldo por valor absoluto (`previousBalance`, `pay.post.ts:191` e `pay-commissions-bulk.post.ts:209`), pois sobrescreve o débito de uma chamada concorrente. Reverter pelo valor movido.
- Pagamento individual: a chamada que perde a corrida recebe **409 Conflito** ("já paga"). Hoje o segundo pagamento sequencial retorna 400; testes que esperam 400 (C38 e `f1-handlers-outside-os.test.ts:119`) são atualizados na mesma PR.
- Lote: o item que perde a corrida entra na lista de **falhas com motivo "já paga"**. Só é marcado como pago o item cujo update afetou 1 registro com `status='pending'`.

**US-03 (P0-3). Lote sem falha silenciosa.** **[DECIDIDO 2026-11-14]**
Como gestor, quero que falha em qualquer etapa do pagamento em lote interrompa aquele item, para não haver débito sem lançamento.
- Erro no insert de lançamento, no extrato ou no update de saldo: o item não vira `paid`, o saldo não fica alterado e a resposta lista o item como falha.
- Escopo da falha: só o item com erro falha. Os demais itens do lote continuam, e a resposta separa pagos e falhas. Não aborta o lote inteiro.
- Desfazer: no item que falhou no meio, desfaz os passos já feitos revertendo o saldo pelo valor movido (não por valor absoluto), consistente com a US-02. O item permanece pendente.
- Se o próprio desfazer falhar: o item é reportado como **falha crítica** com alerta de possível inconsistência para o financeiro conferir, e o servidor grava log com o id do registro. Sem nova tentativa automática.
- Teste com falha simulada em cada etapa, incluindo falha no desfazer.

**US-04 (P0-4). Aviso ao pagar comissão de OS não quitada.** **[DESCARTADA 2026-11-14]** Decisão: manter o modo `full` sem mudança, sem trava nem confirmação extra. Texto original mantido apenas como registro; não implementar.
Como gestor, quero saber que estou pagando comissão antes do recebimento, para decidir de forma consciente.
- Pagamento de comissão cuja OS não está quitada exige confirmação que mostra recebido e valor da comissão.
- A ativação do modo `full` segue a regra aprovada em Q1.

**US-05 (P0-5). Comissão encontrável no período certo.** **[DECIDIDO 2026-11-14]**
Como cliente, quero encontrar cada comissão no mês em que foi gerada ou paga, para conferir sem recalcular.
- O filtro de período ganha um seletor "Filtrar por" com três opções: entrada da OS, geração e pagamento.
- O padrão continua sendo a **entrada da OS** (comportamento atual de quem não mexe no filtro).
- A tela mostra qual data o filtro usa, e a coluna exibida corresponde a essa data.
- Caso de referência: comissão de OS de outubro, paga em novembro, aparece com filtro de pagamento de novembro.
- Pendentes: com o filtro "Pagamento", comissões pendentes (sem data de pagamento) **continuam aparecendo**, pois já existe o filtro de status da comissão para separar pendentes de pagas.

**US-06 (P0-6). Recalcular com diff, confirmação e motivo.** **[DECIDIDO 2026-11-14]**
Como gestor, quero ver o impacto antes de recalcular uma OS anterior ao cutover e registrar o motivo, para o histórico ajudar a identificar problemas depois.
- "Recalcular" abre um modal que mostra, por funcionário, valor atual, novo valor e registros que serão removidos, e exige confirmação.
- O modal pede o **motivo** do recálculo (campo obrigatório).
- Registros já pagos aparecem **desabilitados** no modal, com a indicação de que não serão recalculados porque já estão pagos.
- Nenhum registro `paid` é alterado.
- O recálculo e o motivo ficam registrados no **histórico da OS**, mapeando quem recalculou, quando e por quê.
- No recálculo "sozinho" (ação direta, fora do modal), se o registro está pago, o botão aparece **desabilitado com tooltip** explicando o motivo.
- OS anterior ao cutover exibe aviso.

Complemento **[DECIDIDO 2026-11-14]**:
- Escopo: o modal com diff e motivo vale para **todo recálculo de qualquer OS**, não só as anteriores ao cutover. O aviso adicional aparece apenas nas OS anteriores ao cutover.
- Recálculo "sozinho": é a ação por funcionário/comissão (uma linha específica). Fica desabilitada com tooltip quando aquela linha está paga.
- OS com pagos e pendentes: recalcula só os pendentes. Os pagos aparecem desabilitados no modal e ficam intactos.

- Correção de comissão paga lançada errada: **excluir com estorno (P0-1, com motivo) e regerar**. Não cria funcionalidade nova de ajuste. Ponto de atenção levantado pelo decisor: as datas do registro regerado podem afetar os relatórios (ver pendência abaixo).
- Histórico: o recálculo grava um evento no histórico existente da OS, seguindo o padrão de eventos atual (como `commission.release_mode_changed`), com ator, data, motivo e resumo do antes e depois por funcionário. Sem tabela nova.

- Datas do registro regerado **[DECIDIDO 2026-11-14]**: o **usuário informa a data** no momento de regerar a comissão, para definir em qual período dos relatórios o novo registro cai. A data informada vale para a **data de referência** (`reference_date`) do registro regerado. O campo tem ícone com tooltip explicando o que ele afeta. `created_at` não é alterável (trilha de auditoria).
- Limite da data informada: **posterior à data da OS e no máximo 3 meses após a OS**. Fora desse intervalo, a regeração é rejeitada com erro de validação.

Pendência do P0-6 (a definir no desenho): se a data da OS em si é aceita (limite inclusivo ou exclusivo) e o valor inicial exibido no campo (sugestão: a data de entrada da OS, que é o comportamento atual de geração). Não assumido.

**US-07 (P0-7). Um funcionário, um cadastro.** **[ADIADA 2026-11-14]** Decisão: ignorar por enquanto; o cadastro duplicado é responsabilidade de quem o criou indevidamente. Texto original mantido como registro; não implementar.
Como gestor, quero que cada pessoa apareça uma única vez no relatório, sem perder o histórico pago.
- Após aprovação, as comissões do cadastro duplicado aparecem sob o cadastro válido, com referência ao original.
- Totais por funcionário antes e depois da mudança são iguais, e nenhum registro pago é apagado.

### P1

**US-08 (P1-5). Trilha de auditoria.** **[DECIDIDO 2026-11-14]** Escritas de OS, parcela e comissão gravam ator, data, ação e valores antes e depois. Teste: criar, editar e excluir comissão gera entrada. Escopo completo (comissão, OS e parcela), não só comissão. Observação: toca muitos endpoints; sugere-se um ponto único de gravação reaproveitável. Complementa, sem substituir, o motivo em colunas (P0-1) e o evento no histórico da OS (P0-6).

**US-09 (P1-3, P1-4). Recalcular e liberar sem perda.** **[P1-3 DECIDIDO 2026-11-14; P1-4 ADIADO 2026-11-14: sem UNIQUE/RPC agora, duas liberações simultâneas continuam um risco conhecido]** Falha em qualquer etapa mantém os pendentes anteriores. Mecanismo do P1-3: inserir os novos pendentes primeiro e remover os antigos só depois do insert bem-sucedido, sem migration. Risco a cobrir em teste: se a remoção dos antigos falhar depois do insert, ficam pendentes duplicados temporários; o resultado deve ser reportado como falha e não deixar a OS sem comissão. Duas liberações simultâneas geram um único delta. Teste com falha de insert e teste concorrente. UNIQUE exige aprovação de schema.

**US-10 (P1-1). Editar OS liberada.** **[DECIDIDO 2026-11-14]**
- Ao editar uma OS com comissão já liberada, o sistema **avisa** que as comissões podem estar desatualizadas e **exige o recálculo** pelo modal de diff e motivo do P0-6. Nada é recalculado automaticamente e a edição não é bloqueada.
- `status` e `total_amount` são recalculados no servidor, não aceitos do cliente. Enviar `status=cancelled` pelo endpoint de edição da OS é rejeitado.
- **Notificação [DECIDIDO 2026-11-14]:** quando uma OS é editada depois de a comissão ter sido gerada, o sistema envia uma notificação ao administrador e às pessoas com a role do financeiro. Motivo: quem edita a OS pode não ter permissão sobre o financeiro nem sobre geração de comissões, e a divergência passaria despercebida.
- Dados históricos (D-05, D-06) **[DECIDIDO 2026-11-14]:** documentados para análise caso a caso pelo financeiro, provavelmente só dos **últimos 3 meses**. Sem correção em massa.

- Canal **[DECIDIDO 2026-11-14]:** notificação dentro do sistema, reaproveitando a tabela de notificações existente (`notifications`), com link para a OS. Sem e-mail.
- Destinatários **[DECIDIDO 2026-11-14]:** o administrador da organização e todos os usuários com a permissão de pagar comissão (definido por permissão, não por role fixa).

Pendência do P1-1 (a definir no desenho): texto da notificação e a chave exata da permissão que define o destinatário.

**US-11 (P1-2). Cancelar ou excluir OS com comissão paga.** **[DECIDIDO 2026-11-14]** Retorna 409, como `payment.delete`. Teste de API. Para prosseguir, o usuário primeiro estorna a comissão paga pelo fluxo do P0-1 (com motivo) e depois cancela ou exclui a OS. Não há estorno automático no cancelamento.

**US-12 (P1-6, P1-7). Relatório coerente.** **[DECIDIDO 2026-11-14]** Soma do gráfico igual ao total do KPI; bônus excluído fora. "Sem pagamento" encontra as OS sem forma de pagamento; boleto e cheque aparecem como opção.

**US-13 (P1-8). Detalhe com o item certo.** **[A VERIFICAR 2026-11-15, ver P1-8]** Em OS com 3 itens, o detalhe mostra o item que originou a comissão, ou indica explicitamente a soma dos itens.

**US-14 (P1-9). Data no dia local.** **[DECIDIDO 2026-11-15, direção; sujeita a análise de impacto e aprovação de schema]** Pagamento às 21h30 BRT tem `payment_date` do dia BRT. Teste com fuso.
- Decisão: **alterar a coluna existente** `payment_date` de `date` para `timestamptz`, sem criar coluna nova, gravando o instante do pagamento e exibindo no fuso do navegador do cliente. Motivo: a coluna atual só guarda o dia, então a hora não existe para converter na exibição; o deslocamento ocorre na gravação (UTC).
- Migração de dados: registros antigos recebem **12h de Brasília** (dia preservado em qualquer fuso do Brasil). O dia já gravado, inclusive os 186 deslocados, é mantido como está.
- Histórico (D-11): **não corrigir** os 186 pagamentos com data deslocada (R$ 17.225,33); ficam documentados como conhecidos.
- Cuidados a tratar antes de implementar (análise de impacto): (1) a coluna está na tabela `employee_financial_records`, usada também por bônus, adiantamento e salário (`record_type`); (2) filtros e relatórios que comparam `payment_date` com datas `YYYY-MM-DD` mudam de comportamento e podem deslocar o limite do dia (relatório de comissões, exportação, relatório do funcionário, histórico da OS); (3) relatório agrupa por dia: precisa de um fuso de referência definido (do cliente ou da organização) para totais não variarem por quem consulta; (4) a despesa e o extrato vinculados usam `due_date` e datas do tipo `date`, então é preciso definir qual dia gravam a partir do instante.
- Exige migration de tipo de coluna em produção: **não criar sem aprovação explícita** e backup.

**US-15 (P1-10). Feedback do lote.** **[DECIDIDO 2026-11-15]** Ex.: 5 selecionados, 3 falham: mostra 2 pagos e 3 falhas.
- Ao fim do lote (pagamento e exclusão em lote), abre um **modal com o resumo do que foi pago** e, **abaixo, uma tabela com os itens que falharam** e o motivo de cada um (por exemplo "já paga").
- Falha crítica de desfazer (P0-3) aparece destacada na tabela como possível inconsistência para o financeiro conferir.
- Pendência de desenho: se os itens com falha continuam selecionados na lista após fechar o modal (a proposta original dizia que sim). Não decidido.

**US-16 (P1-11). Conta obrigatória.** **[DECIDIDO 2026-11-15]** Pagamento individual sem conta escolhida retorna erro de validação; a UI exige a seleção.
- A tela já abre com uma **conta sugerida** e o usuário **confirma ou troca** antes de pagar (menos cliques). A conta sempre vai explícita no envio; o servidor não escolhe mais a "primeira conta ativa".
- Pendência de desenho: qual conta é sugerida (padrão da organização, a mais usada ou a primeira ativa). Não decidido.

**US-17 (P1-12). Lote paga comissão e bônus.** **[DECIDIDO 2026-11-15]** O lote aceita `record_type` de comissão e de **bônus**. Registros de outros tipos (adiantamento, salário) são ignorados e listados como não elegíveis na resposta e no modal de resultado (US-15). Substitui o texto original "só comissão".
- Pendência de verificação antes de implementar: confirmar que o bônus segue no lote as mesmas regras de pagamento, extrato, saldo e idempotência (P0-2, P0-3) que a comissão. Não verificado.

**US-18 (P1-13). Alerta de regra ausente.** **[DESCARTADA 2026-11-15]** Decisão: manter o zero silencioso; não implementar. Texto original mantido apenas como registro. OS com item ou responsável sem regra mostra aviso com o item e o responsável. Nenhum valor é alterado automaticamente.

---

## 5. Correções de dados em produção (separadas do código)

Todas são **propostas. Nada foi executado.** Cada uma exige decisão do responsável indicado e, antes de qualquer alteração, backup e conferência com o financeiro.

| ID | Registros | Valor | Situação verificada | Correção proposta | Decisão / dono |
|---|---|---|---|---|---|
| D-01 | Pagamentos em duplicidade de agosto (OS4739, 4757, 4795, 4819, 4838) e novembro (OS5209, OS5235) | R$ 3.337,74 (Ago R$ 1.696,89; Nov R$ 1.640,85) | [V] PD-01, validado em 9.10 | Desconto na próxima folha ou estorno, caso a caso | Q3, Q4. Financeiro |
| D-02 | 16 despesas órfãs de comissão (vínculo nulo) | R$ 4.301,11 (14 com extrato; R$ 963,37 sem registro correspondente) | [V] PD-01, PF-08 | Vincular ou estornar, após análise de D-01 | Financeiro |
| D-03 | 14 registros com 2 despesas ativas, 23/02/2026 (OS4007, 4009, 4050, 4060, 4062, 4069, 4070, 4082, 4088, 4092, 4098, 4105, 4112 e outras) | R$ 2.555,29 de despesa a mais | [V] PD-02 (sem extrato). Pagamento real em dobro [I] | Soft delete da despesa não referenciada, após conferência | Financeiro |
| D-04 | OS29: pendente duplicado do pago | R$ 81,22 | [V] PD-03 | Soft delete do pendente, após conferência | Financeiro + dono do código |
| D-05 | OS4947: pendente com valor acima da OS | R$ 84,30 devido contra R$ 100,50 pago (diferença) | [V] PF-02 | Ajustar o pendente sem estorno | Q7 |
| D-06 | 68 pares editados após liberação (pago a maior) | R$ 1.272,54 | [V] PF-02 | Recuperação ou aceite | Q7. Financeiro |
| D-07 | OS sem recebimento com comissão paga (17 OS, R$ 4.247,35; 18 OS não quitadas, R$ 4.702,35) | Ver texto | [V] PB-07, 9.10 (definições diferentes, ambas corretas) | Aceitar como adiantamento, recuperar ou documentar | Q1. Financeiro |
| D-08 | OS5235: parcela pendente de R$ 6.000,00 apagada, sem parcela ativa. OS5225: parcela de R$ 710,00 apagada e relançada como paga | R$ 6.000,00 e R$ 710,00 | [V] 05 §4 | Confirmar com o cliente se o recebível é relançado e se os R$ 710 foram recebidos em 21/10 | Q17. Cliente |
| D-09 | 425 comissões pagas sem extrato bancário (set/2025 a mar/2026) | R$ 47.207,79 (439 despesas, R$ 49.763,08, com D-03) | [V] PD-06, validado em 9.10 | Financeiro confirma se o saldo real reflete esses pagamentos. Não ajustar saldo sem isso | Financeiro |
| D-10 **[ADIADO 2026-11-14]** | Cadastros duplicados "X 2" e "Y 2" (migração) | 162 comissões pagas, R$ 39.974,00; 28 comissões sem regra, R$ 12.757,07 | [V] 9.8, 5.3 | Unir ou realocar após decisão. Preservar histórico pago | Q5. Dono de cadastro + financeiro |
| D-11 **[DECIDIDO 2026-11-15: não corrigir]** | 186 pagamentos com `payment_date` no dia seguinte (após 21h BRT) | R$ 17.225,33 | [V] PC-02 | Não corrigir o histórico; documentado como conhecido | Q10 |
| D-12 **[DECIDIDO 2026-11-15: informativo, sem correção]** | 11 registros com `reference_date` em mês diferente da entrada da OS | R$ 1.480,97 | [V] PC-05 | Sem correção; o seletor "Filtrar por" (P0-5) cobre a visualização | Q6 |
| D-13 | 22 OS com comissão acima da OS; 4 OS acima (OS5255, 5246, 5242, 5120) | R$ 242,98; R$ 15,44; OS4985 com R$ 23,40 sem destino | [V] PD-04, 5.2, 9.8 | Ajuste por OS após Q7 | Q7 |
| D-14 | 135 registros pós-migração sem plano | R$ 10.864,10 | [V] PB-10. Origem [H] | Investigar origem antes de qualquer alteração | Tech-lead |
| D-15 | 669 pares em OS anteriores ao cutover, com valor diferente das regras atuais | +R$ 65.277,39 / -R$ 25.493,97 | [V] PF-03 | **Não recalcular em massa.** Decidir a regra primeiro | Q2 |
| D-16 | Pendentes em estoque (336) | R$ 42.676,39 (313 em OS quitadas e `full`) | [V] PB-12 | Pagar ou não, conforme decisão de Q1 | Q1. Financeiro |
| D-17 | 40 OS de funcionários desligados sem comissão | R$ 36.232 recebidos [H] | [H] PB-03 | Apurar se é devido. Não gerar sem regra | Q9 |
| D-18 | Pendente de funcionário excluído | R$ 35,00 | [V] PB-12 | Apurar e tratar caso a caso | Financeiro |
| D-19 | 25 transações de pagamento sem conta bancária | R$ 2.479,77 | [V] PC-11 | Histórico. Sem ação prevista | Informativo |
| D-20 | 128 comissões pagas a funcionários desligados | R$ 10.692,76 | [V] integridade-producao | Histórico legítimo. Sem ação | Informativo |
| D-21 | 1.903 comissões legadas sem regra ou snapshot | R$ 202.342,28 | [V] PB-10 | Não preencher retroativamente sem regra aprovada | Q8 |

---

## 6. Decisões de stakeholder (perguntas abertas)

Decisões tomadas até aqui estão marcadas **[DECIDIDO]**, **[ADIADO]** ou **[A VERIFICAR]** na própria linha. Sem marca, a pergunta continua aberta (Q4, Q10 em parte, Q11 a Q17). O PO não define regra de negócio. Urgentes: Q1 a Q5 e Q17.

| # | Pergunta | Bloqueia | Dono |
|---|---|---|---|
| Q1 | **[DECIDIDO 2026-11-14: manter `full` sem mudança, sem trava no pagamento. O destino dos pendentes de OS não quitadas (D-07, D-16) não foi decidido e segue com o financeiro]** **Modo `full`:** manter, restringir (quem ativa, exigência de quitação para pagar) ou descontinuar? Pagar comissão antes do recebimento é permitido? Qual é o destino dos pendentes de OS não quitadas? | P0-4, D-07, D-16 | Diretoria / financeiro |
| Q2 | **[DECIDIDO 2026-11-14: recalcular com diff, confirmação e motivo no histórico; pago desabilitado. D-15 segue sem recalcular em massa]** **OS anteriores ao cutover:** "Recalcular" deve manter o valor gravado (congelar) ou recalcular com as regras atuais? Quem decide por OS? | P0-6, D-15 | Diretoria / financeiro |
| Q3 | **[DECIDIDO 2026-11-14 para o P0-1: estorno automático com motivo, soft delete, mesma permissão; D-01 segue com Q4]** **Comissão paga:** pode ser estornada? Por qual meio (compensação na próxima folha, estorno com lançamento)? Quais estados existem (cancelada, estornada)? Quem aprova? | P0-1, D-01 | Financeiro |
| Q4 | **Recuperação dos pagamentos em duplicidade** (D-01, D-03): desconto, estorno ou aceitar a perda? | D-01 a D-03 | Financeiro |
| Q5 | **[ADIADO 2026-11-14: ignorar por enquanto, sem unir nem inativar cadastros; D-10 sem ação]** **Cadastro duplicado:** qual cadastro é o válido? Pode unir ou inativar o duplicado e realocar comissões? Quem autoriza? | P0-7, D-10 | Dono do cadastro de funcionários |
| Q6 | **[DECIDIDO 2026-11-14: seletor entre entrada da OS, geração e pagamento; padrão entrada da OS. D-12 (correção de `reference_date`) e P2-12 seguem sem decisão]** **Relatório:** qual data define o período (entrada da OS, geração ou pagamento)? Qual é o padrão? Qual é a visão que o cliente usa para conferir? | P0-5, P2-12, D-12 | Produto com o cliente |
| Q7 | **[DECIDIDO 2026-11-14 para o código: avisar e exigir recálculo; servidor recalcula status e total. Ajuste dos valores já pagos a maior (D-05, D-06, D-13) ainda sem decisão]** **OS editada após liberação:** bloquear a edição, reconciliar pendentes automaticamente ou mostrar aviso e exigir recálculo? Ajuste de comissão paga a maior: quem decide? | P1-1, D-05, D-06, D-13 | Diretoria / financeiro |
| Q8 | **[DECIDIDO 2026-11-15: manter zero silencioso, sem alerta e sem regra padrão. D-21 e P2-9 sem preenchimento retroativo]** **Item ou funcionário sem regra** (80 OS, R$ 177 mil em itens): é intencional? Qual política: zero silencioso, alerta ou regra padrão? | P1-13, P2-9, D-21 | Comercial / cliente |
| Q9 | **[DECIDIDO 2026-11-15: sem ação; não gerar comissão sem regra aprovada. D-17 segue só documentada]** **Funcionários desligados:** têm direito a comissão de OS recebidas antes do desligamento, quando nunca tiveram plano? | D-17, P1-13 | RH / cliente |
| Q10 | **Pagamento:** conta bancária obrigatória no pagamento individual? Data de pagamento deve ser a do dia local (BRT)? | P1-9, P1-11, D-11 | Financeiro |
| Q11 | **[ADIADO 2026-11-15: revisão do fluxo dos padrões de comissão após análise de mercado; ver FIN-4 em `docs/engineering/pending.md`]** **Parcela parcial:** comissão proporcional ao recebido ou só na quitação? | P2-1 | Diretoria |
| Q12 | **[DECIDIDO 2026-11-15: a regra do override vence a regra específica do plano]** **Override:** a regra padrão do override vence a regra específica do plano padrão? | P2-2 | Produto |
| Q13 | **[DECIDIDO 2026-11-15: valor fixo por unidade vendida; taxa de 0,01% intencional]** **Valor fixo:** o acordo atual é "por unidade vendida"? A taxa de 0,01% de 2 funcionários é intencional? | P2-5 | Comercial / cliente |
| Q14 | **[DECIDIDO 2026-11-15: manter o rateio atual; devolução sem regra até aparecer o caso]** **Rateio:** desconto e imposto são rateados por funcionário, como hoje? Como tratar devolução? | P2-5 | Financeiro |
| Q15 | **[DECIDIDO 2026-11-15: a atribuição de plano passa a ter vigência por data e o cálculo usa o plano vigente na data de entrada da OS; sem plano na data, comissão zero. Não é o congelamento das OS]** **Atribuição de plano:** deve ter vigência por data, ou as OS devem ser congeladas? (Ligada a Q2) | P2-4, P0-6 | Diretoria |
| Q16 | **[A VERIFICAR 2026-11-15: conferir se as comissões novas já gravam a regra]** **Registro de comissão:** deve gravar o detalhamento por regra (rastreabilidade)? | P2-9 | Produto |
| Q17 | **Cliente (direto):** OS5235 terá os R$ 6.000 relançados? Os R$ 710 da OS5225 foram recebidos em 21/10? | D-08 | Cliente, via PO |

---

## 7. Divergências entre os relatórios e como foram tratadas

| Tema | Relatórios | Tratamento aqui |
|---|---|---|
| Pagamento parcial como "causa mais provável" | BR-04, FC-01, DI-04 vs PB-04, PF-10 (0 parciais) | Rebaixado para P2 (latente) |
| Perda de R$ 7.130,99 em 10/09 | PB-01 vs 9.8 | Reinterpretado. Não é perda do cliente |
| Comissão "não nasce" | Doc 05 versão inicial vs 05 revisão e 9.10 | Problema de visibilidade e duplicidade |
| Despesas órfãs (CR-03) | 9.9 antigo ("nenhuma") vs 9.10 (16 órfãs, R$ 4.301,11) | Usado o valor corrigido |
| Duplicidade de fevereiro (14 casos) | PD-02 ("sem debitar"), PF-01 (inconclusivo), PC-01 (cenário de duplo clique) | Concorrência é P0 pela evidência de código. Causa histórica da duplicata de fevereiro é [I] |
| Modo `full` (17 vs 18 OS) | PB-07 vs 9.10 | Definições diferentes ("recebido = 0" e "OS não quitada"). Ambos corretos |
| Pagamento sem extrato (425 vs 439) | PD-06 vs PC-13 | 425 comissões; 439 despesas, com as duplicadas de fevereiro |
| Hipótese de fuso (CR-11) | Hipótese no código vs PC-02 | Confirmado: 186 casos |
| Hipótese de paginação (CR-17) | Hipótese vs PC-04 (2.323 linhas) | Não ocorre no snapshot |
| H-01 (exclusão pelo Financeiro) | Integridade Fase 1 | Não ocorre (0 casos) |
| "Funcionário principal tem dois planos que somam" | Doc 05 versão inicial vs 9.10 | Um plano ativo com duas regras (20% e 9%) |

---

## 8. Limitações

- Snapshot de um único instante (2026-11-13). Sem histórico de edições de OS (`service_order_edit_logs` vazio no período) nem trilha de exclusões.
- Reconstruções de direito (PB-04, PB-05, PB-06, PF-03) usam o plano atual, não o vigente à época, e não descontam taxa de maquininha. São ordens de grandeza, não valores oficiais.
- Causa da duplicidade de fevereiro não identificada. Concorrência é risco de código comprovado, mas não foi provada como causa desse caso.
- Não cobertos: comissões de venda sem OS (`sales-item-commissions`), relatório de comissão do funcionário, bônus, preview e páginas `financial/commissions` (ver consolidado, seção 10).
- Nomes de funcionários foram omitidos neste documento. Os originais estão nos relatórios de origem.
- Nenhuma data de entrega foi definida ou comprometida.
