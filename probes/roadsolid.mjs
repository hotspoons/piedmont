// Is the road you drive the road you see? Measured along every carriageway of a world.
//
//   node probes/roadsolid.mjs <site> [--url http://127.0.0.1:8060/] [--every 150] [--max 80] [--jobs 6] [--at x,z] [--json out.json]
//
// Stops are spread over the road network (or one, `--at`, in world metres). At each the car is put
// down, the world around it is left to finish building, and every lane within 70 m is walked a
// metre at a time. What it reports, and what each number accuses:
//
//   ground    the height the car's wheels stand on (physGroundAt) less the asphalt drawn there
//   bump      a kink of over 10 cm in that ground within 2 m: a step in the road the car hits
//   verge     grass, dirt or terrain drawn above the asphalt
//   twice     two sheets of asphalt over one point, 3 cm to 1.5 m apart: a floating ribbon
//   grass     asphalt the grass planter believes is open ground, per km of road walked
//   plants    undergrowth standing on the asphalt, plant by plant as drawn
//   hits      what a car-sized box swept down the lane runs into, by what put it there. A solid
//             thing in a lane is a fault whether or not it is drawn.
//
// Decks are skipped by the ground tests (the car rides a trimesh there) and kept in the sweep.
import { chromium } from 'playwright'
import { writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d }
const site = args[0] && !args[0].startsWith('--') ? args[0] : 'crofton-world'
const URL0 = opt('--url', 'http://127.0.0.1:8060/')
const EVERY = +opt('--every', 150), MAX = +opt('--max', 80), AT = opt('--at', null)
const JOBS = AT ? 1 : +opt('--jobs', 6)
const open = async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] })
  const page = await browser.newPage({ viewport: { width: 320, height: 200 } })
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 300)))
  await page.goto(`${URL0}index.html#${site}?lite=1`, { waitUntil: 'load', timeout: 120000 })
  await page.waitForFunction(() => !!window.piedmont?.site && !!window.piedmont.physics, null, { timeout: 600000 })
  // it measures meshes, not pixels: a software renderer spent over a minute on the first frame's shaders
  await page.evaluate(() => { const r = window.piedmont.renderer; r.render = () => {}; r.compileAsync = async () => {}; r.compile = () => new Set() })
  return page
}
const pages = await Promise.all(Array.from({ length: JOBS }, open))
const stops = AT ? [AT.split(',').map(Number)] : await pages[0].evaluate(({ EVERY, MAX }) => {
  const m = window.piedmont.site.manifest
  const lines = [m.spine.coords, ...(m.branches ?? []).map((b) => b.coords)]
  const all = [], taken = new Set()
  for (const l of lines) for (const c of l ?? []) {
    const k = `${Math.floor(c[0] / EVERY)},${Math.floor(c[1] / EVERY)}`
    if (!taken.has(k)) { taken.add(k); all.push([c[0], -c[1]]) }
  }
  // the same stops every time, spread over the whole list
  const n = Math.min(MAX, all.length)
  return Array.from({ length: n }, (_, i) => all[Math.floor((i * all.length) / n)])
}, { EVERY, MAX })

