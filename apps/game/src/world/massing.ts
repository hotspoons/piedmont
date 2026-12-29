// Building MASSING, off the main thread.
//
// `buildBuildings` draws two things per cell: the massing (a ring extruded to the height lidar
// measured, gabled on anything house-sized) and the dressing (windows, doors, gutters — see
// dressing.ts). The massing is the larger half — 160–240 ms of a ~220–320 ms cell, measured with
// `site.buildingsTiming()` — and it is pure: given a ring, a height and a base, the vertices are a
// closed-form function of the footprint. The one main-thread input is the ground, and that is
// sampled once per ring vertex up front (`bases`), so what crosses to the worker is plain numbers.
//
// This module has NO THREE (bar its ear clipper, which is plain arithmetic) and no DOM. `build` fills plain arrays (which the worker converts to
// transferables and the fallback path converts to BufferAttributes), and `flatNormals` reproduces
// what `computeVertexNormals` does to the result — the massing pushes three fresh vertices per
// triangle, so every vertex lies in exactly one face and its normal IS the face normal.
//
// The loop is copied verbatim from buildings.ts (same winding, same carve, the same palette and
// pool picks) so a worker cell is identical to a main-thread one. Keep them in step.

import { Earcut } from 'three/src/extras/Earcut.js'
import { pickFromPool } from '../assets/surfacesdoc'
import { STYLE, storeysFor, styleOf, styleWall } from './buildingstyle'
import { ccw, villageDeck, villageFaces, type VillagePlan } from './stripmall'
import { buildingKey, packLayer, pickWeighted, type PlanClass } from './facades'

/** site x, y (north), z (up) → three.js world; the mapping buildings.ts keeps local too */
const WX = (x: number, _y: number, _z: number) => x
const WY = (_x: number, _y: number, z: number) => z
const WZ = (_x: number, y: number, _z: number) => -y

/** Palette: siding by a stable hash of position, roofs darker, so a street is not one colour. */
const WALLS: [number, number, number][] = [
  [0.82, 0.78, 0.70], // cream
  [0.72, 0.73, 0.68], // sage grey
  [0.68, 0.60, 0.52], // tan
  [0.55, 0.42, 0.36], // brick
  [0.80, 0.80, 0.80], // white
  [0.48, 0.52, 0.50], // slate green
  [0.64, 0.56, 0.44], // clapboard
]
const ROOFS: [number, number, number][] = [
  [0.28, 0.26, 0.25],
  [0.34, 0.30, 0.27],
  [0.24, 0.24, 0.26],
  [0.38, 0.28, 0.24],
]

/**
 * W4a (PLAN-CITY-SWARM): a wall colour per building WITHIN ITS KIND, when no texture library is
 * reachable (the DC shots: every block the same pale cream — "every building is the same pale
 * box"). The kind is read from the massing itself, which any bake has: a tower is curtain wall
 * or precast, a block is limestone, brick, brownstone or concrete, a low-rise is brick or
 * painted brick, a house keeps the siding palette above. Not a city's palette — a size's; the
 * style classifier that reads OSM tags (W4a proper) chooses the family and leaves the pick.
 */
const FAMILY_TOWER: [number, number, number][] = [
  [0.52, 0.60, 0.66], // blue-grey glass
  [0.64, 0.63, 0.60], // concrete
  [0.36, 0.34, 0.31], // bronze glass
  [0.74, 0.74, 0.72], // white precast
  [0.58, 0.56, 0.52], // granite
]
const FAMILY_BLOCK: [number, number, number][] = [
  [0.76, 0.72, 0.62], // limestone
  [0.70, 0.60, 0.46], // buff brick
  [0.56, 0.35, 0.29], // red brick
  [0.60, 0.60, 0.58], // concrete grey
  [0.68, 0.60, 0.56], // pink granite
  [0.50, 0.38, 0.32], // brownstone
  [0.72, 0.68, 0.60], // sandstone
]
const FAMILY_LOWRISE: [number, number, number][] = [
  [0.56, 0.35, 0.29], // red brick
  [0.74, 0.72, 0.68], // painted brick, white
  [0.50, 0.38, 0.32], // brownstone
  [0.70, 0.60, 0.46], // buff brick
  [0.76, 0.70, 0.58], // cream stucco
  [0.42, 0.44, 0.46], // painted brick, slate
]
const ROOFS_FLAT: [number, number, number][] = [
  [0.30, 0.30, 0.30], // tar
  [0.48, 0.46, 0.42], // gravel
  [0.56, 0.56, 0.54], // pale membrane
  [0.36, 0.34, 0.32],
]

/** which family a massing belongs to, from what every bake has: its height and footprint */
export function wallFamily(h: number, areaM2: number): 'tower' | 'block' | 'lowrise' | 'house' {
  if (h >= 40) return 'tower'
  if (h >= 18 || areaM2 >= 1500) return 'block'
  if (h >= 9 || areaM2 >= 400) return 'lowrise'
  return 'house'
}

