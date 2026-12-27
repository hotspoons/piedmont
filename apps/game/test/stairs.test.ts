// Stairs: that a building with floors over its ground floor has a way up to every one of them, that
// somebody with shoulders and a head gets through it, and that nothing is put in the way.
import { describe, expect, it } from 'vitest'
import type { Stood } from '../src/world/interiors/doorplan'
import { furnish } from '../src/world/interiors/furnish'
import { planInterior, shellOf, solidsOf, type Interior, type Solid } from '../src/world/interiors/rooms'
import { LANDING, onStair } from '../src/world/interiors/stairs'
import { STYLE } from '../src/world/buildingstyle'
import type { MassInput } from '../src/world/massing'

type P2 = [number, number]
const rect = (w: number, d: number): P2[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
const flat = () => 0, street: P2 = [0, -30]
const house = (height = 8, w = 14, d = 9, garage: { wall: number; t: number; w: number } | null = null): Stood => {
  const ring = rect(w, d), mass: MassInput = { ring, height, area: w * d, rect: { yaw_deg: 0, w, d }, base: 0.4, foot: -0.6, style: -1 }
  return { mass, house: { bd: { ring, height_m: height, area_m2: mass.area, rect: mass.rect, grounds: ring.map(() => 0), garage, kind: 'house' }, base: mass.base, street }, street }
}
const styled = (style: number, w = 30, d = 18, height = 16): Stood => ({ mass: { ring: rect(w, d), height, area: w * d, rect: { yaw_deg: 0, w, d }, base: 0.1, foot: -0.6, style }, street })

/** does somebody 0.6 m wide and 1.8 m tall, standing here, touch anything solid over the step they can take */
const stuck = (l: Solid[], x: number, y: number, z: number) => l.find((s) => {
  const dx = x - s.x, dy = y - s.y, c = Math.cos(s.yaw), n = Math.sin(s.yaw)
  const u = Math.max(0, Math.abs(dx * c + dy * n) - s.hx), v = Math.max(0, Math.abs(-dx * n + dy * c) - s.hy)
  return z + 1.8 > s.z0 && z + 0.46 < s.z1 && Math.hypot(u, v) < 0.3
})
/** the highest floor or slope no more than a step over `z` */
function under(it: Interior, x: number, y: number, z: number): number {
  const { floors, slopes } = shellOf(it, flat)
  let best = -Infinity
  for (const [a, b, c] of [...floors, ...slopes]) {
    const X = x, Z = -y, d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])
    if (Math.abs(d) < 1e-9) continue
    const s = ((X - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (Z - a[2])) / d, t = ((b[0] - a[0]) * (Z - a[2]) - (X - a[0]) * (b[2] - a[2])) / d
    if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue
    const h = a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1])
    if (h < z + 0.45 && h > best) best = h
  }
  return best
}

const all: [string, Stood, number][] = [
  ['house', house(), 1], ['house with a garage', house(8, 14, 9, { wall: 0, t: 10.5, w: 2.9 }), 1], ['narrow house', house(8, 6, 11), 1],
  ['masonry', styled(STYLE.masonry, 16, 14, 12), 2], ['offices', styled(STYLE.grid), 3], ['tower', styled(STYLE.curtain, 30, 30, 90), 3],
]
describe('stairs', () => {
  it.each(all)('%s: somebody walks from the ground floor to the top', (_n, b, most) => {
    const it = planInterior(b, flat)!, solid = solidsOf(b, it)
    expect(it.stairs).toHaveLength(most)
    let z = it.rooms[it.stairs[0].from].floor
    for (const s of it.stairs) {
      const beside = s.open * (s.w / 2 + 0.05 + 0.4)
      const way: P2[] = []
      for (let v = -0.5; v <= s.run + 0.5; v += 0.1) way.push(onStair(s, 0, v))
      for (let u = 0; Math.abs(u) <= Math.abs(beside); u += s.open * 0.1) way.push(onStair(s, u, s.run + 0.5))
      if (s.above) for (let v = s.run + 0.5; v >= -0.5; v -= 0.1) way.push(onStair(s, beside, v))
      for (const [x, y] of way) {
        const f = under(it, x, y, z)
        expect(f, `a floor at ${x.toFixed(1)}, ${y.toFixed(1)}`).toBeGreaterThan(z - 0.2)
        z = f
        expect(stuck(solid, x, y, z), `at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`).toBeUndefined()
      }
      expect(z).toBeCloseTo(it.rooms[s.to].floor, 3)
    }
  })
  it.each(all)('%s: storeys do not run into each other, and stay under the roof', (_n, b) => {
    const it = planInterior(b, flat)!
    for (const s of it.stairs) {
      expect(it.rooms[s.from].ceiling).toBeLessThan(it.rooms[s.to].floor - 0.1)
      expect(it.rooms[s.to].ceiling - it.rooms[s.to].floor).toBeGreaterThan(2.05)
      expect(it.rooms[s.to].ceiling).toBeLessThan(b.mass.base + b.mass.height)
    }
    // a garage in the corner is under the floor over it
    for (const r of it.rooms) if (!r.level && it.stairs.length) expect(r.ceiling).toBeLessThan(it.rooms[it.stairs[0].to].floor)
  })
  it.each(all)('%s: upstairs is furnished, and nothing stands on the stairs or at either end', (_n, b) => {
    const it = planInterior(b, flat)!
    for (let seed = 1; seed < 6; seed++) {
      const things = furnish(it, seed, { storeys: 2 })
      for (const s of it.stairs) {
        expect(things.some((t) => Math.abs(t.z - it.rooms[s.to].floor) < 0.01)).toBe(true)
        for (const t of things) if (t.solid && t.z > s.z0 - 0.1 && t.z < s.z1 + 0.1) {
          const mid: P2 = [t.at[0] + (Math.sin(t.yaw) * t.d) / 2, t.at[1] + (Math.cos(t.yaw) * t.d) / 2]
          const dx = mid[0] - s.at[0], dy = mid[1] - s.at[1], v = dx * Math.sin(s.yaw) + dy * Math.cos(s.yaw), u = dx * Math.cos(s.yaw) - dy * Math.sin(s.yaw)
          expect(Math.abs(u) < s.w / 2 && v > -LANDING && v < s.run + LANDING, t.what).toBe(false)
        }
      }
    }
  })
  it('a bungalow, a shed and a parking deck have none', () => {
    for (const b of [house(4.2), styled(STYLE.shed), styled(STYLE.deck)]) expect(planInterior(b, flat)!.stairs).toEqual([])
  })
  it('one drawn window looks out of each storey of a house', () => {
    const it = planInterior(house(), flat)!
    for (const [k] of it.rooms.entries()) expect(it.windows.some((w) => w.room === k)).toBe(true)
  })
})
