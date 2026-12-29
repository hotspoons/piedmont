// WHAT STANDS IN A ROOM, by rule: from what the room is for, what the map says trades there, its shape,
// its doors and windows, and a number of the building's own. The same building is furnished the same way
// on every load, and nothing is written for any one of them.
//
// Three steps. `RULES` says what a room of a kind wants, in order of need. `Floor` finds each thing a
// place: against a wall or out in the room, clear of the doors, the windows and everything already there.
// `MAKE` (things.ts) turns each into boxes.
//
// Pure: no THREE, no DOM. Site metres; a thing's `yaw` is the way it faces, 0 north, growing to the east.
import type { P2 } from './doorplan'
import { DOORWAY, type PartKind } from './partitions'
import { LANDING, onStair } from './stairs'
import type { Interior, Room } from './rooms'
import type { ThingKind } from './things'

export interface Thing {
  what: ThingKind
  /** the middle of its back, on the floor */
  at: P2
  z: number
  yaw: number
  /** across its front, front to back, and how high */
  w: number
  d: number
  h: number
  /** its own number, for its colours and what is on it */
  seed: number
  /** it is walked round (or driven into); a rug or a picture is not */
  solid: boolean
}

/** What trades in a shop, as far as the furniture can tell: from the map's own tags. `plain` when nobody has said */
export type Trade = 'food' | 'clothes' | 'eat' | 'bar' | 'hair' | 'desk' | 'goods' | 'plain'

export function tradeOf(kinds: readonly string[]): Trade {
  for (const k of kinds) {
    if (/^(shop=(supermarket|convenience|grocery|greengrocer|bakery|deli|butcher|alcohol|wine|beverages|pet)|amenity=(pharmacy|fuel))/.test(k)) return 'food'
    if (/^shop=(clothes|shoes|boutique|fashion|jewelry|bag|sports|tailor|dry_cleaning|laundry)/.test(k)) return 'clothes'
    if (/^amenity=(restaurant|cafe|fast_food|ice_cream|food_court)|^shop=(coffee|tea)/.test(k)) return 'eat'
    if (/^amenity=(bar|pub|nightclub|biergarten)/.test(k)) return 'bar'
    if (/^shop=(hairdresser|beauty|massage|tattoo|cosmetics|nails)/.test(k)) return 'hair'
    if (/^(office=|amenity=(bank|clinic|dentist|doctors|post_office|veterinary|school|college|university|townhall|police|courthouse|library)|shop=(travel_agency|estate_agent|copyshop|mobile_phone|optician))/.test(k)) return 'desk'
    if (/^shop=/.test(k)) return 'goods'
  }
  return 'plain'
}

/** a number 0…1 out of another and a step: no state, so a new rule does not move what was there before it */
export const roll = (seed: number, k: number): number => { const s = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s) }

interface Spot { at: P2; yaw: number }
/** `z0..z1`: from how high to how high it stands or hangs */
interface Box2 { x: number; y: number; ax: number; ay: number; hw: number; hd: number; z0?: number; z1?: number }

const inRing = (r: readonly P2[], x: number, y: number): boolean => {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
  return hit
}
const boxAt = (s: Spot, w: number, d: number, pad = 0): Box2 => {
  const fx = Math.sin(s.yaw), fy = Math.cos(s.yaw)
  return { x: s.at[0] + (fx * d) / 2, y: s.at[1] + (fy * d) / 2, ax: fy, ay: -fx, hw: w / 2 + pad, hd: d / 2 + pad }
}
/** do two boxes on the floor overlap */
function meet(a: Box2, b: Box2): boolean {
  const dx = b.x - a.x, dy = b.y - a.y
  for (const q of [a, b]) for (const [ux, uy] of [[q.ax, q.ay], [-q.ay, q.ax]]) {
    const reach = (p: Box2) => p.hw * Math.abs(p.ax * ux + p.ay * uy) + p.hd * Math.abs(-p.ay * ux + p.ax * uy)
    if (Math.abs(dx * ux + dy * uy) >= reach(a) + reach(b) - 1e-6) return false
  }
  return true
}

interface Ask { w: number; d: number; h: number; /** kept clear in front of it, m */ front?: number; /** how much a place is worth, least first */ cost?: (at: P2) => number; solid?: boolean; /** hung this high */ up?: number }

