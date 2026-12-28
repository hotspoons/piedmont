// Do a road and its bridge arrive together, and stay as they came? In a headless Chromium, on a fresh load.
//
//   node probes/arrival.mjs <address of the build>/index.html <site> <x> <y> [radius] [seconds]
//
// (x, y) in site metres. The camera stands still there from the first frame while the map streams in round it, and
// every frame is looked at: which bridges stand, and which pieces of road lie within the radius. Prints each bridge
// that was taken down or built again, each piece of road that was, and how long a road lay without the bridge under it.
// Fails (exit 1) where anything that was there has changed, or a road came without its bridge.
// DATA=<dir> serves <dir>/<site>/<file>; DIST=<dir> another build at the same address; CHROME names the browser.
import { existsSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { chromium } from 'playwright'
const [page, site, X, Y, R = '150', S = '300'] = process.argv.slice(2)
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: { width: 320, height: 200 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
const serve = (dir, from) => (r) => {
  const rel = new URL(r.request().url()).pathname.split(from)[1] ?? '', f = join(dir, normalize(rel).replace(/^(\.\.[/\\])+/, ''))
  return rel && existsSync(f) ? r.fulfill({ path: f, contentType: TYPES[extname(f)] }) : r.continue()
}
if (process.env.DATA) await p.route(`**/sites/${site}/**`, serve(join(process.env.DATA, site), `/sites/${site}/`))
if (process.env.DIST) { const at = new URL(page).pathname.replace(/index\.html$/, ''); await p.route(`**${at}**`, serve(process.env.DIST, at)) }
await p.goto(`${page}?ui=dev#${site}?fresh`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
await p.evaluate(([x, y, r]) => {
  const P = window.piedmont, seen = new Map(), log = [], t0 = performance.now(), now = () => +((performance.now() - t0) / 1000).toFixed(1)
  const z = P.site.heightAt(x, y) ?? 0
  P.renderer.render = () => {} // nothing is drawn: software GL takes seconds over a frame, and what comes between two frames is not seen
  const hold = () => { if (P.fly) P.fly.enabled = false; P.camera.position.set(x, z + 25, -y); P.orbit.target.set(x + 5, z, -y - 5); P.orbit.update() }
  const near = (o) => { const g = o.geometry; if (!g?.attributes?.position) return false; if (!g.boundingSphere) g.computeBoundingSphere(); const s = g.boundingSphere, m = o.matrixWorld.elements; return Math.hypot(s.center.x + m[12] - x, s.center.z + m[14] + y) < s.radius + r }
  const look = () => {
    hold()
    const here = new Map()
    for (const q of P.site.bridges?.list?.() ?? []) if (Math.hypot(q.at[0] - x, q.at[2] + y) < r + q.r) here.set(`bridge ${q.id}@${Math.round(q.s[0])}`, `${q.tris}:${q.piers}:${q.design.type}:${q.at.map((v) => v.toFixed(1))}`)
    P.site.layers.road?.traverse((o) => { if (o.isMesh && o.visible && /^road:(?!kerb|corner)/.test(o.name) && near(o)) here.set(`road ${o.parent?.userData?.farRoad ?? o.userData?.farRoad ?? o.name} ${o.name} ${o.geometry.boundingSphere.center.x.toFixed(0)},${o.geometry.boundingSphere.center.z.toFixed(0)}`, `${o.geometry.attributes.position.count}`) })
    for (const [k, v] of here) {
      const had = seen.get(k)
      if (!had) { seen.set(k, { v, first: now(), gone: null }); continue }
      if (had.gone !== null) { log.push({ t: now(), what: 'came back', k, after: +(now() - had.gone).toFixed(1) }); had.gone = null }
      if (had.v !== v) { log.push({ t: now(), what: 'changed', k, from: had.v, to: v }); had.v = v }
    }
    for (const [k, q] of seen) if (!here.has(k) && q.gone === null) { q.gone = now(); log.push({ t: q.gone, what: 'taken away', k }) }
    window.arrival = { seen: [...seen].map(([k, q]) => [k, q.first]), log, at: now(), left: P.site.graded().pendingNear + P.site.graded().unfinishedHere }
    requestAnimationFrame(look)
  }
  look()
}, [+X, +Y, +R])
const t0 = Date.now()
for (let idle = 0; idle < 6 && Date.now() - t0 < +S * 1000;) { await p.waitForTimeout(2000); idle = (await p.evaluate(() => window.arrival.left)) === 0 ? idle + 1 : 0 }
const got = await p.evaluate(() => window.arrival)
await b.close()
for (const [k, t] of got.seen.sort((a, c) => a[1] - c[1])) console.log(`${String(t).padStart(7)} s  ${k}`)
// the primary is one mesh for some kilometres round the eye, and slides along with it: a new one for the old, in one frame
const slid = (q) => q.what === 'taken away' && /^road (road:\S+) \1 /.test(q.k) && got.seen.some(([k, t]) => t === q.t && k.startsWith(q.k.split(' ').slice(0, 3).join(' ')))
got.log = got.log.filter((q) => !slid(q))
console.log(`\n${got.log.length} changes to what was already there, ${got.at} s watched, ${got.left} left to build`)
for (const q of got.log) console.log(`${String(q.t).padStart(7)} s  ${q.what}  ${q.k}${q.after !== undefined ? ` after ${q.after} s` : ''}${q.to ? ` ${q.from} -> ${q.to}` : ''}`)
// a bridge in the list is a road's: the first piece of that road and it are one frame
let late = 0
for (const [k, t] of got.seen) {
  const id = /^bridge ([^@]+)@/.exec(k)?.[1]
  const road = id && got.seen.filter(([q]) => q.startsWith(`road ${id} `)).map((q) => q[1])
  // its own piece of the road is one of these: some come before it, further along
  if (road?.length && !road.some((q) => Math.abs(q - t) < 0.05)) { late++; console.log(`late: ${k} came with no piece of its road; those came at ${road.sort((a, c) => a - c).join(', ')} s, it at ${t}`) }
}
for (const [k, t] of got.seen) if (/^bridge spine@/.test(k)) console.log(`${k}, the primary's, stood ${t} s after the first frame here`)
process.exit(got.log.length || late ? 1 : 0)
