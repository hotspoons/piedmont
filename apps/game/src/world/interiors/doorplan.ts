// WHICH DOORS A BUILDING HAS, and that every building has one.
//
// Where the generators hang a door, that door is the one: a house's front door and its garage
// (dressing.ts, drives.ts). A building drawn by the facade shader has shop bays and loading bays but
// no door anybody placed, and a shed has a blank wall. Those get one here, by rule: on the wall that
// looks at the street, in the middle of a bay, where the ground comes nearest its floor.
//
// Pure: no THREE, no DOM. SITE FRAME, x east, y north, z up; `yaw` as in dressing.ts, 0 facing north.
import { hash2, type MassInput } from '../massing'
import { STYLE, storeysFor } from '../buildingstyle'
import { classify, frontWall, normalOf, onWall, walls, type Footprint } from '../dressing'
import { planBuilding } from '../dressingdraw'
import { ccw, inFrame, WALK_IN } from '../stripmall'

export type P2 = [number, number]
export type GroundAt = (x: number, y: number) => number | null

/**
 * How it opens. `hinge`: a leaf that swings in. `slide`: two leaves of glass that part. `lift`: sections
 * that run up and back under the ceiling, a garage's or a loading bay's.
 */
export type DoorKind = 'hinge' | 'slide' | 'lift'

export interface Door {
  kind: DoorKind
  /** the middle of its foot, on the outside face of the wall */
  at: P2
  /** its threshold: the floor behind it */
  z: number
  yaw: number
  w: number
  h: number
  /** the generators draw it already; otherwise it is made out of the wall, with a frame round it */
  drawn: boolean
  /** a screen colour for the leaf */
  tint?: [number, number, number]
  /** it opens on a room of its own, at the drive's level, and not on the building's floor */
  garage: boolean
}

/** one building as its cell was drawn, kept to ask about later */
export interface Stood {
  mass: MassInput
  /** a house: what it was dressed from */
  house?: { bd: Footprint; base: number; street: P2 | null }
  street: P2 | null
}

const GLASS: [number, number, number] = [0.16, 0.19, 0.22], STEEL: [number, number, number] = [0.50, 0.51, 0.52], BOARD: [number, number, number] = [0.46, 0.40, 0.33]
/** a floor this far over the ground is still stepped onto, m */
const STEP = 0.42

/** is there somewhere to stand in front of it: not in this building's own other wing, nor in a neighbour */
const open = (at: P2, yaw: number, blocked: (x: number, y: number) => boolean) => {
  const n = normalOf(yaw)
  return [0.5, 1.3].every((o) => !blocked(at[0] + n[0] * o, at[1] + n[1] * o))
}

export function planDoors(b: Stood, ground: GroundAt, blocked: (x: number, y: number) => boolean = () => false): Door[] {
  const out: Door[] = []
  const m = b.mass
  if (b.house) {
    for (const s of planBuilding(b.house.bd, b.house.base, b.house.street, 1)) {
      const garage = s.part === 'door-garage-sectional'
      if (!garage && s.part !== 'door-front-panelled') continue
      out.push({ kind: garage ? 'lift' : 'hinge', at: [s.at[0], s.at[1]], z: s.at[2], yaw: s.yaw, w: s.width, h: s.height, drawn: true, garage, tint: s.tint ?? (garage ? [0.80, 0.79, 0.76] : [0.36, 0.20, 0.14]) })
    }
    if (out.length) return out
    return plainDoor(b, ground, blocked)
  }
  if (m.village) {
    const p = m.village, yaw = Math.atan2(p.f.n[0], p.f.n[1])
    // one to a shop, and no more of them than anybody could try
    const every = Math.max(1, Math.ceil(p.block.units.length / 6))
    for (let i = 0; i < p.block.units.length; i += every) {
      const u = p.block.units[i]
      out.push({ kind: 'slide', at: inFrame(p.f, (u.u0 + u.u1) / 2, -WALK_IN), z: p.walk, yaw, w: Math.min(1.8, u.u1 - u.u0 - 1.4), h: 2.25, drawn: false, garage: false, tint: GLASS })
    }
    return out.filter((d) => d.w > 0.8)
  }
  return m.style !== undefined && m.style >= 0 ? styledDoors(b, ground, blocked) : plainDoor(b, ground, blocked)
}

/** the wall's bays as the facade shader lays them out (visuals/facadeproc.ts), the ground floor's */
export function groundBays(style: number, seed: number, wall: number): { corner: number; w: number; n: number } {
  const f = (x: number) => x - Math.floor(x)
  const shop = style !== STYLE.classical && style !== STYLE.shed && style !== STYLE.deck
  let nominal = style === STYLE.masonry ? 2.7 + seed : style === STYLE.classical ? 3.4 : style === STYLE.ribbon ? 1.6 : style === STYLE.curtain ? 1.5 : style === STYLE.grid ? 3.2 + 1.6 * f(seed * 9) : style === STYLE.retail ? 4.2 : style === STYLE.shed ? 7.5 : 8.5
  if (shop && style !== STYLE.retail) nominal = Math.max(nominal * (style === STYLE.ribbon || style === STYLE.curtain ? 3 : 1), 3)
  const corner = style === STYLE.curtain ? 0.12 : Math.min(style === STYLE.ribbon ? 0.7 : 0.9, wall * 0.18)
  const inner = Math.max(wall - 2 * corner, 0.4), n = Math.max(1, Math.floor(inner / nominal + 0.5))
  return { corner, w: inner / n, n }
}

