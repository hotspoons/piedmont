// The streets as a driver knows them: roads that meet, what may be done where they meet, and the line
// a car follows through.
//
// Nothing here is drawn or hand-made. The bake finds every junction, its approaches, stop lines, signs and
// signal phases (manifest.intersections); this joins them to the roads, so a car can leave one road by
// another on any map. Roads that run on into each other under a new name are joined where their ends meet.
//
// Everything is in the site frame: metres, x east, y north. A place on a road is told in TRAVEL metres: from
// the end the car came in at, whichever way the road was drawn.

export interface NetRoad {
  id: string
  index: number
  length_m: number
  /** both ways together */
  lanes: number
  twoWay: boolean
  limit_ms: number
  /** the asphalt each side of the line, where it is known */
  half?: number
  /** `s` along the road as drawn; the direction is as drawn too */
  at: (s: number) => { x: number; y: number }
  dir: (s: number) => { x: number; y: number }
  /** how high it is there */
  high?: (s: number) => number
}

/** what the bake says of a junction: the part of manifest.intersections.list this needs */
export interface NetJunction {
  id: string
  x: number
  y: number
  control: string
  approaches: { road: string; s: number; sgn: number; stop?: boolean; superior?: boolean; stop_x: number; stop_y: number; phase?: number }[]
  phases?: { arms: number[]; green_s: number; amber_s: number; all_red_s: number }[]
  cycle_s?: number
  /** seconds this junction's clock is ahead; without it, by where it stands */
  offset?: number
}

export type Dir = 0 | 1
export type Turn = 'S' | 'L' | 'R' | 'U'

/** one road where it comes to a junction. A road that runs through has two. */
export interface Arm {
  node: number
  /** its place in the node's list, and in the bake's */
  i: number
  road: number
  /** the way a car travels to arrive by it */
  dir: Dir
  /** travel metres of the stop line; NaN where nobody may arrive this way */
  line: number
  /** leaving by it, the travel metres (the other way) at which the road is a road again; NaN where nobody may */
  out: number
  stop: boolean
  superior: boolean
}

export interface Node {
  i: number
  id: string
  x: number
  y: number
  signals: boolean
  allWay: boolean
  arms: Arm[]
  phases: { arms: number[]; green_s: number; amber_s: number; all_red_s: number }[]
  cycle: number
  /** seconds by which this junction's clock runs ahead of the world's */
  offset: number
}

export interface Move { arm: Arm; turn: Turn }

/** the line through a junction, from one lane to another */
export interface Curve {
  id: number
  from: number
  /** x, y at even steps, `N + 1` of them, and the length up to each */
  pts: Float32Array
  at: Float32Array
  len: number
  /** the tightest bend, metres */
  radius: number
  turn: Turn
}

const N = 14
export const LANE_W = 3.6
/** how near two lines through a junction may pass and still both be driven at once */
const CLEAR = 2.7
/** m: a crossing this near the middle of a junction with signals goes by them */
const SIGNAL_REACH = 32

export const lanesEach = (r: Pick<NetRoad, 'lanes' | 'twoWay'>): number => {
  const n = Number.isFinite(r.lanes) && r.lanes > 0 ? r.lanes : 2
  return Math.max(1, r.twoWay ? Math.floor(n / 2) : Math.round(n))
}

/** metres right of the road's line. Lane 0 is by the middle; an odd lane in the middle belongs to nobody (left turns). */
export function laneAcross(r: Pick<NetRoad, 'lanes' | 'twoWay'>, lane: number, width = LANE_W): number {
  const n = lanesEach(r)
  if (!r.twoWay) return (lane + 0.5 - n / 2) * width
  return (lane + 0.5 + (r.lanes >= 3 && r.lanes % 2 === 1 ? 0.5 : 0)) * width
}

