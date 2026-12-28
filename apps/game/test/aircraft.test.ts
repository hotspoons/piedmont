import { describe, expect, it } from 'vitest'
import { KINDS } from '../src/flights/kinds'
import { build } from '../src/visuals/aircraft'
import { DOES } from '../src/visuals/aircraftparts'

describe('the shape of every kind', () => {
  for (const k of KINDS) it(`${k.name} has its real measures`, () => {
    const { shape: s, lamps, nose, tail } = build(k), lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9]
    expect(s.pos.every(Number.isFinite) && s.nor.every(Number.isFinite)).toBe(true)
    for (let i = 0; i < s.pos.length / 3; i++) if (s.how[i * 2 + 1] < DOES.spinX) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], s.pos[i * 3 + a]); hi[a] = Math.max(hi[a], s.pos[i * 3 + a]) }
    expect(hi[0] - lo[0]).toBeGreaterThan(k.length * 0.98); expect(hi[0] - lo[0]).toBeLessThan(k.length * 1.07)
    if (!k.rotor) { expect(hi[2] - lo[2]).toBeGreaterThan(k.span * 0.97); expect(hi[2] - lo[2]).toBeLessThan(k.span * 1.03) }
    expect(hi[1]).toBeGreaterThan(k.height * 0.88); expect(hi[1]).toBeLessThan(k.height * 1.08)
    expect(lo[1]).toBeGreaterThan(-0.08); expect(lo[1]).toBeLessThan(0.2)
    expect(s.index.length / 3).toBeLessThan(6000)
    // a triangle looks the way its corners' normals do
    let wrong = 0
    for (let t = 0; t < s.index.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((i) => s.pos.slice(s.index[t + i] * 3, s.index[t + i] * 3 + 3)), u = [0, 1, 2].map((i) => b[i] - a[i]), v = [0, 1, 2].map((i) => c[i] - a[i])
      const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], n = s.nor.slice(s.index[t] * 3, s.index[t] * 3 + 3)
      if (Math.hypot(...g) > 1e-4 && g[0] * n[0] + g[1] * n[1] + g[2] * n[2] < -1e-4) wrong++
    }
    expect(wrong).toBe(0)
    expect(lamps.filter((l) => l.sort === 'red')[0].at[2]).toBeLessThan(0) // port is left
    expect(nose - tail).toBeCloseTo(k.length, 6)
  })
})
