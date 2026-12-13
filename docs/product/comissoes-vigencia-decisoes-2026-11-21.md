# Data de vigência das comissões: recomendações de decisão (D0 a D15)

- Data: 2026-11-21
- Autor: product-owner (apoio à decisão)
- Fonte das perguntas: `docs/architecture/comissoes-data-vigencia-plano.md`, seção 9
- Leituras: `docs/architecture/comissoes-duas-visoes-plano.md`, `docs/engineering/comissoes-pendencias.md` (COM-1, COM-2), `docs/product/comissoes-priorizacao.md` (US-05, US-06), `docs/financial/audits/comissoes/03-producao-regras-de-negocio.md` (PB-12) e trechos de código citados abaixo.
- Restrições: nenhum código, teste, schema ou dado alterado; nenhuma migration executada; produção não acessada.

**Aviso.** Estas são recomendações. Não aprovam decisão de negócio em nome do usuário, e o usuário pode sobrescrever qualquer uma. Onde não há evidência no repositório, a resposta diz isso e propõe o padrão mais seguro.

Legenda: **[V]** verificado nesta leitura; **[H]** hipótese; **[D]** decisão já tomada pelo usuário (não reaberta aqui).

---

## Fatos que sustentam as respostas

- **F1 [V] Modo `full` não usa recebimento na geração.** A razão de liberação vira 1 quando existe linha `installment` (plano de parcelas) ou quando o pago cobre o total (`server/utils/service-order-commissions.ts:377-393`; espelho em `server/utils/report-overview-commissions.ts:80-89`). No `proportional`, a liberação acompanha cada recebimento (`:392-394`).
- **F2 [V] Ponto único de escrita.** `insertCommissionRecord` (`service-order-commissions.ts:670-683`). `reference_date = recordReferenceDate || order.entry_date || hoje` (`:680`).
- **F3 [V] Recálculo insere antes de remover.** O novo pendente é inserido (`:772-773`) e só depois os antigos são removidos (`:777-793`). Se a remoção falhar, há erro 500 pedindo remoção manual do duplicado. Redução (`:804-839`) mantém o registro e altera só o valor.
- **F4 [V] "+45 dias" hoje conta de `reference_date`**, que é a data de entrada da OS (`app/pages/app/reports/commissions.vue:20, 244, 364`, via `isOldCommissionReference`).
- **F5 [V] Não existe relatório com nome "da OS".** Em `app/pages/app/reports/` há commissions, profit, costs, customers, debtors, employees, purchases, sales-items, suppliers. O relatório com linhas de comissão é `commissions.vue`. O detalhe (`server/api/reports/commissions/[id].get.ts`) e a exportação (`server/api/reports/export-commissions.post.ts`) também usam `reference_date`.
- **F6 [V] Pendentes em estoque (snapshot 2026-11-13):** 336 registros, R$ 42.676,39 (PB-12). Criados em ago/2026: 155; set/2026: 128; out/2025 e jan/2026: 1 cada. Os 51 restantes não estão no trecho lido. Esses números são de criação (`created_at`), não de entrada da OS. A distribuição por mês de entrada não foi medida.
- **F7 [D] US-05 (decidida):** "com o filtro Pagamento, comissões pendentes continuam aparecendo".
- **F8 [D] US-06 (decidida):** a data informada na regeração "define em qual período dos relatórios o novo registro cai".

---

## Respostas

### D0. "Relatório da OS" é o relatório de Comissões?

- **(b) Recomendação:** sim. Tratar como o Relatório de Comissões (`commissions.vue`), com o detalhe e a exportação dele. O detalhe da OS (`OSCommissionsCard.vue`) é coberto pelo pedido 4.
- **(c) Por quê:** é o único relatório com coluna "Referência" de comissão (F5). O pedido 4 já trata da OS, então "relatório da OS" só pode se referir ao relatório. Tabela, detalhe e CSV/PDF ficam com a mesma data.
- **(d) Risco se errada:** se "relatório da OS" for outra tela (por exemplo, o relatório de funcionário, `employees/[id]/export-commissions.post.ts`, que o plano deixou fora do escopo), ela continua mostrando "Referência". Reversível: sim (escopo de tela).
- **(e) Classificação: PODE SEGUIR** com este padrão. Confirmar em uma linha com o usuário.

