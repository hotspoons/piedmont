// What of the world stays behind after one has been elsewhere? In a headless Chromium.
//
//   node probes/stays.mjs <page> <site> [name:x,y,z,tx,ty,tz ...]
//
// The page is loaded, put down at the first place and left until nothing near is open: that is a FRESH page there.
// Then it is put down at each of the others in turn, and at last at the first again. At every stop, after a garbage
// collection, it counts by kind: objects and meshes in the scene, those shown, geometries, triangles, the megabytes of
// their arrays on the card, textures; the script's heap and its arrays; bodies and colliders; and what a frame costs
// the processor, section by section, with the picture really drawn. The last line is home again against fresh.
//
//   CHROME names the browser; LIMIT seconds a stop may take (120); GPU=1 draws through WebGPU; LONG=1 prints every kind;
//   PROF=<path> writes a .cpuprofile of the frames at the first stop and the last; OUT=<file> keeps the numbers as JSON;
//   CALLS=1 also says what the draw calls of a frame are of, by pass (the size of what it draws into) and kind;
//   HEAP=1 also says which code allocated what is still alive at the last stop and was not at the first;
//   SETTLE seconds are waited at the first stop and the last before anything is timed (20);
//   DRIVE=1 drives 24 s along the spine at 35 m/s at the first stop and the last, and says what its frames were made of.
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const COUNT = () => {
  const P = window.piedmont, S = P.site, root = S.group.parent ?? S.group, kinds = {}, geos = new Map(), tex = new Map()
  const layer = new Map(Object.entries(S.layers).filter(([, o]) => o).map(([k, o]) => [o, k]))
  const add = (k) => (kinds[k] ??= { objects: 0, meshes: 0, shown: 0, tris: 0, mb: 0 })
  const bytes = (a) => { const q = a.isInterleavedBufferAttribute ? a.data : a; return q.count * (a.isInterleavedBufferAttribute ? q.stride : a.itemSize) * (q.array?.BYTES_PER_ELEMENT ?? 4) }
  const seen = new Set()
  const walk = (o, kind, shown) => {
    kind = layer.get(o) ?? (kind || (o.parent === S.group ? o.name || 'other' : ''))
    const vis = shown && o.visible, name = kind === 'road' && o.parent !== S.group ? `road/${(o.name || 'other').replace(/[\d,:.-]+$/, '')}` : kind || o.name || 'other'
    const k = add(name)
    k.objects++
    if (o.isMesh || o.isLine || o.isPoints) {
      k.meshes++
      if (vis) k.shown++
      const g = o.geometry
      if (g && !geos.has(g)) {
        let b = 0
        for (const a of Object.values(g.attributes)) { const q = a.isInterleavedBufferAttribute ? a.data : a; if (!seen.has(q)) { seen.add(q); b += bytes(a) } }
        if (g.index && !seen.has(g.index)) { seen.add(g.index); b += bytes(g.index) }
        geos.set(g, b)
        k.mb += b / 1e6
        k.tris += (g.index?.count ?? g.attributes.position?.count ?? 0) / 3
      }
      if (o.isInstancedMesh && !seen.has(o.instanceMatrix)) { seen.add(o.instanceMatrix); k.mb += bytes(o.instanceMatrix) / 1e6 }
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) for (const v of Object.values(m ?? {})) if (v?.isTexture && !tex.has(v)) { const i = v.image; tex.set(v, (i?.width ?? 0) * (i?.height ?? 0) * (i?.depth ?? 1) * 4 / 1e6) }
    }
    for (const c of o.children) walk(c, kind, vis)
  }
  walk(root, '', true)
  const ph = P.physics?.stats?.() ?? {}, g = S.graded()
  const all = { objects: 0, meshes: 0, shown: 0, tris: 0, mb: 0 }
  for (const k of Object.values(kinds)) for (const n in all) all[n] += k[n]
  return { kinds, all, geometries: geos.size, textures: tex.size, textureMb: [...tex.values()].reduce((a, b) => a + b, 0), bodies: ph.bodies ?? 0, colliders: ph.colliders ?? 0, catalogued: ph.catalogued ?? 0, tiles: S.vtileCache?.() ?? 0, units: g.total, built: g.built, held: g.held ?? null, gone: g.gone ?? null }
}

