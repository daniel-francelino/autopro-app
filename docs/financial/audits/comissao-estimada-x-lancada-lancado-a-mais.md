# Auditoria: Comissão estimada x lançada ("Lançado a mais" / "Sem regra calculada")

- Data: 2026-11-26
- Escopo: relatório de Comissões, aba "Por conclusão da OS", card "Comissão estimada" e lista lateral.
- Ambiente: banco dev local (`autopro-dev-db`, dados demo anonimizados). Somente leitura: SELECTs e a própria função `buildCommissionCompletionReport` executada localmente contra o stack dev. Nenhum dado, código ou teste foi alterado.
- Organização: `409e0210-0fcd-5313-aebc-95a176203471`.

## Resumo

O período em que a diferença de +R$ 166,24 aparece foi reproduzido com exatidão: **outubro/2026 (2026-10-01 a 2026-10-31)**.

| Métrica (out/2026) | Valor |
|---|---|
| Estimado (motor) | R$ 31.061,88 |
| Lançado (pago + pendente) | R$ 31.228,12 |
| Diferença | +R$ 166,24 |
| Lançado a mais (8 linhas) | R$ 319,09 |
| Sem regra calculada | R$ 0,00 (0 linhas) |
| Estimado ainda não lançado (4 linhas, todas aguardando recebimento) | R$ 152,85 |

Identidade conferida: 319,09 + 0,00 − 152,85 = +166,24.

**Veredito: parcial.** O relatório está correto (classificação, soma e motor). O motor do relatório é o mesmo do lançamento. Também não há duplicidade nem ajuste manual envolvido. As 8 linhas "lançado a mais" vêm de OS editadas **depois** do lançamento: o custo de itens subiu ou entrou desconto, o que reduz a base "lucro". Os registros de comissão ficaram com o valor antigo. Não houve recálculo nem aviso, e não existe trilha de auditoria da edição. Isso é uma lacuna de processo/controle, não um erro de fórmula. R$ 152,95 ainda estão **pendentes** e podem ser corrigidos (OS5235, IARA).

## Fatos verificados

### 1. Linhas com lançado > estimado (out/2026)

Base de cálculo das regras: `percentage` sobre `profit` (valor do item − custo do item − desconto rateado). A coluna "Base no lançamento" vem do snapshot gravado no registro (`item_amount − item_cost`). A coluna "Base atual" vem dos itens atuais da OS.

| OS | Funcionário | Registro (id) | Status | Estimado | Lançado | Dif. | Base no lançamento | Base atual | O que mudou |
|---|---|---|---|---|---|---|---|---|---|
| OS5235 | IARA ARANTES GOUVEIA (20%) | 25b220ef-2bb0-5f4b-9202-a3c4a47ee3a6 | pending | 297,65 | 450,60 | +152,95 | 4150 − 1897,00 = 2253,00 | 4150 − 2661,76 = 1488,24 | custo dos itens da categoria 526f... subiu 764,76 |
| OS5235 | WESLEY BASTOS (multirregra, 20% na mesma categoria) | 61386712-6cbe-559e-93e0-4289c272ce11 | paid | 406,55 | 559,50 | +152,95 | custo total 2537,00 | custo total 3301,76 | mesmo aumento de custo (764,76 × 20%) |
| OS5242 | YASMIN DRUMMOND MORAES (15%) | 9a6250ef-9cd9-5f52-9150-a3ae0b5a3ad7 | paid | 127,26 | 129,51 | +2,25 | 975 − 111,60 = 863,40 | 975 − 126,60 = 848,40 | custo +15,00 (item MONTAR) |
| OS5242 | WESLEY BASTOS (9%) | b6e3f696-36bd-5345-9648-80b9de357d77 | paid | 96,36 | 97,71 | +1,35 | — | — | mesmo custo +15,00 × 9% |
| OS5246 | BRENO KLEIN (15%) | 2fc0e27c-625b-508b-88b0-7ce600586c8d | paid | 227,25 | 229,50 | +2,25 | 1650 − 120 = 1530 | 1650 − 135 = 1515 | custo do item +15,00 |
| OS5246 | WESLEY BASTOS (9%) | 039f61aa-8d41-5bc2-9837-9e8763e9de9f | paid | 136,35 | 137,70 | +1,35 | 1530 | 1515 | custo do item +15,00 |
| OS5255 | BRENO KLEIN (15%) | 77f8e0c8-879a-5166-b8e8-483c2ee26eb4 | paid | 158,70 | 162,45 | +3,75 | 1155 − 72 = 1083 | 1083 − desconto 25 = 1058 | desconto de R$ 25,00 na OS |
| OS5255 | WESLEY BASTOS (9%) | b1b11169-bc0d-5548-93b9-7684683ff7d3 | paid | 95,23 | 97,47 | +2,24 | 1083 | 1058 | desconto de R$ 25,00 (rateio por item: 95,23 contra 95,22 linear) |

