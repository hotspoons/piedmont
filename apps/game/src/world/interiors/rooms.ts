// WHAT IS BEHIND THE DOORS: a building's rooms, as empty shells, and what of it is solid.
//
// `planInterior` answers for one building, from what its cell was drawn from. The answer is plain data
// (`Interior`), and it is the place to start from for whoever furnishes these rooms later: every room's
// outline, floor and ceiling, its doors and its windows, in site metres (docs/dev/interiors.md).
// `shellOf` turns it into faces and `solidsOf` into boxes for the physics.
//
// Pure: no THREE (bar its ear clipper), no DOM. SITE FRAME, x east, y north, z up.
import { Earcut } from 'three/src/extras/Earcut.js'
import { footprintBoxes } from '../../game/world/footprintboxes'
import { STYLE, storeysFor } from '../buildingstyle'
import { normalOf, onWall, walls } from '../dressing'
import { planBuilding } from '../dressingdraw'
import { inRing } from '../footprintmask'
import { offsetRing, reflectance, roofDeck, roofPlant, sound, type MassInput, type Plant } from '../massing'
import { ccw, clipRing, WALK_IN } from '../stripmall'
import { carve, sew, type CutBox, type Tri, type Vert } from './cut'
import { DOORWAY, PARTITION, partition, pieces, type Split } from './partitions'
import { HOME_STAIR, LANDING, placeStair, PUBLIC_STAIR, ramp, runFor, stairFaces, stairSolids, wellOf, type Stair } from './stairs'
import { groundBays, planDoors, seedOf, type Door, type GroundAt, type P2, type Stood } from './doorplan'

type RGB = [number, number, number]

/** m: an outside wall */
export const WALL = 0.22
/** a garage's slab: it drains to the door, and it keeps clear of ground that comes level with the sill */
const SLAB_RISE = 0.02

/** what a room is for: `garage`; `hall`, a shed's or a warehouse's one space; `shop`; `lobby`, anything else's ground floor; `home`; `upstairs`, over a home; `office`, over a shop or a lobby */
export type RoomUse = 'garage' | 'hall' | 'shop' | 'lobby' | 'home' | 'upstairs' | 'office'

export interface Room {
  use: RoomUse
  /** storeys over the one the doors are on: 0 is that one */
  level: number
  /** the inside faces of its walls, counter-clockwise, and any courtyard or core it goes round */
  ring: P2[]
  holes: P2[][]
  /** at its door; `floorAt` for the rest of it */
  floor: number
  ceiling: number
  /** a garage's slab rises from its door, m a metre, as they are laid to drain */
  rise?: { from: P2; yaw: number; per: number }
  /** the thin walls it is divided by, and the outline and use of what is between them (partitions.ts) */
  split?: Split
  /** what its floor is laid with and what colours it is, chosen by where the building stands */
  finish: Finish
}
export interface Finish { floor: FloorKind; floorColour: RGB; wall: RGB }
/** the numbers are what the shell's shader knows them by (interiors.ts) */
export const FLOORS = { planks: 1, tile: 2, carpet: 3, concrete: 4 } as const
export type FloorKind = keyof typeof FLOORS
/** where its floor is under a point */
export function floorAt(r: Room, x: number, y: number): number {
  if (!r.rise) return r.floor
  const { from, yaw, per } = r.rise
  return r.floor + per * Math.max(0, (from[0] - x) * Math.sin(yaw) + (from[1] - y) * Math.cos(yaw))
}
export interface InteriorWindow { room: number; at: P2; z: number; yaw: number; w: number; h: number }
export interface Interior {
  /** the same on every load: from where the building stands */
  id: string
  rooms: Room[]
  /** `room`: which one it opens on */
  doors: (Door & { room: number })[]
  windows: InteriorWindow[]
  /** from floor to floor, lowest first */
  stairs: Stair[]
  /** in front of the doors nobody drew: a landing and the steps up to it, where the ground is lower */
  steps: Solid[]
  /** in front of a garage whose floor is over the drive: the concrete a car goes up */
  aprons: Apron[]
  /** openings between two rooms of one storey: from the garage into the house */
  ways: Way[]
  /** from the lobby to the roof of a tall building */
  lift?: Lift
}
/** `at` the foot of the door, `yaw` out of it, from `z` there down to `low`, `out` m away */
export interface Apron { at: P2; yaw: number; w: number; z: number; out: number; low: number }
/** `core`: the shaft, a hole in every storey it goes through. `at`: the middle of its doors, `yaw` out of them; the same on the roof, at height `z` */
export interface Lift { core: P2[]; at: P2; yaw: number; roof: { at: P2; yaw: number; z: number } }
/** m: a lift's doors */
export const LIFT = { w: 1.1, h: 2.1 }
/** `at` is on the garage's side of the wall, `yaw` out of the garage; `z` its sill; `steps` up to it, in the garage */
export interface Way { from: number; to: number; at: P2; yaw: number; z: number; w: number; h: number; steps: Solid[] }

const at = (d: { at: P2; yaw: number }, along: number, inward: number): P2 => {
  // along is the way the wall runs, seen from outside left to right turned about: see `axes` in dressingdraw.ts
  const s = Math.sin(d.yaw), c = Math.cos(d.yaw)
  return [d.at[0] - c * along - s * inward, d.at[1] + s * along - c * inward]
}

/** the walls a door can be in: a village's shops stand back under its roof */
export const bodyRing = (b: Stood): P2[] => {
  const r = ccw(b.mass.ring), v = b.mass.village
  if (!v) return r
  const { o, n } = v.f
  return clipRing(r, (q) => (q[0] - o[0]) * n[0] + (q[1] - o[1]) * n[1] + WALK_IN)
}

/** A room squared off behind its door, as big as the building and the hill leave it, up to a size. */
function squareRoom(d: Door, inner: P2[], ground: GroundAt, side: number, deep: number, taken: P2[] | null): P2[] | null {
  const ok = (u: number, v: number) => {
    const p = at(d, u, v)
    if (!inRing(inner, p[0], p[1]) || (taken && inRing(taken, p[0], p[1]))) return false
    const g = ground(p[0], p[1])
    return g === null || g < d.z + 0.005 + (d.garage ? v * SLAB_RISE * 0.5 : 0)
  }
  const S = 0.5, v0 = WALL + 0.02, need = d.w / 2 + 0.12
  let D = 0
  while (D < deep && [-need, 0, need].every((u) => ok(u, v0 + D + S))) D += S
  if (D < 1.5) return null
  const reach = (dir: number) => {
    let u = need
    while (u < side && Array.from({ length: Math.ceil(D / S) + 1 }, (_, i) => Math.min(D, i * S)).every((v) => ok(dir * Math.min(side, u + 0.25), v0 + v))) u = Math.min(side, u + 0.25)
    return u
  }
  const a = reach(-1), c = reach(1)
  return ccw([at(d, -a, WALL), at(d, c, WALL), at(d, c, WALL + D), at(d, -a, WALL + D)])
}

const grown = (r: P2[], d: number): P2[] => offsetRing(ccw(r), d)

