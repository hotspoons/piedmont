// The way over the whole map: a search over `web/roadgraph.bin`, which has every road of a map as one graph
// (docs/dev/roadgraph.md). No tiles are needed for it, so it does not matter how far the goal is or how far round the
// bridge stands. The line of the way is the graph's own coarse one, and the road's exact shape where that is at hand.
//
// Pure: no DOM. An ARC is an edge in one of its two ways: edge * 2, and + 1 against its line.
import { type MapRoad, roadLift } from './mapcells'
import type { Route, RouteTurn } from './route'

const VERSION = 1
const BRIDGE = 1, PRIVATE = 16
/** m: the squares its edges are found by */
const CELL = 200
/** m a start may be from its road, and a goal from its own: past it no road is meant */
export const REACH_START = 600, REACH_GOAL = 600
/** s lost by turning round where one stands: moving, going round the block is better up to this; and at rest */
export const ROUND_MOVING_S = 30, ROUND_STANDING_S = 8
/** s a turn costs beside the road itself */
const TURN_S = { straight: 1, right: 4, left: 7, sharp: 20 }
/** a private road or one closed to cars is taken only where it cannot be helped */
const PRIVATE_COST = 4
/** how high a bridge is drawn over what is under it, where only the coarse line is known (mapcells.ts lifts the same) */
const DECK = 6

export interface From { x: number; y: number; heading?: number; /** m/s */ speed?: number }
/** a stretch of one edge, `a` to `b` metres from the edge's start; against its line where b < a */
export interface Leg { arc: number; a: number; b: number }
export interface Way { legs: Leg[]; to: { x: number; y: number }; /** s */ time: number; /** states taken up */ seen: number }