Soma por causa raiz:

| Causa | Linhas | Valor |
|---|---|---|
| Custo de item aumentado após o lançamento (OS5235, OS5242, OS5246) | 6 | R$ 313,10 |
| Desconto incluído na OS após o lançamento (OS5255) | 2 | R$ 5,99 |
| **Total "lançado a mais"** | 8 | **R$ 319,09** |
| Do total: ainda pendente (corrigível) | 1 | R$ 152,95 |
| Do total: já pago (exige conciliação) | 7 | R$ 166,14 |

Evidência de ordem temporal: em todas as 4 OS, `service_orders.updated_at` é posterior ao `created_at` dos registros de comissão.
- OS5235: registros em 30/10, OS em 09/11.
- OS5242: registros em 04/11 12:03, OS em 04/11 13:40.
- OS5246: registros em 30/10, OS em 04/11.
- OS5255: registros em 06/11 11:26, OS em 06/11 17:42.

O `service_orders.commission_amount` atual de OS5235 (885,70) já equivale à soma estimada (181,50 + 297,65 + 406,55). Ou seja, o snapshot da OS foi atualizado, mas os registros não.

### 2. Demais causas candidatas: descartadas no período

- Duplicidade (mais de 1 registro ativo por OS+funcionário): **0 casos** em out/2026. Cada linha sinalizada tem exatamente 1 registro.
- Ajuste manual (`commission_manual_adjustments_log`): 2 das 102 OS concluídas do período têm log. **Nenhuma** das 4 OS sinalizadas tem log (tamanho 0).
- Bônus lançado como comissão: os registros sinalizados são `record_type='commission'` com snapshot de regra de percentual sobre lucro. Nenhum indício de bônus.
- OS cancelada/estorno: todas as 4 OS estão `completed`. Cancelados ficam fora do lançado (RPC `report_commission_base`).
- Funcionário removido/inativo, ou "sem regra calculada": 0 linhas em out/2026.
- Regra/plano alterado: as bases recalculadas explicam 100% das diferenças com os mesmos percentuais do snapshot (15%, 20%, 9%). Não há sinal de mudança de regra.
- Arredondamento: o maior resíduo é R$ 0,01 (OS5255/WESLEY, rateio do desconto por item). Não é relevante.

### 3. Mesmo motor no relatório e no lançamento

- Relatório: `computeUnlaunchedRows` em `server/utils/report-overview-commissions.ts`, que chama `computeEmployeeEntitlements`.
- Lançamento/recálculo: `calculateCommissionEntitlements` em `server/utils/service-order-commissions.ts`, que chama o mesmo `computeEmployeeEntitlements`.
- Os dois resolvem as regras pelo mês de `entry_date` (`toCommissionMonthStart`) e aplicam o mesmo `resolveEffectiveCommissionRules` com o log de overrides.
- A única diferença é **temporal**: o relatório usa o estado atual da OS, e o registro guarda o valor do momento do lançamento. Isso foi verificado no código.

### 4. Relatório

Os valores do card e das linhas foram reproduzidos executando a função real (`buildCommissionCompletionReport`) contra o banco dev. `summarizeCommissionEstimate` e `classifyCommissionEstimateRow` usam a mesma regra (centavos), e a soma fecha com a identidade documentada. **A diferença não vem do relatório.**

