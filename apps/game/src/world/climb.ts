// What a wheel feels of a kerb.
//
// The physics ground is a height a metre: a kerb is 12 cm wide and 12 cm high and is not in it, so a car
// went through every planted island as if it were paint (Rich, 2026-12-26: "would be awesome if kinds of
// things with curbing impacted driving geometry so you'd have to drive over it"). This keeps low solid
// edges as triangles, by cell, for the physics to stream round the car (game/world/physics.ts).
//
// THE SHAPE IS THE TYRE'S PATH, NOT THE KERB'S FACE. A wheel here is a ray from its hub: over the drawn
// face it would jump the whole height at once. A tyre meets the edge before its hub is over it and rolls up
// round it, so the way up is that arc, laid outside the face. Only wheels stand on it: a bumper clears a kerb.

/** a tyre's radius, for the arc it climbs, metres */
const TYRE_R = 0.33
/** lower than this is a joint, not a step */
const LOWEST = 0.05
const CELL = 48

type P2 = readonly [number, number]
type P3 = readonly number[]

/** the way up to an edge `h` high: [how far outside it, how high there], from under the ground to the edge */
export function rollUp(h: number, r = TYRE_R): [number, number][] {
  const reach = Math.sqrt(Math.max(0, r * r - (r - h) ** 2))
  const at = (d: number): [number, number] => [d, h - r + Math.sqrt(Math.max(0, r * r - d * d))]
  // the foot goes on down, so it is under whatever the ground beside it turns out to be
  return [[reach + 0.2, -0.12], at(reach), at(reach * 0.7), at(reach * 0.4), [0, h]]
}

export interface ClimbPart { key: string; /** site frame: x east, y north, z up */ positions: Float32Array; indices: Uint32Array }
interface Piece { pos: number[]; idx: number[] }
interface Cell { pieces: Map<string, Piece>; version: number; part: ClimbPart | null }

/** Every low edge of a world, kept by who laid it: laid again, it replaces what was there. World frame in, site frame out. */
export class Climbs {
  private cells = new Map<string, Cell>()
  /** goes up when anything is laid */
  version = 0

  private piece(owner: string, x: number, z: number): Piece {
    const k = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
    let c = this.cells.get(k)
    if (!c) this.cells.set(k, (c = { pieces: new Map(), version: 0, part: null }))
    let p = c.pieces.get(owner)
    if (!p) c.pieces.set(owner, (p = { pos: [], idx: [] }))
    c.version = ++this.version
    c.part = null
    return p
  }
  /** what this owner laid before is gone */
  clear(owner: string): void {
    for (const c of this.cells.values()) if (c.pieces.delete(owner)) { c.version = ++this.version; c.part = null }
  }
  private static quad(p: Piece, a: P3, b: P3, c: P3, d: P3): void {
    const i = p.pos.length / 3
    for (const v of [a, b, c, d]) p.pos.push(v[0], -v[2], v[1])
    p.idx.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }

  /** One length of a swept edge: the same section at both ends, points from the road side to the back. */
  strip(owner: string, a: readonly P3[], b: readonly P3[]): void {
    const p = this.piece(owner, a[0][0], a[0][2])
    for (let i = 1; i < a.length; i++) Climbs.quad(p, a[i - 1], b[i - 1], b[i], a[i])
  }
  /** A low block with a flat top: its convex outline, the ground's height at each corner, and how high it stands. */
  block(owner: string, outline: readonly P2[], y: readonly number[], h: number): void {
    const n = outline.length
    if (h < LOWEST || n < 3) return
    let cx = 0, cz = 0, turn = 0
    outline.forEach(([x, z], i) => { const q = outline[(i + 1) % n]; cx += x / n; cz += z / n; turn += x * q[1] - q[0] * z })
    // each corner goes out along the middle of its two sides' normals, whichever way the outline runs
    const side = Math.sign(turn) || 1
    const normal = (i: number): P2 => { const a = outline[i % n], b = outline[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [((b[1] - a[1]) / l) * side, (-(b[0] - a[0]) / l) * side] }
    const out = outline.map((_, i): P2 => { const a = normal(i + n - 1), b = normal(i), k = 1 / Math.max(0.5, 1 + a[0] * b[0] + a[1] * b[1]); return [(a[0] + b[0]) * k, (a[1] + b[1]) * k] })
    const p = this.piece(owner, cx, cz)
    const rings = rollUp(h).map(([d, up]) => outline.map(([x, z], i) => [x + out[i][0] * d, y[i] + up, z + out[i][1] * d]))
    for (let r = 1; r < rings.length; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; Climbs.quad(p, rings[r - 1][i], rings[r - 1][j], rings[r][j], rings[r][i]) }
    const top = rings[rings.length - 1], base = p.pos.length / 3
    for (const v of top) p.pos.push(v[0], -v[2], v[1])
    for (let i = 1; i + 1 < n; i++) p.idx.push(base, base + i, base + i + 1)
  }

  /** The cells that reach within `r` of here. A cell's key changes when it does. */
  near(x: number, z: number, r: number): ClimbPart[] {
    const out: ClimbPart[] = [], i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL), j0 = Math.floor((z - r) / CELL), j1 = Math.floor((z + r) / CELL)
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = `${i},${j}`, c = this.cells.get(k)
      if (!c || !c.pieces.size) continue
      if (!c.part) {
        let np = 0, ni = 0
        for (const p of c.pieces.values()) { np += p.pos.length; ni += p.idx.length }
        const positions = new Float32Array(np), indices = new Uint32Array(ni)
        let a = 0, b = 0
        for (const p of c.pieces.values()) { positions.set(p.pos, a); for (let q = 0; q < p.idx.length; q++) indices[b + q] = p.idx[q] + a / 3; a += p.pos.length; b += p.idx.length }
        c.part = { key: `climb:${k}:${c.version}`, positions, indices }
      }
      out.push(c.part)
    }
    return out
  }
}
