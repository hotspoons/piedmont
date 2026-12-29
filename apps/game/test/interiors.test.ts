// Doors that open and the empty rooms behind them: that a hole cut in a wall is the size of the door
// and nothing is lost round it, that every building gets a door somebody can use, and that what is
// solid leaves the doorway free.
import { describe, expect, it } from 'vitest'
import { carve, sew, type CutBox, type Tri } from '../src/world/interiors/cut'
import { planDoors, type Stood } from '../src/world/interiors/doorplan'
import { doorBox, floorAt, planInterior, shellOf, solidsOf, type Solid } from '../src/world/interiors/rooms'
import { wants, type Visitor } from '../src/world/interiors/interiors'
import { buildMassing, type MassInput } from '../src/world/massing'
import { STYLE } from '../src/world/buildingstyle'
import { inRing } from '../src/world/footprintmask'
import { footprintKey } from '../src/game/world/footprintboxes'

type P2 = [number, number]
const rect = (w: number, d: number, x = 0, y = 0): P2[] => [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]]
const area = (t: Tri[]) => t.reduce((s, [a, b, c]) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  return s + Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
}, 0)
const flat = () => 0
const street: P2 = [0, -30]

const house = (over: Partial<MassInput> = {}, garage: { wall: number; t: number; w: number } | null = { wall: 0, t: 10.5, w: 2.9 }): Stood => {
  const ring = over.ring ?? rect(14, 9)
  const mass: MassInput = { ring, height: 6, area: 126, rect: { yaw_deg: 0, w: 14, d: 9 }, base: 0.4, foot: -0.6, style: -1, ...over }
  return { mass, house: { bd: { ring, height_m: mass.height, area_m2: mass.area, rect: mass.rect, grounds: ring.map(() => 0), garage, kind: 'house' }, base: mass.base, street }, street }
}
const styled = (style: number, w = 30, d = 18, height = 8): Stood => ({ mass: { ring: rect(w, d), height, area: w * d, rect: { yaw_deg: 0, w, d }, base: 0.1, foot: -0.6, style }, street })

/** is a point inside something solid */
const solidAt = (l: Solid[], x: number, y: number, z: number) => l.some((s) => {
  const dx = x - s.x, dy = y - s.y, c = Math.cos(s.yaw), n = Math.sin(s.yaw)
  return z > s.z0 && z < s.z1 && Math.abs(dx * c + dy * n) < s.hx && Math.abs(-dx * n + dy * c) < s.hy
})