/** One room's floor, and what is on it already. */
class Floor {
  readonly things: Thing[] = []
  readonly area: number
  readonly door: P2
  /** the way the room runs: along its longest wall */
  readonly along: number
  private readonly taken: Box2[] = []
  private readonly keep: Box2[] = []
  private readonly walls: { a: P2; ux: number; uy: number; len: number; /** into the room */ yaw: number }[] = []
  private readonly room: Room
  private readonly it: Interior
  private readonly k: number
  private readonly not: P2[][]
  private readonly seed: number
  private readonly most: number

  /** `part`: only this much of a room that is divided */
  constructor(it: Interior, k: number, seed: number, most: number, part?: P2[]) {
    this.it = it; this.k = k; this.seed = seed; this.most = most
    const r = (this.room = part ? { ...it.rooms[k], ring: part } : it.rooms[k])
    // the garage stands in a corner of the house's own outline
    this.not = [...r.holes, ...it.rooms.filter((q, i) => i !== k && q.level === r.level && q.ring.length === 4 && inRing(r.ring, (q.ring[0][0] + q.ring[2][0]) / 2, (q.ring[0][1] + q.ring[2][1]) / 2)).map((q) => q.ring)]
    let area = 0
    r.ring.forEach((a, i) => {
      const c = r.ring[(i + 1) % r.ring.length], len = Math.hypot(c[0] - a[0], c[1] - a[1])
      area += (a[0] * c[1] - a[1] * c[0]) / 2
      if (len > 0.5) this.walls.push({ a, ux: (c[0] - a[0]) / len, uy: (c[1] - a[1]) / len, len, yaw: Math.atan2(-(c[1] - a[1]), c[0] - a[0]) })
    })
    this.area = area
    this.along = this.walls.reduce((p, q) => (q.len > p.len ? q : p)).yaw
    const mine = it.doors.filter((d) => d.room === k)
    const flights = it.stairs.filter((s) => s.from === k || s.to === k), up = flights.find((s) => s.to === k)
    // the doorways in its thin walls, and room to walk through them on both sides
    const ways: P2[] = []
    for (const w of r.split?.walls ?? []) for (const t of w.doors) {
      const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / l, uy = (w.b[1] - w.a[1]) / l, at: P2 = [w.a[0] + ux * t, w.a[1] + uy * t]
      if ([-0.3, 0.3].some((o) => inRing(r.ring, at[0] - uy * o, at[1] + ux * o))) ways.push(at)
      const yaw = Math.atan2(-uy, ux)
      this.keep.push(boxAt({ at: [at[0] - Math.sin(yaw), at[1] - Math.cos(yaw)], yaw }, DOORWAY.w + 0.1, 2))
    }
    // and the open ends of a passage
    for (const p of r.split?.parts ?? []) if (p.kind === 'passage') p.ring.forEach((a, i) => {
      const c = p.ring[(i + 1) % p.ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]), yaw = Math.atan2(-(c[1] - a[1]), c[0] - a[0])
      if (l > 0.7 && l < 1.8) this.keep.push(boxAt({ at: [(a[0] + c[0]) / 2 - Math.sin(yaw) * 1.1, (a[1] + c[1]) / 2 - Math.cos(yaw) * 1.1], yaw }, l, 2.2))
    })
    // upstairs you come in at the head of the stairs, and into one of its rooms by its doorway
    const head = up && onStair(up, 0, up.run + 0.4)
    this.door = mine[0]?.at ?? (head && (!part || inRing(part, head[0], head[1])) ? head : ways[0] ?? r.ring[0])
    // the flight, the well, and the way round them
    for (const s of flights) this.keep.push(boxAt({ at: onStair(s, s.open * 0.4, -LANDING), yaw: s.yaw }, s.w + 0.8, s.run + 2 * LANDING))
    // the way between the garage and the house, on this side of it, and its steps
    for (const q of it.ways) if (q.from === k || q.to === k) this.keep.push(boxAt({ at: q.at, yaw: q.from === k ? q.yaw + Math.PI : q.yaw }, q.w + 0.2, 1.3 + q.steps.length * 0.3))
    // nobody puts a sofa in a doorway: the leaf swings there, and people have to get past it
    // and a garage is for the car first
    for (const d of mine) this.keep.push(d.kind === 'lift' ? boxAt({ at: d.at, yaw: d.yaw + Math.PI }, d.garage ? 2.4 : d.w + 0.5, 5.2) : boxAt({ at: d.at, yaw: d.yaw + Math.PI }, d.w + 0.5, 2))
  }

  from(p: P2): number { return Math.hypot(p[0] - this.door[0], p[1] - this.door[1]) }

  /** is there room for it here, with this much to walk in all round (`side`) and in front of it */
  private free(s: Spot, q: Ask, side: number): boolean {
    const b = boxAt(s, q.w, q.d)
    const inside = (x: number, y: number) => inRing(this.room.ring, x, y) && !this.not.some((n) => inRing(n, x, y))
    const nu = Math.ceil((b.hw * 2) / 0.6), nv = Math.ceil((b.hd * 2) / 0.6)
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      if (i && j && i < nu && j < nv) continue
      const u = (i / nu - 0.5) * 2 * (b.hw + side - 0.02), v = (j / nv - 0.5) * 2 * (b.hd - 0.02) + (side && j === nv ? side : 0) - (side && j === 0 ? side : 0)
      if (!inside(b.x + b.ax * u - b.ay * v, b.y + b.ay * u + b.ax * v)) return false
    }
    // a corner of the walls that sticks out into it, between the points asked about
    if (this.room.ring.some(([x, y]) => { const dx = x - b.x, dy = y - b.y; return Math.abs(dx * b.ax + dy * b.ay) < b.hw - 0.02 && Math.abs(dy * b.ax - dx * b.ay) < b.hd - 0.02 })) return false
    if (this.keep.some((t) => meet(b, t))) return false
    const wide = boxAt(s, q.w, q.d + (q.front ?? 0), side || 0.03), z0 = q.up ?? 0
    // a picture hangs over a chest and not behind a bookcase
    return !this.taken.some((t) => (z0 ? t.z1! > z0 - 0.05 : t.z0! < q.h) && meet(wide, t))
  }

  /** can somebody come in at the door and get about, past all of it? */
  roomy(): boolean {
    const G = 0.15, R = 0.28, ring = this.room.ring, xs = ring.map((v) => v[0]), ys = ring.map((v) => v[1]), x0 = Math.min(...xs), y0 = Math.min(...ys)
    const nx = Math.ceil((Math.max(...xs) - x0) / G), ny = Math.ceil((Math.max(...ys) - y0) / G), free = new Uint8Array(nx * ny), line: number[] = []
    const solid = this.taken.filter((_, i) => this.things[i].solid)
    let all = 0
    for (let c = 0; c < free.length; c++) {
      const x = x0 + ((c % nx) + 0.5) * G, y = y0 + (Math.floor(c / nx) + 0.5) * G
      if (!inRing(ring, x, y) || ring.some((a, i) => { const b = ring[(i + 1) % ring.length], ux = b[0] - a[0], uy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / (ux * ux + uy * uy || 1))); return Math.hypot(x - a[0] - ux * t, y - a[1] - uy * t) < R })) continue
      all++
      if (solid.some((b) => { const dx = x - b.x, dy = y - b.y; return Math.hypot(Math.max(0, Math.abs(dx * b.ax + dy * b.ay) - b.hw), Math.max(0, Math.abs(dy * b.ax - dx * b.ay) - b.hd)) < R })) continue
      free[c] = 1
      if (Math.hypot(x - this.door[0], y - this.door[1]) < 0.7) { free[c] = 2; line.push(c) }
    }
    for (let k = 0; k < line.length; k++) { const c = line[k], i = c % nx; for (const [d, ok] of [[-1, i > 0], [1, i < nx - 1], [-nx, true], [nx, true]] as const) if (ok && free[c + d] === 1) { free[c + d] = 2; line.push(c + d) } }
    return line.length > Math.min(all * 0.5, 1.6 / (G * G))
  }

  put(what: ThingKind, s: Spot, q: Ask): Thing | null {
    if (this.things.length >= this.most) return null
    const t: Thing = { what, at: s.at, z: this.room.floor + (q.up ?? 0), yaw: s.yaw, w: q.w, d: q.d, h: q.h, seed: roll(this.seed, this.things.length + 17), solid: q.solid ?? true }
    this.things.push(t)
    this.taken.push({ ...boxAt(s, q.w, q.d), z0: q.up ?? 0, z1: (q.up ?? 0) + q.h })
    return t
  }

  /** just there, if there is room */
  here(what: ThingKind, s: Spot, q: Ask): Thing | null { return this.free(s, q, 0) ? this.put(what, s, q) : null }

  /** back to a wall: the best place on any of them */
  wall(what: ThingKind, q: Ask): Thing | null {
    let best: Spot | null = null, least = Infinity
    for (const w of this.walls) {
      if (w.len < q.w + 0.1) continue
      const n = Math.max(1, Math.min(40, Math.floor((w.len - q.w - 0.08) / 0.3)))
      for (let i = 0; i <= n; i++) {
        const t = q.w / 2 + 0.04 + ((w.len - q.w - 0.08) * i) / n
        const fx = Math.sin(w.yaw), fy = Math.cos(w.yaw)
        const at: P2 = [w.a[0] + w.ux * t + fx * 0.03, w.a[1] + w.uy * t + fy * 0.03]
        const c = (q.cost?.(at) ?? 0) + roll(this.seed, this.things.length * 97 + w.a[0] + t) * 1.5
        if (c >= least || this.window(at, w, q) || !this.free({ at, yaw: w.yaw }, q, 0)) continue
        least = c
        best = { at, yaw: w.yaw }
      }
    }
    return best && this.put(what, best, q)
  }

  /** does a window look out from behind it */
  private window(at: P2, w: { ux: number; uy: number; yaw: number }, q: Ask): boolean {
    const lo = this.room.floor + (q.up ?? 0), hi = lo + q.h
    return this.it.windows.some((v) => {
      if (v.room !== this.k || v.z > hi - 0.05 || v.z + v.h < lo) return false
      const dx = v.at[0] - at[0], dy = v.at[1] - at[1]
      return Math.abs(dx * Math.sin(w.yaw) + dy * Math.cos(w.yaw)) < 0.7 && Math.abs(dx * w.ux + dy * w.uy) < (v.w + q.w) / 2 + 0.05
    })
  }

  /** out in the room, square to it, with room to walk round */
  open(what: ThingKind, q: Ask, side = 0.75): Thing | null {
    const s = this.spots(1.1).map((at, i) => ({ at, c: (q.cost?.(at) ?? 0) + roll(this.seed, i + this.things.length * 31) * 2 })).sort((a, b) => a.c - b.c)
    const turn = roll(this.seed, this.things.length + 5) < 0.5 ? 0 : Math.PI / 2
    for (const { at } of s) for (const yaw of [this.along + turn, this.along + turn + Math.PI / 2]) {
      const spot = { at: [at[0] - (Math.sin(yaw) * q.d) / 2, at[1] - (Math.cos(yaw) * q.d) / 2] as P2, yaw }
      if (this.free(spot, q, side)) return this.put(what, spot, q)
    }
    return null
  }

  /** the floor in rows, the nearest to the door first: aisles of shelves, tables, desks. `gap` across and along */
  rows(what: ThingKind, q: Ask, gap: [number, number], most: number, side = 0.9): number {
    const c = Math.cos(this.along), s = Math.sin(this.along)
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const [x, y] of this.room.ring) { const u = x * c - y * s, v = x * s + y * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v) }
    const du = q.w + gap[0], dv = q.d + gap[1], spots: { s: Spot; d: number }[] = []
    if (((u1 - u0) / du) * ((v1 - v0) / dv) > 6000) return 0
    for (let u = u0 + side + q.w / 2 + 0.1; u + q.w / 2 < u1; u += du) for (let v = v0 + side + 0.1; v + q.d < v1; v += dv) {
      const at: P2 = [u * c + v * s, -u * s + v * c]
      spots.push({ s: { at, yaw: this.along }, d: this.from(at) })
    }
    let n = 0
    // a run of shelves stands end to end, so it is the walls and the doors it has to keep clear of
    for (const t of spots.sort((a, b) => a.d - b.d)) if (n < most && this.free(t.s, q, Math.min(side, gap[0] > 0.3 ? side : 0.02)) && this.put(what, t.s, q)) n++
    return n
  }

  private spots(step: number): P2[] {
    const r = this.room.ring, xs = r.map((p) => p[0]), ys = r.map((p) => p[1]), out: P2[] = []
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const s = Math.max(step, Math.sqrt(((x1 - x0) * (y1 - y0)) / 400))
    for (let x = x0 + s / 2; x < x1; x += s) for (let y = y0 + s / 2; y < y1; y += s) if (inRing(r, x, y)) out.push([x, y])
    return out
  }
}

