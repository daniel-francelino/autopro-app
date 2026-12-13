# Despesas fixas e o mínimo que a oficina precisa: análise

- Data: 2026-11-26. Status: **proposta para decisão do dono**. Nada foi implementado nem alterado no banco.
- Pergunta: agrupar despesas fixas (aluguel e similares) para entender o mínimo que o estabelecimento precisa faturar.
- Evidência: código lido (`lib/utils/expense-groups.ts`, migrations 021 e 116, `docs/product/reports-audit-backlog-2026-11-16.md`) e consulta de leitura ao banco de desenvolvimento (uma organização de demonstração; **valores ilustram, não provam o comportamento de clientes reais**).

## 1. O que já existe

| Item | Situação |
|---|---|
| Grupos de despesa (13) em `financial_categories.expense_group` | Existe. `facilities_utilities` (aluguel, água, luz), `administrative`, `personnel`, `operational`, `taxes_fees`, `marketing` etc. |
| Campo "Comportamento" (Fixa, Variável, Sem classificação) | **Decidido em 2026-11-16 (BL-58, formato B2) e nunca implementado.** Só o "Grupo" foi feito. |
| Recorrência (`recurrence`: monthly, annual) em `financial_transactions` | Existe por lançamento, mas não é confiável como sinal de "fixo" (ver 2). |
| Ponto de equilíbrio / fixo x variável | Marcado como fora do MVP em `annual-report-spec.md` (D-05) e `profit-report-spec.md` (Q6, Fase 2). |

## 2. Por que não dá para deduzir "fixo" sozinho

Dados do banco de dev (despesas pagas em Resultado desde maio/2026, sem comissões):

| Grupo / categoria | Lançamentos | Marcados recorrentes | Média/mês | Variação do valor (desvio ÷ média) |
|---|---|---|---|---|
| Administrativo / "CUSTO FIXO" | 85 | 59 | R$ 4.378 | 1,03 |
| Pessoal / "Salários" | 40 | 23 | R$ 8.472 | 0,77 |
| Pessoal / "CUSTO COM PESSOAL" | 38 | 31 | R$ 1.516 | 0,54 |
| Terceirizado | 62 | 10 | R$ 10.605 | 1,14 |
| Impostos | 19 | 18 | R$ 873 | 0,42 |

- **Por recorrência:** na base inteira, "Salários" tem 2.090 lançamentos e só 90 marcados recorrentes. Quem lança sem marcar a recorrência some do "fixo".
- **Por valor parecido:** até uma categoria que o cliente chamou de "CUSTO FIXO" varia muito (1,03). Ela é um balde de coisas diferentes.
- **Por grupo:** grupos misturam as duas naturezas. Em Pessoal há salário (fixo) e bônus (variável). Em Impostos e taxas há imposto mensal (fixo) e taxa de cartão (variável). Operacional mistura limpeza (fixo) e combustível (variável).
- Conclusão: a classificação precisa ser **uma decisão explícita do dono por categoria**, não uma dedução.

## 3. Recomendação

**Implementar o "Comportamento" na categoria (a decisão já tomada em BL-58)**, com três valores: Fixa, Variável, Sem classificação (padrão).

- Categorias padrão vêm pré-classificadas com uma sugestão (abaixo); as personalizadas nascem "Sem classificação" e a tela avisa, como já faz com o Grupo.
- Sugestão inicial das categorias padrão (**o dono confirma**): Aluguel, Salários, Impostos e administrativas = Fixa; Fornecedores, terceirizados e taxas de cartão = Variável; Marketing e Outros = Sem classificação até decidir.
- Sem campo por lançamento nesta fase. Exceção pontual por lançamento fica para depois, se aparecer a necessidade.

### Mínimo necessário (ponto de equilíbrio)

