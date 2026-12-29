// The way there by road: over the same junctions, turns and one-way streets the traffic drives by
// (traffic/network.ts), so what the map says can be driven.
//
// Pure: no DOM. Runs in the map's worker, over the roads of the cells it has.
import { branchTwoWay, branchWidthLanes } from '../../world/farroads'
import { type Arm, type Dir, limitFor, type NetJunction, type NetRoad, Network } from '../traffic/network'
import { type MapRoad, roadLift } from './mapcells'

export interface RouteTurn { /** metres from the start of the route */ at: number; turn: 'L' | 'R'; /** the street it leads into */ road: string }
export interface Route {
  /** x, y, how high the drawing of the road stands there */
  pts: [number, number, number][]
  /** metres along the route at each point */
  s: number[]
  length: number
  turns: RouteTurn[]
  /** metres in a straight line from its end to where the player asked to go */
  short: number
}

interface Line extends NetRoad { x: Float64Array; y: Float64Array; cum: Float64Array; name: string; lifts: [number, number][] | null; box: [number, number, number, number]; /** the height of its nearest point, metres */ z: (x: number, y: number) => number }

function lineOfRoad(r: MapRoad, index: number): Line {
  const n = r.coords.length, x = new Float64Array(n), y = new Float64Array(n), cum = new Float64Array(n), box: Line['box'] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n; i++) {
    x[i] = r.coords[i][0]; y[i] = r.coords[i][1]
    if (i) cum[i] = cum[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1])
    box[0] = Math.min(box[0], x[i]); box[1] = Math.min(box[1], y[i]); box[2] = Math.max(box[2], x[i]); box[3] = Math.max(box[3], y[i])
  }
  // the bake counts metres along its own line, which a smoothed one falls a little short of
  const len = r.length_m && Math.abs(r.length_m / cum[n - 1] - 1) < 0.05 ? r.length_m : cum[n - 1], k = cum[n - 1] / len
  const seg = (s: number): number => { let a = 1, b = n - 1; while (a < b) { const m = (a + b) >> 1; if (cum[m] < s * k) a = m + 1; else b = m } return a }
  return {
    id: r.id ?? `#${index}`, index, length_m: len, lanes: branchWidthLanes(r), twoWay: branchTwoWay(r), limit_ms: limitFor(r.highway ?? null),
    x, y, cum, name: (r.name && r.name !== '«unnamed»' ? r.name : null) ?? r.ref ?? '', lifts: r.elev_s?.length ? r.elev_s : null, box,
    z: (px, py) => { let b = 0, best = Infinity; for (let i = 0; i < n; i++) { const d = Math.hypot(x[i] - px, y[i] - py); if (d < best) { best = d; b = i } } return r.coords[b][2] ?? 0 },
    at: (s) => { const i = seg(s), d = cum[i] - cum[i - 1] || 1, t = Math.max(0, Math.min(1, (s * k - cum[i - 1]) / d)); return { x: x[i - 1] + (x[i] - x[i - 1]) * t, y: y[i - 1] + (y[i] - y[i - 1]) * t } },
    dir: (s) => { const i = seg(s); return { x: x[i] - x[i - 1], y: y[i] - y[i - 1] } },
  }
}

/** is this a place at all? What a game hands in may be anything, and one NaN stops the map, the car and the sound */
export const isPlace = (at: unknown): at is { x: number; y: number } => !!at && Number.isFinite((at as { x: number }).x) && Number.isFinite((at as { y: number }).y)

/** where to put somebody down who asked for (x, y): on the nearest road, the right way along it. No road near: null */
export interface Landing { x: number; y: number; /** radians counter-clockwise from east */ heading: number }
/** m: further than this from any road the place itself is meant */
const LAND_REACH = 120
/** m a bridge has to be nearer than the street beside it: what is asked for on a map is mostly the ground */
const LAND_BRIDGE = 25
export function landing(roads: MapRoad[], x: number, y: number, reach = LAND_REACH): Landing | null {
  let best: Landing | null = null, least = reach
  for (const r of roads) {
    let s = 0
    for (let i = 1; i < (r.coords?.length ?? 0); i++) {
      const [ax, ay] = r.coords[i - 1], dx = r.coords[i][0] - ax, dy = r.coords[i][1] - ay, L = Math.hypot(dx, dy)
      if (!L) continue
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (L * L))), px = ax + dx * t, py = ay + dy * t
      const d = Math.hypot(px - x, py - y) + (r.elev_s?.length && roadLift(r.elev_s, s + L * t) > 0 ? LAND_BRIDGE : 0)
      s += L
      if (d >= least) continue
      least = d
      // in the right-hand lane; a one-way street has its middle for that
      const side = branchTwoWay(r) ? 1.7 : 0
      best = { x: px + (dy / L) * side, y: py - (dx / L) * side, heading: Math.atan2(dy, dx) }
    }
  }
  return best
}

