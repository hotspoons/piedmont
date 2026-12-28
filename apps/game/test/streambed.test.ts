import { describe, expect, it } from 'vitest'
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
      for (let i = 0; i < p.idx.length; i += 3) {
        const [a, b, c] = [p.idx[i] * 3, p.idx[i + 1] * 3, p.idx[i + 2] * 3]
        const cross = (p.pos[b + 2] - p.pos[a + 2]) * (p.pos[c] - p.pos[a]) - (p.pos[b] - p.pos[a]) * (p.pos[c + 2] - p.pos[a + 2])
        expect(cross).toBeGreaterThan(-1e-6)
        area += cross / 2
      }
      expect(area).toBeCloseTo(p.cells.length * S * S, 0)
      for (let i = 0; i < p.pos.length; i += 3) if (Math.abs(p.pos[i + 2]) < 9) { expect(p.pos[i + 1]).toBeCloseTo(ground(p.pos[i], p.pos[i + 2]), 3); flat++ }
      for (const n of p.norm) expect(Number.isFinite(n)).toBe(true)
    }
    expect(flat).toBeGreaterThan(500)
    expect(new Set(all.flatMap((p) => p.cells)).size).toBe(all.reduce((s, p) => s + p.cells.length, 0))
  })
  it('has points along the waterline itself', () => {
    const on = all.flatMap((p) => Array.from({ length: p.pos.length / 3 }, (_, i) => Math.abs(Math.abs(p.pos[i * 3 + 2]) - 3))).filter((d) => d < 1e-3)
    expect(on.length).toBeGreaterThan(400)
  })
  it('has no crack: every edge is shared, or lies on the coarse cell beside it', () => {
    const edges = new Map<string, number>(), at = (p: (typeof all)[0], i: number) => `${p.pos[i * 3].toFixed(2)},${p.pos[i * 3 + 1].toFixed(2)},${p.pos[i * 3 + 2].toFixed(2)}`
    const ends = new Map<string, [number, number, number][]>()
    for (const p of all) for (let i = 0; i < p.idx.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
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
