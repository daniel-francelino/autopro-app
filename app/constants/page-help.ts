import { profitHelp } from './page-help/profit'
import { commissionsHelp } from './page-help/commissions'
import { costsHelp } from './page-help/costs'
import { purchasesHelp } from './page-help/purchases'
import { suppliersHelp } from './page-help/suppliers'
import { debtorsHelp } from './page-help/debtors'
import { employeesHelp } from './page-help/employees'
import { salesItemsHelp } from './page-help/sales-items'

// Conteúdo da ajuda contextual (botão "?" do cabeçalho), escolhido pela rota.
// Para adicionar ajuda a outra página: crie um HelpContent e registre o caminho em PAGE_HELP.
// Os textos descrevem regras que já existem no código; ao mudar a regra do relatório, atualize aqui.

export interface HelpMetric {
  label: string
  icon: string
  /** O que o número mede. */
  what: string
  /** Como é calculado. */
  how?: string
  /** Como interpretar / o que observar. */
  read?: string
}

export type HelpTone = 'neutral' | 'info' | 'success' | 'warning' | 'error'

export interface HelpImage {
  /** Caminho em /public, ex.: /help/reports/profit-kpis.png */
  src: string
  /** Texto alternativo (acessibilidade). */
  alt: string
  /** Legenda curta ligando a figura ao texto. */
  caption?: string
}

export interface HelpSection {
  title: string
  icon: string
  description?: string
  /** Figuras (prints anotados) que ilustram a seção. */
  images?: HelpImage[]
  /** Cards de indicadores (o que mede / como calcula / como ler). */
  metrics?: HelpMetric[]
  /** Lista simples de itens (aprendizados, dicas). */
  items?: string[]
  /** Cor do destaque da seção (padrão: neutral). */
  tone?: HelpTone
}

export interface HelpContent {
  title: string
  icon: string
  /** Para que serve a página, em uma ou duas frases. */
  purpose: string
  sections: HelpSection[]
}