/** the frame's own clock, section by section, for `s` seconds; `move`: where the eye is at a time, or it stands */
const FRAMES = async ({ s, line }) => {
  const P = window.piedmont, S = P.site, A = window.apex ?? P, rows = [], gaps = []
  const total = line ? line.length - 1 : 0
  const drawn0 = window.drawn ?? 0
  let t0 = performance.now(), was = t0
  while (performance.now() - t0 < s * 1000) {
    if (line) {
      const f = Math.min(total - 1.001, ((performance.now() - t0) / 1000) * 35 / 10), i = Math.floor(f), k = f - i, a = line[i], b = line[i + 1], y = a[2] + (b[2] - a[2]) * k + 2
      const x = a[0] + (b[0] - a[0]) * k, n = a[1] + (b[1] - a[1]) * k, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      if (P.fly) P.fly.enabled = false
      P.camera.position.set(x, y, -n); P.orbit.target.set(x + ((b[0] - a[0]) / L) * 30, y - 1, -(n + ((b[1] - a[1]) / L) * 30)); P.orbit.update()
    }
    await new Promise((r) => requestAnimationFrame(r))
    const now = performance.now(), np = S.nearPerf
    gaps.push(now - was); was = now
    rows.push({ ...A.framePerf, ...Object.fromEntries(Object.entries(np).filter(([, v]) => typeof v === 'number').map(([k, v]) => [`near.${k}`, v])) })
  }
  const pick = (l, q) => l.sort((a, b) => a - b)[Math.floor(l.length * q)] ?? 0, out = {}
  for (const k of Object.keys(rows[0] ?? {})) out[k] = +pick(rows.map((r) => r[k] ?? 0), 0.5).toFixed(2)
  const sum = rows.map((r) => Object.entries(r).reduce((a, [k, v]) => (k.startsWith('near.') ? a : a + v), 0))
  // what a walk of the whole scene costs, whoever asks for it
  const root = S.group.parent, walk = () => { const t = performance.now(); let n = 0; root.traverse(() => { n++ }); return performance.now() - t }
  const mats = () => { const t = performance.now(); root.updateMatrixWorld(); return performance.now() - t }
  return { frames: rows.length, cpu: +pick(sum, 0.5).toFixed(1), cpu95: +pick(sum, 0.95).toFixed(1), gap: +pick(gaps, 0.5).toFixed(1), gapMax: +Math.max(...gaps).toFixed(0), calls: Math.round(((window.drawn ?? 0) - drawn0) / Math.max(1, rows.length)), over50: gaps.filter((g) => g > 50).length, walk: +pick(Array.from({ length: 9 }, walk), 0.5).toFixed(2), matrices: +pick(Array.from({ length: 33 }, mats), 0.5).toFixed(2), sections: out }
}

