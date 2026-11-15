import type { CommissionBreakdownLine } from '~/components/service-orders/CommissionBreakdownPopover.vue'
import { formatCurrency } from '~/utils/service-orders'
import { formatCommissionFormula, getCommissionCalcRows } from '~/utils/commission-calc'

export type EmployeeCommissionPdfInput = {
  orderNumber: string | number | null
  employeeName: string
  /** Quando há comissão manual aplicada nesta OS: nome da configuração usada. */
  overridePlanName?: string | null
  lines: CommissionBreakdownLine[]
  total: number
}

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 40
const LINE_H = 12

/** Gera o PDF (A4 retrato) da comissão estimada de um funcionário em uma OS, com o cálculo de cada item passo a passo. */
export async function buildEmployeeCommissionPdf(input: EmployeeCommissionPdfInput): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)

  const dark = rgb(0.12, 0.16, 0.22)
  const muted = rgb(0.34, 0.39, 0.45)
  const lineColor = rgb(0.82, 0.85, 0.89)
  const panel = rgb(0.96, 0.97, 0.98)

  const contentW = PAGE_W - MARGIN * 2
  const right = PAGE_W - MARGIN

  function clip(text: string, maxWidth: number, font: typeof regular, size: number) {
    let value = String(text || '')
    if (font.widthOfTextAtSize(value, size) <= maxWidth) return value
    while (value.length > 0 && font.widthOfTextAtSize(`${value}...`, size) > maxWidth) value = value.slice(0, -1)
    return `${value}...`
  }

  let page = pdf.addPage([PAGE_W, PAGE_H])
  let y = PAGE_H - MARGIN

  const textRight = (text: string, size: number, font: typeof regular, color: ReturnType<typeof rgb>, yy: number, xRight = right) => {
    page.drawText(text, { x: xRight - font.widthOfTextAtSize(text, size), y: yy, size, font, color })
  }

  // ─── Cabeçalho ───
  page.drawText('Cálculo da comissão do funcionário', { x: MARGIN, y, size: 16, font: bold, color: dark })
  y -= 20
  page.drawText(`OS #${input.orderNumber ?? '—'}`, { x: MARGIN, y, size: 11, font: regular, color: muted })
  y -= 26

  page.drawText('Funcionário', { x: MARGIN, y, size: 8, font: regular, color: muted })
  y -= 13
  page.drawText(clip(input.employeeName, contentW, bold, 12), { x: MARGIN, y, size: 12, font: bold, color: dark })
  y -= 16
  if (input.overridePlanName) {
    page.drawText(`Comissão manual aplicada nesta OS: ${input.overridePlanName}`, { x: MARGIN, y, size: 8, font: regular, color: muted })
    y -= 14
  }

  // Como ler o cálculo (uma vez, no topo).
  y -= 4
  const legend = [
    'Como o valor é calculado: cada item usa a regra da sua categoria.',
    'Percentual: aplicado sobre a receita líquida (valor do item - desconto rateado) ou sobre o lucro',
    '(receita líquida - custo - impostos rateados, nunca abaixo de zero). Valor fixo: valor por unidade × quantidade.',
    'Desconto e impostos da OS são rateados proporcionalmente entre os itens que geram comissão para este funcionário.'
  ]
  for (const text of legend) {
    page.drawText(text, { x: MARGIN, y, size: 7.5, font: regular, color: muted })
    y -= 10
  }
  y -= 8

  page.drawLine({ start: { x: MARGIN, y }, end: { x: right, y }, thickness: 0.8, color: lineColor })
  y -= 18

  if (!input.lines.length) {
    page.drawText('Nenhum item comissionado para este funcionário.', { x: MARGIN, y, size: 9, font: regular, color: muted })
    y -= 18
  }

  // ─── Um bloco por item ───
  for (const row of input.lines) {
    const calcRows = row.calc ? getCommissionCalcRows(row.calc) : []
    const blockH = 14 + (row.sublabel || row.calc?.ruleName ? LINE_H : 0)
      + (row.calc ? 8 + calcRows.length * LINE_H + LINE_H + 6 : 0) + 12

    if (y - blockH < MARGIN + 50) {
      page = pdf.addPage([PAGE_W, PAGE_H])
      y = PAGE_H - MARGIN
    }

    // título do item + comissão
    page.drawText(clip(row.label, contentW - 90, bold, 10), { x: MARGIN, y, size: 10, font: bold, color: dark })
    textRight(formatCurrency(row.amount), 10, bold, dark, y)
    y -= 14

    const ruleText = [row.sublabel, row.calc?.ruleName].filter(Boolean).join(' · ')
    if (ruleText) {
      page.drawText(clip(`Regra: ${ruleText}`, contentW, regular, 8), { x: MARGIN, y, size: 8, font: regular, color: muted })
      y -= LINE_H
    }

    if (row.calc) {
      const boxTop = y - 2
      const boxH = 8 + calcRows.length * LINE_H + LINE_H + 4
      page.drawRectangle({ x: MARGIN, y: boxTop - boxH, width: contentW, height: boxH, color: panel })

      let cy = boxTop - 12
      for (const calcRow of calcRows) {
        const font = calcRow.strong ? bold : regular
        page.drawText(calcRow.label, { x: MARGIN + 8, y: cy, size: 8, font, color: calcRow.strong ? dark : muted })
        textRight(formatCurrency(calcRow.value), 8, font, calcRow.strong ? dark : muted, cy, right - 8)
        cy -= LINE_H
      }
      page.drawText(clip(formatCommissionFormula(row.calc, row.amount), contentW - 16, bold, 8.5), {
        x: MARGIN + 8, y: cy, size: 8.5, font: bold, color: dark
      })
      y = boxTop - boxH - 4
    }

    y -= 10
    page.drawLine({ start: { x: MARGIN, y }, end: { x: right, y }, thickness: 0.5, color: lineColor })
    y -= 14
  }

  // ─── Total ───
  if (y < MARGIN + 60) {
    page = pdf.addPage([PAGE_W, PAGE_H])
    y = PAGE_H - MARGIN
  }
  page.drawText('Total da comissão estimada', { x: MARGIN, y, size: 11, font: bold, color: dark })
  textRight(formatCurrency(input.total), 11, bold, dark, y)
  y -= 26

  const generatedAt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date())
  page.drawText(`Valor estimado conforme as regras de comissão vigentes. Valores exibidos arredondados em 2 casas. Gerado em ${generatedAt}.`, {
    x: MARGIN, y, size: 7, font: regular, color: muted
  })

  const bytes = await pdf.save()
  return new Blob([bytes as BlobPart], { type: 'application/pdf' })
}
