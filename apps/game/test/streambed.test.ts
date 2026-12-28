import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { RimWall, type Lattice } from '../src/lod/sheetcover'
import { StreamGround } from '../src/visuals/streamground'
import { REACH, StreamBeds, dressLines, midDepth } from '../src/world/streambed'
import { BLOCK, buildPatch, markTile, mixedHeight, type TileLattice } from '../src/world/streammesh'
import { rockPlaces } from '../src/world/streamrocks'
import { openRuns, type WaterLine } from '../src/world/water'
import { WaterIndex } from '../src/world/waterindex'

/** a stream running east at y north, falling a centimetre a metre, `wide` across, with banks 1, 2, 3 and 4 m high */
const stream = (o: Partial<WaterLine> & { y?: number; wide?: number; from?: number; to?: number } = {}): WaterLine => {
  const { y = 0, wide = 6, from = -200, to = 200, ...rest } = o, pts: WaterLine['pts'] = []
  for (let x = from; x <= to; x += 5) pts.push([x, y, 50 - (x - from) * 0.01, wide])
  return { id: `s${y}`, kind: 'stream', name: null, width_m: wide, culvert: false, length_m: to - from, fall_m: 4, pts, falls: [], banks: pts.flatMap(() => [10, 20, 30, 40, 5, 10, 15, 20]), rough: '5'.repeat(pts.length), bed: 'rocky', ...rest }
}
const bedsOf = (...l: WaterLine[]) => { const b = new StreamBeds(); b.add(l); return b }

describe('the ground a stream runs in', () => {
  it('is a bed below the water, a clean edge, and the measured banks', () => {
    const b = bedsOf(stream())
    const level = 48
    expect(b.carve(0, 0, 60)).toBeCloseTo(level - midDepth(6, 3), 5)
    expect(b.carve(0, 3, 60)).toBeCloseTo(level, 5)
    // north of a stream that runs east is its left: the higher bank
    expect(b.carve(0, -4, 60)).toBeCloseTo(level + 1, 5)
    expect(b.carve(0, 4, 60)).toBeCloseTo(level + 0.5, 5)
    expect(b.carve(0, -5.5, 60)).toBeCloseTo(level + 2, 5)
  })
  it('goes back to the ground around it without a step', () => {
    const b = bedsOf(stream())
    let was = b.carve(0, 0, 55)
    for (let z = 0.05; z < 3 + REACH + 2; z += 0.05) { const h = b.carve(0, z, 55); expect(Math.abs(h - was)).toBeLessThan(0.2); was = h }
    expect(was).toBe(55)
  })
  it('leaves a road alone, and the fill over a culvert', () => {
    expect(bedsOf(stream()).carve(0, 0, 60, 1)).toBe(60)
    const b = bedsOf(stream({ under: [[38, 42]] }))
    expect(b.carve(0, 0, 60)).toBe(60)
    expect(b.carve(-60, 0, 60)).toBeLessThan(49)
    expect(openRuns(stream({ under: [[38, 42]] }))).toEqual([[0, 37], [43, 80]])
    expect(new Set([[0, 3]].flatMap(() => openRuns(stream({ under: [[0, 3], [78, 80]] }))).flat())).toEqual(new Set([4, 77]))
  })
  it('is one bed where two streams run together', () => {
    const b = bedsOf(stream(), stream({ y: 5, id: 'other' }))
    let was = b.carve(0, 14, 55)
    for (let z = 14; z > -20; z -= 0.05) { const h = b.carve(0, z, 55); expect(Math.abs(h - was)).toBeLessThan(0.25); was = h }
  })
  it('changes nothing for water without measured banks', () => {
    const l = stream()
    delete l.banks
    const b = new StreamBeds()
    expect(b.add([l])).toBeNull()
    expect(b.carve(0, 0, 60)).toBe(60)
  })
  it('takes a line once, though each cell it crosses brings it', () => {
    const b = bedsOf(stream())
    expect(b.add([stream()])).toBeNull()
    expect(b.beds.length).toBe(1)
  })
  it('has water as deep as its ground is cut', () => {
    const b = bedsOf(stream()), w = new WaterIndex()
    w.add({ lines: [stream()], areas: [] })
    for (const y of [0, 1, 2, 2.8]) { const at = w.at(0, y)!; expect(at.y - b.carve(0, -y, 60)).toBeCloseTo(at.depth, 5) }
    expect(w.at(0, 3.1)).toBeNull()
  })
  it('is what a person says it is', () => {
    const l = stream()
    dressLines([l], (x) => ({ bed: 'muddy', width: x > 0 ? 2 : 1 }))
    expect(l.bed).toBe('muddy')
    expect(l.pts[0][3]).toBe(6)
    expect(l.pts[80][3]).toBe(12)
  })
})

