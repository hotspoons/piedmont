// HOW WELL A PLACE IS KEPT, on one scale: 0 is the tidy world of the brochures, 1 is one nobody looks after.
//
// Three things make up what a spot looks like, and each is in one place:
//
//   the VARIANT   a table of amounts, one per effect (how much rust, how many weeds). Four are named here; any
//                 number between them is a mix of its neighbours, and a world may bring a table of its own.
//   the PLACE     0 to 1 for every spot of the map, from what the map already says: land use, the road beside it
//                 and how busy that is, the building and its age, and a number a lot, so that one yard is neat and
//                 the next is not. 0.5 is the average. `UpkeepField` works it out; nobody draws it by hand.
//   the EFFECTS   shaders and planters, which read amount and place together (`localAmount`, and the same sum
//                 in GLSL in visuals/upkeep.ts).
//
// NO THREE AND NO DOM: the tests read it as it is, and so may a program.

export const EFFECTS = ['lawn', 'mowing', 'weeds', 'joints', 'grit', 'litter', 'stains', 'walls', 'paint', 'roofs', 'rust', 'things', 'glass', 'cars', 'spread'] as const
export type UpkeepEffect = (typeof EFFECTS)[number]
export type UpkeepAmounts = Record<UpkeepEffect, number>

export interface UpkeepVariant {
  id: string
  label: string
  note: string
  /** where it stands on the scale; what lies between two is a mix of them */
  level: number
  /**
   * 0 to 1 each. lawn: thin and bare spots · mowing: how long and how uneven it stands · weeds: clover, crabgrass
   * and dandelions in it · joints: what grows in pavement and along kerbs, walls and fences · grit: sand and dead
   * leaves at the kerb · litter: cups, bags and paper · stains: concrete, oil, tyre marks · walls: streaks, splash
   * and algae · paint: faded and peeling · roofs: streaks and moss · rust · things: signs, poles, bins, hydrants ·
   * glass: grubby windows · cars: dust and road film · spread: how far one lot differs from the next
   */
  amounts: UpkeepAmounts
}

const table = (...v: number[]): UpkeepAmounts => Object.fromEntries(EFFECTS.map((e, i) => [e, v[i]])) as UpkeepAmounts

//                                                                                        lawn  mow   weeds joint grit  litt  stain wall  paint roof  rust  thing glass cars  spread
export const UPKEEP: UpkeepVariant[] = [
  { id: 'idyllic', label: 'Idyllic', note: 'Every lawn mown, every wall clean', level: 0, amounts: table(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) },
  { id: 'lived-in', label: 'Lived-in', note: 'An ordinary street, a few years since the last paint', level: 0.35, amounts: table(0.3, 0.26, 0.42, 0.4, 0.4, 0.1, 0.42, 0.38, 0.14, 0.34, 0.2, 0.36, 0.2, 0.3, 0.6) },
  { id: 'worn', label: 'Worn', note: 'Weeds in the joints, streaks down the walls, rust on the rails', level: 0.65, amounts: table(0.58, 0.5, 0.68, 0.7, 0.68, 0.34, 0.7, 0.66, 0.42, 0.62, 0.5, 0.64, 0.45, 0.52, 0.7) },
  { id: 'neglected', label: 'Neglected', note: 'Nobody has been here with a mower or a brush for a long time', level: 1, amounts: table(0.92, 1, 1, 1, 1, 0.85, 1, 1, 0.85, 1, 0.9, 1, 0.85, 0.85, 0.55) },
]
export const upkeepVariant = (id: string): UpkeepVariant | null => UPKEEP.find((v) => v.id === id) ?? null

const clamp01 = (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0)

/** the amounts at any point of the scale */
export function amountsAt(level: number): UpkeepAmounts {
  const l = clamp01(level)
  let i = 0
  while (i + 2 < UPKEEP.length && UPKEEP[i + 1].level <= l) i++
  const a = UPKEEP[i], b = UPKEEP[i + 1], t = clamp01((l - a.level) / (b.level - a.level))
  return Object.fromEntries(EFFECTS.map((e) => [e, a.amounts[e] * (1 - t) + b.amounts[e] * t])) as UpkeepAmounts
}

/**
 * What a world, a level or a program says it wants: a variant's name, a number on the scale, or a table of its own
 * (`{ label, like: 'worn', amounts: { litter: 0 } }`: like Worn, with no litter).
 */
