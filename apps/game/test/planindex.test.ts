import { describe, expect, it } from 'vitest'
import { insideIndex, nearIndex, type P2 } from '../src/world/planindex'

let seed = 7
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const inside = (poly: P2[], x: number, z: number) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

describe('a plan, indexed', () => {
  it('answers inside or out as the whole outline does, and far less often', () => {
    const ring: P2[] = Array.from({ length: 90 }, (_, i) => { const r = 50 + 25 * rnd(), a = (i / 90) * Math.PI * 2; return [r * Math.cos(a) - 300, r * Math.sin(a) + 40] })
    const hole: P2[] = [[-310, 30], [-290, 32], [-295, 55]]
    let asked = 0
    const exact = (x: number, z: number) => { asked++; return inside(ring, x, z) && !inside(hole, x, z) }
    const quick = insideIndex([ring, hole], exact)
    const pts = Array.from({ length: 20000 }, (): P2 => [-390 + 180 * rnd(), -50 + 180 * rnd()])
    const got = pts.map((p) => quick(...p)), cost = asked
    expect(got).toEqual(pts.map((p) => exact(...p)))
    expect(cost).toBeLessThan(12000)
  })
  it('never leaves out a line within its reach', () => {
    const segs = Array.from({ length: 60 }, () => [rnd() * 200 - 100, rnd() * 200 - 100, rnd() * 200 - 100, rnd() * 200 - 100, 1 + rnd() * 5] as [number, number, number, number, number])
    const near = nearIndex(segs, (s) => s)
    for (let i = 0; i < 4000; i++) {
      const x = rnd() * 220 - 110, z = rnd() * 220 - 110, some = near(x, z)
      for (const s of segs) {
        const dx = s[2] - s[0], dz = s[3] - s[1], t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz)))
        if (Math.hypot(x - s[0] - dx * t, z - s[1] - dz * t) < s[4]) expect(some.includes(s)).toBe(true)
      }
    }
  })
})