// ---- what each kind of room wants ------------------------------------------------------------------

const SHELF: Ask = { w: 1.2, d: 0.42, h: 1.9, front: 0.8 }
const near = (f: Floor, m: number) => (p: P2) => Math.abs(f.from(p) - m)
const away = (f: Floor) => (p: P2) => -f.from(p) * 0.6

/** somewhere to sit: a sofa on a rug, a low table, and a telly it looks at */
function sitting(f: Floor, size: number, cost: (p: P2) => number): Thing | null {
  const sofa = f.wall('sofa', { w: 1.9 + 0.3 * Math.round(size), d: 0.92, h: 0.82, front: 1.7, cost })
  if (!sofa) return null
  const fx = Math.sin(sofa.yaw), fy = Math.cos(sofa.yaw), out = (v: number): Spot => ({ at: [sofa.at[0] + fx * v, sofa.at[1] + fy * v], yaw: sofa.yaw })
  // (the garage may stand there, behind its wall)
  if (f.here('lowtable', out(1.35), { w: 1.05, d: 0.55, h: 0.42 })) f.put('rug', out(0.7), { w: sofa.w + 0.5, d: 1.7, h: 0.012, solid: false })
  // it is looked at from the sofa
  f.wall('telly', { w: 1.4, d: 0.4, h: 1.15, front: 0.6, cost: (p) => { const dx = p[0] - sofa.at[0], dy = p[1] - sofa.at[1], v = dx * fx + dy * fy; return Math.abs(-dx * fy + dy * fx) * 1.5 + (v < 2 ? 20 : v * 0.3) } })
  return sofa
}