/** the wall colour: the family's pick by the seed, with a ±6 % lightness jitter so neighbours differ */
export function wallFor(h: number, areaM2: number, seed: number): [number, number, number] {
  const fam = wallFamily(h, areaM2)
  const list = fam === 'tower' ? FAMILY_TOWER : fam === 'block' ? FAMILY_BLOCK : fam === 'lowrise' ? FAMILY_LOWRISE : WALLS
  const c = list[Math.floor(seed * list.length) % list.length]
  const jitter = 1 + ((seed * 7919) % 1 - 0.5) * 0.12
  return [Math.min(1, c[0] * jitter), Math.min(1, c[1] * jitter), Math.min(1, c[2] * jitter)]
}

/** the roof colour: flat roofs on anything but a house */
export function roofFor(h: number, areaM2: number, seed: number): [number, number, number] {
  const list = wallFamily(h, areaM2) === 'house' ? ROOFS : ROOFS_FLAT
  return list[Math.floor(seed * list.length) % list.length]
}

/** A footprint's minimum rotated rectangle, as the bake emits it. */
export interface MassRect {
  yaw_deg: number
  w: number
  d: number
}

/** One building's massing inputs. `base` is its lowest floor and `foot` the bottom of its foundation
 * (footing.ts), worked out on the main thread: the ground is the one thing the worker cannot ask. */
export interface MassInput {
  ring: [number, number][]
  /** its courtyards, each a ring; either winding */
  holes?: [number, number][][]
  height: number
  heightSrc?: string
  area: number
  rect?: MassRect | null
  base: number
  foot?: number
  /** the building's class slot in `MassPool.facades` (facades.ts), classified on the main thread; -1 or absent is none */
  fslot?: number
  /** the kind of building it is (buildingstyle.ts `styleFor`), or -1/absent for a house */
  style?: number
  /** storeys the map says it has */
  levels?: number
  /** the corner its colours are drawn from: the whole building's, when this is one section of it */
  key?: [number, number]
  /** per wall of a counter-clockwise ring, the ground along it at its two ends (stripmall.ts `wallGrounds`) */
  rises?: [number, number][]
  /** a shingled strip of shops, laid out where the ground could be asked (stripmall.ts) */
  village?: VillagePlan
}

/** The world's building texture pools, reduced to what the palette pick needs. */
export interface MassPool {
  wallIds: string[]
  roofIds: string[]
  seed: number
  /**
   * The building classes' pools, as texture layers (facades.ts `facadePlan`). When present it is
   * the whole answer — the world's own wall/roof pool is folded into it by `resolveFacades` — and a
   * vertex's layer is `class × 64 + texture` so the class's surface rides with it.
   */
  facades?: { classes: PlanClass[] } | null
}

/** The massing, as transferable typed arrays plus what the caller still has to wrap and count. */
export interface MassArrays {
  pos: Float32Array
  col: Float32Array
  /** which palette entry coloured each vertex: 0..6 a wall, 100 + 0..3 a roof */
  pal: Int16Array
  /** which world texture layer draws each vertex; -1 is the flat palette colour */
  lay: Float32Array
  idx: Uint32Array
  norm: Float32Array
  /** per vertex (along, width, height, base) of the wall, zeros on a roof (facadeproc.ts) */
  fw: Float32Array
  /** per vertex (style, seed, ground floor height, storey height), style -1 on anything that is not a styled wall */
  fs: Float32Array
  /** per vertex (ground here, its rise per metre along): what a styled wall's openings stay above */
  fg: Float32Array
  gabled: number
  fromLidar: number
}

interface Build {
  pos: number[]
  col: number[]
  pal: number[]
  /** which layer of the world's texture pool draws each vertex; -1 is the flat palette colour */
  lay: number[]
  idx: number[]
  /** per vertex (metres along the wall, wall width, building height, base height); zeros on a roof — the procedural facade's frame (visuals/facadeproc.ts) */
  fw: number[]
  fs: number[]
  fg: number[]
}

/** the style of a footprint, by the same seed its colours use: the main thread asks before the worker draws */
export function styleFor(ring: [number, number][], height: number, area: number, tags: Record<string, string> | undefined, minH: number): number {
  const r = signedArea(ring) < 0 ? [...ring].reverse() : ring
  return styleOf({ height, area, tags }, hash2(r[0][0], r[0][1]), minH)
}

