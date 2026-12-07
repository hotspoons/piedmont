#!/usr/bin/env node
// Boot the game headlessly, wait for the site, evaluate an expression in the page and print it as
// JSON — the quick question to a running world that look-check's minutes-long frames are not.
//
//   node scripts/page-eval.mjs <url> '<js expression>'
//   node scripts/page-eval.mjs http://localhost:5185/#dc-core 'piedmont.site.facades?.stats()'
//
// The expression sees `piedmont` (window.piedmont) and may be async (it is awaited). Exit 0 with
// the value on stdout; 1 with the error.
import { chromium } from 'playwright'

const url = process.argv[2] ?? 'http://localhost:5185/#dc-core'
const expr = process.argv[3] ?? 'piedmont.site.manifest.slug'
const settle = Number(process.env.EVAL_SETTLE_S ?? 4) * 1000
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('pageerror', (e) => errors.push(`page: ${e.message}`))
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.waitForFunction(() => !!globalThis.piedmont?.site?.manifest?.slug, null, { timeout: 300_000, polling: 500 })
  // EVAL_AT=0.5: teleport this far along the spine first, as look-check's LOOK_AT does
  const at = process.env.EVAL_AT ? Number(process.env.EVAL_AT) : null
  if (at !== null) {
    await page.evaluate((at) => {
      const p = globalThis.piedmont
      const c = p.site.manifest.spine?.coords ?? []
      const q = c[Math.min(c.length - 1, Math.max(0, Math.floor(c.length * at)))]
      const tp = p.chrome?.teleport ?? p.teleport
      if (q && tp) tp(q[0], q[1])
    }, at)
  }
  await page.waitForTimeout(settle)
  const out = await page.evaluate(async (src) => {
    const piedmont = globalThis.piedmont
    const v = await new Function('piedmont', `return (async () => (${src}))()`)(piedmont)
    try { return JSON.stringify(v, null, 1) } catch { return String(v) }
  }, expr)
  console.log(out)
} catch (e) {
  errors.push(`page-eval: ${e.message.split('\n')[0]}`)
}
await browser.close()
for (const e of errors) console.error(`ERROR  ${e}`)
process.exit(errors.length ? 1 : 0)
