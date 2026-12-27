// TypeScript, wasm, wasm with SIMD and wasm with threads on the same work, in one page. rust/tools/bench.mjs drives it.
import { CorePool, type TileArrays } from '../../apps/game/src/rust/pool'
import { CoreModules, RustCore } from '../../apps/game/src/rust/wasm'
import setup from '../script/learners'
import { start } from '../script/core'
import { cost, digest, pace } from '../script/play'
import { shapeRows } from './rows'
import { cloudField, detailNoise, FIELD_M, gridOf, gridStrideFor, networkOf, readPack, shapeNoise, traffic } from '../tools/twin'

type Entry = { z: number; x: number; y: number; dem?: { zmin: number; zscale: number }; bare?: { zmin: number; zscale: number } }
const say = (s: string) => console.log(`# ${s}`)
const mid = (a: number[], digits = 1) => { a.sort((x, y) => x - y); return `${a[a.length >> 1].toFixed(digits)} (${a[0].toFixed(digits)} to ${a[a.length - 1].toFixed(digits)})` }
/** ms, the middle of `n` goes after one to warm up */
async function time(name: string, n: number, f: () => unknown, digits = 1, per = 1) {
  const a: number[] = []
  for (let i = 0; i <= n; i++) { const t = performance.now(); await f(); if (i) a.push((performance.now() - t) / per); await new Promise((r) => setTimeout(r)) }
  say(`${name.padEnd(46)} ${mid(a, digits)}`)
}
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false; return true }

async function raster(b: Uint8Array) {
  const bmp = await createImageBitmap(new Blob([b as Uint8Array<ArrayBuffer>], { type: 'image/png' })), c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(bmp, 0, 0)
  return { w: bmp.width, h: bmp.height, px: g.getImageData(0, 0, bmp.width, bmp.height).data }
}
/** what tiledecode.worker.ts does with a pack */
async function tileTs(pack: ArrayBuffer, e: Entry, anchor: [number, number, number]) {
  const f = readPack(pack), d = await raster(f.get('dem.png')!), h = new Float32Array(d.w * d.h)
  for (let i = 0; i < h.length; i++) h[i] = e.dem!.zmin + ((d.px[i * 4] << 8) | d.px[i * 4 + 1]) * e.dem!.zscale
  if (e.bare && f.has('bare.png')) { const b = await raster(f.get('bare.png')!), o = new Float32Array(b.w * b.h); for (let i = 0; i < o.length; i++) o[i] = e.bare.zmin + ((b.px[i * 4] << 8) | b.px[i * 4 + 1]) * e.bare.zscale }
  if (f.has('chm.png')) { const c = await raster(f.get('chm.png')!), o = new Float32Array(c.w * c.h); for (let i = 0; i < o.length; i++) o[i] = c.px[i * 4] * 0.25 }
  return { h, size: [d.w, d.h] as [number, number], grid: gridOf(h, [d.w, d.h], [e.z, e.x, e.y], gridStrideFor([d.w, d.h], 14_000), anchor) }
}

