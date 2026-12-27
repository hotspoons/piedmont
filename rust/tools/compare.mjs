// node rust/tools/compare.mjs <site>/web : TypeScript against wasm on a real map, on every fine tile and its roads.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { twin } from './bundle.mjs'
import { load } from './core.mjs'

const web = process.argv[2], real = { sin: Math.sin, cos: Math.cos, atan2: Math.atan2, pow: Math.pow }
const core = await load('simd'), m = JSON.parse(readFileSync(join(web, 'manifest.json'), 'utf8')), V = await twin()
const own = { sin: core.x.pm_sin, cos: core.x.pm_cos, atan2: core.x.pm_atan2, pow: core.x.pm_pow }
// (the bundle takes hold of Math.pow as it loads)
Object.assign(Math, own)
const T = await twin(true)
Object.assign(Math, real)

// ---- tiles: the pack as the worker reads it (sharp for the browser's PNG reader), and as pm_tile does
if (m.layers.pyramid) {
  const p = m.layers.pyramid, a = m.frame.anchor, anchor = [a.lon, a.lat, a.h]
  let tiles = 0, walls = 0, decoded = 0, most = 0, mostNorm = 0, same = [0, 0], floats = 0
  for (const e of p.list.filter((e) => e.z === p.zmax && e.dem)) {
    const pack = readFileSync(join(web, p.dir, `${e.z}/${e.x}_${e.y}.pack`)), files = T.readPack(pack.buffer.slice(pack.byteOffset, pack.byteOffset + pack.length))
    const { data, info } = await sharp(files.get('dem.png')).raw().toBuffer({ resolveWithObject: true })
    const h = new Float32Array(info.width * info.height), n = info.channels, g = n > 2 ? 1 : 0
    for (let i = 0; i < h.length; i++) h[i] = e.dem.zmin + ((data[i * n] << 8) | data[i * n + g]) * e.dem.zscale
    Object.assign(Math, own)
    const ts = T.gridOf(h, [info.width, info.height], [e.z, e.x, e.y], T.gridStrideFor([info.width, info.height], 14000), anchor)
    Object.assign(Math, real)
    const eq = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
    { const w = core.tile(pack, { anchor, level: [e.z, e.x, e.y], dem: e.dem, bare: e.bare, maxVerts: 14000, lanes: false, wall: true }), tw = T.walled(ts); walls += ['pos', 'uv', 'idx', 'norm'].every((k) => eq(tw[k], w.grid[k])); w.free(); }
    for (const lanes of [0, 1]) {
      const t = core.tile(pack, { anchor, level: [e.z, e.x, e.y], dem: e.dem, bare: e.bare, maxVerts: 14000, lanes: !!lanes })
      if (!lanes) { decoded += eq(t.dem, h); same[0] += ['pos', 'uv', 'idx', 'norm'].every((k) => eq(ts[k], t.grid[k])) }
      else { for (let i = 0; i < ts.pos.length; i++) { const d = Math.abs(ts.pos[i] - t.grid.pos[i]); if (d > most) most = d; same[1] += d === 0; floats++; const q = Math.abs(ts.norm[i] - t.grid.norm[i]); if (q > mostNorm) mostNorm = q } }
      t.free()
    }
    tiles++
  }
  console.log(`tiles: ${tiles}. The same heights ${decoded}, the same mesh from the port ${same[0]}, with its wall ${walls}. In lanes: ${((100 * same[1]) / floats).toFixed(2)}% of the positions the same float, the furthest ${(most * 1000).toFixed(3)} mm off, normals ${mostNorm.toExponential(1)}`)
}

// ---- traffic
/** x, y, yaw and v of every car, out of the core's memory */
const stateOf = (t, n) => {
  const l = JSON.parse(t.layout), [b, at] = t.cars(), f = new Float64Array(b), o = new Float64Array(n * 4)
  for (let i = 0; i < n; i++) ['x', 'y', 'yaw', 'v'].forEach((k, j) => { o[i * 4 + j] = f[(at + i * l.size + l[k]) >> 3] })
  return o
}
const text = T.networkOf(m)
for (const n of [200, 2000]) {
  Object.assign(Math, own)
  const run = T.traffic(text, 7, n, false), rs = core.traffic(text, 7, n)
  let k = 0, last = 0, bad = -1
  for (; k < 3000 && bad < 0; k++) {
    run.step(); rs.op(0, 1 / 30, 1)
    const s = stateOf(rs, n)
    for (let i = 0; i < run.cars.length; i++) { const c = run.cars[i]; if (c.x !== s[i * 4] || c.y !== s[i * 4 + 1] || c.yaw !== s[i * 4 + 2] || c.v !== s[i * 4 + 3]) { bad = k; break } }
    last = run.cars.filter((c) => !c.out && c.v > 1).length
  }
  Object.assign(Math, real)
  rs.free()
  console.log(`traffic, ${run.net.roads.length} roads, ${run.net.nodes.length} junctions, ${n} cars: ${bad < 0 ? `the same bits for ${k} steps` : `apart at step ${bad}`}, ${last} still moving, ${run.net.curves.length} curves driven`)
  // the same with V8's own maths: how long until somebody is a metre from where they would have been
  const a = V.traffic(text, 7, n, false), b = core.traffic(text, 7, n)
  let first = -1, metre = -1, far = 0
  for (let q = 0; q < 3000; q++) {
    a.step(); b.op(0, 1 / 30, 1)
    const s = stateOf(b, n)
    far = 0
    for (let i = 0; i < a.cars.length; i++) { const d = Math.hypot(a.cars[i].x - s[i * 4], a.cars[i].y - s[i * 4 + 1]); if (d > 0 && first < 0) first = q; if (d > 1) { if (metre < 0) metre = q; far++ } }
  }
  b.free()
  console.log(`   with V8's own sin, atan2 and pow: the first bit differs at step ${first}, a car is a metre off at step ${metre}, ${far} of ${n} are after 100 s`)
}
