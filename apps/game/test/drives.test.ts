import { describe, expect, it } from 'vitest'
import { DRIVE, driveKind, Drives, toRing, type HousePlan, type MappedDrive } from '../src/world/drives'
import { onWall, planDressing, walls, type Footprint } from '../src/world/dressing'
import { KIT } from '../src/world/dressingdraw'

type P2 = [number, number]
const box = (x: number, y: number, w: number, d: number): P2[] => [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]]
const house = (x: number, y: number, w = 16, d = 9): Footprint => ({ ring: box(x, y, w, d), area_m2: w * d, height_m: 6, rect: { w, d, yaw_deg: 0 } })
/** a street along y = 0, four metres to each side */
const street = (_x: number, y: number) => ({ d: Math.abs(y) - 4, gx: 0, gy: Math.sign(y) || 1 })
const door = (b: Footprint, p: HousePlan) => onWall(walls(b.ring)[p.garage!.wall], p.garage!.t)

describe('a driveway for every garage', () => {
  it('runs from the carriageway to the garage door', () => {
    const b = house(0, 20), d = new Drives(street)
    d.addHouses([b])
    const p = d.plan(b, true)
    expect(p.garage).toBeTruthy()
    const { pts, hw, from } = p.drive!
    expect(from).toBe('road')
    expect(pts[0][1]).toBeLessThan(4) // starts on the asphalt
    const g = door(b, p), end = pts[pts.length - 1]
    expect(Math.hypot(end[0] - g[0], end[1] - g[1])).toBeLessThan(0.1)
    expect(hw[hw.length - 1] * 2).toBeGreaterThan(p.garage!.w)
  })

  it('carries a mapped driveway that stops short on to the door, and adds no second one', () => {
    const b = house(0, 24), d = new Drives(street)
    const m: MappedDrive = { service: 'driveway', width_m: 3.2, coords: [[5, 0, 0], [5, 8, 0], [5, 13, 0]] }
    d.addHouses([b])
    d.addMapped([m])
    const p = d.plan(b, true)
    expect(p.drive!.from).toBe('drive')
    expect(Math.hypot(p.drive!.pts[0][0] - 5, p.drive!.pts[0][1] - 13)).toBeLessThan(1.5)
    const g = door(b, p), end = p.drive!.pts.at(-1)!
    expect(Math.hypot(end[0] - g[0], end[1] - g[1])).toBeLessThan(0.1)
    // one house, one surface
    expect(d.kindOf(m)!.kind).toBe(p.drive!.kind)
  })

  it('hangs the garage on the side a mapped driveway runs down', () => {
    const b = house(0, 24, 10, 12), d = new Drives(street)
    d.addHouses([b])
    d.addMapped([{ service: 'driveway', width_m: 3, coords: [[14, 0, 0], [14, 12, 0], [14, 24, 0]] }])
    const p = d.plan(b, true)
    expect(door(b, p)[0]).toBeCloseTo(5, 3) // the east wall
  })

  it("leaves a neighbour's driveway to the neighbour", () => {
    const a = house(-12, 20), b = house(12, 20), d = new Drives(street)
    d.addHouses([a, b])
    d.addMapped([{ service: 'driveway', coords: [[-8, 0, 0], [-8, 14, 0]] }])
    expect(d.plan(a, true).drive!.from).toBe('drive')
    expect(d.plan(b, true).drive!.from).toBe('road')
  })

  it('never crosses a building', () => {
    // a second house stands between this one and the street
    const b = house(0, 40), block = house(0, 18, 18, 9), d = new Drives(street)
    d.addHouses([b, block])
    const p = d.plan(b, true)
    if (p.drive) for (const [x, y] of p.drive.pts) expect(toRing(block.ring, x, y)).toBeGreaterThan(0)
  })

  it('gives none to a shop, a row house or a house with no street', () => {
    const d = new Drives(street), row = house(0, 12, 6, 12), far = house(0, 200)
    d.addHouses([row, far])
    for (const p of [d.plan(row, true), d.plan(far, true), d.plan(house(0, 20), false)]) { expect(p.garage).toBeNull(); expect(p.drive).toBeNull() }
  })

  it('is laid in the same thing on every load, in what the mapper said when he said it, and in a mix', () => {
    const count = new Map<number, number>()
    for (let i = 0; i < 2000; i++) { const h = (i * 2654435761) >>> 0, k = driveKind(h, 7); expect(driveKind(h, 7)).toBe(k); count.set(k, (count.get(k) ?? 0) + 1) }
    for (const k of [DRIVE.asphalt, DRIVE.concrete, DRIVE.stamped, DRIVE.pavers]) expect(count.get(k)! / 2000).toBeGreaterThan(0.05)
    expect(driveKind(1, 1, 'concrete:plates')).toBe(DRIVE.concrete)
    let moved = 0
    for (let h = 0; h < 200; h++) if (driveKind(h * 7919, 1) !== driveKind(h * 7919, 2)) moved++
    expect(moved).toBeGreaterThan(40) // another seed is another town
  })

  it('is where the dressing hangs the door, clear of the front door', () => {
    for (const w of [8, 11, 14, 22]) for (const y of [16, -18]) {
      const b = house(3, y, w, 9), d = new Drives(street)
      d.addHouses([b])
      const p = d.plan(b, true)
      const sites = planDressing({ ...b, garage: p.garage }, KIT, { street: p.street })
      const g = sites.filter((s) => s.part === 'door-garage-sectional'), f = sites.find((s) => s.part === 'door-front-panelled')!
      expect(g).toHaveLength(1)
      const at = door(b, p)
      expect(Math.hypot(g[0].at[0] - at[0], g[0].at[1] - at[1])).toBeLessThan(0.01)
      if (g[0].wall === f.wall) expect(Math.hypot(g[0].at[0] - f.at[0], g[0].at[1] - f.at[1])).toBeGreaterThan(g[0].width / 2 + f.width / 2)
      expect(sites.some((s) => s.part === 'driveway-concrete-apron')).toBe(false)
    }
  })
})