### D1. Na Visão 1, pendente entra por qual data no período?

- **(b) Recomendação:** opção **B** (pendentes = retrato atual, sem janela de período; pagas = pelo dia BRT do `payment_date`). Não adotar a opção C do plano ainda.
- **(c) Por quê:** a US-05 decidida diz que pendentes continuam aparecendo com o filtro de pagamento. A opção B respeita isso e ainda usa a vigência na coluna e no "+45". A opção C (pendentes filtrados por vigência) muda esse comportamento sem aprovação, e pendentes com vigência fora do período sumiriam dos cards. O plano sugeria C, mas o conflito com a US-05 não foi tratado.
- **(d) Risco se errada:** com B, o card "Pendentes" não muda com o período (esperado, mas precisa rótulo claro). Com C, pendentes somem do período sem aviso. Reversível: sim (RPC `report_commissions` recriada com a mesma assinatura; migration aditiva).
- **(e) Classificação: PRECISA de confirmação do usuário.** A escolha altera um comportamento já decidido (US-05).

### D2. Valor padrão de N dias (opção B)

- **(b) Recomendação:** **30 dias** como valor inicial, tratado como placeholder técnico. A tela deve mostrar como sugestão, nunca como regra do cliente.
- **(c) Por quê:** não há prazo de comissão definido no repositório (verificado nas leituras de comissões). O bônus usa dia de vencimento (`due_day`), não N dias. Como o padrão é a opção A, B fica inativa até o cliente escolher.
- **(d) Risco se errada:** um cliente que escolher B sem ajustar N recebe 30 dias. Reversível: sim (default de coluna e de tela; registros já gerados não mudam).
- **(e) Classificação: PODE SEGUIR**, com a ressalva de não exibir 30 como regra de negócio.

### D3. Evento base de cada opção (conclusão ou recebimento)

- **(b) Recomendação:** no v1, **somente a conclusão da OS**, para A e B. "Recebimento" fica para fase posterior. Com isso, a coluna `commission_due_base` não entra na N1, porque não teria uso (regra de não criar campo especulativo).
- **(c) Por quê:** no `full`, a comissão nasce com o plano de parcelas, sem recebimento (F1). Recebimento não é um evento definido nesse modo. No `proportional` existe evento (cada top-up), mas resulta em vigências diferentes para linhas da mesma OS, e exige decidir o que acontece com o estorno de recebimento (F3). A conclusão é o único evento que existe nos dois modos e é o da opção A do pedido 1.
- **(d) Risco se errada:** se o cliente esperava B contado do recebimento, a vigência fica antes do caixa real. Isso já acontece no `full` (COM-1: pendentes de OS não quitadas seguem sem decisão do financeiro). Reversível: sim (coluna pode ser adicionada depois por migration aditiva; registros já gravados não mudam).
- **(e) Classificação: PRECISA de confirmação do usuário.** O pedido 1 diz "(ou o recebimento)". Recomendar o corte é reduzir um requisito fechado. Não reabro o requisito: o usuário precisa aceitar o faseamento.

### D4. Dia da opção A: 1 a 28 ou 1 a 31?

- **(b) Recomendação:** **1 a 28**, com CHECK `BETWEEN 1 AND 28`.
- **(c) Por quê:** o padrão pedido é dia 5. Limitar a 28 elimina o caso "dia 31 em fevereiro" e uma regra de "último dia do mês" que o cliente teria de entender. A função continua com clamp defensivo.
- **(d) Risco se errada:** cliente que queira dia 29 a 31 não consegue configurar. Reversível: sim (ampliar o CHECK é aditivo).
- **(e) Classificação: PODE SEGUIR.**

### D5. Opção B em dias corridos ou úteis?