/** where the ground stands above a floor inside an outline: a hill that would come through it */
function buried(ring: P2[], floor: number, ground: GroundAt, room?: Room): boolean {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const nx = Math.min(24, Math.max(3, Math.ceil((x1 - x0) / 1.5))), ny = Math.min(24, Math.max(3, Math.ceil((y1 - y0) / 1.5)))
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx, y = y0 + ((y1 - y0) * j) / ny
    if (!inRing(ring, x, y)) continue
    const g = ground(x, y)
    if (g !== null && g > (room ? floorAt(room, x, y) + 0.01 : floor - 0.02)) return true
  }
  return false
}

/** has the ground come up through a floor since this was planned: its finest tile may have arrived after */
export const flooded = (it: Interior, ground: GroundAt): boolean => it.rooms.some((r) => buried(r.ring, r.floor, ground, r))

export function planInterior(b: Stood, ground: GroundAt, blocked?: (x: number, y: number) => boolean): Interior | null {
  const m = b.mass, body = bodyRing(b)
  if (body.length < 3) return null
  const planned = planDoors(b, ground, blocked)
  if (!planned.length) return null
  const inset = offsetRing(body, -WALL), whole = sound(body, inset)
  const inner = whole ? inset : body
  const style = m.style ?? -1, home = !!b.house
  const gable = !m.village && style < 0 && !!m.rect && m.area > 25 && m.area < 500 && m.height < 12 && m.rect.d > 3
  const eaves = m.village ? m.village.block.soffit : m.base + (gable ? m.height * 0.7 : m.height)
  const rooms: Room[] = [], doors: Interior['doors'] = [], stairs: Stair[] = []
  let lift: Lift | null = null

  // the garage first: the rest goes round it
  let garage: P2[] | null = null
  for (const d of planned) {
    if (!d.garage || garage) continue
    const ring = squareRoom(d, inner, ground, d.w / 2 + 0.7, 6.6, null)
    if (!ring) continue
    // a shed is all garage, and then this is the only room there is
    garage = ring
    rooms.push({ use: 'garage', level: 0, ring, holes: [], floor: d.z, ceiling: Math.max(d.z + d.h + 0.15, Math.min(d.z + d.h + 0.45, eaves - 0.05)), rise: { from: d.at, yaw: d.yaw, per: SLAB_RISE }, finish: finishOf('garage', m) })
    doors.push({ ...d, room: rooms.length - 1 })
  }
  const rest = planned.filter((d) => !d.garage)
  if (rest.length) {
    const floor = rest[0].z
    const fl = style >= 0 && !m.village ? storeysFor(style, m.height, m.levels) : null
    const use: RoomUse = m.village || style === STYLE.retail ? 'shop' : style === STYLE.shed || style === STYLE.deck ? 'hall' : home ? 'home' : style < 0 ? 'hall' : 'lobby'
    const over = fl ? floor + fl.ground - 0.3 : home ? floor + 2.7 : eaves - 0.1
    const ceiling = Math.max(Math.min(over, eaves - 0.05, floor + 9), floor + rest[0].h + 0.08)
    const holes = (m.holes ?? []).filter((h) => h.length >= 3).map((h) => offsetRing(ccw(h), WALL))
    let ring: P2[] | null = whole ? inset : null
    if (!ring || buried(ring, floor, ground)) ring = squareRoom(rest[0], inner, ground, 6, 12, garage && grown(garage, PARTITION + 0.05))
    if (ring) {
      rooms.push({ use, level: 0, ring, holes: ring === inset ? holes : [], floor, ceiling, finish: finishOf(use, m) })
      const k = rooms.length - 1
      for (const d of rest) if (ring === inset || d === rest[0]) doors.push({ ...d, room: k })
      if (ring === inset) stairs.push(...upstairs(b, rooms, k, holes, doors, home ? homeFloors(floor, eaves) : fl && style !== STYLE.shed && style !== STYLE.deck ? Array.from({ length: Math.min(MOST_FLOORS, fl.floors) - 1 }, (_, i) => m.base + fl.ground + i * fl.storey) : [], eaves, body))
      if (ring === inset && use === 'lobby') lift = liftIn(m, ring, holes, rest, stairs)
      // (every storey has the same `holes`: the shaft goes through them all)
      if (lift) holes.push(lift.core)
    }
  }
  if (!doors.length) return null
  const ways = home ? intoHouse(rooms, doors, stairs) : []
  const windows = home ? homeWindows(b, rooms) : style >= 0 ? bayWindows(b, body, rooms) : []
  return { id: `${Math.round(m.ring[0][0] * 10)},${Math.round(m.ring[0][1] * 10)}`, rooms, doors, windows, stairs, steps: doors.flatMap((d) => stepsTo(d, ground)), aprons: doors.flatMap((d) => apronTo(d, ground)), ways, ...(lift ? { lift } : {}) }
}

/** m: the least a room upstairs is high, the floor between two storeys, and storeys that can be climbed to with the ground floor */
const HEADROOM = 2.15, BETWEEN = 0.25, MOST_FLOORS = 4

/** the floors over a house's ground floor, three metres apart as its windows are, or less under low eaves */
function homeFloors(floor: number, eaves: number): number[] {
  const out: number[] = []
  for (let z = floor; out.length < MOST_FLOORS - 1;) {
    const up = Math.min(z + 3, eaves - 0.05 - HEADROOM)
    if (up < z + 2.5) break
    out.push((z = up))
  }
  return out
}

/** The storeys over room `k` and the flights up to them, put in `rooms`; none where no flight fits. */
function upstairs(b: Stood, rooms: Room[], k: number, holes: P2[][], doors: Interior['doors'], floors: number[], eaves: number, body: P2[]): Stair[] {
  const low = rooms[k], m = b.mass, door = doors.find((d) => d.room === k)
  const home = low.use === 'home', size = home ? HOME_STAIR : PUBLIC_STAIR
  const need = Math.max(door ? door.h + 0.08 : 0, 2.1, ...rooms.filter((r) => r !== low).map((r) => r.ceiling + 0.02 - low.floor))
  const up = floors.filter((z, i) => (i ? floors[i - 1] : low.floor + need - 2.1) + 2.1 + BETWEEN <= z && z + HEADROOM <= eaves - 0.04)
  if (!up.length || up[0] !== floors[0]) return []
  const zs = [low.floor, ...up], rise = Math.max(...up.map((z, i) => z - zs[i])), run = runFor(rise, size)
  const flat = !home && m.style === STYLE.masonry && m.area < 400
  const next = up.map((z, i): Room => {
    const use: RoomUse = home ? 'upstairs' : flat ? 'home' : 'office'
    return { use, level: i + 1, ring: low.ring, holes, floor: z, ceiling: i + 1 < up.length ? up[i + 1] - BETWEEN : Math.min(eaves - 0.05, z + (home ? 2.6 : 3.6)), finish: finishOf(use, m) }
  })
  const all = [...rooms, ...next]
  const panes = home ? homeWindows(b, all) : bayWindows(b, body, all)
  const spot = placeStair(low.ring, [...holes, ...rooms.filter((r) => r !== low).map((r) => grown(r.ring, PARTITION + 0.02))], doors.filter((d) => d.room === k), panes, size.w, run)
  if (!spot) return []
  low.ceiling = Math.min(low.ceiling, up[0] - BETWEEN)
  if (home) for (const [i, r] of next.entries()) r.split = partition(r.ring, panes.filter((w) => w.room === rooms.length + i), { ...spot, w: size.w, run }) ?? undefined
  const first = rooms.length
  rooms.push(...next)
  return up.map((z, i) => ({ ...spot, from: i ? first + i - 1 : k, to: first + i, w: size.w, run, z0: zs[i], z1: z, above: i + 1 < up.length, below: i > 0 }))
}

