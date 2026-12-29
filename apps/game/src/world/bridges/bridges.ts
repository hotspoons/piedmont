// THE BRIDGES OF A MAP, from its facts to what stands in the world: which stretches are decks, what kind each is
// (bridgetype.ts, or a person's word), what holds it up (bridgeplan.ts), and its meshes and colliders (bridgemesh.ts).
//
// The facts are `web/bridges.json` (bake/piedmont_bake/bridgedoc.py). A map without it still gets its bridges, from
// the bake's `structures` and from every elevated stretch with a road under it; it only knows less about them.
import { DATA_BASE } from '../site'
import { areaOf, inside } from '../polygon'
import type { Area } from '../adjust'
import { buildBridge, PARAPET_M } from './bridgemesh'
import { longestGap, planBridge, type Deck, type EndKind, type Row, type Site } from './bridgeplan'
import { designBridge, type BridgeDesign, type BridgeFacts, type BridgeSay, type BridgeTags } from './bridgetype'
import type { Shape } from './shape'
import { drain } from '../budget'

export interface UnderRecord { on: 'road' | 'rail' | 'path' | 'water'; s: [number, number]; z?: number; class?: string }
/** one bridge as the bake writes it; `s` is along the drawn line of the road, or along `line` */
export interface BridgeRecord {
  id: string
  on: 'road' | 'path' | 'rail'
  road?: string
  s: [number, number]
  class?: string | null
  width?: number
  length?: number
  high?: number
  tags?: BridgeTags
  walk?: { left?: number; right?: number }
  /** the lines of those walks, x east and y north; older maps do not say */
  walk_at?: [number, number][][]
  lift?: [number, number][]
  under?: UnderRecord[]
  at: [number, number]
  line?: [number, number, number][]
}
/** one bridge's kind, set by hand (structures.json, kind `bridge_type`) */
export interface BridgeItem extends BridgeSay { id: string; kind: string; bridge?: string; x?: number; y?: number }

export async function loadBridges(slug: string): Promise<BridgeRecord[] | null> {
  try {
    const r = await fetch(`${DATA_BASE}/sites/${slug}/web/bridges.json`, { cache: 'no-cache' })
    if (!r.ok) return null
    const list = ((await r.json()) as { bridges?: BridgeRecord[] }).bridges
    return Array.isArray(list) ? list : null
  } catch { return null }
}

/** the height a road is put up to where the map still has it on the bed of the river */
export const liftAt = (lift: readonly [number, number][], s: number): number | null => {
  if (!lift.length || s < lift[0][0] || s > lift[lift.length - 1][0]) return null
  let k = 1
  while (k < lift.length - 1 && lift[k][0] < s) k++
  const [a, b] = [lift[k - 1], lift[k]], t = b[0] > a[0] ? (s - a[0]) / (b[0] - a[0]) : 0
  return a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, t))
}

const KEYS = [['bridge', 'type'], ['bridge_rail', 'rail'], ['bridge_pier', 'pier'], ['bridge_colour', 'colour'], ['bridge_span_m', 'span_m']] as const

/** what people have said of the bridge at (x, y): the bridge itself first, then each thing from the smallest area that says it */
export function sayOf(id: string, x: number, y: number, areas: readonly Area[], items: readonly BridgeItem[]): BridgeSay | null {
  const out: Record<string, unknown> = {}
  const [road, s] = id.split('@')
  const own = items.find((q) => q.kind === 'bridge_type' && q.bridge === id)
    // a new bake may measure it to start a few metres on
    ?? items.find((q) => q.kind === 'bridge_type' && !!q.bridge && s !== undefined && q.bridge.split('@')[0] === road && Math.abs(Number(q.bridge.split('@')[1]) - Number(s)) < 25)
  const here = areas.filter((a) => KEYS.some(([k]) => a.adjust?.[k]) && a.polygon.length > 2 && inside(a.polygon, x, y)).sort((a, b) => areaOf(a.polygon) - areaOf(b.polygon))
  for (const [key, to] of KEYS) { const v = own?.[to] || here.find((a) => a.adjust?.[key])?.adjust?.[key]; if (v) out[to] = v }
  return Object.keys(out).length ? out as BridgeSay : null
}

interface Point { x: number; y: number; z: number }
/** a road, as a bridge needs it */
export interface BridgeRoad {
  id: string
  len: number
  /** the metres between two cuts of its asphalt */
  step: number
  highway: string | null
  at: (s: number) => { pos: Point; dir: Point }
  half: (s: number) => number
  off: (s: number) => number
  /** all of it runs the way its line does; not known is no */
  oneway?: boolean
  /** a deck by the ground's own rule: that far above the earth */
  up: (s: number) => boolean
  /** the bake's own records, for a map without `bridges.json` */
  known: readonly [number, number][]
}
export interface Level { who: number; y: number; d: number; half: number; dx: number; dz: number }
export interface BridgeWorld {
  road: (who: number) => BridgeRoad | null
  /** the bare earth, world axes */
  earth: (x: number, z: number) => number
  /** every carriageway within `r` of a point, each at its nearest, those lower than `below` if that is given */
  levels: (x: number, z: number, r: number, below?: number) => Level[]
  /** the height the asphalt of `who` really lies at, beside others */
  lies: (who: number) => ((x: number, z: number, own: number) => number) | null
  outranks: (a: number, b: number) => boolean
  /** the ground beside a road, for a wing wall to hold; null where there is none */
  bank: (x: number, z: number) => number | null
  areas: () => readonly Area[]
  items: () => readonly BridgeItem[]
}