/** the nearest place on any road: which, how far along as drawn, how far off */
export interface OnRoad { road: number; s: number; d: number }

export class RoadMap {
  readonly net: Network
  private readonly lines: Line[]

  constructor(roads: MapRoad[], junctions: NetJunction[]) {
    this.lines = roads.filter((r) => (r.coords?.length ?? 0) > 1).map(lineOfRoad)
    this.net = new Network(this.lines, this.joined(junctions))
  }

  /**
   * The bake's junctions, made whole. They list the ways IN: a one-way street has no arm it leaves by, and a
   * street that only sets out from a junction is not in it at all. And where a road ends on another and no
   * junction was written (most slip roads do), it joins it there, told apart from a road that ends under a
   * bridge by their heights.
   */
  private joined(bake: NetJunction[]): NetJunction[] {
    type A = NetJunction['approaches'][number]
    const all = bake.map((j) => ({ ...j, approaches: [...j.approaches] })), byId = new Map(this.lines.map((l) => [l.id, l])), at = new Map<string, NetJunction[]>()
    const note = (road: string, j: NetJunction) => { const l = at.get(road); if (l) l.push(j); else at.set(road, [j]) }
    const arm = (r: Line, s: number, sgn: number, back = 4): A => {
      const p = r.at(s), d = r.dir(s), k = (back * sgn) / (Math.hypot(d.x, d.y) || 1)
      return { road: r.id, s, sgn, stop: false, superior: true, stop_x: p.x - d.x * k, stop_y: p.y - d.y * k }
    }
    for (const j of all) {
      for (const a of [...j.approaches]) {
        const r = byId.get(a.road)
        if (r && !r.twoWay && a.sgn > 0 && a.s < r.length_m - 20 && !j.approaches.some((b) => b.road === a.road && b.sgn < 0)) j.approaches.push(arm(r, a.s, -1, 8))
      }
      for (const id of new Set(j.approaches.map((a) => a.road))) note(id, j)
    }
    for (const l of this.lines) for (const end of [0, 1]) {
      const i = end ? l.x.length - 1 : 0, x = l.x[i], y = l.y[i], near = (j: NetJunction) => Math.hypot(j.x - x, j.y - y) < 30
      if (at.get(l.id)?.some(near)) continue
      const on = this.nearest(x, y, 9, undefined, (o) => o !== l && Math.abs(o.z(x, y) - l.z(x, y)) < 3.5)
      if (!on) continue
      const o = this.lines[on.road], mine = arm(l, end ? l.length_m : 0, end ? 1 : -1), there = at.get(o.id)?.filter(near).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]
      if (there) { there.approaches.push(mine); note(l.id, there); continue }
      const j: NetJunction = { id: `joint:${l.id}:${end}`, x, y, control: 'none', approaches: [mine] }
      if (on.s > 1) j.approaches.push(arm(o, on.s, 1))
      if (on.s < o.length_m - 1) j.approaches.push(arm(o, on.s, -1))
      all.push(j)
      note(l.id, j)
      note(o.id, j)
    }
    return all
  }

  /** `heading` (radians, counter-clockwise from east): of two roads about as near, the one that runs that way */
  nearest(x: number, y: number, most = 250, heading?: number, only?: (l: Line) => boolean): OnRoad | null {
    let best: OnRoad | null = null, score = most
    for (const l of this.lines) {
      if (x < l.box[0] - score || x > l.box[2] + score || y < l.box[1] - score || y > l.box[3] + score || (only && !only(l))) continue
      for (let i = 1; i < l.x.length; i++) {
        const dx = l.x[i] - l.x[i - 1], dy = l.y[i] - l.y[i - 1], L = dx * dx + dy * dy
        const t = L ? Math.max(0, Math.min(1, ((x - l.x[i - 1]) * dx + (y - l.y[i - 1]) * dy) / L)) : 0
        const d = Math.hypot(l.x[i - 1] + dx * t - x, l.y[i - 1] + dy * t - y)
        const c = heading === undefined ? 1 : (dx * Math.cos(heading) + dy * Math.sin(heading)) / (Math.sqrt(L) || 1)
        const w = d + (heading === undefined ? 0 : 12 * (1 - (l.twoWay ? Math.abs(c) : c)))
        if (w < score) { score = w; best = { road: l.index, s: ((l.cum[i - 1] + Math.sqrt(L) * t) * l.length_m) / (l.cum[l.cum.length - 1] || 1), d } }
      }
    }
    return best
  }

  /**
   * From where the player is to where they want to be, by time. Where the far end cannot be reached over the
   * roads that are here, the route ends as near to it as they go.
   */
  route(from: { x: number; y: number; heading?: number }, to: { x: number; y: number }): Route | null {
    const b = this.nearest(to.x, to.y, 400), tried = new Set<string>()
    let best: Route | null = null
    // a one-way street out of the map leads nowhere: then the next street along is tried
    for (let i = 0; b && i < 4 && !(best && best.short < 420); i++) {
      const a = this.nearest(from.x, from.y, 250, from.heading, (l) => !tried.has(l.id))
      if (!a) break
      tried.add(this.lines[a.road].id)
      const r = this.search(a, b, from, to)
      if (r && (!best || r.short < best.short - 200)) best = r
    }
    return best
  }

  private search(a: OnRoad, b: OnRoad, from: { x: number; y: number; heading?: number }, to: { x: number; y: number }): Route | null {
    const net = this.net, dirs = (road: number): Dir[] => (this.lines[road].twoWay ? [0, 1] : [0])
    const travel = (road: number, dir: Dir, s: number) => (dir ? this.lines[road].length_m - s : s)
    const goal = b.road, far = (x: number, y: number) => Math.hypot(x - to.x, y - to.y)

    /** a stretch of road, entered at travel metres `t`, and the turn that led into it */
    interface Step { road: number; dir: Dir; t: number; cost: number; est: number; from: Step | null; by: Arm | null; /** where the road before was left, travel metres */ left: number; turn: string }
    const heap: Step[] = []
    const push = (s: Step) => { let i = heap.push(s) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p].est <= s.est) break; heap[i] = heap[p]; i = p } heap[i] = s }
    const pop = (): Step => {
      const top = heap[0], s = heap.pop()!
      if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1].est < heap[c].est) c++; if (heap[c].est >= s.est) break; heap[i] = heap[c]; i = c } heap[i] = s }
      return top
    }
    const speed = (road: number) => this.lines[road].limit_ms, best = new Map<number, number>()
    const guess = (road: number, dir: Dir, t: number) => { const p = this.lines[road].at(dir ? this.lines[road].length_m - t : t); return far(p.x, p.y) / 29 }
    const start = this.lines[a.road].dir(a.s)
    for (const dir of dirs(a.road)) {
      // setting off the other way means turning round first
      const behind = from.heading !== undefined && (start.x * Math.cos(from.heading) + start.y * Math.sin(from.heading)) * (dir ? -1 : 1) < 0
      const t = travel(a.road, dir, a.s), cost = behind ? 14 : 0
      push({ road: a.road, dir, t, cost, est: cost + guess(a.road, dir, t), from: null, by: null, left: 0, turn: '' })
    }
    let end: { step: Step; t: number } | null = null, near: { step: Step; t: number; d: number } | null = null, done = Infinity
    for (let n = 0; heap.length && n < 200000; n++) {
      const c = pop()
      if (c.est >= done) break
      const l = this.lines[c.road]
      if (c.road === goal) {
        const t = travel(goal, c.dir, b.s)
        if (t >= c.t - 1) { const cost = c.cost + (t - c.t) / l.limit_ms; if (cost < done) { done = cost; end = { step: c, t: Math.max(t, c.t) } } }
      }
      // the junction it comes to next, and what may be done there. Another at the same spot is another arm of it
      for (const arm of net.ahead[c.road * 2 + c.dir]) {
        if (arm.line < c.t - 0.5) continue
        const cost = c.cost + (arm.line - c.t) / speed(c.road), p = this.net.nodes[arm.node], d = far(p.x, p.y)
        if (!near || d < near.d) near = { step: c, t: arm.line, d }
        let through = false
        for (const m of net.moves(arm)) {
          const dir = (1 - m.arm.dir) as Dir, road = m.arm.road
          if (road === c.road && dir === c.dir) through = true
          const k = cost + (m.turn === 'S' ? 1 : m.turn === 'R' ? 4 : 7) + (arm.stop ? 3 : 0), key = arm.node * 4096 + m.arm.i
          if (k >= (best.get(key) ?? Infinity)) continue
          best.set(key, k)
          push({ road, dir, t: m.arm.out, cost: k, est: k + guess(road, dir, m.arm.out), from: c, by: arm, left: arm.line, turn: m.turn })
        }
        // a road that goes on past a junction the bake gave it no far side of is still a road
        if (through || arm.line > l.length_m - 30) break
      }
    }
    const last = end ?? (near && near.d < far(from.x, from.y) - 100 ? near : null)
    if (!last) return null
    // from the end back to the start, then forwards
    const chain: { s: Step; to: number }[] = []
    for (let s: Step | null = last.step, t = last.t; s; t = s.left, s = s.from) chain.push({ s, to: t })
    chain.reverse()
    const pts: Route['pts'] = [], cum: number[] = [], turns: RouteTurn[] = []
    let len = 0
    const put = (x: number, y: number, h: number) => {
      const p = pts[pts.length - 1]
      if (p) { const d = Math.hypot(x - p[0], y - p[1]); if (d < 0.5) return; len += d }
      pts.push([x, y, h]); cum.push(len)
    }
    for (const { s, to: until } of chain) {
      const l = this.lines[s.road], L = l.length_m
      if (s.turn === 'L' || s.turn === 'R') turns.push({ at: len, turn: s.turn, road: l.name })
      for (let t = s.t; ; t = Math.min(until, t + 8)) {
        const d = s.dir ? L - t : t, p = l.at(d)
        put(p.x, p.y, l.lifts ? roadLift(l.lifts, d) : 0)
        if (t >= until) break
      }
    }
    if (pts.length < 2) return null
    const e = pts[pts.length - 1]
    return { pts, s: cum, length: len, turns: turns.filter((t, i, all) => !(all[i + 1] && all[i + 1].at - t.at < 12 && all[i + 1].turn !== t.turn)), short: far(e[0], e[1]) }
  }
}

