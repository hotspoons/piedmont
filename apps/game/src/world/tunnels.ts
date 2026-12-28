/**
 * TUNNELS: where a road runs under the earth (`under_s` in the manifest, decided by the bake's levels).
 *
 * The ground of a map is one height a point, and over a tunnel that is the earth on top of it. So a tunnel is the
 * mirror of a bridge. What a wheel stands on, the lowest thing there is, dips down to the tunnel's road; the earth
 * over it is a surface of its own, a lid, as a deck is one; and the drawn ground is cut open where the road goes in.
 * In between stand walls and a roof, with lamps, and a headwall round the hole.
 *
 * Two roads that share a tunnel (a ramp joins, or two ways lie side by side) have no wall between them.
 *
 * Plain numbers in, plain arrays out: no renderer in here. World metres: x east, y up, z south.
 */
import { Shape, type RGB, type V3 } from './bridges/shape'
import type { Span } from './levels'

/** from the pavement's edge to the wall: a kerbed ledge */
export const LEDGE_M = 0.7
const LEDGE_H = 0.22
/** the roof over the road, and the least it is let down to where the earth is thin */
const ROOM_M = 5.2, ROOM_LEAST_M = 4.4
/** the raster climbs from the road to the earth within a pixel or two: this far either side of the portal the drawn ground is cut */
export const CUT_M = 8
const STEP_M = 5
/** a piece is built, and let go, as one */
const PIECE_M = 120
const WING_M = 3
/** a roof lamp every so many metres */
const LAMP_M = 10
/** the wheels' ground stays down this far past the pavement, plus one of its cells, so that it never climbs inside the wall */
export const FLOOR_EDGE_M = 0.9
/** and the earth on top is a lid as far as that ground takes to climb back */
const LID_CELLS = 2.5

export interface TubeRoad {
  who: number
  id: string
  len: number
  /** the road's surface at `s`, and which way it runs (level, length 1) */
  at: (s: number) => { x: number; y: number; z: number; dx: number; dz: number }
  half: (s: number) => number
  off: (s: number) => number
  under: readonly Span[]
}

export interface TubeWorld {
  /** the ground on top */
  earth: (x: number, z: number) => number | null
  /** the tunnel roads over this point of the map, each with its own height there */
  tubes: (x: number, z: number) => { who: number; y: number }[]
  /** is there any other road's pavement here, at about this height? */
  paved: (x: number, z: number, y: number, but: number) => boolean
  /** is the road itself built between these of its metres? A tube comes after its road, and by then every road it joins is known */
  ready?: (who: number, s0: number, s1: number) => boolean
}

interface Cut { s: number; x: number; y: number; z: number; dx: number; dz: number; l: number; r: number; room: number; openL: boolean; openR: boolean }

/** where the drawn ground is cut open: `dx, dz` lead in */
export interface Mouth { x: number; z: number; dx: number; dz: number; y: number; slope: number; half: number; room: number }

export interface Piece { key: string; who: number; id: string; s: Span; x: number; y: number; z: number; r: number; /** mouths at its start and its end */ ends: [boolean, boolean] }

export interface TubeArrays { pos: Float32Array; nor: Int8Array; col: Uint8Array }

// the light of the sky reaches in here as if there were no hill: so all of it is darker than its paint
const WALL: RGB = [0.34, 0.335, 0.31], WALL_LOW: RGB = [0.22, 0.215, 0.2], ROOF: RGB = [0.09, 0.09, 0.09], LEDGE: RGB = [0.26, 0.255, 0.24], FACE: RGB = [0.56, 0.54, 0.5], LAMP: RGB = [1, 0.93, 0.78]
const SAME_TUBE_M = 3

/** a point `u` metres to the right of the road's line */
const beside = (q: { x: number; z: number; dx: number; dz: number }, u: number): [number, number] => [q.x - q.dz * u, q.z + q.dx * u]