export type UpkeepChoice = string | number | { label?: string; like?: string | number; amounts?: Partial<Record<UpkeepEffect, number>> }
export interface UpkeepNow { id: string; label: string; level: number; amounts: UpkeepAmounts }

/** null where it says nothing that can be understood */
export function resolveUpkeep(c: unknown): UpkeepNow | null {
  if (typeof c === 'string') {
    const v = upkeepVariant(c)
    return v && { id: v.id, label: v.label, level: v.level, amounts: { ...v.amounts } }
  }
  if (typeof c === 'number') {
    if (!Number.isFinite(c)) return null
    const level = clamp01(c), v = UPKEEP.find((q) => Math.abs(q.level - level) < 1e-6)
    return { id: v?.id ?? 'own', label: v?.label ?? `${Math.round(level * 100)} %`, level, amounts: amountsAt(level) }
  }
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null
  const own = c as Exclude<UpkeepChoice, string | number>
  const from = resolveUpkeep(own.like ?? 'lived-in')
  if (!from) return null
  for (const e of EFFECTS) { const v = own.amounts?.[e]; if (typeof v === 'number' && Number.isFinite(v)) from.amounts[e] = clamp01(v) }
  return { ...from, id: 'own', label: typeof own.label === 'string' && own.label ? own.label : 'Its own' }
}

/** what a world opens with when neither it nor the player says anything */
export const UPKEEP_DEFAULT = 'lived-in'

/**
 * What was asked for last, by the world, a level, a program or the player, beside the one knob (tuning.ts UPKEEP)
 * that says how far along the scale it is. A table of somebody's own holds for as long as the knob is where that
 * table put it; move the knob and it is the scale's own mix again.
 */
export class UpkeepAsk {
  private asked: UpkeepNow = resolveUpkeep(UPKEEP_DEFAULT)!
  /** null, and nothing changes, where that means nothing */
  ask(c: unknown): UpkeepNow | null { const u = resolveUpkeep(c); if (u) this.asked = u; return u }
  at(level: number): UpkeepNow { return Math.abs(level - this.asked.level) < 0.006 ? this.asked : resolveUpkeep(Number.isFinite(level) ? level : 0)! }
}

/** what an effect comes to at a spot: the variant's amount, moved by the place. An effect that is off is off everywhere */
export const localAmount = (amount: number, place: number, spread: number): number => (amount <= 0 ? 0 : clamp01(amount + (place - 0.5) * spread * Math.min(1, amount * 3)))

// --- the place -------------------------------------------------------------------------------------------

/** what the map says of the land */
const USE: Record<string, number> = {
  industrial: 0.24, railway: 0.3, brownfield: 0.36, landfill: 0.36, construction: 0.3, quarry: 0.24, garages: 0.18, depot: 0.24,
  retail: 0.13, commercial: 0.06, farmyard: 0.14, farmland: 0.06, basin: 0.1, scrub: 0.12, military: -0.06,
  residential: 0, education: -0.05, school: -0.05, religious: -0.1, institutional: -0.08, civic_admin: -0.12, cemetery: -0.16,
  grass: 0, village_green: -0.14, recreation_ground: -0.05, park: -0.08, garden: -0.18, flowerbed: -0.2, golf_course: -0.3, pitch: -0.12,
}
/** how much goes by on it */
const BUSY: Record<string, number> = { motorway: 1, motorway_link: 0.95, trunk: 0.9, trunk_link: 0.85, primary: 0.75, primary_link: 0.7, secondary: 0.5, tertiary: 0.28, unclassified: 0.16, service: 0.14, residential: 0.05, living_street: 0 }

export interface PlaceFacts { /** the land use it lies in */ use?: string | null; /** the nearest carriageway's class, and metres to its edge */ road?: string | null; d?: number }
/** what the land and the road make of a spot, before whose lot it is: about 0.45 in a quiet street */
export function placeOf(f: PlaceFacts): number {
  const busy = f.road ? (BUSY[f.road] ?? 0.1) : 0, d = Math.max(0, f.d ?? Infinity)
  return clamp01(0.44 + (USE[f.use ?? ''] ?? 0.02) + 0.3 * busy * Math.exp(-d / 38))
}