/** where on a route the player is, looking a little back and a good way on from where they were */
export class Follow {
  readonly route: Route
  /** metres along it */
  along = 0
  /** metres off it */
  off = 0
  private i = 1
  constructor(route: Route, along = 0) {
    this.route = route
    this.along = Math.min(along, route.length)
    while (this.i < route.s.length - 1 && route.s[this.i] < this.along) this.i++
  }
  /** the way it runs where the player is, radians counter-clockwise from east */
  heading(): number { const a = this.route.pts[this.i - 1], b = this.route.pts[this.i]; return Math.atan2(b[1] - a[1], b[0] - a[0]) }
  update(x: number, y: number): void {
    const { pts, s } = this.route
    let best = Infinity
    const from = Math.max(1, this.i - 6)
    let at = this.i
    for (let i = from; i < pts.length && s[i - 1] < this.along + 400; i++) {
      const [ax, ay] = pts[i - 1], dx = pts[i][0] - ax, dy = pts[i][1] - ay, L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0
      const d = Math.hypot(ax + dx * t - x, ay + dy * t - y)
      if (d < best) { best = d; at = i; this.along = s[i - 1] + Math.sqrt(L) * t }
    }
    this.i = at
    this.off = best
  }
  next(): RouteTurn | null { return this.route.turns.find((t) => t.at > this.along + 2) ?? null }
  /** what is left of it, from the player on */
  rest(): [number, number, number][] {
    const { pts, s } = this.route, i = this.i, k = (this.along - s[i - 1]) / (s[i] - s[i - 1] || 1), a = pts[i - 1], b = pts[i]
    return [[a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k], ...pts.slice(i)]
  }
}