export function hash2(x: number, y: number): number {
  let n = Math.imul(Math.round(x * 7.3) | 0, 374761393) ^ Math.imul(Math.round(y * 7.3) | 0, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

/** Signed area of a ring in site coords; positive is counter-clockwise. */
function signedArea(ring: [number, number][]): number {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return a / 2
}

/**
 * Carve a footprint into rectangles, in the footprint's own frame.
 *
 * Rich: "steepled roofs don't follow the OSM data for the house layout." A straight skeleton is
 * the proper answer and a lot of code; suburban footprints are rectilinear in practice, so this
 * rasterises the ring at `cell` metres in the frame of its long axis and pulls out the largest
 * all-inside rectangle repeatedly (the histogram-and-stack maximal rectangle, O(cells) a pass)
 * until the ring is covered or the next piece would be too narrow to roof.
 */
function carveRects(ring: [number, number][], cx: number, cy: number, ux: number, uy: number, cell: number): { u0: number; u1: number; v0: number; v1: number }[] {
  const loc = ring.map(([x, y]) => [(x - cx) * ux + (y - cy) * uy, -(x - cx) * uy + (y - cy) * ux] as [number, number])
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  for (const [u, v] of loc) { if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v }
  const cols = Math.max(1, Math.ceil((u1 - u0) / cell)), rows = Math.max(1, Math.ceil((v1 - v0) / cell))
  if (cols * rows > 12000) return []
  const inside = new Uint8Array(cols * rows)
  let total = 0
  for (let r = 0; r < rows; r++) {
    const v = v0 + (r + 0.5) * cell
    for (let c = 0; c < cols; c++) {
      const u = u0 + (c + 0.5) * cell
      let hit = false
      for (let i = 0, j = loc.length - 1; i < loc.length; j = i++) {
        const [ui, vi] = loc[i], [uj, vj] = loc[j]
        if (vi > v !== vj > v && u < ((uj - ui) * (v - vi)) / (vj - vi) + ui) hit = !hit
      }
      if (hit) { inside[r * cols + c] = 1; total++ }
    }
  }
  const out: { u0: number; u1: number; v0: number; v1: number }[] = []
  let covered = 0
  const heights = new Int32Array(cols)
  for (let pass = 0; pass < 6 && covered < total * 0.94; pass++) {
    let best = { area: 0, r0: 0, r1: 0, c0: 0, c1: 0 }
    heights.fill(0)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) heights[c] = inside[r * cols + c] ? heights[c] + 1 : 0
      const stack: number[] = []
      for (let c = 0; c <= cols; c++) {
        const h = c < cols ? heights[c] : 0
        while (stack.length && heights[stack[stack.length - 1]] >= h) {
          const top = stack.pop()!
          const hh = heights[top]
          const left = stack.length ? stack[stack.length - 1] + 1 : 0
          const area = hh * (c - left)
          if (area > best.area) best = { area, r0: r - hh + 1, r1: r, c0: left, c1: c - 1 }
        }
        stack.push(c)
      }
    }
    const w = (best.c1 - best.c0 + 1) * cell, d = (best.r1 - best.r0 + 1) * cell
    if (best.area === 0 || Math.min(w, d) < 2.4) break
    for (let r = best.r0; r <= best.r1; r++) for (let c = best.c0; c <= best.c1; c++) { inside[r * cols + c] = 0; covered++ }
    out.push({ u0: u0 + best.c0 * cell, u1: u0 + (best.c1 + 1) * cell, v0: v0 + best.r0 * cell, v1: v0 + (best.r1 + 1) * cell })
  }
  return out
}

/** Palettes are written as screen colours; a vertex colour is a reflectance. 0.30 grey is 7 % tar, not 30 % concrete. */
export const reflectance = (c: number): number => Math.min(0.86, c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** what a face that is not a styled wall is covered in: see SURFACE in visuals/facadeproc.ts */
const COVER = { siding: 8, deck: 9, shingle: 10, foundation: 11 } as const
/** poured concrete, painted block, rubble, brick: what stands under a house */
const FOOTINGS: [number, number, number][] = [[0.66, 0.64, 0.60], [0.58, 0.57, 0.54], [0.72, 0.70, 0.66], [0.52, 0.30, 0.24]]

/** A fresh-vertex triangle in SITE coords, projected to world. Every massing vertex is unique. */
function pushTri(b: Build, ax: number, ay: number, az: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, colour: [number, number, number], pal: number, layer: number, wall?: { s: [number, number, number]; w: number; h: number; base: number; st?: [number, number, number, number]; g?: [number, number] }) {
  const k = b.pos.length / 3
  const v = [[ax, ay, az], [cx, cy, cz], [dx, dy, dz]]
  v.forEach(([x, y, z], i) => {
    b.pos.push(WX(x, y, z), WY(x, y, z), WZ(x, y, z))
    // the palette colour on EVERY face. A textured face's shader REPLACES it with the map
    // (buildings.ts texturePoolMaterial, facadesrt.ts), so the bricks are not tinted — and when
    // the map cannot load (no asset library in `just dev`: every DC block drew white for weeks,
    // 2026-12-07) the colour the massing chose is what stands, not white.
    b.col.push(reflectance(colour[0]), reflectance(colour[1]), reflectance(colour[2]))
    b.pal.push(pal)
    b.lay.push(layer)
    if (wall) b.fw.push(wall.s[i], wall.w, wall.h, wall.base)
    else b.fw.push(0, 0, 0, 0)
    if (wall?.st) b.fs.push(wall.st[0], wall.st[1], wall.st[2], wall.st[3])
    else b.fs.push(-1, 0, 0, 0)
    if (wall?.g) b.fg.push(wall.g[0] + ((wall.g[1] - wall.g[0]) * wall.s[i]) / wall.w, (wall.g[1] - wall.g[0]) / wall.w)
    else b.fg.push(-1e4, 0)
  })
  b.idx.push(k, k + 1, k + 2)
}

/** Move every edge of a counter-clockwise ring out by `d` metres (in, when negative), corners mitred. */
export function offsetRing(r: [number, number][], d: number): [number, number][] {
  const n = r.length
  const out: [number, number][] = []
  for (let i = 0; i < n; i++) {
    const p = r[(i + n - 1) % n], q = r[i], s = r[(i + 1) % n]
    const l1 = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-6, l2 = Math.hypot(s[0] - q[0], s[1] - q[1]) || 1e-6
    const n1x = (q[1] - p[1]) / l1, n1y = -(q[0] - p[0]) / l1
    const n2x = (s[1] - q[1]) / l2, n2y = -(s[0] - q[0]) / l2
    const k = 1 + n1x * n2x + n1y * n2y
    // a needle of a corner would throw its mitre metres out: hold it to twice the offset
    const m = d / Math.max(k, 0.5)
    out.push([q[0] + (n1x + n2x) * m, q[1] + (n1y + n2y) * m])
  }
  return out
}

/** Does the inset ring still go the same way round as the one it came from, edge by edge? */
export function sound(r: [number, number][], q: [number, number][]): boolean {
  for (let i = 0; i < r.length; i++) {
    const j = (i + 1) % r.length
    if ((r[j][0] - r[i][0]) * (q[j][0] - q[i][0]) + (r[j][1] - r[i][1]) * (q[j][1] - q[i][1]) <= 0) return false
  }
  return signedArea(q) > 0 === signedArea(r) > 0
}

function insideRing(r: [number, number][], x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit
  }
  return hit
}