const h32 = (a: number, b: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
/** smooth, 0 to 1 */
export function slowNoise(x: number, z: number, m: number): number {
  const u = x / m, v = z / m, i = Math.floor(u), j = Math.floor(v), f = (t: number) => t * t * (3 - 2 * t), a = f(u - i), b = f(v - j)
  return (h32(i, j) * (1 - a) + h32(i + 1, j) * a) * (1 - b) + (h32(i, j + 1) * (1 - a) + h32(i + 1, j + 1) * a) * b
}

export interface LotFacts { ring: [number, number][]; height_m?: number | null; tags?: Record<string, string> | null }
/**
 * How a building's own lot differs from what is round it, -0.5 to 0.5. Mostly it is who lives there, which is a
 * number out of a hat; an old building, a shed or a small one leans one way, a church, a school or a new one the other.
 */
export function lotOf(b: LotFacts): number {
  let x = 0, y = 0, twice = 0
  b.ring.forEach(([ax, ay], i) => { const [bx, by] = b.ring[(i + 1) % b.ring.length]; x += ax; y += ay; twice += ax * by - bx * ay })
  const t = b.tags ?? {}, area = Math.abs(twice) / 2
  let v = (h32(Math.round(x / b.ring.length), Math.round(y / b.ring.length)) - 0.5) * 0.86
  const year = Number(/\d{4}/.exec(t.start_date ?? t['building:start_date'] ?? '')?.[0])
  if (year > 1600) v += Math.max(-0.12, Math.min(0.14, (1985 - year) / 400))
  if (/^(industrial|warehouse|shed|barn|garages?|service|farm_auxiliary|hangar)$/.test(t.building ?? '')) v += 0.12
  if (/^(church|school|civic|government|public|hospital|university|hotel)$/.test(t.building ?? '') || t.amenity === 'place_of_worship') v -= 0.12
  if (t.building === 'house' || t.building === 'detached' || !t.building || t.building === 'yes') v += area > 260 ? -0.06 : area < 90 ? 0.07 : 0
  return Math.max(-0.5, Math.min(0.5, v))
}

const CELL = 32, REACH = 24
interface Lot { x0: number; z0: number; x1: number; z1: number; v: number }

/** whose lot a spot is on, and so how it is kept: the nearest building's, up to 24 m from its walls */
export class UpkeepField {
  private readonly cells = new Map<number, Lot[]>()
  private readonly seen = new WeakSet<object>()
  count = 0
  private static key(i: number, j: number) { return (i + 32768) * 65536 + j + 32768 }
  /** footprints in site metres (x east, y north); says whether any were new */
  add(list: readonly LotFacts[]): boolean {
    const had = this.count
    for (const b of list) {
      if (!b.ring || b.ring.length < 3 || this.seen.has(b)) continue
      this.seen.add(b)
      const l: Lot = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, v: lotOf(b) }
      for (const [x, y] of b.ring) { l.x0 = Math.min(l.x0, x); l.x1 = Math.max(l.x1, x); l.z0 = Math.min(l.z0, -y); l.z1 = Math.max(l.z1, -y) }
      if (!Number.isFinite(l.x0 + l.x1 + l.z0 + l.z1)) continue
      for (let i = Math.floor((l.x0 - REACH) / CELL); i <= Math.floor((l.x1 + REACH) / CELL); i++) for (let j = Math.floor((l.z0 - REACH) / CELL); j <= Math.floor((l.z1 + REACH) / CELL); j++) {
        const k = UpkeepField.key(i, j), at = this.cells.get(k)
        if (at) at.push(l)
        else this.cells.set(k, [l])
      }
      this.count++
    }
    return this.count > had
  }
  /** the lot's own share at world x, z: 0 where there is none */
  lotAt(x: number, z: number): number {
    const at = this.cells.get(UpkeepField.key(Math.floor(x / CELL), Math.floor(z / CELL)))
    if (!at) return 0
    let best = REACH * REACH, v = 0
    for (const l of at) {
      const dx = x < l.x0 ? l.x0 - x : x > l.x1 ? x - l.x1 : 0, dz = z < l.z0 ? l.z0 - z : z > l.z1 ? z - l.z1 : 0, d = dx * dx + dz * dz
      if (d < best) { best = d; v = l.v }
    }
    // it peters out at the end of its reach, and is sharp where it meets the neighbour's
    return v * Math.min(1, (REACH - Math.sqrt(best)) / 7)
  }
  /** `base` is `placeOf` */
  at(x: number, z: number, base: number): number { return clamp01(base + this.lotAt(x, z) + (slowNoise(x, z, 90) - 0.5) * 0.26 + (slowNoise(x + 500, z, 23) - 0.5) * 0.12) }
}
