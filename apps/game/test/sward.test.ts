import { describe, expect, it } from 'vitest'
import { BLADES, FIELD_M, FIELD_N, GroundField, keepAtM, LEAVES, litterKeep, litterRing, RINGS, ringFor, type Spot } from '../src/flora/sward'
import { footing } from '../src/world/footing'
import { bedsOf } from '../src/world/beds'
import { KIT } from '../src/world/dressingdraw'
import { planDressing } from '../src/world/dressing'

const slope = (x: number, z: number) => 100 + x * 0.1 - z * 0.05
const all = (_x: number, _z: number, out: Spot) => { out.cover = 1; out.tall = 0.1; out.litter = 0.5 }
const texel = (f: GroundField, x: number, z: number) => {
  const i = ((Math.floor(x / FIELD_M) % FIELD_N) + FIELD_N) % FIELD_N, j = ((Math.floor(z / FIELD_M) % FIELD_N) + FIELD_N) % FIELD_N
  return Array.from(f.data.slice((j * FIELD_N + i) * 4, (j * FIELD_N + i) * 4 + 4))
}

describe('the map under the grass', () => {
  it('holds the ground at every spot round the eye, wherever in the world that is', () => {
    for (const [ex, ez] of [[0, 0], [-3056, 1320], [5012.3, -777.7]]) {
      const f = new GroundField(slope, all)
      f.update(ex, ez, 1e6)
      expect(f.pending).toBe(0)
      for (const [dx, dz] of [[0.25, 0.25], [-40.25, 12.75], [55.25, -55.25], [-59.75, -59.75]]) {
        const x = Math.floor(ex) + dx, z = Math.floor(ez) + dz, t = texel(f, x, z)
        const cx = (Math.floor(x / FIELD_M) + 0.5) * FIELD_M, cz = (Math.floor(z / FIELD_M) + 0.5) * FIELD_M
        expect(t[0]).toBeCloseTo(slope(cx, cz), 2)
        expect(t[1]).toBe(1)
      }
    }
  })
  it('never shows one place the grass of another', () => {
    const f = new GroundField(slope, all)
    f.update(0, 0, 1e6)
    // 40 m on, with no time to measure: what came into the window is bare, what stayed still stands
    f.update(40, 0, 0)
    expect(texel(f, 90.25, 0.25)[1]).toBe(0)
    expect(texel(f, 20.25, 0.25)[1]).toBe(1)
  })
  it('finds out for itself that the ground moved', () => {
    let up = 0
    const f = new GroundField((x, z) => slope(x, z) + up, all)
    f.update(0, 0, 1e6)
    up = 0.5
    for (let i = 0; i < 400; i++) f.update(0, 0, 5)
    expect(texel(f, 10.25, 10.25)[0]).toBeCloseTo(slope(10.25, 10.25) + 0.5, 2)
  })
  it('grows nothing where there is no ground', () => {
    const f = new GroundField((x) => (x > 0 ? NaN : 5), all)
    f.update(0, 0, 1e6)
    expect(texel(f, 10.25, 0.25)[1]).toBe(0)
  })
})

describe('blades by distance', () => {
  it('a mesh always holds more blades than the shader wants, so nothing is missing at a change of mesh', () => {
    for (const q of [1, 0.5, 0.25]) for (let d = 0.5; d < 60; d += 0.25) {
      expect(RINGS[ringFor(d, q)].share).toBeGreaterThanOrEqual(keepAtM(d, q) - 1e-9)
      expect([1, 0.5, 0.22, 0.09][litterRing(d, q)]).toBeGreaterThanOrEqual(litterKeep(d, q) - 1e-9)
    }
    expect(BLADES * RINGS[RINGS.length - 1].share).toBeGreaterThan(20)
    expect(LEAVES).toBeGreaterThan(50)
  })
})

const box = (w: number, d: number): [number, number][] => [[0, 0], [w, 0], [w, d], [0, d]]
describe('a house on a hill', () => {
  it('its floor clears the highest ground and its foundation reaches under the lowest', () => {
    for (const k of [0, 0.02, 0.1, 0.2]) {
      const g = (x: number, y: number) => 50 + x * k + y * k * 0.5
      const s = footing(box(14, 9), g, 7, true)!
      const hi = g(14, 9), lo = g(0, 0)
      expect(s.foot).toBeLessThan(lo)
      if (hi - lo < 2.6) expect(s.base).toBeGreaterThan(hi + 0.3)
      // the roof is where it was measured, give or take what the floor needs under it
      expect(s.base + s.height).toBeGreaterThan((lo + hi) / 2 + 6.9)
    }
  })
  it('uses a whole storey of slope as a storey, and opens no window underground', () => {
    const g = (_x: number, y: number) => 20 + y * 0.4
    const ring = box(14, 9), s = footing(ring, g, 7, true)!
    expect(s.base).toBeLessThan(g(0, 9) - 2)
    expect(s.base).toBeGreaterThan(g(0, 0))
    const plan = planDressing({ ring, height_m: s.height, area_m2: 126, grounds: s.grounds, kind: 'house' }, KIT, { base: s.base, street: [7, 30] })
    for (const p of plan) if (p.part.startsWith('window-')) expect(p.at[2]).toBeGreaterThan(g(p.at[0], p.at[1]))
    const door = plan.find((p) => p.part === 'door-front-panelled')!
    expect(door.at[2]).toBeGreaterThan(g(door.at[0], door.at[1]) - 0.13)
  })
  it('plants shrubs clear of the door, and the same ones every time', () => {
    let n = 0
    for (let i = 0; i < 30; i++) {
      const ring = box(14, 9).map(([x, y]) => [x + i * 31, y + i * 7] as [number, number])
      const d = { bd: { ring, height_m: 6, area_m2: 126, kind: 'house' }, base: 0, street: [i * 31 + 7, i * 7 - 12] as [number, number] }
      const a = bedsOf(d, KIT)
      expect(bedsOf(d, KIT)).toEqual(a)
      const door = planDressing(d.bd, KIT, { street: d.street }).find((p) => p.part === 'door-front-panelled')!
      for (const b of a) if (Math.abs(-b.z - door.at[1]) < 1.6) expect(Math.abs(b.x - door.at[0])).toBeGreaterThan(1)
      n += a.length
    }
    expect(n).toBeGreaterThan(150)
  })
})