function home(f: Floor, r: (k: number) => number, single: boolean): void {
  if (f.area < 7) { f.wall('chest', { w: 0.9, d: 0.45, h: 0.8 }); return }
  const kitchen = f.wall('kitchen', { w: Math.min(3.6, Math.max(1.8, Math.sqrt(f.area) * 0.45)), d: 0.64, h: 0.92, front: 0.9, cost: away(f) })
  if (kitchen) f.wall('fridge', { w: 0.8, d: 0.7, h: 1.8, front: 0.7, cost: (p) => 3 * Math.hypot(p[0] - kitchen.at[0], p[1] - kitchen.at[1]) })
  sitting(f, r(1), near(f, 4))
  const by = kitchen?.at
  f.open('dining', { w: 1.5, d: 0.9, h: 0.75, cost: by ? (p) => Math.abs(Math.hypot(p[0] - by[0], p[1] - by[1]) - 2.4) : away(f) }, 0.95)
  if (single && f.area > 45) {
    const bed = f.wall('bed', { w: 1.6, d: 2.05, h: 0.95, front: 0.6, cost: away(f) })
    if (bed) f.wall('wardrobe', { w: 1.2, d: 0.6, h: 2.0, front: 0.8, cost: (p) => 2 * Math.hypot(p[0] - bed.at[0], p[1] - bed.at[1]) })
  }
  f.wall('bookcase', { w: 0.95, d: 0.32, h: 1.95, front: 0.7 })
  f.wall('chest', { w: 1.1, d: 0.45, h: 0.8, front: 0.6, cost: near(f, 1.5) })
  if (f.area > 40) f.open('armchair', { w: 0.85, d: 0.85, h: 0.85 }, 0.6)
  f.wall('plant', { w: 0.45, d: 0.45, h: 1.3 })
  if (r(2) < 0.6) f.wall('floorlamp', { w: 0.38, d: 0.38, h: 1.6 })
  for (let i = 0; i < 2 + Math.floor(r(3) * 3); i++) f.wall('picture', { w: 0.5 + r(4 + i) * 0.5, d: 0.03, h: 0.5, up: 1.35, solid: false })
  // the ground floor of a big house is one room here, so what would be its other rooms stands about in it,
  // each group as far as it can be from what is there already
  for (let i = 0, more = Math.min(6, Math.floor((f.area - 60) / 32)); i < more; i++) {
    const v = r(20 + i), has = f.things.filter((t) => t.solid).map((t) => t.at), cost = (p: P2) => -1.2 * Math.min(8, ...has.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))
    if (i % 3 === 0) sitting(f, v, cost)
    else if (i % 3 === 1) f.open('dining', { w: 1.8, d: 1, h: 0.75, cost }, 0.95)
    else f.open('armchair', { w: 0.85, d: 0.85, h: 0.85, cost }, 0.6)
    f.wall(v < 0.5 ? 'bookcase' : 'chest', v < 0.5 ? { w: 0.95, d: 0.32, h: 1.95, front: 0.7, cost } : { w: 1.1, d: 0.45, h: 0.8, front: 0.6, cost })
    f.wall(v < 0.3 || v > 0.8 ? 'plant' : 'floorlamp', { w: 0.42, d: 0.42, h: 1.5, cost })
    f.wall('picture', { w: 0.6 + v * 0.5, d: 0.03, h: 0.5, up: 1.35, cost, solid: false })
  }
}