function pushDeckTri(b: Build, p: [number, number], q: [number, number], s: [number, number], z: number, colour: [number, number, number], pal: number, layer: number) {
  pushTri(b, p[0], p[1], z, q[0], q[1], z, s[0], s[1], z, colour, pal, layer)
  // plan metres in the wall's frame: along is x, and north rides in the slot a wall keeps its height in
  const v = [p, q, s]
  for (let k = 0; k < 3; k++) {
    const f = b.fw.length - 12 + k * 4
    b.fw[f] = v[k][0]; b.fw[f + 1] = 1; b.fw[f + 2] = v[k][1]; b.fw[f + 3] = 0
    b.fs[f] = COVER.deck; b.fs[f + 1] = 0.5; b.fs[f + 2] = 1; b.fs[f + 3] = 0
  }
}

/** A level roof over an outline and round its courtyards. */
function pushDeck(b: Build, rings: [number, number][][], z: number, colour: [number, number, number], pal: number, layer: number) {
  const pts = rings.flat()
  const holes: number[] = []
  for (let i = 1, at = rings[0].length; i < rings.length; at += rings[i].length, i++) holes.push(at)
  const tri = Earcut.triangulate(pts.flat(), holes, 2)
  for (let i = 0; i < tri.length; i += 3) {
    const p = pts[tri[i]]
    let q = pts[tri[i + 1]], s = pts[tri[i + 2]]
    if ((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]) < 0) [q, s] = [s, q]
    pushDeckTri(b, p, q, s, z, colour, pal, layer)
  }
}

/** An upright box on the roof, turned by (ux, uy), sides and top, no floor. */
function pushBox(b: Build, cx: number, cy: number, ux: number, uy: number, w: number, d: number, z0: number, z1: number, side: [number, number, number], top: [number, number, number], pal: number) {
  const c = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, e]) => [cx + ux * a * w / 2 - uy * e * d / 2, cy + uy * a * w / 2 + ux * e * d / 2])
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = c[i], [bx, by] = c[(i + 1) % 4]
    pushTri(b, ax, ay, z0, bx, by, z0, bx, by, z1, side, pal, -1)
    pushTri(b, ax, ay, z0, bx, by, z1, ax, ay, z1, side, pal, -1)
  }
  pushTri(b, c[0][0], c[0][1], z1, c[1][0], c[1][1], z1, c[2][0], c[2][1], z1, top, pal, -1)
  pushTri(b, c[0][0], c[0][1], z1, c[2][0], c[2][1], z1, c[3][0], c[3][1], z1, top, pal, -1)
}

/** A moulding round the building: out from the wall at `z0`, `out` metres proud, up to `z1`. */
function pushBand(b: Build, r: [number, number][], out: number, z0: number, z1: number, colour: [number, number, number], pal: number, layer: number) {
  const q = offsetRing(r, out)
  if (!sound(r, q)) return
  for (let i = 0; i < r.length; i++) {
    const j = (i + 1) % r.length
    if (Math.hypot(r[j][0] - r[i][0], r[j][1] - r[i][1]) < 0.05) continue
    const quad = (p0: [number, number], a: number, p1: [number, number], p2: [number, number], c: number, p3: [number, number]) => {
      pushTri(b, p0[0], p0[1], a, p1[0], p1[1], a, p2[0], p2[1], c, colour, pal, layer)
      pushTri(b, p0[0], p0[1], a, p2[0], p2[1], c, p3[0], p3[1], c, colour, pal, layer)
    }
    quad(r[i], z0, r[j], q[j], z0 + (z1 - z0) * 0.45, q[i]) // the soffit slopes out
    quad(q[i], z0 + (z1 - z0) * 0.45, q[j], q[j], z1, q[i])
    quad(q[i], z1, q[j], r[j], z1, r[i])
  }
}

