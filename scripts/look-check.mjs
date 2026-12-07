#!/usr/bin/env node
// Boot the game in headless Chromium (SwiftShader), let it draw, and photograph the world by day
// and by night — the check that a shader change actually compiles and draws, which boot-check
// cannot see (a shader error is a console error on the first frame that draws it, after the site
// is up). Writes shots/<slug>-day.png and shots/<slug>-night.png and prints every console error.
//
//   node scripts/look-check.mjs [url]       default http://localhost:5185/#dc-downtown
//   LOOK_SETTLE_S=20 node scripts/look-check.mjs
//   LOOK_TUNE='{"WATER_LEVEL":-50}' node scripts/look-check.mjs   knobs to set before shooting
//   LOOK_AT=0.3 node scripts/look-check.mjs                        teleport this far along the spine first
//   LOOK_TIMES='dusk=16:00' node scripts/look-check.mjs            which frames: name=local time, comma-separated
//
// SwiftShader has no EXT_clip_control, so the renderer falls back to log depth and the puddle
// reflections stand down; add `?depth=standard` to the url to see them under a forward buffer.
//
// Exit 0 when the site came up and no shader or page error was seen; 1 otherwise.
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const url = process.argv[2] ?? 'http://localhost:5185/#dc-downtown'
const settle = Number(process.env.LOOK_SETTLE_S ?? 12) * 1000
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('pageerror', (e) => errors.push(`page: ${e.message}`))
page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 400)) })
mkdirSync('shots', { recursive: true })

let slug = null
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.waitForFunction(() => !!globalThis.piedmont?.site?.manifest?.slug, null, { timeout: 300_000, polling: 500 })
  slug = await page.evaluate(() => globalThis.piedmont.site.manifest.slug)
  const tune = process.env.LOOK_TUNE ? JSON.parse(process.env.LOOK_TUNE) : {}
  const at = process.env.LOOK_AT ? Number(process.env.LOOK_AT) : null
  await page.evaluate(({ tune, at }) => {
    const p = globalThis.piedmont
    for (const [k, v] of Object.entries(tune)) if (!p.tune.set(k, v)) console.warn(`look-check: no knob ${k}`)
    if (at !== null) {
      const c = p.site.manifest.spine?.coords ?? []
      const q = c[Math.min(c.length - 1, Math.max(0, Math.floor(c.length * at)))]
      const tp = p.chrome?.teleport ?? p.teleport
      if (q && tp) console.log(`look-check: teleport ${q[0].toFixed(0)},${q[1].toFixed(0)} -> ${tp(q[0], q[1])}`)
    }
  }, { tune, at })
  const shoot = async (name, time) => {
    await page.evaluate((t) => globalThis.piedmont.time.setLocal(undefined, t, 'America/New_York'), time)
    await page.waitForTimeout(settle)
    const info = await page.evaluate(() => {
      const p = globalThis.piedmont
      const g = p.site.graded?.()
      return { sun: p.time.sun?.(), cone: g?.cone, composer: !!p.composer, passes: p.composer?.passes?.map((x) => x.constructor.name) }
    })
    console.log(`${name}: ${JSON.stringify(info)}`)
    await page.screenshot({ path: `shots/${slug}-${name}.png` })
  }
  // LOOK_TIMES='day=12:00,night=22:00' — or 'dusk=16:00' for one low-sun frame against the light
  const times = (process.env.LOOK_TIMES ?? 'day=12:00,night=22:00').split(',').map((s) => s.split('='))
  for (const [name, t] of times) await shoot(name, t)
} catch (e) {
  errors.push(`look-check: ${e.message.split('\n')[0]}`)
}
await browser.close()
for (const e of errors) console.log(`ERROR  ${e}`)
if (slug && errors.length === 0) {
  console.log(`look-check: OK — shots/${slug}-day.png and shots/${slug}-night.png`)
  process.exit(0)
}
console.log(`look-check: FAILED — ${errors.length} error(s)`)
process.exit(1)