/** how fast a road of its class is driven, m/s */
export function limitFor(highway: string | null): number {
  switch (highway) {
    case 'motorway': return 29
    case 'motorway_link': return 20
    case 'trunk': return 25
    case 'trunk_link': return 18
    case 'primary': return 20
    case 'secondary': return 18
    case 'tertiary': return 15.6
    case 'residential': return 11
    case 'living_street':
    case 'service': return 8
    default: return 13.4
  }
}

export type Light = 'green' | 'amber' | 'red'

export class Network {
  readonly roads: NetRoad[]
  readonly nodes: Node[] = []
  /** what a car comes to, per road and direction (`road * 2 + dir`), nearest first */
  readonly ahead: Arm[][]
  readonly width: number
  private moveMemo = new Map<number, Move[]>()
  private curveMemo = new Map<string, Curve>()
  private curves: Curve[] = []
  private crossMemo = new Map<number, number>()
  private walkMemo = new Map<string, Arm[]>()

  constructor(roads: NetRoad[], junctions: NetJunction[], width = LANE_W) {
    this.roads = roads
    this.width = width
    this.ahead = Array.from({ length: roads.length * 2 }, () => [])
    const byId = new Map(roads.map((r, i) => [r.id, i]))
    for (const j of junctions) {
      const node: Node = { i: this.nodes.length, id: j.id, x: j.x, y: j.y, signals: j.control === 'signals' && !!j.phases?.length, allWay: j.control === 'all_way_stop', arms: [], phases: j.phases ?? [], cycle: 0, offset: 0 }
      for (const p of node.phases) node.cycle += p.green_s + p.amber_s + p.all_red_s
      // neighbours do not all turn green at once
      node.offset = j.offset ?? (node.cycle ? (((Math.abs(j.x * 0.37 + j.y * 0.61) % 1000) / 1000) * node.cycle) : 0)
      j.approaches.forEach((a, i) => {
        const road = byId.get(a.road)
        if (road === undefined) return
        const c = roads[road].at(clamp(a.s, 0, roads[road].length_m))
        // the bake's stop point is on the road: how far it is from the middle is how far back the line lies
        this.arm(node, i, road, a.s, a.sgn > 0 ? 0 : 1, clamp(Math.hypot(a.stop_x - c.x, a.stop_y - c.y), 3, 26), !!a.stop, !!a.superior)
      })
      if (node.arms.length > 1) this.keep(node)
    }
    this.joinEnds()
    this.widen()
    for (const l of this.ahead) l.sort((a, b) => a.line - b.line)
  }

  private arm(node: Node, i: number, road: number, s: number, dir: Dir, back: number, stop: boolean, superior: boolean) {
    const r = this.roads[road], t = dir ? r.length_m - s : s
    const line = t - back, out = r.length_m - t + back
    const arrives = (r.twoWay || dir === 0) && line > 2, leaves = (r.twoWay || dir === 1) && out < r.length_m - 4
    if (arrives || leaves) node.arms.push({ node: node.i, i, road, dir, line: arrives ? line : NaN, out: leaves ? out : NaN, stop, superior })
  }
  private keep(node: Node) {
    this.nodes.push(node)
    for (const a of node.arms) if (!Number.isNaN(a.line)) this.ahead[a.road * 2 + a.dir].push(a)
  }

  /** where a road ends and another begins and nobody called it a junction, it is one road with two names */
  private joinEnds() {
    const ends: { road: number; dir: Dir; x: number; y: number }[] = []
    this.roads.forEach((r, road) => {
      for (const dir of [0, 1] as Dir[]) {
        const s = dir ? 0 : r.length_m, p = r.at(s)
        if (this.nodes.some((n) => n.arms.some((a) => a.road === road && a.dir === dir) && Math.hypot(n.x - p.x, n.y - p.y) < 30)) continue
        ends.push({ road, dir, ...p })
      }
    })
    const done = new Set<number>()
    ends.forEach((e, k) => {
      if (done.has(k)) return
      const near = ends.map((_, m) => m).filter((m) => !done.has(m) && Math.hypot(ends[m].x - e.x, ends[m].y - e.y) < 6)
      if (near.length < 2) return
      const node: Node = { i: this.nodes.length, id: `end:${e.road}:${e.dir}`, x: e.x, y: e.y, signals: false, allWay: false, arms: [], phases: [], cycle: 0, offset: 0 }
      near.forEach((m, i) => { done.add(m); const f = ends[m]; this.arm(node, i, f.road, f.dir ? 0 : this.roads[f.road].length_m, f.dir, 3, false, true) })
      if (node.arms.length > 1) this.keep(node)
    })
  }

