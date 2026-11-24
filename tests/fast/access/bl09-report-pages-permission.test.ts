// BL-09: toda página reports/* declara requiredPermission (+ middleware workshop-permission, que não é global)
// com o mesmo ActionCode usado no menu (useReportsAccess).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = join(process.cwd(), 'app/pages/app/reports')
const EXPECTED: Record<string, string> = {
  'index': 'REPORTS_VIEW',
  'annual': 'REPORTS_VIEW',
  'customers': 'REPORTS_CUSTOMERS',
  'commissions': 'REPORTS_COMMISSIONS',
  'employees': 'REPORTS_EMPLOYEES',
  'purchases': 'REPORTS_PURCHASES',
  'costs': 'REPORTS_COSTS',
  'debtors': 'REPORTS_DEBTORS',
  'suppliers': 'REPORTS_SUPPLIERS',
  'profit': 'REPORTS_PROFIT',
  'sales-items': 'REPORTS_SALES'
}

describe('páginas reports/* com requiredPermission', () => {
  it('cobre todas as páginas existentes', () => {
    const pages = readdirSync(dir).filter(f => f.endsWith('.vue')).map(f => f.replace('.vue', '')).sort()
    expect(pages).toEqual(Object.keys(EXPECTED).sort())
  })

  it.each(Object.entries(EXPECTED))('%s exige ActionCode.%s', (page, code) => {
    const src = readFileSync(join(dir, `${page}.vue`), 'utf-8')
    expect(src).toContain(`requiredPermission: ActionCode.${code}`)
    expect(src).toContain(`middleware: 'workshop-permission'`)
  })
})