/** the roof of a building with storeys, and what stands on it: as `buildMassing` draws it */
export function roofOf(m: MassInput): { deck: number; inners: P2[][] | null; plant: Plant[] } | null {
  const style = m.style ?? -1
  if (style < 0 || m.village) return null
  const r = ccw(m.ring), yards = (m.holes ?? []).filter((q) => q.length >= 3).map((q) => [...ccw(q)].reverse()), h = Math.max(2.4, m.height)
  return { ...roofDeck([r, ...yards], m.base + h, storeysFor(style, h, m.levels).parapet), plant: roofPlant(r, yards, style, seedOf(m), m.area ?? 0, h) }
}
const plantRing = (p: Plant, pad: number): P2[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => { const u = a * (p.w / 2 + pad), v = c * (p.d / 2 + pad); return [p.x + p.ex * u - p.ey * v, p.y + p.ey * u + p.ex * v] })

/**
 * A lift, where a building has a lift house on its roof: the shaft stands out in the lobby with its doors to whoever
 * comes in, with room to walk all round it, clear of the stairs. Null where there is no such place.
 */
function liftIn(m: MassInput, ring: P2[], holes: P2[][], doors: Door[], stairs: Stair[]): Lift | null {
  const roof = roofOf(m), house = roof?.plant.find((p) => p.house && p.h > LIFT.h + 0.3)
  if (!roof || !house) return null
  let out: Lift['roof'] | null = null
  for (const [nx, ny, half] of [[-house.ey, house.ex, house.d / 2], [house.ey, -house.ex, house.d / 2], [house.ex, house.ey, house.w / 2], [-house.ex, -house.ey, house.w / 2]]) {
    const p = (v: number): P2 => [house.x + nx * (half + v), house.y + ny * (half + v)]
    if (![0.5, 1, 1.4].every((v) => { const [x, y] = p(v); return inRing((roof.inners ?? [ccw(m.ring)])[0], x, y) && !roof.plant.some((q) => q !== house && inRing(plantRing(q, 0.35), x, y)) })) continue
    out = { at: p(0), yaw: Math.atan2(nx, ny), z: roof.deck }
    break
  }
  if (!out) return null
  const d = doors[0], HW = 1.15, D = 2, ROOM = 1.05
  const free = ([x, y]: P2): boolean => inRing(ring, x, y) && !holes.some((h) => inRing(h, x, y))
    && !stairs.some((s) => { const dx = x - s.at[0], dy = y - s.at[1], sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), p = dx * sn + dy * cs; return p > -LANDING && p < s.run + LANDING && Math.abs(dx * cs - dy * sn) < s.w / 2 + 0.3 })
    && !doors.some((q) => Math.hypot(q.at[0] - x, q.at[1] - y) < q.w / 2 + 0.9)
  let best: Lift | null = null, least = Infinity
  for (let v = 3; v < 16; v += 0.5) for (let u = -10; u <= 10; u += 0.5) {
    const c = Math.abs(v - 5) + Math.abs(u) * 0.7
    if (c >= least) continue
    const pts: P2[] = []
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) if (i % 6 === 0 || j % 6 === 0) pts.push(at(d, u + (i / 3 - 1) * (HW + ROOM), v - ROOM + (j / 6) * (D + 2 * ROOM)))
    if (!pts.every(free)) continue
    least = c
    best = { core: ccw([at(d, u - HW, v), at(d, u + HW, v), at(d, u + HW, v + D), at(d, u - HW, v + D)]), at: at(d, u, v), yaw: d.yaw, roof: out }
  }
  return best
}

const RISER = 0.18, TREAD = 0.3
/**
 * The way from the garage into the house: in one of the walls between them, as far from the garage door as it can be,
 * with floor to walk on behind it, clear of the stairs and the front door. None where the floors are too far apart.
 */
function intoHouse(rooms: Room[], doors: Interior['doors'], stairs: Stair[]): Way[] {
  const from = rooms.findIndex((r) => r.use === 'garage'), to = rooms.findIndex((r) => r.use === 'home' && !r.level)
  if (from < 0 || to < 0) return []
  const g = rooms[from], h = rooms[to], lift = doors.find((d) => d.room === from)!, { w } = DOORWAY
  const flights = stairs.filter((s) => s.from === to)
  const clear = (x: number, y: number): boolean => inRing(h.ring, x, y) && !h.holes.some((o) => inRing(o, x, y))
    && !flights.some((s) => { const dx = x - s.at[0], dy = y - s.at[1], sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), p = dx * sn + dy * cs; return p > -0.5 && p < s.run + 0.2 && Math.abs(dx * cs - dy * sn) < s.w / 2 + 0.15 })
    && !doors.some((d) => d.room === to && Math.hypot(d.at[0] - x, d.at[1] - y) < d.w + 0.35)
  let best: Way | null = null, far = -Infinity
  g.ring.forEach((a, i) => {
    const c = g.ring[(i + 1) % g.ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / l, uy = (c[1] - a[1]) / l, n: P2 = [uy, -ux]
    for (let t = w / 2 + 0.15; t <= l - w / 2 - 0.15; t += 0.1) {
      const p: P2 = [a[0] + ux * t, a[1] + uy * t], d = Math.hypot(p[0] - lift.at[0], p[1] - lift.at[1])
      if (d <= far) continue
      const low = floorAt(g, p[0], p[1]), z = Math.max(low, h.floor), up = z - low
      if (up > 1 || z - h.floor > 0.2 || z + DOORWAY.h + 0.1 > h.ceiling) continue
      if (![-w / 2 - 0.1, 0, w / 2 + 0.1].every((u) => [PARTITION + 0.03, 0.6, 1.1].every((v) => clear(p[0] + ux * u + n[0] * v, p[1] + uy * u + n[1] * v)))) continue
      const steps: Solid[] = [], risers = Math.ceil(up / 0.2 - 1e-6)
      for (let k = 1; k < risers; k++) { const m = (risers - k - 0.5) * TREAD; steps.push({ x: p[0] - n[0] * m, y: p[1] - n[1] * m, hx: w / 2 + 0.08, hy: TREAD / 2, z0: low - 0.1, z1: low + (up * k) / risers, yaw: Math.atan2(uy, ux) }) }
      // (the steps in a corner would go into the wall beside them)
      if (steps.some((s) => [-1, 1].some((u) => !inRing(g.ring, s.x + ux * u * s.hx, s.y + uy * u * s.hx)))) continue
      far = d
      best = { from, to, at: p, yaw: Math.atan2(n[0], n[1]), z, w, h: DOORWAY.h, steps }
    }
  })
  const way = best as Way | null
  if (!way) return []
  g.ceiling = Math.max(g.ceiling, way.z + way.h + 0.12)
  return [way]
}
/** what an opening takes out of the wall it goes through */
const wayBox = (q: Way): CutBox => { const n = normalOf(q.yaw), m = PARTITION / 2; return { x: q.at[0] + n[0] * m, y: q.z + q.h / 2, z: -(q.at[1] + n[1] * m), nx: n[0], nz: -n[1], hw: q.w / 2, hh: q.h / 2, hd: PARTITION / 2 + 0.05 } }
/** as steep as a drive is laid at its garage */
const APRON_FALL = 0.14
/** the way up to a garage floor that stands over its drive; none where they are level */
function apronTo(d: Door, ground: GroundAt): Apron[] {
  if (!d.garage) return []
  const low = (v: number) => { const p = at(d, 0, -v); return ground(p[0], p[1]) }, z = d.z - 0.012
  if (z - (low(0.4) ?? z) < 0.04) return []
  let out = 0.7
  while (out < 5 && z - (low(out) ?? z) > out * APRON_FALL) out += 0.2
  return [{ at: d.at, yaw: d.yaw, w: d.w + 0.5, z, out, low: Math.min(z, (low(out) ?? z) + 0.01) }]
}