const overviewHelp: HelpContent = {
  title: 'Relatório Visão Geral',
  icon: 'i-lucide-layout-dashboard',
  purpose:
    'Mostra, para o período escolhido, quanto a oficina faturou, quanto gastou e quanto sobrou, separando o que já está fechado do que ainda vai acontecer. Passe o mouse (ou toque) em um card para ver o detalhe dele.',
  sections: [
    {
      title: 'Como os períodos funcionam',
      icon: 'i-lucide-calendar-range',
      tone: 'info',
      items: [
        'O faturamento usa a data de conclusão da ordem de serviço (OS) dentro do período; o custo das peças acompanha a mesma data.',
        'Despesas pagas usam a data de pagamento (as antigas sem essa data usam o vencimento); as a pagar usam o vencimento.',
        'Comissões seguem a conclusão da OS: a comissão paga de uma OS concluída no período conta no período, mesmo que seja paga depois. Por isso ela aparece em linha própria e não dentro das despesas pagas.',
        'Novos clientes usam a data de cadastro do cliente.',
        'Orçamentos e OS canceladas nunca entram nos valores.'
      ]
    },
    {
      title: 'Receitas',
      icon: 'i-lucide-wallet',
      metrics: [
        {
          label: 'Faturamento do período',
          icon: 'i-lucide-trending-up',
          what: 'Quanto as OS já finalizadas valem.',
          how: 'Soma do valor total das OS Concluídas, Faturadas ou Entregues com data de conclusão no período.',
          read: 'É o faturamento "fechado". Não significa que o dinheiro já entrou no caixa.'
        },
        {
          label: 'Receita estimada',
          icon: 'i-lucide-hourglass',
          what: 'Quanto ainda deve entrar das OS que estão em andamento.',
          how: 'Soma das OS Abertas, Em andamento ou Aguardando peça com entrada no período.',
          read: 'É uma previsão: a OS pode mudar de valor ou não ser concluída. Não entra no Lucro do período.'
        },
        {
          label: 'Receita total prevista',
          icon: 'i-lucide-sigma',
          what: 'O faturamento esperado do período se tudo em andamento for concluído.',
          how: 'Faturamento do período + Receita estimada.'
        }
      ]
    },
    {
      title: 'Custos',
      icon: 'i-lucide-receipt',
      metrics: [
        {
          label: 'Gastos pagos',
          icon: 'i-lucide-receipt',
          what: 'O que a oficina já gastou no período.',
          how: 'Peças das OS finalizadas + comissões pagas dessas OS + despesas pagas no período (data de pagamento, sem comissões).',
          read: 'Abra o card para ver a divisão entre peças, comissões e despesas, e as despesas por grupo.'
        },
        {
          label: 'Custo estimado',
          icon: 'i-lucide-clock-alert',
          what: 'O que ainda vai sair do caixa.',
          how: 'Despesas Pendentes, Parciais ou Vencidas (vencimento no período) + custo de peças das OS em andamento + comissões ainda não pagas (pendentes e a lançar). Em despesa parcial conta o valor total do lançamento.',
          read: 'Ajuda a ver se as contas a pagar cabem na receita que ainda vai entrar.'
        },
        {
          label: 'Custo total previsto',
          icon: 'i-lucide-sigma',
          what: 'Todo o custo esperado do período.',
          how: 'Gastos pagos + Custo estimado.'
        }
      ]
    },
    {
      title: 'Lucro',
      icon: 'i-lucide-scale',
      metrics: [
        {
          label: 'Lucro do período',
          icon: 'i-lucide-circle-dollar-sign',
          what: 'O que sobrou das OS finalizadas depois dos custos.',
          how: 'Faturamento do período − Gastos pagos (peças + comissões pagas das OS + despesas pagas).',
          read: 'É o mesmo Lucro realizado do Relatório de Lucro para o mesmo mês. Fica negativo quando os custos superam o faturamento das OS finalizadas.'
        },
        {
          label: 'Lucro estimado',
          icon: 'i-lucide-hourglass',
          what: 'O resultado esperado do que ainda está em andamento.',
          how: 'Receita estimada − Custo estimado.'
        },
        {
          label: 'Lucro total previsto',
          icon: 'i-lucide-sigma',
          what: 'O resultado esperado do período inteiro.',
          how: 'Lucro do período + Lucro estimado (igual a Receita total prevista − Custo total previsto).'
        },
        {
          label: 'Margem de lucro previsto',
          icon: 'i-lucide-percent',
          what: 'De cada R$ 100 previstos de receita, quantos reais viram lucro.',
          how: 'Lucro total previsto ÷ Receita total prevista × 100. Mostra "-" se não há receita prevista.',
          read: 'Compare mês a mês: margem caindo com receita estável costuma indicar custos subindo.'
        }
      ]
    },
    {
      title: 'Pagamentos das OS',
      icon: 'i-lucide-hand-coins',
      description: 'O faturamento é o valor das OS finalizadas, não dinheiro no caixa. Estes cards mostram quanto dela já foi pago e quanto ainda falta receber, para as mesmas OS do período.',
      metrics: [
        {
          label: 'Já recebido',
          icon: 'i-lucide-circle-check',
          what: 'Quanto das OS finalizadas do período os clientes já pagaram.',
          how: 'Soma dos recebimentos registrados em cada OS (direto ou pelas parcelas), nunca acima do valor da OS. OS marcada como paga sem recebimento registrado (casos antigos) conta o valor total.',
          read: 'É a parte do faturamento que já virou dinheiro. Não é lucro: os custos ainda não foram descontados.'
        },
        {
          label: 'Falta receber',
          icon: 'i-lucide-clock',
          what: 'O que as OS finalizadas do período valem e ainda não foi pago.',
          how: 'Faturamento do período − Já recebido. Inclui parcelas vencidas e a vencer.',
          read: 'Esta tela ainda não separa vencido de a vencer. Para ver vencimentos e cobrar clientes, use o relatório Devedores.'
        },
        {
          label: 'Ordens pagas por completo',
          icon: 'i-lucide-badge-check',
          what: 'Quantas OS finalizadas estão totalmente pagas, em relação ao total de OS finalizadas.',
          read: 'O detalhe mostra quantas têm pagamento parcial e quantas não têm nenhum pagamento.'
        },
        {
          label: 'Entradas de ordens abertas',
          icon: 'i-lucide-piggy-bank',
          what: 'Valor já recebido (entrada ou adiantamento) em OS que ainda estão em andamento.',
          read: 'Só informativo: não entra no faturamento nem no lucro do período, porque a OS ainda não foi finalizada.'
        }
      ]
    },
    {
      title: 'Operação',
      icon: 'i-lucide-wrench',
      metrics: [
        {
          label: 'Valor médio por ordem',
          icon: 'i-lucide-tag',
          what: 'Quanto, em média, cada OS finalizada rende.',
          how: 'Faturamento do período ÷ número de OS finalizadas.'
        },
        {
          label: 'Clientes ativos',
          icon: 'i-lucide-users',
          what: 'Quantos clientes diferentes tiveram pelo menos uma OS finalizada no período.'
        },
        {
          label: 'Ordens finalizadas',
          icon: 'i-lucide-check-circle-2',
          what: 'Quantidade de OS Concluídas, Faturadas ou Entregues com data de conclusão no período.'
        },
        {
          label: 'Novos clientes',
          icon: 'i-lucide-user-plus',
          what: 'Clientes cadastrados dentro do período.',
          read: 'Cadastro novo não quer dizer que já fechou serviço.'
        }
      ]
    },
    {
      title: 'Gráfico e itens mais vendidos',
      icon: 'i-lucide-bar-chart-2',
      metrics: [
        {
          label: 'Faturamento vs Custo',
          icon: 'i-lucide-bar-chart-2',
          what: 'Um par de barras por dia do período.',
          how: 'Faturamento: OS finalizadas, no dia de entrada. Custo: peças das OS finalizadas (dia de entrada) + comissões pagas dessas OS + despesas pagas (dia do pagamento).',
          read: 'Mostra picos de gasto e dias fortes de faturamento. Previsões (OS em andamento e despesas a pagar) não aparecem aqui.'
        },
        {
          label: 'Itens mais vendidos',
          icon: 'i-lucide-list-checks',
          what: 'Os itens (peças e serviços) que mais aparecem nas OS finalizadas do período, pela quantidade.',
          read: 'Use para planejar estoque e entender o que seus clientes mais procuram.'
        }
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Se a oficina está dando lucro de fato: compare Faturamento do período com Gastos pagos.',
        'O que ainda está por vir: as colunas "estimada" e "prevista" mostram o que está em andamento e as contas a pagar.',
        'Se o ticket médio está subindo ou caindo, e se você depende de poucos clientes ou de muitos.',
        'Quais peças e serviços sustentam o faturamento.',
        'Para onde vai o dinheiro: abra os cards de custo e veja o peso de cada grupo de despesa.'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'Receita não é dinheiro recebido, e dinheiro recebido não é lucro. Este relatório mostra o valor das OS, não o que já foi pago pelo cliente (para isso veja o Relatório de Clientes).',
        'O que entra ou não no lucro é definido em cada categoria de despesa (Financeiro > Categorias, campo "Entra no lucro?"). Por padrão ficam fora Peças e materiais, Investimento, Retirada do sócio e Dívidas e financiamentos. As peças já entram pelo custo das ordens de serviço, então a compra lançada no Financeiro não é contada de novo. Despesas de categorias fora do lucro saem do caixa, mas não reduzem o lucro mostrado aqui.',
        'Despesas pagas entram pela data de pagamento: uma conta paga hoje com vencimento em outro mês aparece no mês do pagamento. As antigas sem data de pagamento usam o vencimento. A exceção são as comissões, que seguem a conclusão da OS.',
        'Despesas sem categoria ou grupo entram como "Sem classificação" e contam no resultado.',
        'Compare períodos do mesmo tamanho (mês com mês) para tirar conclusões.',
        'Se um valor parecer estranho, abra o card: o detalhe por status e por grupo mostra de onde ele vem.'
      ]
    }
  ]
}

