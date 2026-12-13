// Página de detalhe da OS (/app/service-orders/[id]): mesmo conteúdo e regras do modal da lista, para quem
// redireciona de outras telas. A lista de OS continua abrindo o detalhe no modal.
import { describe, expect, it } from 'vitest'
import { read } from '../../support/source-scan'

const page = () => read('app/pages/app/service-orders/[id].vue')
const list = () => read('app/pages/app/service-orders/index.vue')
const modal = () => read('app/components/service-orders/detail/Modal.vue')

const REDIRECTING = [
  'app/components/reports/commissions/CommissionsCompletionView.vue',
  'app/components/reports/commissions/CommissionsDetailSlideover.vue',
  'app/components/reports/customers/CustomersDetailSlideover.vue',
  'app/components/reports/debtors/DebtorsDetailSlideover.vue',
  'app/components/customers/HistoryModal.vue'
]

describe('página de detalhe da OS', () => {
  it('reaproveita o componente do modal em formato inline (mesmas regras), sem copiar o conteúdo', () => {
    const src = page()
    expect(src).toMatch(/<ServiceOrdersDetailModal[\s\S]*?\binline\b/)
    // Nada do conteúdo do detalhe é reescrito na página.
    expect(src).not.toMatch(/ServiceOrdersDetail(OS|Items|Installments|Responsibles)/)
  })

  it('exige a leitura de OS e repassa as mesmas permissões do modal da lista', () => {
    const src = page()
    expect(src).toMatch(/requiredPermission: ActionCode\.ORDERS_READ/)
    for (const p of ['can-update', 'can-receive', 'can-cancel', 'can-delete', 'can-create', 'can-delete-installment', 'can-view-history']) {
      expect(src, p).toContain(`:${p}=`)
    }
  })

  it('hospeda as ações que o modal delega: editar, orçamento, PDF e NFS-e', () => {
    const src = page()
    for (const ev of ['@quote=', '@pdf=', '@edit=', '@issue-nfse=', '@completed=']) expect(src, ev).toContain(ev)
    for (const c of ['ServiceOrdersCreateModal', 'ServiceOrdersQuoteModal', 'ServiceOrdersNfseIssueModal']) expect(src, c).toContain(`<${c}`)
  })

  it('só carrega no navegador (open liga depois de montar) e volta à origem ou à lista', () => {
    const src = page()
    expect(src).toMatch(/onMounted\(\(\) => \{\s*ready\.value = true\s*\}\)/)
    expect(src).toContain(':open="ready"')
    expect(src).toMatch(/history\.state\?\.back/)
    expect(src).toMatch(/navigateTo\('\/app\/service-orders'\)/)
  })

  it('o modal ganhou o formato inline sem perder o invólucro de modal da lista', () => {
    const src = modal()
    expect(src).toMatch(/inline\?: boolean/)
    expect(src).toMatch(/<UModal\s+v-if="!inline"/)
    expect(src).toContain(':hide-close="inline"')
    // Voltar é só um ícone no cabeçalho da OS (sem botão "Voltar" com texto no topo da página).
    expect(src).toContain(':show-back="inline"')
    expect(read('app/components/service-orders/detail/OSHeader.vue')).toMatch(/v-if="showBack"[\s\S]*?icon="i-lucide-arrow-left"/)
    expect(page()).not.toContain('label="Voltar"')
    // Carrega mesmo quando nasce aberto (watch imediato, só no navegador): sem isso a página ficava vazia.
    expect(src).toMatch(/import\.meta\.client\) void loadDetail\(\)/)
    expect(src).toMatch(/\{ immediate: true \}\s*\)\s*\n\n\/\/ PR-10/)
    expect(src).toMatch(/defineExpose\(\{ refreshNfseCard, refresh: refreshDetail \}\)/)
  })
})

describe('lista de OS e redirecionamentos', () => {
  it('na lista o detalhe segue abrindo no modal', () => {
    const src = list()
    expect(src).toContain('<ServiceOrdersDetailModal')
    expect(src).toMatch(/@view="openDetail"/)
    // O modal da lista NÃO usa o formato inline.
    expect(src).not.toMatch(/<ServiceOrdersDetailModal[\s\S]*?\binline\b[\s\S]*?\/>/)
  })

  it('link antigo ?id= é redirecionado para a página (notificações já gravadas continuam funcionando)', () => {
    const src = list()
    expect(src).toMatch(/route\.query\.id/)
    expect(src).toContain('/app/service-orders/${encodeURIComponent(legacyOrderId)}')
    expect(src).not.toMatch(/selectedOrder\.value = \{ id \} as ServiceOrder/)
  })

  it('as telas que redirecionam para uma OS apontam para a página de detalhe', () => {
    for (const f of REDIRECTING) {
      const src = read(f)
      expect(src, f).toMatch(/\/app\/service-orders\/\$\{/)
      expect(src, f).not.toContain('/app/service-orders?id=')
    }
  })
})
