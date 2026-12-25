import { describe, expect, it } from 'vitest'
import { COUPE, SEDAN, SUV, buildCar, buildWheel } from '../src/world/carloft'

describe('the lofted car', () => {
  for (const [name, spec] of Object.entries({ COUPE, SEDAN, SUV })) for (const detail of [1, 0.35]) {
    it(`${name} at ${detail} is a car: its size, its parts, nothing broken`, () => {
      const m = buildCar(spec, detail)
      const box = [1e9, -1e9, 1e9, -1e9, 1e9, -1e9]
      for (let i = 0; i < m.pos.length; i += 3) for (let k = 0; k < 3; k++) {
        expect(Number.isFinite(m.pos[i + k])).toBe(true)
        box[k * 2] = Math.min(box[k * 2], m.pos[i + k])
        box[k * 2 + 1] = Math.max(box[k * 2 + 1], m.pos[i + k])
      }
      expect(box[1] - box[0]).toBeCloseTo(spec.halfL * 2, 1)
      expect(box[3]).toBeCloseTo(spec.roofY, 1)
      expect(box[2]).toBeGreaterThan(0.1)
      for (const part of ['paint', 'glass', 'trim', 'head', 'tail'] as const) expect(m.parts[part]!.length).toBeGreaterThan(0)
      const tris = Object.values(m.parts).reduce((s, l) => s + l!.length / 3, 0)
      expect(tris).toBeLessThan(detail === 1 ? 20000 : 4500)
    })
  }

  it('has no crease down its centreline', () => {
    const m = buildCar(COUPE)
    for (const v of m.parts.paint!) if (Math.abs(m.pos[v * 3 + 2]) < 1e-4) expect(Math.abs(m.norm[v * 3 + 2])).toBe(0)
  })

  it('faces outward: the paint on the right flank points right, the roof up, the nose ahead', () => {
    const m = buildCar(COUPE)
    const near = (x: number, y: number, z: number) => {
      let best = 0, d = 1e9
      for (const v of m.parts.paint!) { const q = Math.hypot(m.pos[v * 3] - x, m.pos[v * 3 + 1] - y, m.pos[v * 3 + 2] - z); if (q < d) { d = q; best = v } }
      return [m.norm[best * 3], m.norm[best * 3 + 1], m.norm[best * 3 + 2]]
    }
    expect(near(0, 0.6, 0.95)[2]).toBeGreaterThan(0.8)
    expect(near(0, 0.6, -0.95)[2]).toBeLessThan(-0.8)
    expect(near(-0.2, 1.3, 0)[1]).toBeGreaterThan(0.9)
    expect(near(1.5, 0.9, 0)[1]).toBeGreaterThan(0.8)
    expect(near(2.2, 0.55, 0.3)[0]).toBeGreaterThan(0.6)
  })

  it('opens the arches round the wheels', () => {
    const m = buildCar(COUPE)
    for (const v of m.parts.paint!) {
      const [x, y, z] = [m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]]
      if (Math.abs(z) < 0.85) continue
      for (const a of [COUPE.axleF, COUPE.axleR]) expect(Math.hypot(x - a, y - COUPE.wheelR)).toBeGreaterThan(COUPE.wheelR)
    }
  })

  it('turns a wheel that is round and the size it was asked for', () => {
    const w = buildWheel(0.34, 0.24)
    let r = 0
    for (let i = 0; i < w.pos.length; i += 3) r = Math.max(r, Math.hypot(w.pos[i], w.pos[i + 1]))
    expect(r).toBeCloseTo(0.34, 3)
  })
})
