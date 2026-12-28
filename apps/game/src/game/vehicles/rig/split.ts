// Which triangles belong to which wheel. The wheel finder asks it to say what each wheel is made of, and what draws a
// vehicle asks it again to cut the wheels out of a mesh that has everything in one: the same rule both times, so what
// was shown in the editor is what turns on the road.
//
// Everything here is in the vehicle's own space: forward, up, right, metres, from the middle on the ground.
import { type Piece, type RigModel, type V3, cross, piecesOf, times, unit } from './model.ts'
import { saysName } from './words.ts'

/** where a wheel is: a cylinder across the vehicle */
export interface Cylinder { at: V3; radius: number; width: number; /** its axle, where that is not straight across: a wheel the file has leaning or steered. Always to the right */ axis?: V3 }
/** `parts`: whole pieces that lie inside the cylinder. `faces`: every triangle that does, out of a skin that has no pieces */
export type Cut = 'parts' | 'faces'

/** a little over, for a valve or a tread block that stands proud */
const OVER = 1.04
export const inside = (c: Cylinder, x: number, y: number, z: number): boolean => {
  const dx = x - c.at[0], dy = y - c.at[1], dz = z - c.at[2], a = c.axis
  if (!a) return Math.hypot(dx, dy) <= c.radius * OVER && Math.abs(dz) <= c.width * 0.55 + c.radius * 0.03
  const along = dx * a[0] + dy * a[1] + dz * a[2]
  return Math.abs(along) <= c.width * 0.55 + c.radius * 0.03 && Math.hypot(dx - a[0] * along, dy - a[1] * along, dz - a[2] * along) <= c.radius * OVER
}
/** how far a leaning wheel reaches past an upright one, sideways */
const leans = (c: Cylinder): number => (c.axis ? c.radius * OVER * Math.hypot(c.axis[0], c.axis[1]) : 0)

/** the pieces of a model in the vehicle's space */
export function vehiclePieces(model: RigModel, fit: ArrayLike<number>): Piece[] {
  return piecesOf({ nodes: model.nodes.map((n) => ({ ...n, world: times(fit, n.world) })) })
}

const within = (p: Piece, c: Cylinder): boolean => {
  // the box first: nearly every piece is nowhere near
  const far = c.width * 0.55 + c.radius * 0.03 + leans(c), out = c.radius * OVER + (c.axis ? c.width : 0)
  if (p.max[0] < c.at[0] - out || p.min[0] > c.at[0] + out || p.max[1] < c.at[1] - out || p.min[1] > c.at[1] + out || p.min[2] < c.at[2] - far || p.max[2] > c.at[2] + far) return false
  for (let i = 0; i < p.points.length; i += 3) if (!inside(c, p.points[i], p.points[i + 1], p.points[i + 2])) return false
  return true
}

/** the name that says most about a node: its own, or the nearest above it that says anything */
export function saidOf(model: RigModel, node: number): ReturnType<typeof saysName> {
  for (let i = node, n = 0; i >= 0 && n < 6; i = model.nodes[i].parent, n++) { const s = saysName(model.nodes[i].name); if (s.kind) return s }
  return {}
}

/**
 * Which wheel each piece belongs to, or -1 for the body; and whether it turns. What does not turn goes up and down and
 * steers with its wheel: a brake caliper, an upright.
 */
