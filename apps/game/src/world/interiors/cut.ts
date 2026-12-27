// Cutting a hole in a wall that is already drawn.
//
// A cell's buildings are one merged mesh, and stay so. Near the player the few triangles a doorway
// goes through are taken out of it, split along the doorway's edges, and drawn again without the
// piece in the middle. That piece keeps every attribute it had, so it is the door: shut, the wall
// looks exactly as it did.
//
// Pure: numbers in, numbers out. World metres (x east, y up, z south).

/** a vertex: every attribute end to end, the position first */
export type Vert = number[]
export type Tri = [Vert, Vert, Vert]

/** an upright box: its middle, the way out of the wall (unit, level), and its half sizes along the wall, up, and through it */
export interface CutBox { x: number; y: number; z: number; nx: number; nz: number; hw: number; hh: number; hd: number }

/** the six sides as outward normal and distance */
function sides(b: CutBox): [number, number, number, number][] {
  const ax = -b.nz, az = b.nx
  const at = (x: number, y: number, z: number, h: number): [number, number, number, number] => [x, y, z, x * b.x + y * b.y + z * b.z + h]
  return [at(ax, 0, az, b.hw), at(-ax, 0, -az, b.hw), at(0, 1, 0, b.hh), at(0, -1, 0, b.hh), at(b.nx, 0, b.nz, b.hd), at(-b.nx, 0, -b.nz, b.hd)]
}

const mix = (a: Vert, b: Vert, t: number): Vert => a.map((v, i) => v + (b[i] - v) * t)
const EPS = 1e-5

/** a convex polygon in two by a plane: what is beyond it, and what is behind */
function split(poly: Vert[], p: readonly [number, number, number, number]): { beyond: Vert[]; behind: Vert[] } {
  const beyond: Vert[] = [], behind: Vert[] = []
  const d = poly.map((v) => v[0] * p[0] + v[1] * p[1] + v[2] * p[2] - p[3])
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length, a = d[i], b = d[j]
    if (a >= -EPS) beyond.push(poly[i])
    if (a <= EPS) behind.push(poly[i])
    if ((a > EPS && b < -EPS) || (a < -EPS && b > EPS)) { const v = mix(poly[i], poly[j], a / (a - b)); beyond.push(v); behind.push(v) }
  }
  return { beyond, behind }
}

function fan(poly: Vert[], out: Tri[]): void {
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = poly[0], b = poly[i], c = poly[i + 1]
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-6) out.push([a, b, c])
  }
}

/** Triangles, less what is inside each box; and what each box took. */
export function carve(tris: readonly Tri[], boxes: readonly CutBox[]): { rest: Tri[]; taken: Tri[][] } {
  let rest: Tri[] = [...tris]
  const taken: Tri[][] = []
  for (const b of boxes) {
    const planes = sides(b), keep: Tri[] = [], got: Tri[] = []
    for (const t of rest) {
      let poly: Vert[] = t
      const out: Vert[][] = []
      for (const p of planes) {
        const s = split(poly, p)
        poly = s.behind
        if (s.beyond.length >= 3) out.push(s.beyond)
        if (poly.length < 3) break
      }
      const mine: Tri[] = []
      if (poly.length >= 3) fan(poly, mine)
      if (!mine.length) { keep.push(t); continue }
      got.push(...mine)
      for (const o of out) fan(o, keep)
    }
    rest = keep
    taken.push(got)
  }
  return { rest, taken }
}

/**
 * A corner halfway along a neighbour's edge leaves a crack that the light comes through in specks. Wherever one of
 * these triangles has a corner on the edge of another, that other gets a corner there too, at the very same place.
 * `was`: the triangles before they were cut, whose own corners need no looking at.
 */
export function sew(tris: readonly Tri[], was: readonly Tri[] = []): Tri[] {
  const points = new Map<string, Vert>(), old = new Set(was.flat())
  for (const t of tris) for (const v of t) if (!old.has(v)) points.set(`${Math.round(v[0] * 1e4)},${Math.round(v[1] * 1e4)},${Math.round(v[2] * 1e4)}`, v)
  if (!points.size) return [...tris]
  const all = [...points.values()], out: Tri[] = [], todo = [...tris]
  next: for (let t = todo.pop(); t; t = todo.pop()) {
    for (let i = 0; i < 3; i++) {
      const a = t[i], b = t[(i + 1) % 3], c = t[(i + 2) % 3], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], l2 = ux * ux + uy * uy + uz * uz
      const near = 1e-3 / Math.sqrt(l2 || 1)
      for (const p of all) {
        const dx = p[0] - a[0], dy = p[1] - a[1], dz = p[2] - a[2], s = (dx * ux + dy * uy + dz * uz) / l2
        if (!(s > near && s < 1 - near) || Math.hypot(dx - ux * s, dy - uy * s, dz - uz * s) > 3e-4) continue
        const m = mix(a, b, s)
        m[0] = p[0]; m[1] = p[1]; m[2] = p[2]
        todo.push([a, m, c], [m, b, c])
        continue next
      }
    }
    out.push(t)
  }
  return out
}

/** does a triangle reach into the box at all: a quick no for the thousands that are nowhere near */
export function reaches(b: CutBox, px: (i: number, k: number) => number, i0: number, i1: number, i2: number): boolean {
  for (const [nx, ny, nz, d] of sides(b)) {
    const at = (i: number) => px(i, 0) * nx + px(i, 1) * ny + px(i, 2) * nz - d
    if (at(i0) > -EPS && at(i1) > -EPS && at(i2) > -EPS) return false
  }
  return true
}
