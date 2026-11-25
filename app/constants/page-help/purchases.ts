import type { HelpContent } from '../page-help'

export const purchasesHelp: HelpContent = {
  title: 'Relatório de Compras',
  icon: 'i-lucide-shopping-cart',
  purpose:
    'Mostra o que a oficina comprou de fornecedores no período, quanto já foi pago e quanto ainda está pendente, com o ranking dos fornecedores e a lista das notas de compra.',
  sections: [
    {
      title: 'Como o período e os filtros funcionam',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      images: [
        {
          src: '/help/reports/purchases-filtros-cards.png',
          alt: 'Filtros de período, status do pagamento e fornecedores, e os três cards de totais',
          caption: 'Os filtros mudam os três cards, os gráficos e a tabela ao mesmo tempo.'
        }
      ],
      items: [
        'O período usa a data da compra (a data em que a compra foi registrada), incluindo o primeiro e o último dia escolhidos.',
        'Status do pagamento: Pago, Pendente ou Vencido. Uma compra não paga vira Vencida quando a data de vencimento já passou; se vence hoje, ainda é Pendente.',
        'Fornecedores: você pode marcar um ou mais. Sem marcar, entram todos.',
        'A busca da tabela procura pelo nome do fornecedor ou pelo número da nota fiscal.',
        'Compras excluídas não aparecem.'
      ]
    },
    {
      title: 'Cards de totais',
      icon: 'i-lucide-wallet',
      metrics: [
        {
          label: 'Total comprado',
          icon: 'i-lucide-shopping-cart',
          what: 'Quanto a oficina comprou no período.',
          how: 'Soma do valor total das compras que passam pelos filtros.',
          read: 'É o valor bruto das notas. Devoluções ao fornecedor não são descontadas neste número.'
        },
        {
          label: 'Total pago',
          icon: 'i-lucide-circle-check',
          what: 'Quanto dessas compras já foi quitado.',
          how: 'Soma do valor total das compras com status Pago.',
          read: 'Só conta como pago o que está com status Pago. Um pagamento parcial não entra aqui: a compra inteira fica em Pendente.'
        },
        {
          label: 'Pendente',
          icon: 'i-lucide-clock',
          what: 'Quanto ainda falta pagar aos fornecedores.',
          how: 'Total comprado − Total pago. Inclui compras vencidas e a vencer.',
          read: 'Esta tela não separa vencido de a vencer nos cards. Use o filtro Status "Vencido" para ver só o atrasado.'
        }
      ]
    },
    {
      title: 'Gráficos',
      icon: 'i-lucide-chart-no-axes-combined',
      metrics: [
        {
          label: 'Top 10 fornecedores',
          icon: 'i-lucide-building-2',
          what: 'Os fornecedores para os quais você mais comprou no período.',
          how: 'Soma do valor das compras por fornecedor, das 10 maiores. Compras sem fornecedor ficam agrupadas como "Sem fornecedor".',
          read: 'Mostra onde o dinheiro está concentrado e ajuda a negociar prazo e desconto com os principais fornecedores.'
        },
        {
          label: 'Compras por dia',
          icon: 'i-lucide-trending-up',
          what: 'O valor comprado em cada dia do período.',
          how: 'Soma das compras por data de compra; dias sem compra aparecem com zero.',
          read: 'Os picos mostram dias de reposição grande de estoque. Em períodos muito longos o eixo de datas fica apertado; prefira um mês ou um trimestre.'
        }
      ]
    },
    {
      title: 'Tabela de compras',
      icon: 'i-lucide-table',
      metrics: [
        {
          label: 'Lista de notas',
          icon: 'i-lucide-list',
          what: 'Cada compra do período, com fornecedor, data, nota fiscal, total e status do pagamento.',
          how: 'Dá para ordenar por Fornecedor, Data, Nota fiscal, Total ou Status. O botão de download exporta em CSV ou PDF respeitando os filtros atuais.',
          read: 'Use para conferir uma nota específica ou localizar compras vencidas antes que gerem juros.'
        }
      ]
    },
    {
      title: 'Armadilhas comuns',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Compra é diferente de custo: o custo das peças aparece no relatório de Custos, pelas OS finalizadas, e não pela data da compra.',
        'O período é pela data da compra, não pela data do pagamento. Uma compra de março paga em abril continua em março.',
        'Se o relatório estiver vazio, confira se o período e os filtros de status e fornecedor não estão escondendo as compras.'
      ]
    },
    {
      title: 'Dicas',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Filtre Status por "Vencido" no começo da semana para pagar o que está atrasado.',
        'Preencha o número da nota fiscal ao cadastrar a compra: ele é a forma mais rápida de achá-la na busca.'
      ]
    }
  ]
}