const customersHelp: HelpContent = {
  title: 'Relatório de Clientes',
  icon: 'i-lucide-users',
  purpose:
    'Mostra quanto cada cliente rendeu para a oficina, quanto já pagou, quanto ainda deve e quando voltou pela última vez. Clique no olho de um cliente para ver o histórico completo dele (todas as OS, sem filtro de período).',
  sections: [
    {
      title: 'O que entra no relatório',
      icon: 'i-lucide-filter',
      tone: 'info',
      items: [
        'O período filtra pela data de entrada da OS.',
        'O faturamento usa OS Concluídas, Faturadas ou Entregues.',
        'Receita estimada usa OS Abertas, Em andamento ou Aguardando peça.',
        'Orçamentos e OS canceladas ficam fora.',
        'O resumo no topo acompanha o período e os filtros de status, mas não muda com a busca por nome nem com o card selecionado.'
      ]
    },
    {
      title: 'Cards do resumo',
      icon: 'i-lucide-layout-grid',
      metrics: [
        {
          label: 'Faturamento do período',
          icon: 'i-lucide-trending-up',
          what: 'Soma das OS concluídas de todos os clientes listados.'
        },
        {
          label: 'Receita estimada',
          icon: 'i-lucide-hourglass',
          what: 'Soma das OS em aberto, em andamento ou aguardando peça, com a quantidade de OS.',
          read: 'É previsão: ainda pode mudar ou não se concretizar.'
        },
        {
          label: 'Clientes ativos',
          icon: 'i-lucide-users',
          what: 'Quantos clientes tiveram OS (concluída ou em andamento) dentro dos filtros.'
        },
        {
          label: 'Ordens finalizadas',
          icon: 'i-lucide-clipboard-list',
          what: 'Quantidade de OS concluídas no período (as em andamento não entram nessa conta).'
        }
      ]
    },
    {
      title: 'Carteira de clientes (cards que filtram a tabela)',
      icon: 'i-lucide-contact',
      description: 'Clique em um card para filtrar a tabela por ele; clique de novo para remover o filtro. Um card por vez, e os números dos cards não mudam com o filtro. Passe o mouse para ver os detalhes.',
      metrics: [
        {
          label: 'Falta receber',
          icon: 'i-lucide-clock',
          what: 'O que as ordens concluídas já valem e ainda não foi pago, somando todos os clientes.',
          how: 'Faturamento do período − Já recebido. O pago vem dos recebimentos registrados em cada OS.',
          read: 'Filtra só os clientes que devem algo. O detalhe mostra quantos clientes devem e os 5 maiores saldos. Para vencimentos e parcelas, use o relatório Devedores.'
        },
        {
          label: 'Novos clientes',
          icon: 'i-lucide-user-plus',
          what: 'Clientes cuja primeira OS (em qualquer data) caiu dentro do período. Recorrente já tinha OS antes.',
          read: 'Filtra só os novos. O detalhe compara a receita de novos e de recorrentes: mostra se o crescimento vem de gente nova ou de quem volta.'
        },
        {
          label: 'Clientes inativos',
          icon: 'i-lucide-user-x',
          what: 'Clientes cuja última OS concluída foi há 90 dias ou mais, considerando o histórico inteiro.',
          how: 'O limite de 90 dias é uma regra adotada e ainda será validada com o time de produto.',
          read: 'Filtra os inativos ignorando o período (eles não aparecem na lista do período, pois não tiveram OS recente). Use para contatar quem parou de voltar.'
        },
        {
          label: 'Top 10 clientes',
          icon: 'i-lucide-crown',
          what: 'Que parte do faturamento vem dos 10 clientes que mais geraram receita.',
          read: 'Filtra os 10 maiores. Percentual alto indica dependência de poucos clientes: perder um deles pesa muito.'
        }
      ]
    },
    {
      title: 'Comparação com o período anterior',
      icon: 'i-lucide-git-compare',
      items: [
        'Os cards Faturamento do período, Clientes ativos e Ordens finalizadas mostram a variação contra o período imediatamente anterior, com o mesmo número de dias (ex.: 1 a 31 de março compara com os 31 dias antes de 1º de março).',
        'A Receita estimada não é comparada: é uma previsão do que ainda está em andamento, não um resultado fechado.',
        'Só aparece quando há data inicial e final.',
        '"Sem base anterior" significa que o período anterior teve zero: não existe percentual honesto para mostrar.'
      ]
    },
    {
      title: 'Colunas da tabela',
      icon: 'i-lucide-table',
      metrics: [
        {
          label: 'Faturamento',
          icon: 'i-lucide-banknote',
          what: 'Quanto o cliente gerou em OS concluídas no período.'
        },
        {
          label: 'Receita estimada',
          icon: 'i-lucide-hourglass',
          what: 'Quanto o cliente tem em OS ainda em andamento.'
        },
        {
          label: 'Já recebido',
          icon: 'i-lucide-circle-check',
          what: 'Quanto o cliente realmente pagou das OS concluídas.',
          how: 'Soma dos recebimentos pagos de cada OS (direto ou pelas parcelas), nunca acima do valor da OS. OS marcada como paga conta o valor total, mesmo sem recebimento registrado (casos antigos).'
        },
        {
          label: 'Falta receber',
          icon: 'i-lucide-clock',
          what: 'Quanto o cliente ainda deve das OS concluídas.',
          how: 'Faturamento − Já recebido. Não inclui a receita estimada.',
          read: 'Destacado em laranja quando maior que zero: é o valor a cobrar.'
        },
        {
          label: 'OS',
          icon: 'i-lucide-clipboard-list',
          what: 'Quantidade de OS concluídas do cliente no período.'
        },
        {
          label: 'Valor médio por ordem',
          icon: 'i-lucide-tag',
          what: 'Quanto cada OS concluída rende em média.',
          how: 'Faturamento ÷ número de OS concluídas.'
        },
        {
          label: 'Última visita',
          icon: 'i-lucide-calendar-check',
          what: 'Data de entrada da OS mais recente do cliente dentro dos filtros, incluindo OS em andamento.',
          read: 'Útil para encontrar clientes que sumiram.'
        }
      ]
    },
    {
      title: 'Filtros',
      icon: 'i-lucide-sliders-horizontal',
      items: [
        'Período: usa a data de entrada da OS.',
        'Status da OS: mostra só clientes com OS naquele status.',
        'Pagamento (Pendente, Pago, Parcial): olha a situação de pagamento registrada na OS. Qualquer situação que não seja "paga" é tratada como pendente.',
        'Cliente (busca): procura pelo nome do cliente na tabela, sem alterar os cards do resumo.',
        'Cards da carteira (Novos clientes, Clientes inativos, Top 10): clique para filtrar a tabela; clique de novo para remover.',
        'Exportar (ícone de download na barra da tabela): baixa a lista completa (todas as linhas, não só as carregadas) em CSV ou PDF, com os mesmos filtros, busca, ordenação e card selecionado.',
        'A tabela carrega mais clientes conforme você rola até o fim.',
        'Clique no título de uma coluna para ordenar (por padrão, maior faturamento primeiro).'
      ]
    },
    {
      title: 'O que você aprende sobre o negócio',
      icon: 'i-lucide-lightbulb',
      tone: 'success',
      items: [
        'Quem são seus melhores clientes e quanto do faturamento depende deles.',
        'Quem está devendo e quanto: ordene por "Falta receber" para organizar as cobranças.',
        'Quais clientes não voltam há tempo: clique no card "Clientes inativos" e entre em contato antes que sumam de vez.',
        'Se o crescimento vem de clientes novos ou de quem volta (novos x recorrentes).',
        'O quanto o faturamento depende de poucos clientes (concentração nos 10 maiores).',
        'Quanto cada cliente gasta por visita (valor médio por ordem) e quem é frequente (muitas OS).',
        'Quanto ainda deve entrar dos serviços em andamento (receita estimada).'
      ]
    },
    {
      title: 'Dicas de leitura e cuidados',
      icon: 'i-lucide-triangle-alert',
      tone: 'warning',
      items: [
        'O faturamento não é dinheiro recebido: veja "Já recebido" e "Falta receber" para saber o que entrou de fato.',
        'Receita não é lucro: aqui não há desconto de custos. Para o lucro, use a Visão Geral.',
        'Trocar o período muda quais OS contam: uma OS entrou no mês, mas pode ter sido paga em outro.',
        'Um cliente pode aparecer só com receita estimada e zero de faturamento: ele tem serviço em andamento, mas nada concluído no período.',
        'O pagamento recebido de uma OS é limitado ao valor dela: sobras não viram crédito do cliente neste relatório.'
      ]
    }
  ]
}

// Chave = caminho da rota (sem barra final).
export const PAGE_HELP: Record<string, HelpContent> = {
  '/app/reports': overviewHelp,
  '/app/reports/customers': customersHelp,
  '/app/reports/profit': profitHelp,
  '/app/reports/commissions': commissionsHelp,
  '/app/reports/costs': costsHelp,
  '/app/reports/purchases': purchasesHelp,
  '/app/reports/suppliers': suppliersHelp,
  '/app/reports/debtors': debtorsHelp,
  '/app/reports/employees': employeesHelp,
  '/app/reports/sales-items': salesItemsHelp
}