/** the tunnels of a map, cut into pieces; which of their ends are in the open */
export function pieces(roads: readonly TubeRoad[], world: Pick<TubeWorld, 'tubes'>): Piece[] {
  const out: Piece[] = []
  for (const road of roads) for (const [a0, b0] of road.under) {
    const a = Math.max(0, a0), b = Math.min(road.len, b0)
    if (b - a < STEP_M) continue
    const open = (s: number, way: number): boolean => {
      const q = road.at(s), x = q.x + q.dx * way * 2, z = q.z + q.dz * way * 2
      return !world.tubes(x, z).some((t) => t.who !== road.who && Math.abs(t.y - q.y) < SAME_TUBE_M)
    }
    const n = Math.max(1, Math.round((b - a) / PIECE_M))
    for (let i = 0; i < n; i++) {
      const s0 = a + ((b - a) * i) / n, s1 = a + ((b - a) * (i + 1)) / n, m = road.at((s0 + s1) / 2)
      out.push({ key: `tunnel:${road.id}:${Math.round(s0)}`, who: road.who, id: road.id, s: [s0, s1], x: m.x, y: m.y, z: m.z, r: (s1 - s0) / 2 + road.half(s0) + 5, ends: [i === 0 && open(a, -1), i === n - 1 && open(b, 1)] })
    }
  }
  return out
}

function cuts(road: TubeRoad, [a, b]: Span, world: TubeWorld): Cut[] {
  const n = Math.max(1, Math.ceil((b - a) / STEP_M)), out: Cut[] = []
  for (let i = 0; i <= n; i++) {
    const s = a + ((b - a) * i) / n, q = road.at(s), half = road.half(s) + LEDGE_M, off = road.off(s), l = off - half, r = off + half
    const joined = (u: number) => { const [x, z] = beside(q, u); return world.tubes(x, z).some((t) => t.who !== road.who && Math.abs(t.y - q.y) < SAME_TUBE_M) }
    const top = world.earth(q.x, q.z)
    out.push({ ...q, s, l, r, room: top === null ? ROOM_M : Math.max(ROOM_LEAST_M, Math.min(ROOM_M, top - q.y - 0.3)), openL: joined(l), openR: joined(r) })
  }
  return out
}

/** the hole in the drawn ground at an end of a piece; `end` 0 is its start */
export function mouthOf(road: TubeRoad, piece: Piece, end: 0 | 1, world: TubeWorld): Mouth {
  const s = piece.s[end], way = end === 0 ? 1 : -1, c = cuts(road, [s, s + 1e-6], world)[0], q = road.at(Math.min(road.len, Math.max(0, s + way * CUT_M)))
  const [x, z] = beside(c, (c.l + c.r) / 2)
  // the portal is as high as the lower of its two ends: the earth just inside is only starting to rise
  return { x, z, dx: c.dx * way, dz: c.dz * way, y: c.y, slope: (q.y - c.y) / CUT_M, half: (c.r - c.l) / 2, room: ROOM_M }
}

