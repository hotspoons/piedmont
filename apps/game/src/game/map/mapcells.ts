// What the map draws, from what the bake wrote: a cell of the world as triangles, names and places.
//
// A cell is a PARTIAL MANIFEST (world/site.ts): a 1 km vector tile, a coarse tile of the pyramid's far end, or
// a square kilometre cut here from a map small enough to come whole. All three go through `buildCell`, so every
// map is drawn the same and nothing is loaded for the map that the bake did not already write.
//
// Pure: no DOM, no WebGL, no THREE but its triangulator. Runs in the map's worker and in the tests.
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'
import { Vector2 } from 'three/src/math/Vector2.js'
import { type BranchFacts, branchTwoWay, branchWidthLanes } from '../../world/farroads'

type P = number[]
type Ring = P[]
export interface MapRoad extends BranchFacts { ref?: string | null; coords: [number, number, number][]; elev_s?: [number, number][] | null; length_m?: number }
/** the layers of a manifest the map reads */
export interface MapPart {
  branches?: MapRoad[]
  stubs?: { highway: string; name?: string | null; lanes?: number; oneway?: string | null; coords: P[] }[]
  driveways?: { service?: string; width_m?: number; coords: P[] }[]
  trails?: { width_m?: number; coords: P[] }[]
  rail?: { width_m?: number; coords: P[] }[]
  buildings?: { ring: Ring; area_m2?: number; height_m?: number }[]
  landuse?: { class: string; ring: Ring; area_m2?: number; name?: string | null }[]
  parking?: { ring: Ring; holes?: Ring[]; area_m2?: number }[]
  water?: { lines?: { pts: P[]; width_m?: number; culvert?: boolean; name?: string | null }[]; areas?: { ring: Ring; area_m2?: number; name?: string | null }[] } | null
  pois?: { x: number; y: number; kind: string; name?: string | null }[]
}

// ---- how each kind of line is drawn --------------------------------------------------------------

/** `min`: never thinner, CSS px. `from`: the scale (px a metre) at which it begins to show, and is all there at twice that */
export interface LineStyle { colour: string; min: number; from: number }
export const LINES = {
  stream: { colour: '#234a61', min: 1, from: 0.02 },
  trail: { colour: '#4a5148', min: 0.8, from: 0.35 },
  rail: { colour: '#6d6474', min: 1.2, from: 0.02 },
  service: { colour: '#4b5157', min: 0.9, from: 0.3 },
  street: { colour: '#7f868b', min: 1.1, from: 0.045 },
  collector: { colour: '#959b9e', min: 1.5, from: 0.018 },
  avenue: { colour: '#b0b3b1', min: 2, from: 0 },
  highway: { colour: '#cfcec6', min: 2.6, from: 0 },
  ramp: { colour: '#b9b9b3', min: 1.4, from: 0.03 },
  route: { colour: '#ffc533', min: 5, from: 0 },
} satisfies Record<string, LineStyle>
export type LineKind = keyof typeof LINES
export const LINE_KINDS = Object.keys(LINES) as LineKind[]
/** the dark edge that keeps two pale roads apart, and what a bridge throws under itself */
export const CASING = '#14171a'
export const FILLS = { built: '#23272b', green: '#212c25', wood: '#1e2a22', lot: '#2a2e33', water: '#234a61' } as const
export type FillKind = keyof typeof FILLS
export const FILL_KINDS = Object.keys(FILLS) as FillKind[]
export const GROUND = '#1b1f22'

export function lineOf(highway: string | null | undefined): LineKind {
  switch (highway) {
    case 'motorway': case 'trunk': return 'highway'
    case 'motorway_link': case 'trunk_link': case 'primary_link': case 'secondary_link': case 'tertiary_link': return 'ramp'
    case 'primary': case 'secondary': return 'avenue'
    case 'tertiary': return 'collector'
    case 'service': case 'track': return 'service'
    default: return 'street'
  }
}
const GREEN = new Set(['grass', 'meadow', 'recreation_ground', 'religious', 'cemetery', 'village_green', 'orchard', 'vineyard', 'farmland', 'park', 'golf_course', 'pitch'])
const BUILT = new Set(['retail', 'commercial', 'industrial', 'construction', 'railway', 'military', 'garages'])
export const fillOf = (cls: string): FillKind | null => (cls === 'forest' || cls === 'wood' ? 'wood' : GREEN.has(cls) ? 'green' : BUILT.has(cls) ? 'built' : null)

