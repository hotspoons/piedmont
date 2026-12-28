// A model as the wheel finder sees it: a tree of named nodes and their triangles, and those triangles taken apart
// into the pieces that hang together.
//
// Arithmetic only. No page, no renderer, no physics and nothing imported, so that the page, the services and a core
// in another language can do the same with the same file. What reads a file into this is glbtree.ts; what makes it from
// a scene the renderer has loaded is rigdraw.ts.

export type V3 = [number, number, number]

/** triangles of one node, all of one material */
export interface RigPrim {
  /** x, y, z of every corner, in the node's own space */
  positions: ArrayLike<number>
  index?: ArrayLike<number> | null
  material?: string
}
export interface RigNode {
  /** how a vehicle file names it: its own name, or `#12` for the node of that number in the glTF, or `#12:3` for its fourth copy */
  ref: string
  name: string
  /** its place in `nodes`, or -1 */
  parent: number
  /** from its own space to the model's: 16 numbers, column by column, as glTF has them */
  world: ArrayLike<number>
  prims: RigPrim[]
}
export interface RigModel { nodes: RigNode[] }

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
export const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** a point through a matrix */
export const through = (m: ArrayLike<number>, x: number, y: number, z: number): V3 => [
  m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14],
]
export function times(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const o = new Array<number>(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return o
}

/** triangles that hang together: one bolt, one tyre, or a whole car in one skin */
export interface Piece {
  node: number
  prim: number
  /** the triangles, by number within their prim */
  tris: Int32Array
  /** its corners in the model's space, x y z after one another, each welded corner once */
  points: Float64Array
  min: V3
  max: V3
}

/** more pieces than this and the smallest are left with the body: a cloud of loose triangles is no set of parts */
const MOST_PIECES = 60_000

/**
 * The pieces of a model. Corners closer than a hundred-thousandth of the model are one corner: exporters write a
 * corner once for every triangle, or once for every seam in the texture, and a wheel is still one wheel.
 */
export function piecesOf(model: RigModel): Piece[] {
  const out: Piece[] = []
  let lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  const placed = model.nodes.map((n) => n.prims.map((p) => {
    const at = new Float64Array(p.positions.length)
    for (let i = 0; i + 2 < p.positions.length; i += 3) {
      const v = through(n.world, p.positions[i], p.positions[i + 1], p.positions[i + 2])
      for (let k = 0; k < 3; k++) { at[i + k] = v[k]; if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k] }
    }
    return at
  }))
  const size = len(sub(hi, lo))
  if (!(size > 0) || !Number.isFinite(size)) return out
  const grain = size * 1e-5
  for (const [node, prims] of placed.entries()) for (const [prim, at] of prims.entries()) {
    const index = model.nodes[node].prims[prim].index, corners = index ? index.length : at.length / 3, tris = Math.floor(corners / 3)
    if (!tris) continue
    // corners in one place are one: by the grain of space they lie in
    const n = at.length / 3, weld = new Int32Array(n), seen = new Map<number, number[]>()
    const cell = (v: number, k: number) => Math.round((v - lo[k]) / grain)
    const firsts: number[] = []
    for (let i = 0; i < n; i++) {
      const x = cell(at[i * 3], 0), y = cell(at[i * 3 + 1], 1), z = cell(at[i * 3 + 2], 2), key = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) | 0
      const had = seen.get(key)
      let to = -1
      if (had) for (const j of had) { const f = firsts[j] * 3; if (Math.abs(at[f] - at[i * 3]) <= grain && Math.abs(at[f + 1] - at[i * 3 + 1]) <= grain && Math.abs(at[f + 2] - at[i * 3 + 2]) <= grain) { to = j; break } }
      if (to < 0) { to = firsts.length; firsts.push(i); if (had) had.push(to); else seen.set(key, [to]) }
      weld[i] = to
    }
    const up = new Int32Array(firsts.length).map((_, i) => i)
    const root = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i] } return i }
    const corner = (c: number) => weld[index ? index[c] : c]
    for (let t = 0; t < tris; t++) {
      const a = root(corner(t * 3)), b = root(corner(t * 3 + 1))
      if (a !== b) up[b] = a
      const c = root(corner(t * 3 + 2)), d = root(a)
      if (c !== d) up[c] = d
    }
    const of = new Map<number, number[]>(), points = new Map<number, number[]>()
    for (let t = 0; t < tris; t++) { const r = root(corner(t * 3)); const l = of.get(r); if (l) l.push(t); else of.set(r, [t]) }
    for (let i = 0; i < firsts.length; i++) { const r = root(i); if (!of.has(r)) continue; const l = points.get(r); if (l) l.push(firsts[i]); else points.set(r, [firsts[i]]) }
    for (const [r, list] of of) {
      const p = new Float64Array(points.get(r)!.length * 3), min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity]
      points.get(r)!.forEach((i, j) => { for (let k = 0; k < 3; k++) { const v = at[i * 3 + k]; p[j * 3 + k] = v; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v } })
      out.push({ node, prim, tris: Int32Array.from(list), points: p, min, max })
    }
  }
  if (out.length > MOST_PIECES) out.sort((a, b) => b.tris.length - a.tris.length).length = MOST_PIECES
  return out
}

/** which ends of the model's own axes a vehicle's are: `up` and `fwd` as directions in the model's space */
export interface Frame { fwd: V3; up: V3; right: V3 }
export const frameOf = (fwd: V3, up: V3): Frame => ({ fwd: unit(fwd), up: unit(up), right: unit(cross(fwd, up)) })

/** the way a model is stood up before it is turned: which of its own axes points at the sky */
export const UPS = ['y', 'z', '-z', 'x', '-x', '-y'] as const
export type Up = (typeof UPS)[number]
/** the three rows that bring that axis upright. Turned about one of the others, never mirrored */
const STAND: Record<Up, [V3, V3, V3]> = {
  y: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  z: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  '-z': [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  x: [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  '-x': [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
  '-y': [[1, 0, 0], [0, -1, 0], [0, 0, -1]],
}
export interface Fit { up: Up; /** degrees, as `model.turn` */ turn: number; scale: number; /** what is the vehicle's own middle, after the rest */ middle: V3 }
/** from the model's space to the vehicle's (forward, up, right, in metres from the middle on the ground): 16 numbers */
export function fitMatrix(f: Fit): number[] {
  const a = (-f.turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), [x, y, z] = STAND[f.up], k = f.scale
  // about the upright as three has it: x to c·x + s·z
  const r: [V3, V3, V3] = [[c * x[0] + s * z[0], c * x[1] + s * z[1], c * x[2] + s * z[2]], y, [-s * x[0] + c * z[0], -s * x[1] + c * z[1], -s * x[2] + c * z[2]]]
  return [r[0][0] * k, r[1][0] * k, r[2][0] * k, 0, r[0][1] * k, r[1][1] * k, r[2][1] * k, 0, r[0][2] * k, r[1][2] * k, r[2][2] * k, 0, -f.middle[0], -f.middle[1], -f.middle[2], 1]
}
/** the `up` and `turn` that lay a frame along the vehicle's axes */
export function standing(frame: Frame): { up: Up; turn: number } {
  let up: Up = 'y', most = -Infinity
  for (const u of UPS) { const d = dot(STAND[u][1], frame.up); if (d > most + 1e-9) { most = d; up = u } }
  const [x, , z] = STAND[up], fx = dot(x, frame.fwd), fz = dot(z, frame.fwd)
  // turned by `turn`, the forward direction has to come to +x
  const turn = (-Math.atan2(fz, fx) * 180) / Math.PI
  return { up, turn: Math.round(turn * 100) / 100 + 0 }
}
