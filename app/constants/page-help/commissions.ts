import type { HelpContent } from '../page-help'

export const commissionsHelp: HelpContent = {
  title: 'Relatório de Comissões',
  icon: 'i-lucide-badge-percent',
  purpose:
    'Mostra quanto a oficina deve e já pagou de comissão aos funcionários, e ajuda a conferir se as comissões das OS concluídas foram lançadas. Tem três visões nas abas do topo. Passe o mouse em um card para ver o detalhe.',
  sections: [
    {
      title: 'As três visões (abas)',
      icon: 'i-lucide-layout-list',
      tone: 'info',
      items: [
        'Por conclusão da OS (padrão): olha as OS concluídas no período e confere o que já foi lançado de comissão, quanto já foi pago, quanto está pendente de pagamento e o que ainda falta lançar.',
        'Por pagamento: lista as comissões já lançadas, filtradas pela vigência, que é o prazo para pagar a comissão. Aqui você paga, edita a vigência e exclui.',
        'Personalizado: a mesma lista de "Por pagamento", mas você escolhe a base da data (vigência, pagamento, conclusão ou entrada da OS) e filtra por status, pagamento e forma de pagamento da OS, e busca por nome ou número.',
        'Canceladas ficam fora dos totais. Bônus aparecem na lista, mas não entram nos cards nem nos gráficos (só comissões).'
      ]
    },
    {
      title: 'Como a vigência funciona',
      icon: 'i-lucide-calendar-range',
      items: [
        'Vigência é a data limite para pagar a comissão. Pelo padrão da oficina, é o dia 5 do mês seguinte à conclusão da OS (ou, se configurado, uma quantidade de dias corridos depois da conclusão).',
        'A regra é gravada na comissão quando ela é gerada: mudar a regra depois não altera comissões já existentes.',
        'Comissões antigas sem vigência gravada mostram a data de referência no lugar (o valor aparece com sublinhado pontilhado).',
        'Você pode editar a vigência de uma comissão pendente ou paga pelo ícone de lápis.',
        'O período do filtro (padrão: mês atual) é aplicado sobre a vigência.'
      ]
    },
    {
      title: 'Visão "Por conclusão da OS"',
      icon: 'i-lucide-clipboard-check',
      description: 'Conferência: para cada OS concluída no período, compara o que o plano de comissão prevê com o que foi lançado, e mostra quanto do lançado já foi pago. Os cards ficam em dois grupos: Lançamentos (em cima) e Conferência (embaixo).',
      images: [
        {
          src: '/help/reports/commissions-conclusao-cards.png',
          alt: 'Filtros da visão Por conclusão da OS e os cards de Lançamentos e Conferência.',
          caption: 'Filtros e cards da visão Por conclusão da OS: Lançamentos (em cima) e Conferência (embaixo).'
        },
        {
          src: '/help/reports/commissions-conclusao-estimativa.png',
          alt: 'Painel lateral Comissão estimada x lançada, com os totais e a lista de OS com diferença.',
          caption: 'O painel que abre ao clicar em Comissão estimada: estimado, lançado e diferença por OS e funcionário.'
        }
      ],
      metrics: [
        {
          label: 'Total lançado',
          icon: 'i-lucide-wallet',
          what: 'Soma do que já foi lançado (pago + pendente) nas OS do período, e quantas combinações OS × funcionário têm lançamento.',
          how: 'O detalhe mostra também o restante a lançar (estimado).',
          read: 'Clique no card para filtrar a lista só com OS que têm comissão lançada.'
        },
        {
          label: 'Comissões pagas',
          icon: 'i-lucide-hand-coins',
          what: 'Quanto do total lançado já foi pago, nas OS concluídas no período.',
          read: 'Conta pela conclusão da OS, não pelo dia do pagamento: uma OS concluída em novembro com comissão paga em dezembro aparece aqui em novembro. É o mesmo valor de comissão que entra no custo do Relatório de Lucro.'
        },
        {
          label: 'Comissões pendentes de pagamento',
          icon: 'i-lucide-hourglass',
          what: 'Quanto do total lançado ainda não foi pago, nas OS concluídas no período.',
          read: 'Pagas + Pendentes = Total lançado. No Relatório de Lucro, entram no Previsto.'
        },
        {
          label: 'Sem comissão lançada',
          icon: 'i-lucide-alert-triangle',
          what: 'Valor estimado ainda não lançado, e em quantas OS. Fica em Conferência.',
          how: 'Estimado pelas regras vigentes menos o já lançado. O detalhe separa o "Liberável agora" do "Aguardando recebimento" (conforme o modo de liberação da OS).',
          read: 'Valor estimado: muda se a OS ou o plano mudar. Clique no card para filtrar.'
        },
        {
          label: 'OS concluídas no período',
          icon: 'i-lucide-clipboard-check',
          what: 'OS Concluídas, Faturadas ou Entregues com conclusão no período que têm ao menos um funcionário com comissão a conferir.'
        },
        {
          label: 'Comissão estimada',
          icon: 'i-lucide-scale',
          what: 'Quanto de comissão as regras indicam para essas OS, comparado com o lançado.',
          how: 'Diferença = lançado − estimado.',
          read: 'Verde quando bate (ou só falta receber). Laranja quando há comissão liberável sem lançar, lançada acima do estimado ou lançada sem regra calculada: vale conferir. Clique no card para abrir o painel lateral com as OS que têm diferença, e ver quanto cada uma difere.'
        },
        {
          label: 'Tabela por OS',
          icon: 'i-lucide-table',
          what: 'Uma linha por OS (clique para expandir os funcionários) com Concluída em, Estimado, Lançado e Situação: Lançada, Parcial ou Não lançada.',
          read: 'Lançado acima do estimado costuma vir de custo ou desconto da OS alterado depois do lançamento. Reveja a OS e recalcule a comissão se for o caso.'
        }
      ]
    },
    {
      title: 'Visão "Por pagamento": filtros e cards',
      icon: 'i-lucide-filter',
      images: [
        {
          src: '/help/reports/commissions-filtros-cards.png',
          alt: 'Filtros de vigência, funcionários, status e tipo, e os quatro cards de resumo.',
          caption: 'Os filtros e os 4 cards de resumo: Total das comissões, Pagas no período, Pendentes a pagar e Funcionários.'
        }
      ],
      metrics: [
        {
          label: 'Total das comissões',
          icon: 'i-lucide-wallet',
          what: 'Soma das comissões pagas e pendentes com vigência dentro do período.',
          how: 'Pagas + Pendentes (bônus e canceladas ficam fora). O detalhe mostra os 5 funcionários com maior valor.'
        },
        {
          label: 'Pagas no período',
          icon: 'i-lucide-circle-check',
          what: 'Comissões já pagas cuja vigência cai no período filtrado.',
          read: 'O filtro é pela vigência, não pelo dia em que o pagamento foi feito. Para ver o dia do pagamento, veja a coluna Pagamento ou use a visão Personalizado com base "Pagamento da comissão".'
        },
        {
          label: 'Pendentes a pagar',
          icon: 'i-lucide-clock',
          what: 'Comissões lançadas e ainda não pagas com vigência no período.',
          how: 'O detalhe separa Vencidas (vigência anterior a hoje) e A vencer.',
          read: 'Clique no card para listar só as pendentes; clique de novo para voltar.'
        },
        {
          label: 'Funcionários',
          icon: 'i-lucide-users',
          what: 'Quantos funcionários têm comissão no período e a média por funcionário.',
          how: 'Média = total das comissões ÷ funcionários com comissão maior que zero.'
        }
      ]
    },
    {
      title: 'Gráficos',
      icon: 'i-lucide-bar-chart-2',
      images: [
        {
          src: '/help/reports/commissions-graficos.png',
          alt: 'Gráfico de barras de comissões por funcionário e gráfico de rosca por status.',
          caption: 'Comissões por funcionário (pagas em verde, pendentes em laranja) e a distribuição por status.'
        }
      ],
      metrics: [
        {
          label: 'Comissões por funcionário',
          icon: 'i-lucide-bar-chart-2',
          what: 'Quanto cada funcionário tem em comissões pagas e pendentes no período.',
          read: 'Mostra quem concentra as comissões e quem ainda tem muito a receber.'
        },
        {
          label: 'Distribuição por status',
          icon: 'i-lucide-pie-chart',
          what: 'Que parte do total já foi paga e que parte está pendente.'
        }
      ]
    },
    {
      title: 'Tabela e ações',
      icon: 'i-lucide-table',
      images: [
        {
          src: '/help/reports/commissions-tabela.png',
          alt: 'Tabela de comissões com vigência, OS, status da OS, valor, status da comissão e pagamento.',
          caption: 'A tabela de comissões, com os botões Pagar e Excluir no topo e as ações de cada linha.'
        }
      ],
      metrics: [
        {
          label: 'Colunas',
          icon: 'i-lucide-table',
          what: 'Vigência, OS (com a data de conclusão sob o número e as iniciais do funcionário; passe o mouse para ver o nome), Status da OS, Comissão (valor), Status Com. (paga ou pendente) e Pagamento (dia em que foi paga).',
          read: 'Clique nos títulos para ordenar. A lista carrega mais linhas conforme você rola.'
        },
        {
          label: 'Pagar',
          icon: 'i-lucide-credit-card',
          what: 'Marca comissões pendentes como pagas, informando a data e a conta bancária. Marque várias linhas para pagar em lote (só as pendentes são pagas).',
          read: 'Comissão pendente há mais de 45 dias pede confirmação, para você decidir em qual data registrar.'
        },
        {
          label: 'Detalhes, vigência e exclusão',
          icon: 'i-lucide-eye',
          what: 'O olho abre o detalhe da comissão; o lápis edita a vigência; a lixeira exclui.',
          read: 'Excluir uma comissão já paga exige motivo e estorna o pagamento (o valor volta ao saldo da conta). Isso não pode ser desfeito.'
        },
        {
          label: 'Exportar',
          icon: 'i-lucide-download',
          what: 'O ícone de download baixa a lista em CSV ou PDF com os mesmos filtros e ordenação.'
        }
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Quanto você ainda deve de comissão e o que está vencido.',
        'Quanto cada funcionário recebe e se a comissão está concentrada em poucos.',
        'Se alguma OS concluída ficou sem comissão lançada ou com valor diferente do esperado.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Na aba Por pagamento o período filtra a vigência. "Pagas no período" não quer dizer pagas dentro do período, e sim com prazo dentro dele.',
        'Comissão não é lucro: ela é custo. No Relatório de Lucro e na Visão Geral, entra como custo a comissão paga das OS concluídas no período (pela conclusão da OS, mesmo que paga depois); as pendentes e a lançar entram no previsto. Por isso o valor pode diferir do que você pagou no mês na visão Por pagamento.',
        'O valor "estimado" é uma conferência e não altera nada: ajustes são feitos nos planos de comissão e nas OS.',
        'Os cards não mudam com a seleção de linhas na tabela, só com os filtros.'
      ]
    }
  ]
}