// ---- the drawing of a cell -----------------------------------------------------------------------

/** floats a vertex of a line: x, y, z, the way out from the middle (2), half the width, the kind, 1 for a bridge's edge */
export const LINE_FLOATS = 8
export interface Mesh { v: Float32Array; i: Uint32Array }
export interface NameAt { text: string; x: number; y: number; /** the way the street runs, radians */ a: number; /** metres of it that are straight enough to write along */ room: number; rank: number; kind: 'road' | 'area' | 'water' }
export interface PlaceAt { x: number; y: number; icon: PlaceIcon; name: string; rank: number }
export interface Cell {
  /** what every vertex is told from, site metres */
  ox: number
  oy: number
  /** x, y, kind */
  fills: Mesh
  /** x, y, z, shade */
  blocks: Mesh
  /** water and rail and paths, under the buildings */
  under: Mesh
  /** the roads by weight, least first: each its own run so a neighbour's lane never lies over this cell's motorway */
  roads: Mesh
  runs: [number, number][]
  decks: Mesh
  names: NameAt[]
  places: PlaceAt[]
  /** the square it answers for, and how far its drawing really reaches: a wood starts here and ends three squares on */
  box: [number, number, number, number]
  reach: [number, number, number, number]
}

/** drawn in this order over the whole map before the next */
export const RUNS: LineKind[][] = [['service'], ['street'], ['collector', 'ramp'], ['avenue'], ['highway']]
const LANE = 3.6

class Out {
  v: number[] = []
  i: number[] = []
  readonly n: number
  constructor(n: number) { this.n = n }
  get at(): number { return this.v.length / this.n }
  mesh(): Mesh { return { v: new Float32Array(this.v), i: new Uint32Array(this.i) } }
}

/** a line as a strip, widened in the shader so that it is never too thin to see */
export function ribbon(out: Out, pts: P[], half: number, kind: number, ox: number, oy: number, o: { z?: (i: number) => number; caps?: boolean; grow?: number; /** a point with a fourth number is that wide there: a river */ own?: boolean } = {}): void {
  const n = pts.length
  if (n < 2) return
  const nx: number[] = [], ny: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dy) || 1
    nx.push(-dy / l); ny.push(dx / l)
  }
  const base = out.at, grow = o.grow ?? 0
  const put = (i: number, wx: number, wy: number) => out.v.push(pts[i][0] - ox, pts[i][1] - oy, o.z ? o.z(i) : 0, wx, wy, o.own ? (pts[i][3] ?? half * 2) / 2 : half, kind, grow)
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 2, i)
    let mx = nx[a] + nx[b], my = ny[a] + ny[b]
    const l2 = mx * mx + my * my
    // the mitre, no longer than twice the width at a hairpin
    if (l2 < 0.5) { mx = nx[b]; my = ny[b] } else { mx *= 2 / l2; my *= 2 / l2 }
    put(i, mx, my); put(i, -mx, -my)
    if (i) { const q = base + i * 2; out.i.push(q - 2, q - 1, q, q, q - 1, q + 1) }
  }
  if (o.caps === false) return
  for (const end of [0, n - 1]) {
    const k = end ? n - 2 : 0, sx = nx[k], sy = ny[k], ex = end ? sy : -sy, ey = end ? -sx : sx
    const c = out.at
    put(end, 0, 0)
    for (let j = 0; j <= 6; j++) { const t = (j / 6) * Math.PI, u = Math.cos(t), w = Math.sin(t); put(end, sx * u + ex * w, sy * u + ey * w); if (j) out.i.push(c, c + j, c + j + 1) }
  }
}

