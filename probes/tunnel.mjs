// Can a car drive through a tunnel, and another over it?
//
//   node probes/tunnel.mjs <address of the build>/index.html <site> <road id> <manifest.json>
//
// Along the road's tunnels (`under_s`), and 30 m out at either end, it asks the SOLID world: where is the floor under a
// car, is the lane clear 8 m ahead at bumper and at roof height, is there a roof overhead, and does somebody who falls from above land on the
// hill. DATA=<dir> serves <dir>/<site>/<file> in place of the site's own; CHROME names the browser.
import { existsSync, readFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { chromium } from 'playwright'
const [page, site, id, file] = process.argv.slice(2)
const man = JSON.parse(readFileSync(file, 'utf8')), road = id === 'spine' ? man.spine : man.branches.find((b) => b.id === id)
const c = road.coords, cum = [0]
for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]))
const at = (s) => { let i = 1; while (i < c.length - 1 && cum[i] < s) i++; const t = Math.min(1, Math.max(0, (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1))), a = c[i - 1], b = c[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { x: a[0] + (b[0] - a[0]) * t, y: a[2] + (b[2] - a[2]) * t, z: -(a[1] + (b[1] - a[1]) * t), dx: (b[0] - a[0]) / l, dz: -(b[1] - a[1]) / l, up: (b[2] - a[2]) / l } }
const pts = []
for (const [a, b] of road.under_s ?? []) for (let s = Math.max(1, a - 30); s < Math.min(cum.at(-1) - 1, b + 30); s += 5) pts.push({ s, deep: s > a + 8 && s < b - 8, ...at(s) })
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: { width: 320, height: 200 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
if (process.env.DATA) await p.route(`**/sites/${site}/**`, (r) => { const f = join(process.env.DATA, site, normalize(new URL(r.request().url()).pathname.split(`/sites/${site}/`)[1]).replace(/^(\.\.[/\\])+/, '')); return existsSync(f) ? r.fulfill({ path: f }) : r.continue() })
await p.goto(`${page}?ui=dev#${site}?fresh&phys=1`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site && !!window.piedmont.physics, null, { timeout: 900000 })
const bad = { floor: [], ahead: [], roof: [], hill: [], ask: [] }
for (let k = 0; k < pts.length; k += 12) {
  const part = pts.slice(k, k + 12), mid = part[part.length >> 1]
  const got = await p.evaluate(async ({ part, mid, first }) => {
    const P = window.piedmont, S = P.site, W = P.physics, up = { x: 0, y: 1, z: 0 }, down = { x: 0, y: -1, z: 0 }
    if (P.fly) P.fly.enabled = false
    P.camera.position.set(mid.x, mid.y + 2, mid.z)
    // the first place waits for the map to arrive round it
    for (let t = 0, idle = 0; t < (first ? 240 : 20) && idle < 3; t++) { await new Promise((r) => setTimeout(r, 1000)); P.camera.position.set(mid.x, mid.y + 2, mid.z); const g = S.graded?.(); idle = !g || g.pendingNear + g.unfinishedHere === 0 ? idle + 1 : 0 }
    for (let i = 0; i < 25; i++) { W.update({ x: mid.x, y: mid.y, z: mid.z }, 1 / 60); await new Promise((r) => setTimeout(r, 40)) }
    return part.map((q) => {
      const from = { x: q.x, y: q.y + 1, z: q.z }, l = Math.hypot(1, q.up), dir = { x: q.dx / l, y: q.up / l, z: q.dz / l }, top = S.groundAt(q.x, q.z)
      const fl = W.rayHit(from, down, 30), hi = W.rayHit({ ...from, y: top + 1.5 }, down, 80)
      return { floor: fl === null ? null : from.y - fl, ahead: [0.7, 2.5].map((h) => W.rayHit({ ...from, y: q.y + h }, dir, 8)), roof: W.rayHit(from, up, 12), hill: hi === null ? null : top + 1.5 - hi, top, ask: S.groundAt(q.x, q.z, q.y + 0.5), edge: S.edgeDistance(q.x, q.z, q.y + 0.5) }
    })
  }, { part, mid, first: k === 0 })
  got.forEach((g, i) => {
    const q = part[i], say = (what, v) => bad[what].push(`s ${q.s.toFixed(0)} (${q.x.toFixed(0)}, ${(-q.z).toFixed(0)}): ${JSON.stringify(v)}`)
    if (g.floor === null || Math.abs(g.floor - q.y) > 0.5) say('floor', [g.floor, q.y])
    if (g.ahead.some((v) => v !== null)) say('ahead', g.ahead)
    if (g.ask === null || Math.abs(g.ask - q.y) > 0.5 || !(g.edge < 0)) say('ask', [g.ask, q.y, g.edge])
    if (q.deep && (g.roof === null || g.roof > 6 || g.roof < 3)) say('roof', g.roof)
    if (q.deep && (g.hill === null || g.hill < g.top - 0.5 /* higher: a building stands there */ || g.top < q.y + 4)) say('hill', [g.hill, g.top, q.y])
  })
}
await b.close()
console.log(`${id}: ${pts.length} places`)
for (const [k, l] of Object.entries(bad)) console.log(`${l.length ? 'FAIL' : 'ok  '} ${k}  ${l.length}`, l.slice(0, 12).join(' | '))
process.exit(Object.values(bad).some((l) => l.length) ? 1 : 0)
