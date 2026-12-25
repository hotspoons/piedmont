// IS A CAR PARK A CAR PARK. What grows on the asphalt, and how many bays a lot has.
//   node probes/lots.mjs <site> [--url http://127.0.0.1:8060/] [--max 24] [--jobs 4]
// Stands on each lot until its ground, grass and trees have arrived, then counts, inside its outline:
// trees (away from the planted islands, and on them), grass blades and undergrowth plants.
import { chromium } from 'playwright'
const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1] }
const site = args[0] ?? 'crofton-world', URL0 = opt('--url', 'http://127.0.0.1:8060/'), MAX = +opt('--max', 24), JOBS = +opt('--jobs', 4)
const open = async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] })
  const p = await b.newPage({ viewport: { width: 320, height: 200 } })
  p.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 300)))
  await p.goto(`${URL0}index.html#${site}`, { waitUntil: 'load', timeout: 120000 })
  await p.waitForFunction(() => !!window.piedmont?.site && !!window.piedmont.physics, null, { timeout: 600000 })
  await p.evaluate(() => {
    const P = window.piedmont, S = P.site, r = P.renderer
    r.render = () => {}; r.compileAsync = async () => {}; r.compile = () => new Set(); r.setAnimationLoop?.(null)
    const V3 = P.camera.position.constructor
    const inside = (g, x, z) => { let c = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) { const [a, b] = g[i], [e, f] = g[j]; if (b > z !== f > z && x < ((e - a) * (z - b)) / (f - b) + a) c = !c } return c }
    // only this probe moves the eye: the game's own frame would call every tile back to the car
    const near = S.updateNear.bind(S); S.updateNear = () => {}
    window.__near = (x, z) => { const eye = new V3(x, (S.groundAt(x, z) ?? 0) + 2, z); P.camera.position.copy(eye); near(eye, performance.now() / 1000, new V3(1, 0, 0), 0) }
    window.__lot = (k) => {
      const l = S.manifest.parking[k], ring = l.ring.map(([x, y]) => [x, -y]), holes = (l.holes ?? []).map((h) => h.map(([x, y]) => [x, -y]))
      const on = (x, z) => inside(ring, x, z) && !holes.some((h) => inside(h, x, z))
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length, R = Math.max(...ring.map((p) => Math.hypot(p[0] - cx, p[1] - cz)))
      const beds = []
      S.layers.parking.traverse((o) => { if (o.name === 'parking:islands') { const p = o.geometry.getAttribute('position'); for (let i = 0; i < p.count; i += 3) if (Math.hypot(p.getX(i) - cx, p.getZ(i) - cz) < R + 3) beds.push([p.getX(i), p.getZ(i)]) } })
      const out = { trees: 0, planted: 0, blades: 0, under: 0, looked: 0 }
      for (const [x, z] of S.treesNear(cx, cz, R)) if (on(x, z)) { if (beds.some((b) => Math.hypot(b[0] - x, b[1] - z) < 2.7)) out.planted++; else out.trees++ }
      const seen = new Set()
      S.layers.grass?.traverse((o) => { const g = o.geometry; if (!g || seen.has(g) || !o.visible) return; seen.add(g); const a = g.getAttribute('aRoot') ?? g.getAttribute('aCard'); if (!a) return; const n = Math.min(Number.isFinite(g.instanceCount) ? g.instanceCount : a.count, a.count); for (let i = 0; i < n; i++) if (Number.isFinite(a.getX(i))) { out.looked++; if (on(a.getX(i), a.getZ(i))) out.blades++ } })
      S.group.traverse((o) => { if (!o.isInstancedMesh || !/under|shrub|fern|litter/i.test(o.name + (o.parent?.name ?? ''))) return; for (let i = 0; i < o.count; i++) if (on(o.instanceMatrix.array[i * 16 + 12], o.instanceMatrix.array[i * 16 + 14]) && Math.abs(o.instanceMatrix.array[i * 16]) + Math.abs(o.instanceMatrix.array[i * 16 + 2]) > 1e-4) out.under++ })
      return out
    }
  })
  return p
}
const pages = await Promise.all(Array.from({ length: JOBS }, open))
const picks = await pages[0].evaluate((MAX) => { const l = window.piedmont.site.manifest.parking.map((p, i) => [p, i]).filter(([p]) => !/^(underground|multi-storey|rooftop)$/.test(p.kind ?? '')).map(([p, i]) => [i, p.ring.reduce((s, q) => s + q[0], 0) / p.ring.length, -p.ring.reduce((s, q) => s + q[1], 0) / p.ring.length, p.area_m2, !!p.inferred]); const n = Math.min(MAX, l.length); return Array.from({ length: n }, (_, i) => l[Math.floor((i * l.length) / n)]) }, MAX)
const T = { mapped: { lots: 0, ha: 0, trees: 0, planted: 0, blades: 0, under: 0, looked: 0 }, inferred: { lots: 0, ha: 0, trees: 0, planted: 0, blades: 0, under: 0, looked: 0 } }
let next = 0
await Promise.all(pages.map(async (p) => {
  while (next < picks.length) {
    const [k, x, z, a, inf] = picks[next++]
    for (let q = 0; q < 60; q++) { await p.evaluate(([x, z]) => window.__near(x, z), [x, z]); await p.waitForTimeout(200) }
    const r = await p.evaluate((k) => window.__lot(k), k), t = T[inf ? 'inferred' : 'mapped']
    if (r.trees + r.blades + r.under) console.log(`  lot ${k} at ${x.toFixed(0)},${z.toFixed(0)} ${a} m2: ${r.trees} trees, ${r.blades} blades, ${r.under} undergrowth`)
    t.lots++; t.ha += a / 1e4
    for (const n of ['trees', 'planted', 'blades', 'under', 'looked']) t[n] += r[n]
  }
}))
for (const [k, t] of Object.entries(T)) console.log(`${k.padEnd(9)} ${t.lots} lots ${t.ha.toFixed(1)} ha | on the asphalt: ${t.trees} trees, ${t.blades} of ${t.looked} grass blades and cards looked at, ${t.under} undergrowth | on islands: ${t.planted} trees`)
console.log(JSON.stringify(await pages[0].evaluate(() => window.piedmont.site.parkingCounts)))
process.exit(0)