/** one line on its own, at the heights its points carry: the route */
export function strip(pts: P[], half: number, kind: LineKind, ox: number, oy: number): Mesh {
  const out = new Out(LINE_FLOATS)
  ribbon(out, pts, half, LINE_KINDS.indexOf(kind), ox, oy, { z: (i) => pts[i][2] ?? 0 })
  return out.mesh()
}

/** Douglas-Peucker: the bake has a point every ten metres, a map wants the bends */
export function simplify(pts: P[], tol: number): P[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length), stack: [number, number][] = [[0, pts.length - 1]]
  keep[0] = keep[pts.length - 1] = 1
  while (stack.length) {
    const [a, b] = stack.pop()!, [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = dx * dx + dy * dy
    let far = tol * tol, at = -1
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay, t = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2
      if (d > far) { far = d; at = i }
    }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]) }
  }
  return pts.filter((_, i) => keep[i])
}

/** the parts of a line whose stretches belong to the cell: a long road is written in every cell it crosses, and drawn once */
export function within(pts: P[], box: [number, number, number, number]): P[][] {
  const out: P[][] = []
  let run: P[] = []
  for (let i = 0; i + 1 < pts.length; i++) {
    const x = (pts[i][0] + pts[i + 1][0]) / 2, y = (pts[i][1] + pts[i + 1][1]) / 2
    if (x >= box[0] && x < box[2] && y >= box[1] && y < box[3]) { if (!run.length) run.push(pts[i]); run.push(pts[i + 1]) }
    else if (run.length) { out.push(run); run = [] }
  }
  if (run.length) out.push(run)
  return out
}

/** a line with a point at every `step` or less, and metres along it as each point's third number */
function measured(pts: P[], step: number): P[] {
  const out: P[] = [[pts[0][0], pts[0][1], 0]]
  let s = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], d = Math.hypot(bx - ax, by - ay)
    if (d < 1e-3) continue
    const n = Math.max(1, Math.ceil(d / step))
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, s + (d * k) / n])
    s += d
  }
  return out
}

/** how far a bridge stands off the drawing, metres at `s`: up over the first of it and down over the last, by how long it is */
const APPROACH = 14
export function deckHeight(s: number, a: number, b: number): number {
  const from = a - APPROACH, to = b + APPROACH, top = Math.min(7, 2 + (b - a) * 0.05)
  const d = Math.min(s - from, to - s)
  if (d <= 0) return 0
  const t = Math.min(1, d / 30)
  return top * t * t * (3 - 2 * t)
}
/** the height of a road's drawing at `s` metres along it */
export const roadLift = (runs: readonly (readonly [number, number])[] | null | undefined, s: number): number => {
  let h = 0
  for (const [a, b] of runs ?? []) h = Math.max(h, deckHeight(s, a, b))
  return h
}

export const roadHalf = (r: MapRoad): number => Math.max(2, (branchWidthLanes(r) * LANE + (branchTwoWay(r) ? 0.6 : 1.8)) / 2)

function area(ring: Ring): number {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return a / 2
}
/** a closed ring, once round, no point twice */
function clean(ring: Ring | undefined): Ring {
  const r = (ring ?? []).filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 0.05)
  while (r.length > 1 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 0.05) r.pop()
  return r
}
const flat = (ring: Ring, holes: Ring[] = []): number[][] => ShapeUtils.triangulateShape(ring.map((p) => new Vector2(p[0], p[1])), holes.map((h) => h.map((p) => new Vector2(p[0], p[1]))))
const middle = (ring: Ring): [number, number] => {
  let x = 0, y = 0, a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const c = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; a += c; x += (ring[j][0] + ring[i][0]) * c; y += (ring[j][1] + ring[i][1]) * c }
  return Math.abs(a) < 1e-6 ? [ring[0][0], ring[0][1]] : [x / (3 * a), y / (3 * a)]
}

