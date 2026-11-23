// Fase 5 (docs/architecture/comissoes-duas-visoes-plano.md): UI da Visão 2 "Por conclusão da OS".
// Estático (sem browser) + unit dos helpers de filtro em lib/utils/commission-completion-filters.ts.
import { describe, expect, it } from 'vitest'
import { read } from '../../support/source-scan'
import {
  buildCompletionQuery,
  normalizeCompletionLaunchState,
  normalizeCompletionSort,
  normalizeCompletionSortOrder,
  pickAllowed
} from '../../../lib/utils/commission-completion-filters'

const view = () => read('app/components/reports/commissions/CommissionsCompletionView.vue')
const composable = () => read('app/composables/useCommissionsCompletionReport.ts')
const page = () => read('app/pages/app/reports/commissions.vue')

describe('CommissionsCompletionView (estático)', () => {
  it('a aba completion renderiza o componente e não há aviso "Em breve"', () => {
    expect(page()).toMatch(/<ReportsCommissionsCompletionView\s+v-if="view === 'completion'"/)
    expect(page()).not.toContain('Em breve')
  })

  it('chaves de URL próprias para filtros que mudam de semântica; nenhum filtro de OS da Visão 1', () => {
    const src = view()
    for (const key of ['launchState', 'cOsPayment', 'cOsMethod', 'cSortBy', 'cSortOrder']) {
      expect(src, key).toMatch(new RegExp(`useReportQueryParam(<string>)?\\('${key}'`))
    }
    // Período e funcionários vêm do estado compartilhado; status/pagamento da OS da Visão 1 não são usados.
    expect(src).toMatch(/const \{ dateFrom, selectedEmployees, dateTo \} = useReportDateRange\(\)/)
    expect(src).not.toMatch(/orderStatusFilters|paymentStatusFilters|paymentMethodFilters/)
    // A Visão 1 não pode ganhar essas chaves.
    expect(page()).not.toMatch(/cOsStatus|launchState|cOsPayment|cOsMethod/)
  })

  it('valores vindos da URL são validados antes de usar', () => {
    const src = view()
    expect(src).toMatch(/pickAllowed\(osPaymentParam\.value/)
    expect(src).toMatch(/pickAllowed\(osMethodParam\.value/)
    expect(src).toMatch(/normalizeCompletionLaunchState\(launchStateParam\.value\)/)
    expect(src).toMatch(/normalizeCompletionSort\(sortByParam\.value\)/)
  })

  it('filtros do plano 4.2 e sem bônus nem status pago/pendente da comissão', () => {
    const src = view()
    for (const t of ['Data de conclusão da OS', 'Funcionário', 'Pagamento da OS', 'Situação da comissão', 'Buscar']) {
      expect(src, t).toContain(t)
    }
    expect(src).not.toMatch(/recordType|bonus|Bônus|commissionStatus/)
    // O filtro "Status da OS" foi removido da tela (sem filtro, o servidor usa Concluída, Faturada e Entregue).
    expect(src).not.toMatch(/Status da OS|cOsStatus|osStatusParam|orderStatusOptions/)
  })

  it('cards: 4 cards do plano 4.2 com popover de detalhes', () => {
    const src = view()
    for (const t of ['OS concluídas no período', 'Com comissão lançada', 'Sem comissão lançada', 'Total lançado', 'Liberável agora', 'Aguardando recebimento']) {
      expect(src, t).toContain(t)
    }
    expect(src).toMatch(/<UPopover[\s\S]*?mode="hover"/)
  })

  it('tabela: colunas, destaque "sem direito calculado", link para a OS e sem ação de lançar', () => {
    const src = view()
    for (const t of ['Concluída em', 'Estimado', 'Lançado', 'Situação', 'Sem direito calculado']) {
      expect(src, t).toContain(t)
    }
    expect(src).toContain('/app/service-orders?id=${rowItem(row).orderId}')
    expect(src).not.toMatch(/Lançar comiss|pay-commissions|\/api\/financial\//)
  })

  it('scroll infinito em lotes no cliente, aviso de truncamento, estados de loading/erro/vazio e ordenação via servidor', () => {
    const src = view()
    expect(src).toMatch(/groups\.value\.slice\(0, visibleCount\.value\)/)
    expect(src).toContain('<AppDataTableInfinite')
    expect(src).toContain('@load-more="loadMore"')
    expect(src).toContain('target="_blank"')
    expect(src).toMatch(/v-if="truncated && !error"/)
    expect(src).toContain('Estreite o período')
    expect(src).toMatch(/:loading="isLoading"/)
    expect(src).toMatch(/v-if="error"/)
    expect(src).toContain('empty-title="Nenhuma OS encontrada"')
    expect(src).toMatch(/sortingFn: keepServerOrder/)
  })

  it('exportação habilitada com o mesmo gate de permissão e view=completion', () => {
    const src = view()
    expect(src).toMatch(/canExport = computed\(\(\) => can\(ActionCode\.REPORTS_COMMISSIONS\)\)/)
    expect(src).toMatch(/v-if="canExport"/)
    expect(src).toContain('\'/api/reports/export-commissions\'')
    expect(src).toMatch(/view: 'completion'/)
    // A exportação da Visão 1 (página) nunca roda na aba completion.
    expect(page()).toMatch(/if \(view\.value === 'completion'\) return/)
  })

  it('composable chama só o endpoint da Visão 2 e descarta respostas antigas', () => {
    const src = composable()
    expect(src).toContain('\'/api/reports/commissions-by-completion\'')
    expect(src).not.toContain('\'/api/reports/commissions\'')
    expect(src).toMatch(/current !== requestId/)
    expect(src).toMatch(/AbortController/)
  })
})

describe('commission-completion-filters', () => {
  it('pickAllowed descarta valores fora da lista, repetidos e não-array', () => {
    expect(pickAllowed(['completed', 'open', 'completed', ' delivered '], ['completed', 'invoiced', 'delivered'])).toEqual(['completed', 'delivered'])
    expect(pickAllowed('completed', ['completed'])).toEqual([])
    expect(pickAllowed(undefined, ['completed'])).toEqual([])
  })

  it('normalizadores caem em padrão seguro', () => {
    expect(['x', undefined, 'launched', 'unlaunched'].map(normalizeCompletionLaunchState)).toEqual(['all', 'all', 'launched', 'unlaunched'])
    expect(['order', 'bogus', null].map(normalizeCompletionSort)).toEqual(['order', 'completion', 'completion'])
    expect(['asc', 'desc', 'x'].map(normalizeCompletionSortOrder)).toEqual(['asc', 'desc', 'desc'])
  })

  it('buildCompletionQuery omite vazios, valida valores e usa os nomes do contrato do GET', () => {
    const base = { dateFrom: '2026-03-01', dateTo: '2026-03-31', employeeIds: [], orderStatus: [], paymentStatus: [], paymentMethods: [], launchState: 'all', searchTerm: '  ', sortBy: 'x', sortOrder: 'x' }
    expect(buildCompletionQuery(base)).toEqual({ dateFrom: '2026-03-01', dateTo: '2026-03-31', sortBy: 'completion', sortOrder: 'desc' })
    expect(buildCompletionQuery({
      ...base, employeeIds: ['e1'], orderStatus: ['open', 'invoiced'], paymentStatus: ['paid', 'partial'], paymentMethods: ['pix', 'x'],
      launchState: 'unlaunched', searchTerm: ' Ana ', sortBy: 'remaining', sortOrder: 'asc'
    })).toEqual({
      dateFrom: '2026-03-01', dateTo: '2026-03-31', employeeIds: ['e1'], orderStatus: ['invoiced'], paymentStatusFilters: ['paid', 'partial'],
      paymentMethods: ['pix'], launchState: 'unlaunched', searchTerm: 'Ana', sortBy: 'remaining', sortOrder: 'asc'
    })
  })
})
