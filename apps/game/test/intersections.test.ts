import { describe, expect, it } from 'vitest'

describe('an approach read off the road itself', () => {
  // a one-way street along +x, 5 m half, crossing one along y at x = 100, 8 m half
  const manifest = { branches: [{ id: 'a', oneway: 'yes', coords: [[0, 0, 0], [200, 0, 0]] }, { id: 'b', coords: [[100, -100, 0], [100, 100, 0]] }] } as never
  const info = (x: number, z: number, exclude: number) => {
    const a = { d: Math.abs(z) - 5, who: 1, gx: 0, gz: Math.sign(z) || 1 }, b = { d: Math.abs(x - 100) - 8, who: 2, gx: Math.sign(x - 100) || 1, gz: 0 }
    const list = [a, b].filter((e) => e.who !== exclude)
    return list.reduce((p, q) => (q.d < p.d ? q : p))
  }
  it('stands clear of the cross street, on its own line, coming in and going out', async () => {
    const { Legs } = await import('../src/world/intersections')
    const legs = new Legs(manifest, info)
    const inn = legs.leg({ road: 'a', s: 100, sgn: 1 }, 4.8)!, out = legs.leg({ road: 'a', s: 100, sgn: 1 }, 2.4, true)!
    expect(inn.x).toBeCloseTo(87, 0)
    expect(inn.travel_deg).toBeCloseTo(90, 3)
    expect(out.x).toBeCloseTo(110.5, 0)
    expect(legs.oneway.has('a')).toBe(true)
    expect(legs.leg({ road: 'nowhere', s: 1, sgn: 1 }, 1)).toBeNull()
  })
})

describe('paint where one road passes over another', () => {
  // a street along +x at 0 m, and over it a deck along the same line at 7 m, twice as wide
  const roads = [{ y: 0, half: 5 }, { y: 7, half: 10 }]
  const on = (z: number, level?: number) => (level === undefined ? roads[1] : roads.find((q) => Math.abs(q.y - level) < 2.5 && Math.abs(z) < q.half + 12))
  const roadAt = (_x: number, z: number, level?: number) => on(z, level)?.y ?? null
  const edge = (_x: number, z: number, level?: number) => { const q = on(z, level); return q ? Math.abs(z) - q.half : Infinity }
  it('a ladder lies on the road it crosses, and no wider', async () => {
    const { buildCrosswalks } = await import('../src/world/intersections')
    const { Mesh, Vector3 } = await import('three')
    const got = await buildCrosswalks({} as never, roadAt, edge, () => true, [{ x: 50, y: 0, marked: true }], () => ({ dir: new Vector3(1, 0, 0), level: 0.3 }))
    const p = (got.group.children[0] as InstanceType<typeof Mesh>).geometry.getAttribute('position')
    const ys = Array.from({ length: p.count }, (_, i) => p.getY(i)), zs = Array.from({ length: p.count }, (_, i) => p.getZ(i))
    expect(p.count).toBeGreaterThan(16)
    expect(Math.max(...ys)).toBeLessThan(0.2)
    expect(Math.max(...zs.map(Math.abs))).toBeLessThanOrEqual(5)
  })
})
