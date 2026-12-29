// Driveways: from the street to the garage door.
//
// Rich, 2026-12-25: "if a house has no driveway defined, automatically generate one that goes from the
// road to the house's garage door(s) ... For houses with defined driveways they often end close to the
// house but not 100% - use the same algo to connect the baked driveway to the garage doors."
//
// So the garage and the driveway are ONE decision. A house looks at every wall that could take a door,
// and at both ends of it, and asks what it would cost to drive there: from the mapped driveway that ends
// beside it when there is one, else from the street. The cheapest way that touches no building wins, and
// that is where the door is hung (dressing.ts draws it, beds.ts plants round it).
//
// What comes out is a line like any the map brings, so everything that knows about driveways already
// knows about these: the kerb drops for them, the verge is graded to them, nothing grows on them. They
// must be planned before the street beside them is built (scene.ts, `settle`).
//
// Pure, in SITE metres: x east, y north. What a house is paved with comes from where it stands and the
// world's seed, so it is the same on every load.
import { frontWall, houseHash, normalOf, onWall, walls, type Footprint } from './dressing'

type P2 = [number, number]

/** What a driveway is laid in. The numbers are `aFlag` kinds (visuals/flags.ts). */
export const DRIVE = { asphalt: 10, concrete: 11, stamped: 12, pavers: 13, gravel: 14 } as const
export type DriveKind = (typeof DRIVE)[keyof typeof DRIVE]

/** A garage door: on which wall (an index into `walls(ring)`), how far along it, how wide. */
export interface Garage { wall: number; t: number; w: number }

export interface MadeDrive { pts: P2[]; /** half width at each point */ hw: number[]; kind: DriveKind; /** 0 … 1, the house's own */ tone: number; from: 'road' | 'drive' }

export interface HousePlan { garage: Garage | null; /** the point of the street the house looks at */ street: P2 | null; drive: MadeDrive | null }

export interface MappedDrive { service: string; width_m?: number; surface?: string | null; coords: [number, number, number][] }

const mix = (h: number, k: number) => {
  let v = Math.imul(h ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b)
  v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}

/** OSM's word for it when the mapper gave one; else the house's own choice */
export function driveKind(hash: number, seed: number, surface?: string | null): DriveKind {
  const s = surface ?? ''
  if (/paving|sett|brick|cobble/.test(s)) return DRIVE.pavers
  if (/concrete/.test(s)) return DRIVE.concrete
  if (/gravel|compacted|dirt|ground|unpaved|pebble/.test(s)) return DRIVE.gravel
  if (/asphalt/.test(s)) return DRIVE.asphalt
  const r = mix(hash ^ Math.imul(seed | 0, 0x2545f491), 11)
  return r < 0.5 ? DRIVE.asphalt : r < 0.8 ? DRIVE.concrete : r < 0.9 ? DRIVE.stamped : DRIVE.pavers
}

const inRing = (ring: P2[], x: number, y: number) => {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit
  }
  return hit
}
const toSegment = (x: number, y: number, a: P2, b: P2) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
  const u = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0
  return { d: Math.hypot(a[0] + u * dx - x, a[1] + u * dy - y), u }
}
/** distance to a building's walls, 0 inside it */
export function toRing(ring: P2[], x: number, y: number): number {
  if (inRing(ring, x, y)) return 0
  let best = Infinity
  for (let i = 0; i < ring.length; i++) best = Math.min(best, toSegment(x, y, ring[i], ring[(i + 1) % ring.length]).d)
  return best
}

const CELL = 40
/** things filed under every cell their box touches, grown by `pad` */
class Grid<T> {
  private readonly cells = new Map<string, T[]>()
  add(v: T, x0: number, y0: number, x1: number, y1: number) {
    for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(y0 / CELL); b <= Math.floor(y1 / CELL); b++) {
      const k = `${a},${b}`, at = this.cells.get(k)
      if (at) at.push(v)
      else this.cells.set(k, [v])
    }
  }
  near(x: number, y: number, r: number): Set<T> {
    const out = new Set<T>()
    for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++) for (let b = Math.floor((y - r) / CELL); b <= Math.floor((y + r) / CELL); b++) for (const v of this.cells.get(`${a},${b}`) ?? []) out.add(v)
    return out
  }
}

