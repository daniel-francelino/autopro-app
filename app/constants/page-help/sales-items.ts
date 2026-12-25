import type { HelpContent } from '../page-help'

// Ajuda do relatório Itens Vendidos (/app/reports/sales-items).
// Regras conferidas em server/api/reports/sales-items.get.ts e server/utils/sales-items-scope.ts.
export const salesItemsHelp: HelpContent = {
  title: 'Relatório de Itens Vendidos',
  icon: 'i-lucide-list-checks',
  purpose:
    'Mostra, item por item (peças e serviços) ou OS por OS, quanto foi vendido, quanto custou e quanto de comissão foi lançada. Serve para saber o que mais vende, o que dá resultado e se a comissão está batendo com o esperado.',
  sections: [
    {
      title: 'Como o período e as visões funcionam',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      images: [
        {
          src: '/help/reports/sales-items-filtros.png',
          alt: 'Abas Por OS concluída e Personalizado, e os filtros do relatório',
          caption: 'As duas abas no topo mudam o que o período significa; os filtros abaixo refinam a lista e os cards.'
        }
      ],
      items: [
        'Aba "Por OS concluída" (padrão): só entram OS Concluídas, Faturadas ou Entregues, e o período usa a data de conclusão (se a OS não tiver, usa a data de entrada). Não há filtro de status da OS.',
        'Aba "Personalizado": o período usa a data de entrada da OS e você escolhe os status. Sem escolher nenhum, entram todos (inclusive abertas, em andamento e canceladas).',
        'Orçamentos nunca entram, em nenhuma aba.',
        'Os cards do topo e a tabela seguem exatamente os mesmos filtros. A busca por texto também muda os cards, pois eles somam o que está na lista.',
        'O botão de pacote/documento na barra da tabela alterna entre ver uma linha por item ou uma linha por OS (itens somados).'
      ]
    },
    {
      title: 'Filtros',
      icon: 'i-lucide-sliders-horizontal',
      items: [
        'Cliente, Funcionário e OS: mostram só as OS (e itens) correspondentes. No Funcionário, só ficam os itens em que ele é responsável.',
        'Categoria: filtra pela categoria do item (ou do produto cadastrado, se o item não tiver).',
        'Custo: "Somente com custo" ou "Somente sem custo" (custo total do item maior que zero ou não).',
        'Origem do custo: "Informado na OS", "Cadastro do produto" (usado quando a OS não trouxe custo) ou "Não informado".',
        'Status do pagamento e Forma de pagamento da OS: olham o que está registrado na OS.',
        'Busca da tabela: procura em item, número da OS, cliente, responsável e categoria.'
      ]
    },
    {
      title: 'Cards do resumo',
      icon: 'i-lucide-layout-grid',
      images: [
        {
          src: '/help/reports/sales-items-cards.png',
          alt: 'Cards Venda bruta, Custos das peças, OS no período, Quantidade vendida, Comissão lançada e Comissão estimada',
          caption: 'Seis cards em duas linhas: Vendas, e Comissão e resultado. Passe o mouse para ver a explicação de cada um.'
        }
      ],
      metrics: [
        {
          label: 'Venda bruta',
          icon: 'i-lucide-banknote',
          what: 'Quanto os itens listados venderam.',
          how: 'Soma do valor dos itens. O desconto da OS é dividido entre os itens na proporção do valor de cada um, então a soma fecha com o valor final da OS.',
          read: 'Na aba "Por OS concluída", com o mesmo período e sem outros filtros, deve bater com o Faturamento da Visão Geral. Não é dinheiro recebido.'
        },
        {
          label: 'Custos das peças',
          icon: 'i-lucide-wallet-cards',
          what: 'Quanto as peças dos itens custaram.',
          how: 'Custo gravado no item da OS × quantidade. Se o item não tem custo, usa o custo do cadastro do produto. Não inclui comissão.',
          read: 'Itens sem custo em nenhum dos dois lugares contam R$ 0,00 e deixam o resultado parecer melhor do que é. Use o filtro "Origem do custo: Não informado" para achá-los.'
        },
        {
          label: 'OS no período',
          icon: 'i-lucide-clipboard-list',
          what: 'Quantas OS diferentes têm itens dentro dos filtros, com o total de itens logo abaixo.'
        },
        {
          label: 'Quantidade vendida',
          icon: 'i-lucide-package',
          what: 'Soma das quantidades de todos os itens listados.',
          read: 'Mistura peças e serviços: uma hora de serviço e uma peça contam 1 cada.'
        },
        {
          label: 'Comissão lançada',
          icon: 'i-lucide-wallet',
          what: 'Comissão já registrada (paga ou pendente) para os itens listados.',
          how: 'Vem dos lançamentos de comissão de cada OS, distribuídos entre os itens. Comissões canceladas ficam fora. Se você filtrar por funcionário, conta só a parte dele.',
          read: 'OS sem comissão lançada contam R$ 0,00. Não é a comissão que deveria existir: para isso veja o card seguinte.'
        },
        {
          label: 'Comissão estimada',
          icon: 'i-lucide-scale',
          what: 'Quanto de comissão as regras vigentes indicam para as OS concluídas do período, comparado com o que foi lançado.',
          how: 'Aparece só na aba "Por OS concluída". Usa o mesmo cálculo da tela de Comissões "Por conclusão da OS". Diferença = lançado − estimado.',
          read: 'Clique no card para listar OS por OS. "Aguardando recebimento" é esperado; "Lançado a mais" ou "Sem regra calculada" pedem conferência. Este card respeita só o período e o funcionário escolhidos, não os demais filtros.'
        }
      ]
    },
    {
      title: 'Estimado x lançado, OS por OS',
      icon: 'i-lucide-scale',
      images: [
        {
          src: '/help/reports/sales-items-estimativa.png',
          alt: 'Painel Comissão estimada x lançada com totais e lista de OS por funcionário',
          caption: 'Painel aberto ao clicar no card Comissão estimada: totais no topo e, abaixo, cada OS com o estimado, o lançado e a diferença por funcionário.'
        }
      ],
      items: [
        'Os três totais do topo são Estimado, Lançado e Diferença (lançado − estimado). Diferença negativa quer dizer que há comissão a lançar.',
        'Os filtros em forma de etiqueta (Com diferença, Falta lançar, Lançado a mais, Sem regra calculada, Aguardando recebimento, Conferido) mostram só as OS daquele tipo.',
        '"Falta lançar": a comissão já poderia ter sido lançada e não foi. "Aguardando recebimento": a regra espera o pagamento da OS. "Lançado a mais": lançou-se mais do que a regra atual indica. "Sem regra calculada": há lançamento, mas nenhuma regra gera comissão para esse funcionário.',
        'Se a lista for muito grande, aparece um aviso de "Lista parcial".'
      ]
    },
    {
      title: 'Colunas da tabela',
      icon: 'i-lucide-table',
      images: [
        {
          src: '/help/reports/sales-items-tabela.png',
          alt: 'Tabela de itens vendidos com colunas Cliente, OS, Item, Responsável, Custo, Comissão e Valor',
          caption: 'Tabela na visão por item. Ao lado do olho, o ícone de seta abre a OS em outra aba.'
        }
      ],
      metrics: [
        {
          label: 'Cliente, OS e Item',
          icon: 'i-lucide-user',
          what: 'Quem comprou, em qual OS e o que foi vendido. Na visão por OS, a coluna Item vira a quantidade de itens da OS.'
        },
        {
          label: 'Responsável',
          icon: 'i-lucide-users',
          what: 'Funcionários ligados ao item (iniciais; passe o mouse para ver o nome).',
          read: 'Se a OS tem mais de um responsável, todos aparecem.'
        },
        {
          label: 'Custo',
          icon: 'i-lucide-wallet-cards',
          what: 'Custo das peças do item (em vermelho).'
        },
        {
          label: 'Comissão',
          icon: 'i-lucide-hand-coins',
          what: 'Comissão lançada atribuída ao item.',
          read: 'Quando há comissão lançada para a OS, o valor é repartido entre os itens e a soma fecha com o lançado.'
        },
        {
          label: 'Valor',
          icon: 'i-lucide-banknote',
          what: 'Valor de venda do item (em verde), já com a parte do desconto da OS.'
        },
        {
          label: 'Olho (detalhe)',
          icon: 'i-lucide-eye',
          what: 'Abre o detalhe com Valor da venda, Custos das peças, Comissão lançada, ganho do item, a origem do custo e todos os itens da OS.',
          how: 'Ganho = valor − custo das peças − comissão lançada.'
        }
      ]
    },
    {
      title: 'Aba Anual',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      items: [
        'Mostra mês a mês a Venda, o Custo das peças, a Comissão lançada e o Ganho líquido do ano, com filtro por funcionário e categoria.',
        'A venda do funcionário é a dos itens em que ele participou: quem tem comissão no item ou, sem comissão nele, os responsáveis da OS. Itens compartilhados contam para cada participante.',
        'Ganho líquido não é lucro: despesas fixas e variáveis não entram.',
        'A comissão inclui a pendente. A aba Anual do Lucro usa só a paga, por isso os valores podem ser diferentes.',
        'Clique em um mês para ver os itens na aba Por OS concluída.'
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Quais peças e serviços mais vendem (ordene por Valor) e quais têm custo alto em relação ao preço.',
        'Quanto cada funcionário vendeu e quanto de comissão gerou.',
        'Se a comissão lançada está de acordo com as regras (card Comissão estimada).',
        'Itens sem custo informado, que escondem margem real.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Venda bruta não é dinheiro recebido nem lucro: veja Faturamento e Lucro na Visão Geral.',
        'Uma OS com vários responsáveis aparece inteira para cada um quando você filtra por funcionário. Não some os valores entre funcionários.',
        'Na aba Personalizado sem filtro de status, OS abertas e canceladas entram nos totais. Escolha os status antes de tirar conclusões.',
        'Compare períodos do mesmo tamanho e sempre na mesma aba: as duas abas usam datas diferentes (conclusão x entrada).'
      ]
    }
  ]
}