export interface BuiltBridge { id: string; design: BridgeDesign; facts: BridgeFacts; at: [number, number, number]; r: number; s: [number, number]; piers: number; tris: number }
/** the triangles of a bridge, three corners each, no index: metres, and normals and colours as whole numbers */
export interface BridgeArrays { pos: Float32Array; nor: Int8Array; col: Uint16Array }
/** whatever draws them. `show`: 0 not at all, 1 from afar, 2 with its small parts */
export interface BridgeView { add: (id: string, far: BridgeArrays | null, near: BridgeArrays | null) => { show: (seen: 0 | 1 | 2) => void; free: () => void } }
interface Live extends BuiltBridge { drawn: ReturnType<BridgeView['add']> | null; solid: { key: string; positions: Float32Array; indices: Uint32Array } | null; seen: number; /** its middle line, x east and y north, and half its width */ line: [number, number][]; half: number; /** builds what was let go when it was far off */ wake: () => void; asleep: boolean; /** when the physics last asked for it, ms */ used: number }

const PARAPET_GAP = 0.35
const NEAR_M = 240
/** two decks side by side with less than this between their pavings are one: there is no room for two parapets, and a slot would be seen through */
const ONE_DECK_M = 1.8
/** a road this far over the earth is not on a bank (m): the bake leaves the ground under a deck where it was measured */
const IN_THE_AIR = 1.8
/** two decks this near in height are one surface */
const SAME = 1.5

/**
 * The edge of a deck with another beside it, `gap` metres from paving to paving. The two meet in the middle, so there is
 * no slot between them. A wall stands there only between two ways of traffic or two heights, and only one of the two
 * builds it. `edge` is metres out from the paving.
 */
export function seam(gap: number, own: number, other: number, against: boolean, first: boolean): { edge: number; open: boolean } {
  const wall = gap > 0.3 && (against || Math.abs(own - other) > 0.5), mine = Math.abs(own - other) > 0.1 ? own > other : first
  return wall && mine ? { edge: (gap + PARAPET_M) / 2, open: false } : { edge: gap / 2 + 0.02, open: true }
}

/** a deck of a road: from where to where, and what is at its ends */
export interface Stretch { s0: number; s1: number; ends: [EndKind, EndKind]; rec: BridgeRecord | null }

