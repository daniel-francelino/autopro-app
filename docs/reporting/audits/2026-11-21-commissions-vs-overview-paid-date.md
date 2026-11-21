# Auditoria: Comissões x Custo Bruto da Visão Geral (comissão paga e data de pagamento)

Data: 2026-11-21. Método: leitura estática (nenhuma consulta a produção, nada executado). Fatos = lidos no código; hipóteses = marcadas.
Reaproveita: `2026-11-16-commissions-employees.md` (RC-*, não repetidos) e `docs/product/comissoes-priorizacao.md`.
IDs deste documento: `COM-OV-*` (prefixo para não colidir com COM-10/COM-12 usados no código).

## Conclusão

A percepção do responsável está **confirmada em parte**.

1. [Fato] A Visão Geral inclui no Custo Bruto as despesas **pagas** (`financial_transactions`, type expense, status paid). Comissão paga entra aí porque o pagamento cria uma despesa. A data usada é `due_date`, que no pagamento de comissão é gravada igual ao dia do pagamento (BRT). Ou seja, na prática a Visão Geral reconhece a comissão pela data de pagamento.
2. [Fato] O relatório de Comissões, no padrão atual, filtra por **Conclusão da OS**, e o seletor "Filtrar por" não oferece mais "Pagamento". O total "Pago" mostra comissões pagas de OS concluídas no período, não o que foi pago no período. Isso explica a sensação de que o relatório não reflete a data de pagamento.
3. [Fato] As duas telas usam fontes diferentes para o "pago": Visão Geral = `financial_transactions`; Comissões = `employee_financial_records`. Não há reconciliação entre as duas.

## Como cada tela calcula

### Visão Geral (Custo Bruto)
- Custo bruto = `paidExpenses + itemsCost` (`server/api/reports/overview.get.ts:168`).
- `paidExpenses` vem de `report_overview` (migration 117, `20240101000117_create_report_overview_rpc.sql:64-80,149`): `financial_transactions` type='expense', `deleted_at IS NULL`, `due_date BETWEEN p_from AND p_to`, status normalizado 'paid', fora dos grupos excluídos (`inResult`). Não lê `employee_financial_records` e não usa `payment_date` da migration 114 (a RPC não foi atualizada; a coluna existe em `20240101000114...sql:13-15`).
- Comissão paga entra porque `pay.post.ts:101-118` e `pay-commissions-bulk.post.ts:167-175` criam a despesa com `due_date = payment_date = dia BRT do pagamento`, categoria "Salários" (grupo Pessoal, `lib/utils/expense-groups.ts:7`).
- Comissões pendentes e "a lançar" entram só no Custo estimado (`overview.get.ts:127,170`), pela data de competência da OS. O front diz que as pagas "já estão nas despesas pagas, sem linha própria" (`app/pages/app/reports/index.vue:193`).
- `report_commission_base` (121:291-292) calcula `paid` por `payment_date` em dia BRT de `employee_financial_records`, mas esse valor só alimenta `commissions.paid` (`report-overview-commissions.ts:290`), que não é somado nem exibido no Custo Bruto.

### Relatório de Comissões
- `report_commissions` (migration 121). `summary.paid` = soma de `record_type='commission'`, status 'paid', dentro do filtro (121:122-124,198).
- Data do filtro (`p_date_field`, 121:88-96): `completion` (padrão: conclusão da OS, fallback entrada), `entry`, `generation` (reference_date), `payment` (`payment_date` em dia BRT; pendentes sem data só passam como "sem data").
- `normalizeCommissionDateField` aceita os quatro valores e cai em `completion` (`server/utils/commission-date-filter.ts:14-19`). O backend suporta `payment`.
- O front só oferece "Conclusão da OS" e "Referência" (`app/components/reports/commissions/CommissionsFilters.vue:47-50`) e reseta qualquer outro valor para `completion` (`app/pages/app/reports/commissions.vue:150`). Padrão do composable: `completion` (`app/composables/useReportDateRange.ts:28`).
- "A lançar" só existe com `completion` (`commissions.get.ts:144`).

## Achados

