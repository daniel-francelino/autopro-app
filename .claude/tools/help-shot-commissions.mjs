#!/usr/bin/env node
/**
 * help-shot-commissions.mjs — regera os prints da visão "Por conclusão da OS" do Relatório de Comissões (cards e painel da Comissão estimada).
 * Uso: HELP_URL=http://localhost:3001 node .claude/tools/help-shot-commissions.mjs   (precisa de `pnpm dev` e do usuário demo)
 */
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'

const base = process.env.HELP_URL ?? 'http://localhost:3000'
const state = '.help-shot-state.json'
const out = 'public/help/reports'
const b = await chromium.launch()
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'pt-BR', storageState: existsSync(state) ? state : undefined })
const p = await ctx.newPage()
await p.goto(base + '/app/reports/commissions', { waitUntil: 'load', timeout: 120000 })
if (p.url().includes('/login')) {
  await p.getByLabel(/e-?mail/i).fill(process.env.HELP_EMAIL ?? 'admin@demo.autopro.test')
  await p.locator('input[type=password]').first().fill(process.env.HELP_PASSWORD ?? 'Demo@12345')
  await p.locator('button[type=submit]').first().click()
  await p.waitForURL(/\/app/, { timeout: 30000 })
  await ctx.storageState({ path: state })
  await p.goto(base + '/app/reports/commissions', { waitUntil: 'load', timeout: 120000 })
}
await p.addStyleTag({ content: '#nuxt-devtools-container, [id^="nuxt-devtools"], [class*="nuxt-devtools"] { display: none !important }' })
await p.getByText('Conferência', { exact: true }).first().waitFor({ timeout: 60000 })
await p.getByText(/Não lançada|Lançada|Parcial/).first().waitFor({ timeout: 90000 })
await p.waitForTimeout(3000)
await p.evaluate(() => window.scrollTo(0, 0))
const top = await p.getByText('Filtros', { exact: true }).first().boundingBox()
const lastCard = await p.getByText('Comissão estimada', { exact: true }).first().boundingBox()
await p.screenshot({ path: `${out}/commissions-conclusao-cards.png`, fullPage: true, clip: { x: 64, y: Math.max(0, top.y - 48), width: 1376, height: lastCard.y + lastCard.height - top.y + 90 } })
console.log('commissions-conclusao-cards')
await p.getByText('Comissão estimada', { exact: true }).first().click()
await p.waitForTimeout(2500)
const dlg = p.locator('[role=dialog]').first()
await dlg.waitFor({ timeout: 15000 })
await dlg.screenshot({ path: `${out}/commissions-conclusao-estimativa.png` })
console.log('commissions-conclusao-estimativa')
await b.close()