/** Walls, roof, ledges, lamps and headwalls of one piece. `lamps` are lit; `solid` is what stops a car. */
export function build(road: TubeRoad, piece: Piece, world: TubeWorld): { shell: TubeArrays; lamps: TubeArrays; solid: { positions: Float32Array; indices: Uint32Array }; tris: number } {
  const list = cuts(road, piece.s, world), sh = new Shape(), lamps = new Shape()
  // the earth at a portal has only begun to rise: there the roof keeps its full height behind the headwall
  if (piece.ends[0]) list[0].room = ROOM_M
  if (piece.ends[1]) list[list.length - 1].room = ROOM_M
  const p = (c: Cut, u: number, h: number): V3 => { const [x, z] = beside(c, u); return [x, c.y + h, z] }
  for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1]
    // looking along the road: the roof from right to left is an underside
    sh.strip([p(a, a.r, a.room), p(a, a.l, a.room)], [p(b, b.r, b.room), p(b, b.l, b.room)], ROOF)
    for (const side of [-1, 1] as const) {
      if (side < 0 ? a.openL && b.openL : a.openR && b.openR) continue
      const u = (c: Cut, d: number) => (side < 0 ? c.l + d : c.r - d)
      const line = (c: Cut): V3[] => [p(c, u(c, 0), c.room), p(c, u(c, 0), 1.1), p(c, u(c, 0), LEDGE_H), p(c, u(c, LEDGE_M - 0.05), LEDGE_H), p(c, u(c, LEDGE_M - 0.05), -0.3)]
      const near = line(a), far = line(b), k = (j: number): RGB => (j === 0 ? WALL : j === 1 ? WALL_LOW : LEDGE)
      if (side < 0) sh.strip(near, far, k)
      else sh.strip([...near].reverse(), [...far].reverse(), (j) => k(near.length - 2 - j))
    }
  }
  for (let s = Math.ceil(piece.s[0] / LAMP_M) * LAMP_M + LAMP_M / 2; s < piece.s[1] - 2; s += LAMP_M) {
    const f = ((s - piece.s[0]) / (piece.s[1] - piece.s[0])) * (list.length - 1), c = list[Math.min(list.length - 1, Math.round(f))], q = road.at(s)
    for (const u of [c.l + 1.2, c.r - 1.2]) {
      const at = (along: number, over: number): V3 => { const [x, z] = beside({ ...q }, u + over); return [x + q.dx * along, q.y + c.room - 0.06, z + q.dz * along] }
      lamps.quad(at(-1.2, 0.14), at(-1.2, -0.14), at(1.2, -0.14), at(1.2, 0.14), LAMP)
    }
  }
  if (piece.ends[0]) headwall(sh, list[0], -1, road.who, world)
  if (piece.ends[1]) headwall(sh, list[list.length - 1], 1, road.who, world)
  const n = sh.pos.length / 3, positions = new Float32Array(n * 3), indices = new Uint32Array(n)
  // the map's own axes, as the decks: north is -z, up is third
  for (let i = 0; i < n; i++) { positions[i * 3] = sh.pos[i * 3]; positions[i * 3 + 1] = -sh.pos[i * 3 + 2]; positions[i * 3 + 2] = sh.pos[i * 3 + 1]; indices[i] = i }
  return { shell: arrays(sh), lamps: arrays(lamps), solid: { positions, indices }, tris: sh.tris + lamps.tris }
}

/** the wall round the hole: `way` is out into the open, along the road or against it */
function headwall(sh: Shape, c: Cut, way: 1 | -1, who: number, world: TubeWorld): void {
  const p = (u: number, h: number, back = 0): V3 => { const [x, z] = beside(c, u); return [x - c.dx * way * back, c.y + h, z - c.dz * way * back] }
  // out from the hole as far as there is no other road, whose own hole that would be
  const wing = (side: 1 | -1): number => {
    const from = side < 0 ? c.l : c.r
    let w = 0
    while (w < WING_M) {
      const [x, z] = beside(c, from + side * (w + 0.5))
      if (world.paved(x, z, c.y, who) || world.tubes(x, z).some((t) => t.who !== who && Math.abs(t.y - c.y) < SAME_TUBE_M)) break
      w += 0.5
    }
    return w
  }
  const L = c.l - wing(-1), R = c.r + wing(1), behind = (u: number) => { const [x, z] = beside(c, u); return world.earth(x - c.dx * way * 6, z - c.dz * way * 6) ?? c.y }
  const top = Math.min(ROOM_M + 5, Math.max(ROOM_M + 0.9, Math.max(behind(c.l), behind((c.l + c.r) / 2), behind(c.r)) - c.y + 0.5))
  const face = (u0: number, u1: number, h0: number, h1: number) => {
    if (u1 - u0 < 0.05) return
    if (way > 0) sh.quad(p(u1, h0), p(u0, h0), p(u0, h1), p(u1, h1), FACE)
    else sh.quad(p(u0, h0), p(u1, h0), p(u1, h1), p(u0, h1), FACE)
  }
  face(L, c.l, -1, top)
  face(c.r, R, -1, top)
  face(c.l, c.r, ROOM_M, top)
  // its top and its back, for who stands on the hill over it
  const T = 0.7
  const a = p(L, top), b = p(R, top), d = p(L, top, T), e = p(R, top, T), f = p(L, ROOM_M, T), g = p(R, ROOM_M, T)
  if (way > 0) { sh.quad(a, d, e, b, FACE); sh.quad(d, f, g, e, FACE) } else { sh.quad(a, b, e, d, FACE); sh.quad(d, e, g, f, FACE) }
}

