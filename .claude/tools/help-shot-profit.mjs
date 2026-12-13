#!/usr/bin/env node
/**
 * help-shot-profit.mjs — regera os prints da ajuda do Relatório de Lucro (Mensal e Anual) em public/help/reports/.
 * Uso: node .claude/tools/help-shot-profit.mjs   (precisa de `pnpm dev` rodando e do usuário demo; ver help-shot.mjs)
 */
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'

const base = process.env.HELP_URL ?? 'http://localhost:3000'
const state = '.help-shot-state.json'
const out = 'public/help/reports'
const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'pt-BR', storageState: existsSync(state) ? state : undefined })
const p = await ctx.newPage()
await p.goto(base + '/app/reports/profit', { waitUntil: 'load', timeout: 120000 })
if (p.url().includes('/login')) {
  await p.getByLabel(/e-?mail/i).fill(process.env.HELP_EMAIL ?? 'admin@demo.autopro.test')
  await p.locator('input[type=password]').first().fill(process.env.HELP_PASSWORD ?? 'Demo@12345')
  await p.locator('button[type=submit]').first().click()
  await p.waitForURL(/\/app/, { timeout: 30000 })
  await ctx.storageState({ path: state })
  await p.goto(base + '/app/reports/profit', { waitUntil: 'load', timeout: 120000 })
}
await p.addStyleTag({ content: '#nuxt-devtools-container, [id^="nuxt-devtools"], [class*="nuxt-devtools"] { display: none !important }' })
await p.waitForTimeout(6000)

const card = text => p.getByText(text, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"rounded-lg") or contains(@class,"ring")][1]')
const shot = async (loc, name) => {
  await loc.scrollIntoViewIfNeeded()
  await loc.screenshot({ path: `${out}/${name}.png` })
  console.log(name)
}

// Mensal: da faixa de filtros até o fim dos cards de Pagamentos
const kpiBox = async (lastText) => {
  await p.evaluate(() => window.scrollTo(0, 0))
  const top = await p.getByText('Filtros', { exact: true }).first().boundingBox()
  const last = await p.getByText(lastText).first().boundingBox()
  return { x: 64, y: Math.max(0, top.y - 48), width: 1376, height: last.y + last.height - top.y + 40 }
}
await p.evaluate(() => window.scrollTo(0, 0))
await p.screenshot({ path: `${out}/profit-mensal-kpis.png`, fullPage: true, clip: await kpiBox('Informativo: não altera lucro') })
console.log('profit-mensal-kpis')
await shot(card('Margem vs meta'), 'profit-mensal-meta')
const grp = p.getByText(/Despesas por grupo/i).first().locator('xpath=ancestor::div[contains(@class,"rounded-lg") or contains(@class,"ring")][1]')
await shot(grp, 'profit-mensal-grupos')

// Anual
await p.getByRole('tab', { name: /Anual/ }).click()
await p.waitForTimeout(3500)
await p.evaluate(() => window.scrollTo(0, 0))
await p.screenshot({ path: `${out}/profit-anual-resumo.png`, fullPage: true, clip: await kpiBox('Informativo: não altera lucro') })
console.log('profit-anual-resumo')
await shot(p.getByText(/Venda x Custos/i).first().locator('xpath=ancestor::div[contains(@class,"rounded-lg") or contains(@class,"ring")][1]'), 'profit-anual-grafico')
await shot(p.locator('table').first().locator('xpath=ancestor::div[contains(@class,"rounded-lg") or contains(@class,"ring")][1]'), 'profit-anual-tabela')
await b.close()
