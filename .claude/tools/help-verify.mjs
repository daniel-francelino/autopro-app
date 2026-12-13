import { chromium } from '@playwright/test'
const slugs = ['profit','commissions','costs','purchases','suppliers','debtors','employees','sales-items']
const b = await chromium.launch()
const ctx = await b.newContext({ viewport:{width:1440,height:900}, storageState:'.help-shot-state.json' })
const p = await ctx.newPage()
for (const s of slugs) {
  await p.goto(`http://localhost:3000/app/reports/${s}`, { waitUntil:'networkidle' })
  const btn = p.locator('button[aria-label*="juda" i], button[title*="juda" i]').first()
  const ok = await btn.count()
  if (ok) { await btn.click(); await p.waitForTimeout(800) }
  const imgs = await p.locator('[role=dialog] img').evaluateAll(a => a.map(i => i.complete && i.naturalWidth>0))
  console.log(s, 'botao:', !!ok, 'imgs:', imgs.length, 'quebradas:', imgs.filter(x=>!x).length)
}
await b.close()