/** a cell as it is drawn. `coarse`: a tile of the pyramid's far end, already thinned */
export function buildCell(part: MapPart, box: [number, number, number, number], coarse = false): Cell {
  const ox = (box[0] + box[2]) / 2, oy = (box[1] + box[3]) / 2
  const tol = coarse ? 4 : 0.35
  const fills = new Out(3), blocks = new Out(4), under = new Out(LINE_FLOATS), roads = new Out(LINE_FLOATS), decks = new Out(LINE_FLOATS)
  const names: NameAt[] = [], places: PlaceAt[] = []
  const kindOf = (k: LineKind) => LINE_KINDS.indexOf(k)
  const mine = (x: number, y: number) => x >= box[0] && x < box[2] && y >= box[1] && y < box[3]

  const fill = (ring0: Ring | undefined, kind: FillKind, holes: Ring[] = []) => {
    const ring = simplify(clean(ring0), 0.8)
    if (ring.length < 3) return
    const hs = holes.map((h) => clean(h)).filter((h) => h.length > 2), base = fills.at
    for (const r of [ring, ...hs]) for (const p of r) fills.v.push(p[0] - ox, p[1] - oy, FILL_KINDS.indexOf(kind))
    for (const t of flat(ring, hs)) fills.i.push(base + t[0], base + t[1], base + t[2])
  }
  // largest first, so that the park in the middle of an estate is on top of it
  const land = (part.landuse ?? []).map((l) => ({ l, kind: fillOf(l.class) })).filter((q) => q.kind).sort((a, b) => (b.l.area_m2 ?? 0) - (a.l.area_m2 ?? 0))
  for (const { l, kind } of land) {
    fill(l.ring, kind!)
    if (l.name && (l.area_m2 ?? 0) > 6000) { const [x, y] = middle(l.ring); if (mine(x, y)) names.push({ text: l.name, x, y, a: 0, room: Math.sqrt(l.area_m2!) * 1.3, rank: 3, kind: 'area' }) }
  }
  for (const p of part.parking ?? []) if ((p.area_m2 ?? 1e3) > 250) fill(p.ring, 'lot', p.holes)
  for (const w of part.water?.areas ?? []) {
    fill(w.ring, 'water')
    if (w.name && (w.area_m2 ?? 0) > 3000) { const [x, y] = middle(w.ring); if (mine(x, y)) names.push({ text: w.name, x, y, a: 0, room: Math.sqrt(w.area_m2!) * 1.6, rank: 2, kind: 'water' }) }
  }

  const lines = (list: { pts: P[]; half: number; kind: LineKind }[], out: Out) => {
    for (const l of list) for (const run of within(l.pts, box)) ribbon(out, simplify(run, tol), l.half, kindOf(l.kind), ox, oy, { own: l.kind === 'stream' })
  }
  lines((part.water?.lines ?? []).filter((w) => !w.culvert && w.pts?.length > 1).map((w) => ({ pts: w.pts, half: (w.width_m ?? 2) / 2, kind: 'stream' })), under)
  for (const w of part.water?.lines ?? []) if (w.name && !w.culvert) nameAlong(w.name, w.pts, 1, 'water')
  lines((part.trails ?? []).filter((t) => t.coords?.length > 1).map((t) => ({ pts: t.coords, half: (t.width_m ?? 1.5) / 2, kind: 'trail' })), under)
  lines((part.rail ?? []).filter((t) => t.coords?.length > 1).map((t) => ({ pts: t.coords, half: 1.1, kind: 'rail' })), under)

  // the buildings: low blocks, all alike. The roof last, so that it lies over its own walls
  for (const b of part.buildings ?? []) {
    if (!b.ring?.length || (b.area_m2 ?? 100) < 45) continue
    const at = b.ring[0]
    if (!mine(at[0], at[1])) continue
    let ring = simplify(clean(b.ring), 0.7)
    if (ring.length < 3) continue
    if (area(ring) < 0) ring = [...ring].reverse()
    const h = Math.max(3, Math.min(16, (b.height_m ?? 5) * 0.6))
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1
      // the light is over the north-west
      const shade = 0.5 + 0.22 * ((-(q[1] - p[1]) / l) * 0.6 + (-(q[0] - p[0]) / l) * 0.8), k = blocks.at
      for (const [r, z] of [[p, 0], [q, 0], [q, h], [p, h]] as [P, number][]) blocks.v.push(r[0] - ox, r[1] - oy, z, shade)
      blocks.i.push(k, k + 1, k + 2, k, k + 2, k + 3)
    }
    const k = blocks.at
    for (const p of ring) blocks.v.push(p[0] - ox, p[1] - oy, h, 1)
    for (const t of flat(ring)) blocks.i.push(k + t[0], k + t[1], k + t[2])
  }

  // the roads
  const all: MapRoad[] = [
    ...(part.branches ?? []),
    ...(part.stubs ?? []).map((s): MapRoad => ({ ...s, coords: s.coords as [number, number, number][] })),
    ...(part.driveways ?? []).map((d): MapRoad => ({ highway: 'service', lanes: Math.max(0.8, (d.width_m ?? 4) / LANE), coords: d.coords as [number, number, number][], oneway: 'no' })),
  ].filter((r) => (r.coords?.length ?? 0) > 1 && !!r.highway)
  const runs: [number, number][] = []
  const bridges: { z: number; pts: P[]; half: number; kind: number; at: (i: number) => number }[] = []
  for (const kinds of RUNS) {
    const from = roads.i.length
    for (const kind of kinds) for (const r of all) {
      if (lineOf(r.highway) !== kind) continue
      const half = roadHalf(r), elev = coarse ? [] : (r.elev_s ?? []).filter(([a, b]) => b > a)
      if (!elev.length) { for (const run of within(r.coords, box)) ribbon(roads, simplify(run, tol), half, kindOf(kind), ox, oy); continue }
      // on the ground between the bridges, and each bridge a strip of its own
      const m = measured(r.coords, 6)
      let last = 0
      const ground = (a: number, b: number) => { const g = m.filter((p) => p[2] >= a && p[2] <= b); if (g.length > 1) for (const run of within(g, box)) ribbon(roads, simplify(run, tol), half, kindOf(kind), ox, oy) }
      for (const [a, b] of elev) {
        ground(last, a - APPROACH + 7)
        last = b + APPROACH - 7
        const d = m.filter((p) => p[2] >= a - APPROACH && p[2] <= b + APPROACH)
        if (d.length < 2) continue
        const i0 = m.indexOf(d[0]), z = r.coords[Math.min(r.coords.length - 1, Math.round(((i0 + d.length / 2) / m.length) * (r.coords.length - 1)))][2] ?? 0
        for (const run of within(d, box)) bridges.push({ z, pts: run, half, kind: kindOf(kind), at: (i) => deckHeight(run[i][2], a, b) })
      }
      ground(last, Infinity)
    }
    runs.push([from, roads.i.length - from])
  }
  // the lower of two bridges first; each has its edge under it, so that the higher one cuts across
  bridges.sort((a, b) => a.z - b.z)
  for (const b of bridges) {
    ribbon(decks, b.pts, b.half, b.kind, ox, oy, { z: b.at, caps: false, grow: 1 })
    ribbon(decks, b.pts, b.half, b.kind, ox, oy, { z: b.at, caps: false })
  }

  const RANK: Partial<Record<LineKind, number>> = { highway: 9, avenue: 8, collector: 6, street: 4 }
  for (const r of all) {
    const rank = RANK[lineOf(r.highway)], text = (r.name && r.name !== '«unnamed»' ? r.name : null) ?? r.ref
    if (rank && text) nameAlong(shortStreet(text), r.coords, rank, 'road')
  }
  function nameAlong(text: string, pts: P[], rank: number, kind: 'road' | 'water') {
    if (!pts || pts.length < 2) return
    const step = coarse ? 400 : 20, m = measured(pts, step)
    // the straightest stretches, one in every so many metres
    const every = coarse ? 8 : 14
    for (let i = 0; i < m.length - 1; i += every) {
      const mid = Math.min(m.length - 1, i + (every >> 1)), c = m[mid]
      if (!mine(c[0], c[1])) continue
      let a = mid, b = mid
      const straight = () => { const p = m[a], q = m[b], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; for (let j = a + 1; j < b; j++) if (Math.abs((q[0] - p[0]) * (m[j][1] - p[1]) - (q[1] - p[1]) * (m[j][0] - p[0])) / l > (coarse ? 60 : 4)) return false; return true }
      for (let k = 0; k < 14; k++) { let grew = false; if (a > 0) { a--; if (straight()) grew = true; else a++ } if (b < m.length - 1) { b++; if (straight()) grew = true; else b-- } if (!grew) break }
      const p = m[a], q = m[b], room = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (room > 40) names.push({ text, x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, a: Math.atan2(q[1] - p[1], q[0] - p[0]), room, rank, kind })
    }
  }

  for (const p of part.pois ?? []) {
    const k = placeOf(p.kind)
    if (k && mine(p.x, p.y)) places.push({ x: p.x, y: p.y, icon: k.icon, name: p.name ?? '', rank: k.rank + (p.name ? 1 : 0) })
  }
  const reach: Cell['reach'] = [...box]
  for (let i = 0; i < fills.v.length; i += 3) { const x = fills.v[i] + ox, y = fills.v[i + 1] + oy; if (x < reach[0]) reach[0] = x; if (x > reach[2]) reach[2] = x; if (y < reach[1]) reach[1] = y; if (y > reach[3]) reach[3] = y }
  return { ox, oy, box, reach, fills: fills.mesh(), blocks: blocks.mesh(), under: under.mesh(), roads: roads.mesh(), runs, decks: decks.mesh(), names, places }
}