function garage(f: Floor, r: (k: number) => number): void {
  // what is left beside a car is not much: thin things down the sides, the rest at the back
  f.wall('shelving', { w: 1.2, d: 0.36, h: 1.8, cost: away(f) })
  if (r(1) < 0.6) f.wall('bench', { w: 1.5, d: 0.5, h: 0.92, cost: away(f) })
  f.wall('bin', { w: 0.55, d: 0.55, h: 1.0, cost: near(f, 0.5) })
  f.wall('bin', { w: 0.55, d: 0.55, h: 1.0, cost: near(f, 0.5) })
  f.wall('boxes', { w: 0.6, d: 0.45, h: 0.9, cost: away(f) })
}

function hall(f: Floor): void {
  if (f.area < 90) {
    f.wall('bench', { w: Math.min(1.8, Math.sqrt(f.area) * 0.5), d: 0.55, h: 0.92, cost: away(f) })
    for (let i = 0; i < 2; i++) f.wall('shelving', { w: 1.2, d: 0.42, h: 1.8, front: 0.6, cost: away(f) })
    f.wall('boxes', { w: 0.7, d: 0.6, h: 1.0 })
    return
  }
  // a warehouse: racks, back to back, and lanes a truck can be loaded from
  f.rows('rack', { w: 2.7, d: 1.1, h: 3.4 }, [0, 3.2], 48, 2.6)
  for (let i = 0; i < 5; i++) f.open('pallet', { w: 1.2, d: 1.0, h: 1.2, cost: near(f, 6) }, 1.2)
}