/** a landing at the sill and a flight down to the ground, for a door made by rule that stands above it */
function stepsTo(d: Door, ground: GroundAt): Solid[] {
  const drop = (v: number, z: number) => { const p = at(d, 0, -v), g = ground(p[0], p[1]); return g === null ? null : z - g }
  if (d.drawn || d.kind === 'lift' || (drop(0.6, d.z) ?? 0) < 0.2) return []
  const out: Solid[] = [], yaw = Math.atan2(Math.sin(d.yaw), -Math.cos(d.yaw))
  for (let v = 0, z = d.z - 0.015, deep = 0.7; out.length < 16; v += deep, z -= RISER, deep = TREAD) {
    const h = drop(v + deep / 2, z)
    if (h === null || h < 0.04) break
    const p = at(d, 0, -(v + deep / 2))
    out.push({ x: p[0], y: p[1], hx: d.w / 2 + 0.2, hy: deep / 2, z0: z - h - 0.4, z1: z, yaw })
  }
  return out
}

/** which room is a hand's breadth inside this wall, at this height */
function roomAt(rooms: Room[], w: { at: P2; yaw: number }, z0: number, z1: number): number {
  const p = at(w, 0, WALL + 0.15)
  return rooms.findIndex((r) => z0 > r.floor + 0.05 && z1 < r.ceiling - 0.02 && inRing(r.ring, p[0], p[1]))
}

function homeWindows(b: Stood, rooms: Room[]): InteriorWindow[] {
  const out: InteriorWindow[] = [], h = b.house!
  for (const s of planBuilding(h.bd, h.base, h.street, 4)) {
    if (!s.part.startsWith('window-') || s.part === 'window-shutter') continue
    const w = { at: [s.at[0], s.at[1]] as P2, z: s.at[2], yaw: s.yaw, w: s.width, h: s.height }
    const room = roomAt(rooms, w, w.z, w.z + w.h)
    if (room >= 0) out.push({ ...w, room })
  }
  return out
}

/** the panes the facade shader draws at the pavement, near enough */
function bayWindows(b: Stood, body: P2[], rooms: Room[]): InteriorWindow[] {
  const out: InteriorWindow[] = [], m = b.mass, style = m.style!
  if (style === STYLE.shed || style === STYLE.deck || m.village) return out
  const fl = storeysFor(style, m.height, m.levels), seed = seedOf(m)
  const shop = style !== STYLE.classical
  for (const w of walls(body)) {
    const bay = groundBays(style, seed, w.len)
    const half = shop ? bay.w / 2 - 0.28 : Math.min(bay.w * 0.23, 0.8), z0 = shop ? 0.45 : 0.75, z1 = shop ? Math.min(fl.ground - 1.05, 3.4) : fl.ground - 0.7
    if (half < 0.25 || z1 - z0 < 0.5) continue
    for (let i = 0; i < bay.n && out.length < 160 * rooms.length; i++) {
      const q = { at: onWall(w, bay.corner + (i + 0.5) * bay.w), z: m.base + z0, yaw: w.yaw, w: half * 2, h: z1 - z0 }
      const room = roomAt(rooms, q, q.z, q.z + q.h)
      if (room >= 0) out.push({ ...q, room })
      // the ones over it: narrower, but where a facade is all glass
      const wide = style === STYLE.curtain || style === STYLE.ribbon ? bay.w / 2 - 0.08 : Math.min(bay.w * 0.3, 0.9)
      for (const [k, r] of rooms.entries()) if (r.level) out.push({ ...q, room: k, z: r.floor + 0.85, w: wide * 2, h: Math.min(r.ceiling - 0.15, r.floor + fl.storey - 0.7) - r.floor - 0.85 })
    }
  }
  return out
}

// ---- faces ---------------------------------------------------------------------------------------

const WOOD: RGB[] = [[0.56, 0.42, 0.29], [0.44, 0.30, 0.20], [0.68, 0.55, 0.40], [0.36, 0.26, 0.20]], TILES: RGB[] = [[0.72, 0.70, 0.66], [0.60, 0.57, 0.52], [0.48, 0.47, 0.46], [0.80, 0.78, 0.74]], PILE: RGB[] = [[0.55, 0.52, 0.47], [0.42, 0.44, 0.47], [0.60, 0.55, 0.46], [0.36, 0.40, 0.38]], SLAB: RGB[] = [[0.55, 0.54, 0.52], [0.50, 0.49, 0.47]]
const FLOOR_COLOURS: Record<FloorKind, RGB[]> = { planks: WOOD, tile: TILES, carpet: PILE, concrete: SLAB }
const PAINT: Record<RoomUse, { walls: RGB[]; ceiling: RGB; floors: FloorKind[] }> = {
  home: { walls: [[0.84, 0.81, 0.75], [0.80, 0.80, 0.77], [0.74, 0.78, 0.76], [0.85, 0.79, 0.68], [0.72, 0.75, 0.80], [0.88, 0.87, 0.84]], ceiling: [0.92, 0.91, 0.88], floors: ['planks', 'planks', 'carpet'] },
  garage: { walls: [[0.72, 0.71, 0.68], [0.66, 0.65, 0.62]], ceiling: [0.78, 0.77, 0.74], floors: ['concrete'] },
  hall: { walls: [[0.64, 0.64, 0.62], [0.58, 0.60, 0.60]], ceiling: [0.58, 0.58, 0.57], floors: ['concrete'] },
  shop: { walls: [[0.88, 0.87, 0.84], [0.80, 0.80, 0.78], [0.84, 0.78, 0.68], [0.70, 0.76, 0.76]], ceiling: [0.90, 0.90, 0.88], floors: ['tile', 'tile', 'planks', 'concrete'] },
  upstairs: { walls: [[0.82, 0.80, 0.77], [0.74, 0.79, 0.82], [0.80, 0.76, 0.80], [0.78, 0.81, 0.74], [0.86, 0.80, 0.72]], ceiling: [0.92, 0.91, 0.88], floors: ['carpet', 'carpet', 'planks'] },
  office: { walls: [[0.82, 0.82, 0.80], [0.76, 0.79, 0.81], [0.83, 0.80, 0.74]], ceiling: [0.89, 0.89, 0.87], floors: ['carpet', 'carpet', 'tile'] },
  lobby: { walls: [[0.80, 0.78, 0.73], [0.76, 0.77, 0.78], [0.84, 0.82, 0.78]], ceiling: [0.89, 0.88, 0.86], floors: ['tile', 'carpet'] },
}
function finishOf(use: RoomUse, m: MassInput): Finish {
  const [x, y] = m.ring[0], of = <T>(l: readonly T[], k: number): T => { const s = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453; return l[Math.floor((s - Math.floor(s)) * l.length)] }
  const floor = of(PAINT[use].floors, 1)
  return { floor, floorColour: of(FLOOR_COLOURS[floor], 2), wall: of(PAINT[use].walls, 3) }
}
/** the way a room runs, along its longest wall: floors are laid and lamps hung by it */
export function runOf(ring: P2[]): P2 {
  let best: P2 = [1, 0], most = 0
  ring.forEach((a, i) => { const c = ring[(i + 1) % ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l > most) { most = l; best = [(c[0] - a[0]) / l, (c[1] - a[1]) / l] } })
  return best
}
const TRIM: RGB = [0.90, 0.90, 0.87], SILL: RGB = [0.50, 0.48, 0.45]
/** what a face gives off: nothing, the day outside a window, a lamp's own light */
export const GLOW = { none: 0, day: 1, lamp: 2 } as const
/** a shell's vertex: position (world), colour, glow; and where a floor is laid, metres along and across it. A floor's glow is less its kind */
export const SHELL_GLOW = 6

