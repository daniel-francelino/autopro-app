#!/usr/bin/env node
/**
 * help-shot.mjs — captura prints das páginas de relatório para a ajuda lateral.
 * Uso: node .claude/tools/help-shot.mjs <rota-sem-/app/reports/> [--width 1440] [--open-help] [--full]
 *   ex.: node .claude/tools/help-shot.mjs profit
 * Saída: public/help/reports/<rota>-page.png (e <rota>-help.png com --open-help)
 * Login: HELP_EMAIL / HELP_PASSWORD (padrão: usuário demo do scripts/seed/load-demo.mjs).
 * Base: HELP_URL (padrão http://localhost:3000). Estado de sessão em .help-shot-state.json (ignorado pelo git).
 */
import { chromium } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'

const base = process.env.HELP_URL ?? 'http://localhost:3000'
const email = process.env.HELP_EMAIL ?? 'admin@demo.autopro.test'
const password = process.env.HELP_PASSWORD ?? 'Demo@12345'
const state = '.help-shot-state.json'
const args = process.argv.slice(2)
const slug = args.find(a => !a.startsWith('--'))
const width = Number(args[args.indexOf('--width') + 1]) || 1440
const outDir = 'public/help/reports'
await mkdir(outDir, { recursive: true })

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale: 'pt-BR', storageState: existsSync(state) ? state : undefined })
const page = await ctx.newPage()
const path = slug ? `/app/reports/${slug}` : '/app/reports'
await page.goto(base + path, { waitUntil: 'networkidle' })
if (page.url().includes('/login')) {
  await page.getByLabel(/e-?mail/i).fill(email)
  await page.locator('input[type=password]').first().fill(password)
  await page.locator('button[type=submit]').first().click()
  await page.waitForURL(/\/app/, { timeout: 30000 })
  await ctx.storageState({ path: state })
  await page.goto(base + path, { waitUntil: 'networkidle' })
}
await page.waitForTimeout(2500)
const name = slug ?? 'overview'
await page.screenshot({ path: `${outDir}/${name}-page.png`, fullPage: args.includes('--full') })
console.log('page ->', `${outDir}/${name}-page.png`, page.url())
if (args.includes('--open-help')) {
  await page.getByRole('button', { name: /ajuda/i }).first().click()
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${outDir}/${name}-help.png` })
  console.log('help ->', `${outDir}/${name}-help.png`)
}
await browser.close()