| ID | Sev. | Resumo |
|----|------|--------|
| COM-OV-01 | Alta | Comissões não permite filtrar por data de pagamento e o padrão é conclusão da OS: "Pago" não bate com o pago do Custo Bruto |
| COM-OV-02 | Média | "Pago" tem fontes diferentes (despesa x registro de comissão), sem reconciliação |
| COM-OV-03 | Média | Bônus pago entra no Custo Bruto (despesa), mas não no total de Comissões |
| COM-OV-04 | Média | Custo Bruto usa `due_date`, não `payment_date` da despesa (BL-57 não concluído na RPC) |
| COM-OV-05 | Média | Pago sem despesa vinculada, despesa sem registro, duplicidades e estornos (histórico documentado) |
| COM-OV-06 | Baixa | Classificação da despesa: comissão cai em "Pessoal"/"Salários"; reclassificar a categoria tira do Custo Bruto |
| COM-OV-07 | Baixa | Borda de fuso e pagamentos históricos deslocados (migration 111, D-11) |
| COM-OV-08 | Info | `payment_date_approx` não afeta nenhuma das duas telas hoje |
| COM-OV-09 | Info | Organização, `deleted_at` e status cancelado: sem divergência |

### COM-OV-01 (Alta) Filtro padrão por conclusão da OS; "Pagamento" saiu do seletor
- Evidência: `CommissionsFilters.vue:47-50`; `commissions.vue:150` (comentário: "Entrada/Pagamento, que saíram do seletor"); `useReportDateRange.ts:28`; RPC com `payment` ainda disponível (121:91, 105-106).
- Fato: para o mesmo período, "Pago" em Comissões = comissões pagas (em qualquer data) de OS concluídas no período. O Custo Bruto = despesas pagas com vencimento/pagamento no período. Comissão de OS concluída em outubro e paga em novembro aparece em outubro em Comissões e em novembro no Custo Bruto de novembro. O caso de referência da decisão Q6 (comissoes-priorizacao.md:161) é exatamente esse e hoje não é atendido pela tela.
- Efeito inverso: comissão paga em novembro de OS concluída em outubro não entra no "Pago" de novembro em Comissões. O relatório subestima ou superestima o pago do mês conforme o ciclo de pagamento.
- Decisões que já existem: Q6 (2026-11-14) seletor com entrada, geração e pagamento, padrão entrada; BL-22 mudou o padrão para conclusão (mesma base da Receita bruta); D1 1.3 data de conclusão para OS; D1 1.6 despesas pelo caixa, na data de pagamento, só as pagas. Os commits recentes (dateField, "não lançadas") mantêm `completion` como base porque o "a lançar" depende dela. Nenhuma decisão lida manda esconder "Pagamento". [Hipótese] A remoção foi para simplificar o seletor; precisa confirmação do PO.
- Padrão recomendado (conforme D1): manter Conclusão como padrão da **lista e dos pendentes/a lançar** (competência), mas o KPI "Pago" deve ser por data de pagamento, ou o seletor deve voltar a oferecer "Pagamento" com rótulo claro. Sem isso o "Pago" não é comparável ao Custo Bruto.

### COM-OV-02 (Média) Fontes diferentes para o pago, sem conferência
- Evidência: 117:64-80 (despesas) x 121:76-86,198 (registros). `OverviewCommissions.paid` existe (`report-overview-commissions.ts:2-4,290`) mas não é exibido nem comparado a `paidExpenses`.
- Fato: o valor de `commissions.paid` (por registro, `payment_date` BRT) já é calculado na Visão Geral e pode servir de verificação, mas não é usado.

### COM-OV-03 (Média) Bônus
- Evidência: `pay.post.ts:17` (`PAYABLE_RECORD_TYPES` = commission e bonus), despesa criada igual para os dois; 121:123 e 19 (totais só `record_type='commission'`).
- Fato: bônus pago aumenta o Custo Bruto (grupo Pessoal) e não entra no "Pago" de Comissões. Também salário/adiantamento pagos pelo Financeiro entram em Pessoal. A diferença entre os dois "pagos" pode ser legítima, mas a tela não a explica.

### COM-OV-04 (Média) `due_date` x `payment_date`
- Evidência: 117:79 filtra `due_date`; 122:47 idem; migration 114 adiciona `payment_date` sem DML.
- Fato: decisão D1 1.6 (despesa por data de pagamento) ainda não está na RPC. Para comissões o efeito é nulo no caminho normal (due_date = dia do pagamento, `pay.post.ts:106-109`).
- [Hipótese] Se a despesa for editada depois (vencimento alterado no Financeiro), o Custo Bruto desloca a comissão para outro mês e Comissões (por `payment_date` do registro) não acompanha. Verificar se a edição de `due_date` de despesa paga é permitida.

### COM-OV-05 (Média) Integridade entre despesa e registro
- Evidência: comissoes-priorizacao.md:252 (D-09: 425 comissões pagas sem extrato, R$ 47.207,79; 439 despesas, R$ 49.763,08, "com D-03", duplicidade) e Q4.
- Fato (documentado, não reverificado hoje): há despesas de comissão a mais que registros pagos por duplicidade histórica. Isso faz o Custo Bruto maior que o "Pago" de Comissões no mesmo período.
- [Hipótese] Registro pago legado sem despesa (sem `financial_transaction_id`) aparece em Comissões e não no Custo Bruto; exclusão de registro pago sem estorno da despesa (ou o inverso) gera diferença. Medir com a consulta de paridade abaixo.