/** a flat polygon as triangles, facing `n` (site) */
function face(out: Tri[], v: [number, number, number][], n: [number, number, number], colour: RGB, glow = 0): void {
  const [a, b, c] = v
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
  const q = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] < 0 ? [...v].reverse() : v
  const col = colour.map(reflectance)
  const p: Vert[] = q.map(([x, y, z]) => [x, z, -y, col[0], col[1], col[2], glow])
  for (let i = 1; i + 1 < p.length; i++) out.push([p[0], p[i], p[i + 1]])
}

/** the opening a door leaves, `out` metres proud of the wall and `inward` through it (world metres) */
export function doorBox(d: Door, out: number, inward: number): CutBox {
  const n = normalOf(d.yaw), mid = (out - inward) / 2
  return { x: d.at[0] + n[0] * mid, y: d.z + d.h / 2, z: -(d.at[1] + n[1] * mid), nx: n[0], nz: -n[1], hw: d.w / 2, hh: d.h / 2, hd: (out + inward) / 2 }
}

export interface Shell {
  /** walls, ceilings, reveals and frames */
  faces: Tri[]
  /** what is stood and driven on: floors, thresholds and ramps. Drawn as well */
  floors: Tri[]
  /** what carries whoever climbs the stairs. Not drawn: the steps are */
  slopes: Tri[]
  /** what a door nobody drew has outside: its frame and its steps. Seen with the door shut too */
  front: Tri[]
}

