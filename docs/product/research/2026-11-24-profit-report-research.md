# Pesquisa: relatório de Lucro (DRE / lucratividade) — 2026-11-24

Autor: product-researcher (texto gravado pelo agente principal a partir do hand-back). [E] = evidência de fonte pública (majoritariamente páginas de fornecedores, viés comercial); [H] = hipótese a validar.

## 1. KPIs e seções recorrentes
- DRE gerencial simplificada: receita bruta, deduções, receita líquida, custos variáveis, margem de contribuição, custos fixos, resultado. [E] Conta Azul, Omie, Sebrae.
- Margem bruta % = lucro bruto / receita líquida. [E] Razonet. Margem operacional/líquida. [E] Omie.
- Ponto de equilíbrio = custos fixos / margem de contribuição unitária. [E] Sebrae.
- Custo fixo x variável. [E] Sebrae.
- Previsto x Realizado por categoria, com detalhamento dos lançamentos. [E] Omie.
- Comparativos com ano anterior / período anterior (valor e %), mesmo regime nos dois períodos. [E] QuickBooks, Xero.
- Lucro por serviço, cliente ou funcionário. [E] Actana (oficinas).
- Lucro não é caixa. [E] Razonet, Omie.
- Projeção de fechamento do mês (realizado + previsto em aberto). [H] sem fonte direta.

## 2. Gráficos por insight
- Cascata (receita -> lucro) para o mês. [E] Domo, insightsoftware; só para mudanças cumulativas de um total (amCharts).
- Bullet chart: realizado x meta/previsto por KPI. [E] Tableau, Domo. [H] combinar com sparkline/anual.
- Barras empilhadas: composição de custos por mês (anual). [H]
- Linha: margem % e lucro mês a mês, com ano anterior sobreposto. [H]
- Donut: composição de custos, só com até ~5 categorias. [H]
- Tabela DRE Previsto | Realizado | Δ | Δ% com drill-down. [E] Omie, QuickBooks. Maior valor.
- Heatmap (margem mês x serviço/categoria), small multiples. [H] nice-to-have.

## 3. Essencial x nice-to-have
Essencial: mês com DRE previsto x realizado e variação, lucro e margem bruta, ponto de equilíbrio e % atingido, fixo x variável, lançamentos que compõem cada total; ano com lucro e margem em 12 colunas + total, comparação com ano anterior; regime (caixa/competência) explícito.
Nice-to-have: projeção de fechamento, lucro por serviço/mecânico/cliente, heatmap, período arbitrário, exportação agendada, benchmarks (sem fonte confiável).

## 4. Oportunidades priorizadas (hipóteses; sem aprovação de backlog)
| # | Oportunidade | Valor | Esforço | Confiança |
|---|---|---|---|---|
| 1 | Visão mensal DRE previsto x realizado com drill-down | Alto | Médio | Alta |
| 2 | Ponto de equilíbrio e margem bruta no mês | Alto | Baixo | Alta |
| 3 | Cascata receita -> lucro no mês | Médio-alto | Baixo-médio | Média |
| 4 | Visão anual lucro/margem por mês + comparação ano anterior | Alto | Médio | Alta |
| 5 | Bullet charts de metas | Médio | Baixo | Média |
| 6 | Projeção de fechamento do mês | Alto | Médio | Média (sem fonte) |
| 7 | Lucro por serviço/OS | Alto p/ oficinas | Alto | Média |
| 8 | Heatmap / small multiples | Baixo-médio | Médio | Baixa |

## 5. Lacunas
Nibo (orçado x realizado), Xero (margem bruta), Tiny/Bling/Zoho não pesquisados; sem guia independente de escolha de gráfico; sem benchmark de oficinas.

## Fontes
Conta Azul (contaazul.com/relatorios, /blog/relatorios-gerenciais/); Omie (blog DRE gerencial, relatórios mensais, orçamento empresarial, ajuda DRE, ajuda previsto x realizado); Razonet DRE; Serasa Experian PME DRE; Sebrae ponto de equilíbrio (nacional e PR); QuickBooks P&L comparison; Xero productideas; Actana; Domo (waterfall, bullet); insightsoftware; amCharts; Datawrapper; Tableau.
