// What in a model is round: the shapes that could be a wheel, before anybody asks which of them are.
import { type Piece, type RigModel, type V3, cross, dot, len, sub, unit } from './model.ts'
import { isScenery, saysName } from './words.ts'

/** something round about an axis, in the model's own space and units */
export interface Round {
  at: V3
  axis: V3
  radius: number
  /** along the axis */
  width: number
  /** how round its outline is: 1 a circle, 0.71 a square */
  round: number
  pieces: number[]
  /** the node it was seen in, for its name */
  node: number
  /** a wheel by its name */
  named: boolean
  left?: boolean
  front?: boolean
}

const DIRS = 24
const SIN = Array.from({ length: DIRS }, (_, i) => Math.sin((i * Math.PI) / DIRS)), COS = Array.from({ length: DIRS }, (_, i) => Math.cos((i * Math.PI) / DIRS))
/** outlines under this are no wheel: a hexagon has 0.87, a square 0.71 */
export const ROUND = 0.84

/** a set of points seen along an axis: how round, how big, how thick. Null when it is plainly not round */
export function roundAbout(sets: Float64Array[], axis: V3, least = ROUND): Omit<Round, 'pieces' | 'node' | 'named'> | null {
  const a = unit(axis), u = unit(Math.abs(a[1]) < 0.9 ? cross(a, [0, 1, 0]) : cross(a, [1, 0, 0])), v = cross(a, u)
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, a0 = Infinity, a1 = -Infinity
  for (const p of sets) for (let i = 0; i < p.length; i += 3) {
    const x = p[i] * u[0] + p[i + 1] * u[1] + p[i + 2] * u[2], y = p[i] * v[0] + p[i + 1] * v[1] + p[i + 2] * v[2], z = p[i] * a[0] + p[i + 1] * a[1] + p[i + 2] * a[2]
    if (x < u0) u0 = x; if (x > u1) u1 = x; if (y < v0) v0 = y; if (y > v1) v1 = y; if (z < a0) a0 = z; if (z > a1) a1 = z
  }
  const w = u1 - u0, h = v1 - v0
  if (!(w > 0) || !(h > 0) || Math.min(w, h) / Math.max(w, h) < least) return null
  const cx = (u0 + u1) / 2, cy = (v0 + v1) / 2, far = new Float64Array(DIRS * 2).fill(-Infinity)
  for (const p of sets) for (let i = 0; i < p.length; i += 3) {
    const x = p[i] * u[0] + p[i + 1] * u[1] + p[i + 2] * u[2] - cx, y = p[i] * v[0] + p[i + 1] * v[1] + p[i + 2] * v[2] - cy
    for (let k = 0; k < DIRS; k++) { const d = x * COS[k] + y * SIN[k]; if (d > far[k]) far[k] = d; if (-d > far[k + DIRS]) far[k + DIRS] = -d }
  }
  let lo = Infinity, hi = 0
  for (const d of far) { if (d < lo) lo = d; if (d > hi) hi = d }
  if (lo / hi < least) return null
  const mid = (a0 + a1) / 2
  return { at: [u[0] * cx + v[0] * cy + a[0] * mid, u[1] * cx + v[1] * cy + a[1] * mid, u[2] * cx + v[2] * cy + a[2] * mid], axis: a, radius: hi, width: a1 - a0, round: lo / hi }
}

/** the direction a cloud of points is unlike in from the other two: a wheel's axle, however it is turned */
export function oddAxis(p: Float64Array): V3 {
  const n = p.length / 3, m: V3 = [0, 0, 0]
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) m[k] += p[i + k] / n
  const s = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  for (let i = 0; i < p.length; i += 3) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) s[r][c] += ((p[i + r] - m[r]) * (p[i + c] - m[c])) / n
  // Jacobi's rotations: three of them, a few times over
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  for (let sweep = 0; sweep < 8; sweep++) for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(s[a][b]) < 1e-18) continue
    const t = 0.5 * Math.atan2(2 * s[a][b], s[b][b] - s[a][a]), c = Math.cos(t), d = Math.sin(t)
    for (let k = 0; k < 3; k++) { const x = s[k][a], y = s[k][b]; s[k][a] = c * x - d * y; s[k][b] = d * x + c * y }
    for (let k = 0; k < 3; k++) { const x = s[a][k], y = s[b][k]; s[a][k] = c * x - d * y; s[b][k] = d * x + c * y }
    for (let k = 0; k < 3; k++) { const x = v[k][a], y = v[k][b]; v[k][a] = c * x - d * y; v[k][b] = d * x + c * y }
  }
  const e = [0, 1, 2].sort((a, b) => s[a][a] - s[b][b]), odd = s[e[1]][e[1]] - s[e[0]][e[0]] > s[e[2]][e[2]] - s[e[1]][e[1]] ? e[0] : e[2]
  return unit([v[0][odd], v[1][odd], v[2][odd]])
}

/** what of the model counts: not the floor it stands on, nor its coarser copies */
export function counted(model: RigModel, pieces: Piece[]): boolean[] {
  const out = model.nodes.map(() => true)
  for (const [i, n] of model.nodes.entries()) out[i] = (n.parent < 0 || out[n.parent]) && !isScenery(n.name)
  // a name that leaves nothing is no use
  return pieces.some((p) => out[p.node]) ? pieces.map((p) => out[p.node]) : pieces.map(() => true)
}