/** Where a styled building's roof lies: behind a parapet, when its outline leaves room for one (`inners`: its inside faces) */
export function roofDeck(rings: [number, number][][], top: number, parapet: number): { deck: number; inners: [number, number][][] | null } {
  const inners = rings.map((q) => offsetRing(q, -0.34))
  return rings.every((q, i) => sound(q, inners[i])) ? { deck: top - Math.min(0.9, parapet * 0.8), inners } : { deck: top, inners: null }
}

/** a box on a roof: its middle, its size along `ex, ey` and across, its height. `house`: the lift comes up in it */
export interface Plant { x: number; y: number; ex: number; ey: number; w: number; d: number; h: number; side: 'wall' | 'grey' | 'pale'; lid: 'roof' | 'dark'; house: boolean }

/** What stands on a flat roof: placed by the building's own numbers, kept clear of the edge. `r` counter-clockwise. */
export function roofPlant(r: [number, number][], yards: [number, number][][], style: number, seed: number, area: number, tall: number): Plant[] {
  const out: Plant[] = []
  if (area < 180 || style === STYLE.deck) return out
  let rnd = Math.floor(seed * 4294967295) >>> 0
  const next = () => { rnd = (Math.imul(rnd, 1664525) + 1013904223) >>> 0; return rnd / 4294967296 }
  for (let i = 0; i < 4; i++) next()
  let ex = 1, ey = 0, best = 0
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (let i = 0; i < r.length; i++) {
    const j = (i + 1) % r.length
    const l = Math.hypot(r[j][0] - r[i][0], r[j][1] - r[i][1])
    if (l > best) { best = l; ex = (r[j][0] - r[i][0]) / l; ey = (r[j][1] - r[i][1]) / l }
    x0 = Math.min(x0, r[i][0]); x1 = Math.max(x1, r[i][0]); y0 = Math.min(y0, r[i][1]); y1 = Math.max(y1, r[i][1])
  }
  const placed: [number, number, number][] = []
  const fits = (x: number, y: number, w: number, d: number): boolean => {
    const rad = Math.hypot(w, d) / 2
    for (const [px, py, pr] of placed) if (Math.hypot(px - x, py - y) < pr + rad + 0.6) return false
    for (const [a, e] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
      const w2 = w / 2 + 1.8, d2 = d / 2 + 1.8
      const px = x + ex * a * w2 - ey * e * d2, py = y + ey * a * w2 + ex * e * d2
      if (!insideRing(r, px, py) || yards.some((q) => insideRing(q, px, py))) return false
    }
    placed.push([x, y, rad])
    return true
  }
  const put = (w: number, d: number, h: number, side: Plant['side'], lid: Plant['lid'], house = false) => {
    for (let t = 0; t < 10; t++) {
      const x = x0 + (x1 - x0) * (t < 3 ? 0.35 + 0.3 * next() : next()), y = y0 + (y1 - y0) * (t < 3 ? 0.35 + 0.3 * next() : next())
      if (!fits(x, y, w, d)) continue
      out.push({ x, y, ex, ey, w, d, h, side, lid, house })
      return
    }
  }
  if (tall > 12) {
    const k = Math.min(1.6, Math.sqrt(area) / 28)
    put(7 * k + 3 * next(), 4.5 * k + 2 * next(), 3.4 + 1.6 * next(), style === STYLE.curtain ? 'grey' : 'wall', 'roof', true)
    if (area > 2200) put(9 * next() + 6, 6, 3 + 1.4 * next(), 'grey', 'dark')
  }
  const units = Math.min(16, Math.floor(area / (style === STYLE.shed ? 900 : 260)) + 1)
  for (let i = 0; i < units; i++) put(1.6 + 2.6 * next(), 1.3 + 1.1 * next(), 1.1 + 0.9 * next(), next() > 0.5 ? 'grey' : 'pale', 'dark')
  return out
}

/**
 * The top of a styled building: a roof set down behind a parapet with a coping on it, the
 * mouldings its style carries, and the plant that stands on every flat roof there is (the lift
 * house, the air handlers), which is most of what a skyline is made of from above and from afar.
 */