  /**
   * A stop line drawn at the very corner leaves no room to turn in. Where the two lanes' lines meet less than
   * a turning circle from either, the turn starts a little earlier and ends a little later.
   */
  private widen() {
    const p = { x: 0, y: 0, dx: 0, dy: 0 }, q = { ...p }, need = 5.5, most = 9
    for (const n of this.nodes) for (const a of n.arms) {
      if (Number.isNaN(a.line)) continue
      const line = a.line
      for (const m of this.moves(a)) {
        if (m.turn === 'S') continue
        const lane = Math.max(0, this.laneFor(a, m)), to = this.laneAfter(m, lane), b = m.arm, r = this.roads[b.road]
        this.point(a.road, a.dir, line, laneAcross(this.roads[a.road], lane, this.width), p)
        this.point(b.road, (1 - b.dir) as Dir, b.out, laneAcross(r, to, this.width), q)
        const [tp, tq] = meet(p, q)
        if (tp < need) a.line = Math.max(2.1, Math.min(a.line, line - Math.min(most, need - tp)))
        if (tq < need) b.out = Math.min(Math.max(b.out, r.length_m - 5), b.out + Math.min(most, need - tq))
      }
    }
    this.moveMemo.clear()
  }

  /** a point on a road, by travel metres, `across` metres right of its line, and the way it runs there */
  point(road: number, dir: Dir, t: number, across: number, out: { x: number; y: number; dx: number; dy: number }) {
    const r = this.roads[road], s = clamp(dir ? r.length_m - t : t, 0, r.length_m), p = r.at(s), d = r.dir(s)
    const l = Math.hypot(d.x, d.y) || 1, k = (dir ? -1 : 1) / l
    out.dx = d.x * k; out.dy = d.y * k
    out.x = p.x + out.dy * across; out.y = p.y - out.dx * across
    return out
  }

  /** everywhere a car that came in by `a` may go */
  moves(a: Arm): Move[] {
    const key = a.node * 64 + a.i, memo = this.moveMemo.get(key)
    if (memo) return memo
    const p = { x: 0, y: 0, dx: 0, dy: 0 }, q = { ...p }, out: Move[] = []
    this.point(a.road, a.dir, a.line, 0, p)
    for (const b of this.nodes[a.node].arms) {
      if (b === a || Number.isNaN(b.out)) continue
      this.point(b.road, (1 - b.dir) as Dir, b.out, 0, q)
      const turn = Math.atan2(p.dx * q.dy - p.dy * q.dx, p.dx * q.dx + p.dy * q.dy) * 57.2958
      // back the way it came is a different manoeuvre, and a slip road does not lead round its own nose
      if (Math.abs(turn) > 150) continue
      out.push({ arm: b, turn: Math.abs(turn) < 38 ? 'S' : turn > 0 ? 'L' : 'R' })
    }
    // of several that are nearly straight on, the straightest is; the rest are the turns they look like
    this.moveMemo.set(key, out)
    return out
  }

  /** the lane a move is made from, or -1 for any */
  laneFor(a: Arm, m: Move): number { return m.turn === 'R' ? lanesEach(this.roads[a.road]) - 1 : m.turn === 'L' ? 0 : -1 }
  /** and the lane it ends in */
  laneAfter(m: Move, lane: number): number {
    const n = lanesEach(this.roads[m.arm.road])
    return m.turn === 'R' ? n - 1 : m.turn === 'L' ? 0 : Math.min(lane, n - 1)
  }

