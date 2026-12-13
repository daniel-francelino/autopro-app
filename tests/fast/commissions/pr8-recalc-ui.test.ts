// PR-8 (US-06): asserções ESTÁTICAS do front do recálculo (sem navegador). RED até a UI existir.
// Decisões propostas: o modal de recálculo vive num componente cujo nome contém "Recalc" (em app/components),
// chama a rota de preview, pede motivo, mostra o diff, desabilita linhas pagas com tooltip; o campo de data da
// regeração tem ícone de ajuda (UTooltip/UPopover com ícone de ajuda).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { globSync } from 'node:fs'

const ROOT = process.cwd()
const candidates = (globSync('app/components/**/*Recalc*.vue', { cwd: ROOT }) as string[])
const src = candidates.map(f => readFileSync(join(ROOT, f), 'utf8')).join('\n')

describe('PR-8 UI estática do modal de recálculo', () => {
  it('existe um componente de modal de recálculo', () => {
    expect(candidates.length).toBeGreaterThan(0)
  })
  it('chama o preview e mostra o diff (atual -> novo)', () => {
    expect(src).toMatch(/generate-commissions\/preview/)
    expect(src).toMatch(/currentAmount/)
    expect(src).toMatch(/newAmount/)
  })
  it('pede motivo obrigatório (limite 500) e só confirma com motivo', () => {
    expect(src).toMatch(/reason/)
    expect(src).toMatch(/maxlength|:maxlength|\.length\s*>\s*500|500/)
    expect(src).toMatch(/disabled|:disabled/)
  })
  it('linhas pagas ficam desabilitadas com tooltip', () => {
    expect(src).toMatch(/recalculable/)
    expect(src).toMatch(/UTooltip/)
  })
  it('campo de data da regeração tem ícone de ajuda', () => {
    expect(src).toMatch(/referenceDate/)
    expect(src).toMatch(/i-lucide-(circle-help|help-circle|info)/)
  })
})