describe('the ground drawn along a stream', () => {
  const C = 33, S = 12
  /** a hill, drawn every 12 m */
  const hill = (x: number, z: number) => 60 + 6 * Math.sin(x / 9) + 5 * Math.cos(z / 7)
  const tile = (x0 = -192, z0 = -192): TileLattice => {
    const pos: number[] = [], uv: number[] = []
    for (let r = 0; r < C; r++) for (let c = 0; c < C; c++) { const x = x0 + c * S, z = z0 + r * S; pos.push(x, hill(x, z), z); uv.push(c / (C - 1), 1 - r / (C - 1)) }
    return { pos, uv, cols: C, rows: C }
  }
  const beds = bedsOf(stream()), g = tile(), ground = (x: number, z: number) => beds.carve(x, z, hill(x, z)), m = markTile(g, beds)
  const all = m.blocks.map((b) => buildPatch(g, m, b.bc, b.br, beds, ground, 8))

  it('stands in for exactly the cells it covers, facing up, on the true ground by the water', () => {
    let flat = 0
    for (const p of all) {
      let area = 0
      for (let i = 0; i < p.faces; i += 3) {
        const [a, b, c] = [p.idx[i] * 3, p.idx[i + 1] * 3, p.idx[i + 2] * 3]
        const cross = (p.pos[b + 2] - p.pos[a + 2]) * (p.pos[c] - p.pos[a]) - (p.pos[b] - p.pos[a]) * (p.pos[c + 2] - p.pos[a + 2])
        expect(cross).toBeGreaterThan(-1e-6)
        area += cross / 2
      }
      expect(area).toBeCloseTo(p.cells.length * S * S, 0)
      for (let i = 0; i < p.points * 3; i += 3) if (Math.abs(p.pos[i + 2]) < 9) { expect(p.pos[i + 1]).toBeCloseTo(ground(p.pos[i], p.pos[i + 2]), 3); flat++ }
      for (const n of p.norm) expect(Number.isFinite(n)).toBe(true)
    }
    expect(flat).toBeGreaterThan(500)
    expect(new Set(all.flatMap((p) => p.cells)).size).toBe(all.reduce((s, p) => s + p.cells.length, 0))
  })
  it('has points along the waterline itself', () => {
    const on = all.flatMap((p) => Array.from({ length: p.points }, (_, i) => Math.abs(Math.abs(p.pos[i * 3 + 2]) - 3))).filter((d) => d < 1e-3)
    expect(on.length).toBeGreaterThan(400)
  })
  it('has no crack: every edge is shared, or lies on the coarse cell beside it', () => {
    const edges = new Map<string, number>(), at = (p: (typeof all)[0], i: number) => `${p.pos[i * 3].toFixed(2)},${p.pos[i * 3 + 1].toFixed(2)},${p.pos[i * 3 + 2].toFixed(2)}`
    const ends = new Map<string, [number, number, number][]>()
    for (const p of all) for (let i = 0; i < p.faces; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const q = [at(p, p.idx[i + a]), at(p, p.idx[i + b])].sort().join('|')
      edges.set(q, (edges.get(q) ?? 0) + 1)
      ends.set(q, [p.idx[i + a], p.idx[i + b]].map((k) => [p.pos[k * 3], p.pos[k * 3 + 1], p.pos[k * 3 + 2]]))
    }
    type V = [number, number, number]
    const loose = [...edges].filter(([, n]) => n !== 2).map(([q]) => ends.get(q)!)
    const off = (p: V, a: V, b: V) => { const d = b.map((v, k) => v - a[k]), l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, t = Math.min(1, Math.max(0, d.reduce((s, v, k) => s + v * (p[k] - a[k]), 0) / l)); return Math.hypot(...p.map((v, k) => v - a[k] - d[k] * t)) }
    const h = (i: number, j: number): V => [-192 + i * S, g.pos[(j * C + i) * 3 + 1], -192 + j * S]
    let open = 0
    for (const e of loose) {
      const mid = e[0].map((v, k) => (v + e[1][k]) / 2) as V
      // the rim of the tile itself is the neighbour's
      if (Math.abs(Math.abs(mid[0]) - 192) < 0.01) continue
      const c = (mid[0] + 192) / S, r = (mid[2] + 192) / S, c0 = Math.floor(c + 1e-6), r0 = Math.floor(r + 1e-6)
      if (off(mid, h(c0, r0), h(c0 + 1, r0)) < 0.01 || off(mid, h(c0, r0), h(c0, r0 + 1)) < 0.01) continue
      // or a finer edge lies on a coarser one
      if (!loose.some((o) => o !== e && off(mid, o[0], o[1]) < 0.01)) open++
    }
    expect(loose.length).toBeGreaterThan(50)
    expect(open).toBe(0)
  })
  it('is closed on every side against ground that is still coarse', () => {
    let walls = 0
    for (const p of all) {
      const use = new Map<string, [number[], number[]]>(), n = new Map<string, number>()
      const v = (i: number) => [p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]], id = (i: number) => v(i).map((q) => (q + 0).toFixed(3)).join()
      const tri = (at: number) => { for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const i = p.idx[at + a], j = p.idx[at + b]; if (id(i) === id(j)) continue; const k = [id(i), id(j)].sort().join('|'); use.set(k, [v(i), v(j)]); n.set(k, (n.get(k) ?? 0) + 1) } }
      for (let i = 0; i < p.faces; i += 3) tri(i)
      // each piece of a wall is there twice, once for either side it is seen from
      for (const [from, len] of p.sides) for (let i = from; i < from + len; i += 12) { tri(i); tri(i + 3); walls++ }
      const odd = [...n].filter(([, c]) => c % 2).map(([k]) => use.get(k)!)
      const near = (p: number[], a: number[], b: number[]) => { const d = b.map((v, k) => v - a[k]), l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, t = Math.min(1, Math.max(0, d.reduce((s, v, k) => s + v * (p[k] - a[k]), 0) / l)); return Math.hypot(...p.map((v, k) => v - a[k] - d[k] * t)) }
      for (const e of odd) {
        // or it is a fine edge along a coarser one of the same block
        const mid = e[0].map((v, k) => (v + e[1][k]) / 2)
        if (odd.some((o) => o !== e && near(mid, o[0], o[1]) < 0.01)) continue
        // what is left open lies on a line of the coarse lattice, at its height
        for (const q of e) {
          const c = (q[0] + 192) / S, d = (q[2] + 192) / S, line = (a: number, b: number, f: number) => a + (b - a) * f, h = (i: number, j: number) => g.pos[(j * C + i) * 3 + 1]
          const onRow = Math.abs(d - Math.round(d)) < 1e-3, i = Math.min(C - 2, Math.floor(c + 1e-6)), j = Math.min(C - 2, Math.floor(d + 1e-6))
          const y = onRow ? line(h(i, Math.round(d)), h(i + 1, Math.round(d)), c - i) : line(h(Math.round(c), j), h(Math.round(c), j + 1), d - j)
          // or a hand's breadth past it, in the ground
          expect(q[1] - y).toBeLessThan(0.03)
          expect(q[1] - y).toBeGreaterThan(-0.26)
        }
      }
    }
    expect(walls).toBeGreaterThan(10)
  })
  it('is walled where the block next door is not there, open where it is, and leaves the tile as it was', () => {
    const leaf = (key: string, z0: number) => {
      const t = tile(-192, z0), geo = new THREE.BufferGeometry(), idx: number[] = []
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(t.pos), 3)).setAttribute('uv', new THREE.BufferAttribute(new Float32Array(t.uv), 2))
      for (let j = 0; j < C - 1; j++) for (let i = 0; i < C - 1; i++) { const a = j * C + i; idx.push(a, a + C, a + 1, a + 1, a + C, a + C + 1) }
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1))
      const wall = new RimWall(geo, C, C)
      return { key, mesh: new THREE.Mesh(geo, new THREE.MeshBasicMaterial()), geo, lattice: t as Lattice, wall }
    }
    // a stream along the seam of two tiles
    const two = [leaf('5/3/3', -384), leaf('5/3/4', 0)], was = two.map((l) => (l.geo.getIndex()!.array as Uint32Array).slice())
    let far = 100
    const sg = new StreamGround({ beds, leaves: () => two, ground, open: () => true, reach: () => [60, far], rocky: () => 1, onRocks: function* () { yield }, onGround: () => {}, budget: () => 0 })
    const run = (x: number) => { let n = 0; do sg.tick({ x, z: 0 }); while (++n < 20000 && !(sg as unknown as { settled: boolean }).settled); return n }
    // it gives way: with no time at all it still takes many frames
    expect(run(0)).toBeGreaterThan(100)
    type B = { mesh: THREE.Mesh; bc: number; br: number; walls: { from: number; idx: Uint32Array; n: number; open: boolean }[] }
    const tiles = (sg as unknown as { tiles: Map<string, { blocks: Map<string, B> }> }).tiles
    const check = () => {
      let open = 0, shut = 0
      for (const [key, t] of tiles) for (const b of t.blocks.values()) b.walls.forEach((w, s) => {
        let c = b.bc + [0, 1, 0, -1][s], r = b.br + [-1, 0, 1, 0][s], to = key
        if (r < 0) { to = '5/3/3'; r = 3; if (key === to) c = -9 } else if (r > 3) { to = '5/3/4'; r = 0; if (key === to) c = -9 }
        const there = !!tiles.get(to)?.blocks.has(`${c},${r}`), i = (b.mesh.geometry.getIndex()!.array as Uint32Array).subarray(w.from, w.from + w.idx.length)
        expect(w.open).toBe(there)
        expect([...i]).toEqual([...w.idx].map((v, k) => (there === k < w.n ? 0 : v)))
        if (w.idx.length) { if (there) open++; else shut++ }
      })
      return [open, shut]
    }
    const [open, shut] = check()
    expect(open).toBeGreaterThan(4)
    expect(shut).toBeGreaterThan(1)
    run(120)
    check()
    far = 1
    run(9000)
    expect(tiles.get('5/3/3')!.blocks.size + tiles.get('5/3/4')!.blocks.size).toBe(0)
    two.forEach((l, i) => expect([...(l.geo.getIndex()!.array as Uint32Array)]).toEqual([...was[i]]))
  })
  it('says the height it draws', () => {
    const p = all[0], i = 5 * 3, u = p.uv[10], v = 1 - p.uv[11]
    const c = Math.floor(u * (C - 1)), r = Math.floor(v * (C - 1))
    expect(c).toBeLessThan(BLOCK * C)
    expect(r).toBeGreaterThanOrEqual(0)
    const q = u * (C - 1) - c, t = v * (C - 1) - r, h = (a: number, b: number) => g.pos[(b * C + a) * 3 + 1]
    const coarse = q + t <= 1 ? h(c, r) + (h(c + 1, r) - h(c, r)) * q + (h(c, r + 1) - h(c, r)) * t : h(c + 1, r + 1) + (h(c, r + 1) - h(c + 1, r + 1)) * (1 - q) + (h(c + 1, r) - h(c + 1, r + 1)) * (1 - t)
    expect(mixedHeight(g, m, u, v, coarse, () => ground(p.pos[i], p.pos[i + 2]))).toBeCloseTo(p.pos[i + 1], 2)
  })
  it('has rocks in a rocky reach and none in a muddy one, and none on the road', () => {
    const yes = () => true, n = (bed: WaterLine['bed'], open = yes) => { const b = bedsOf(stream({ bed })), k = markTile(g, b); return k.blocks.flatMap((q) => rockPlaces(b, buildPatch(g, k, q.bc, q.br, b, ground, 8), ground, open, 1)).length }
    expect(n('rocky')).toBeGreaterThan(100)
    expect(n('gravel')).toBeLessThan(n('rocky'))
    expect(n('muddy')).toBe(0)
    expect(n('rocky', () => false)).toBe(0)
  })
})