export function shellOf(it: Interior, ground: GroundAt): Shell {
  const faces: Tri[] = [], floors: Tri[] = [], outside: Tri[] = [], slopes: Tri[] = []
  const boxes = it.doors.map((d) => doorBox(d, 0.1, WALL + 0.12))
  const garage = it.rooms.findIndex((r) => r.use === 'garage')
  for (const [k, r] of it.rooms.entries()) {
    const paint = { wall: r.finish.wall, floor: r.finish.floorColour, ceiling: PAINT[r.use].ceiling }, run = runOf(r.ring), mine: Tri[] = [], under: Tri[] = [], over: Tri[] = []
    for (const [i, ring] of [r.ring, ...r.holes].entries()) for (let j = 0; j < ring.length; j++) {
      const a = ring[j], c = ring[(j + 1) % ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1])
      if (l < 0.02) continue
      const s = i ? 1 : -1, n: [number, number, number] = [(s * (c[1] - a[1])) / l, (-s * (c[0] - a[0])) / l, 0]
      face(mine, [[a[0], a[1], r.floor], [c[0], c[1], r.floor], [c[0], c[1], r.ceiling], [a[0], a[1], r.ceiling]], n, paint.wall)
      // a skirting board
      if (r.use !== 'garage' && r.use !== 'hall' && r.use !== 'shop') { const o = 0.014, z = r.floor + 0.11; face(mine, [[a[0] + n[0] * o, a[1] + n[1] * o, r.floor], [c[0] + n[0] * o, c[1] + n[1] * o, r.floor], [c[0] + n[0] * o, c[1] + n[1] * o, z], [a[0] + n[0] * o, a[1] + n[1] * o, z]], n, TRIM) }
    }
    const all = [r.ring, ...r.holes], pts = all.flat(), cuts: number[] = []
    for (let i = 1, n = all[0].length; i < all.length; n += all[i].length, i++) cuts.push(n)
    const tri = Earcut.triangulate(pts.flat(), cuts, 2)
    for (let i = 0; i < tri.length; i += 3) {
      const t = [pts[tri[i]], pts[tri[i + 1]], pts[tri[i + 2]]]
      face(under, t.map((p) => [p[0], p[1], floorAt(r, p[0], p[1])]), [0, 0, 1], paint.floor, -FLOORS[r.finish.floor])
      face(over, t.map((p) => [p[0], p[1], r.ceiling]), [0, 0, -1], paint.ceiling)
    }
    // a bathroom is tiled, over whatever the rest of the storey has
    for (const q of r.split?.parts ?? []) if (q.kind === 'bath') {
      const t = Earcut.triangulate(q.ring.flat(), undefined, 2)
      for (let i = 0; i < t.length; i += 3) face(under, [q.ring[t[i]], q.ring[t[i + 1]], q.ring[t[i + 2]]].map((v) => [v[0], v[1], r.floor + 0.008]), [0, 0, 1], TILES[0], -FLOORS.tile)
    }
    for (const w of it.windows) {
      if (w.room !== k) continue
      const n = normalOf(w.yaw), quad = (g: number, inward: number, colour: RGB, glow: number) => {
        const p = (u: number, z: number): [number, number, number] => [...at(w, u, inward), z]
        const h = w.w / 2 + g
        face(mine, [p(-h, w.z - g), p(h, w.z - g), p(h, w.z + w.h + g), p(-h, w.z + w.h + g)], [-n[0], -n[1], 0], colour, glow)
      }
      quad(0.07, WALL + 0.012, TRIM, 0)
      quad(0, WALL + 0.02, [0.80, 0.84, 0.88], GLOW.day)
    }
    // the thin walls that divide it, both sides of them, and the trim round their doorways
    for (const w of r.split?.walls ?? []) for (const q of pieces(w)) {
      const l = Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]), ux = (q.b[0] - q.a[0]) / l, uy = (q.b[1] - q.a[1]) / l
      const p = (t: number, o: number, z: number): [number, number, number] => [q.a[0] + ux * t - uy * o, q.a[1] + uy * t + ux * o, z]
      const g = PARTITION / 2, z0 = q.over ? r.floor + DOORWAY.h : r.floor
      const slab = (t0: number, t1: number, a: number, c: number, o: number, colour: RGB) => { for (const s of [-1, 1]) face(mine, [p(t0, s * o, a), p(t1, s * o, a), p(t1, s * o, c), p(t0, s * o, c)], [-uy * s, ux * s, 0], colour) }
      slab(0, l, z0, r.ceiling, g, paint.wall)
      if (!q.over) { slab(0, l, r.floor, r.floor + 0.11, g + 0.014, TRIM); continue }
      const o = g + 0.02, W = 0.07, top = z0 + W
      face(mine, [p(0, -o, z0), p(l, -o, z0), p(l, o, z0), p(0, o, z0)], [0, 0, -1], TRIM)
      for (const [t, s] of [[0, 1], [l, -1]]) face(mine, [p(t, -o, r.floor), p(t, o, r.floor), p(t, o, z0), p(t, -o, z0)], [ux * s, uy * s, 0], TRIM)
      slab(-W, 0, r.floor, top, o, TRIM)
      slab(l, l + W, r.floor, top, o, TRIM)
      slab(0, l, z0, top, o, TRIM)
    }
    // the lamps: panels in the ceiling, on a grid
    const lamp = r.use === 'home' || r.use === 'upstairs'
    for (const p of lampSpots(r)) {
      // a round-looking shade in a house, a tube in a garage, panels over a shop
      const [a, c] = lamp ? [0.21, 0.21] : r.use === 'garage' || r.use === 'hall' ? [0.62, 0.07] : [0.6, 0.3], down = lamp ? 0.12 : 0.05
      const at = (u: number, v: number, z: number): [number, number, number] => [p[0] + run[0] * u - run[1] * v, p[1] + run[1] * u + run[0] * v, r.ceiling - z]
      face(mine, [at(-a, -c, down), at(a, -c, down), at(a, c, down), at(-a, c, down)], [0, 0, -1], [0.95, 0.94, 0.90], GLOW.lamp)
      const rim = lamp ? GLOW.lamp : GLOW.none
      for (const [u, v, u1, v1, nu, nv] of [[-a, -c, a, -c, 0, -1], [a, -c, a, c, 1, 0], [a, c, -a, c, 0, 1], [-a, c, -a, -c, -1, 0]]) face(mine, [at(u, v, 0), at(u1, v1, 0), at(u1, v1, down), at(u, v, down)], [run[0] * nu - run[1] * nv, run[1] * nu + run[0] * nv, 0], TRIM, rim)
    }
    for (const t of under) for (const v of t) v.push(v[0] * run[0] - v[2] * run[1], -v[0] * run[1] - v[2] * run[0])
    // the wells: in the ceiling of the room a flight leaves, and in the floor of the one it comes to
    mine.push(...carve(over, it.stairs.filter((s) => s.from === k).map(wellOf)).rest)
    const holes = boxes.filter((_, i) => it.doors[i].room === k), split = garage >= 0 && garage !== k && !r.level
    // the garage stands in the corner of the house: what of the house is inside it is cut away
    if (split) holes.push(prism(it.rooms[garage]))
    const ways = it.ways.filter((q) => q.from === k || q.to === k).map(wayBox)
    holes.push(...ways)
    faces.push(...sew(carve(mine, holes).rest, mine))
    floors.push(...carve(under, [...(split ? [prism(it.rooms[garage])] : []), ...it.stairs.filter((s) => s.to === k).map(wellOf)]).rest)
    if (split) {
      // its walls from the house's side
      const g = grown(it.rooms[garage].ring, PARTITION), part: Tri[] = []
      for (let j = 0; j < g.length; j++) {
        const a = g[j], c = g[(j + 1) % g.length], l = Math.hypot(c[0] - a[0], c[1] - a[1])
        const mid: P2 = [(a[0] + c[0]) / 2 + ((c[1] - a[1]) / l) * 0.1, (a[1] + c[1]) / 2 - ((c[0] - a[0]) / l) * 0.1]
        if (inRing(r.ring, mid[0], mid[1])) face(part, [[a[0], a[1], r.floor], [c[0], c[1], r.floor], [c[0], c[1], r.ceiling], [a[0], a[1], r.ceiling]], [(c[1] - a[1]) / l, -(c[0] - a[0]) / l, 0], paint.wall)
      }
      faces.push(...(ways.length ? sew(carve(part, ways).rest, part) : part))
    }
  }
  for (const d of it.doors) {
    const p = (u: number, inward: number, z: number): [number, number, number] => [...at(d, u, inward), z]
    const h = d.w / 2, n = normalOf(d.yaw), z1 = d.z + d.h, along: P2 = [-Math.cos(d.yaw), Math.sin(d.yaw)]
    // through the wall: the two jambs, the head, and the threshold to step on
    for (const s of [-1, 1]) face(faces, [p(s * h, -0.03, d.z), p(s * h, WALL, d.z), p(s * h, WALL, z1), p(s * h, -0.03, z1)], [-s * along[0], -s * along[1], 0], TRIM)
    face(faces, [p(-h, -0.03, z1), p(h, -0.03, z1), p(h, WALL, z1), p(-h, WALL, z1)], [0, 0, -1], TRIM)
    face(floors, [p(-h, -0.05, d.z), p(h, -0.05, d.z), p(h, WALL + 0.01, d.z), p(-h, WALL + 0.01, d.z)], [0, 0, 1], SILL)
    // a car's door comes down to the drive
    if (d.kind === 'lift') {
      const foot = [-h, h].map((u) => { const q = at(d, u, -1.1), g = ground(q[0], q[1]); return Math.min(d.z, (g ?? d.z) - 0.01) })
      if (Math.min(...foot) > d.z - 0.5) face(floors, [p(-h, -0.05, d.z), p(h, -0.05, d.z), [...at(d, h, -1.1), foot[1]], [...at(d, -h, -1.1), foot[0]]], [0, 0, 1], SILL)
    }
    // a frame round one that nobody drew
    if (!d.drawn) for (const [u0, u1, a, c] of [[-h - 0.1, -h, d.z, z1 + 0.1], [h, h + 0.1, d.z, z1 + 0.1], [-h, h, z1, z1 + 0.1]]) face(outside, [p(u0, -0.03, a), p(u1, -0.03, a), p(u1, -0.03, c), p(u0, -0.03, c)], [n[0], n[1], 0], TRIM)
  }
  for (const q of it.ways) {
    // lined and trimmed on both sides, with a sill to step on
    const n = normalOf(q.yaw), ux = Math.cos(q.yaw), uy = -Math.sin(q.yaw), h = q.w / 2, W = 0.07, o = 0.02, z1 = q.z + q.h
    const p = (u: number, v: number, z: number): [number, number, number] => [q.at[0] + ux * u + n[0] * v, q.at[1] + uy * u + n[1] * v, z]
    face(floors, [p(-h, -o, q.z), p(h, -o, q.z), p(h, PARTITION + o, q.z), p(-h, PARTITION + o, q.z)], [0, 0, 1], SILL)
    face(faces, [p(-h, -o, z1), p(h, -o, z1), p(h, PARTITION + o, z1), p(-h, PARTITION + o, z1)], [0, 0, -1], TRIM)
    for (const s of [-1, 1]) face(faces, [p(s * h, -o, q.z), p(s * h, PARTITION + o, q.z), p(s * h, PARTITION + o, z1), p(s * h, -o, z1)], [-s * ux, -s * uy, 0], TRIM)
    for (const [v, s] of [[-o, -1], [PARTITION + o, 1]]) for (const [a, b, c, d] of [[-h - W, -h, q.z, z1 + W], [h, h + W, q.z, z1 + W], [-h, h, z1, z1 + W]]) face(faces, [p(a, v, c), p(b, v, c), p(b, v, d), p(a, v, d)], [n[0] * s, n[1] * s, 0], TRIM)
    const low = floorAt(it.rooms[q.from], q.at[0], q.at[1])
    if (q.z - low > 0.02) face(faces, [p(-h, -o, low), p(h, -o, low), p(h, -o, q.z), p(-h, -o, q.z)], [-n[0], -n[1], 0], SILL)
  }
  for (const [s, front] of [...it.steps.map((s) => [s, outside] as const), ...it.ways.flatMap((q) => q.steps.map((s) => [s, faces] as const))]) {
    const c = Math.cos(s.yaw), n = Math.sin(s.yaw)
    const p = (u: number, v: number, z: number): [number, number, number] => [s.x + c * u * s.hx - n * v * s.hy, s.y + n * u * s.hx + c * v * s.hy, z]
    face(front, [p(-1, -1, s.z1), p(1, -1, s.z1), p(1, 1, s.z1), p(-1, 1, s.z1)], [0, 0, 1], SILL)
    for (const [a, b, u, v] of [[[-1, -1], [1, -1], 0, -1], [[1, -1], [1, 1], 1, 0], [[1, 1], [-1, 1], 0, 1], [[-1, 1], [-1, -1], -1, 0]] as [P2, P2, number, number][]) {
      face(front, [p(...a, s.z0), p(...b, s.z0), p(...b, s.z1), p(...a, s.z1)], [c * u - n * v, n * u + c * v, 0], SILL)
    }
  }
  for (const q of it.aprons) {
    const h = q.w / 2, k = (q.z - q.low) / q.out, n = normalOf(q.yaw), p = (u: number, v: number, z: number): [number, number, number] => [...at(q, u, -v), z]
    const top = [p(-h, 0, q.z), p(h, 0, q.z), p(h, q.out, q.low), p(-h, q.out, q.low)], up: [number, number, number] = [n[0] * k, n[1] * k, 1]
    face(outside, top, up, SILL)
    face(slopes, top, up, SILL)
    for (const s of [-1, 1]) face(outside, [p(s * h, 0, q.z - 0.6), p(s * h, q.out, q.low - 0.4), p(s * h, q.out, q.low), p(s * h, 0, q.z)], [-s * n[1], s * n[0], 0], SILL)
  }
  if (it.lift) {
    // steel doors in a frame, and over them the lamp that says it is there; painted ones on the roof
    const leaf = (out: Tri[], d: { at: P2; yaw: number }, z: number, steel: RGB, frame: RGB, lamp: number) => {
      const n = normalOf(d.yaw), h = LIFT.w / 2, top = z + LIFT.h
      const quad = (u0: number, u1: number, a: number, c: number, v: number, colour: RGB, glow = 0) => face(out, [[...at(d, u0, -v), a], [...at(d, u1, -v), a], [...at(d, u1, -v), c], [...at(d, u0, -v), c]], [n[0], n[1], 0], colour, glow)
      for (const [a, b, c, e] of [[-h - 0.12, -h, z, top + 0.12], [h, h + 0.12, z, top + 0.12], [-h, h, top, top + 0.12]]) quad(a, b, c, e, 0.035, frame)
      for (const s of [-1, 1]) quad(Math.min(s * 0.012, s * h), Math.max(s * 0.012, s * h), z + 0.01, top, 0.02, steel)
      quad(-0.012, 0.012, z, top, 0.015, [0.05, 0.05, 0.05])
      quad(-0.14, 0.14, top + 0.2, top + 0.27, 0.03, [0.98, 0.72, 0.35], lamp)
    }
    const core = it.lift.core
    for (const r of it.rooms) if (r.holes.includes(core)) leaf(faces, it.lift, r.floor, [0.58, 0.59, 0.61], [0.36, 0.36, 0.37], GLOW.lamp)
    leaf(outside, it.lift.roof, it.lift.roof.z, [0.34, 0.38, 0.40], [0.22, 0.23, 0.24], GLOW.lamp)
  }
  for (const s of it.stairs) {
    const r = it.rooms[s.from], size = r.use === 'home' && !r.level && it.rooms[s.to].use === 'upstairs' || r.use === 'upstairs' ? HOME_STAIR : PUBLIC_STAIR
    const wood: RGB = FLOOR_COLOURS.planks.includes(r.finish.floorColour) ? r.finish.floorColour : size === HOME_STAIR ? WOOD[0] : TILES[2]
    for (const f of stairFaces(s, r.ceiling, size, { tread: wood, trim: TRIM, wall: r.finish.wall })) face(faces, f.v, f.n, f.colour)
    face(slopes, ramp(s, size), [0, 0, 1], TRIM)
  }
  return { faces, floors, slopes, front: outside }
}