describe('cutting a doorway', () => {
  const box: CutBox = { x: 0, y: 1, z: 0, nx: 0, nz: 1, hw: 0.5, hh: 1, hd: 0.3 }
  // 10 m by 3 m, facing +z, the last number running along it
  const wall: Tri[] = [[[-5, 0, 0, -5], [5, 0, 0, 5], [5, 3, 0, 5]], [[-5, 0, 0, -5], [5, 3, 0, 5], [-5, 3, 0, -5]]]
  it('takes the doorway and nothing else, and keeps what each point carried', () => {
    const { rest, taken } = carve(wall, [box])
    expect(area(taken[0])).toBeCloseTo(2, 5)
    expect(area(rest)).toBeCloseTo(28, 5)
    for (const t of [...rest, ...taken[0]]) for (const v of t) expect(v[3]).toBeCloseTo(v[0], 6)
  })
  it('two doorways in one wall', () => {
    const { rest, taken } = carve(wall, [{ ...box, x: -3 }, { ...box, x: 3 }])
    expect(taken.map(area).map((a) => +a.toFixed(4))).toEqual([2, 2])
    expect(area(rest)).toBeCloseTo(26, 5)
  })
  it('leaves no corner halfway along another edge, which light would come through', () => {
    const stray = (l: Tri[]) => l.flat().filter((p) => l.some((t) => t.some((a, i) => {
      const b = t[(i + 1) % 3], u = [0, 1, 2].map((k) => b[k] - a[k]), d = [0, 1, 2].map((k) => p[k] - a[k]), l2 = u[0] ** 2 + u[1] ** 2 + u[2] ** 2, s = (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / l2
      return s > 1e-3 && s < 1 - 1e-3 && Math.hypot(...d.map((q, k) => q - u[k] * s)) < 1e-4
    }))).length
    const { rest } = carve(wall, [{ ...box, x: -3 }, { ...box, x: 3 }]), sewn = sew(rest, wall)
    expect(stray(rest)).toBeGreaterThan(0)
    expect(stray(sewn)).toBe(0)
    expect(area(sewn)).toBeCloseTo(area(rest), 6)
    for (const t of sewn) for (const v of t) expect(v[3]).toBeCloseTo(v[0], 6)
  })
  it('leaves a wall alone that it does not touch', () => expect(carve(wall, [{ ...box, z: 5 }]).rest).toHaveLength(2))
  it('keeps the way a triangle faces', () => {
    for (const [a, b, c] of carve(wall, [box]).rest) expect((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).toBeGreaterThan(0)
  })
})

describe('every building has a door', () => {
  it('a house: the front door and the garage the generators hung', () => {
    const d = planDoors(house(), flat)
    expect(d.map((q) => q.kind).sort()).toEqual(['hinge', 'lift'])
    expect(d.every((q) => q.drawn)).toBe(true)
  })
  it('each kind of building, a shed, and one with nothing said about it', () => {
    const all: Stood[] = Object.values(STYLE).filter((s) => s >= 0).map((s) => styled(s))
    all.push({ mass: { ring: rect(3, 2.4), height: 2.6, area: 7, base: 0.1 }, street }, { mass: { ring: rect(6, 6), height: 4, area: 36, base: 0.1 }, street: null })
    for (const b of all) {
      const d = planDoors(b, flat)
      expect(d.length, `style ${b.mass.style}`).toBeGreaterThan(0)
      // it is in the wall, and not over the roof
      for (const q of d) { expect(q.z + q.h).toBeLessThan(b.mass.base + b.mass.height); expect(q.w).toBeGreaterThan(0.8) }
    }
  })
  it('not where a neighbour stands against the wall', () => {
    const d = planDoors(styled(STYLE.retail), flat, (_x, y) => y < -9)
    expect(d.length).toBeGreaterThan(0)
    for (const q of d) expect(q.at[1]).toBeGreaterThan(-8.9)
  })
  it('on a slope, where the floor comes out at the ground', () => {
    // the hill falls to the east: only the west end is level with the floor
    const hill = (x: number) => (x < -8 ? 0 : -1.5)
    for (const q of planDoors(styled(STYLE.masonry), hill)) expect(Math.abs(q.z - hill(q.at[0]))).toBeLessThan(0.5)
  })
})

describe('the rooms behind them', () => {
  const bs: [string, Stood][] = [['house', house()], ['house, garage left', house({}, { wall: 0, t: 3, w: 2.9 })], ['shop', styled(STYLE.retail)], ['shed', styled(STYLE.shed)], ['garage of its own', { mass: { ring: rect(6, 7), height: 3.2, area: 42, base: 0.1, style: -1 }, street }]]
  it.each(bs)('%s: every door opens on a room, and nothing solid is in the doorway', (_n, b) => {
    const it = planInterior(b, flat)!
    expect(it).toBeTruthy()
    const solid = solidsOf(b, it)
    for (const d of it.doors) {
      const s = Math.sin(d.yaw), c = Math.cos(d.yaw)
      const p = (v: number): P2 => [d.at[0] + s * v, d.at[1] + c * v]
      expect(inRing(it.rooms[d.room].ring, ...p(-0.6))).toBe(true)
      for (let v = -1.4; v < 0.4; v += 0.1) expect(solidAt(solid, ...p(v), d.z + 1), `${d.kind} ${v.toFixed(1)}`).toBe(false)
      // beside it the wall is still there
      const beside: P2 = [d.at[0] - c * (d.w / 2 + 0.15) - s * 0.1, d.at[1] + s * (d.w / 2 + 0.15) - c * 0.1]
      expect(solidAt(solid, ...beside, d.z + 1)).toBe(true)
    }
  })
  it('from the garage somebody walks into the house, up its steps and through the wall', () => {
    // level with the drive, and a floor most of a metre over it
    for (const base of [0.1, 0.4, 0.75]) for (const g of [{ wall: 0, t: 10.5, w: 2.9 }, { wall: 0, t: 3, w: 2.9 }]) {
      const b = house({ base }, g), it = planInterior(b, flat)!, q = it.ways[0], solid = solidsOf(b, it), named = `${base} ${g.t}`
      expect(it.ways, named).toHaveLength(1)
      expect([it.rooms[q.from].use, it.rooms[q.to].use]).toEqual(['garage', 'home'])
      expect(it.rooms[q.from].ceiling).toBeGreaterThan(q.z + q.h)
      const s = Math.sin(q.yaw), c = Math.cos(q.yaw), at = (v: number, u = 0): P2 => [q.at[0] + s * v + c * u, q.at[1] + c * v - s * u]
      // a person's width at chest and head height, from the garage's floor to the house's
      for (let v = -1.2; v < 1.1; v += 0.05) for (const u of [-0.3, 0, 0.3]) for (const z of [0.9, 1.7]) expect(solidAt(solid, ...at(v, u), q.z + z), `${named} ${v.toFixed(2)}`).toBe(false)
      for (const u of [-0.55, 0.55]) expect(solidAt(solid, ...at(0.05, u), q.z + 1)).toBe(true)
      expect(solidAt(solid, ...at(0.05), q.z + q.h + 0.1)).toBe(true)
      // no step on the way is more than a foot can take, and each is as high as it is drawn
      const slab = it.rooms[q.from]
      let floor = floorAt(slab, ...at(-2))
      for (let v = -2; v < 0.6; v += 0.02) {
        const z = v > 0 ? q.z : Math.max(floorAt(slab, ...at(v)), ...q.steps.filter((t) => solidAt([t], ...at(v), t.z1 - 0.01)).map((t) => t.z1))
        expect(z - floor, `${named} ${v.toFixed(2)}`).toBeLessThan(0.21)
        floor = z
      }
      // and nothing is drawn across it
      const { faces } = shellOf(it, flat)
      for (const t of faces) {
        const [x, y, z] = [0, 1, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3), dx = x - q.at[0], dy = -z - q.at[1]
        const along = dx * s + dy * c, side = Math.abs(dx * c - dy * s)
        expect(along > 0.02 && along < 0.08 && side < q.w / 2 - 0.05 && y > q.z + 0.05 && y < q.z + q.h - 0.05).toBe(false)
      }
    }
  })
  it('there is none where the floors are a storey apart, or nobody has a garage', () => {
    expect(planInterior(house({ base: 1.6 }), flat)?.ways).toEqual([])
    expect(planInterior(house({}, null), flat)!.ways).toEqual([])
  })
  it('a tall building has a lift: room to walk round it in the lobby, and a way out on to the roof', async () => {
    let some = 0
    for (const [style, w, d, h] of [[STYLE.masonry, 34, 22, 30], [STYLE.curtain, 40, 40, 60], [STYLE.ribbon, 60, 24, 24], [STYLE.classical, 45, 30, 20]]) for (const x of [0, 37, 81]) {
      const b = styled(style, w, d, h), m = b.mass
      m.ring = rect(w, d, x, x / 2)
      const it = planInterior(b, flat)!, l = it.lift, named = `${style} ${x}`
      if (!l) continue
      some++
      const solid = solidsOf(b, it), step = (q: { at: P2; yaw: number }, v: number, u = 0): P2 => [q.at[0] + Math.sin(q.yaw) * v + Math.cos(q.yaw) * u, q.at[1] + Math.cos(q.yaw) * v - Math.sin(q.yaw) * u]
      // on every storey: floor in front of its doors, the shaft behind them, and a wall of it to see
      for (const r of it.rooms) {
        expect(r.holes).toContain(l.core)
        for (const v of [0.4, 0.8]) expect(solidAt(solid, ...step(l, v), r.floor + 1), named).toBe(false)
        expect(solidAt(solid, ...step(l, -0.5), r.floor + 1), named).toBe(true)
      }
      // on the roof: something to stand on that is where the roof is drawn, and nothing in the way
      const z = l.roof.z, drawn = await buildMassing([m], null)
      expect(z).toBeLessThan(m.base + m.height)
      expect([...drawn.pos].some((v, i) => i % 3 === 1 && Math.abs(v - z) < 1e-3), named).toBe(true)
      for (const v of [0.4, 0.8, 1.2]) { expect(solidAt(solid, ...step(l.roof, v), z - 0.05), named).toBe(true); expect(solidAt(solid, ...step(l.roof, v), z + 1), named).toBe(false) }
      expect(solidAt(solid, ...step(l.roof, -0.5), z + 1), named).toBe(true)
      // nobody walks off it without climbing the parapet
      const edge = m.ring[0], c = Math.hypot(edge[0] - x, edge[1] - x / 2), out: P2 = [edge[0] - ((edge[0] - x) / c) * 0.2, edge[1] - ((edge[1] - x / 2) / c) * 0.2]
      expect(solidAt(solid, ...out, z + 0.4), named).toBe(true)
    }
    expect(some).toBeGreaterThan(8)
    expect(planInterior(styled(STYLE.masonry, 30, 18, 8), flat)!.lift).toBeUndefined()
  })
  it('a garage holds a car, at the level of the drive', () => {
    const it = planInterior(house(), flat)!, g = it.rooms.find((r) => r.use === 'garage')!
    expect(g.floor).toBeLessThan(0.1)
    const ys = g.ring.map((p) => p[1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(5)
  })
  it('ground that comes level with a garage door stays under its slab, all the way back', () => {
    const b = house(), sill = planInterior(b, flat)!.rooms.find((r) => r.use === 'garage')!.floor
    const it = planInterior(b, () => sill)!, g = it.rooms.find((r) => r.use === 'garage')!
    const back = shellOf({ ...it, rooms: [g], doors: [], windows: [], ways: [] }, flat).floors.flat().map((v) => v[1])
    expect(Math.max(...back)).toBeGreaterThan(sill + 0.1)
    expect(Math.max(...back)).toBeLessThan(sill + 0.2)
    expect(Math.min(...back)).toBeGreaterThanOrEqual(sill)
  })
  it('over the rooms it is as solid as it was', () => {
    const b = house(), s = solidsOf(b, planInterior(b, flat)!)
    expect(solidAt(s, 0, 0, 5)).toBe(true)
    expect(solidAt(s, 0, 2, 1.5)).toBe(false)
  })
  it('a hill inside the outline is not let into the room', () => {
    const hill = (_x: number, y: number) => (y > 0 ? 3 : 0), b = house({}, null)
    const it = planInterior(b, hill)!
    for (const r of it.rooms) for (const p of r.ring) expect(hill(p[0], p[1])).toBeLessThan(r.floor)
  })
  it('the floor is where it says, and the doorway is not walled up', () => {
    const b = house(), it = planInterior(b, flat)!, s = shellOf(it, flat)
    for (const d of it.doors) {
      // the opening itself, short of its jambs, head and threshold
      const q = doorBox({ ...d, w: d.w - 0.1, h: d.h - 0.1, z: d.z + 0.05 }, 0.02, 0.4)
      expect(area(carve(s.faces, [q]).taken[0])).toBeCloseTo(0, 5)
    }
    const floors = new Set(s.floors.flat().map((v) => +v[1].toFixed(2)))
    for (const r of it.rooms) expect([...floors].some((z) => Math.abs(z - r.floor) < 0.011)).toBe(true)
  })
  it('the wall that is drawn is the wall the door is cut from', async () => {
    for (const b of [house(), styled(STYLE.retail), styled(STYLE.shed), styled(STYLE.classical, 30, 20, 16)]) {
      const m = await buildMassing([b.mass], null), it = planInterior(b, flat)!
      const v = (i: number) => [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]]
      const tris: Tri[] = Array.from({ length: m.idx.length / 3 }, (_, t) => [v(m.idx[t * 3]), v(m.idx[t * 3 + 1]), v(m.idx[t * 3 + 2])])
      for (const d of it.doors) expect(area(carve(tris, [doorBox(d, 0.02, 0.02)]).taken[0]), `style ${b.mass.style}`).toBeCloseTo(d.w * d.h, 2)
    }
  })
})

describe('who a door opens for', () => {
  const [front, garage] = ['hinge', 'lift'].map((k) => planDoors(house(), flat).find((d) => d.kind === k)!)
  const who = (o: Partial<Visitor>): Visitor => ({ x: 0, y: 0, z: 0, vx: 0, vz: 0, half: 0.3, height: 1.8, vehicle: false, ...o })
  /** out in front of a door, in the world's frame */
  const before = (d: typeof front, m: number) => ({ x: d.at[0], z: -d.at[1] + m })
  const car = { half: 0.95, height: 1.4, vehicle: true }
  it('a walker at the front door, and not a horse', () => {
    expect(wants(front, who(before(front, 1.5)), null)).toBe(true)
    expect(wants(front, who(before(front, 6)), null)).toBe(false)
    expect(wants(front, who({ ...before(front, 1.5), half: 0.5, height: 2.4 }), null)).toBe(false)
  })
  it('a car coming up the drive, and not one going by', () => {
    expect(wants(garage, who({ ...before(garage, 11), ...car, vz: -4 }), null)).toBe(true)
    expect(wants(garage, who({ ...before(garage, 11), ...car, vx: 9 }), null)).toBe(false)
    expect(wants(front, who({ ...before(front, 3), ...car, vz: -4 }), null)).toBe(false)
  })
  it('a garage lets out whoever is in it, and stays shut to a walker outside', () => {
    const it = planInterior(house(), flat)!, room = it.rooms.find((r) => r.use === 'garage')!.ring
    expect(wants(garage, who(before(garage, 2.3)), room)).toBe(false)
    expect(wants(garage, who(before(garage, -2.3)), room)).toBe(true)
  })
})

it('a building is found again however its ring is wound', () => {
  const r = rect(8, 5, 100, -40)
  expect(footprintKey([...r].reverse())).toBe(footprintKey(r))
})