## Hipóteses (não verificadas)

- H1: as edições de custo e desconto foram feitas pela tela de edição da OS, que (pelo código lido) não dispara recálculo de comissão nem avisa sobre comissão já lançada. Não confirmado: a trilha `service_order_events` tem só 1 evento no banco dev, e `audit_logs` não registra essas edições (dados demo importados).
- H2: OS5255 pode ter recebido o desconto no momento do recebimento/quitação (`payment_status=paid`, `total_amount` 1130 = 1155 − 25). Não verificado.
- H3: as 4 OS estão `completed` com `completion_date` nulo (o relatório usa `entry_date` como fallback). Isso parece artefato da carga demo e não afeta a diferença.

## Achados

| ID | Severidade | Evidência | Causa | Recomendação |
|---|---|---|---|---|
| CEL-01 | Média | 8 linhas, R$ 319,09 a mais em out/2026 (tabela da seção 1) | OS editada após o lançamento (custo +, desconto +). Registros congelados por desenho (pagos nunca são editados) | Decisão de negócio pendente: definir se editar itens/custo/desconto de OS com comissão lançada deve (a) bloquear, (b) avisar e oferecer recálculo, ou (c) só sinalizar no relatório (como hoje). Não inventar regra sem aprovação |
| CEL-02 | Média | Registro pendente 25b220ef-... (OS5235/IARA), R$ 450,60 lançado contra R$ 297,65 estimado | Pendente desatualizado após a edição de custos | Conferir com o responsável e, se a edição de custos for legítima, usar o recálculo manual existente (o pendente é recalculável). Ação operacional, não de código |
| CEL-03 | Baixa/Média | 7 registros pagos, R$ 166,14 acima do estimado atual (destaque: OS5235/WESLEY, R$ 152,95) | Pagamento feito antes da edição da OS | Conciliação manual (desconto em comissão futura ou aceite), conforme política vigente. O sistema já não reduz pagos |
| CEL-04 | Média (auditabilidade) | Nenhum evento em `service_order_events` nem em `audit_logs` para as edições das 4 OS | Sem trilha de quem alterou custo/desconto, nem quando, após o lançamento (no banco dev) | Verificar em ambiente real se a edição de itens/custos grava evento. Se não gravar, registrar evento com antes/depois quando houver comissão lançada |
| CEL-05 | Info | Duplicidade 0, ajuste manual 0, sem regra 0, resíduo de arredondamento ≤ R$ 0,01 | — | Nenhuma ação |
| CEL-06 | Info (fora do escopo) | Meses jan–jul/2026 têm "sem regra calculada" alto (ex.: jan R$ 5.027,52 em 44 linhas, fev R$ 7.278,39 em 54) | Não investigado | Auditoria separada, se esses meses forem relevantes |

## Testes de regressão sugeridos

1. Unidade (`computeUnlaunchedRows`/`summarizeCommissionEstimate`): OS com registro lançado sobre base 1530 e custo atual alterado para 1515 (15%) gera a linha `over` com diferença 2,25, e a identidade `difference = over + noEntitlement − under` se mantém.
2. Unidade: desconto incluído após o lançamento (1083 → 1058, 9% com rateio por item) gera `over` com 2,24 (rateio), não 2,25. Isso fixa a semântica de arredondamento.
3. Unidade (`classifyCommissionEstimateRow`): diferença de 1 centavo classifica como `over`, e 0 classifica como `ok`. Não deve haver tolerância implícita.
4. Integração (quando a regra de negócio do CEL-01 for decidida): editar o custo de um item de OS concluída com comissão pendente produz o comportamento aprovado (aviso, recálculo ou bloqueio), e registros pagos nunca são alterados.
5. Integração (CEL-04): editar itens de OS com comissão lançada grava um evento auditável com antes/depois.

## Limitações

- Não foi possível confirmar quem fez as edições, nem como, porque a trilha de eventos e de auditoria está vazia para essas OS no banco dev.
- A análise cobre só out/2026, o período do card informado. Os outros meses não foram auditados linha a linha.
