import type { HelpContent } from '../page-help'

export const costsHelp: HelpContent = {
  title: 'Relatório de Custos',
  icon: 'i-lucide-receipt',
  purpose:
    'Mostra quanto a oficina gastou no período, em quais categorias, e quanto ainda falta pagar. Separa o que é custo de verdade (peças, contas, comissões) das saídas de dinheiro que não são custo (retirada do sócio, investimento, dívidas). Passe o mouse (ou toque) em um card para ver o detalhe dele.',
  sections: [
    {
      title: 'Como os períodos e filtros funcionam',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      images: [
        {
          src: '/help/reports/costs-filters.png',
          alt: 'Filtros do relatório de custos: período, categorias e status',
          caption: 'Período, Categorias e Status mudam todos os cards, gráficos e a lista de categorias.'
        }
      ],
      items: [
        'Despesa paga entra pela data de pagamento (as antigas, sem essa data, usam o vencimento).',
        'Despesa ainda não paga entra pelo vencimento. Pendente, parcial e vencida aparecem juntas como "Pendentes".',
        'Comissão lançada e ainda não paga entra como "a pagar" pelo prazo de pagamento (vigência).',
        'Despesas canceladas nunca entram.',
        'O custo das peças das ordens de serviço (OS) usa a data de conclusão da OS (as antigas sem data usam a entrada) e só conta OS Concluídas, Faturadas ou Entregues.',
        'O filtro de Categorias, o de Status e a busca valem para as despesas. Quando algum deles está ativo, o card "Peças das ordens" mostra "—", porque peça de OS não é um lançamento financeiro.'
      ]
    },
    {
      title: 'Custos pagos no período',
      icon: 'i-lucide-receipt',
      images: [
        {
          src: '/help/reports/costs-kpis.png',
          alt: 'Cards de custos pagos e de valores a pagar e outras saídas',
          caption: 'Linha de cima: custos já pagos e o total. Linha de baixo: o que ainda vai sair e o que saiu mas não é custo.'
        }
      ],
      metrics: [
        {
          label: 'Peças das ordens',
          icon: 'i-lucide-package',
          what: 'Quanto as peças e itens usados nas OS finalizadas custaram para a oficina.',
          how: 'Soma do custo das OS Concluídas, Faturadas ou Entregues com data de conclusão no período.',
          read: 'Não é a compra de peças no Financeiro: é o custo das peças das OS. Por isso a compra de peças aparece em "Outras saídas pagas" e não é somada duas vezes.'
        },
        {
          label: 'Despesas pagas',
          icon: 'i-lucide-wallet',
          what: 'Contas da oficina já pagas no período (aluguel, luz, impostos, terceirizados etc.).',
          how: 'Despesas do Financeiro com status Pago, pela data de pagamento. Não inclui comissões nem as saídas que não são custo.',
          read: 'Abra o card para ver o valor por grupo de despesa.'
        },
        {
          label: 'Comissões pagas',
          icon: 'i-lucide-hand-coins',
          what: 'Comissões já pagas aos funcionários.',
          how: 'O pagamento da comissão vira uma despesa e conta na data em que foi pago.'
        },
        {
          label: 'Custo total pago',
          icon: 'i-lucide-calculator',
          what: 'Tudo o que já foi gasto como custo no período.',
          how: 'Peças das ordens + Despesas pagas + Comissões pagas. É o mesmo valor de "Gastos pagos" na Visão Geral para o mesmo período.',
          read: 'Com filtros ativos, as peças ficam de fora e o total passa a ser só despesas + comissões, então deixa de bater com a Visão Geral.'
        }
      ]
    },
    {
      title: 'Despesas pagas: fixas x variáveis',
      icon: 'i-lucide-scale',
      metrics: [
        {
          label: 'Despesas fixas pagas e variáveis pagas',
          icon: 'i-lucide-scale',
          what: 'As "Despesas pagas" do card acima separadas pelo comportamento da categoria: fixas (valor parecido todo mês, como aluguel) e variáveis (mudam com o movimento).',
          how: 'Cada despesa segue o Comportamento da categoria dela (Financeiro > Categorias). Fixas + Variáveis = Despesas pagas. Não entram comissões nem as saídas que não são custo.',
          read: 'As fixas mostram o mínimo que a oficina precisa pagar todo mês, mesmo com pouco movimento. Passe o mouse para ver o detalhe de cada card.'
        }
      ]
    },
    {
      title: 'A pagar e outras saídas',
      icon: 'i-lucide-arrow-left-right',
      metrics: [
        {
          label: 'Despesas a pagar',
          icon: 'i-lucide-clock',
          what: 'Contas que ainda não foram pagas e vencem no período.',
          how: 'Despesas Pendentes, Parciais ou Vencidas pelo vencimento, de qualquer grupo. Em despesa parcial conta o valor total do lançamento. Não inclui comissões.',
          read: 'Inclui também contas que não são custo (como parcela de empréstimo), pois ainda vão sair do caixa.'
        },
        {
          label: 'Comissões a pagar',
          icon: 'i-lucide-hourglass',
          what: 'Comissões lançadas e ainda não pagas, com prazo de pagamento no período.',
          how: 'Mesmo valor de "Pendentes a pagar" no relatório de Comissões.'
        },
        {
          label: 'Outras saídas pagas',
          icon: 'i-lucide-arrow-up-right',
          what: 'Dinheiro que saiu no período mas não é custo do serviço.',
          how: 'Despesas pagas em categorias marcadas como fora do lucro (campo "Entra no lucro?" em Financeiro > Categorias). Por padrão: Retirada do sócio, Investimento, Dívidas e financiamentos e Peças e materiais.',
          read: 'É informativo e não entra no Custo total pago. Abra o card para ver o valor por grupo.'
        }
      ]
    },
    {
      title: 'Gráficos',
      icon: 'i-lucide-chart-no-axes-combined',
      images: [
        {
          src: '/help/reports/costs-charts.png',
          alt: 'Rosca de custos por categoria e gráfico de evolução dos últimos 12 meses',
          caption: 'À esquerda, a divisão por categoria; à direita, a evolução mês a mês com pagos, a pagar e outras saídas.'
        }
      ],
      metrics: [
        {
          label: 'Custos por categoria',
          icon: 'i-lucide-pie-chart',
          what: 'Como o total lançado se divide entre as categorias.',
          how: 'Soma de pagos + a pagar de cada categoria, no período. Mostra as 6 maiores e junta o restante em "Outras". O valor no centro é a soma de tudo o que aparece, inclusive saídas que não são custo.',
          read: 'Por isso o total da rosca é maior que o "Custo total pago". Use as etiquetas "Não é custo" nos cards de categoria para separar o que é custo de verdade.'
        },
        {
          label: 'Evolução dos custos',
          icon: 'i-lucide-trending-down',
          what: 'Os últimos 12 meses, mês a mês, em barras empilhadas.',
          how: 'Vermelho: custo pago. Laranja: custo a pagar. Cinza: outras saídas (grupos que não são custo, pagas ou não). Usa as mesmas datas do restante da tela e segue os filtros de categoria, status e busca, mas não o filtro de período.',
          read: 'Compare meses para ver se o custo está subindo. O mês atual pode ter muito "a pagar" porque as contas ainda não venceram ou não foram pagas.'
        }
      ]
    },
    {
      title: 'Categorias e detalhes',
      icon: 'i-lucide-layers',
      images: [
        {
          src: '/help/reports/costs-categories.png',
          alt: 'Cards de categorias com valor total, percentual e barra de pago e a pagar',
          caption: 'Cada card mostra o total da categoria, a parcela do total e a barra vermelha (pago) e laranja (a pagar).'
        },
        {
          src: '/help/reports/costs-detail.png',
          alt: 'Painel com os lançamentos de uma categoria',
          caption: 'Ao clicar em um card, o painel lista os lançamentos da categoria, com abas Todos, Pagos e Pendentes.'
        }
      ],
      metrics: [
        {
          label: 'Card de categoria',
          icon: 'i-lucide-layout-grid',
          what: 'O valor de cada categoria de despesa no período.',
          how: 'Total = pago + a pagar. "% do total" é a parte da categoria sobre tudo o que o relatório lista (inclusive saídas que não são custo). A etiqueta mostra o grupo; "Não é custo" marca categorias fora do lucro.',
          read: 'Use "Buscar" (categoria ou descrição) e a ordenação para achar o que mais pesa. Comissões de funcionários aparecem como categoria própria.'
        },
        {
          label: 'Painel de lançamentos',
          icon: 'i-lucide-list',
          what: 'Cada lançamento que compõe a categoria.',
          how: 'Mostra "Pago em" (data do pagamento) para o que foi pago e "Vence em" para o que está pendente, além de parcelas e recorrência.',
          read: 'Útil para conferir um valor suspeito: se o total parece alto, procure aqui o lançamento repetido ou duplicado.'
        }
      ]
    },
    {
      title: 'Armadilhas comuns',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Custo total pago não é o mesmo que o total da rosca: a rosca inclui valores a pagar e saídas que não são custo.',
        'Despesa paga em um mês e vencida em outro aparece no mês do pagamento; a pendente aparece no mês do vencimento.',
        'A pagar usa o vencimento e conta o valor total mesmo em despesa parcial.',
        'Este relatório mostra gastos, não lucro. Para saber o resultado, use a Visão Geral ou o relatório de Lucro.'
      ]
    },
    {
      title: 'Dicas',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Para ver só o que ainda falta pagar, filtre Status por "Pendentes".',
        'Classifique as despesas no grupo certo no Financeiro: é o grupo que decide se algo é custo ou apenas saída de dinheiro.',
        'Compare o Custo total pago com o faturamento da Visão Geral para saber se os custos estão acompanhando as vendas.'
      ]
    }
  ]
}