### COM-OV-06 (Baixa) Classificação
- Evidência: `pay.post.ts:99` (categoria "Salários"); 117:72-73; `expense-groups.ts:7,13-15`.
- Fato: comissão paga só soma no Custo Bruto se o grupo da categoria "Salários" da organização não estiver em `EXCLUDED_EXPENSE_GROUPS`. [Hipótese] Organização que reclassificou "Salários" para Retirada do sócio ou Outros fora do resultado perde as comissões do Custo Bruto. Também não há como isolar comissão dentro de "Pessoal" no detalhe do Custo Bruto.

### COM-OV-07 (Baixa) Fuso e histórico
- Evidência: 121:71 (`payment_date AT TIME ZONE 'America/Sao_Paulo'`); migration 111 (registros antigos viram 12:00 BRT do mesmo dia; D-11: 186 pagamentos, R$ 17.225,33, com dia deslocado, não corrigidos).
- Fato: para pagamentos novos os dois dias coincidem (ambos derivados do mesmo `dayKeyBRT`). Para os 186 históricos deslocados, o dia do registro pode diferir do `due_date` da despesa; só afeta fechamento de mês nas bordas. [Hipótese] sem medição.

### COM-OV-08 (Info) `payment_date_approx`
- Evidência: migration 114 (flag só em `financial_transactions` e `service_orders`; nada em `employee_financial_records`). Nenhuma das RPCs lê a flag.
- Fato: sem efeito hoje. Quando a Visão Geral passar a usar `financial_transactions.payment_date` (BL-57), datas aproximadas por backfill podem divergir do `payment_date` do registro; planejar a paridade antes.

### COM-OV-09 (Info) Sem divergência verificada
- Organização: ambas filtram `organization_id`. Excluídos: ambas ignoram `deleted_at`. Status: ambas normalizam, cancelado fora. "Pago" de Comissões exclui bônus; ver COM-OV-03.

## Correção recomendada (a decidir; nada alterado)

1. Decidir (PO) a base do "Pago" em Comissões: por data de pagamento sempre, ou seletor com "Pagamento" restaurado. Recomendação: restaurar "Pagamento" no seletor e mostrar sempre, ao lado do KPI, o texto da base usada. Pendentes e "a lançar" continuam por conclusão (competência), com rótulo.
2. Na Visão Geral, exibir a linha "Comissões pagas" (valor `commissions.paid`, já calculado) dentro de Pessoal, para reconciliar com Comissões.
3. Alinhar RPC 117/122 à decisão D1 1.6 (`payment_date` da despesa) em tarefa própria (BL-57), com teste de paridade antes e depois.
4. Rótulo explicando que Custo Bruto inclui bônus, salários e adiantamentos pagos, e Comissões só comissão.
5. Consulta de verificação em homologação (somente leitura): registros pagos sem despesa vinculada e despesas "Salários" sem registro, por mês.

## Testes de paridade sugeridos

1. Soma de `report_commissions` com `p_date_field='payment'`, `record_type='commission'`, status paid == `report_commission_base.paid` == soma das despesas pagas ligadas (`employee_financial_record_id`) a registros `commission`, mesmo período.
2. Visão Geral: `paidExpenses` do grupo Pessoal, subtraído bônus/salário/adiantamento, == `commissions.paid` do mesmo período (fixture com comissão, bônus e despesa avulsa).
3. Caso de referência: comissão de OS concluída em outubro e paga em novembro; novembro por Pagamento mostra o valor em Comissões e no Custo Bruto; outubro por Conclusão mostra em Comissões.
4. Borda de fuso: pagamento às 23:30 BRT do último dia do mês cai no mesmo mês nas duas telas.
5. Pagamento com `due_date` editado depois: documentar comportamento esperado e testar.
6. Reclassificação da categoria "Salários" para grupo fora do resultado: o teste deve falhar ou avisar (COM-OV-06).
7. Filtro de organização: fixture com duas organizações, valores distintos por tela.

## Decisões que dependem do responsável

- "Pago" em Comissões deve ser por data de pagamento (alinhado a D1 1.6) ou por conclusão da OS (competência)? Restaurar "Pagamento" no seletor?
- O Custo Bruto deve continuar somando bônus e salários, e a tela de Comissões deve mostrar bônus à parte?
- Autoriza consulta somente leitura em homologação ou produção para medir COM-OV-05 e COM-OV-07?