export async function run(site: string, parts: string) {
  const wasm = async (n: string) => WebAssembly.compileStreaming(fetch(`/wasm/${n}.wasm`)), has = (p: string) => parts.includes(p)
  const plain = await RustCore.start(await wasm('piedmont-plain')), simd = await RustCore.start(await wasm('piedmont-simd'))
  const pool = globalThis.crossOriginIsolated ? await CorePool.start('/wasm/', Math.min(16, navigator.hardwareConcurrency)) : null
  say(`${navigator.hardwareConcurrency} cores said, ${pool ? `isolated, ${pool.size} threads` : 'not isolated'}`)
  const web = `/sites/${site}/web/`, m = await (await fetch(`${web}manifest.json`)).json(), a = m.frame.anchor, anchor: [number, number, number] = [a.lon, a.lat, a.h]

  if (has('n')) {
    say('-- clouds: the block of noise, 128 cubed, ms')
    await time('TypeScript', 5, () => shapeNoise())
    await time('TypeScript, by rows', 5, () => shapeRows())
    const shape = (c: RustCore, way: number) => () => { const j = c.x.pm_shape_new(128); c.x.pm_shape_slab(j, way, 0, 128); c.x.pm_shape_finish(j); c.x.pm_shape_free(j) }
    await time('wasm, line by line', 5, shape(plain, 0))
    await time('wasm, by rows', 5, shape(plain, 1))
    await time('wasm, by rows of floats', 5, shape(plain, 3))
    await time('wasm + SIMD, 2 doubles', 5, shape(simd, 2))
    await time('wasm + SIMD, 4 floats', 5, shape(simd, 4))
    if (pool) for (const t of [1, 2, 4, 8, 16].filter((t) => t <= pool.size)) for (const way of [2, 4]) await time(`wasm + SIMD, ${way === 2 ? '2 doubles' : '4 floats'}, ${t} threads`, 7, async () => { const j = await pool.shape(128, way, t); pool.core.x.pm_shape_finish(j); pool.core.x.pm_shape_free(j) })
    say('-- the detail and the field, ms')
    await time('TypeScript', 5, () => { detailNoise(); cloudField() })
    for (const [n, c] of [['wasm', plain], ['wasm + SIMD', simd]] as const) await time(n, 5, () => { c.x.pm_free(c.x.pm_detail(32), 32 ** 3 * 4); c.x.pm_free(c.x.pm_field(512, FIELD_M), (512 * 512 * 4 + 65) * 4) })
    const ts = shapeNoise()
    say(`the same bytes: TypeScript by rows ${same(ts, shapeRows())}, wasm ${same(ts, plain.noise(128, 32, 512, FIELD_M, 0).shape)}, SIMD ${same(ts, simd.noise(128, 32, 512, FIELD_M).shape)}, threads ${pool ? same(ts, (await pool.noise(128, 32, 512, FIELD_M)).shape) : '-'}`)
  }

  if (has('t')) {
    const p = m.layers.pyramid, list = (p.list as Entry[]).filter((e) => e.z === p.zmax && e.dem), some = list.slice(0, 40), url = (e: Entry) => new URL(`${web}${p.dir}/${e.z}/${e.x}_${e.y}.pack`, location.href).href
    const packs = await Promise.all(some.map(async (e) => new Uint8Array(await (await fetch(url(e))).arrayBuffer())))
    const job = (e: Entry, lanes = true) => ({ anchor, level: [e.z, e.x, e.y] as const, dem: e.dem!, bare: e.bare, maxVerts: 14_000, lanes })
    say(`-- ${some.length} map tiles, pack to heights and mesh, on one thread, ms a tile`)
    await time('TypeScript (the browser reads the PNG)', 5, async () => { for (let i = 0; i < some.length; i++) await tileTs(packs[i].buffer, some[i], anchor) }, 2, some.length)
    const hs = await Promise.all(some.map((e, i) => tileTs(packs[i].buffer, e, anchor)))
    await time('   of that, the mesh', 5, () => { hs.forEach((h, i) => { gridOf(h.h, h.size, [some[i].z, some[i].x, some[i].y], gridStrideFor(h.size, 14_000), anchor) }) }, 2, some.length)
    for (const [n, c, lanes] of [['wasm, line by line', plain, false], ['wasm, in lanes without SIMD', plain, true], ['wasm + SIMD, in lanes', simd, true]] as const) await time(n, 5, () => { some.forEach((e, i) => { c.tile(packs[i], job(e, lanes)).free() }) }, 2, some.length)
    const t = simd.tile(packs[0], job(some[0]))
    await time('   copying one tile out', 50, () => { t.dem.slice(); t.bare?.slice(); t.chm?.slice(); t.grid.pos.slice(); t.grid.uv.slice(); t.grid.idx.slice(); t.grid.norm.slice() }, 3)
    t.free()
    say(`-- all ${list.length} tiles, fetched, decoded and meshed off the page's thread, ms for all`)
    const all = (q: CorePool) => async () => { await Promise.all(list.map(async (e) => { const t = await q.tile(url(e), job(e)); if (!t) throw new Error('the core is full'); t.free() })) }
    const game = new Worker('/tiledecode.worker.js', { type: 'module' }), back = new Map<number, () => void>()
    game.onmessage = (ev) => { back.get(ev.data.id)?.(); if (ev.data.error) say(`the game's worker: ${ev.data.error}`) }
    let id = 0
    await time("TypeScript, the game's one worker", 5, () => Promise.all(list.map(async (e) => {
      const f = readPack(await (await fetch(url(e), { cache: 'no-cache' })).arrayBuffer()), copy = (n: string) => f.get(n)?.slice().buffer ?? null, dem = copy('dem.png')!, chm = copy('chm.png'), bare = e.bare ? copy('bare.png') : null, k = ++id
      await new Promise<void>((ok) => { back.set(k, ok); game.postMessage({ id: k, dem, zmin: e.dem!.zmin, zscale: e.dem!.zscale, chm, chmScale: 0.25, bare, bareZmin: e.bare?.zmin ?? 0, bareZscale: e.bare?.zscale ?? 0.01, anchor, level: [e.z, e.x, e.y], maxVerts: 14_000, relief: [1, 0] }, [dem, ...(chm ? [chm] : []), ...(bare ? [bare] : [])]) })
    })), 0)
    await time('wasm + SIMD, one worker, copied and given', 5, all(await CorePool.start('/wasm/', 1, false)), 0)
    if (pool) for (const n of [1, 4, 8]) await time(`wasm + SIMD, ${n} threads, shared memory`, 5, all(await CorePool.start('/wasm/', n)), 0)
    if (pool) { const r: TileArrays = (await pool.tile(url(some[0]), job(some[0])))!.tile, q = simd.tile(packs[0], job(some[0])); say(`the thread's tile is the same: ${same(r.grid.pos, q.grid.pos) && same(r.dem, q.dem)}, and in shared memory: ${r.grid.pos.buffer === pool.core.memory.buffer}`) }
  }

  if (has('c')) {
    say('-- traffic, 2000 cars on the real map, ms a step')
    const text = networkOf(m), ts = traffic(text, 7, 2000, false)
    await time('TypeScript', 9, () => { for (let i = 0; i < 40; i++) ts.step() }, 4, 40)
    const fresh = (c: RustCore, seed = 7) => c.traffic(text, seed, 2000)
    for (const [n, c] of [['wasm', plain], ['wasm, built with SIMD on', simd]] as const) { const t = fresh(c); await time(n, 9, () => t.op(0, 1 / 30, 40), 4, 40); t.free() }
    const t = fresh(simd)
    t.op(0, 1 / 30, 40)
    await time('   and their matrices for three.js', 50, () => { t.matrices() }, 4)
    say('-- a WebAssembly module that comes between, ms a step')
    const guest = await wasm('sample')
    for (const [n, on] of [['nobody', 0], ['before and after', 5], ['before', 1], ['after', 4], ['instead of', 2]] as const) {
      const mods = new CoreModules(), t = fresh(simd)
      await mods.add('sample', 0, guest)
      mods.guests[0].x.pm_config(on)
      simd.modules = on ? mods : null
      await time(n, 9, () => t.op(0, 1 / 30, 40), 4, 40)
      if (on) say(`   ${((mods.guests[0].ms / mods.guests[0].calls) * 1000).toFixed(1)} µs a call, faults ${mods.guests[0].faults}`)
      t.free()
    }
    {
      const mods = new CoreModules(), t = fresh(simd), u = fresh(plain)
      await mods.add('sample', 0, guest)
      mods.guests[0].x.pm_config(9)
      simd.modules = mods
      t.op(0, 1 / 30, 90); simd.modules = null; u.op(0, 1 / 30, 90)
      // (field by field: between the fields lies whatever the memory held before)
      const l = JSON.parse(t.layout) as Record<string, number>, at = (c: typeof t) => { const [b, from] = c.cars(), f = new Float64Array(b); return Array.from({ length: 2000 }, (_, i) => ['x', 'y', 'yaw', 'v', 's'].map((k) => f[(from + i * l.size + l[k]) >> 3])).flat() }
      say(`one that traps: ${mods.guests[0].calls} call(s) in 1 op, ${mods.guests[0].faults} faults, the traffic as without it: ${same(at(t), at(u))}`)
      t.free(); u.free()
    }
    say('-- a game in TypeScript with the core\'s cars in its hands, ms a step')
    const floor = fresh(simd), tr = start(floor)
    simd.each = (k, n, dt) => tr.each(k, n, dt)
    setup()
    tr.step(1 / 30, 900)
    say(`learners.ts after 30 s: ${digest(tr)}${JSON.stringify(tr.errors)}`)
    const f2 = fresh(simd), t2 = start(f2)
    simd.each = (k, n, dt) => t2.each(k, n, dt)
    for (const [k, v] of Object.entries(cost(t2))) say(`${k.padEnd(46)} ${v}`)
    void pace
  }
  return 'done'
}
Object.assign(globalThis, { run })
