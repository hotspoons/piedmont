// world/retaining.ts: the wall reaches into the ground, comes up to its top, and faces the shops.
import { expect, it } from 'vitest'
import { retainingGeometry } from '../src/world/retaining'

it('stands from under the lot to its top and faces the way it is told', () => {
  const g = retainingGeometry({ pts: [[0, 0, 10, 11.5], [2, 0, 10, 11.5], [4, 0, 10, 10.8]], n: [0, 1] })!
  const p = g.getAttribute('position'), n = g.getAttribute('normal')
  let lo = Infinity, hi = -Infinity, face = 0
  for (let i = 0; i < p.count; i++) {
    expect([p.getX(i), p.getY(i), p.getZ(i), n.getX(i)].every(Number.isFinite)).toBe(true)
    lo = Math.min(lo, p.getY(i)); hi = Math.max(hi, p.getY(i))
    if (n.getZ(i) < -0.99) face++ // site north is the world's -z
  }
  expect(lo).toBeLessThan(9.6)
  expect(hi).toBeCloseTo(11.58, 2)
  expect(face).toBeGreaterThan(20)
  expect(retainingGeometry({ pts: [[0, 0, 1, 2]], n: [0, 1] })).toBeNull()
})
