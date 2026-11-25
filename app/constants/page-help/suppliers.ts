import type { HelpContent } from '../page-help'

// Ajuda do Relatório de Fornecedores. Regras conferidas em server/api/reports/suppliers.get.ts.
// Os prints de /help/reports/suppliers-*.png usam dados ilustrativos (a base demo não tem compras).
export const suppliersHelp: HelpContent = {
  title: 'Relatório de Fornecedores',
  icon: 'i-lucide-building-2',
  purpose:
    'Mostra de quais fornecedores a oficina mais comprou no período, quanto gastou com cada um, quantas compras e itens foram e quando foi a última compra. Clique no olho de um fornecedor para ver o detalhe dele.',
  sections: [
    {
      title: 'O que entra no relatório',
      icon: 'i-lucide-filter',
      tone: 'info',
      images: [
        {
          src: '/help/reports/suppliers-filtros-resumo.png',
          alt: 'Filtros de período e fornecedores e os quatro cards de resumo do relatório de Fornecedores',
          caption: 'Os filtros (período e fornecedores) valem para os 4 cards, para o gráfico e para a tabela. Os valores desta imagem são ilustrativos.'
        }
      ],
      items: [
        'O período filtra pela data da compra (a data informada no lançamento da compra). Por padrão aparece o mês atual.',
        'Entram todas as compras lançadas no período, qualquer que seja a situação do pagamento (paga ou a pagar). Compras excluídas não entram.',
        'O valor de cada compra é o total lançado nela. Devoluções ao fornecedor não são descontadas dos números mostrados aqui.',
        'Compras lançadas sem fornecedor aparecem juntas em uma linha chamada "Sem fornecedor" (sem o botão de detalhe).',
        'O filtro "Fornecedores" e a busca por nome, telefone, e-mail, contato ou documento restringem tudo: cards, gráfico e tabela.'
      ]
    },
    {
      title: 'Cards do resumo',
      icon: 'i-lucide-layout-grid',
      metrics: [
        {
          label: 'Total comprado',
          icon: 'i-lucide-badge-dollar-sign',
          what: 'Quanto a oficina gastou comprando de fornecedores no período.',
          how: 'Soma do valor total das compras com data dentro do período, dos fornecedores listados.',
          read: 'É o valor comprado, não o que já foi pago. Para ver o que está pago ou a pagar, use o Relatório de Compras.'
        },
        {
          label: 'Fornecedores ativos',
          icon: 'i-lucide-building-2',
          what: 'Quantos fornecedores diferentes tiveram pelo menos uma compra no período.',
          read: 'O grupo "Sem fornecedor", quando existe, conta como mais um nesse número.'
        },
        {
          label: 'Compras lançadas',
          icon: 'i-lucide-shopping-cart',
          what: 'Quantidade de compras registradas no período.'
        },
        {
          label: 'Itens comprados',
          icon: 'i-lucide-package',
          what: 'Soma das quantidades de todos os itens das compras.',
          how: 'Cada item entra com a sua quantidade (item sem quantidade informada conta como 1).',
          read: 'São unidades, não tipos de produto: 10 litros de óleo em um item contam 10.'
        }
      ]
    },
    {
      title: 'Gráfico Top 10 fornecedores',
      icon: 'i-lucide-bar-chart-3',
      images: [
        {
          src: '/help/reports/suppliers-grafico.png',
          alt: 'Gráfico de barras com os fornecedores de maior valor comprado',
          caption: 'Cada barra é um fornecedor; a altura é o Total comprado dele no período, em reais. A barra da esquerda é a maior.'
        }
      ],
      metrics: [
        {
          label: 'Top 10 fornecedores',
          icon: 'i-lucide-bar-chart-3',
          what: 'Os até 10 fornecedores com maior valor comprado no período, do maior para o menor.',
          how: 'Ordena pelo Total comprado, sempre, mesmo que a tabela esteja ordenada por outra coluna.',
          read: 'Barras muito desiguais indicam dependência de poucos fornecedores: se um deles falhar, a oficina sente.'
        }
      ]
    },
    {
      title: 'Tabela de fornecedores',
      icon: 'i-lucide-table',
      images: [
        {
          src: '/help/reports/suppliers-tabela.png',
          alt: 'Tabela de fornecedores com total comprado, compras, itens, ticket médio e última compra',
          caption: 'Uma linha por fornecedor. Clique no título da coluna para ordenar; o olho abre o detalhe. A linha "Sem fornecedor" não tem detalhe.'
        }
      ],
      metrics: [
        {
          label: 'Total comprado',
          icon: 'i-lucide-banknote',
          what: 'Quanto foi comprado desse fornecedor no período. A tabela já vem ordenada por esta coluna, do maior para o menor.'
        },
        {
          label: 'Compras e Itens',
          icon: 'i-lucide-shopping-cart',
          what: 'Quantas compras foram lançadas e quantas unidades vieram no total, para esse fornecedor.'
        },
        {
          label: 'Ticket médio',
          icon: 'i-lucide-receipt-text',
          what: 'Quanto, em média, cada compra desse fornecedor custou.',
          how: 'Total comprado ÷ número de compras.',
          read: 'Ticket alto com poucas compras sugere compras grandes e espaçadas; ticket baixo com muitas compras sugere reposição frequente.'
        },
        {
          label: 'Última compra',
          icon: 'i-lucide-calendar-clock',
          what: 'Data da compra mais recente desse fornecedor dentro do período filtrado.',
          read: 'Não é a última compra de toda a história: se o período termina antes, a data mostrada é a última dentro dele.'
        }
      ]
    },
    {
      title: 'Detalhe do fornecedor',
      icon: 'i-lucide-eye',
      description: 'Abre ao clicar no olho. Respeita o período e os filtros da tela.',
      images: [
        {
          src: '/help/reports/suppliers-detalhe.png',
          alt: 'Painel de detalhe de um fornecedor com totais, contatos, evolução de compras e top 5 itens',
          caption: 'Os quatro números do topo repetem a linha da tabela; abaixo vêm os contatos, a evolução dia a dia e os itens mais comprados.'
        }
      ],
      metrics: [
        {
          label: 'Evolução de compras',
          icon: 'i-lucide-trending-up',
          what: 'Gráfico de linha com o valor comprado em cada dia que houve compra desse fornecedor.',
          read: 'Dias sem compra não aparecem. Use para ver se as compras estão concentradas em poucos dias ou espalhadas.'
        },
        {
          label: 'Top 5 itens comprados',
          icon: 'i-lucide-package-search',
          what: 'Os 5 itens que mais vieram desse fornecedor, pela quantidade de unidades.',
          read: 'Itens com a mesma descrição são somados. Descrições escritas de forma diferente viram itens separados.'
        }
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Com quem você gasta mais e se está concentrado em poucos fornecedores.',
        'Quais fornecedores têm compras frequentes e quais aparecem só de vez em quando.',
        'Quais peças você mais repõe de cada fornecedor, útil para negociar preço por volume.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Este relatório mostra o que foi comprado, não o que foi pago. Compra a prazo entra pelo valor total na data da compra.',
        'Se muitas compras estão em "Sem fornecedor", o cadastro das compras está incompleto: informe o fornecedor ao lançar para o relatório ficar fiel.',
        'O mesmo fornecedor cadastrado duas vezes (com nomes diferentes) aparece em linhas separadas e divide o total.',
        'Só as compras do período entram: compare períodos do mesmo tamanho para tirar conclusões.'
      ]
    }
  ]
}