export function createBridges(world: BridgeWorld, records: BridgeRecord[] | null, view: BridgeView | null = null) {
  const live = new Map<string, Live>(), byRoad = new Map<string, BridgeRecord[]>()
  /** the editor's, in place of what was read */
  let told: { areas?: readonly Area[]; items?: readonly BridgeItem[] } = {}
  const areasNow = () => told.areas ?? world.areas(), itemsNow = () => told.items ?? world.items()
  let version = 0, eye = { x: Infinity, z: Infinity }
  for (const r of records ?? []) if (r.on === 'road' && r.road) { const l = byRoad.get(r.road); if (l) l.push(r); else byRoad.set(r.road, [r]) }
  const loose = (records ?? []).filter((r) => r.on !== 'road' && (r.line?.length ?? 0) > 1)

  const site: Site = {
    earth: world.earth,
    free: (x, z, r, y) => world.levels(x, z, r, y - 0.5).every((q) => q.d >= r),
    below: (x, z, y) => { const q = world.levels(x, z, 12, y - 0.5).sort((a, b) => a.d - b.d)[0]; return q ? [q.dx, q.dz] : null },
    roadUnder: (x, z, y) => { const on = world.levels(x, z, 0.2, y).filter((q) => q.d < 0.2); return on.length ? Math.max(...on.map((q) => q.y)) : null },
  }

  // --- a road's stretches ------------------------------------------------------------------------------------------
  /** where the road `who` is a deck; without a record, where another road passes under it or the earth is far below */
  function* stretchSteps(who: number, road: BridgeRoad): Generator<void, Stretch[]> {
    const recs = byRoad.get(road.id) ?? [], known = recs.length ? recs.map((r) => [r.s[0], r.s[1], r] as const) : road.known.map(([a, b]) => [a, b, null] as const)
    const STEP = 2.5, n = Math.max(1, Math.round(road.len / STEP)), at = (i: number) => (i / n) * road.len
    const up = Array.from({ length: n + 1 }, (_, i) => road.up(at(i)))
    /** the earth that was measured lies far below: no abutment and no bank is there, whatever the map says */
    const high = (i: number) => { const q = road.at(at(i)).pos; return q.y - world.earth(q.x, q.z) > IN_THE_AIR }
    const out: Stretch[] = []
    for (const [a, b, rec] of known) {
      let i0 = Math.max(0, Math.ceil((a / road.len) * n)), i1 = Math.min(n, Math.floor((b / road.len) * n)), s0 = a, s1 = b
      // on past what the map says while the road is still in the air, as far as an abutment is out
      const most = Math.ceil(40 / STEP)
      for (let k = 0; i0 > 0 && up[i0 - 1] && (k < most || high(i0 - 1)); k++) s0 = at(--i0)
      for (let k = 0; i1 < n && up[i1 + 1] && (k < most || high(i1 + 1)); k++) s1 = at(++i1)
      if (s0 < 1.5) s0 = 0
      if (s1 > road.len - 1.5) s1 = road.len
      const had = out.find((q) => q.s1 >= s0 - 4 && q.s0 <= s1 + 4)
      if (had) { had.s0 = Math.min(had.s0, s0); had.s1 = Math.max(had.s1, s1); continue }
      out.push({ s0, s1, ends: ['earth', 'earth'], rec })
    }
    // what nobody wrote down
    for (let i = 0; i <= n; i++) {
      if (!up[i]) continue
      let j = i
      while (j < n && (up[j + 1] || up[j + 2])) j++
      const s0 = at(i), s1 = at(j)
      if (s1 - s0 > 8 && !out.some((q) => q.s0 < s1 && q.s1 > s0)) {
        let crossed = false
        for (let s = s0; s <= s1 && !crossed; s += 5) { const q = road.at(s).pos; crossed = site.roadUnder(q.x, q.z, q.y - 3) !== null }
        let air = 0
        for (let k = i; k <= j && !crossed; k++) if (high(k)) air++
        if (crossed || air > (j - i + 1) / 2) out.push({ s0, s1, ends: ['earth', 'earth'], rec: null })
      }
      i = j + 1
    }
    // an abutment that would stand in a road below goes on until it is past it, or is not one
    for (const q of out) for (const end of [0, 1] as const) {
      yield
      const row = rowsOf(who, road, q.rec), dir = end ? 1 : -1
      const clear = (s: number) => { const r = row(s); return [r.l, (r.l + r.r) / 2, r.r].every((u) => [-1.4, 0].every((b) => world.levels(r.x + r.rx * u - r.rz * b * dir, r.z + r.rz * u + r.rx * b * dir, 0.6, Math.min(r.yl, r.yr) - 2.5).length === 0)) }
      const s0 = end ? q.s1 : q.s0
      if (clear(s0)) continue
      if (s0 <= 0 || s0 >= road.len) { q.ends[end] = end ? 'joint' : 'deck'; continue }
      let d = 1
      while (d < 20 && !clear(Math.min(road.len, Math.max(0, s0 + dir * d)))) d++
      if (d < 20) { if (end) q.s1 = Math.min(road.len, s0 + d); else q.s0 = Math.max(0, s0 - d) } else q.ends[end] = 'joint'
    }
    // not what lies inside a bigger road's deck, which holds it up
    const cut: Stretch[] = []
    for (const q of out) {
      yield
      let from: number | null = null
      const row = rowsOf(who, road, q.rec), m = Math.max(2, Math.ceil((q.s1 - q.s0) / 3))
      const inside = (s: number) => { const r = row(s); return r.held && r.ol && r.or }
      for (let k = 0; k <= m + 1; k++) {
        const s = q.s0 + ((q.s1 - q.s0) * Math.min(k, m)) / m, gone = k > m || inside(s)
        if (!gone && from === null) from = s
        if (gone && from !== null) {
          const to = k > m ? q.s1 : s
          if (to - from > 3) cut.push({ s0: from, s1: to, rec: q.rec, ends: [from > q.s0 + 0.1 || q.ends[0] === 'joint' ? 'joint' : q.ends[0] === 'deck' ? 'deck' : endOf(who, road, q.s0, 0), to < q.s1 - 0.1 || q.ends[1] === 'joint' ? 'joint' : endOf(who, road, q.s1, 1)] })
          from = null
        }
      }
    }
    return cut
  }
  /** the earth, or the end of the road up in the air, where the next one takes over */
  function endOf(who: number, road: BridgeRoad, s: number, end: 0 | 1): EndKind {
    if (end ? s < road.len - 1.6 : s > 1.6) return 'earth'
    const p = road.at(s).pos
    if (!road.up(end ? road.len : 0)) return 'earth'
    const on = world.levels(p.x, p.z, 1, Infinity).some((q) => q.who !== who && Math.abs(q.y - p.y) < SAME && q.d < 0.5)
    return end && on ? 'joint' : 'deck'
  }

  /** the cut across a road at any metre, on the straight lines its asphalt is drawn with */
  function rowsOf(who: number, road: BridgeRoad, rec: BridgeRecord | null): (s: number) => Row {
    type Knot = { x: number; z: number; rx: number; rz: number; pl: number; pr: number; yl: number; yr: number }
    const knots = new Map<number, Knot>(), lies = world.lies(who)
    const knot = (k: number): Knot => {
      let q = knots.get(k)
      if (q) return q
      const s = Math.min(road.len, k * road.step), { pos, dir } = road.at(s), l = Math.hypot(dir.x, dir.z) || 1, rx = -dir.z / l, rz = dir.x / l, h = road.half(s), o = road.off(s), pl = o - h, pr = o + h
      const y = (u: number) => (lies ? lies(pos.x + rx * u, pos.z + rz * u, pos.y) : pos.y)
      knots.set(k, q = { x: pos.x, z: pos.z, rx, rz, pl, pr, yl: y(pl), yr: y(pr) })
      return q
    }
    const wl = rec?.walk?.left ?? 0, wr = rec?.walk?.right ?? 0, side = (w: number) => (w > 0 ? 0.3 + w : PARAPET_GAP) + PARAPET_M, last = Math.ceil(road.len / road.step)
    const rows = new Map<number, Row>()
    return (s) => {
      const had = rows.get(s)
      if (had) return had
      const k = Math.min(last - 1, Math.max(0, Math.floor(s / road.step))), a = knot(k), b = knot(k + 1), s0 = k * road.step, s1 = Math.min(road.len, s0 + road.step), t = Math.min(1, Math.max(0, (s - s0) / Math.max(0.01, s1 - s0)))
      const m = (key: keyof Knot) => a[key] + (b[key] - a[key]) * t
      let rx = m('rx'), rz = m('rz')
      const l = Math.hypot(rx, rz) || 1
      rx /= l; rz /= l
      const q: Row = { s, x: m('x'), z: m('z'), rx, rz, pl: m('pl'), pr: m('pr'), yl: m('yl'), yr: m('yr'), l: 0, r: 0, wl, wr, ol: false, or: false, held: false }
      q.l = q.pl - side(wl)
      q.r = q.pr + side(wr)
      const over = (u: number, y: number, reach: number, big: boolean) => world.levels(q.x + q.rx * u, q.z + q.rz * u, reach, Infinity).some((v) => v.who !== who && v.d < reach && Math.abs(v.y - y) < SAME && (!big || world.outranks(v.who, who)))
      q.ol = over(q.l + 0.15, q.yl, 0.3, false)
      q.or = over(q.r - 0.15, q.yr, 0.3, false)
      const beside = (u: number, y: number) => world.levels(q.x + q.rx * u, q.z + q.rz * u, ONE_DECK_M, Infinity).filter((v) => v.who !== who && v.d > 0 && v.d < ONE_DECK_M && Math.abs(v.y - y) < SAME && Math.abs(v.dx * q.rx + v.dz * q.rz) < 0.35 * Math.hypot(v.dx, v.dz)).sort((m, n) => m.d - n.d || m.who - n.who)[0]
      const meet = (u: number, y: number) => { const v = beside(u, y); return v && seam(v.d, y, v.y, !(road.oneway && world.road(v.who)?.oneway && v.dx * q.rz - v.dz * q.rx > 0), world.outranks(who, v.who)) }
      const ml = wl > 0 ? null : meet(q.pl, q.yl), mr = wr > 0 ? null : meet(q.pr, q.yr)
      if (ml) { q.l = q.pl - ml.edge; q.ol = ml.open }
      if (mr) { q.r = q.pr + mr.edge; q.or = mr.open }
      q.il = q.ol && over(q.pl, q.yl, 0, false)
      q.ir = q.or && over(q.pr, q.yr, 0, false)
      q.held = over((q.pl + q.pr) / 2, (q.yl + q.yr) / 2, 0, true)
      rows.set(s, q)
      return q
    }
  }

  const merged = (zones: [number, number][], gap: number) => { const out: [number, number][] = []; for (const [a, b] of zones.sort((p, q) => p[0] - q[0])) { const l = out[out.length - 1]; if (l && a - l[1] < gap) l[1] = Math.max(l[1], b); else out.push([a, b]) } return out }

  function factsOf(on: BridgeFacts['on'], highway: string | null, rec: BridgeRecord | null, s0: number, s1: number, row: (s: number) => Row): BridgeFacts {
    let high = 0, turn = 0, width = 0
    const zones: [number, number][] = [], n = Math.max(2, Math.ceil((s1 - s0) / 5))
    let radius = Infinity
    for (let k = 0, was: Row | null = null; k <= n; k++) {
      const q = row(s0 + ((s1 - s0) * k) / n), y = (q.yl + q.yr) / 2
      high = Math.max(high, y - world.earth(q.x, q.z))
      width = Math.max(width, q.r - q.l)
      if (was) { const d = Math.asin(Math.min(1, Math.abs(q.rx * was.rz - q.rz * was.rx))); turn = turn * 0.6 + d * 0.4; if (turn > 1e-3 && k > 3) radius = Math.min(radius, (s1 - s0) / n / turn) }
      was = q
      if (!rec) { const r = site.roadUnder(q.x, q.z, y - 3); if (r !== null) zones.push([q.s - 4, q.s + 4]) }
    }
    for (const u of rec?.under ?? []) if (u.on === 'road' || u.on === 'rail') zones.push([u.s[0], u.s[1]])
    const longest = (z: [number, number][]) => Math.max(0, ...z.map(([a, b]) => Math.min(b, s1) - Math.max(a, s0)))
    return { on, highway, length: s1 - s0, width, high, need: longest(merged(zones, 3.2)), water: longest(merged((rec?.under ?? []).filter((u) => u.on === 'water').map((u) => [u.s[0], u.s[1]]), 2)), radius, tags: rec?.tags ?? {} }
  }

  // --- built, and in the world ---------------------------------------------------------------------------------------
  const arraysOf = (a: Shape, b: Shape): BridgeArrays | null => {
    const pos = a.pos.concat(b.pos), nor = a.nor.concat(b.nor), col = a.col.concat(b.col)
    if (!pos.length) return null
    // a square root and back would be finer in the dark; the shader reads these as they are
    return { pos: Float32Array.from(pos), nor: Int8Array.from(nor, (v) => Math.round(v * 127)), col: Uint16Array.from(col, (v) => Math.round(Math.min(1, v) * 65535)) }
  }
  function drop(key: string): void {
    const q = live.get(key)
    if (!q) return
    q.drawn?.free()
    live.delete(key)
  }
  type Bank = ((end: 0 | 1, u: number) => number | null) | undefined
  function* shapeSteps(deck: Deck, step: number, bank: Bank) {
    const plan = planBridge(deck, site)
    yield
    const parts = buildBridge(deck, plan, site, { step, bank })
    yield
    const far = arraysOf(parts.stone, parts.steel)
    yield
    return { plan, parts, far, near: arraysOf(parts.nearStone, parts.nearSteel) }
  }
  type Made = ReturnType<typeof shapeSteps> extends Generator<unknown, infer R> ? R : never
  function raise(key: string, id: string, deck: Deck, step: number, bank: Bank, first?: Made): void {
    drop(key)
    const make = (made: Made = drain(shapeSteps(deck, step, bank))) => {
      const { plan, parts, far } = made
      const p = parts.solid.pos, positions = new Float32Array(p.length)
      for (let i = 0; i < p.length; i += 3) { positions[i] = p[i]; positions[i + 1] = -p[i + 2]; positions[i + 2] = p[i + 1] }
      return { far, drawn: view?.add(id, far, made.near) ?? null, piers: plan.piers.length, tris: [parts.stone, parts.steel, parts.nearStone, parts.nearSteel].reduce((n, s) => n + s.tris, 0),
        solid: p.length ? { key: `bridge:${key}:${++version}`, positions, indices: Uint32Array.from({ length: p.length / 3 }, (_, i) => i) } : null }
    }
    const { far, ...made } = make(first), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    far?.pos.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v) })
    const [cx, cy, cz] = lo.map((v, k) => (far ? (v + hi[k]) / 2 : 0)), r = far ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 : 0
    const q: Live = { id, design: deck.design, facts: deck.facts, at: [cx, cy, cz], r, s: [deck.s0, deck.s1], ...made, seen: -1, asleep: false, used: -Infinity, wake: () => { const { far: _, ...again } = make(); Object.assign(q, again, { asleep: false, seen: -1 }) },
      line: Array.from({ length: Math.max(2, Math.ceil((deck.s1 - deck.s0) / 10) + 1) }, (_, i) => i).map((i, _, l) => { const c = deck.row(deck.s0 + ((deck.s1 - deck.s0) * i) / (l.length - 1)); return [c.x, -c.z] }), half: deck.facts.width / 2 }
    live.set(key, q)
    look(q)
  }
  /** how far off a bridge is, and how far it can be seen */
  const offOf = (q: Live) => Math.max(0, Math.hypot(q.at[0] - eye.x, q.at[2] - eye.z) - q.r), sightOf = (q: Live) => 900 + q.r * 22
  /** a long drive goes past a thousand bridges: one well out of sight keeps its place and gives back its triangles */
  function rest(q: Live): void {
    q.drawn?.free()
    q.drawn = null; q.solid = null; q.asleep = true; q.seen = 0
  }
  /** the nearest one that is in sight again, one a frame */
  let sleepers = false
  function wakeOne(): void {
    if (!sleepers) return
    let best: Live | null = null, least = Infinity
    for (const q of live.values()) if (q.asleep) { const d = offOf(q); if (d < sightOf(q) && d < least) { best = q; least = d } }
    if (!best) { sleepers = false; return }
    best.wake()
    look(best)
  }
  function look(q: Live): void {
    const d = offOf(q), far = sightOf(q), seen = !Number.isFinite(d) || d < NEAR_M ? 2 : d < far ? 1 : 0
    if (q.asleep) { if (seen) sleepers = true; return }
    if (Number.isFinite(d) && d > far * 1.25 && performance.now() - q.used > 10_000) { rest(q); return }
    if (seen === q.seen) return
    q.seen = seen
    q.drawn?.show(seen)
  }

  const planned = new Map<number, Stretch[]>()
  const keysOf = new Map<number, Set<string>>()
  /** the stretches of a road worth a look, and the circle round each: what has to be here before it is built */
  const stretchesOf = (who: number) => drain(stretchesOfSteps(who))
  function* stretchesOfSteps(who: number): Generator<void, (Stretch & { x: number; z: number; r: number })[]> {
    const road = world.road(who)
    if (!road) return []
    const recs = byRoad.get(road.id)
    if (!recs && !road.known.length && !anyUp(road)) return []
    let list = planned.get(who)
    if (!list) planned.set(who, list = yield* stretchSteps(who, road))
    return list.map((q) => { const p = road.at((q.s0 + q.s1) / 2).pos; return { ...q, x: p.x, z: p.z, r: (q.s1 - q.s0) / 2 + 30 } })
  }
  const anyUp = (road: BridgeRoad) => { for (let s = 0; s <= road.len; s += 5) if (road.up(s)) return true; return false }

  /** what the rules make of a stretch, before a person's word: its facts, with the bigger deck it runs into */
  const natural = new Map<string, BridgeFacts>()
  const plain = (who: number) => { for (const k of natural.keys()) if (k.startsWith(`${who}@`)) natural.delete(k) }
  function* naturalSteps(who: number, road: BridgeRoad, q: Stretch, row: (s: number) => Row, deep = 0): Generator<void, BridgeFacts> {
    const key = `${who}@${Math.round(q.s0)}`, had = natural.get(key)
    if (had) return had
    const facts = factsOf('road', road.highway, q.rec, q.s0, q.s1, row), shut = shutOf(q)
    yield
    if (facts.need > 0) facts.need = longestGap({ s0: q.s0, s1: q.s1, ends: q.ends, row, design: designBridge(facts, { type: 'beam' }), facts, shut }, site)
    yield
    facts.joins = deep < 5 ? yield* joinsSteps(who, q, row, deep) : null
    natural.set(key, facts)
    return facts
  }
  const shutOf = (q: Stretch) => { const shut = (q.rec?.under ?? []).filter((u) => u.on === 'rail' || u.on === 'path').map((u) => [u.s[0] - 1.6, u.s[1] + 1.6]); return (s: number) => shut.some(([a, b]) => s > a && s < b) }
  function* joinsSteps(who: number, q: Stretch, row: (s: number) => Row, deep: number): Generator<void, BridgeFacts['joins']> {
    const n = Math.max(2, Math.ceil((q.s1 - q.s0) / 6)), met = new Map<number, { n: number; r: Row }>()
    for (let k = 0; k <= n; k++) {
      const r = row(q.s0 + ((q.s1 - q.s0) * k) / n)
      if (!r.ol && !r.or) continue
      for (const [u, y] of [[r.l + 0.15, r.yl], [r.r - 0.15, r.yr]]) for (const v of world.levels(r.x + r.rx * u, r.z + r.rz * u, 0.3, Infinity)) if (v.who !== who && v.d < 0.3 && Math.abs(v.y - y) < SAME && world.outranks(v.who, who)) { const m = met.get(v.who); if (m) m.n++; else met.set(v.who, { n: 1, r }) }
    }
    const [big, at] = [...met].sort((a, b) => b[1].n - a[1].n)[0] ?? []
    const road = big === undefined ? null : world.road(big)
    if (big === undefined || !at || !road) return null
    yield
    for (const p of stretchesOf(big)) {
      yield
      const line = rowsOf(big, road, p.rec)
      for (let s = p.s0; s <= p.s1; s += 6) { const c = line(s); if (Math.hypot(c.x - at.r.x, c.z - at.r.z) < c.r - c.l + 6) { const { type, colour } = designBridge(yield* naturalSteps(big, road, p, line, deep + 1)); return { type, colour } } }
    }
    return null
  }

  /** build (or build again) the bridges of one road that touch s0 … s1 */
  const buildRoad = (who: number, from = -Infinity, to = Infinity): void => drain(buildRoadSteps(who, from, to))()
  /**
   * The same in steps: a bridge is up to a quarter of a second of work. Nothing in the world changes until the function
   * it ends with is called, which puts all of it there at once. `bent`: the road has moved between these metres, and
   * what stands there now stays until then.
   */
  function* buildRoadSteps(who: number, from = -Infinity, to = Infinity, bent?: readonly [number, number]): Generator<void, () => void> {
    const road = world.road(who)
    if (!road) return () => {}
    plain(who)
    planned.delete(who) // the neighbours may have come since it was asked
    const ready: ((mine: Set<string>) => void)[] = []
    for (const q of yield* stretchesOfSteps(who)) {
      if (q.s1 < from || q.s0 > to) continue
      yield
      const key = `${road.id}@${Math.round(q.s0)}`
      const there = () => { const had = from === -Infinity ? undefined : live.get(key); return !!had && !(bent && had.s[1] >= bent[0] && had.s[0] <= bent[1]) }
      if (there()) continue
      const row = rowsOf(who, road, q.rec), facts = yield* naturalSteps(who, road, q, row), mid = road.at((q.s0 + q.s1) / 2).pos
      const id = q.rec?.id ?? key
      const design = designBridge(facts, sayOf(id, mid.x, -mid.z, areasNow(), itemsNow()))
      const deck: Deck = { s0: q.s0, s1: q.s1, ends: q.ends, row, design, facts, shut: shutOf(q) }
      const bank: Bank = (end, u) => {
        const r = row(end ? q.s1 : q.s0), back = end ? 1 : -1
        return world.bank(r.x + r.rx * u + r.rz * back, r.z + r.rz * u - r.rx * back)
      }
      yield
      let first: Made | undefined = yield* shapeSteps(deck, road.step, bank)
      // (`bank` lives as long as the bridge and keeps all that was named beside it: its shapes, as plain numbers, were 110 MB after five jumps)
      ready.push((mine) => { if (!there()) { raise(key, id, deck, road.step, bank, first); mine.add(key) } first = undefined })
    }
    return () => {
      if (bent) forgetRoad(who, bent[0], bent[1])
      let mine = keysOf.get(who)
      if (!mine) keysOf.set(who, mine = new Set())
      for (const put of ready) put(mine)
    }
  }
  /** a road was bent since its bridges were built, between these metres */
  function forgetRoad(who: number, from = -Infinity, to = Infinity): void {
    plain(who)
    planned.delete(who)
    const keys = keysOf.get(who)
    for (const k of [...(keys ?? [])]) { const q = live.get(k); if (!q || (q.s[1] >= from && q.s[0] <= to)) { drop(k); keys!.delete(k) } }
  }

  // --- the bridges that are nobody's road: footways, drives, railways ------------------------------------------------
  function lineRows(rec: BridgeRecord): { row: (s: number) => Row; len: number } {
    const line = rec.line!, cum = [0]
    for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
    const len = cum[cum.length - 1], half = (rec.width ?? 2.4) / 2, extra = rec.on === 'path' ? 0.2 : 0.5
    const normal = (i: number): [number, number] => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, (b[0] - a[0]) / l] }
    return { len, row: (s) => {
      let k = 1
      while (k < line.length - 1 && cum[k] < s) k++
      const t = Math.min(1, Math.max(0, (s - cum[k - 1]) / Math.max(1e-6, cum[k] - cum[k - 1]))), a = line[k - 1], b = line[k], na = normal(k - 1), nb = normal(k), m = (p: number, q: number) => p + (q - p) * t
      let rx = m(na[0], nb[0]), rz = m(na[1], nb[1])
      const l = Math.hypot(rx, rz) || 1
      rx /= l; rz /= l
      const y = m(a[2], b[2]) + 0.05
      return { s, x: m(a[0], b[0]), z: -m(a[1], b[1]), rx, rz, pl: -half, pr: half, yl: y, yr: y, l: -half - extra, r: half + extra, wl: 0, wr: 0, ol: false, or: false, held: false }
    } }
  }
  function buildLoose(rec: BridgeRecord): void {
    const { row, len } = lineRows(rec), facts = factsOf(rec.on, rec.class ?? null, rec, 0, len, row)
    const design = designBridge(facts, sayOf(rec.id, rec.at[0], rec.at[1], areasNow(), itemsNow()))
    raise(rec.id, rec.id, { s0: 0, s1: len, ends: ['earth', 'earth'], row, design, facts, shut: (s) => (rec.under ?? []).some((u) => (u.on === 'rail' || u.on === 'path') && s > u.s[0] - 0.8 && s < u.s[1] + 0.8) }, 6, undefined)
  }

  /** the decks of paths and railways, by their middles, for what is laid along them */
  const rows = loose.map((rec) => { const xs = rec.line!.map((p) => p[0]), ys = rec.line!.map((p) => p[1]), pad = (rec.width ?? 3) / 2 + 1; return { rec, box: [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad] } })
  /** does a line that runs (ux, uy) go along a bridge and not across it? Not known is yes */
  const along = (dx: number, dy: number, ux?: number, uy?: number, by = 0.6) => ux === undefined || uy === undefined || Math.abs(dx * ux + dy * uy) >= by * Math.hypot(dx, dy) * Math.hypot(ux, uy)
  /** the height of a path's or a railway's deck at a point of the map (x east, y north), or null */
  function deckAt(x: number, y: number, ux?: number, uy?: number): number | null {
    let best: number | null = null
    for (const { rec, box } of rows) {
      if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) continue
      const l = rec.line!, w = (rec.width ?? 3) / 2 + 0.6
      for (let i = 1; i < l.length; i++) {
        const a = l[i - 1], b = l[i], dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy
        const t = q > 0 ? ((x - a[0]) * dx + (y - a[1]) * dy) / q : 0
        if (!along(dx, dy, ux, uy)) continue
        if (t < -0.02 || t > 1.02 || Math.abs((x - a[0]) * dy - (y - a[1]) * dx) > w * Math.sqrt(q)) continue
        const z = a[2] + (b[2] - a[2]) * t + 0.05
        if (best === null || z > best) best = z
      }
    }
    return best
  }
  /** the walk of a road's bridge at a point: a little under it, for the bridge has its own */
  const walked = (records ?? []).filter((r) => r.walk && r.road)
  /** a walk on the ground may run right under the deck: only the bridge's own one is on it */
  const itsWalk = (r: BridgeRecord, x: number, y: number) => !!r.walk_at?.some((l) => l.some((b, i) => {
    const a = l[Math.max(0, i - 1)], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)))
    return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y) < 0.6
  }))
  function walkAt(x: number, y: number, ux?: number, uy?: number): number | null {
    for (const r of walked) {
      // (0.9: a walk of a road runs as the road does; a path at 45 degrees goes under it)
      if (r.walk_at) continue // it is known which walk it is, and that is not drawn (ownWalk): what else comes by here is on the ground
      if (Math.hypot(x - r.at[0], y - r.at[1]) > (r.length ?? r.s[1] - r.s[0]) / 2 + 12) continue
      for (const q of world.levels(x, -y, 6)) if (world.road(q.who)?.id === r.road && along(q.dx, -q.dz, ux, uy, 0.9) && q.y - world.earth(x, -y) > 2.5) return q.y - 0.4
    }
    return null
  }
  /** is this point of a mapped walk on a road's bridge? The bridge has built it, as wide as it is and at its height */
  const ownWalk = (x: number, y: number): boolean => walked.some((r) => Math.hypot(x - r.at[0], y - r.at[1]) < (r.length ?? r.s[1] - r.s[0]) / 2 + 30 && itsWalk(r, x, y))
  const walkRows = new Map<BridgeRecord, { row: (s: number) => Row; s0: number; s1: number } | null>()
  /** where that walk is on the bridge as built, x east and y north: the map has it where its road is not so wide */
  const onWalk = (x: number, y: number): [number, number] | null => {
    for (const r of walked) {
      if (Math.hypot(x - r.at[0], y - r.at[1]) > (r.length ?? r.s[1] - r.s[0]) / 2 + 30 || !itsWalk(r, x, y)) continue
      let to = walkRows.get(r)
      if (to === undefined) {
        const on = world.levels(r.at[0], -r.at[1], 6).find((q) => world.road(q.who)?.id === r.road), road = on && world.road(on.who)
        if (!road) continue // not here yet
        walkRows.set(r, to = { row: rowsOf(on.who, road, r), s0: Math.max(0, r.s[0]), s1: Math.min(road.len, r.s[1]) })
      }
      if (!to) continue
      let best: Row | null = null, near = Infinity
      for (let s = to.s0; s <= to.s1; s += 1) { const q = to.row(s), d = Math.abs((x - q.x) * q.rz - (-y - q.z) * q.rx); if (d < near && Math.hypot(x - q.x, -y - q.z) < 30) { near = d; best = q } }
      if (!best || near > 1.5) return null // past its end
      const right = (x - best.x) * best.rx + (-y - best.z) * best.rz > (best.pl + best.pr) / 2, w = right ? best.wr : best.wl
      if (!w) return null
      const u = right ? best.pr + 0.3 + w / 2 : best.pl - 0.3 - w / 2
      return [best.x + best.rx * u, -(best.z + best.rz * u)]
    }
    return null
  }
  /** does a line pass over such a deck? Then it needs a point every few metres */
  const touches = (pts: readonly (readonly number[])[]): boolean => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]) } return rows.some(({ box }) => x0 < box[2] && x1 > box[0] && y0 < box[3] && y1 > box[1]) }

  return {
    loose,
    /** `bridges.json` was there */
    known: !!records,
    recordsOf: (road: string): readonly BridgeRecord[] => byRoad.get(road) ?? [],
    /** for probes: the cut across a road at `s` */
    rowOf: (who: number, s: number): Row | null => { const road = world.road(who); return road && rowsOf(who, road, byRoad.get(road.id)?.find((r) => s >= r.s[0] && s <= r.s[1]) ?? null)(s) },
    stretchesOf, buildRoad, buildRoadSteps, buildLoose, forgetRoad, deckAt: (x: number, y: number, ux?: number, uy?: number) => deckAt(x, y, ux, uy) ?? walkAt(x, y, ux, uy), touches, ownWalk, onWalk,
    /** once a frame: what is near enough to be seen, and to be seen closely */
    follow(x: number, z: number): void {
      wakeOne()
      if (Math.hypot(x - eye.x, z - eye.z) < 15) return
      eye = { x, z }
      for (const q of live.values()) look(q)
    },
    solidsNear(x: number, z: number, r: number): { key: string; positions: Float32Array; indices: Uint32Array }[] {
      const out = []
      for (const q of live.values()) if (Math.hypot(q.at[0] - x, q.at[2] - z) < q.r + r) { q.used = performance.now(); if (q.asleep) { q.wake(); look(q) } if (q.solid) out.push(q.solid) }
      return out
    },
    eye: () => eye,
    /** metres from a point of the map to a bridge's edge, less than nothing on it; Infinity where there is none of that name */
    distanceTo(id: string, x: number, y: number): number {
      let best = Infinity
      for (const q of live.values()) if (q.id === id) for (let i = 1; i < q.line.length; i++) {
        const a = q.line[i - 1], b = q.line[i], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / Math.max(1e-6, dx * dx + dy * dy)))
        best = Math.min(best, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) - q.half)
      }
      return best
    },
    /** what people say has changed (the editor): the bridges it changes are built again */
    tell(now: { areas?: readonly Area[]; items?: readonly BridgeItem[] }): void {
      const was = new Map([...live.values()].map((q) => [q.id, JSON.stringify(sayOf(q.id, q.at[0], -q.at[2], areasNow(), itemsNow()))]))
      told = { ...told, ...now }
      const stale = new Set([...live.values()].filter((q) => was.get(q.id) !== JSON.stringify(sayOf(q.id, q.at[0], -q.at[2], areasNow(), itemsNow()))).map((q) => q.id))
      if (!stale.size) return
      for (const [who, keys] of [...keysOf]) {
        const mine = [...keys].map((k) => live.get(k)).filter((q): q is Live => !!q && stale.has(q.id)).map((q) => q.s)
        for (const [a, b] of mine) { for (const k of keys) { const q = live.get(k); if (q && q.s[0] === a) drop(k) } buildRoad(who, a, b) }
      }
      for (const rec of loose) if (stale.has(rec.id)) buildLoose(rec)
    },
    list: (): BuiltBridge[] => [...live.values()].map(({ id, design, facts, at, r, s, piers, tris }) => ({ id, design, facts, at, r, s, piers, tris })),
    stats() {
      const types: Record<string, number> = {}
      let tris = 0, seen = 0, near = 0, piers = 0, asleep = 0
      for (const q of live.values()) { if (q.asleep) asleep++; else tris += q.tris; types[q.design.type] = (types[q.design.type] ?? 0) + 1; piers += q.piers; if (q.seen > 0) seen++; if (q.seen > 1) near++ }
      return { built: live.size, seen, near, asleep, piers, tris, types }
    },
  }
}
export type Bridges = ReturnType<typeof createBridges>