/**
 * The earth over a piece, as a surface to stand on: the wheels' ground is down in the tunnel there. `cell` is the
 * distance between two samples of that ground, for it climbs back to the earth within one of them.
 */
export function lid(road: TubeRoad, piece: Piece, earth: (x: number, z: number) => number | null, cell: number): { positions: Float32Array; indices: Uint32Array } {
  const [a, b] = piece.s, n = Math.max(1, Math.ceil((b - a) / 2.5)), pos: number[] = [], idx: number[] = []
  const cols = Math.max(2, Math.ceil((2 * (road.half((a + b) / 2) + LEDGE_M + LID_CELLS * cell)) / 2.5))
  for (let i = 0; i <= n; i++) {
    const s = a + ((b - a) * i) / n, q = road.at(s), half = road.half(s) + LEDGE_M + LID_CELLS * cell, off = road.off(s)
    for (let k = 0; k <= cols; k++) {
      const [x, z] = beside(q, off - half + (2 * half * k) / cols), y = earth(x, z)
      // by the portal the raster is still climbing: nothing of it hangs into the tunnel
      pos.push(x, -z, Math.max(q.y + ROOM_M + 0.3, y ?? 0))
      if (i < n && k < cols) { const o = i * (cols + 1) + k; idx.push(o, o + 1, o + cols + 1, o + 1, o + cols + 2, o + cols + 1) }
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) }
}

function arrays(s: Shape): TubeArrays {
  const nor = new Int8Array(s.nor.length), col = new Uint8Array(s.col.length)
  for (let i = 0; i < nor.length; i++) nor[i] = Math.round(s.nor[i] * 127)
  for (let i = 0; i < col.length; i++) col[i] = Math.round(Math.min(1, s.col[i]) * 255)
  return { pos: new Float32Array(s.pos), nor, col }
}

/** how many mouths the drawn ground can be cut for at once: the nearest */
export const MOUTHS = 8
/** `uMouth`: two vec4 a mouth: where it is and which way in; road height, roof, half width, fall. A half width of 0 is none */
export const MOUTH_CUT_PARS = /* glsl */ `
uniform vec4 uMouth[${MOUTHS * 2}];
void mouthCut(vec3 w) {
  for (int i = 0; i < ${MOUTHS}; i++) {
    vec4 a = uMouth[i * 2], b = uMouth[i * 2 + 1];
    vec2 d = w.xz - a.xy;
    float u = dot(d, a.zw), y = w.y - b.x - b.w * u;
    if (abs(u) < ${CUT_M.toFixed(1)} && abs(d.y * a.z - d.x * a.w) < b.z && y > 0.03 && y < b.y) discard;
  }
}
`

/** the one list of mouths that every material of the ground reads */
export const mouthUniform = { value: new Float32Array(MOUTHS * 8) }

/** the nearest mouths to (x, z) into `out`, eight numbers each; the rest is no mouth */
export function mouthRows(list: readonly Mouth[], x: number, z: number, out: Float32Array): void {
  out.fill(0)
  const near = list.map((m) => ({ m, d: Math.hypot(m.x - x, m.z - z) })).sort((a, b) => a.d - b.d).slice(0, MOUTHS)
  near.forEach(({ m }, i) => out.set([m.x, m.z, m.dx, m.dz, m.y, m.room, m.half, m.slope], i * 8))
}