- **Despesas fixas do mês** = despesas pagas em Resultado classificadas como Fixa, sem comissões.
- **Margem de contribuição %** = (Receita − Peças − Comissões − Despesas variáveis) ÷ Receita.
- **Faturamento mínimo** = Despesas fixas ÷ Margem de contribuição %. Se a margem de contribuição for zero ou negativa, mostrar "—" (nunca dividir).
- **Cobertura** = Receita realizada ÷ Faturamento mínimo (acima de 100% = passou do mínimo).
- Peças e comissões já são variáveis por definição do sistema.

### Dois níveis de "mínimo" (decisão do dono)

Pró-labore/retirada e dívidas ficam hoje **fora do Resultado**, mas o dono precisa pagar. Na base de dev, pró-labore soma R$ 369 mil e empréstimos R$ 202 mil, mais que várias despesas de Resultado. Proposta:

1. **Mínimo operacional:** só as fixas que estão no Resultado.
2. **Mínimo para fechar o caixa:** operacional + dívidas e financiamentos + retirada do sócio (fixa, quando o dono considerar).

## 4. Armadilhas

- **Despesa por data de pagamento é irregular:** aluguel pago duas vezes no mesmo mês ou atrasado distorce o fixo. Mostrar também a **média dos últimos 3 meses fechados**, e usar a média no cálculo do mínimo.
- **Categoria sem classificação:** mostrar quanto do total de despesas ainda não está classificado, para o dono não confiar num mínimo incompleto.
- **Mudar a classificação muda o histórico dos relatórios novos** (são só leitura; não altera lucro).
- **Comissão** é variável, mas pode ter parcela fixa por regra do funcionário. Tratar toda comissão como variável nesta fase.
- Aviso na tela de que o valor é estimativa e depende da classificação.

## 5. Onde apareceria

| Local | O que |
|---|---|
| Lucro > Mensal, "Despesas por grupo" | Dividir em Fixas, Variáveis e Sem classificação (por grupo dentro de cada). |
| Lucro > Mensal, novo card/grupo "Mínimo necessário" | Despesas fixas (mês e média), Margem de contribuição, Faturamento mínimo, Cobertura. |
| Lucro > Anual | Fase 2: coluna de Despesas fixas e linha do faturamento mínimo no gráfico. |
| Cadastro de categorias | Campo Comportamento ao lado do Grupo; aviso das sem classificação. |
| Ajuda lateral e prints | Atualizar junto. |

## 6. Impacto técnico (estimativa, não executada)

- Migration: coluna `behavior` em `financial_categories` com CHECK (`fixed`, `variable`, `unclassified`), padrão `unclassified`, classificação das padrão. Rollback manual em `supabase/rollbacks/`.
- A lista de categorias padrão existe em dois lugares que precisam ficar iguais: `server/utils/financial-category-defaults.ts` e `supabase/functions/stripe-webhook/index.ts` (exige redeploy da função).
- RPC `report_overview` / `report_profit_monthly_extras`: agregar despesas pagas e a pagar também por comportamento (extensão da RPC existente, sem criar outra regra de lucro).
- API de categorias e `FormModal.vue`: novo campo. Testes: paridade (Fixas + Variáveis + Sem classificação = Despesas pagas), divisão por zero, tenant.
- Tamanho: médio. Sem mudar nenhum número de lucro existente.

## 7. Decisões que dependem do dono

1. Confirmar a classificação sugerida das categorias padrão (Marketing, Outros e Operacional ficam em aberto).
2. O "mínimo" inclui pró-labore e dívidas (nível 2) ou só o operacional (nível 1)? Mostrar os dois é a sugestão.
3. Usar média dos últimos 3 meses ou o mês corrente no cálculo do mínimo?
4. Comissão toda variável nesta fase?
5. Granularidade: por categoria (recomendado) ou também por lançamento?

## 8. Limites

- Valores vêm de uma organização de demonstração local; refazer a consulta com dados reais antes de decidir mapeamentos.
- Fórmula do ponto de equilíbrio é a convencional de contribuição; não há definição oficial do dono no repositório.