const TILL: Ask = { w: 2.2, d: 0.65, h: 1.0, front: 1.1 }

function shop(f: Floor, trade: Trade, r: (k: number) => number): void {
  const big = f.area > 160, till = (w = TILL.w) => f.open('counter', { ...TILL, w, cost: near(f, 3.5) }, 0.8) ?? f.wall('counter', { ...TILL, w: 1.4 })
  const along = (what: ThingKind, q: Ask, n: number) => { for (let i = 0; i < n; i++) if (!f.wall(what, q)) break }
  if (f.area < 9) { f.wall('counter', { w: 1.2, d: 0.55, h: 1.0 }); return }
  switch (trade) {
    case 'food':
      till()
      along('cooler', { w: 1.5, d: 0.75, h: 2.0, front: 1, cost: away(f) }, big ? 8 : 3)
      f.rows('gondola', { w: 1.25, d: 0.9, h: 1.55 }, [0, 1.6], big ? 70 : 16, 1.5)
      along('shelfwall', SHELF, big ? 8 : 5)
      return
    case 'clothes':
      till(1.6)
      along('rail', { w: 1.5, d: 0.55, h: 1.7, front: 0.8 }, big ? 10 : 5)
      f.rows('railround', { w: 1.2, d: 1.2, h: 1.35 }, [1.5, 1.5], big ? 24 : 6, 1.2)
      return
    case 'eat':
      f.wall('barcounter', { w: Math.min(4, Math.sqrt(f.area) * 0.5), d: 1.9, h: 1.05, front: 0.8, cost: away(f) })
      f.rows('tableset', { w: 1.5, d: 1.9, h: 0.75 }, [0.8, 0.8], big ? 40 : 14, 0.55)
      return
    case 'bar':
      f.wall('barcounter', { w: Math.min(6, Math.sqrt(f.area) * 0.65), d: 1.9, h: 1.05, front: 1, cost: away(f) })
      f.rows('tableset', { w: 1.5, d: 1.9, h: 0.75 }, [1.6, 1.2], big ? 16 : 6, 0.7)
      return
    case 'hair':
      till(1.4)
      along('mirrorchair', { w: 1.25, d: 1.5, h: 1.95, front: 0.7 }, big ? 10 : 6)
      along('seat', { w: 0.6, d: 0.6, h: 0.85, cost: near(f, 2.5) }, 3)
      return
    case 'desk':
      office(f, r)
      return
    case 'goods':
      till()
      along('shelfwall', SHELF, big ? 12 : 6)
      f.rows('gondola', { w: 1.25, d: 0.9, h: 1.35 }, [0, 1.8], big ? 40 : 9, 1.6)
      return
    default:
      // nobody has said who trades here, so nothing says it: a counter and some empty shelves
      till(1.6)
      if (!f.wall('shelving', SHELF)) f.rows('shelving', { w: 1.2, d: 0.42, h: 1.5 }, [0, 2.4], big ? 12 : 4, 1.4)
      else along('shelving', SHELF, big ? 7 : 2)
  }
}