/** a square room, its partitions and all the height there is, as a box to cut with */
function prism(r: Room): CutBox {
  const g = grown(r.ring, PARTITION), [a, b, c] = g
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]), w = Math.hypot(c[0] - b[0], c[1] - b[1])
  // `nx, nz` is the way through it: across the first side
  return { x: (a[0] + c[0]) / 2, y: 0, z: -(a[1] + c[1]) / 2, nx: (b[1] - a[1]) / l, nz: (b[0] - a[0]) / l, hw: l / 2, hh: 1e5, hd: w / 2 }
}

/** where the lamps hang in a room: in one that is divided, some in every part */
export function lampSpots(r: Room): P2[] {
  if (!r.split) return lampsIn(r)
  return r.split.parts.flatMap(({ ring }) => {
    const spots = lampsIn({ ring, holes: r.holes })
    if (spots.length) return spots
    const c: P2 = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length]
    return inRing(ring, c[0], c[1]) ? [c] : []
  })
}
function lampsIn(r: Pick<Room, 'ring' | 'holes'>): P2[] {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const [x, y] of r.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const gap = Math.max(4.5, Math.sqrt(((x1 - x0) * (y1 - y0)) / 40)), out: P2[] = []
  const nx = Math.max(1, Math.round((x1 - x0) / gap)), ny = Math.max(1, Math.round((y1 - y0) / gap))
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + ((x1 - x0) * (i + 0.5)) / nx, y = y0 + ((y1 - y0) * (j + 0.5)) / ny
    if ([[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]].every(([u, v]) => inRing(r.ring, x + u, y + v)) && !r.holes.some((h) => inRing(h, x, y))) out.push([x, y])
  }
  return out
}

// ---- solids --------------------------------------------------------------------------------------

/** a box that stands up: site metres, `yaw` counter-clockwise from east along `hx` */
export interface Solid { x: number; y: number; hx: number; hy: number; z0: number; z1: number; yaw: number }

