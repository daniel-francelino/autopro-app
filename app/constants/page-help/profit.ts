import type { HelpContent } from '../page-help'

export const profitHelp: HelpContent = {
  title: 'Relatório de Lucro',
  icon: 'i-lucide-trophy',
  purpose:
    'Mostra quanto a oficina lucrou em um mês (aba Mensal) ou mês a mês no ano (aba Anual), separando o que já aconteceu (Realizado) do que ainda está por vir (Previsto). As contas são as mesmas da Visão Geral. Passe o mouse (ou toque) nos cards e nos títulos da tabela para ver o detalhe.',
  sections: [
    {
      title: 'Como o período e a base funcionam',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      items: [
        'Aba Mensal: escolha o mês com o seletor ou com as setas. Aba Anual: escolha o ano. O mês começa sempre no mês atual.',
        'A receita usa a data de conclusão da OS (Concluída, Faturada ou Entregue). OS antigas sem data de conclusão entram pela data de entrada.',
        'Despesas pagas entram pela data de pagamento (as antigas sem essa data usam o vencimento). Despesas a pagar entram pelo vencimento.',
        'Orçamentos, OS canceladas e despesas canceladas ficam fora.',
        'Mês atual é "Parcial até dd/mm": as despesas do mês podem ainda não ter sido pagas, então o lucro e a margem ainda mudam. Mês futuro mostra "—" no realizado e só o que já foi lançado no previsto.',
        'A meta de margem (padrão 35%) é só para comparação, vale só enquanto a página está aberta e volta a 35% ao recarregar.'
      ]
    },
    {
      title: 'Aba Mensal: Realizado, Previsto e Projetado',
      icon: 'i-lucide-layout-grid',
      description: 'Três faixas de cards, na mesma ordem: o que já fechou, o que ainda está em andamento e a soma dos dois.',
      images: [
        {
          src: '/help/reports/profit-mensal-kpis.png',
          alt: 'Filtros da aba Mensal e as três faixas de cards: Realizado, Previsto e Projetado.',
          caption: 'Os filtros (mês e meta) e as três faixas de cards: Realizado, Previsto e Projetado.'
        }
      ],
      metrics: [
        {
          label: 'Receita (realizado)',
          icon: 'i-lucide-banknote',
          what: 'Quanto as OS finalizadas no mês valem.',
          how: 'Soma do valor total das OS Concluídas, Faturadas ou Entregues com conclusão no mês.',
          read: 'Não é dinheiro recebido: a OS pode ainda estar sem pagamento.'
        },
        {
          label: 'Custos (realizado)',
          icon: 'i-lucide-receipt',
          what: 'O que a oficina gastou no mês.',
          how: 'Peças das OS finalizadas + comissões pagas + despesas pagas (por data de pagamento). Passe o mouse para ver a divisão entre os três.',
          read: 'Peças e materiais, Investimento, Retirada do sócio e Dívidas e financiamentos ficam fora do custo.'
        },
        {
          label: 'Lucro realizado e Margem realizada',
          icon: 'i-lucide-trophy',
          what: 'O que sobrou das OS finalizadas depois dos custos, e quantos % da receita isso representa.',
          how: 'Lucro = Receita − Custos. Margem = Lucro ÷ Receita × 100. Mostra "—" se não houve receita.',
          read: 'É o mesmo Lucro da Visão Geral para o mesmo mês.'
        },
        {
          label: 'Previsto',
          icon: 'i-lucide-calendar-clock',
          what: 'O que ainda deve entrar e sair do mês.',
          how: 'Receita = OS Abertas, Em andamento ou Aguardando peça do mês. Custos = peças dessas OS + comissões pendentes e ainda a lançar + despesas a pagar com vencimento no mês. Lucro previsto = Receita − Custos.',
          read: 'É estimativa: a OS pode mudar de valor ou não ser concluída. Se as comissões não puderem ser calculadas, aparece "Indisponível" e o realizado não é afetado.'
        },
        {
          label: 'Projetado (realizado + previsto)',
          icon: 'i-lucide-telescope',
          what: 'Como o mês pode fechar se tudo o que está em andamento for concluído.',
          how: 'Soma do realizado com o previsto, em receita, custos e lucro. Margem projetada = Lucro projetado ÷ Receita projetada.'
        }
      ]
    },
    {
      title: 'Margem vs meta e cascata',
      icon: 'i-lucide-chart-no-axes-column',
      images: [
        {
          src: '/help/reports/profit-mensal-meta-cascata.png',
          alt: 'Barras de margem contra a meta e gráfico em cascata da receita ao lucro.',
          caption: 'Margem comparada à meta (linha vertical) e a cascata que vai da receita ao lucro projetado.'
        }
      ],
      metrics: [
        {
          label: 'Margem vs meta',
          icon: 'i-lucide-percent',
          what: 'Compara a margem realizada e a projetada com a meta que você definiu.',
          read: 'Verde = igual ou acima da meta; vermelho = abaixo; cinza = mês parcial. A diferença aparece em pontos percentuais (pp).'
        },
        {
          label: 'Cascata do mês',
          icon: 'i-lucide-chart-no-axes-column',
          what: 'Mostra para onde a receita vai até virar lucro.',
          how: 'Receita − Peças − Comissões pagas − Despesas pagas = Lucro realizado. Depois + Receita prevista − Custos previstos = Lucro projetado.',
          read: 'Barras vermelhas reduzem o valor, verdes aumentam. Veja qual degrau mais "come" a receita.'
        }
      ]
    },
    {
      title: 'Tabela de resultado e despesas por grupo',
      icon: 'i-lucide-table',
      images: [
        {
          src: '/help/reports/profit-mensal-dre.png',
          alt: 'Tabela com linhas de receita, peças, comissões, despesas, lucro e margem em colunas Realizado, Previsto e Total.',
          caption: 'A tabela Realizado, Previsto e Total: cada número dos cards aparece aqui por linha.'
        },
        {
          src: '/help/reports/profit-mensal-grupos.png',
          alt: 'Tabela de despesas por grupo com colunas Pagas, A pagar e Total.',
          caption: 'Despesas por grupo: quanto já foi pago e quanto ainda falta pagar em cada grupo.'
        }
      ],
      metrics: [
        {
          label: 'Tabela Realizado | Previsto | Total',
          icon: 'i-lucide-table',
          what: 'Receita, peças, comissões, despesas, lucro e margem lado a lado, com o total do mês.',
          how: 'Total = Realizado + Previsto. A margem do Total é a projetada.',
          read: 'Cada comissão aparece uma só vez, na linha Comissões (nunca também em Despesas).'
        },
        {
          label: 'Despesas por grupo',
          icon: 'i-lucide-receipt',
          what: 'Em que grupo foram as despesas do mês, pagas e a pagar.',
          how: 'Só grupos que contam no resultado, sem comissões. Despesas sem categoria ou grupo aparecem como "Sem classificação".',
          read: 'Use para achar o grupo que mais pesa e comparar com o mês anterior.'
        },
        {
          label: 'Acumulado do mês (realizado)',
          icon: 'i-lucide-trending-up',
          what: 'Linhas de receita e custo acumulados dia a dia, até hoje.',
          how: 'Receita no dia da conclusão da OS; custo = peças das OS no dia da conclusão + despesas no dia do pagamento.',
          read: 'Quando a linha verde está acima da vermelha, o mês está no lucro até aquele dia. Dias futuros não aparecem.'
        }
      ]
    },
    {
      title: 'Informativos (não entram no lucro)',
      icon: 'i-lucide-info',
      description: 'Bloco no fim da aba Mensal, para você saber o que pesa no caixa mas não entra na conta do lucro.',
      items: [
        'Fora do resultado: despesas pagas e a pagar de Investimento, Retirada do sócio, Dívidas e financiamentos e Peças e materiais. O dinheiro saiu, mas não reduz o lucro mostrado.',
        'Impostos das OS: valor de impostos lançado nas OS do mês. Não é descontado do lucro.',
        'Pendências de meses anteriores: despesas vencidas antes do mês e OS em andamento abertas antes do mês. Não somam no lucro projetado.',
        'A taxa de cartão também não é descontada do lucro.'
      ]
    },
    {
      title: 'Aba Anual',
      icon: 'i-lucide-calendar-range',
      description: 'Os 12 meses do ano com as mesmas contas da aba Mensal. Clique no nome do mês para abrir o detalhe dele na aba Mensal.',
      images: [
        {
          src: '/help/reports/profit-anual-resumo.png',
          alt: 'Cards de venda do ano, líquido, margem do ano contra a meta, melhor e pior mês, e projeção do ano.',
          caption: 'Os cards de topo (realizado) e a projeção do ano logo abaixo.'
        },
        {
          src: '/help/reports/profit-anual-tabela.png',
          alt: 'Tabela mensal com venda, custo das OS, comissões, subtotal, despesas, líquido, margem e diferença para a meta.',
          caption: 'A tabela dos 12 meses: Venda total até Δ meta. Role para o lado para ver a Margem acumulada.'
        }
      ],
      metrics: [
        {
          label: 'Venda do ano e Líquido do ano',
          icon: 'i-lucide-wallet',
          what: 'Soma da venda e do lucro dos meses já realizados (inclui o mês atual parcial; meses futuros não somam).',
          how: 'Líquido = Venda − Custo das OS − Comissões pagas − Despesas pagas.'
        },
        {
          label: 'Margem do ano vs meta',
          icon: 'i-lucide-percent',
          what: 'Quanto da venda do ano virou lucro, comparado à meta.',
          how: 'Soma do líquido ÷ soma da venda (não é a média das margens mensais).'
        },
        {
          label: 'Melhor / pior mês',
          icon: 'i-lucide-medal',
          what: 'Meses com maior e menor margem entre os meses fechados com venda. O mês parcial não entra.'
        },
        {
          label: 'Projeção do ano',
          icon: 'i-lucide-telescope',
          what: 'Estimativa do ano inteiro: realizado + OS em andamento + despesas pendentes.',
          read: 'Não é previsão mês a mês. Não há projeção para meses futuros na tabela.'
        },
        {
          label: 'Colunas da tabela',
          icon: 'i-lucide-table',
          what: 'Nº OS, Venda total, Custo OS (peças), Comissões, Subtotal (venda − peças − comissões), Despesas pagas, Líquido, Margem %, Δ meta (pp) e Margem acumulada.',
          how: 'A Margem acumulada vai de janeiro até o mês (soma do líquido ÷ soma da venda).',
          read: 'Mês atual aparece como "Parcial" e fica sem cor na meta. Dezembro, se ainda não chegou, aparece como "Futuro".'
        },
        {
          label: 'Gráficos do ano',
          icon: 'i-lucide-bar-chart-2',
          what: 'Venda x custos por mês com margem contra a meta; custos empilhados (peças, comissões e despesas) por mês; cascata do ano; margem do ano contra a meta.',
          read: 'Meses futuros não aparecem nos gráficos.'
        }
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Se o mês está dando lucro e se a margem está acima da meta.',
        'Quanto ainda deve entrar e sair até o fim do mês, e como o mês pode fechar.',
        'Qual grupo de despesa mais pesa e se os custos de peças ou comissões estão subindo.',
        'Quais meses do ano foram melhores e piores em margem.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Receita não é dinheiro recebido, e dinheiro recebido não é lucro. Aqui a receita é o valor das OS finalizadas; para ver o que já foi pago pelos clientes, use o Relatório de Clientes ou Devedores.',
        'Despesas entram pela data de pagamento: uma conta paga hoje com vencimento em outro mês aparece no mês do pagamento.',
        'Investimento, retirada do sócio, dívidas e compra de peças e materiais lançadas no Financeiro não reduzem o lucro (as peças já entram pelo custo das OS).',
        'Sem receita no mês, a margem aparece como "—" (a Visão Geral mostra 0%).',
        'Valores de meses anteriores podem mudar se uma OS for cancelada ou estornada depois.',
        'Compare meses completos entre si; o mês atual está parcial.'
      ]
    }
  ]
}