/** walls, the street's first and then by length */
function byFront(ring: P2[], street: P2 | null) {
  const w = walls(ring), front = frontWall(ring, street)
  return w.map((x, i) => ({ x, i })).sort((a, c) => (a.i === front ? -1 : c.i === front ? 1 : c.x.len - a.x.len))
}

function styledDoors(b: Stood, ground: GroundAt, blocked: (x: number, y: number) => boolean): Door[] {
  const m = b.mass, style = m.style!, fl = storeysFor(style, m.height, m.levels)
  const seed = seedOf(m)
  const kind: DoorKind = style === STYLE.shed || style === STYLE.deck ? 'lift' : style === STYLE.classical ? 'hinge' : 'slide'
  const wide = kind === 'lift' ? (style === STYLE.deck ? 5.2 : 3.6) : kind === 'slide' ? 1.8 : 1.1
  const high = Math.min(kind === 'lift' ? (style === STYLE.deck ? 2.5 : 3.8) : 2.3, fl.ground - 0.7)
  if (high < 1.9) return plainDoor(b, ground, blocked)
  const found: Door[] = []
  for (const { x: w } of byFront(m.ring, b.street)) {
    const bay = groundBays(style, seed, w.len)
    const width = Math.min(wide, bay.w - 0.7)
    if (width < 0.85) continue
    // the bays nearest the wall's middle first
    const order = Array.from({ length: bay.n }, (_, i) => i).sort((p, q) => Math.abs(p - (bay.n - 1) / 2) - Math.abs(q - (bay.n - 1) / 2))
    // one door to a short front, one every eighteen metres of a long one
    const most = kind === 'lift' ? Math.min(4, Math.ceil(w.len / 24)) : Math.min(4, Math.ceil(w.len / 18))
    for (const i of order) {
      if (found.length >= most) break
      const t = bay.corner + (i + 0.5) * bay.w, at = onWall(w, t)
      if (found.some((d) => Math.hypot(d.at[0] - at[0], d.at[1] - at[1]) < 12)) continue
      const out = onWall(w, t, 0.6), g = ground(out[0], out[1])
      // which floor comes out at the ground here, and does it come out level
      if (g === null) continue
      const s = g < m.base + 0.1 ? 0 : -1
      if (s < 0 || m.base - g > (kind === 'lift' ? 0.2 : STEP) || !open(at, w.yaw, blocked)) continue
      found.push({ kind, at, z: m.base, yaw: w.yaw, w: width, h: high, drawn: false, garage: false, tint: kind === 'slide' ? GLASS : STEEL })
    }
    if (found.length) return found
  }
  return plainDoor(b, ground, blocked)
}

/** the number the massing draws a building's colours and bays from (massing.ts) */
export const seedOf = (m: MassInput): number => { const [x, y] = m.key ?? ccw(m.ring)[0]; return hash2(x, y) }

/** A door in a plain wall: a shed's, a barn's, or the way into what nothing else fitted. The best place there is. */
function plainDoor(b: Stood, ground: GroundAt, blocked: (x: number, y: number) => boolean): Door[] {
  const m = b.mass, shed = !b.house || classify(b.house.bd) === 'shed'
  const gable = !!m.rect && (m.style ?? -1) < 0 && m.area > 25 && m.area < 500 && m.height < 12 && m.rect.d > 3
  const top = gable ? m.height * 0.7 : m.height
  const h = Math.min(2.03, top - 0.25)
  if (h < 1.5) return []
  // big enough for a car, and not a shop or an office: those get steps up to a door for people (rooms.ts `stepsTo`)
  const style = m.style ?? -1, works = style < 0 || style === STYLE.shed || style === STYLE.deck
  const car = shed && works && m.area >= 18 && m.area < 260 && top > 2.3
  let best: { d: Door; cost: number } | null = null
  for (const [rank, { x: w }] of byFront(m.ring, b.street).entries()) {
    const wide = car && w.len >= 3.4 ? Math.min(2.7, w.len - 0.7) : 0.9
    if (w.len < wide + 0.6) continue
    for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) {
      const t = Math.min(w.len - wide / 2 - 0.3, Math.max(wide / 2 + 0.3, w.len * f)), at = onWall(w, t), out = onWall(w, t, 0.6)
      const g = ground(out[0], out[1])
      if (g === null || !open(at, w.yaw, blocked)) continue
      const off = Math.abs(m.base - g), lift = wide > 2
      const garage = lift
      const z = garage ? g + 0.03 : m.base
      const cost = rank * 0.35 + Math.abs(f - 0.5) * 0.2 + (garage ? 0 : off > STEP ? 2 + off : off * 0.5) + (car && !lift ? 0.6 : 0)
      if (!best || cost < best.cost) best = { cost, d: { kind: lift ? 'lift' : 'hinge', at, z, yaw: w.yaw, w: wide, h: lift ? Math.min(2.1, m.base + top - z - 0.3) : h, drawn: false, garage, tint: BOARD } }
    }
  }
  return best && best.d.h > 1.4 ? [best.d] : []
}
