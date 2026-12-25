import { describe, expect, it } from 'vitest'
import { buildLotLamps, planLotLamps } from '../src/world/lotlamps'
import { layoutLot } from '../src/world/parkinglayout'

const ring: [number, number][] = [[0, 0], [120, 0], [120, 70], [0, 70]]
const lot = (islandM2: number) => layoutLot(ring, [], { w: 2.7, d: 5.5, aisle: 7, islandM2, blocked: () => false })
const stall = { w: 2.7, d: 5.5 }

describe('planLotLamps', () => {
  it('lights every bay, islands first, and keeps the poles apart', () => {
    for (const plan of [lot(1000), lot(1e9)]) {
      const lamps = planLotLamps(plan, stall, () => true)
      expect(lamps.length).toBeGreaterThan(4)
      for (const b of plan.bays) expect(Math.min(...lamps.map((l) => Math.hypot(l.x - b.x, l.z - b.z)))).toBeLessThan(32)
      lamps.forEach((l, i) => lamps.slice(i + 1).forEach((o) => expect(Math.hypot(l.x - o.x, l.z - o.z)).toBeGreaterThan(20)))
      if (plan.islands.length) expect(lamps[0].island).toBe(0)
    }
  })
  it('stands clear of the middle of every bay', () => {
    const plan = lot(1e9)
    for (const l of planLotLamps(plan, stall, () => true)) for (const b of plan.bays) expect(Math.hypot(l.x - b.x, l.z - b.z)).toBeGreaterThan(2.7)
  })
  it('asks before it stands anywhere, and gives a handful of bays nothing', () => {
    expect(planLotLamps(lot(1000), stall, () => false)).toHaveLength(0)
    expect(planLotLamps({ ...lot(1000), bays: lot(1000).bays.slice(0, 5) }, stall, () => true)).toHaveLength(0)
  })
  it('hangs one light under each pole it draws', () => {
    const at = planLotLamps(lot(1000), stall, () => true).map((l) => ({ ...l, y: 3 }))
    const { meshes, lamps } = buildLotLamps(at)
    expect(lamps).toHaveLength(at.length)
    expect(meshes.map((m) => m.count)).toEqual([at.length, at.length])
    expect(lamps[0].y).toBeCloseTo(3 + 8.2, 5)
  })
})