/** "Robert Crain Highway" on a map is "Robert Crain Hwy" */
const SHORT: Record<string, string> = { Street: 'St', Avenue: 'Ave', Road: 'Rd', Drive: 'Dr', Lane: 'Ln', Court: 'Ct', Boulevard: 'Blvd', Highway: 'Hwy', Parkway: 'Pkwy', Place: 'Pl', Circle: 'Cir', Terrace: 'Ter', Expressway: 'Expy', Northwest: 'NW', Northeast: 'NE', Southwest: 'SW', Southeast: 'SE' }
export const shortStreet = (name: string): string => { const w = name.split(' '); return w.map((x, i) => (i && SHORT[x]) || x).join(' ') }

// ---- places --------------------------------------------------------------------------------------

export type PlaceIcon = 'p-shop' | 'p-food' | 'p-cafe' | 'p-fuel' | 'p-health' | 'p-school' | 'p-worship' | 'p-park' | 'p-bank' | 'p-police' | 'p-fire' | 'p-pool' | 'p-hotel' | 'p-museum' | 'p-post' | 'p-repair' | 'p-playground' | 'p-dog' | 'p-theatre' | 'p-library'
export const PLACE_WORDS: Record<PlaceIcon, string> = {
  'p-shop': 'Shop', 'p-food': 'Food', 'p-cafe': 'Coffee', 'p-fuel': 'Fuel', 'p-health': 'Health', 'p-school': 'School', 'p-worship': 'Worship', 'p-park': 'Park', 'p-bank': 'Bank', 'p-police': 'Police',
  'p-fire': 'Fire station', 'p-pool': 'Swimming', 'p-hotel': 'Hotel', 'p-museum': 'Museum', 'p-post': 'Post office', 'p-repair': 'Repairs', 'p-playground': 'Playground', 'p-dog': 'Dogs', 'p-theatre': 'Theatre', 'p-library': 'Library',
}
const PLACES: [RegExp, PlaceIcon, number][] = [
  [/=fuel$/, 'p-fuel', 7], [/=(car_repair|car_parts|tyres)$/, 'p-repair', 5], [/=(cafe|coffee|ice_cream)$/, 'p-cafe', 4],
  [/=(restaurant|fast_food|pub|bar|food_court|biergarten)$/, 'p-food', 4], [/=(hospital|clinic|doctors|pharmacy)$/, 'p-health', 6],
  [/=(school|college|university|kindergarten|prep_school)$/, 'p-school', 5], [/=place_of_worship$/, 'p-worship', 3], [/=(park|nature_reserve|garden)$/, 'p-park', 5],
  [/=bank$/, 'p-bank', 3], [/=police$/, 'p-police', 7], [/=fire_station$/, 'p-fire', 6], [/=(swimming_pool|water_park)$/, 'p-pool', 0], [/=(hotel|motel|hostel|guest_house)$/, 'p-hotel', 5],
  [/=(museum|gallery|monument|memorial|attraction)$/, 'p-museum', 5], [/=post_office$/, 'p-post', 3], [/=playground$/, 'p-playground', 2], [/=(dog_park|veterinary)$/, 'p-dog', 2],
  [/=(theatre|cinema|arts_centre)$/, 'p-theatre', 5], [/=library$/, 'p-library', 5], [/^shop=(?!vacant|storage_rental)/, 'p-shop', 3],
]
/** which picture a point of interest gets, or none */
export function placeOf(kind: string): { icon: PlaceIcon; rank: number } | null {
  for (const [re, icon, rank] of PLACES) if (re.test(kind)) return { icon, rank }
  return null
}