function office(f: Floor, r: (k: number) => number): void {
  f.open('counter', { w: 2.4, d: 0.8, h: 1.1, front: 1, cost: near(f, 4.5) }, 0.9)
  for (let i = 0; i < (f.area > 60 ? 4 : 2); i++) f.wall('seat', { w: 0.65, d: 0.65, h: 0.8, cost: near(f, 3) })
  f.wall('plant', { w: 0.5, d: 0.5, h: 1.5, cost: near(f, 2) })
  if (f.area > 50) f.rows('desk', { w: 1.5, d: 1.45, h: 1.15 }, [0.9, 1.0], Math.min(40, Math.floor(f.area / 14)), 0.8)
  for (let i = 0; i < 3; i++) f.wall('cabinet', { w: 0.9, d: 0.45, h: 1.3, front: 0.7, cost: away(f) })
  f.wall('plant', { w: 0.5, d: 0.5, h: 1.5 })
  for (let i = 0; i < 1 + Math.floor(r(6) * 3); i++) f.wall('picture', { w: 1.1, d: 0.03, h: 0.7, up: 1.3, solid: false })
}

/** over a home's ground floor: beds, each with what goes with it, as far apart as the floor lets them be */
function upstairs(f: Floor, r: (k: number) => number): void {
  const beds: P2[] = [], apart = (p: P2) => -1.3 * Math.min(7, f.from(p), ...beds.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))
  for (let i = 0, n = Math.max(1, Math.min(4, Math.round(f.area / 28))); i < n; i++) {
    const wide = i ? (r(10 + i) < 0.5 ? 1.0 : 1.4) : 1.7
    const bed = f.wall('bed', { w: wide, d: 2.05, h: 0.95, front: 0.6, cost: apart })
    if (!bed) break
    beds.push(bed.at)
    const by = (p: P2) => 2 * Math.hypot(p[0] - bed.at[0], p[1] - bed.at[1])
    f.wall('wardrobe', { w: i ? 1.0 : 1.5, d: 0.6, h: 1.95, front: 0.7, cost: by })
    f.wall(r(30 + i) < 0.5 ? 'chest' : 'bookcase', r(30 + i) < 0.5 ? { w: 1.0, d: 0.45, h: 0.8, front: 0.6, cost: by } : { w: 0.95, d: 0.32, h: 1.8, front: 0.6, cost: by })
    f.wall('picture', { w: 0.6, d: 0.03, h: 0.45, up: 1.35, cost: by, solid: false })
  }
  if (f.area > 50) f.open('armchair', { w: 0.85, d: 0.85, h: 0.85 }, 0.6)
  if (r(3) < 0.6) f.wall('floorlamp', { w: 0.38, d: 0.38, h: 1.6 })
}

