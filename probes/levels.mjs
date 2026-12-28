// What every reader of a height answers at a crossing, road by road, in a headless Chromium.
//
//   node probes/levels.mjs <address of the build>/index.html <site> <x> <y> [radius] [out.json]
//
// (x, y) in site metres. Walks each carriageway within the radius a metre at a time, over its middle and both its
// lanes' outer thirds, and holds each answer against that road's own height. DATA=<dir> serves <dir>/<site>/<file>.
import { existsSync, writeFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright'
const [page, site, X, Y, R = '120', out] = process.argv.slice(2)
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json' }
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: { width: 320, height: 200 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
if (process.env.DATA) await p.route(`**/sites/${site}/**`, (r) => {
  const rel = new URL(r.request().url()).pathname.split(`/sites/${site}/`)[1], f = join(process.env.DATA, site, normalize(rel).replace(/^(\.\.[/\\])+/, ''))
  return existsSync(f) ? r.fulfill({ path: f, contentType: TYPES[extname(f)] }) : r.continue()
})
await p.goto(`${page}?ui=dev#${site}?fresh`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
const t0 = Date.now()
for (let idle = 0; idle < 4 && Date.now() - t0 < 400000;) {
  await p.waitForTimeout(1500)
  const left = await p.evaluate(([x, y]) => { const P = window.piedmont; if (P.fly) P.fly.enabled = false; P.camera.position.set(x, (P.site.heightAt(x, y) ?? 0) + 40, -y); P.orbit.target.set(x + 5, P.site.heightAt(x, y) ?? 0, -y - 5); P.orbit.update(); const g = P.site.graded(); return g.pendingNear + g.unfinishedHere }, [+X, +Y])
  idle = left === 0 ? idle + 1 : 0
}
const got = await p.evaluate(([x, y, r]) => window.piedmont.site.levelsProbe(x, y, r), [+X, +Y, +R])
await b.close()
for (const q of got) {
  console.log(`\n${q.id} ${q.name ?? ''} (${q.highway}) ${q.n} points`)
  for (const [k, v] of Object.entries(q.off)) if (v.bad) console.log(`  ${k.padEnd(9)} off by over 0.5 m at ${v.bad}, worst ${v.worst.toFixed(1)} m at ${v.at.map((n) => n.toFixed(0))}`)
}
if (out) writeFileSync(out, JSON.stringify(got))