function flatTop(b: Build, r: [number, number][], yards: [number, number][][], foot: number, top: number, fl: { ground: number; parapet: number }, style: number, seed: number, area: number, wall: [number, number, number], roof: [number, number, number], wi: number, ri: number, wallLayer: number, roofLayer: number) {
  const rings = [r, ...yards]
  const { deck, inners } = roofDeck(rings, top, fl.parapet)
  const cap: [number, number, number] = [Math.min(1, wall[0] * 1.15), Math.min(1, wall[1] * 1.15), Math.min(1, wall[2] * 1.15)]
  pushDeck(b, inners ?? rings, deck, roof, 100 + ri, roofLayer)
  if (inners) rings.forEach((r, k) => {
    const inner = inners[k]
    for (let i = 0; i < r.length; i++) {
      const j = (i + 1) % r.length
      // the coping, then the parapet's inside face
      pushTri(b, r[i][0], r[i][1], top, r[j][0], r[j][1], top, inner[j][0], inner[j][1], top, cap, wi, wallLayer)
      pushTri(b, r[i][0], r[i][1], top, inner[j][0], inner[j][1], top, inner[i][0], inner[i][1], top, cap, wi, wallLayer)
      pushTri(b, inner[j][0], inner[j][1], deck, inner[i][0], inner[i][1], deck, inner[i][0], inner[i][1], top, wall, wi, wallLayer)
      pushTri(b, inner[j][0], inner[j][1], deck, inner[i][0], inner[i][1], top, inner[j][0], inner[j][1], top, wall, wi, wallLayer)
    }
  })
  const tall = top - foot
  if (style === STYLE.classical) {
    pushBand(b, r, 0.75, top - fl.parapet - 0.55, top - fl.parapet + 0.25, cap, wi, wallLayer)
    pushBand(b, r, 0.28, foot + fl.ground - 0.35, foot + fl.ground, cap, wi, wallLayer)
  } else if (style === STYLE.masonry && tall > 8) {
    if ((seed * 41) % 1 > 0.35) pushBand(b, r, 0.42, top - 0.75, top - 0.12, cap, wi, wallLayer)
  } else if (style === STYLE.retail) {
    pushBand(b, r, 0.12, top - 0.35, top + 0.02, cap, wi, wallLayer)
  }

  const tone = { wall, grey: [0.42, 0.42, 0.41], pale: [0.55, 0.55, 0.53], roof, dark: [0.20, 0.20, 0.20] } as Record<Plant['side'] | Plant['lid'], [number, number, number]>
  for (const p of roofPlant(r, yards, style, seed, area, tall)) pushBox(b, p.x, p.y, p.ex, p.ey, p.w, p.d, deck, deck + p.h, tone[p.side], tone[p.lid], 100 + ri)
}

/**
 * Build the massing for a cell. `yieldFn`, when given, is awaited between buildings so the
 * main-thread fallback can hand the frame back; the worker passes nothing.
 */