  curve(a: Arm, lane: number, m: Move): Curve {
    const to = this.laneAfter(m, lane), key = `${a.node}|${a.i}|${lane}|${m.arm.i}|${to}`
    let c = this.curveMemo.get(key)
    if (!c) {
      const p = { x: 0, y: 0, dx: 0, dy: 0 }, q = { ...p }
      this.point(a.road, a.dir, a.line, laneAcross(this.roads[a.road], lane, this.width), p)
      this.point(m.arm.road, (1 - m.arm.dir) as Dir, m.arm.out, laneAcross(this.roads[m.arm.road], to, this.width), q)
      this.curveMemo.set(key, (c = this.bend(p, q, m.turn, (a.road * 2 + a.dir) * 16 + lane)))
    }
    return c
  }
  /** round the end of a road and back down the other side */
  uturn(road: number, dir: Dir, lane: number, t: number): Curve {
    const key = `u|${road}|${dir}|${lane}`
    let c = this.curveMemo.get(key)
    if (!c) {
      const r = this.roads[road], p = { x: 0, y: 0, dx: 0, dy: 0 }, q = { ...p }
      this.point(road, dir, t, laneAcross(r, lane, this.width), p)
      this.point(road, (1 - dir) as Dir, r.length_m - t, laneAcross(r, 0, this.width), q)
      this.curveMemo.set(key, (c = this.bend(p, q, 'U', (road * 2 + dir) * 16 + lane)))
    }
    return c
  }
  private bend(p: { x: number; y: number; dx: number; dy: number }, q: { x: number; y: number; dx: number; dy: number }, turn: Turn, from: number): Curve {
    const gap = Math.hypot(q.x - p.x, q.y - p.y), k = turn === 'U' ? Math.max(5, gap * 1.3) : gap * (turn === 'S' ? 0.36 : 0.46)
    // a turn is as round as the corner lets it be: each end keeps straight for its own share of the way there
    const [tp, tq] = turn === 'L' || turn === 'R' ? meet(p, q) : [0, 0], round = tp > 1 && tq > 1 && tp < gap * 2 && tq < gap * 2
    const kp = round ? tp * 0.56 : k, kq = round ? tq * 0.56 : k
    const pts = new Float32Array((N + 1) * 2), at = new Float32Array(N + 1)
    let radius = Infinity
    for (let i = 0; i <= N; i++) {
      const t = i / N, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
      pts[i * 2] = a * p.x + b * (p.x + p.dx * kp) + c * (q.x - q.dx * kq) + d * q.x
      pts[i * 2 + 1] = a * p.y + b * (p.y + p.dy * kp) + c * (q.y - q.dy * kq) + d * q.y
      if (i) at[i] = at[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1])
    }
    for (let i = 1; i < N; i++) {
      const ax = pts[i * 2] - pts[i * 2 - 2], ay = pts[i * 2 + 1] - pts[i * 2 - 1], bx = pts[i * 2 + 2] - pts[i * 2], by = pts[i * 2 + 3] - pts[i * 2 + 1]
      const w = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by))
      if (w > 1e-4) radius = Math.min(radius, (at[i + 1] - at[i - 1]) / 2 / w)
    }
    const c: Curve = { id: this.curves.length, from, pts, at, len: Math.max(at[N], 0.5), radius, turn }
    this.curves.push(c)
    return c
  }

  /** a point on a curve and the way it runs there */
  along(c: Curve, s: number, out: { x: number; y: number; dx: number; dy: number }) {
    let i = 1
    while (i < N && c.at[i] < s) i++
    const span = c.at[i] - c.at[i - 1] || 1, t = (s - c.at[i - 1]) / span, P = c.pts
    const dx = P[i * 2] - P[i * 2 - 2], dy = P[i * 2 + 1] - P[i * 2 - 1]
    out.x = P[i * 2 - 2] + dx * t; out.y = P[i * 2 - 1] + dy * t
    // the heading is blended over the joints, or a car turns in jerks
    const j = clamp(t > 0.5 ? i + 1 : i - 1, 1, N), ex = P[j * 2] - P[j * 2 - 2], ey = P[j * 2 + 1] - P[j * 2 - 1], w = Math.abs(clamp(t, 0, 1) - 0.5)
    const hx = dx * (1 - w) + ex * w, hy = dy * (1 - w) + ey * w, l = Math.hypot(hx, hy) || 1
    out.dx = hx / l; out.dy = hy / l
    return out
  }

  /** how far along `a` a car must be to have left everything `b` needs; 0 where they never meet */
  crossing(a: Curve, b: Curve): number {
    const key = a.id * 65536 + b.id
    let v = this.crossMemo.get(key)
    if (v === undefined) {
      v = 0
      for (let i = N; i >= 0 && !v; i--) for (let j = 0; j <= N; j++) {
        if (Math.hypot(a.pts[i * 2] - b.pts[j * 2], a.pts[i * 2 + 1] - b.pts[j * 2 + 1]) < CLEAR) { v = Math.max(0.1, a.at[i]); break }
      }
      this.crossMemo.set(key, v)
    }
    return v
  }

  /** what an arm of a signalled junction is shown at world second `now` */
  light(a: Arm, now: number): Light {
    const n = this.nodes[a.node]
    if (!n.signals || !n.cycle) return 'green'
    let t = (((now + n.offset) % n.cycle) + n.cycle) % n.cycle
    for (const p of n.phases) {
      const mine = p.arms.includes(a.i)
      if (t < p.green_s) return mine ? 'green' : 'red'
      if (t < p.green_s + p.amber_s) return mine ? 'amber' : 'red'
      t -= p.green_s + p.amber_s + p.all_red_s
      if (t < 0) return 'red'
    }
    return 'red'
  }

  /**
   * May somebody on foot set out from a to b, `need` seconds away, by the signals: false while anything that
   * drives across that line has green or soon will. Undefined where no signals say so.
   */
  walk(ax: number, ay: number, bx: number, by: number, now: number, need: number): boolean | undefined {
    const key = `${Math.round(ax)},${Math.round(ay)},${Math.round(bx)},${Math.round(by)}`
    let arms = this.walkMemo.get(key)
    if (!arms) {
      const x = (ax + bx) / 2, y = (ay + by) / 2, l = Math.hypot(bx - ax, by - ay) || 1, p = { x: 0, y: 0, dx: 0, dy: 0 }
      let node: Node | null = null, near = SIGNAL_REACH
      for (const n of this.nodes) { const d = n.signals && n.cycle ? Math.hypot(n.x - x, n.y - y) : Infinity; if (d < near) { near = d; node = n } }
      // whoever leaves by the leg being crossed came in by the one across from it: so every arm that runs that way
      arms = (node?.arms ?? []).filter((a) => {
        if (!Number.isFinite(a.line)) return false
        this.point(a.road, a.dir, a.line, 0, p)
        return Math.abs(p.dx * (bx - ax) + p.dy * (by - ay)) / l < 0.6
      })
      this.walkMemo.set(key, arms)
    }
    if (!arms.length) return undefined
    return arms.every((a) => this.light(a, now) === 'red' && this.light(a, now + need) !== 'green')
  }
}

interface Ray { x: number; y: number; dx: number; dy: number }
/** where the way ahead of `p` meets the way back from `q`: metres on from p, metres back from q */
function meet(p: Ray, q: Ray): [number, number] {
  const det = p.dx * q.dy - p.dy * q.dx, x = q.x - p.x, y = q.y - p.y
  return Math.abs(det) < 0.2 ? [Infinity, Infinity] : [(x * q.dy - y * q.dx) / det, -(x * p.dy - y * p.dx) / det]
}
function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v }
