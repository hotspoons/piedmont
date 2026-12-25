// WHICH SHEET OF GROUND IS ON TOP. The world draws the same ground several times over: the far
// horizon, a pyramid of terrain tiles, and on those the strips, lots, walks and roads. Only the
// finest one there is may be seen. This finds every place near the eye where a coarser one is.
//   node probes/sheets.mjs <site> [--url http://127.0.0.1:8060/] [--max 24] [--jobs 4] [--r 400] [--json f]
//
// Each stop is looked at while its tiles are still arriving, then settled, then driven away from at
// 30 m/s. Meshes are read as drawn, and the terrain's own cut-outs (visuals/roadcover.ts) applied.
//   coarse   a terrain level stands over a finer terrain level
//   over     terrain stands over a road, strip, lot or walk and nothing cuts it away
//   hole     no ground at all
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'
const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1] }
const site = args[0] ?? 'crofton-world'
const URL0 = opt('--url', 'http://127.0.0.1:8060/')
const MAX = +opt('--max', 24), JOBS = +opt('--jobs', 4), R = +opt('--r', 400)
const open = async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] })
  const page = await browser.newPage({ viewport: { width: 320, height: 200 } })
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 300)))
  await page.goto(`${URL0}index.html#${site}`, { waitUntil: 'load', timeout: 120000 })
  await page.waitForFunction(() => !!window.piedmont?.site && !!window.piedmont.physics, null, { timeout: 600000 })
  await page.evaluate((R) => {
    const P = window.piedmont, S = P.site, r = P.renderer
    r.render = () => {}; r.compileAsync = async () => {}; r.compile = () => new Set()
    P.renderer.setAnimationLoop?.(null)
    const V3 = P.camera.position.constructor
    // only this probe moves the eye: the game's own frame would call every tile back to the car
    const near = S.updateNear.bind(S); S.updateNear = () => {}
    window.__near = (x, z, fx, fz) => {
      const eye = new V3(x, (S.groundAt(x, z) ?? 0) + 2, z)
      P.camera.position.copy(eye)
      near(eye, performance.now() / 1000, fx === undefined ? undefined : new V3(fx, 0, fz), 0)
    }
    window.__sheets = (X, Z, step) => {
      const cell = 8, grid = new Map()
      const levelOf = (o) => {
        const n = o.name
        if (n === 'horizon') return -2
        if (n === 'terrain') return -1
        if (n.startsWith('terrain:')) return 14
        if (n.startsWith('pyr:')) return +n.slice(4).split('/')[0]
        if (n === 'strip') return 100
        if (n === 'parking:surface' || n.startsWith('sidewalk:') || (n.startsWith('road:') && n !== 'road:markings' && n !== 'road:kerb')) return 101
        return null
      }
      const add = (o, lv) => {
        const g = o.geometry, a = g.getAttribute('position'); if (!a) return
        const e = (o.updateWorldMatrix(true, false), o.matrixWorld.elements), p = a.array, ix = g.index?.array, st = a.stride ?? 3
        const n0 = g.drawRange.start, n1 = Math.min(ix ? ix.length : a.count, Number.isFinite(g.drawRange.count) ? n0 + g.drawRange.count : Infinity)
        for (let t = n0; t + 2 < n1; t += 3) {
          const v = []
          for (let k = 0; k < 3; k++) { const i = (ix ? ix[t + k] : t + k) * st; const x = p[i], y = p[i + 1], z = p[i + 2]; v.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]) }
          const x0 = Math.max(X - R, Math.min(v[0], v[3], v[6])), x1 = Math.min(X + R, Math.max(v[0], v[3], v[6])), z0 = Math.max(Z - R, Math.min(v[2], v[5], v[8])), z1 = Math.min(Z + R, Math.max(v[2], v[5], v[8]))
          if (x0 > x1 || z0 > z1) continue
          v.push(lv)
          for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) { const k = i * 100003 + j; const l = grid.get(k); if (l) l.push(v); else grid.set(k, [v]) }
        }
      }
      const walk = (o) => { if (!o.visible) return; if (o.isMesh && !o.isInstancedMesh) { const lv = levelOf(o); if (lv !== null) add(o, lv) } for (const c of o.children) walk(c) }
      walk(P.scene)
      const cut = (v, x, z) => o_cut(v, x, z)
      const o_cut = S.terrainCut ?? (() => false)
      const ceil = (lv) => (!S.terrainCut ? 2.5 : lv >= 0 && lv < 14 ? 60 : 5)
      const out = { n: 0, fine: 0, coarse: [], over: [], hole: [], levels: {} }
      for (let x = X - R + step / 2; x < X + R; x += step) for (let z = Z - R + step / 2; z < Z + R; z += step) {
        if (Math.hypot(x - X, z - Z) > R) continue
        const hs = []
        for (const v of grid.get(Math.floor(x / cell) * 100003 + Math.floor(z / cell)) ?? []) {
          const d = (v[5] - v[8]) * (v[0] - v[6]) + (v[6] - v[3]) * (v[2] - v[8]); if (Math.abs(d) < 1e-9) continue
          const a = ((v[5] - v[8]) * (x - v[6]) + (v[6] - v[3]) * (z - v[8])) / d, b = ((v[8] - v[2]) * (x - v[6]) + (v[0] - v[6]) * (z - v[8])) / d
          if (a < 0 || b < 0 || a + b > 1) continue
          hs.push([v[9], a * v[1] + b * v[4] + (1 - a - b) * v[7]])
        }
        out.n++
        // what the shaders throw away: a level where the stream says a finer one is drawn, and any
        // terrain in the band round the lowest detailed surface
        const detail = hs.filter((h) => h[0] >= 100)
        const low = Math.min(9999, ...detail.map((h) => h[1]))
        const terr = hs.filter((h) => h[0] < 100 && !(h[1] > low - 1.2 && h[1] < low + ceil(h[0])) && !cut(h[0], x, z))
        if (!terr.length && !detail.length) { out.hole.push([+x.toFixed(0), +z.toFixed(0), hs.length]); continue }
        const finest = Math.max(-9, ...hs.filter((h) => h[0] < 100).map((h) => h[0]))
        out.levels[finest] = (out.levels[finest] ?? 0) + 1
        const fineY = Math.max(-1e9, ...hs.filter((h) => h[0] === finest).map((h) => h[1]))
        const top = terr.reduce((a, b) => (b[1] > a[1] ? b : a), [0, -1e9])
        if (top[0] !== finest && top[1] > fineY + 0.05) out.coarse.push([+(top[1] - fineY).toFixed(2), +x.toFixed(0), +z.toFixed(0), top[0], finest])
        if (detail.length) {
          out.fine++
          const y = Math.max(...detail.map((h) => h[1]))
          if (top[1] > y + 0.05) out.over.push([+(top[1] - y).toFixed(2), +x.toFixed(0), +z.toFixed(0), top[0]])
        }
      }
      return out
    }
  }, R)
  return page
}
const pages = await Promise.all(Array.from({ length: JOBS }, open))
const stops = await pages[0].evaluate((MAX) => {
  const m = window.piedmont.site.manifest, all = [], taken = new Set()
  for (const l of [m.spine.coords, ...(m.branches ?? []).map((b) => b.coords)]) for (let i = 0; i + 1 < (l?.length ?? 0); i++) {
    const c = l[i], k = `${Math.floor(c[0] / 300)},${Math.floor(c[1] / 300)}`
    if (taken.has(k)) continue
    taken.add(k); const d = l[Math.min(l.length - 1, i + 12)], L = Math.hypot(d[0] - c[0], d[1] - c[1]) || 1
    all.push([c[0], -c[1], (d[0] - c[0]) / L, -(d[1] - c[1]) / L])
  }
  const n = Math.min(MAX, all.length)
  return Array.from({ length: n }, (_, i) => all[Math.floor((i * all.length) / n)])
}, MAX)
const T = {}
const put = (phase, r, stop) => {
  const t = (T[phase] ??= { looks: 0, n: 0, fine: 0, coarse: [], over: [], hole: [] })
  t.looks++; t.n += r.n; t.fine += r.fine
  for (const k of ['coarse', 'over', 'hole']) for (const v of r[k]) t[k].push([...v, stop])
}
await Promise.all(pages.map(async (page, job) => {
  for (let i = Math.floor((job * stops.length) / JOBS); i < Math.floor(((job + 1) * stops.length) / JOBS); i++) {
    const [x, z, fx, fz] = stops[i]
    const near = (x, z) => page.evaluate(([x, z, fx, fz]) => window.__near(x, z, fx, fz), [x, z, fx, fz])
    const look = (x, z, step) => page.evaluate(([x, z, step]) => window.__sheets(x, z, step), [x, z, step])
    for (const wait of [60, 250, 500, 900, 1500]) {
      for (let k = 0; k < 3; k++) { await near(x, z); await page.waitForTimeout(wait / 3) }
      put('arriving', await look(x, z, 14), i)
    }
    const t0 = Date.now()
    while (Date.now() - t0 < 60000) {
      const busy = await page.evaluate(([x, z]) => { window.__near(x, z); const S = window.piedmont.site; return S.graded().pendingNear + (S.pyramid?.().pending ?? 0) }, [x, z])
      if (!busy) break
      await page.waitForTimeout(300)
    }
    put('settled', await look(x, z, 6), i)
    // 30 m/s for ten seconds
    for (let k = 1; k <= 40; k++) {
      await near(x + fx * 7.5 * k, z + fz * 7.5 * k)
      await page.waitForTimeout(200)
      if (k % 10 === 0) put('driving', await look(x + fx * 7.5 * k, z + fz * 7.5 * k, 14), i)
    }
  }
}))
const pct = (a, b) => `${((100 * a) / Math.max(1, b)).toFixed(2)} %`
const q = (l) => { const s = l.map((v) => v[0]).sort((a, b) => a - b); return s.length ? `p50 ${s[s.length >> 1].toFixed(2)} max ${s[s.length - 1].toFixed(2)} m` : '' }
console.log(`${site} ${URL0}  ${stops.length} stops, ${R} m round each`)
for (const [k, t] of Object.entries(T)) console.log(`${k.padEnd(9)} coarse ${pct(t.coarse.length, t.n)} ${q(t.coarse)} | over ${pct(t.over.length, t.fine)} ${q(t.over)} | hole ${pct(t.hole.length, t.n)}`)
const f = opt('--json', null)
if (f) writeFileSync(f, JSON.stringify({ stops, T }))
process.exit(0)