interface Line { d: MappedDrive; pts: P2[]; /** whose it is, once somebody asked: the building nearest its far end */ owner?: Footprint | null }

export interface Road { /** signed distance to the nearest carriageway's edge */ d: number; /** the way out of it, unit */ gx: number; gy: number }

/** how far a house looks for the end of a mapped driveway, and for a street */
const CLAIM_M = 26, STREET_M = 62
/** a car stands square to its door for this long */
const SQUARE_M = 5.5
const SINGLE = 2.75, DOUBLE = 4.9

export class Drives {
  private readonly houses = new Grid<Footprint>()
  private readonly lines = new Grid<Line>()
  private readonly byDrive = new Map<MappedDrive, Line>()
  private readonly road: (x: number, y: number) => Road
  private readonly seed: number
  constructor(road: (x: number, y: number) => Road, seed = 1) { this.road = road; this.seed = seed }

  addHouses(list: Footprint[]) {
    for (const b of list) if (b.ring?.length > 2) {
      const xs = b.ring.map((p) => p[0]), ys = b.ring.map((p) => p[1])
      this.houses.add(b, Math.min(...xs) - 3, Math.min(...ys) - 3, Math.max(...xs) + 3, Math.max(...ys) + 3)
    }
  }
  addMapped(list: MappedDrive[]) {
    for (const d of list) {
      if (d.service === 'parking_aisle' || (d.coords?.length ?? 0) < 2 || this.byDrive.has(d)) continue
      const line: Line = { d, pts: d.coords.map(([x, y]) => [x, y] as P2) }
      this.byDrive.set(d, line)
      for (let i = 1; i < line.pts.length; i++) {
        const [a, b] = [line.pts[i - 1], line.pts[i]]
        this.lines.add(line, Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))
      }
    }
  }

  /** the end of a mapped driveway that is not on a street, or null when both are (or it is a lane, not a drive) */
  private farEnd(l: Line): P2 | null {
    if (l.d.service !== 'driveway') return null
    const a = l.pts[0], b = l.pts[l.pts.length - 1], da = this.road(a[0], a[1]).d, db = this.road(b[0], b[1]).d
    const far = da > db ? a : b
    return Math.max(da, db) > 2 ? far : null
  }
  private ownerOf(l: Line): Footprint | null {
    if (l.owner !== undefined) return l.owner
    const e = this.farEnd(l)
    let best: Footprint | null = null, bd = CLAIM_M
    if (e) for (const b of this.houses.near(e[0], e[1], CLAIM_M)) {
      if ((b.area_m2 ?? 100) < 45) continue // a shed has no drive of its own
      const d = toRing(b.ring, e[0], e[1])
      if (d < bd) { bd = d; best = b }
    }
    return (l.owner = best)
  }

  /** what a mapped driveway is laid in: its house's choice, so the piece that joins it matches */
  kindOf(d: MappedDrive): { kind: DriveKind; tone: number } | null {
    const l = this.byDrive.get(d)
    if (!l || d.service !== 'driveway') return null
    const o = this.ownerOf(l), h = o ? houseHash(o.ring) : houseHash(l.pts)
    return { kind: driveKind(h, this.seed, d.surface), tone: mix(h, 12) }
  }

  plan(b: Footprint, isHouse: boolean): HousePlan {
    const ring = b.ring, w = walls(ring)
    let cx = 0, cy = 0
    for (const p of ring) { cx += p[0] / ring.length; cy += p[1] / ring.length }
    const at = this.road(cx, cy)
    const street: P2 | null = at.d < STREET_M ? [cx - at.gx * at.d, cy - at.gy * at.d] : null
    const none: HousePlan = { garage: null, street, drive: null }
    if (!isHouse || !w.length || (b.area_m2 ?? 100) < 60) return none
    const h = houseHash(ring)
    // the drives the map says are this house's, and the lanes that go by
    const mine: Line[] = [], lanes: Line[] = []
    for (const l of this.lines.near(cx, cy, CLAIM_M + Math.sqrt(b.area_m2 ?? 100))) {
      if (l.d.service === 'driveway') { if (this.ownerOf(l) === b) mine.push(l) } else lanes.push(l)
    }
    const front = frontWall(ring, street)
    if (front < 0 || (!street && !mine.length && !lanes.length)) return none
    // too narrow for a door and a garage both: a row house, a cottage
    const looks = w.map((x) => {
      const n = normalOf(x.yaw)
      if (!street) return x === w[front]
      const dx = street[0] - x.mid[0], dy = street[1] - x.mid[1]
      return x === w[front] || (dx * n[0] + dy * n[1]) / (Math.hypot(dx, dy) || 1) > 0.75
    })
    // the whole of a stepped front counts, along the wall that is the front
    const [fx, fy] = [(w[front].b[0] - w[front].a[0]) / w[front].len, (w[front].b[1] - w[front].a[1]) / w[front].len]
    let from = Infinity, to = -Infinity
    for (const [x, y] of ring) { const t = x * fx + y * fy; from = Math.min(from, t); to = Math.max(to, t) }
    if (to - from < 7.4 && !mine.length) return none

    interface Try { cost: number; g: Garage; from: 'road' | 'drive'; s: P2; sd: P2; shw: number; end: boolean; surface?: string | null }
    const tries: Try[] = []
    for (let i = 0; i < w.length; i++) {
      const wall = w[i], n = normalOf(wall.yaw)
      const wide = wall.len > (i === front ? 12.5 : 7) && mix(h, 13) < 0.62 ? DOUBLE : SINGLE
      if (wall.len < wide + 1.2) continue
      const lo = wide / 2 + 0.6, hi = wall.len - lo
      const ts = [lo, hi]
      // and wherever a mapped drive runs into this wall
      for (const l of mine) { const e = this.farEnd(l); if (e) ts.push(Math.max(lo, Math.min(hi, toSegment(e[0], e[1], wall.a, wall.b).u * wall.len))) }
      for (const t of ts) {
        // a front with no room left for the front door beside it
        if (i === front && Math.max(t - wide / 2, wall.len - t - wide / 2) < 1.6) continue
        const G = onWall(wall, t), A: P2 = [G[0] + n[0] * SQUARE_M, G[1] + n[1] * SQUARE_M]
        const g: Garage = { wall: i, t, w: wide }
        const aside = i === front ? 0 : looks[i] ? 0.5 : 5
        for (const l of mine.length ? mine : lanes) {
          const near = nearestOn(l.pts, A)
          if (near.d > CLAIM_M + 6) continue
          const to = near.d > 0.5 ? ((near.p[0] - A[0]) * n[0] + (near.p[1] - A[1]) * n[1]) / near.d : 1
          tries.push({ cost: near.d + 7 * (1 - to) + aside, g, from: 'drive', s: near.p, sd: near.dir, shw: Math.max(1.4, (l.d.width_m ?? 3.2) / 2), end: near.end, surface: l.d.surface })
        }
        if (mine.length) continue
        const e = this.road(A[0], A[1])
        if (e.d < STREET_M) tries.push({ cost: Math.max(0, e.d) + 9 * (1 + n[0] * e.gx + n[1] * e.gy) + aside * 1.6, g, from: 'road', s: [A[0] - e.gx * (e.d + 1.4), A[1] - e.gy * (e.d + 1.4)], sd: [e.gx, e.gy], shw: 1.6, end: true })
      }
    }
    tries.sort((a, c) => a.cost - c.cost)
    for (const t of tries.slice(0, 10)) {
      const drive = this.route(b, w[t.g.wall], t, driveKind(h, this.seed, t.from === 'drive' && mine.length ? t.surface : null), mix(h, 12))
      if (drive) return { garage: t.g, street, drive }
    }
    return none
  }

  private route(b: Footprint, wall: ReturnType<typeof walls>[number], t: { g: Garage; from: 'road' | 'drive'; s: P2; sd: P2; shw: number; end: boolean }, kind: DriveKind, tone: number): MadeDrive | null {
    const n = normalOf(wall.yaw), G = onWall(wall, t.g.t), door = t.g.w / 2 + 0.3
    const gap = (t.s[0] - G[0]) * n[0] + (t.s[1] - G[1]) * n[1], reach = Math.hypot(t.s[0] - G[0], t.s[1] - G[1])
    if (gap < 0.3) return null // behind the door
    // square to the door for a car's length, or for as much of one as there is
    const square = Math.min(SQUARE_M, gap * 0.55), A: P2 = [G[0] + n[0] * square, G[1] + n[1] * square]
    const D = Math.hypot(A[0] - t.s[0], A[1] - t.s[1])
    // off the side of a lane, the way out of it is toward the house
    let sd = t.sd
    if (t.from === 'drive' && !t.end) {
      const s = (A[0] - t.s[0]) * -sd[1] + (A[1] - t.s[1]) * sd[0] >= 0 ? 1 : -1
      sd = [-sd[1] * s, sd[0] * s]
    }
    // a drive that ends pointing away from the door is not driven on past its end
    const pull = 0.42 * D * Math.max(0.15, D > 0.1 ? 0.5 + 0.5 * (((A[0] - t.s[0]) * sd[0] + (A[1] - t.s[1]) * sd[1]) / D) : 1)
    const c1: P2 = [t.s[0] + sd[0] * pull, t.s[1] + sd[1] * pull], c2: P2 = [A[0] + n[0] * 0.42 * D, A[1] + n[1] * 0.42 * D]
    const pts: P2[] = []
    const steps = Math.max(2, Math.ceil((D * 1.1) / 1.5))
    for (let k = 0; k <= steps; k++) {
      const u = k / steps, v = 1 - u, a = v * v * v, c = 3 * v * v * u, d = 3 * v * u * u, e = u * u * u
      pts.push([a * t.s[0] + c * c1[0] + d * c2[0] + e * A[0], a * t.s[1] + c * c1[1] + d * c2[1] + e * A[1]])
    }
    const more = Math.max(1, Math.round(square / 1.5))
    for (let k = 1; k <= more; k++) pts.push([A[0] - (n[0] * square * k) / more, A[1] - (n[1] * square * k) / more])
    // under the door's own foot, so there is no crack of lawn along it
    pts[pts.length - 1] = [G[0] - n[0] * 0.05, G[1] - n[1] * 0.05]
    const run = [0]
    for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    const total = run[run.length - 1]
    if (total > 2.2 * reach + 8) return null
    // as wide as the door where the cars stand, narrowing to a lane on the way to the street when there is a way
    const lane = t.from === 'drive' ? t.shw : total > 15 ? t.shw : door
    const hw = pts.map((_, i) => {
      const back = total - run[i] - square, k = Math.max(0, Math.min(1, back / 7)), e = k * k * (3 - 2 * k)
      const mouth = t.from === 'road' ? 0.5 * Math.max(0, 1 - run[i] / 3) : 0
      return door + (lane - door) * e + mouth
    })
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)]
      const l = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1, sx = -(q[1] - o[1]) / l, sy = (q[0] - o[0]) / l
      const last = total - run[i] < 0.6
      for (const side of [-1, 0, 1]) {
        const x = p[0] + sx * side * hw[i] * 0.9, y = p[1] + sy * side * hw[i] * 0.9
        for (const o2 of this.houses.near(x, y, 1)) {
          if (o2 === b) { if (!last && inRing(b.ring, x, y)) return null }
          else if (inRing(o2.ring, x, y)) return null
        }
        // it may not run along the street, nor over another one
        if (t.from === 'road' && run[i] > 6 && this.road(x, y).d < 0.4) return null
      }
    }
    return { pts, hw, kind, tone, from: t.from }
  }
}

/** the nearest point of a line, the way it was heading there, and whether that is one of its ends */
export function nearestOn(pts: P2[], p: P2): { p: P2; d: number; dir: P2; end: boolean } {
  let best = { p: pts[0], d: Infinity, dir: [1, 0] as P2, end: true }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (l < 1e-6) continue
    const { d, u } = toSegment(p[0], p[1], a, b)
    if (d >= best.d) continue
    const start = i === 1 && u < 0.02, stop = i === pts.length - 1 && u > 0.98
    const f = start ? -1 : 1
    best = { p: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], d, dir: [(f * (b[0] - a[0])) / l, (f * (b[1] - a[1])) / l], end: start || stop }
  }
  return best
}
