// Achados M1/M2/M3 + baixos de docs/reviews/code/comissoes-pr11ui-pr16-pr8b.md (varreduras estáticas).
import { describe, expect, it } from 'vitest'
import { read } from '../../support/source-scan'

const PAGE = 'app/pages/app/reports/commissions.vue'
const fnBody = (src: string, name: string) => {
  const start = src.search(new RegExp(`(async )?function ${name}\\b`))
  expect(start, `função ${name} não encontrada`).toBeGreaterThanOrEqual(0)
  const rest = src.slice(start + 10)
  const next = rest.search(/\n(async )?function \w+|\n\/\/ /)
  return src.slice(start, next < 0 ? undefined : start + 10 + next)
}

describe('M1: refresh pós-mutação não vira erro da operação', () => {
  it.each(['handleBulkPay', 'handleBulkDelete', 'confirmDelete'])('%s: refresh via helper seguro, nunca softRefresh cru', (name) => {
    const b = fnBody(read(PAGE), name)
    expect(b).toContain('refreshListSafe()')
    expect(b).not.toMatch(/await softRefresh\(\)/)
  })
  it('helper engole erro e avisa', () => {
    const b = fnBody(read(PAGE), 'refreshListSafe')
    expect(b).toMatch(/try\s*{\s*await softRefresh\(\)/)
    expect(b).toContain('Não foi possível atualizar a lista')
  })
})

describe('M2: catch do pagamento em lote', () => {
  it('mostra mensagem do servidor, avisa resultado ambíguo e atualiza a lista', () => {
    const b = fnBody(read(PAGE), 'handleBulkPay')
    const c = b.slice(b.indexOf('catch'))
    expect(c).toContain('Erro ao pagar comissões')
    expect(c).toMatch(/statusMessage|deleteErrorMessage|serverErrorMessage/)
    expect(c).toContain('alguns itens podem ter sido pagos')
    expect(c).toContain('refreshListSafe()')
  })
})

describe('M3: limpeza do plano órfão', () => {
  const src = () => read('server/api/commissions/index.post.ts')
  it('confere o erro do delete e avisa na mensagem', () => {
    const s = src()
    const i = s.indexOf('Best-effort cleanup')
    const c = s.slice(i)
    expect(c).toMatch(/error:\s*cleanupError|cleanupError/)
    expect(c).toContain('console.error')
    expect(c).toMatch(/\.eq\('organization_id'/)
  })
})

describe('Baixos', () => {
  it('modal de resultado: banner crítico com role=alert', () => {
    expect(read('app/components/reports/commissions/CommissionsBulkResultModal.vue')).toMatch(/v-if="summary\.hasCritical"[\s\S]{0,200}role="alert"/)
  })
  it('campos de motivo com maxlength 500', () => {
    const s = read(PAGE)
    expect(s).toMatch(/v-model="deleteReason"[\s\S]{0,120}:maxlength="500"/)
    expect(s).toMatch(/v-model="bulkDeleteReason"[\s\S]{0,120}:maxlength="500"/)
  })
  it('OSCommissionsCard.confirmPaySingle usa withOrigin', () => {
    const s = read('app/components/service-orders/detail/OSCommissionsCard.vue')
    expect(s).toMatch(/pay-commissions-bulk',\s*withOrigin\(/)
  })
  it('versions.post: pré-check de versão trata o erro', () => {
    const s = read('server/api/commissions/[id]/versions.post.ts')
    expect(s).toMatch(/error:\s*existingVersionError/)
    expect(s).toMatch(/if \(existingVersionError\)[\s\S]{0,120}statusCode: 500/)
  })
  it('buildCommissionConflictMessage filtra categorias por organização', () => {
    const s = read('server/utils/employee-commission-plans.ts')
    const i = s.indexOf('from(\'product_categories\').select(\'name\')')
    expect(i).toBeGreaterThan(0)
    expect(s.slice(i, i + 160)).toContain('.eq(\'organization_id\', organizationId)')
  })
})
