lt# Relatório de Custos: recomendações de decisão (A a E)

Origem: recomendação do agente `product-owner` (2026-11-21), gravada pela sessão principal a partir do resumo dele (o agente não conseguiu gravar). Base: [plano de melhorias do Custos](../reporting/audits/2026-11-21-costs-report-improvement-plan.md) e decisões já tomadas para a Visão Geral. **São recomendações, não decisões aprovadas.** O que está marcado "confirmar" precisa do responsável do produto. Fatos vêm de leitura de arquivos; nada foi executado.

| # | Pergunta | Recomendação | Situação |
|---|---|---|---|
| A | O Custos mantém "Resultado"? | Manter só como espelho da Visão Geral (mesma base e mesmo número), sem fórmula própria | D1 opção A já decidida; repetir o card: **confirmar**. Bloqueia só o card de Resultado (passos 1.4/1.5 parcial e 3.8) |
| B | Peças e materiais fora do Resultado? | Sim, como na Visão Geral (decidido em 2026-11-21; guia de migração, seção 9; `lib/utils/expense-groups.ts`) | Extensão ao Custos: **confirmar**. Não bloqueia a agrupação |
| C | Data da despesa | Pagamento (D1.6 já decidiu). Legados com `payment_date_approx`: aceitar com flag e fallback no vencimento | Aceitar legados: **confirmar** e consultar volume em produção. Bloqueia passo 2.7 e parâmetros do 2.6 |
| D | Comissões pendentes e a lançar | Entram como custo estimado, como na Visão Geral (tema C); ocultar com filtro de categoria ou busca | Extensão: **confirmar**. Bloqueia 3.8 (parte de comissões) |
| E | Campo "Comportamento" (BL-58) | Adiar. Só o Grupo foi implementado; não há coluna no banco | Não bloqueia nada |

## Pode implementar sem esperar o responsável
- 0.1: aviso de rótulo (taxa de maquininha já decidida em D1.7).
- 0.3: corrigir `availableCategories` (ignora o período).
- 1.4: agrupar por `expense_group`, separando pagas e pendentes.
- Base de receita do 1.5: data de conclusão com fallback, filtro de status só na despesa (D1.3 e D1.4 já decididas).

## Espera confirmação
- 0.2 (BL-11, lucro e margem com filtro de categoria ou busca): vale nas duas opções de A.

## Pontos a verificar
- **Divergência a corrigir nas duas telas (fato lido):** a Visão Geral usa vencimento na despesa (migração 117) e a comissão paga usa `payment_date`. A D1.6 decidiu pagamento. **Ver a auditoria de Comissões x Visão Geral (2026-11-21) antes de agir.**
- Aviso "não inclui taxa de maquininha" (D1.7) não encontrado em `app/pages/app/reports` nem em `app/components/reports`.
- Hipóteses não verificadas: cobertura de `payment_date` nos caminhos de pagamento, volume de legados sem data e CUS-14 (compra paga gerando despesa).
