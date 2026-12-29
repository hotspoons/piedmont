// Does everything that stands on the ground come with the ground? In a headless Chromium: a fast drive, then jumps.
//
//   node probes/keepup.mjs <address of the build>/index.html <site> [out.json] ['{"speed":45,"seconds":60,"path":[[x,y],...],"jumps":[[x,y],...]}']
//
// Every kind of thing is looked at in the same way, whatever builds it: every quarter of a second, each mesh and each
// instance within 500 m of the eye that was not there before, under the layer it hangs in. For each: how long after the
// FINE ground under it (`site.groundFine`) it came, and how far off the eye was. `late` is the share that came nearer
// than 200 m: those the player sees arrive. After a jump: s until nine tenths of what came within 200 m was there.
// The way is the map's first road unless `path` says another, in site metres; take it through a town the page has not
// loaded at its start. Below the tables, the builder's units by kind: s of its queue each took, and of that s of work.
//
// Drawing does nothing (on the processor a frame would take a second), so frame times here are script alone. Run it on
// the build before and the one after, on the same machine. CHROME names the browser if Playwright's is not installed.
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
const [page, site, out = '', opt = '{}'] = process.argv.slice(2), o = { speed: 45, seconds: 60, wait: 25, jumps: null, ...JSON.parse(opt) }
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage'] })
const p = await b.newPage({ viewport: { width: 480, height: 270 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
await p.addInitScript(() => { for (const G of [WebGL2RenderingContext.prototype]) for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements']) G[k] = () => {} })
const t0 = Date.now()
await p.goto(`${page}?ui=dev#${site}?fresh`, { timeout: 120000 })
await p.waitForFunction(() => window.piedmont?.site?.graded, null, { timeout: 900000 })
const load = (Date.now() - t0) / 1000
const got = await p.evaluate(async (o) => {
  const P = window.piedmont, S = P.site, NEAR = 500, SEEN = 200, CELL = 50, wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const now = () => performance.now() / 1000
  const path = (o.path ?? S.manifest.spine.coords).map(([x, y]) => [x, -y]), cum = [0]
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]))
  const total = cum.at(-1)
  const at = (s) => { let i = 1; while (i < path.length - 1 && cum[i] < s) i++; const l = cum[i] - cum[i - 1] || 1, f = Math.min(1, (s - cum[i - 1]) / l), a = path[i - 1], q = path[i]; return { x: a[0] + (q[0] - a[0]) * f, z: a[1] + (q[1] - a[1]) * f, dx: (q[0] - a[0]) / l, dz: (q[1] - a[1]) / l } }
  const eye = { x: 0, z: 0 }
  const put = (x, z, dx, dz) => { eye.x = x; eye.z = z; const y = (S.groundAt(x, z) ?? 0) + 2; if (P.fly) P.fly.enabled = false; P.orbit.enabled = false; P.camera.position.set(x, y, z); P.orbit.target.set(x + dx * 40, y - 0.5, z + dz * 40); P.camera.lookAt(P.orbit.target) }
  const seen = new Set(), fine = new Map(), units = new Map(), frames = []
  let things = [], since = now(), last = performance.now(), on = true
  const cellOf = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
  const V = P.camera.position.clone(), M = P.camera.matrix.clone()
  const kindOf = (layer, o) => { const n = (o.name || o.parent?.name || '').split(':').slice(0, 2).join(':').replace(/[\d.,-]+$/, ''); return n ? `${layer} / ${n}` : layer }
  const note = (kind, x, z, quiet) => {
    const d = Math.hypot(x - eye.x, z - eye.z)
    if (!(d < NEAR)) return
    const k = `${kind}|${Math.round(x)}|${Math.round(z)}`
    if (seen.has(k)) return
    seen.add(k)
    if (!quiet) things.push({ kind, x, z, t: now(), d })
  }
  const look = (quiet = false) => {
    const a = Math.floor(eye.x / CELL), c = Math.floor(eye.z / CELL), n = NEAR / CELL
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const k = `${a + i},${c + j}`; if (!fine.has(k) && S.groundFine((a + i + 0.5) * CELL, (c + j + 0.5) * CELL)) fine.set(k, now()) }
    for (const [layer, root] of Object.entries(S.layers)) if (root?.isObject3D && !/terrain|ground|spine|markers|horizon|far/.test(layer)) root.traverse((m) => {
      const g = m.geometry
      if (!g?.attributes?.position) return
      if (m.isInstancedMesh) { const kind = kindOf(layer, m); for (let i = 0; i < Math.min(m.count, 40000); i++) { const e = m.instanceMatrix.array, q = i * 16; if (e[q] || e[q + 2] || e[q + 5]) { V.set(e[q + 12], e[q + 13], e[q + 14]).applyMatrix4(m.matrixWorld); note(kind, V.x, V.z, quiet) } } return }
      if (!g.boundingSphere) g.computeBoundingSphere()
      const s = g.boundingSphere
      // a mesh for a whole quarter kilometre stands under many cells: the one nearest the eye counts
      V.copy(s.center).applyMatrix4(m.matrixWorld)
      const far = Math.hypot(V.x - eye.x, V.z - eye.z), k = far > s.radius ? (far - s.radius) / far : 0
      if (s.radius > 0 && !seen.has(m.uuid)) { if (far - s.radius < NEAR) { seen.add(m.uuid); if (!quiet) things.push({ kind: kindOf(layer, m), x: eye.x + (V.x - eye.x) * k, z: eye.z + (V.z - eye.z) * k, t: now(), d: Math.max(0, far - s.radius) }) } }
    })
    for (const u of S.graded().recent) units.set(`${u.key}@${u.at}`, u)
  }
  const pick = (v, q) => { const w = [...v].sort((a, c) => a - c); return w.length ? w[Math.min(w.length - 1, Math.floor(w.length * q))] : null }
  const r1 = (v) => (v === null ? null : +v.toFixed(1))
  const table = () => {
    const by = new Map()
    for (const t of things) { const g = fine.get(cellOf(t.x, t.z)); (by.get(t.kind) ?? by.set(t.kind, []).get(t.kind)).push({ ...t, lag: g === undefined ? null : t.t - Math.max(g, since) }) }
    return [...by].map(([kind, v]) => { const lag = v.filter((t) => t.lag !== null).map((t) => t.lag); return { kind, n: v.length, 'after ground p50': r1(pick(lag, 0.5)), p90: r1(pick(lag, 0.9)), 'eye at p50': Math.round(pick(v.map((t) => t.d), 0.5)), 'late %': Math.round(100 * v.filter((t) => t.d < SEEN).length / v.length), 'there 90% s': r1(pick(v.filter((t) => t.d < SEEN).map((t) => t.t - since), 0.9)) } }).sort((a, c) => (c['there 90% s'] ?? 0) - (a['there 90% s'] ?? 0))
  }
  const unitTable = () => { const by = new Map(); for (const u of units.values()) { const k = u.key.split(':')[0], e = by.get(k) ?? by.set(k, { unit: k, n: 0, wall: 0, work: 0, longest: 0 }).get(k); e.n++; e.wall += u.wall / 1000; e.work += u.ms / 1000; e.longest = Math.max(e.longest, u.wall / 1000) } return [...by.values()].map((e) => ({ ...e, wall: r1(e.wall), work: r1(e.work), longest: r1(e.longest) })).sort((a, c) => c.wall - a.wall) }
  const tick = () => { const t = performance.now(); frames.push(t - last); last = t; if (on) requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
  const start = at(0)
  put(start.x, start.z, start.dx, start.dz)
  await wait(o.wait * 1000)
  look(true); units.clear(); frames.length = 0; since = now()
  // the drive
  let next = 0
  const from = now(), res = {}
  for (let s = 0; now() - from < o.seconds && s < total - 50;) { await new Promise((r) => requestAnimationFrame(r)); s = (now() - from) * o.speed; const q = at(Math.min(total, s)); put(q.x, q.z, q.dx, q.dz); if (now() > next) { look(); next = now() + 0.25 } res.metres = Math.round(s) }
  const count = () => ({ n: frames.length, p50: r1(pick(frames, 0.5)), p95: r1(pick(frames, 0.95)), p99: r1(pick(frames, 0.99)), worst: Math.round(Math.max(...frames)) })
  const cells = () => [...units.values()].filter((u) => u.key.startsWith('street:')).map((u) => ({ 'a cell': u.key, began: r1((u.at - u.wall) / 1000 - since), wall: r1(u.wall / 1000), work: r1(u.ms / 1000) }))
  res.drive = { frames: count(), kinds: table(), units: unitTable(), cells: cells() }
  // the jumps: along the drive, where it has not been, and wherever was asked for
  const to = o.jumps ?? [0.45, 0.65, 0.85].map((f) => at(total * f)).map((q) => [q.x, -q.z])
  res.jumps = []
  for (const [x, y] of to) {
    things = []; units.clear(); fine.clear(); frames.length = 0
    put(x, -y, 1, 0); since = now(); look(true)
    while (now() - since < o.wait) { put(x, -y, 1, 0); look(); await wait(250) }
    const g = [...fine].filter(([k]) => { const [i, j] = k.split(',').map(Number); return Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL + y) < SEEN }).map(([, t]) => t - since)
    res.jumps.push({ at: [Math.round(x), Math.round(y)], ground: r1(pick(g, 0.9)), frames: count(), kinds: table(), units: unitTable(), cells: cells(), left: S.graded().pendingNear })
  }
  on = false
  return res
}, o)
await b.close()
got.load = load
if (out) writeFileSync(out, JSON.stringify(got))
const print = (rows, top = 40) => { if (!rows.length) return console.log('  nothing'); const ks = Object.keys(rows[0]); console.log('  ' + ks.map((k, i) => (i ? k.padStart(17) : k.padEnd(44))).join('')); for (const r of rows.slice(0, top)) console.log('  ' + ks.map((k, i) => (i ? String(r[k] ?? '-').padStart(17) : String(r[k]).slice(0, 43).padEnd(44))).join('')) }
console.log(`${site}: loaded in ${load.toFixed(0)} s; ${got.metres} m at ${o.speed} m/s; ms between frames ${JSON.stringify(got.drive.frames)}`)
print(got.drive.kinds); print(got.drive.units); print(got.drive.cells)
for (const j of got.jumps) { console.log(`\njump to ${j.at}: fine ground within 200 m after ${j.ground} s; ms between frames ${JSON.stringify(j.frames)}; ${j.left} units left`); print(j.kinds); print(j.units); print(j.cells) }