const T = { pts: 0, ground: [], bump: 0, bumps: [], verge: 0, twice: 0, grass: 0, plants: 0, undrawn: 0, steps: 0, hits: {} , where: [] }
const seen = new Set()
// each page takes a run of neighbouring stops, so what it built at one is there at the next
await Promise.all(pages.map(async (page, job) => {
for (let i = Math.floor((job * stops.length) / JOBS); i < Math.floor(((job + 1) * stops.length) / JOBS); i++) {
  const [x, z] = stops[i]
  await page.evaluate(([x, z]) => { const p = window.piedmont; p.chrome.teleport(x, -z); p.camera.position.set(x, (p.site.groundAt(x, z) ?? 0) + 30, z); p.orbit?.target?.set(x, p.site.groundAt(x, z) ?? 0, z) }, [x, z])
  let settled = true
  // the frame loop is slow under a software renderer: tell the streams where the eye is ourselves
  await page.waitForFunction(([x, z]) => { const S = window.piedmont.site, eye = window.piedmont.camera.position.clone().set(x, (S.groundAt(x, z) ?? 0) + 3, z); S.updateNear(eye, performance.now() / 1000); return S.graded().pendingNear === 0 }, [x, z], { timeout: 180000, polling: 500 }).catch(() => { settled = false })
  await page.waitForTimeout(400)
  const r = await page.evaluate(([X, Z]) => {
    const p = window.piedmont, S = p.site, P = p.physics
    const eye = { x: X, y: S.physGroundAt(X, Z) ?? 0, z: Z }
    // the streams as they would stand had the car been here a while: tiles, trunks, props, decks
    for (let k = 0; k < 60; k++) P.update(eye, 1 / 120)
    const R = 70, cell = 4
    const grid = new Map()
    const kinds = ['road', 'strip', 'terrain']
    const V = (a, m, i) => { const x = a.getX(i), y = a.getY(i), z = a.getZ(i), e = m.elements; return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]] }
    const add = (o, kind) => {
      const g = o.geometry, a = g?.getAttribute('position')
      if (!a) return
      g.boundingSphere ?? g.computeBoundingSphere()
      o.updateWorldMatrix(true, false)
      const c = g.boundingSphere.center.clone().applyMatrix4(o.matrixWorld)
      if (Math.hypot(c.x - X, c.z - Z) > g.boundingSphere.radius + R + 5) return
      const ix = g.index, n = ix ? ix.count : a.count
      const lim = Math.min(n, g.drawRange.start + (Number.isFinite(g.drawRange.count) ? g.drawRange.count : n))
      for (let t = g.drawRange.start; t + 2 < lim; t += 3) {
        const v = [0, 1, 2].map((k) => V(a, o.matrixWorld, ix ? ix.getX(t + k) : t + k))
        const x0 = Math.min(v[0][0], v[1][0], v[2][0]), x1 = Math.max(v[0][0], v[1][0], v[2][0]), z0 = Math.min(v[0][2], v[1][2], v[2][2]), z1 = Math.max(v[0][2], v[1][2], v[2][2])
        if (x1 < X - R || x0 > X + R || z1 < Z - R || z0 > Z + R || x1 - x0 > 120) continue
        for (let a = Math.floor(x0 / cell); a <= Math.floor(x1 / cell); a++) for (let b = Math.floor(z0 / cell); b <= Math.floor(z1 / cell); b++) {
          const k = `${a},${b}`; let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push([kind, v, o.name])
        }
      }
    }
    const shown = (o) => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true }
    S.layers.road.traverse((o) => { if (!o.isMesh || !shown(o)) return; if (o.geometry.getAttribute('aEdge')) add(o, 'strip'); else if (o.name.startsWith('road:') && o.name !== 'road:markings' && o.name !== 'road:kerb') add(o, 'road') })
    const hits = (x, z) => {
      const out = { road: [], strip: [], terrain: [] }
      for (const [kind, v] of grid.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`) ?? []) {
        const [A, B, C] = v
        const d = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2])
        if (Math.abs(d) < 1e-9) continue
        const u = ((B[2] - C[2]) * (x - C[0]) + (C[0] - B[0]) * (z - C[2])) / d, w = ((C[2] - A[2]) * (x - C[0]) + (A[0] - C[0]) * (z - C[2])) / d
        if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue
        out[kind].push(u * A[1] + w * B[1] + (1 - u - w) * C[1])
      }
      return out
    }
    const out = { pts: 0, ground: [], bumps: [], verge: [], twice: [], grass: [], holes: [], undrawn: 0, steps: 0, hits: [] }
    const lines = []
    for (const r of S.chains()) {
      let a = null
      for (let s = 0; s <= r.length_m; s += 10) {
        const q = r.at(s).pos, near = Math.hypot(q.x - X, q.z - Z) < R + 12
        if (near && a) lines.push([a[0], a[1], q.x, q.z, r.name ?? r.ref ?? `road ${r.index}`])
        a = near ? [q.x, q.z] : null
      }
    }
    // a court's turning circle lies beyond the last metre of its centreline
    for (const b of S.manifest.branches ?? []) for (const de of b.dead_ends ?? []) {
      if (de.kind !== 'cul_de_sac' || Math.hypot(de.x - X, -de.y - Z) > R + 12) continue
      const c = b.coords, last = Math.hypot(c[0][0] - de.x, c[0][1] - de.y) > Math.hypot(c[c.length - 1][0] - de.x, c[c.length - 1][1] - de.y)
      const p = last ? c[c.length - 1] : c[0], q = last ? c[c.length - 2] : c[1], h = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1
      const r = 1.5 * (de.radius_m || 9)
      lines.push([p[0], -p[1], p[0] + ((p[0] - q[0]) / h) * r, -(p[1] + ((p[1] - q[1]) / h) * r), `${b.name ?? 'court'} (circle)`])
    }
    for (const [ax, az, bx, bz, name] of lines) {
      const L = Math.hypot(bx - ax, bz - az); if (L < 0.5) continue
      const dx = (bx - ax) / L, dz = (bz - az) / L
      const e0 = S.edgeInfo((ax + bx) / 2, (az + bz) / 2, -1, true)
      const half = Math.max(1.5, Math.min(12, -e0.d))
      for (const off of [-half + 0.4, -half / 2, 0, half / 2, half - 0.4]) {
        const px = [], hs = []
        for (let s = 0; s < L; s += 1) {
          const x = ax + dx * s - dz * off, z = az + dz * s + dx * off
          if (Math.hypot(x - X, z - Z) > R) { hs.push(null); px.push(null); continue }
          const e = S.edgeInfo(x, z, -1, true)
          const g = S.physGroundAt(x, z)
          const deck = Math.abs(e.y - (g ?? e.y)) > 1.5
          hs.push(deck ? null : g); px.push([x, z])
          if (deck || g === null || e.d > -0.3) continue
          out.pts++
          const h = hits(x, z)
          const road = h.road.filter((y) => Math.abs(y - g) < 3).sort((a, b) => b - a)
          if (!road.length) { out.undrawn++; out.holes.push([0, +x.toFixed(1), +z.toFixed(1), name]); continue }
          out.ground.push([+(g - road[0]).toFixed(3), +x.toFixed(1), +z.toFixed(1), name])
          const over = Math.max(-9, ...h.strip.filter((y) => Math.abs(y - g) < 3)) - road[0]
          if (over > 0.005) out.verge.push([+over.toFixed(2), +x.toFixed(1), +z.toFixed(1), name])
          const gap = road[0] - road[road.length - 1]
          if (gap > 0.045 && gap < 1.5) out.twice.push([+gap.toFixed(2), +x.toFixed(1), +z.toFixed(1), name])
        }
        for (let i = 2; i < hs.length; i++) {
          if (hs[i] === null || hs[i - 1] === null || hs[i - 2] === null) continue
          out.steps++
          const k = Math.abs(hs[i] - 2 * hs[i - 1] + hs[i - 2])
          if (k > 0.1) out.bumps.push([+k.toFixed(2), +px[i - 1][0].toFixed(1), +px[i - 1][1].toFixed(1), name])
        }
      }
      // asphalt the field does not know about, looked for out past where the field says it ends
      for (let off = -half - 5; off <= half + 5; off += 0.5) for (let s = 0; s < L; s += 2) {
        const x = ax + dx * s - dz * off, z = az + dz * s + dx * off
        if (Math.hypot(x - X, z - Z) > R || S.grassRoadDistance(x, z) <= 0.25) continue
        const g = S.groundAt(x, z)
        if (hits(x, z).road.some((y) => Math.abs(y - g) < 1)) out.grass.push([+x.toFixed(1), +z.toFixed(1), name])
      }
      // the car: 1.8 wide, 4.4 long, its body from 0.35 to 1.4 m over the road, down each lane
      if (P.overlaps) for (const off of [-half * 0.5, 0, half * 0.5]) for (let s = 0; s < L; s += 2) {
        const x = ax + dx * s - dz * off, z = az + dz * s + dx * off
        if (Math.hypot(x - X, z - Z) > Math.min(R, 80)) continue
        const e = S.edgeInfo(x, z, -1, true)
        const g = Math.max(S.physGroundAt(x, z) ?? -1e9, e.d < 0 ? e.y : -1e9)
        for (const q of P.overlaps({ x, y: g + 0.9, z }, { x: 2.2, y: 0.5, z: 0.9 }, Math.atan2(dz, dx))) out.hits.push({ ...q, cx: +x.toFixed(1), cz: +z.toFixed(1), g: +g.toFixed(2), name })
      }
    }
    out.plants = 0
    S.group.traverse((o) => {
      if (!o.isInstancedMesh || !/^undergrowth/.test(o.name) || !o.visible) return
      const m = o.instanceMatrix.array
      for (let i = 0; i < o.count; i++) { const px = m[i * 16 + 12], pz = m[i * 16 + 14]; if (Math.hypot(px - X, pz - Z) < R && S.edgeInfo(px, pz, -1, true).d < -0.3 && Math.abs(S.edgeInfo(px, pz, -1, true).y - m[i * 16 + 13]) < 1) out.plants++ }
    })
    return out
  }, [x, z])
  T.plants += r.plants
  T.pts += r.pts; T.undrawn += r.undrawn; T.steps += r.steps
  T.ground.push(...r.ground); T.bumps.push(...r.bumps); T.bump += r.bumps.length
  T.verge += r.verge.length; T.twice += r.twice.length; T.grass += r.grass.length
  T.where.push(...r.holes.map((v) => ['undrawn', ...v]), ...r.verge.map((v) => ['verge', ...v]), ...r.twice.map((v) => ['twice', ...v]), ...r.grass.map((v) => ['grass', 0, ...v]))
  for (const h of r.hits) {
    const kind = h.kind.replace(/:\d+[A-Za-z]*$/, '').replace(/^deck:.*/, 'deck') + (h.soft ? ' (breaks)' : '')
    const id = `${kind}@${h.x.toFixed(1)},${h.z.toFixed(1)}`
    if (seen.has(id)) continue
    seen.add(id)
    const k = (T.hits[kind] ??= { count: 0, at: [] })
    k.count++
    if (k.at.length < 12) k.at.push({ name: h.name, car: [h.cx, h.cz], collider: [+h.x.toFixed(1), +h.y.toFixed(1), +h.z.toFixed(1)], half: h.half?.map((v) => +v.toFixed(2)), ground: h.g })
  }
  if (args.includes('-v')) console.log(i, x.toFixed(0), z.toFixed(0), r.pts, r.hits.length)
  if (!settled) console.log(`stop ${i} at ${x.toFixed(0)},${z.toFixed(0)}: still building after 180 s`)
}
}))
const d = T.ground.map((r) => Math.abs(r[0])).sort((a, b) => a - b)
const q = (p) => (d.length ? d[Math.min(d.length - 1, Math.floor(p * d.length))].toFixed(3) : '-')
const pct = (n, of) => `${((100 * n) / Math.max(1, of)).toFixed(2)} %`
console.log(`${site} ${URL0}  ${stops.length} stops, ${T.pts} points on pavement`)
console.log(`ground  |wheels - asphalt| p50 ${q(0.5)} p95 ${q(0.95)} p99 ${q(0.99)} max ${q(1)}; over 10 cm ${pct(d.filter((v) => v > 0.1).length, d.length)}, over 30 cm ${pct(d.filter((v) => v > 0.3).length, d.length)}`)
console.log(`bump    ${T.bump} kinks over 10 cm in ${T.steps} m, ${((1000 * T.bump) / Math.max(1, T.steps)).toFixed(2)} per km; worst ${Math.max(0, ...T.bumps.map((b) => b[0]))}`)
console.log(`verge   ${T.verge} (${pct(T.verge, T.pts)}) with ground drawn over the asphalt`)
console.log(`twice   ${T.twice} (${pct(T.twice, T.pts)}) under two sheets of asphalt`)
console.log(`grass   ${T.grass} samples (1 m2 each) where grass may grow on asphalt, ${((1000 * T.grass) / Math.max(1, T.steps / 5)).toFixed(1)} m2 per km of road`)
console.log(`plants  ${T.plants} undergrowth plants on the asphalt`)
console.log(`undrawn ${T.undrawn} (${pct(T.undrawn, T.pts)}) pavement in the field with no asphalt drawn`)
console.log('hits   ', Object.entries(T.hits).map(([k, v]) => `${k} ${v.count}`).join(', ') || 'none')
const j = opt('--json', null)
if (j) writeFileSync(j, JSON.stringify({ ...T, ground: T.ground.filter((r) => Math.abs(r[0]) > 0.1).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 500), bumps: T.bumps.sort((a, b) => b[0] - a[0]).slice(0, 300), where: T.where.slice(0, 4000) }, null, 1))
await Promise.all(pages.map((p) => p.context().browser().close()))
