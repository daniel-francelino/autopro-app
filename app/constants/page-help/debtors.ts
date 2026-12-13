import type { HelpContent } from '../page-help'

// Ajuda do Relatório de Devedores. Regras conferidas em server/api/reports/debtors.get.ts e DebtorsSummary.vue.
export const debtorsHelp: HelpContent = {
  title: 'Relatório de Devedores',
  icon: 'i-lucide-badge-alert',
  purpose:
    'Mostra quanto os clientes ainda devem à oficina, quem está atrasado, há quantos dias e quanto vale cada faixa de atraso, para você saber a quem cobrar primeiro. Clique no olho de uma linha para ver as parcelas e os dados de contato do cliente.',
  sections: [
    {
      title: 'O que conta como dívida',
      icon: 'i-lucide-filter',
      tone: 'info',
      items: [
        'Uma dívida é uma parcela lançada na OS que ainda não foi paga, ou uma OS sem parcelas que não está marcada como paga. Parcela paga em parte conta só o que falta.',
        'Parcelas canceladas, OS canceladas e orçamentos nunca entram na dívida.',
        'Está "em atraso" quando o vencimento é anterior a hoje. Vence hoje ou depois: "em dia". Os dias em atraso são contados do vencimento até hoje.',
        'Para OS sem parcelas, o vencimento é o prazo de pagamento da OS; se não houver, a data de entrada da OS.',
        'Se a OS tem parcelas que não cobrem o valor total, a diferença também aparece como pendência (saldo da OS sem parcela lançada).'
      ]
    },
    {
      title: 'As 3 abas e como o período funciona',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      items: [
        'Por conclusão da OS (aba inicial): olha as OS concluídas, faturadas ou entregues cuja data de conclusão está no período (padrão: mês atual). Mostra uma linha por OS, com parcelas vencidas e a vencer.',
        'Por pagamento: olha só parcelas já lançadas e já vencidas, filtradas pela data de vencimento. Sem período escolhido, mostra toda a dívida vencida, mesmo a antiga. Uma linha por cliente.',
        'Personalizado: visão ampla por cliente, com parcelas vencidas e a vencer e OS sem parcela, em qualquer status da OS (inclusive abertas). O período é por vencimento e, sem período, não há corte.',
        'Cada aba tem o seu próprio período, e os filtros extras (status da pendência, forma de pagamento, status da OS) só existem nas abas que os usam. Ao trocar de aba, o clique feito nos cards é limpo.'
      ]
    },
    {
      title: 'Aba Por conclusão da OS',
      icon: 'i-lucide-file-text',
      description: 'Os cards são divididos em três grupos: OS concluídas no período, atraso por faixa e prioridade de cobrança. Clique em um card para filtrar a lista; clique de novo para remover.',
      images: [
        {
          src: '/help/reports/debtors-os-resumo.png',
          alt: 'Aba Por conclusão da OS com filtros e os grupos de cards: OS concluídas, atraso por faixa e prioridade de cobrança',
          caption: 'De cima para baixo: filtros, o que foi recebido e o que está pendente, o atraso separado por faixa e quem cobrar primeiro.'
        },
        {
          src: '/help/reports/debtors-os-tabela.png',
          alt: 'Tabela de OS com cliente, vencimento, valor em atraso, total devido, status e dias em atraso',
          caption: 'Uma linha por OS. "Em atraso" é a parte já vencida; "Total devido" soma vencido e a vencer.'
        }
      ],
      metrics: [
        {
          label: 'Recebido',
          icon: 'i-lucide-hand-coins',
          what: 'Quanto as OS concluídas no período já receberam dos clientes, inclusive as que já estão quitadas.',
          how: 'Soma dos recebimentos de cada OS (direto ou pelas parcelas), nunca acima do valor da OS. OS marcada como paga conta o valor total. Não depende da data em que o pagamento foi feito.',
          read: 'Só informativo: este card não filtra a lista. O número de OS mostrado é de OS com recebimento.'
        },
        {
          label: 'Lançado pendente',
          icon: 'i-lucide-receipt-text',
          what: 'Valor das parcelas já lançadas nessas OS que ainda não foram pagas (em dia + em atraso).',
          read: 'Ao passar o mouse aparece quanto está em dia e quanto está em atraso. Clique para ver só as parcelas.'
        },
        {
          label: 'Não lançado',
          icon: 'i-lucide-file-question',
          what: 'Valor de OS concluídas que não têm nenhuma parcela lançada e não estão marcadas como pagas.',
          read: 'Ninguém registrou como o cliente vai pagar. Vale conferir: pode ser dinheiro esquecido ou pagamento não baixado. O saldo de OS que têm parcelas, mas não cobrem o total, entra na lista e nos totais, mas fica fora destes dois cards.'
        },
        {
          label: 'Atraso por faixa',
          icon: 'i-lucide-hourglass',
          what: 'O valor em atraso separado em 1 a 30 dias, 31 a 60 dias e mais de 60 dias, com a quantidade de parcelas de cada faixa.',
          how: 'Cada parcela vencida cai na faixa dos seus dias de atraso. A soma das três faixas é o total em atraso.',
          read: 'Quanto mais velho o atraso, menor a chance de receber. Clique em uma faixa para listar só essas pendências.'
        },
        {
          label: 'Maior valor em atraso',
          icon: 'i-lucide-user-round',
          what: 'O cliente com o maior valor vencido e a porcentagem que ele representa do total em atraso.',
          read: 'Clique para filtrar só esse cliente. Mostra "sem atrasos" quando ninguém está atrasado.'
        },
        {
          label: 'Mais antigo em atraso',
          icon: 'i-lucide-calendar-clock',
          what: 'Há quantos dias venceu a parcela vencida há mais tempo.',
          read: 'Clique para listar só as pendências que têm essa idade.'
        }
      ]
    },
    {
      title: 'Aba Por pagamento',
      icon: 'i-lucide-credit-card',
      description: 'Foco em parcelas vencidas: é a lista de cobrança. Uma linha por cliente; "Parcelas" é quantas parcelas vencidas ele tem.',
      images: [
        {
          src: '/help/reports/debtors-pagamento.png',
          alt: 'Aba Por pagamento com filtro de vencimento e cards de total em atraso e faixas de atraso',
          caption: 'Sem período no filtro de vencimento, aparece toda a dívida vencida, inclusive a antiga.'
        }
      ],
      metrics: [
        {
          label: 'Total em atraso',
          icon: 'i-lucide-triangle-alert',
          what: 'Soma das parcelas lançadas já vencidas e não pagas, com o número de clientes e de OS.',
          read: 'Limpe o filtro de vencimento para ver tudo. Clicar no card remove os filtros de foco.'
        },
        {
          label: 'Colunas da tabela',
          icon: 'i-lucide-table',
          what: 'Vencimento mais antigo: a parcela vencida há mais tempo do cliente. Total em atraso: soma do que ele deve vencido. Dias em atraso: o atraso da parcela mais antiga.'
        }
      ]
    },
    {
      title: 'Aba Personalizado',
      icon: 'i-lucide-sliders-horizontal',
      description: 'Mostra o cliente com todas as suas pendências por baixo. Use "Expandir tudo" ou a setinha de cada cliente para ver as parcelas e OS.',
      images: [
        {
          src: '/help/reports/debtors-personalizado.png',
          alt: 'Aba Personalizado com três cards e a tabela agrupada por cliente, com as OS de cada cliente abertas',
          caption: 'Linha do cliente em cima e, recuadas, as OS ou parcelas dele, com forma de pagamento, vencimento, status e valor.'
        }
      ],
      metrics: [
        {
          label: 'Total a receber, Em atraso e Em dia',
          icon: 'i-lucide-wallet',
          what: 'Total = tudo que está pendente dentro dos filtros. Em atraso = parte já vencida. Em dia = parte que vence hoje ou depois.',
          read: 'Sem filtro de status da OS entram também OS abertas e em andamento com valor ainda não recebido. Os cards desta aba não têm faixas de atraso.'
        }
      ]
    },
    {
      title: 'Seleção de linhas',
      icon: 'i-lucide-square-check',
      items: [
        'Marque as caixas das linhas (nas abas Por conclusão da OS e Por pagamento) para ver, ao lado da busca, a soma do que foi selecionado: total, em atraso e em dia.',
        'A seleção é desfeita quando você troca de aba, de filtro ou de ordenação.'
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Quanto dinheiro da oficina está na rua e quanto dele já passou do prazo.',
        'A quem cobrar primeiro: maior valor em atraso e atraso mais antigo.',
        'Quanto do atraso é recente (mais fácil de recuperar) e quanto já passou de 60 dias.',
        'Se há OS concluídas sem forma de pagamento definida (aba Por conclusão da OS, card Não lançado).'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Este relatório depende de baixas corretas: pagamento recebido e não registrado na OS continua aparecendo como dívida.',
        'Cada aba responde a uma pergunta diferente e por isso os totais não batem entre elas: uma usa a conclusão da OS, outra o vencimento, e só a aba Por pagamento exclui o que ainda não venceu.',
        'Dívida e faturamento são coisas diferentes: aqui aparece só o que ainda não foi pago. Para o valor das OS e o que já foi recebido, veja a Visão Geral e o relatório de Clientes.',
        'Parcelas canceladas não entram como dívida. Se algo parecer faltando, confira se a parcela foi cancelada ou se está fora do período ou do filtro de status da pendência.',
        'A busca e o filtro de clientes mudam os cards. Já clicar em um card muda só a lista; os totais continuam sobre todas as pendências.'
      ]
    },
    {
      title: 'Dicas de uso',
      icon: 'i-lucide-hand-pointed',
      items: [
        'Comece pela aba Por pagamento, sem período, para ver a lista completa de cobrança.',
        'Ordene por "Dias em atraso" ou "Em atraso" para priorizar os telefonemas; o contato do cliente aparece embaixo do nome.',
        'Passe o mouse em um card para ver a explicação e a divisão entre em dia e em atraso.'
      ]
    }
  ]
}