- **(b) Recomendação:** **dias corridos**, e a tela deve dizer "dias corridos".
- **(c) Por quê:** dias úteis exigem calendário de feriados (municipal e estadual), que não existe no repositório. Inventar esse calendário seria criar regra de negócio.
- **(d) Risco se errada:** vencimento cai em fim de semana ou feriado, e o cliente pode esperar dia útil. Reversível: sim (função pura; só afeta comissões geradas depois da mudança).
- **(e) Classificação: PODE SEGUIR.**

### D6. Vigência calculada já no passado

- **(b) Recomendação:** **(a) aceitar.** A vigência é a regra aplicada à conclusão, mesmo que o plano seja gerado depois.
- **(c) Por quê:** é fiel à regra e auditável. Um piso em "hoje" esconderia atraso real e mudaria a regra sem pedido.
- **(d) Risco se errada:** após a entrega, comissões novas de OS antigas nascem vencidas e entram no "+45" (ver D11). Isso precisa ser comunicado como mudança de número. Reversível: sim (piso é uma linha na função).
- **(e) Classificação: PODE SEGUIR**, com comunicação do efeito no "+45".

### D7. OS sem `completion_date` (legado)

- **(b) Recomendação:** usar o **dia da geração** (`dayKeyBRT` do momento), como proposto no plano.
- **(c) Por quê:** a geração automática só ocorre em OS concluída (D4 do código). Sem conclusão gravada, a geração é o último evento confiável. Usar a entrada daria vigência anterior à conclusão real, o que gera vencido falso.
- **(d) Risco se errada:** vigência um pouco posterior à regra, no caso raro. Quantidade desconhecida: [H] pode ser zero no fluxo novo. Consulta somente leitura para contar OS com comissão e `completion_date` nulo, se autorizada. Reversível: afeta só comissões geradas nessa condição.
- **(e) Classificação: PODE SEGUIR.**

### D8. Regeração manual com data de referência: a vigência acompanha a data informada?

- **(b) Recomendação:** **não.** A vigência segue a regra e a conclusão. A data informada continua gravada em `reference_date`, como decidido.
- **(c) Por quê:** a vigência é o prazo devido, e uma data digitada na regeração não deve mudar esse prazo. Mas há conflito com F8 (US-06): a data informada "define o período do relatório". Com a tabela mostrando vigência, a data informada deixa de aparecer no período da tabela, então o tooltip do campo precisa mudar.
- **(d) Risco se errada:** se a vigência seguir a data digitada, o usuário pode empurrar vencimento. Se não seguir, o efeito da US-06 no relatório muda. Reversível: sim (ajuste de escrita e de tooltip).
- **(e) Classificação: PRECISA de confirmação do usuário.** Muda o efeito de uma decisão já tomada (US-06).

### D9. Recálculo de pendente: herdar a vigência do removido?

- **(b) Recomendação:** **herdar.** Se houver mais de um pendente removido com vigências diferentes, usar a **menor (mais antiga)**. O novo registro agrega o valor.
- **(c) Por quê:** comissão pendente não deve mudar de prazo por regra nova nem por recálculo. A mais antiga é a escolha conservadora: o cliente não perde prazo visível.
- **(d) Risco se errada:** vencimento pode aparecer mais cedo que o esperado em um caso raro. Reversível: sim (pendente pode ser recalculado de novo). Registros pagos não são tocados.
- **(e) Classificação: PODE SEGUIR.** Detalhe de implementação: ler `due_date` dos pendentes antes da remoção (F3: a inserção ocorre antes da remoção).

### D10. Bônus: vigência e backfill

- **(b) Recomendação:** bônus **não** usa a regra da organização. A vigência é o `reference_date` (já é o vencimento, via `resolveDueDate`). **Não gravar `due_date` no backfill**; o relatório usa `due_date ?? reference_date`.
- **(c) Por quê:** o valor é o mesmo e a alteração em histórico de bônus não é pedida (o pedido 6 fala de comissão). Menos dado alterado.
- **(d) Risco se errada:** nenhum relevante. Se o bônus um dia tiver vigência própria, cria-se a coluna então. Reversível: sim.
- **(e) Classificação: PODE SEGUIR.**