export function sharePieces(model: RigModel, pieces: Piece[], wheels: Cylinder[]): { wheel: Int32Array; turns: Uint8Array } {
  const wheel = new Int32Array(pieces.length).fill(-1), turns = new Uint8Array(pieces.length)
  for (const [w, c] of wheels.entries()) {
    const own: number[] = []
    for (let i = 0; i < pieces.length; i++) if (wheel[i] < 0 && within(pieces[i], c)) { wheel[i] = w; own.push(i) }
    // how each lies about the axle: all round it, or to one side. `u` and `v` lie across the axle
    const v = unit(cross(c.axis ?? [0, 0, 1], [1, 0, 0])), u = cross(v, c.axis ?? [0, 0, 1])
    const lies = own.map((i) => {
      const p = pieces[i], bins = new Uint8Array(24)
      let x = 0, y = 0, far = 0
      for (let k = 0; k < p.points.length; k += 3) { const a = p.points[k] - c.at[0], b = p.points[k + 1] - c.at[1], d = p.points[k + 2] - c.at[2], dx = a * u[0] + b * u[1] + d * u[2], dy = a * v[0] + b * v[1] + d * v[2], r = Math.hypot(dx, dy); x += dx; y += dy; far = Math.max(far, r); if (r > c.radius * 0.02) bins[Math.floor(((Math.atan2(dy, dx) / Math.PI + 1) / 2) * 23.999)] = 1 }
      const n = p.points.length / 3
      return { round: bins.reduce((a, b) => a + b, 0) / 24, off: Math.hypot(x / n, y / n), to: Math.atan2(y, x), far, n: p.tris.length, big: Math.max(p.max[0] - p.min[0], p.max[1] - p.min[1]) }
    })
    for (const [k, i] of own.entries()) {
      const a = lies[k], own1 = saysName(model.nodes[pieces[i].node].name), said = own1.kind ? own1 : saidOf(model, pieces[i].node)
      if (said.kind === 'still') continue
      // all round the axle, or about it: it can turn whatever it is. A small thing by itself is a valve or a badge
      if (a.off < c.radius * 0.12 || a.round > 0.8 || a.big < c.radius * 0.14 || own1.kind === 'wheel') { turns[i] = 1; continue }
      // one of several the same, set evenly about the axle: spokes, nuts, blocks of tread
      let x = 0, y = 0, n = 0
      for (const b of lies) if (Math.abs(b.off - a.off) < c.radius * 0.06 && Math.abs(b.n - a.n) <= a.n * 0.15 && Math.abs(b.far - a.far) < c.radius * 0.06) { x += Math.cos(b.to); y += Math.sin(b.to); n++ }
      if (n >= 2 && Math.hypot(x, y) / n < 0.4) turns[i] = 1
    }
    // when nothing in it turns it is one shape that is not round, and somebody has said it is a wheel
    if (own.length && !own.some((i) => turns[i])) for (const i of own) turns[i] = 1
  }
  return { wheel, turns }
}

/** triangles for one wheel: those that turn and those that do not, by node and prim */
export interface Share { node: number; prim: number; wheel: number; turns: boolean; tris: number[] }
/**
 * What has to be cut out of the meshes of a model for these wheels. `skip` are nodes that are taken whole already.
 */
export function cutWheels(model: RigModel, fit: ArrayLike<number>, wheels: (Cylinder & { cut?: Cut })[], skip: ReadonlySet<number> = new Set()): Share[] {
  const near: RigModel = { nodes: model.nodes.map((n, i) => ({ ...n, prims: skip.has(i) ? [] : n.prims })) }
  const pieces = vehiclePieces(near, fit), out: Share[] = []
  const parts = wheels.map((w, i) => ({ w, i })).filter((x) => x.w.cut === 'parts'), faces = wheels.map((w, i) => ({ w, i })).filter((x) => x.w.cut === 'faces')
  const got = parts.length ? sharePieces(near, pieces, parts.map((x) => x.w)) : null
  const put = (p: Piece, wheel: number, turns: boolean, tris: ArrayLike<number>) => {
    let s = out.find((o) => o.node === p.node && o.prim === p.prim && o.wheel === wheel && o.turns === turns)
    if (!s) out.push((s = { node: p.node, prim: p.prim, wheel, turns, tris: [] }))
    for (let i = 0; i < tris.length; i++) s.tris.push(tris[i])
  }
  for (const [i, p] of pieces.entries()) {
    if (got && got.wheel[i] >= 0) { put(p, parts[got.wheel[i]].i, !!got.turns[i], p.tris); continue }
    for (const { w, i: at } of faces) {
      if (p.max[0] < w.at[0] - w.radius || p.min[0] > w.at[0] + w.radius || p.min[1] > w.at[1] + w.radius || p.max[2] < w.at[2] - w.width || p.min[2] > w.at[2] + w.width) continue
      const prim = near.nodes[p.node].prims[p.prim], m = times(fit, near.nodes[p.node].world), take: number[] = []
      for (const t of p.tris) {
        let all = true
        for (let c = 0; c < 3 && all; c++) {
          const v = prim.index ? prim.index[t * 3 + c] : t * 3 + c, x = prim.positions[v * 3], y = prim.positions[v * 3 + 1], z = prim.positions[v * 3 + 2]
          all = inside(w, m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])
        }
        if (all) take.push(t)
      }
      if (take.length) put(p, at, true, take)
    }
  }
  return out
}