/** one part of a storey that is divided; `n`: how many bedrooms came before it; `tight`: the usual bed left no room to walk */
function partOf(f: Floor, kind: PartKind, n: number, tight: boolean, r: (k: number) => number): void {
  const beside = (t: Thing) => (p: P2) => 2 * Math.hypot(p[0] - t.at[0], p[1] - t.at[1])
  if (kind === 'bath') {
    f.wall('bath', { w: 1.65, d: 0.72, h: 0.56, cost: away(f) })
    f.wall('toilet', { w: 0.38, d: 0.68, h: 0.8, front: 0.4 })
    f.wall('washstand', { w: 0.75, d: 0.46, h: 1.85, front: 0.5, cost: near(f, 0.8) })
    return
  }
  if (kind === 'passage') { f.wall('picture', { w: 0.6, d: 0.03, h: 0.45, up: 1.35, solid: false }); return }
  if (kind === 'landing') {
    f.wall('chest', { w: 0.9, d: 0.35, h: 0.8, front: 0.7 })
    f.wall('plant', { w: 0.4, d: 0.4, h: 1.2 })
    for (let i = 0; i < 2; i++) f.wall('picture', { w: 0.5 + r(4 + i) * 0.4, d: 0.03, h: 0.45, up: 1.35, solid: false })
    return
  }
  if (f.area < 6) { f.wall('chest', { w: 0.9, d: 0.45, h: 0.8, front: 0.6, cost: away(f) }); return }
  // the best room has the big bed; a small one has a desk where somebody does their homework
  const q = (w: number): Ask => ({ w, d: 2.05, h: 0.95, front: 0.6, cost: away(f) })
  const bed = (tight ? f.wall('bed', q(0.9)) : null) ?? (n === 0 && f.area > 11 ? f.wall('bed', q(1.7)) : null) ?? (r(1) < 0.4 ? f.wall('bed', q(1.4)) : null) ?? f.wall('bed', q(1.0))
  if (!bed) { f.wall('bookcase', { w: 0.95, d: 0.32, h: 1.8, front: 0.6 }); f.wall('armchair', { w: 0.85, d: 0.85, h: 0.85 }); return }
  // a bed and somewhere to walk is all there is room for
  if (f.area < 9) { f.wall('picture', { w: 0.6, d: 0.03, h: 0.45, up: 1.35, solid: false }); return }
  f.wall('wardrobe', { w: f.area > 14 ? 1.5 : 1.0, d: 0.6, h: 1.95, front: 0.7 })
  f.wall('chest', { w: 1.0, d: 0.45, h: 0.8, front: 0.6, cost: beside(bed) })
  if (f.area > 9 && r(2) < 0.7) f.wall('bookcase', { w: 0.95, d: 0.32, h: 1.8, front: 0.6 })
  if (f.area > 16) f.wall('armchair', { w: 0.85, d: 0.85, h: 0.85 })
  if (f.area > 12) f.here('rug', { at: [bed.at[0] + Math.sin(bed.yaw) * 2.15, bed.at[1] + Math.cos(bed.yaw) * 2.15], yaw: bed.yaw }, { w: 1.6, d: 0.9, h: 0.012, solid: false })
  if (r(3) < 0.6) f.wall('floorlamp', { w: 0.38, d: 0.38, h: 1.6, cost: beside(bed) })
  for (let i = 0; i < 2; i++) f.wall('picture', { w: 0.45 + r(5 + i) * 0.4, d: 0.03, h: 0.45, up: 1.35, solid: false })
}

/** Everything in a building's rooms. `kinds`: what the map says is in it, as `shop=bakery`. `most` to the ground floor, 60 to each over it, 24 to each part of one that is divided. */
export function furnish(it: Interior, seed: number, o: { kinds?: readonly string[]; storeys?: number; most?: number } = {}): Thing[] {
  const out: Thing[] = []
  for (const [k, room] of it.rooms.entries()) {
    const s = roll(seed, k + 1) * 1000
    if (room.split) {
      // the biggest bedroom first: it is the one with the big bed
      const size = (g: P2[]) => Math.abs(g.reduce((sum, a, i) => { const c = g[(i + 1) % g.length]; return sum + a[0] * c[1] - c[0] * a[1] }, 0))
      let beds = 0
      for (const [i, p] of [...room.split.parts].sort((a, c) => size(c.ring) - size(a.ring)).entries()) {
        const n = p.kind === 'bedroom' ? beds++ : 0
        // with less in it until there is room to walk: what was asked for first stays longest
        for (const most of [24, 4, 2, 1, 0]) {
          const f = new Floor(it, k, s + i * 13.7, most, p.ring)
          partOf(f, p.kind, n, most < 3, (q) => roll(s + i * 13.7, q))
          if (most && !f.roomy()) continue
          out.push(...f.things)
          break
        }
      }
      continue
    }
    const f = new Floor(it, k, s, room.level ? 60 : (o.most ?? 150) - out.length), r = (n: number) => roll(s, n)
    if (room.use === 'home') home(f, r, room.level > 0 || ((o.storeys ?? 1) < 2 && !it.stairs.length))
    else if (room.use === 'upstairs') upstairs(f, r)
    else if (room.use === 'office') office(f, r)
    else if (room.use === 'garage') garage(f, r)
    else if (room.use === 'hall') hall(f)
    else if (room.use === 'shop') shop(f, tradeOf(o.kinds ?? []), r)
    else {
      // a ground floor under offices or flats: whoever trades there, and otherwise a lobby
      const t = tradeOf(o.kinds ?? [])
      if (t === 'plain' || t === 'desk') office(f, r)
      else shop(f, t, r)
    }
    out.push(...f.things)
  }
  return out
}