const DEFAULT = ['beltway:13287.6,8928.9,24,13200,9060,22', 'tunnel:1777.8,-741,4.1,1778.2,-840,0.5', 'whitehurst:-2520,-419,8,-2600,-400,8', 'springfield:-11950,-12900,56,-11900,-12830,55', 'connecticut:-3850,10962.5,68.5,-3760,10985,70', 'downtown:0,0,20,100,60,10']
const [page, site, ...given] = process.argv.slice(2), places = (given.length ? given : DEFAULT).map((s) => { const [name, w] = s.split(':'); return { name, v: w.split(',').map(Number) } })
const GPU = !!process.env.GPU, LIMIT = Number(process.env.LIMIT ?? 120)
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', ...(GPU ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'] : [])] })
const p = await b.newPage({ viewport: { width: 960, height: 120 } })
p.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)))
// the picture is worked out and handed in, but nothing is painted: software takes a second over what a card does in ten milliseconds
await p.addInitScript(() => {
  const stop = (o, names) => { for (const n of names) { const f = o?.prototype?.[n]; if (f) o.prototype[n] = function (...a) { window.drawn = (window.drawn ?? 0) + 1; if (window.painting) return f.apply(this, a) } } }
  stop(window.WebGL2RenderingContext, ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements'])
  stop(window.GPURenderPassEncoder, ['draw', 'drawIndexed'])
  stop(window.GPURenderBundleEncoder, ['draw', 'drawIndexed'])
})
/** what one frame hands to the card: by the target's size, then by kind */
const CALLS = async () => {
  const P = window.piedmont, r = P.renderer, was = r.renderBufferDirect, out = {}, S = P.site, layer = new Map(Object.entries(S.layers).filter(([, o]) => o).map(([k, o]) => [o, k]))
  const kindOf = (o) => { for (let q = o; q; q = q.parent) { const l = layer.get(q); if (l) return `${l}/${(o.name || o.parent?.name || '?').replace(/[\d,:.-]+$/, '')}`; if (/^(far-|traffic|terrain)/.test(q.name)) return q.name.replace(/:.*/, '') } return o.name || o.parent?.name || o.type }
  r.renderBufferDirect = function (cam, scene, geo, mat, o, group) { const t = r.getRenderTarget(), k = `${t ? `${t.width}x${t.height}` : 'screen'}${mat.isMeshDepthMaterial ? ' depth' : ''}`; const q = (out[k] ??= {}), n = kindOf(o); q[n] = (q[n] ?? 0) + 1; return was.call(this, cam, scene, geo, mat, o, group) }
  await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)))
  for (const k in out) for (const n in out[k]) out[k][n] = 0
  const N = 16
  for (let i = 0; i < N; i++) await new Promise((f) => requestAnimationFrame(f))
  r.renderBufferDirect = was
  return Object.entries(out).map(([k, q]) => [k, Object.entries(q).map(([n, c]) => [n, c / N]).filter(([, c]) => c >= 0.5).sort((a, b) => b[1] - a[1])]).map(([k, l]) => [k, l.reduce((s, [, c]) => s + c, 0), l]).sort((a, b) => b[1] - a[1])
}
const cdp = await p.context().newCDPSession(p)
if (process.env.HEAP) await cdp.send('HeapProfiler.startSampling', { samplingInterval: 131072, includeObjectsCollectedByMajorGC: false, includeObjectsCollectedByMinorGC: false })
await p.goto(`${page}?ui=dev#${site}?fresh&phys=1${GPU ? '&gpu=blind' : ''}`, { timeout: 120000 })
await p.waitForFunction(() => !!window.piedmont?.site, null, { timeout: 900000 })
await p.evaluate(() => { const r = window.piedmont.renderer, d = r.render; window.drawing = (on) => { r.render = on ? d : () => {} }; window.drawing(false) })
const go = async ({ name, v }, prof) => {
  const t0 = Date.now()
  await p.evaluate((v) => { const P = window.piedmont; window.hold = () => { if (P.fly) P.fly.enabled = false; P.camera.position.set(v[0], v[2], -v[1]); P.orbit.target.set(v[3], v[5] ?? v[2], -v[4]); P.orbit.update() }; window.hold() }, v)
  for (let idle = 0; Date.now() - t0 < LIMIT * 1000 && idle < 4;) { await p.waitForTimeout(1000); idle = (await p.evaluate(() => { window.hold(); const g = window.piedmont.site.graded(); return g.pendingNear + g.unfinishedHere })) ? 0 : idle + 1 }
  const took = (Date.now() - t0) / 1000
  await p.waitForTimeout(3000)
  await p.evaluate(() => window.drawing(true))
  // programs are made at the first picture
  await p.evaluate(async () => { const t0 = performance.now(); for (let ok = 0, was = t0; ok < 15 && performance.now() - t0 < 120000;) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); ok = n - was < 150 ? ok + 1 : 0; was = n; window.hold() } }).catch(() => {})
  // what grows and what is planted comes after the building, a little a frame
  if (prof !== undefined) await p.waitForTimeout(Number(process.env.SETTLE ?? 20) * 1000)
  if (process.env.CALLS && prof !== undefined) for (const [k, n, l] of await p.evaluate(CALLS)) if (n >= 3) console.log(`      into ${k}: ${n.toFixed(0)} calls: ${l.slice(0, 32).map(([a, c]) => `${a} ${c.toFixed(c < 10 ? 1 : 0)}`).join(', ')}`)
  if (prof) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start') }
  const f = await p.evaluate(FRAMES, { s: 12 })
  if (prof) writeFileSync(`${prof}.cpuprofile`, JSON.stringify((await cdp.send('Profiler.stop')).profile))
  const line = process.env.DRIVE && prof !== undefined ? await p.evaluate(() => { const c = window.piedmont.site.manifest.spine.coords, out = []; let left = 0; for (let i = 3000; i < c.length - 1 && out.length < 90; i++) { const w = Math.hypot(c[i + 1][0] - c[i][0], c[i + 1][1] - c[i][1]); for (; left < w && out.length < 90; left += 10) out.push([0, 1, 2].map((k) => c[i][k] + (c[i + 1][k] - c[i][k]) * left / w)); left -= w } return out }) : null
  const drive = line ? await p.evaluate(FRAMES, { s: 24, line }) : null
  if (line) await p.evaluate(() => window.hold())
  await p.evaluate(() => window.drawing(false))
  await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage')
  const h = await cdp.send('Runtime.getHeapUsage'), c = await p.evaluate(COUNT)
  return { name, took, ...c, heap: h.usedSize / 1e6, arrays: (h.backingStorageSize ?? 0) / 1e6, frame: f, drive }
}
const say = (q) => {
  console.log(`${q.name.padEnd(12)} ${q.took.toFixed(0).padStart(4)} s  objects ${q.all.objects}  meshes ${q.all.meshes} (${q.all.shown} shown)  geometries ${q.geometries}  tris ${(q.all.tris / 1e6).toFixed(1)} M  card ${q.all.mb.toFixed(0)} MB  textures ${q.textures} ${q.textureMb.toFixed(0)} MB  heap ${q.heap.toFixed(0)} + arrays ${q.arrays.toFixed(0)} MB  bodies ${q.bodies}/${q.colliders} of ${q.catalogued}  units ${q.built}${q.held !== null ? `, ${q.held} held, ${q.gone} let go` : ''}`)
  const fr = (f, w) => console.log(`   ${w}: cpu ${f.cpu} ms (p95 ${f.cpu95}), ${f.frames} frames, gap ${f.gap} (most ${f.gapMax}, ${f.over50} over 50), ${f.calls} calls; a walk ${f.walk}, matrices ${f.matrices}; ${Object.entries(f.sections).filter(([, v]) => v >= 0.15).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`)
  fr(q.frame, 'standing')
  if (q.drive) fr(q.drive, 'driving')
  if (process.env.LONG) for (const [k, v] of Object.entries(q.kinds).sort((a, b) => b[1].mb - a[1].mb)) if (v.objects > 5 || v.mb > 0.5) console.log(`      ${k.padEnd(28)} ${String(v.objects).padStart(6)} objects ${String(v.meshes).padStart(6)} meshes ${String(v.shown).padStart(6)} shown ${(v.tris / 1e3).toFixed(0).padStart(7)} k tris ${v.mb.toFixed(1).padStart(7)} MB`)
}
// live bytes by the function that allocated them, and by the nearest of ours above it
const living = async () => {
  const { profile } = await cdp.send('HeapProfiler.getSamplingProfile'), own = new Map(), at = (c) => `${c.functionName || '(anon)'} ${c.url.split('/').pop().split('?')[0]}:${c.lineNumber + 1}`
  const walk = (n, path) => { const c = n.callFrame, here = /\/src\//.test(c.url) ? [at(c), ...path].slice(0, 3) : path; if (n.selfSize) { const k = here.join(' < ') || at(c); own.set(k, (own.get(k) ?? 0) + n.selfSize) } for (const q of n.children) walk(q, here) }
  walk(profile.head, [])
  return own
}
const alive = []
const got = []
for (const [i, q] of [...places, places[0]].entries()) {
  const ends = i === 0 || i === places.length, r = await go(q, ends ? (process.env.PROF ? `${process.env.PROF}-${i ? 'back' : 'fresh'}` : null) : undefined)
  got.push(r); say(r)
  if (process.env.HEAP && ends) alive.push(await living())
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(got))
}
const [a, z] = [got[0], got.at(-1)], rel = (x, y) => `${y.toFixed(1)} against ${x.toFixed(1)} (${(y / Math.max(1e-9, x) * 100 - 100).toFixed(0)} %)`
console.log(`home again against fresh: objects ${rel(a.all.objects, z.all.objects)}, card ${rel(a.all.mb, z.all.mb)} MB, heap ${rel(a.heap, z.heap)}, arrays ${rel(a.arrays, z.arrays)}, cpu ${rel(a.frame.cpu, z.frame.cpu)} ms${a.drive ? `, driving ${rel(a.drive.cpu, z.drive.cpu)} ms` : ''}`)
if (alive.length === 2) for (const [k, v] of [...alive[1]].map(([k, v]) => [k, v - (alive[0].get(k) ?? 0)]).sort((x, y) => y[1] - x[1]).slice(0, 40)) console.log(`      ${(v / 1e6).toFixed(1).padStart(7)} MB more  ${k}`)
await b.close()
