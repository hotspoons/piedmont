// Lateness legs (lateness.mjs) in a headless Chromium, off against on, for a machine with no graphics card:
//
//   node probes/lateness-headless.mjs <address of the build>/index.html <out.json> '[["crofton-world",{"speed":90},"FAR_WORLD:0"],["crofton-world",{"speed":90}]]'
//
// One fresh page a leg. DRAW CALLS DO NOTHING: drawn on the processor a frame takes a second, and the builders, who
// work between frames, would get a different share of the clock in every run. Without them a frame costs its script,
// and the eye moves by the clock, so both runs give the builders the same wall time for each metre. What this
// cannot say: frame times on a real card, and anything about the picture (masks drawn on the card stay empty).
// CHROME names the browser if Playwright's own is not installed.
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
const [page, out, legs] = process.argv.slice(2), probe = readFileSync(new URL('./lateness.mjs', import.meta.url), 'utf8')
const all = []
for (const [site, opts, knobs] of JSON.parse(legs)) {
  const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  let r
  const errs = new Map(), boot = []
  try {
    const p = await b.newPage({ viewport: { width: 640, height: 360 } })
    p.on('console', (m) => { const t = m.text(); if (t.startsWith('[boot')) boot.push(t); if (m.type() === 'error' && !t.includes('404')) errs.set(t.slice(0, 200), (errs.get(t.slice(0, 200)) ?? 0) + 1) }); p.on('pageerror', (e) => errs.set('PAGE ' + e.message.slice(0, 300), 1))
    await p.addInitScript(() => { const G = WebGL2RenderingContext.prototype; for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) G[k] = () => {} })
    const t0 = Date.now()
    await p.goto(`${page}#${site}?fresh${knobs ? '&knobs=' + knobs : ''}`, { timeout: 120000 })
    await p.waitForFunction(() => window.piedmont?.site?.plants?.(), null, { timeout: 400000 })
    const load = (Date.now() - t0) / 1000
    if (opts) { await p.addScriptTag({ content: probe }); r = await p.evaluate(async (o) => { piedmont.detail?.use?.('high'); const r = await lateness(o); delete r.trees; return { ...r, far: piedmont.site.farWorld?.(), steps: latenessSteps, rows: latenessRows } }, opts) } else r = {}
    r.load = load
  } catch (e) { r = { err: String(e.stack).slice(0, 500) } }
  await b.close()
  all.push({ site, knobs, opts, ...r, boot, errs: [...errs] })
  writeFileSync(out, JSON.stringify(all))
  console.log(site, knobs ?? 'on', JSON.stringify(opts), r.err ?? JSON.stringify({ load: r.load, metres: r.metres, ahead: r.ahead, missed: r.missed, frame: r.frame, long: r.longTasks, errs: [...errs].slice(0, 4) }))
}