const beam = (a: P2, b: P2, thick: number, side: number, z0: number, z1: number): Solid => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l
  return { x: (a[0] + b[0]) / 2 + (nx * side * thick) / 2, y: (a[1] + b[1]) / 2 + (ny * side * thick) / 2, hx: l / 2, hy: thick / 2, z0, z1, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]) }
}

/**
 * What of the building is solid once it is hollow: its outside walls with the doorways left out, its
 * partitions, everything over the rooms as it was, and the steps up to its door.
 */
export function solidsOf(b: Stood, it: Interior): Solid[] {
  const out: Solid[] = [], m = b.mass, body = bodyRing(b)
  const foot = m.foot ?? m.base - 0.6, top = m.base + m.height
  const over = Math.min(top - 0.1, Math.max(...it.rooms.map((r) => r.ceiling)))
  for (const [k, ring] of [body, ...(m.holes ?? []).filter((h) => h.length >= 3).map(ccw)].entries()) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1])
    if (l < 0.05) continue
    const ux = (c[0] - a[0]) / l, uy = (c[1] - a[1]) / l, p = (t: number): P2 => [a[0] + ux * t, a[1] + uy * t]
    // a courtyard's wall stands outside its ring
    const side = k ? 1 : -1
    const here = it.doors.map((d) => ({ d, t: (d.at[0] - a[0]) * ux + (d.at[1] - a[1]) * uy, off: Math.abs((d.at[0] - a[0]) * uy - (d.at[1] - a[1]) * ux) }))
      .filter((q) => q.off < 0.12 && q.t > 0 && q.t < l).sort((x, y) => x.t - y.t)
    let from = 0
    for (const { d, t } of here) {
      if (t - d.w / 2 - from > 0.02) out.push(beam(p(from), p(t - d.w / 2), WALL, side, foot, over))
      out.push(beam(p(t - d.w / 2), p(t + d.w / 2), WALL, side, d.z + d.h, over))
      if (d.z - foot > 0.05) out.push(beam(p(t - d.w / 2), p(t + d.w / 2), WALL, side, foot, d.z - 0.01))
      from = t + d.w / 2
    }
    if (l - from > 0.02) out.push(beam(p(from), c, WALL, side, foot, over))
  }
  // partitions: any side of a room that is not against an outside wall
  const first = Math.min(over, ...it.rooms.filter((r) => r.level).map((r) => r.floor - 0.02))
  for (const r of it.rooms) if (r.ring.length === 4 && !r.level) for (let i = 0; i < 4; i++) {
    const a = r.ring[i], c = r.ring[(i + 1) % 4], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1
    const q: P2 = [(a[0] + c[0]) / 2 + ((c[1] - a[1]) / l) * (WALL + 0.15), (a[1] + c[1]) / 2 - ((c[0] - a[0]) / l) * (WALL + 0.15)]
    if (inRing(body, q[0], q[1])) {
      const ux = (c[0] - a[0]) / l, uy = (c[1] - a[1]) / l, p = (t: number): P2 => [a[0] + ux * t, a[1] + uy * t]
      let t0 = 0
      for (const w of it.ways) {
        const t = (w.at[0] - a[0]) * ux + (w.at[1] - a[1]) * uy
        if (it.rooms[w.from] !== r || Math.abs((w.at[0] - a[0]) * uy - (w.at[1] - a[1]) * ux) > 0.03 || t < 0 || t > l) continue
        out.push(beam(p(t0), p(t - w.w / 2), PARTITION, 1, r.floor - 0.3, first), beam(p(t - w.w / 2), p(t + w.w / 2), PARTITION, 1, w.z + w.h, first), beam(p(t - w.w / 2), p(t + w.w / 2), PARTITION, 1, r.floor - 0.3, w.z - 0.01))
        t0 = t + w.w / 2
      }
      out.push(beam(p(t0), c, PARTITION, 1, r.floor - 0.3, first))
    }
  }
  for (const r of it.rooms) for (const w of r.split?.walls ?? []) for (const q of pieces(w)) out.push({ ...beam(q.a, q.b, PARTITION, 0, q.over ? r.floor + DOORWAY.h : r.floor, r.ceiling) })
  for (const s of it.stairs) out.push(...stairSolids(s))
  out.push(...it.steps, ...it.ways.flatMap((q) => q.steps))
  // everything over the rooms, as solid as it was
  const long = body.map((a, i) => [a, body[(i + 1) % body.length]] as const).reduce((x, y) => (Math.hypot(y[1][0] - y[0][0], y[1][1] - y[0][1]) > Math.hypot(x[1][0] - x[0][0], x[1][1] - x[0][1]) ? y : x))
  const yaw = m.rect ? (m.rect.yaw_deg * Math.PI) / 180 : Math.atan2(long[1][1] - long[0][1], long[1][0] - long[0][0])
  const roof = roofOf(m), deck = roof?.deck ?? top
  if (roof || top - over > 0.05) for (const q of footprintBoxes(m.ring, yaw, m.holes)) out.push({ ...q, z0: Math.min(over, deck - 0.15), z1: deck, yaw })
  if (roof) {
    // the parapet round it, and what stands on it
    if (roof.inners) for (const [k, r] of [ccw(m.ring), ...(m.holes ?? []).filter((h) => h.length >= 3).map(ccw)].entries()) r.forEach((a, i) => { const c = r[(i + 1) % r.length]; if (Math.hypot(c[0] - a[0], c[1] - a[1]) > 0.05) out.push(beam(a, c, 0.34, k ? 1 : -1, deck - 0.1, m.base + Math.max(2.4, m.height))) })
    for (const p of roof.plant) out.push({ x: p.x, y: p.y, hx: p.w / 2, hy: p.d / 2, z0: deck - 0.1, z1: deck + p.h, yaw: Math.atan2(p.ey, p.ex) })
  }
  if (it.lift) {
    const [a, b, c] = it.lift.core, k = it.rooms.filter((r) => r.holes.includes(it.lift!.core))
    out.push({ x: (a[0] + c[0]) / 2, y: (a[1] + c[1]) / 2, hx: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, hy: Math.hypot(c[0] - b[0], c[1] - b[1]) / 2, z0: Math.min(...k.map((r) => r.floor)) - 0.3, z1: over, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]) })
  }
  if (b.house) for (const s of planBuilding(b.house.bd, b.house.base, b.house.street, 1)) {
    const deep = s.part === 'porch-floor' ? 1.7 : s.part === 'porch-step-concrete' ? 0.6 : s.part === 'door-stair' ? s.deep ?? 0 : s.part === 'porch-post' ? 0.14 : 0
    if (!deep) continue
    const near = s.out ?? (s.part === 'porch-post' ? 1.42 : -0.02), n = normalOf(s.yaw), mid = near + deep / 2
    const z1 = s.part === 'porch-step-concrete' ? s.at[2] : s.at[2] + s.height
    out.push({ x: s.at[0] + n[0] * mid, y: s.at[1] + n[1] * mid, hx: s.width / 2, hy: deep / 2, z0: z1 - s.height, z1, yaw: Math.atan2(Math.sin(s.yaw), -Math.cos(s.yaw)) })
  }
  return out
}