### D11. "+45 dias": medir pela vigência?

- **(b) Recomendação:** **sim, medir pela vigência**, e renomear o card para algo como "vencidas há mais de 45 dias" (texto a aprovar).
- **(c) Por quê:** hoje "+45" é idade desde a entrada (F4), que mede tempo de OS, não atraso. Vigência é o prazo devido, e "vencida há mais de 45 dias" é o que o cliente entende como atraso.
- **(d) Risco se errada:** o número cai. Exemplo: entrada em 10/out, conclusão em 3/nov, vigência 5/nov. Pela entrada, o pendente passa de 45 dias em 24/nov. Pela vigência, só passa em 20/dez. Se o cliente usa o card como "pendente antigo", pode achar que pendência sumiu. Reversível: sim (troca de coluna base), mas os números já mostrados não voltam.
- **(e) Classificação: PRECISA de confirmação do usuário.** Muda um KPI financeiro já visível (risco R2 do plano).

### D12. A Visão Geral (custo estimado) deve usar vigência?

- **(b) Recomendação:** **não.** Custo estimado segue por competência (entrada e conclusão da OS).
- **(c) Por quê:** Visão Geral é regime de competência (custo do período). Vigência é prazo de pagamento. Misturar os dois quebra a conciliação de Custo bruto (`commissions-overview-reconciliation`). Se o cliente quiser ver "a pagar", é outro card, não substituição.
- **(d) Risco se errada:** nenhum imediato. Reversível: sim (V6 opcional).
- **(e) Classificação: PODE SEGUIR** (sem mudança na Visão Geral).

### D13. Backfill com dia 5 fixo ou com a regra de cada organização?

- **(b) Recomendação:** **dia 5 fixo**, como o pedido 6 descreve literalmente.
- **(c) Por quê:** a N1 cria as colunas com o padrão (dia 5) para todas as organizações. O histórico não deve depender de configuração posterior, o que o torna auditável.
- **(d) Risco se errada:** organização que escolheu B antes do backfill tem o histórico pendente no dia 5, não na sua regra. Isso é o que o pedido diz. Reversível: sim (`SET due_date = NULL` e reexecução).
- **(e) Classificação: PODE SEGUIR.** A execução do backfill continua sujeita ao gate V4 (aprovação de dado).

### D14. Backfill de registros excluídos (`deleted_at` preenchido)

- **(b) Recomendação:** **preencher**, com a mesma regra.
- **(c) Por quê:** a coluna fica completa e consultas de histórico de excluídos não veem `null`. Os relatórios já ignoram excluídos, então não há efeito em tela.
- **(d) Risco se errada:** baixo. Reversível: sim.
- **(e) Classificação: PODE SEGUIR.**

### D15. Backfill sem pagamento: `reference_date` (pedido) ou conclusão da OS?

- **(b) Recomendação:** **manter `reference_date`**, como o pedido 6 descreve, e só aplicar depois que o usuário confirmar o efeito abaixo.
- **(c) Por quê:** o pedido 6 é requisito fechado. A alternativa (`COALESCE(completion_date, reference_date)`) é mais consistente com a regra nova, mas muda o requisito. Quantificação possível só por leitura:
  - **Efeito que vale para as duas bases:** 285 dos 336 pendentes foram criados até set/2026 (F6). Como a geração ocorre depois da entrada e da conclusão, a vigência desses pendentes é anterior a out/2026. Eles aparecem vencidos em 21/11 nas duas bases. [H: usa `created_at` como proxy de geração e pressupõe que `reference_date` não é regeração com data posterior.] Ou seja, a escolha da base não muda o fato de que a maioria aparece vencida. Muda só a cauda.
  - **Divergência real (cauda):** pendentes cuja entrada cai em out/2026 ou antes e cuja conclusão cai em nov/2026. Pela entrada, vencem em nov/2026 (já vencidos). Pela conclusão, vencem em dez/2026. O teto é de até 51 registros (336 − 285, não detalhados no trecho lido; provavelmente criados em out e nov). Valor: não medido. A consulta 6.4 (item 4 do plano) mede isso, somente leitura e com autorização.
  - **Inconsistência a explicar ao usuário:** a mesma OS concluída em nov/2026 terá vigência diferente conforme a comissão foi gerada antes ou depois da migração. Novas: dia 5 do mês da conclusão. Histórico pendente: dia 5 do mês da entrada.
  - **Regerados:** o `reference_date` de uma regeração com data informada pode não ser a entrada (até 3 meses depois, pela US-06). O backfill herda essa data. [V pelo código, F8]
