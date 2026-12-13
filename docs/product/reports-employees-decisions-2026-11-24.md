# Relatório Funcionários — decisões de produto (2026-11-24)

Origem: Q1-Q10 da seção 9 de `docs/reporting/audits/2026-11-24-employees-report-analysis.md`, decididos pelo `product-owner` por delegação do usuário. Alinhado a `reports-debtors-decisions-2026-11-24.md`, `reports-costs-decisions-2026-11-21.md`, `comissoes-vigencia-decisoes-2026-11-21.md` e `docs/architecture/comissoes-duas-visoes-plano.md`.
Diretriz do usuário: o relatório de Funcionários fica ALINHADO com os outros relatórios.
"Revisar com o dono" = default conservador, sem precedente.

## Decisões

| Q | Decisão | Justificativa |
|---|---|---|
| Q1 | Sim. Base = `COALESCE(completion_date, entry_date)` para OS concluída/faturada/entregue; legado sem conclusão cai na entrada. | Regra do usuário; igual à Visão geral e à Visão 2 de Comissões. Corrige EMP-01. |
| Q2 | Sim. Padrão = concluída, faturada, entregue. Cancelada, orçamento e em andamento ficam fora de total e contagem. Filtro de status só com esses 3. | Igual à Visão geral. Corrige EMP-02. Filtro "em andamento": revisar com o dono. |
| Q3 | Manter crédito integral por responsável, com rótulo ("OS com N responsáveis aparece em cada um"). Nunca somar entre funcionários sem dedupe por OS. Rateio na fase C. | Rateio muda todos os números: decisão do dono. Revisar com o dono. |
| Q4 | "Venda líquida" não muda de número (bruta - despesas), renomeada "antes da comissão"; comissão em card próprio; aba OS vira "Líquido após comissão". Uma definição por tela. | Evita mudar número sem decisão; elimina as três definições (EMP-03). Revisar: descontar a comissão para bater com o Resultado da Visão geral? |
| Q5 | Agora: nº de OS, ticket médio (venda/OS), comissão paga e a pagar. Fase C: ranking sem duplicar OS. Fora: período anterior e produtividade. | Dados já retornados; custo baixo. Ordem: revisar com o dono. |
| Q6 | Sim, pago x a pagar, base = conclusão da OS. Vencimento e vigência não entram agora. | Vigência depende de V4/V5 (NO-GO) e D8/D11. O rótulo deve dizer a base. |
| Q7 | Sim. Desligados no seletor, marcados "(desligado)". | OS histórica precisa ser auditável (EMP-05). Sem risco financeiro. |
| Q8 | Sem dedução nova. Venda na mesma base de valor da Visão geral. Antes do passo 2, ler se a Visão geral usa `item.total_amount` já líquido de desconto; se não, manter e registrar a divergência. | Não inventar regra. |
| Q9 | "Parcial" vira status próprio, casando com `partial`; "Pendente" = só `pending`. Conferir Visão geral/Comissões antes do passo 3 e alinhar se divergir. | Bug de casamento (a UI oferece e o badge existe), não regra nova. Revisar se a Visão geral agrupa parcial em pendente. |
| Q10 | Manter BL-04 nesta entrega. Recomendado: restringir a comissão de terceiros a quem tem `reports.commissions` antes da fase C. | Permissão exige o dono; o ranking amplia a exposição. Revisar com o dono. |

## Escopo

Aprovado: EMP-01 a EMP-07 e EMP-09 a EMP-12, abas no topo, cards em seção com hint, erro/loading, export alinhado.
Fora agora: RPC `report_employees` (só se a medição justificar, passo 5), rateio, ranking, período anterior, produtividade, vigência e "+45", mudança de permissão.

## Passos (PRs pequenos, nesta ordem)

1. Sem mudar valor: erro com "Tentar novamente"; skeleton nos cards (sem R$ 0,00 falso); cancelar resposta antiga; chips no padrão do card de OS; mapa de status com `cancelled`; seletor com desligados; aria/hint; abas no topo.
2. Base e status (Q1, Q2, Q8): ler `completion_date`, base COALESCE, status fixo nos 3 finalizados; remover Cancelada/Orçamento/Em andamento das opções; testes de fronteira.
3. Consistência (Q3, Q4, Q9; EMP-03, EMP-07): cancelada fora de `commissionRecordsForItems`; "Parcial" casado; rótulos de líquido; rodapé do export = soma das linhas; rótulo de crédito integral.
4. Cards novos (Q5, Q6): nº de OS, ticket médio, comissão paga/a pagar por conclusão.
5. Medir custo (3 meses, volume realista); decidir a RPC `report_employees` como fase própria.

Os passos 2 a 4 mudam números e exigem os testes abaixo. O passo 1 pode ir antes.

## Critérios de aceite

- **Paridade:** no mesmo período, Venda bruta dos funcionários com 1 responsável = receita da Visão geral (finalizados). Com 2+ responsáveis, o total sem duplicidade bate com a Visão geral.
- **Comissão:** lançada (pago + pendente, sem cancelada) por conclusão = Visão geral = total lançado da Visão 2 de Comissões (quando existir).
- **Aba OS:** soma das linhas = rodapé do export = card (OS com 2 responsáveis, desconto e item sem comissão).
- **Status:** OS cancelada ou orçamento fora de valor e contagem; em andamento fora.
- **Fronteira:** dia inicial e final incluídos em BRT; só `dateFrom` não vira período aberto (EMP-10); virada de mês em BRT.
- **Tenant:** id de funcionário ou OS de outra organização não retorna dado; teste de regressão obrigatório.
- **Sem N+1 novo:** o número de consultas por abertura de painel não sobe; medição registrada no passo 5.
- **Erro:** 500/400 mostra alerta com retry, nunca "Nenhuma OS encontrada"; resposta antiga não sobrescreve a nova.
- **UI:** o passo 1 não muda valor; sem scroll horizontal da página a 360 px.

## Revisar com o dono

Q3, Q4, Q5, Q9, Q10 e o filtro "em andamento".