export async function buildMassing(list: MassInput[], pool: MassPool | null, yieldFn?: () => Promise<void>): Promise<MassArrays> {
  const b: Build = { pos: [], col: [], pal: [], lay: [], idx: [], fw: [], fs: [], fg: [] }
  let gabled = 0
  let fromLidar = 0
  for (const bd of list) {
    if (yieldFn) await yieldFn()
    const ring = (bd.ring ?? []) as [number, number][]
    if (ring.length < 3) continue
    const h = Math.max(2.4, bd.height ?? 6)
    if (bd.heightSrc === 'lidar' || bd.heightSrc === 'osm') fromLidar++
    const base = bd.base

    // wind the ring counter-clockwise so wall quads face outward
    const cw = signedArea(ring) < 0
    const r = cw ? [...ring].reverse() : ring
    const key = bd.key ?? r[0]
    const seed = hash2(key[0], key[1])
    if (bd.village) {
      villageFaces(bd.village, ccw(ring), (p, q, s, colour, wall) => pushTri(b, p[0], p[1], p[2], q[0], q[1], q[2], s[0], s[1], s[2], colour, -1, -1, wall))
      const d = villageDeck(bd.village, ccw(ring))
      if (d.ring.length >= 3) pushDeck(b, [d.ring], d.z, [0.40, 0.39, 0.37], -1, -1)
      gabled++
      continue
    }
    // the ENTRY every vertex remembers (0..6 a wall, 100 + 0..3 a roof) is what a style swap
    // recolours by (buildings.ts); the colour drawn by default is the building's kind's (W4a)
    const wi = Math.floor(seed * WALLS.length) % WALLS.length
    const ri = Math.floor(hash2(key[1], key[0]) * ROOFS.length) % ROOFS.length
    const style = bd.style ?? STYLE.none
    const wall = style >= 0 ? styleWall(style, seed) : wallFor(h, bd.area ?? 0, seed)
    const roof = roofFor(h, bd.area ?? 0, hash2(key[1], key[0]))
    let wallLayer = -1
    let roofLayer = -1
    const fc = pool?.facades && bd.fslot !== undefined && bd.fslot >= 0 ? pool.facades.classes[bd.fslot] : null
    if (pool?.facades) {
      // ONE WALL AND ONE ROOF PER BUILDING, from its class's pools, by its own key: the same
      // building draws the same bricks on every load and in whichever tile holds it
      if (fc) {
        const bkey = buildingKey(bd.key ? [bd.key] : r)
        const w = pickWeighted(fc.walls.map((e) => e.weight), bkey, 0x5bd1e995)
        const f = pickWeighted(fc.roofs.map((e) => e.weight), bkey, 0x27d4eb2f)
        if (w >= 0) wallLayer = packLayer(bd.fslot!, fc.walls[w].layer)
        if (f >= 0) roofLayer = packLayer(bd.fslot!, fc.roofs[f].layer)
      }
    } else {
      wallLayer = pool?.wallIds.length ? pool.wallIds.findIndex((id) => id === pickFromPool(pool.wallIds, Math.floor(seed * 65536), pool.seed)) : -1
      roofLayer = pool?.roofIds.length ? pool.wallIds.length + pool.roofIds.findIndex((id) => id === pickFromPool(pool.roofIds, Math.floor(hash2(r[0][1], r[0][0]) * 65536), pool.seed + 7)) : -1
    }

    // house-sized things get a gable; sheds, strip malls, warehouses and towers stay flat
    const area = bd.area ?? 0
    const rect = bd.rect
    const gable = style < 0 && !!rect && area > 25 && area < 500 && h < 12 && rect.d > 3
    const eaves = gable ? base + h * 0.7 : base + h

    const fl = style >= 0 ? storeysFor(style, h, bd.levels) : null
    const st: [number, number, number, number] | undefined = fl ? [style, seed, fl.ground, fl.storey] : undefined

    // the courtyards run the other way round, so their walls face into them by the same rule
    const yards = (bd.holes ?? []).filter((q) => q.length >= 3).map((q) => (signedArea(q) > 0 ? [...q].reverse() : q))
    for (const w of [r, ...yards]) for (let i = 0; i < w.length; i++) {
      const [x0, y0] = w[i]
      const [x1, y1] = w[(i + 1) % w.length]
      // the wall's frame for the procedural facade: metres along it from this corner, its width
      const wlen = Math.hypot(x1 - x0, y1 - y0)
      const wf = fl ? { w: wlen, h: eaves - base, base, st, g: w === r ? bd.rises?.[i] : undefined } : { w: wlen, h: eaves - base, base, st: [COVER.siding, seed, 1, 0] as [number, number, number, number] }
      pushTri(b, x0, y0, base, x1, y1, base, x1, y1, eaves, wall, wi, wallLayer, { ...wf, s: [0, wlen, wlen] })
      pushTri(b, x0, y0, base, x1, y1, eaves, x0, y0, eaves, wall, wi, wallLayer, { ...wf, s: [0, wlen, 0] })
      // from the floor down into the ground
      const foot = bd.foot ?? base
      if (foot < base) {
        const ff = { w: wlen, h: base - foot, base: foot, st: [COVER.foundation, seed, 1, 0] as [number, number, number, number] }
        const stone = FOOTINGS[Math.floor(hash2(key[0] + 5.3, key[1]) * FOOTINGS.length) % FOOTINGS.length]
        pushTri(b, x0, y0, foot, x1, y1, foot, x1, y1, base, stone, -1, -1, { ...ff, s: [0, wlen, wlen] })
        pushTri(b, x0, y0, foot, x1, y1, base, x0, y0, base, stone, -1, -1, { ...ff, s: [0, wlen, 0] })
      }
    }

    if (gable && rect && !yards.length) {
      // rect.yaw_deg is a MATH angle counter-clockwise from east describing the long axis — the
      // long axis is (cos, sin) of it, in SITE coordinates. The ring is carved into rectangles in
      // that frame and each one gets a gable along ITS long side; a ring that carves to nothing (a
      // round or diagonal footprint) falls back to one ridge over the bounding rectangle.
      const cxs = r.reduce((s, p) => s + p[0], 0) / r.length
      const cys = r.reduce((s, p) => s + p[1], 0) / r.length
      const a2 = (rect.yaw_deg * Math.PI) / 180
      const ux = Math.cos(a2), uy = Math.sin(a2) // along the long axis
      const vx = -uy, vy = ux // across it
      const cell = Math.max(0.5, Math.sqrt(area) / 40)
      let pieces = carveRects(r, cxs, cys, ux, uy, cell)
      if (!pieces.length) pieces = [{ u0: -rect.w / 2, u1: rect.w / 2, v0: -rect.d / 2, v1: rect.d / 2 }]
      const OVER = 0.3 // eaves overhang past the wall
      const at = (u: number, v: number, y: number): [number, number, number] => [cxs + ux * u + vx * v, cys + uy * u + vy * v, y]
      for (const q of pieces) {
        const w = q.u1 - q.u0, d = q.v1 - q.v0
        const alongU = w >= d // the ridge runs along the longer side
        const pu0 = q.u0 - OVER, pu1 = q.u1 + OVER, pv0 = q.v0 - OVER, pv1 = q.v1 + OVER
        // the ridge line, at the piece's centre across its short axis; a narrow piece stays lower
        // so a porch roof does not tower over the house it is attached to
        const rise = Math.min(h - (eaves - base), Math.min(w, d) * 0.45)
        const ry = eaves + rise
        const um = (pu0 + pu1) / 2, vm = (pv0 + pv1) / 2
        const e00 = at(pu0, pv0, eaves), e10 = at(pu1, pv0, eaves), e11 = at(pu1, pv1, eaves), e01 = at(pu0, pv1, eaves)
        // metres along the ridge (a roof) or along the wall (its gable end), and how much longer the
        // slope is than it is high: enough for the shader to lay courses
        const run = Math.min(pu1 - pu0, pv1 - pv0) / 2
        const slopeK = Math.hypot(run, rise) / Math.max(rise, 0.05)
        const cover = (kind: number, k: number, ...p: [number, number, number][]) => {
          const onU = kind === COVER.shingle ? alongU : !alongU
          const d = p.map((q) => (onU ? (q[0] - cxs) * ux + (q[1] - cys) * uy : (q[0] - cxs) * vx + (q[1] - cys) * vy) + 100)
          return { s: d as [number, number, number], w: 1, h: 0, base, st: [kind, seed, k, 0] as [number, number, number, number] }
        }
        if (alongU) {
          const rA = at(pu0, vm, ry), rB = at(pu1, vm, ry)
          pushTri(b, e00[0], e00[1], e00[2], e10[0], e10[1], e10[2], rB[0], rB[1], rB[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e00, e10, rB))
          pushTri(b, e00[0], e00[1], e00[2], rB[0], rB[1], rB[2], rA[0], rA[1], rA[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e00, rB, rA))
          pushTri(b, e11[0], e11[1], e11[2], e01[0], e01[1], e01[2], rA[0], rA[1], rA[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e11, e01, rA))
          pushTri(b, e11[0], e11[1], e11[2], rA[0], rA[1], rA[2], rB[0], rB[1], rB[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e11, rA, rB))
          pushTri(b, e00[0], e00[1], e00[2], rA[0], rA[1], rA[2], e01[0], e01[1], e01[2], wall, wi, wallLayer, cover(COVER.siding, 1, e00, rA, e01))
          pushTri(b, e10[0], e10[1], e10[2], e11[0], e11[1], e11[2], rB[0], rB[1], rB[2], wall, wi, wallLayer, cover(COVER.siding, 1, e10, e11, rB))
        } else {
          const rA = at(um, pv0, ry), rB = at(um, pv1, ry)
          pushTri(b, e10[0], e10[1], e10[2], e11[0], e11[1], e11[2], rB[0], rB[1], rB[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e10, e11, rB))
          pushTri(b, e10[0], e10[1], e10[2], rB[0], rB[1], rB[2], rA[0], rA[1], rA[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e10, rB, rA))
          pushTri(b, e01[0], e01[1], e01[2], e00[0], e00[1], e00[2], rA[0], rA[1], rA[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e01, e00, rA))
          pushTri(b, e01[0], e01[1], e01[2], rA[0], rA[1], rA[2], rB[0], rB[1], rB[2], roof, 100 + ri, roofLayer, cover(COVER.shingle, slopeK, e01, rA, rB))
          pushTri(b, e00[0], e00[1], e00[2], e10[0], e10[1], e10[2], rA[0], rA[1], rA[2], wall, wi, wallLayer, cover(COVER.siding, 1, e00, e10, rA))
          pushTri(b, e11[0], e11[1], e11[2], e01[0], e01[1], e01[2], rB[0], rB[1], rB[2], wall, wi, wallLayer, cover(COVER.siding, 1, e11, e01, rB))
        }
      }
      gabled++
    } else {
      if (fl) {
        flatTop(b, r, yards, base, eaves, fl, style, seed, area, wall, roof, wi, ri, wallLayer, roofLayer)
        continue
      }
      // a flat roof with no parapet: what a shed or a church gets
      pushDeck(b, [r, ...yards], eaves, roof, 100 + ri, roofLayer)
    }
  }

  const pos = Float32Array.from(b.pos)
  const col = Float32Array.from(b.col)
  const pal = Int16Array.from(b.pal)
  const lay = Float32Array.from(b.lay)
  const idx = Uint32Array.from(b.idx)
  const fw = Float32Array.from(b.fw)
  const fs = Float32Array.from(b.fs)
  const fg = Float32Array.from(b.fg)
  const norm = new Float32Array(pos.length)
  flatNormals(pos, idx, norm)
  return { pos, col, pal, lay, idx, norm, fw, fs, fg, gabled, fromLidar }
}

/**
 * Indexed normals for a mesh whose vertices are never shared. Each index appears in exactly one
 * triangle, so the accumulated normal is the face normal — the same result `computeVertexNormals`
 * gives this geometry.
 */
export function flatNormals(pos: Float32Array, idx: Uint32Array, out: Float32Array): void {
  out.fill(0)
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3
    const abx = pos[b] - pos[a], aby = pos[b + 1] - pos[a + 1], abz = pos[b + 2] - pos[a + 2]
    const acx = pos[c] - pos[a], acy = pos[c + 1] - pos[a + 1], acz = pos[c + 2] - pos[a + 2]
    let nx = aby * acz - abz * acy
    let ny = abz * acx - abx * acz
    let nz = abx * acy - aby * acx
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
    nx /= len; ny /= len; nz /= len
    out[a] = nx; out[a + 1] = ny; out[a + 2] = nz
    out[b] = nx; out[b + 1] = ny; out[b + 2] = nz
    out[c] = nx; out[c + 1] = ny; out[c + 2] = nz
  }
}