- **(d) Risco se errada:** afeta a cauda (no máximo 51 registros, valor não medido), o "+45" e a confiança do cliente nos números. Reversível: sim, por `SET due_date = NULL` e reexecução. O DML altera `due_date`, não `payment_date`.
- **(e) Classificação: PRECISA de confirmação do usuário antes de aplicar** (altera dado histórico e cria inconsistência com a regra nova). Pedir uma de duas respostas: (1) manter `reference_date`, aceitando a inconsistência; ou (2) trocar por conclusão, com novo aceite do requisito 6.

---

## Resumo de classificação

**Pode implementar já (reversível, baixo risco):**
- D0 (escopo: relatório de Comissões, detalhe e exportação), D2 (30 como placeholder), D4 (1 a 28), D5 (dias corridos), D6 (a, aceitar passado), D7 (dia da geração), D9 (herda, menor data), D10 (bônus sem backfill, fallback), D12 (Visão Geral sem mudança), D13 (dia 5 fixo), D14 (preencher excluídos).
- V1 inteira (função pura e testes): não depende de nenhuma decisão em aberto.

**Precisa de confirmação do usuário antes de aplicar:**
- D1 (opção B em vez de C, por conflito com US-05).
- D3 (corte de "recebimento" no v1, que reduz o pedido 1).
- D8 (vigência não acompanha a data da regeração, por conflito com US-06).
- D11 (+45 medido por vigência, com renomeação de card).
- D15 (backfill por `reference_date` ou por conclusão; dado histórico).

---

## Escopo mínimo recomendado para a primeira entrega

Respeita os gates do arquiteto: GO para V1 e V2; V4 e V5 com condições.

1. **V1 (GO, pode começar já):** `lib/utils/commission-due-date.ts` e testes unitários em UTC e BRT, conforme seção 7 do plano.
2. **V2 (GO, condicionado a D3):** N1 com `commission_due_mode`, `commission_due_day` (1 a 28) e `commission_due_days`, **sem** `commission_due_base`. N2 com `due_date` nullable e índice, sem backfill. Se o usuário recusar o corte de D3, V2 deve incluir `commission_due_base` antes de seguir.
3. **V3 (entrega do pedido 2, 3 e 4 para comissões novas):** escrita de `due_date` na geração (com herança do D9), bônus sem gravação de `due_date`, PUT com validação e auditoria, campo na tela de configurações junto de "Liberação de comissão", e linha "Vigência" no detalhe da OS quando existir `due_date`. Legado sem `due_date` mostra só o que já existe. A inconsistência temporária é aceitável e deve ser comunicada.
4. **Não entra na primeira entrega:**
   - **V4 (backfill, pedido 6):** NO-GO até D15 confirmado, consulta 6.4 executada com autorização, M-2 (migration 111) aplicada com PR-15a em produção (COM-72), e teste em `tests/db` verde.
   - **V5 (pedido 5 e telas de relatório: coluna Vigência, filtro, "+45", exportação):** NO-GO até D1 e D11 confirmados, D8 tratado, V4 aplicada, e migration 123 aplicada e validada. Sem V4, linhas com `due_date` nulo somem dos filtros por vigência.

**Limite desta recomendação.** Não há data de entrega comprometida. Os números de D15 são de criação (PB-12, snapshot de 2026-11-13) e não de entrada; a quantificação definitiva depende da consulta somente leitura autorizada.
