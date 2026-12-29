import { describe, expect, it } from 'vitest'
import { axisOf, layoutLot, type P2 } from '../src/world/parkinglayout'
import { buildParking } from '../src/world/parking'
import type { Manifest } from '../src/world/site'

const rect = (w: number, h: number, turn = 0): P2[] => ([[0, 0], [w, 0], [w, h], [0, h]] as P2[]).map(([x, z]) => [x * Math.cos(turn) - z * Math.sin(turn), x * Math.sin(turn) + z * Math.cos(turn)])
const opts = { w: 2.6, d: 5.4, aisle: 6.5, blocked: () => false }

describe('layoutLot', () => {
  it('finds the axis of a lot whatever way it stands, through a cut corner', () => {
    expect(axisOf([rect(80, 40, 0.3)], true).angle).toBeCloseTo(0.3, 6)
    const cut: P2[] = [[0, 0], [80, 0], [80, 30], [74, 40], [0, 40]]
    expect(Math.abs(axisOf([cut], true).angle)).toBeLessThan(0.03)
  })
  it('fills a lot with double rows along its long side', () => {
    const l = layoutLot(rect(80, 40, 0.3), [], { ...opts, islandM2: 1e9 })
    // two modules of 17.3 m fit in 40 m: four rows of some thirty
    expect(l.bays.length).toBeGreaterThan(90)
    expect(Math.abs(l.ux * Math.cos(0.3) + l.uz * Math.sin(0.3))).toBeCloseTo(1, 6)
    expect(l.bays.some((b) => !b.open)).toBe(true)
    // every line is along the row or square to it
    for (const [ax, az, bx, bz] of l.lines) {
      const c = Math.abs(((bx - ax) * l.ux + (bz - az) * l.uz) / Math.hypot(bx - ax, bz - az))
      expect(Math.min(c, 1 - c)).toBeLessThan(1e-6)
    }
  })
  it('no bay overlaps another, leaves the lot or stands on a way through it', () => {
    const blocked = (x: number) => Math.abs(x - 37) < 3
    const l = layoutLot(rect(90, 60), [], { ...opts, blocked })
    for (const b of l.bays) {
      for (const [u, v] of [[-1.1, -2.6], [1.1, -2.6], [1.1, 2.6], [-1.1, 2.6]]) {
        const x = b.x + l.ux * u + b.dx * v, z = b.z + l.uz * u + b.dz * v
        expect(x > 0 && x < 90 && z > 0 && z < 60).toBe(true)
        expect(blocked(x)).toBe(false)
      }
      for (const c of l.bays) if (c !== b) expect(Math.abs((c.x - b.x) * l.ux + (c.z - b.z) * l.uz) > 2.5 || Math.abs((c.x - b.x) * l.uz - (c.z - b.z) * l.ux) > 5.3).toBe(true)
    }
    expect(l.islands.length).toBeGreaterThan(3)
  })
  it('paints nothing in a sliver', () => {
    expect(layoutLot(rect(60, 6), [], opts).bays.length).toBe(0)
  })
})

describe('what stands on a lot', () => {
  it('has kerbs and beds whose faces look out and up', () => {
    const lot = { kind: 'surface', area_m2: 4800, z: 0, ring: [[0, 0], [80, 0], [80, 60], [0, 60]] as [number, number][] }
    const r = buildParking({ parking: [lot], driveways: [] } as unknown as Manifest, () => 0, () => 50)
    expect(r.counts.accessible).toBeGreaterThan(1)
    expect(r.trees.length).toBeGreaterThan(0)
    const m = r.group.children.find((c) => c.name === 'parking:islands') as unknown as { geometry: { getAttribute(n: string): { count: number; getY(i: number): number } } }
    const p = m.geometry.getAttribute('position'), n = m.geometry.getAttribute('normal')
    for (let i = 0; i < p.count; i += 3) {
      const flat = Math.abs(p.getY(i) - p.getY(i + 1)) + Math.abs(p.getY(i) - p.getY(i + 2)) < 1e-6
      if (flat) expect(n.getY(i)).toBeGreaterThan(0.99)
      else expect(Math.abs(n.getY(i))).toBeLessThan(1e-3)
    }
  })
})
