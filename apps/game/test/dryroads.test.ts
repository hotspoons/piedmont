import { expect, it } from 'vitest'
import { DryRoads, DRY_MOST } from '../src/world/dryroads'

const line = (n: number, bend = 0) => Array.from({ length: n }, (_, i) => ({ s: i * 5, x: i * 5, z: bend * i * i, y: -3, half: 4, off: 0, dx: 1, dz: 0 }))

it('keeps the sea out of a road that lies lower, along all of it, and nowhere else', () => {
  const d = new DryRoads(), road = line(60, 0.02)
  d.add(1, road)
  d.add(1, road)
  for (const q of road) expect(d.dry(q.x, q.z + 6)).toBe(true)
  for (let i = 1; i < road.length; i++) expect(d.dry((road[i].x + road[i - 1].x) / 2, (road[i].z + road[i - 1].z) / 2)).toBe(true)
  expect(d.dry(100, 40)).toBe(false)
  d.follow(0, 0)
  const n = () => d.uniforms.uDry.value.filter((_, i) => i % 8 === 4).filter((v) => v > 0).length
  expect(n()).toBeGreaterThan(3)
  expect(n()).toBeLessThanOrEqual(DRY_MOST)
  d.follow(50000, 0)
  expect(n()).toBe(0)
})

it('does not bridge a gap between two low stretches', () => {
  const d = new DryRoads(), a = line(10)
  d.add(2, [...a, ...a.map((q) => ({ ...q, s: q.s + 500, x: q.x + 500 }))])
  expect(d.dry(20, 0)).toBe(true)
  expect(d.dry(250, 0)).toBe(false)
  expect(d.dry(520, 0)).toBe(true)
})
