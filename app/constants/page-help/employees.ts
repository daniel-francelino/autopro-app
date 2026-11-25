import type { HelpContent } from '../page-help'

// Ajuda do relatório de Funcionários (/app/reports/employees).
// Regras conferidas em server/utils/employee-report.ts e server/utils/employee-unlaunched.ts.
export const employeesHelp: HelpContent = {
  title: 'Relatório de Funcionários',
  icon: 'i-lucide-user-round-search',
  purpose:
    'Mostra, para cada funcionário escolhido, as OS em que ele foi responsável, quanto vendeu, quanto custou em peças e quanto recebeu (ou ainda vai receber) de comissão. Escolha um ou mais funcionários no filtro; cada um aparece em um bloco que abre e fecha.',
  sections: [
    {
      title: 'Como o período e as visões funcionam',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      images: [
        {
          src: '/help/reports/employees-filtros.png',
          alt: 'Abas Por OS concluída e Personalizado, com os filtros Período e Funcionários',
          caption: 'As abas no topo definem a data e os status usados; o filtro Funcionários define quais blocos aparecem abaixo.'
        }
      ],
      items: [
        'Aba "Por OS concluída" (padrão): só entram OS Concluídas, Faturadas ou Entregues, e o período usa a data de conclusão (se a OS não tiver, usa a data de entrada). Os filtros de status, pagamento e comissão ficam escondidos.',
        'Aba "Personalizado": o período usa a data de entrada da OS e você pode filtrar por status da OS, pagamento, forma de pagamento e status da comissão. Sem escolher status, entram todos, inclusive abertas, canceladas e orçamentos.',
        'Só entram OS em que o funcionário é responsável. A comissão também é buscada pela OS: o período da comissão é o da OS, não a data em que a comissão foi paga.',
        'Funcionários desligados continuam na lista, marcados como "(desligado)", para que o histórico possa ser conferido.',
        'Cada bloco de funcionário só carrega os dados quando você o abre.'
      ]
    },
    {
      title: 'Cards de vendas',
      icon: 'i-lucide-banknote',
      description: 'Passe o mouse em um card para ver a explicação dele.',
      images: [
        {
          src: '/help/reports/employees-cards.png',
          alt: 'Cards de Vendas e de Comissões de um funcionário',
          caption: 'Primeira linha: vendas (OS, venda bruta, despesas, ganho sobre peças, ticket médio). Segunda linha: comissões, incluindo a ainda não lançada.'
        }
      ],
      metrics: [
        {
          label: 'OS no período',
          icon: 'i-lucide-clipboard-list',
          what: 'Quantas OS do período têm este funcionário como responsável.',
          read: 'Uma OS com mais de um responsável aparece para cada um deles.'
        },
        {
          label: 'Venda bruta',
          icon: 'i-lucide-banknote',
          what: 'Valor dos itens que foram atribuídos a este funcionário nas OS do período.',
          how: 'Soma do valor de cada item dele (quantidade × preço), sem descontar o desconto da OS. Se a OS é antiga e não tem itens, vale o total da OS.',
          read: 'Crédito integral: numa OS com 2 responsáveis, o valor inteiro dos itens aparece nos dois. Por isso não some os valores entre funcionários, e o total pode ser maior que o faturamento da Visão Geral.'
        },
        {
          label: 'Despesas',
          icon: 'i-lucide-wallet-cards',
          what: 'Custo das peças dos mesmos itens.',
          how: 'Custo gravado em cada item × quantidade. Não usa o custo do cadastro do produto.',
          read: 'Item sem custo informado na OS conta R$ 0,00.'
        },
        {
          label: 'Ganho sobre peças',
          icon: 'i-lucide-trending-up',
          what: 'O que sobra da venda depois de pagar as peças, antes da comissão.',
          how: 'Venda bruta − Despesas.',
          read: 'Fica negativo quando o custo das peças passa do valor vendido.'
        },
        {
          label: 'Ticket médio',
          icon: 'i-lucide-receipt',
          what: 'Quanto o funcionário vende, em média, por OS.',
          how: 'Venda bruta ÷ número de OS. Sem OS, mostra R$ 0,00.'
        }
      ]
    },
    {
      title: 'Cards de comissões',
      icon: 'i-lucide-hand-coins',
      metrics: [
        {
          label: 'Total das comissões',
          icon: 'i-lucide-wallet',
          what: 'Comissões pagas mais pendentes do funcionário nas OS do período.',
          how: 'Soma dos lançamentos de comissão das OS que entram no período. Canceladas ficam fora e bônus não entra.'
        },
        {
          label: 'Pagas',
          icon: 'i-lucide-circle-check',
          what: 'Parte do total que já foi paga ao funcionário.',
          read: 'A base é a OS do período, não a data do pagamento: uma comissão paga hoje de uma OS de outro mês aparece no mês da OS.'
        },
        {
          label: 'Pendentes a pagar',
          icon: 'i-lucide-clock',
          what: 'Comissão já lançada e ainda não paga.',
          how: 'Total das comissões − Pagas.',
          read: 'Não inclui a comissão que ainda não foi lançada (card seguinte).'
        },
        {
          label: 'Sem comissão lançada',
          icon: 'i-lucide-alert-triangle',
          what: 'Estimativa de comissão que o funcionário tem direito e ainda não foi lançada.',
          how: 'Direito calculado pelas regras de comissão vigentes − o que já foi lançado, para as OS do período. Na aba Personalizado, o card separa o que vem de OS concluídas e o que vem de OS ainda em andamento.',
          read: 'É estimativa: muda se a OS ou a regra mudar. Não aparece quando os filtros a descaracterizam (status de comissão sem "Pendentes", pagamento da OS filtrado). Se não puder ser calculado, o card mostra "indisponível".'
        }
      ]
    },
    {
      title: 'As três tabelas de cada funcionário',
      icon: 'i-lucide-table',
      description: 'Dentro do bloco do funcionário há três abas e um botão de exportar (CSV ou PDF) da aba aberta.',
      images: [
        {
          src: '/help/reports/employees-tabela.png',
          alt: 'Abas OS trabalhadas, Comissões e Itens vendidos, e a tabela de OS trabalhadas',
          caption: 'Aba OS trabalhadas: cada linha soma só os itens do funcionário. O ícone à direita abre a OS; o botão de download exporta.'
        }
      ],
      metrics: [
        {
          label: 'OS trabalhadas',
          icon: 'i-lucide-clipboard-list',
          what: 'Uma linha por OS: data (conclusão ou entrada, conforme a aba), cliente, status, pagamento, Venda bruta (itens), Despesas, Comissão e Ganho líquido.',
          how: 'Ganho líquido = Venda bruta − Despesas − comissão deste funcionário na OS. Os valores são só dos itens dele.',
          read: 'A soma das linhas bate com os cards (venda, despesas e comissão). O botão ao lado abre a OS.'
        },
        {
          label: 'Comissões',
          icon: 'i-lucide-hand-coins',
          what: 'Uma linha por lançamento de comissão: vigência, OS, status da OS e do pagamento, valor e status da comissão.',
          how: 'Vigência é o prazo de pagamento; se não houver uma gravada, mostra a data de referência.',
          read: 'Esta lista pode mostrar lançamentos que os cards não somam (por exemplo, cancelados ou bônus), pois os cards usam só comissões ativas.'
        },
        {
          label: 'Itens vendidos',
          icon: 'i-lucide-package-search',
          what: 'Uma linha por item: OS, item e categoria, quantidade, valor, custo, comissão e ganho líquido.',
          how: 'Ganho líquido = Valor − Custo − Comissão do funcionário no item.',
          read: 'Mostra só os itens em que ele é responsável. Use para ver quais itens dão mais ganho.'
        }
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Quanto cada funcionário vendeu e se isso rende ganho depois das peças e da comissão.',
        'Quanto de comissão cada um tem a receber e quanto ainda falta lançar.',
        'Quais itens e OS dão mais (ou menos) ganho por funcionário.',
        'Quem tem ticket médio mais alto.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Crédito integral: em OS com vários responsáveis, o valor dos itens aparece inteiro em cada um. Não some funcionários entre si e não compare o total com o faturamento da empresa.',
        'Venda bruta aqui não é faturamento nem dinheiro recebido, e Ganho sobre peças não é lucro: não há despesas da oficina nem desconto da OS.',
        'A comissão de outros responsáveis da mesma OS não é descontada do ganho deste funcionário.',
        'Na aba Personalizado sem filtro de status, OS abertas, canceladas e orçamentos entram nas contas. Escolha os status antes de tirar conclusões.',
        'As duas abas usam datas diferentes (conclusão x entrada): compare períodos sempre na mesma aba.'
      ]
    }
  ]
}