const TYPES = { 1: Uint8Array, 2: Int8Array, 3: Uint32Array, 4: Int32Array, 5: Float32Array } as const
type Table = Uint8Array | Int8Array | Uint32Array | Int32Array | Float32Array
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export class RoadGraph {
  readonly nodes: number
  readonly edges: number
  private readonly t: Record<string, Table>
  private readonly words = new Map<number, string>()
  /** the arcs that leave a node: `outs` from `first[n]` up to `first[n + 1]` */
  private readonly first: Uint32Array
  private readonly outs: Uint32Array
  /** the heading an arc leaves its first node by */
  private readonly head: Float32Array
  private readonly fastest: number
  private readonly links = new Set<number>()
  private readonly barred = new Set<number>()
  private grid: Map<number, number[]> | null = null

  /** null for a file that is not there, not one of these, or of a version not known here */
  static read(buf: ArrayBuffer): RoadGraph | null {
    if (buf.byteLength < 16) return null
    const v = new DataView(buf)
    if (v.getUint32(0, false) !== 0x504d5247 || v.getUint32(4, true) !== VERSION || v.getUint32(12, true) > buf.byteLength) return null
    const t: Record<string, Table> = {}
    for (let i = 0, n = v.getUint32(8, true); i < n; i++) {
      const at = 16 + i * 28, name = new TextDecoder().decode(new Uint8Array(buf, at, 16)).replace(/\0+$/, ''), T = TYPES[v.getUint32(at + 16, true) as keyof typeof TYPES]
      if (T) t[name] = new T(buf, v.getUint32(at + 20, true), v.getUint32(at + 24, true))
    }
    for (const k of ['node_x', 'node_y', 'node_piece', 'node_main', 'edge_from', 'edge_to', 'edge_len', 'edge_oneway', 'edge_class', 'edge_kmh', 'edge_flags', 'edge_name', 'edge_ref', 'edge_road', 'edge_s0', 'edge_s1', 'edge_pts', 'point_x', 'point_y', 'text', 'text_at', 'class_name']) if (!t[k]) return null
    return new RoadGraph(t)
  }

  private constructor(t: Record<string, Table>) {
    this.t = t
    const N = (this.nodes = t.node_x.length), E = (this.edges = t.edge_from.length), first = (this.first = new Uint32Array(N + 1))
    let fastest = 30
    for (let a = 0; a < E * 2; a++) if (this.open(a)) first[this.tail(a) + 1]++
    for (let n = 0; n < N; n++) first[n + 1] += first[n]
    const fill = first.slice()
    this.outs = new Uint32Array(first[N])
    this.head = new Float32Array(E * 2)
    for (let a = 0; a < E * 2; a++) {
      if (this.open(a)) this.outs[fill[this.tail(a)]++] = a
      this.head[a] = this.leaves(a)
      fastest = Math.max(fastest, t.edge_kmh[a >> 1])
    }
    this.fastest = fastest / 3.6
    t.class_name.forEach((w, i) => { if (/_link$/.test(this.word(w))) this.links.add(i) })
    if (t.turn_from && t.turn_to) for (let i = 0; i < t.turn_from.length; i++) this.barred.add(t.turn_from[i] * E + t.turn_to[i])
  }

  private word(i: number): string {
    let s = this.words.get(i)
    if (s === undefined) this.words.set(i, (s = i ? new TextDecoder().decode((this.t.text as Uint8Array).subarray(this.t.text_at[i], this.t.text_at[i + 1])) : ''))
    return s
  }
  private tail(arc: number): number { return arc & 1 ? this.t.edge_to[arc >> 1] : this.t.edge_from[arc >> 1] }
  private tip(arc: number): number { return arc & 1 ? this.t.edge_from[arc >> 1] : this.t.edge_to[arc >> 1] }
  /** may it be driven that way */
  private open(arc: number): boolean { const o = this.t.edge_oneway[arc >> 1]; return !o || (o === 1) === !(arc & 1) }
  private speed(edge: number): number { return Math.max(5, this.t.edge_kmh[edge]) / 3.6 / (this.t.edge_flags[edge] & PRIVATE ? PRIVATE_COST : 1) }
  /** its line's points: node, what lies between, node */
  private count(edge: number): number { return this.t.edge_pts[edge + 1] - this.t.edge_pts[edge] + 2 }
  private px(edge: number, i: number, n: number, axis: 'x' | 'y'): number {
    const t = this.t
    return (i === 0 ? t[`node_${axis}`][t.edge_from[edge]] : i === n - 1 ? t[`node_${axis}`][t.edge_to[edge]] : t[`point_${axis}`][t.edge_pts[edge] + i - 1]) / 10
  }
  /** the heading over the first dozen metres: the first short piece of a line says little */
  private leaves(arc: number): number {
    const e = arc >> 1, n = this.count(e), at = (i: number): [number, number] => { const k = arc & 1 ? n - 1 - i : i; return [this.px(e, k, n, 'x'), this.px(e, k, n, 'y')] }, [x0, y0] = at(0)
    let x = x0, y = y0
    for (let i = 1; i < n; i++) { [x, y] = at(i); if (Math.hypot(x - x0, y - y0) > 12) break }
    return Math.atan2(y - y0, x - x0)
  }
  /** the coarse line of an edge, and its own length, which is a little under the road's */
  private line(edge: number): { x: number[]; y: number[]; cum: number[] } {
    const n = this.count(edge), x: number[] = [], y: number[] = [], cum = [0]
    for (let i = 0; i < n; i++) { x.push(this.px(edge, i, n, 'x')); y.push(this.px(edge, i, n, 'y')); if (i) cum.push(cum[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1])) }
    return { x, y, cum }
  }

  /** the squares the edges are found by: once, in pieces */
  *prepare(): Generator<void> {
    if (this.grid) return
    const grid = new Map<number, number[]>()
    for (let e = 0; e < this.edges; e++) {
      const n = this.count(e)
      for (let i = 1; i < n; i++) {
        const x0 = this.px(e, i - 1, n, 'x'), y0 = this.px(e, i - 1, n, 'y'), x1 = this.px(e, i, n, 'x'), y1 = this.px(e, i, n, 'y')
        for (let cx = Math.floor(Math.min(x0, x1) / CELL); cx <= Math.floor(Math.max(x0, x1) / CELL); cx++) for (let cy = Math.floor(Math.min(y0, y1) / CELL); cy <= Math.floor(Math.max(y0, y1) / CELL); cy++) {
          const k = cx * 65536 + cy, l = grid.get(k)
          if (!l) grid.set(k, [e])
          else if (l[l.length - 1] !== e) l.push(e)
        }
      }
      if (e % 500 === 499) yield
    }
    this.grid = grid
  }

  /** the nearest edge, metres from its start, and how far off. With a heading, of two about as near the one that goes that way */
  nearest(x: number, y: number, most: number, heading?: number, only: (edge: number) => boolean = () => true): { edge: number; at: number; d: number } | null {
    let best: { edge: number; at: number; d: number } | null = null, least = most
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), done = new Set<number>()
    for (let r = 0; r <= Math.ceil(most / CELL) && (r - 1) * CELL <= least; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue
      for (const e of this.grid?.get((cx + i) * 65536 + cy + j) ?? []) {
        if (done.has(e)) continue
        done.add(e)
        if (!only(e)) continue
        const { x: X, y: Y, cum } = this.line(e), both = !this.t.edge_oneway[e], against = this.t.edge_oneway[e] === 2
        for (let k = 1; k < X.length; k++) {
          const dx = X[k] - X[k - 1], dy = Y[k] - Y[k - 1], L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, ((x - X[k - 1]) * dx + (y - Y[k - 1]) * dy) / L)) : 0
          const d = Math.hypot(X[k - 1] + dx * t - x, Y[k - 1] + dy * t - y)
          if (d >= least) continue
          const c = heading === undefined ? 1 : ((dx * Math.cos(heading) + dy * Math.sin(heading)) / (Math.sqrt(L) || 1)) * (against ? -1 : 1)
          const w = d + (heading === undefined ? 0 : 12 * (1 - (both ? Math.abs(c) : c)))
          if (w < least) { least = w; best = { edge: e, at: ((cum[k - 1] + Math.sqrt(L) * t) / (cum[cum.length - 1] || 1)) * this.t.edge_len[e], d } }
        }
      }
    }
    return best
  }

  /**
   * The quickest way, or null where there is none. It yields every few hundred steps, so that whoever runs it can
   * spread it over as many frames as they like.
   */
  *find(from: From, to: { x: number; y: number }): Generator<void, Way | null> {
    yield* this.prepare()
    const { node_main: main, node_piece: piece, edge_from: ef } = this.t
    // the big part of the map: what leads into it, and what can be reached from it
    const leads = (e: number) => [e * 2, e * 2 + 1].some((a) => this.open(a) && (main[this.tip(a)] & 2) !== 0)
    const reached = (e: number) => [e * 2, e * 2 + 1].some((a) => this.open(a) && (main[this.tail(a)] & 1) !== 0)
    const near = this.nearest(from.x, from.y, REACH_START, from.heading), there = this.nearest(to.x, to.y, REACH_GOAL)
    if (!near || !there) return null
    const tries: [typeof near, typeof there][] = []
    // both in the same small piece, and both ends as they are; then by the big part
    if (piece[ef[near.edge]] === piece[ef[there.edge]] && (piece[ef[near.edge]] !== 0 || (leads(near.edge) && reached(there.edge)))) tries.push([near, there])
    const a = this.nearest(from.x, from.y, REACH_START, from.heading, leads), b = this.nearest(to.x, to.y, REACH_GOAL, undefined, reached)
    if (a && b && !(tries.length && a.edge === near.edge && b.edge === there.edge)) tries.push([a, b])
    for (const [s, e] of tries) { const way = yield* this.search(from, s, e, to); if (way) return way }
    return null
  }

  private *search(from: From, s: { edge: number; at: number }, g: { edge: number; at: number }, to: { x: number; y: number }): Generator<void, Way | null> {
    const t = this.t, E2 = this.edges * 2, len = t.edge_len
    // two more states than arcs: the start's own edge, both ways, from where the player is on it
    const cost = new Float64Array(E2 + 2).fill(Infinity), by = new Int32Array(E2 + 2).fill(-1), shut = new Uint8Array(E2 + 2)
    const arcOf = (st: number) => (st < E2 ? st : s.edge * 2 + (st - E2))
    const guess = (n: number) => Math.hypot(t.node_x[n] / 10 - to.x, t.node_y[n] / 10 - to.y) / this.fastest
    let heap: Float64Array = new Float64Array(2048), size = 0
    const push = (k: number, st: number) => {
      if (size * 2 + 2 > heap.length) { const more = new Float64Array(heap.length * 2); more.set(heap); heap = more }
      let i = size++
      while (i) { const p = (i - 1) >> 1; if (heap[p * 2] <= k) break; heap[i * 2] = heap[p * 2]; heap[i * 2 + 1] = heap[p * 2 + 1]; i = p }
      heap[i * 2] = k; heap[i * 2 + 1] = st
    }
    const pop = (): number => {
      const st = heap[1], k = heap[--size * 2], v = heap[size * 2 + 1]
      let i = 0
      for (;;) { let c = i * 2 + 1; if (c >= size) break; if (c + 1 < size && heap[c * 2 + 2] < heap[c * 2]) c++; if (heap[c * 2] >= k) break; heap[i * 2] = heap[c * 2]; heap[i * 2 + 1] = heap[c * 2 + 1]; i = c }
      heap[i * 2] = k; heap[i * 2 + 1] = v
      return st
    }
    /** where a state sets out along its arc, metres in the way it goes */
    const sets = (st: number) => (st < E2 ? 0 : st - E2 ? len[s.edge] - s.at : s.at)
    let done = Infinity, last = -1, seen = 0
    const goalAt = (arc: number) => (arc & 1 ? len[g.edge] - g.at : g.at)
    const along = this.alongAt(s)
    for (const d of [0, 1]) {
      if (!this.open(s.edge * 2 + d)) continue
      const back = from.heading !== undefined && Math.cos(along + (d ? Math.PI : 0) - from.heading) < 0
      cost[E2 + d] = back ? ((from.speed ?? 0) > 3 ? ROUND_MOVING_S : ROUND_STANDING_S) : 0
      push(cost[E2 + d], E2 + d)
    }
    while (size) {
      if (heap[0] >= done) break
      const st = pop()
      if (shut[st]) continue
      shut[st] = 1
      if (++seen % 256 === 0) yield
      const arc = arcOf(st), e = arc >> 1, v = this.speed(e), off = sets(st)
      if (e === g.edge && goalAt(arc) >= off - 1) { const k = cost[st] + Math.max(0, goalAt(arc) - off) / v; if (k < done) { done = k; last = st } }
      const n = this.tip(arc), at = cost[st] + (len[e] - off) / v, first = this.first[n], end = this.first[n + 1], left = guess(n)
      // back the way it came only where there is nothing else
      const stuck = end - first === 1 && this.outs[first] === (arc ^ 1)
      for (let i = first; i < end; i++) {
        const o = this.outs[i]
        if (shut[o] || (o === (arc ^ 1) && !stuck) || (this.barred.size && this.barred.has(e * this.edges + (o >> 1)))) continue
        const k = at + (stuck ? TURN_S.sharp : end - first < 2 || (end - first === 2 && this.isBack(arc, first, end)) ? 0 : this.turnCost(arc, o))
        if (k >= cost[o]) continue
        cost[o] = k; by[o] = st
        push(k + left, o)
      }
    }
    if (last < 0) return null
    const legs: Leg[] = []
    for (let st = last; st >= 0; st = by[st]) {
      const arc = arcOf(st), e = arc >> 1, L = len[e], a = sets(st), b = st === last ? Math.max(a, goalAt(arc)) : L
      legs.push(arc & 1 ? { arc, a: L - a, b: L - b } : { arc, a, b })
    }
    return { legs: legs.reverse(), to, time: done, seen }
  }
  private isBack(arc: number, first: number, end: number): boolean { for (let i = first; i < end; i++) if (this.outs[i] === (arc ^ 1)) return true; return false }
  /** left is positive */
  private bend(arc: number, next: number): number { return wrap(this.head[next] - this.head[arc ^ 1] - Math.PI) }
  private turnCost(arc: number, next: number): number {
    const a = this.bend(arc, next), k = Math.abs(a)
    return k < 0.6 ? TURN_S.straight : k > 2.6 ? TURN_S.sharp : a < 0 ? TURN_S.right : TURN_S.left
  }
  /** which way an edge's line runs at a place on it */
  private alongAt(s: { edge: number; at: number }): number {
    const { x, y, cum } = this.line(s.edge), m = (s.at / (this.t.edge_len[s.edge] || 1)) * cum[cum.length - 1]
    let i = 1
    while (i < cum.length - 1 && cum[i] < m) i++
    return Math.atan2(y[i] - y[i - 1], x[i] - x[i - 1])
  }
  private name(edge: number): string { return this.word(this.t.edge_name[edge]) || this.word(this.t.edge_ref[edge]) }

  /** a way as something to draw and to follow. `shapes`: the roads whose exact line is at hand, by their id */
  route(way: Way, shapes?: ReadonlyMap<string, MapRoad>): Route {
    const pts: Route['pts'] = [], s: number[] = [], turns: RouteTurn[] = []
    let length = 0
    const put = (x: number, y: number, h: number) => {
      const p = pts[pts.length - 1]
      if (p) { const d = Math.hypot(x - p[0], y - p[1]); if (d < 0.5) return; length += d }
      pts.push([x, y, h]); s.push(length)
    }
    way.legs.forEach((leg, i) => {
      const e = leg.arc >> 1, before = way.legs[i - 1], L = this.t.edge_len[e] || 1
      if (before) { const turn = this.turn(before.arc, leg.arc); if (turn) turns.push({ at: length, turn, road: way.legs.slice(i, i + 8).map((l) => this.name(l.arc >> 1)).find(Boolean) ?? '' }) }
      const road = shapes?.get(this.word(this.t.edge_road[e])), s0 = this.t.edge_s0[e], k = (this.t.edge_s1[e] - s0) / L
      if (road && road.coords.length > 1) stretch(road.coords, s0 + leg.a * k, s0 + leg.b * k, (x, y, m) => put(x, y, road.elev_s?.length ? roadLift(road.elev_s, m) : 0))
      else {
        const { x, y, cum } = this.line(e), c = cum[cum.length - 1] / L, h = this.t.edge_flags[e] & BRIDGE ? DECK : 0
        stretch(x.map((v, j) => [v, y[j]]), leg.a * c, leg.b * c, (px, py) => put(px, py, h))
      }
    })
    if (pts.length === 1) { pts.push([pts[0][0] + 0.01, pts[0][1], 0]); s.push(0.01) }
    const e = pts[pts.length - 1]
    // over the middle of a divided road is one turn and not two
    return { pts, s, length, turns: turns.filter((t, i) => !(turns[i + 1] && turns[i + 1].at - t.at < 12 && turns[i + 1].turn !== t.turn)), short: Math.hypot(e[0] - way.to.x, e[1] - way.to.y) }
  }
  /** what is said at a junction: a turn, the side of a slip road that leaves, or nothing for straight on */
  private turn(arc: number, next: number): 'L' | 'R' | null {
    const n = this.tip(arc), a = this.bend(arc, next), others: number[] = []
    for (let i = this.first[n]; i < this.first[n + 1]; i++) { const o = this.outs[i]; if (o !== next && o !== (arc ^ 1)) others.push(this.bend(arc, o)) }
    if (!others.length && Math.abs(a) < 2.6) return null
    if (Math.abs(a) > 0.6) return a > 0 ? 'L' : 'R'
    if (!this.links.has(this.t.edge_class[next >> 1]) || this.links.has(this.t.edge_class[arc >> 1])) return null
    const on = others.filter((o) => Math.abs(o) < 0.6)
    return on.length ? (a > on[0] ? 'L' : 'R') : null
  }
}

/** the points of a line between two places on it, either way round; the scale of `m` is the line's own metres */
function stretch(line: readonly (readonly number[])[], from: number, to: number, put: (x: number, y: number, m: number) => void): void {
  const cum = [0]
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
  const all = cum[cum.length - 1], lo = Math.max(0, Math.min(all, Math.min(from, to))), hi = Math.max(0, Math.min(all, Math.max(from, to)))
  const at = (m: number): [number, number, number] => { let i = 1; while (i < cum.length - 1 && cum[i] < m) i++; const t = Math.min(1, Math.max(0, (m - cum[i - 1]) / (cum[i] - cum[i - 1] || 1))); return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t, m] }
  const out = [at(lo)]
  for (let i = 1; i < cum.length - 1; i++) if (cum[i] > lo && cum[i] < hi) out.push([line[i][0], line[i][1], cum[i]])
  out.push(at(hi))
  if (to < from) out.reverse()
  for (const p of out) put(...p)
}
