import type { HelpContent } from '../page-help'

export const profitHelp: HelpContent = {
  title: 'Relatório de Lucro',
  icon: 'i-lucide-trophy',
  purpose:
    'Mostra quanto a oficina lucrou em um mês (aba Mensal) ou no ano (aba Anual), separando o que já fechou (Realizado), o que ainda está por vir (Previsto), como o período pode terminar (Projetado) e quanto já foi recebido dos clientes (Pagamentos). As contas são as mesmas da Visão Geral. Passe o mouse (ou toque) nos cards e nos títulos da tabela para ver o detalhe.',
  sections: [
    {
      title: 'Como o lucro é calculado',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      items: [
        'Receita: valor das OS Concluídas, Faturadas ou Entregues, no mês da conclusão. OS antigas sem data de conclusão entram pela data de entrada.',
        'Custos = Peças das OS + Comissões pagas das OS concluídas + Despesas pagas (sem comissões).',
        'A comissão conta no mês em que a OS foi concluída, mesmo que seja paga depois. Uma OS concluída em novembro com comissão paga em dezembro pesa no lucro de novembro.',
        'Despesas pagas entram pela data de pagamento (as antigas sem essa data usam o vencimento). Despesas a pagar entram pelo vencimento. Nenhuma despesa de comissão entra em Despesas: a comissão aparece só na própria linha.',
        'Orçamentos, OS canceladas e despesas canceladas ficam fora. Peças e materiais, Investimento, Retirada do sócio e Dívidas e financiamentos também ficam fora do custo.',
        'Mês atual é "Parcial até dd/mm": as despesas do mês podem ainda não ter sido pagas, então o lucro e a margem ainda mudam. Mês futuro mostra "—" no realizado e só o que já foi lançado no previsto.',
        'A meta de margem (padrão 35%) é só para comparação, vale só enquanto a página está aberta e volta a 35% ao recarregar.'
      ]
    },
    {
      title: 'Aba Mensal: grupos de cards',
      icon: 'i-lucide-layout-grid',
      description: 'Escolha o mês com o seletor ou com as setas (começa no mês atual). Os grupos aparecem na ordem: Realizado, Previsto, Projetado e Pagamentos.',
      images: [
        {
          src: '/help/reports/profit-mensal-kpis.png',
          alt: 'Aba Mensal com os grupos de cards Realizado, Previsto, Projetado e Pagamentos.',
          caption: 'Os quatro grupos da aba Mensal: Realizado, Previsto, Projetado e Pagamentos.'
        }
      ],
      metrics: [
        {
          label: 'Realizado: Receita, Custos, Lucro e Margem',
          icon: 'i-lucide-banknote',
          what: 'O que as OS concluídas no mês deram de resultado até agora.',
          how: 'Receita = soma das OS concluídas no mês. Custos = Peças + Comissões pagas dessas OS + Despesas pagas no mês (sem comissões); passe o mouse em Custos para ver a divisão em peças, comissões, despesas fixas e despesas variáveis. Lucro = Receita − Custos. Margem = Lucro ÷ Receita × 100.',
          read: 'Receita não é dinheiro recebido. O Lucro é o mesmo da Visão Geral para o mesmo mês. Sem receita, a margem aparece como "—".'
        },
        {
          label: 'Previsto',
          icon: 'i-lucide-calendar-clock',
          what: 'O que ainda deve entrar e sair, separado entre OS concluídas e OS em andamento.',
          how: 'Receita = OS Abertas, Em andamento ou Aguardando peça com entrada no mês. Custos = nas OS concluídas, comissões pendentes (já lançadas) e a lançar; nas OS em andamento, peças + comissões pendentes e a lançar; mais as despesas a pagar com vencimento no mês. Lucro previsto = Receita − Custos.',
          read: 'É estimativa: a OS pode mudar de valor ou não ser concluída. O detalhe de Custos abre as três partes (OS concluídas, OS em andamento e Despesas). Se as comissões não puderem ser calculadas, aparece "Indisponível" e o realizado não é afetado.'
        },
        {
          label: 'Projetado (realizado + previsto)',
          icon: 'i-lucide-telescope',
          what: 'Como o mês pode fechar se tudo o que está em andamento for concluído.',
          how: 'Soma do realizado com o previsto, em receita e custos. Lucro projetado = Receita projetada − Custos projetados. Margem projetada = Lucro projetado ÷ Receita projetada.'
        },
        {
          label: 'Pagamentos: Recebido e A receber',
          icon: 'i-lucide-hand-coins',
          what: 'Quanto das OS concluídas no mês os clientes já pagaram e quanto falta.',
          how: 'Recebido = soma dos recebimentos das OS concluídas no mês (em qualquer data). A receber = valor das OS − Recebido. O subtítulo mostra quantas OS estão quitadas, parciais e sem pagamento.',
          read: 'Só informativo: não altera lucro nem margem, que seguem pela data de conclusão da OS. Para cobrar clientes, use o relatório Devedores.'
        }
      ]
    },
    {
      title: 'Margem vs meta',
      icon: 'i-lucide-percent',
      images: [
        {
          src: '/help/reports/profit-mensal-meta.png',
          alt: 'Barras de margem realizada e projetada contra a meta, com a linha da meta.',
          caption: 'Margem realizada e projetada comparadas à meta (linha vertical).'
        }
      ],
      metrics: [
        {
          label: 'Margem vs meta',
          icon: 'i-lucide-percent',
          what: 'Compara a margem realizada e a projetada com a meta que você definiu.',
          read: 'Verde = igual ou acima da meta; vermelho = abaixo; cinza = mês parcial. A diferença aparece em pontos percentuais (pp).'
        }
      ]
    },
    {
      title: 'Despesas por grupo',
      icon: 'i-lucide-table',
      images: [
        {
          src: '/help/reports/profit-mensal-grupos.png',
          alt: 'Tabela de despesas por grupo com colunas Pagas, A pagar e Total.',
          caption: 'Despesas por grupo: quanto já foi pago e quanto ainda falta pagar em cada grupo.'
        }
      ],
      metrics: [
        {
          label: 'Despesas por grupo',
          icon: 'i-lucide-receipt',
          what: 'Em que grupo foram as despesas do mês, pagas e a pagar.',
          how: 'Primeiro os grupos que contam no lucro, separados em Despesas fixas e Despesas variáveis pelo Comportamento da categoria (Financeiro > Categorias), depois o bloco "Fora do lucro" com os grupos que não são debitados (retirada do sócio, dívidas e investimento), só para consulta. As comissões aparecem na linha "Comissões", em Despesas variáveis: pagas = comissões das OS concluídas no mês; a pagar = comissões pendentes e a lançar. Despesas sem categoria ou grupo aparecem como "Sem classificação".',
          read: 'Use para achar o grupo que mais pesa e comparar com o mês anterior.'
        }
      ]
    },
    {
      title: 'Aba Anual',
      icon: 'i-lucide-calendar-range',
      description: 'O mesmo relatório da aba Mensal, somando o ano inteiro (01/01 a 31/12), e a tabela dos 12 meses. Clique no nome do mês para abrir o detalhe dele na aba Mensal.',
      images: [
        {
          src: '/help/reports/profit-anual-resumo.png',
          alt: 'Aba Anual com os grupos de cards do ano: Realizado, Previsto, Projetado e Pagamentos.',
          caption: 'Os cards do ano, iguais aos da aba Mensal.'
        },
        {
          src: '/help/reports/profit-anual-grafico.png',
          alt: 'Gráfico de venda e custos por mês, com a margem contra a meta, e a margem do ano.',
          caption: 'Venda x Custos por mês, com a margem contra a meta, e a margem do ano contra a meta.'
        },
        {
          src: '/help/reports/profit-anual-tabela.png',
          alt: 'Tabela mensal com venda, custo das OS, comissões, subtotal, despesas, líquido, margem e diferença para a meta.',
          caption: 'A tabela dos 12 meses: Venda total até Δ meta. Role para o lado para ver a Margem acumulada.'
        }
      ],
      metrics: [
        {
          label: 'Cards do ano',
          icon: 'i-lucide-wallet',
          what: 'Realizado, Previsto, Projetado e Pagamentos, com os números do ano inteiro.',
          how: 'Mesmas fórmulas da aba Mensal. Líquido = Venda − Peças − Comissões pagas das OS concluídas − Despesas pagas (sem comissões). O mês atual entra parcial; meses futuros não somam no realizado.',
          read: 'Se os cards do ano não puderem ser calculados, aparece um aviso com "Tentar novamente"; a tabela e o gráfico não são afetados.'
        },
        {
          label: 'Colunas da tabela',
          icon: 'i-lucide-table',
          what: 'Nº OS, Venda total, Custo OS (peças), Comissões, Subtotal (venda − peças − comissões), Despesas fixas, Despesas variáveis, Líquido, Margem %, Δ meta (pp) e Margem acumulada.',
          how: 'A comissão de cada mês é a das OS concluídas nele, como na aba Mensal. A Margem acumulada vai de janeiro até o mês (soma do líquido ÷ soma da venda).',
          read: 'A soma dos 12 meses da tabela bate com o Realizado dos cards. Mês atual aparece como "Parcial" e fica sem cor na meta; meses que ainda não chegaram aparecem como "Futuro".'
        },
        {
          label: 'Gráfico e margem do ano',
          icon: 'i-lucide-bar-chart-2',
          what: 'Venda x Custos por mês com a margem contra a meta, e a margem do ano contra a meta.',
          how: 'Margem do ano = soma do líquido ÷ soma da venda (não é a média das margens mensais).',
          read: 'Meses futuros não aparecem no gráfico.'
        }
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Se o mês ou o ano está dando lucro e se a margem está acima da meta.',
        'Quanto ainda deve entrar e sair até o fim do período, e como ele pode fechar.',
        'Quanto do que foi vendido já virou dinheiro no caixa e quanto falta receber.',
        'Qual grupo de despesa mais pesa e se o custo de peças ou de comissões está subindo.',
        'Quais meses do ano foram melhores e piores em margem.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Receita não é dinheiro recebido, e dinheiro recebido não é lucro. Os cards de Pagamentos mostram o que já entrou das OS do período, mas não mudam o lucro.',
        'A comissão entra pelo mês da conclusão da OS, não pelo mês do pagamento. Por isso o total de comissões do Lucro pode ser diferente do que foi pago no mês no Financeiro ou no relatório de Comissões "Por pagamento".',
        'Despesas entram pela data de pagamento: uma conta paga hoje com vencimento em outro mês aparece no mês do pagamento.',
        'Investimento, retirada do sócio, dívidas e compra de peças e materiais lançadas no Financeiro não reduzem o lucro (as peças já entram pelo custo das OS).',
        'Sem receita no período, a margem aparece como "—" (a Visão Geral mostra 0%).',
        'Valores de meses anteriores podem mudar se uma OS for cancelada ou estornada, ou se o custo ou o desconto de uma OS for alterado depois.',
        'Compare meses completos entre si; o mês atual está parcial.'
      ]
    }
  ]
}