// ---- a map that comes whole, cut into cells -------------------------------------------------------

export const cellBox = (size: number, x: number, y: number): [number, number, number, number] => [x * size, y * size, (x + 1) * size, (y + 1) * size]

/** the parts of a whole manifest by square, keyed "x,y": a line goes to every square it crosses, everything else to one */
export function cutCells(m: MapPart, size: number): Map<string, MapPart> {
  const out = new Map<string, MapPart>()
  const part = (x: number, y: number) => { const k = `${Math.floor(x / size)},${Math.floor(y / size)}`; let p = out.get(k); if (!p) out.set(k, (p = {})); return p }
  const push = <K extends keyof MapPart>(p: MapPart, key: K, item: unknown) => { ((p[key] ??= [] as never) as unknown[]).push(item) }
  const crossing = (pts: P[] | undefined, to: (p: MapPart) => void) => {
    const seen = new Set<MapPart>()
    // by the middles, as `within` gives them out
    for (let i = 0; i + 1 < (pts?.length ?? 0); i++) { const p = part((pts![i][0] + pts![i + 1][0]) / 2, (pts![i][1] + pts![i + 1][1]) / 2); if (!seen.has(p)) { seen.add(p); to(p) } }
  }
  for (const k of ['branches', 'stubs', 'driveways', 'trails', 'rail'] as const) for (const r of m[k] ?? []) crossing(r.coords, (p) => push(p, k, r))
  for (const k of ['buildings', 'landuse', 'parking'] as const) for (const r of m[k] ?? []) if (r.ring?.[0]) push(part(r.ring[0][0], r.ring[0][1]), k, r)
  const water = (p: MapPart) => { const w = (p.water ??= {}); w.lines ??= []; w.areas ??= []; return w as { lines: unknown[]; areas: unknown[] } }
  for (const l of m.water?.lines ?? []) crossing(l.pts, (p) => water(p).lines.push(l))
  for (const a of m.water?.areas ?? []) if (a.ring?.[0]) water(part(a.ring[0][0], a.ring[0][1])).areas.push(a)
  for (const o of m.pois ?? []) push(part(o.x, o.y), 'pois', o)
  return out
}
/** the main road of a map, which the bake keeps apart from the others */
export function spineRoad(s: { id?: string; name?: string; ref?: string; ident?: string; coords?: P[]; length_m?: number; elev_s?: [number, number][]; segments?: { tags?: Record<string, string> }[] } | null | undefined): MapRoad | null {
  if (!s?.coords?.length) return null
  const t = s.segments?.[0]?.tags ?? {}
  return { id: s.id, name: s.name ?? t.name ?? s.ident ?? null, ref: s.ref ?? t.ref ?? null, highway: t.highway ?? 'secondary', lanes: t.lanes, oneway: t.oneway, coords: s.coords as [number, number, number][], elev_s: s.elev_s, length_m: s.length_m }
}