const extent = (p: Piece): number => len(sub(p.max, p.min))
/** how far below its middle something round reaches, leaning or not */
export const depth = (r: Pick<Round, 'axis' | 'radius' | 'width'>, up: V3): number => { const s = Math.min(1, Math.abs(dot(r.axis, up))); return r.radius * Math.sqrt(1 - s * s) + (r.width / 2) * s }

/** everything round, tyre and rim and disc brought together where they share an axle and a place on it */
export function roundThings(model: RigModel, pieces: Piece[], use: boolean[], size: number): Round[] {
  const out: Round[] = []
  const under = model.nodes.map(() => [] as number[]), mesh = model.nodes.map(() => [] as number[])
  for (const [i, p] of pieces.entries()) {
    if (!use[i]) continue
    mesh[p.node].push(i)
    for (let n = p.node; n >= 0; n = model.nodes[n].parent) under[n].push(i)
  }
  /** a node's own three axes, for one that stands turned */
  const own = (n: number): V3[] => { const m = model.nodes[n].world; return [0, 4, 8].map((c) => [m[c], m[c + 1], m[c + 2]] as V3).filter((a) => len(a) > 0).map(unit) }
  const look = (list: number[], node: number, extra: V3[] = []): void => {
    let min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity], n = 0
    for (const i of list) { const p = pieces[i]; n += p.points.length / 3; min = [Math.min(min[0], p.min[0]), Math.min(min[1], p.min[1]), Math.min(min[2], p.min[2])]; max = [Math.max(max[0], p.max[0]), Math.max(max[1], p.max[1]), Math.max(max[2], p.max[2])] }
    const e = sub(max, min), most = Math.max(...e)
    if (n < 6 || most < size * 0.03 || most > size * 0.7) return
    // the two longer sides of its box have to be alike, unless it stands at an angle
    const sets = list.map((i) => pieces[i].points), axes: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    let best: ReturnType<typeof roundAbout> = null
    const turned = [...own(node), ...extra].filter((a) => axes.every((b) => Math.abs(dot(a, b)) < 0.9995))
    for (const a of [...axes, ...turned]) {
      const r = roundAbout(sets, a)
      if (r && r.width <= r.radius * 1.9 && r.radius > size * 0.012 && (!best || r.round > best.round + 0.004 || (r.round > best.round - 0.004 && r.width < best.width))) best = r
    }
    if (!best) return
    const said = saidUp(model, node)
    out.push({ ...best, pieces: list, node, named: said.kind === 'wheel' && !said.disc, left: said.left, front: said.front })
  }
  for (const [i, p] of pieces.entries()) if (use[i] && p.points.length >= 18) look([i], p.node, p.points.length > 60 ? [oddAxis(p.points)] : [])
  // a wheel of many loose pieces is round only as a whole
  for (const [n, list] of under.entries()) if (list.length > 1 && list.length < 20_000) {
    // its biggest piece knows the axle best: the tyre
    const lead = (l: number[]): V3[] => [oddAxis(pieces[l.reduce((a, b) => (extent(pieces[b]) > extent(pieces[a]) ? b : a))].points)]
    if (mesh[n].length > 1 && mesh[n].length < list.length) look(mesh[n], n, lead(mesh[n]))
    look(list, n, lead(list))
  }
  return out
}
/** what the names say, its own first and then those above it: one may say `wheel` and the other `front left` */
export function saidUp(model: RigModel, node: number): ReturnType<typeof saysName> {
  const out: ReturnType<typeof saysName> = {}
  for (let i = node, n = 0; i >= 0 && n < 6; i = model.nodes[i].parent, n++) {
    const s = saysName(model.nodes[i].name)
    if (out.kind === undefined && s.kind) { out.kind = s.kind; out.disc = s.disc } else if (s.kind === 'not') out.kind = 'not'; else if (out.disc && s.kind === 'wheel' && !s.disc) out.disc = false
    out.front ??= s.front
    out.left ??= s.left
  }
  return out
}

/** those that share an axle and a place on it are one wheel: the biggest first, and what is smaller goes to it */
export function together(all: Round[]): Round[] {
  const out: Round[] = []
  for (const r of [...all].sort((a, b) => b.radius - a.radius || b.round - a.round)) {
    const home = out.find((g) => {
      if (Math.abs(dot(g.axis, r.axis)) < 0.94) return false
      const d = sub(r.at, g.at), along = dot(d, g.axis), off = len(sub(d, [g.axis[0] * along, g.axis[1] * along, g.axis[2] * along]))
      const gap = Math.abs(along) - (g.width + r.width) / 2
      return off < g.radius * 0.16 && gap < g.radius * 0.12
    })
    if (!home) { out.push({ ...r, pieces: [...r.pieces] }); continue }
    // a second tyre beside the first widens the wheel; a hub that sticks out does not
    if (r.radius > home.radius * 0.8) {
      const d = dot(sub(r.at, home.at), home.axis), lo = Math.min(-home.width / 2, d - r.width / 2), hi = Math.max(home.width / 2, d + r.width / 2)
      home.at = [0, 1, 2].map((k) => home.at[k] + home.axis[k] * ((lo + hi) / 2)) as V3
      home.width = hi - lo
    }
    const had = new Set(home.pieces)
    for (const i of r.pieces) if (!had.has(i)) home.pieces.push(i)
    home.round = Math.max(home.round, r.radius > home.radius * 0.8 ? r.round : 0)
    home.named ||= r.named
    home.left ??= r.left
    home.front ??= r.front
  }
  return out
}
