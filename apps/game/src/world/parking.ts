// Parking lots: the asphalt a strip mall is mostly made of, and the paint on it.
//
// Crofton has 233 `amenity=parking` polygons, from a 34 m² pull-in to a 64 000 m² park-and-ride,
// and we drew none of them — so every shopping centre on the site was a row of buildings standing
// in grass with a road going past. A lot is not a texture problem; what makes one read as a car
// park at any distance is the STALL GRID, the regular ladder of white bays either side of an
// aisle, and that is what most of this file is about.
//
// Where the bays go is parkinglayout.ts: whole double rows on one axis, fitted round the ways OSM maps
// through the lot. This draws them: the asphalt, the paint a couple of centimetres above it, and the
// kerbed islands and wheel stops that stand on it.
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import { BoundsIndex } from './strip'
import type { Manifest } from './site'
import { hash01, pavementMaterial } from '../visuals/pavement'
import { injectPaintWear } from '../visuals/paintwear'
import { chainCompile } from '../visuals/shading'
import { layoutLotSteps } from './parkinglayout'
import { nearIndex } from './planindex'
import { drain } from './budget'
import { buildParkedCars, type ParkedSpot } from './parkedcars'
import type { Climbs } from './climb'
import { buildLotLamps, planLotLamps, type LotLamp } from './lotlamps'
import type { Lamp } from '../visuals/lightgrid'
import * as T from '../tuning'

export interface ParkingResult {
  group: THREE.Group
  counts: { lots: number; stalls: number; skippedOnRoad: number; skippedKind: number; islands: number; accessible: number; stops: number; cars: number }
  /** where the planted islands want a tree, site metres (y north) */
  trees: { kind: 'tree'; x: number; y: number; z: number; h_m: number }[]
  /** the light of the poles between the rows */
  lamps: Lamp[]
}

type Pt = [number, number] // world x, z

const EPS = 1e-6

// one material a class, and one paint, for every cell: a streamed cell must not compile its own
const lotMats = new Map<string, THREE.MeshStandardMaterial>()
const lotMaterial = (cls: string) => {
  let m = lotMats.get(cls)
  if (!m) {
    lotMats.set(cls, (m = pavementMaterial(cls)))
    // A little ahead of the terrain at the rim, where both are drawn, and no more: at -6 a kerb 15 cm
    // high was behind the asphalt it stands on from anywhere but overhead.
    Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
  }
  return m
}
let paintMat: THREE.MeshStandardMaterial | null = null
const stallPaint = () => {
  if (!paintMat) {
    paintMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.7, metalness: 0, side: THREE.DoubleSide, forceSinglePass: true,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })
    chainCompile(paintMat, injectPaintWear, 'paint-wear')
  }
  return paintMat
}

let islandMat: THREE.MeshStandardMaterial | null = null
const islandMaterial = () => (islandMat ??= Object.assign(upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), 'stone'), { userData: { soaks: 1 } }))

const WHITE = [0.5, 0.5, 0.48], BLUE = [0.02, 0.09, 0.3]
const CONCRETE = [0.42, 0.41, 0.38], MULCH = [0.085, 0.055, 0.035]
const KERB_H = 0.15, KERB_W = 0.16

/** Even-odd point in polygon, on world x/z. */
function inside(poly: Pt[], x: number, z: number): boolean {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]
    const [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + EPS) + xi) c = !c
  }
  return c
}

/** the outline wound so that `slab`'s sides face out and its top up */
function outward(p: Pt[]): Pt[] {
  let a = 0
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]
  return a > 0 ? p : [...p].reverse()
}

function ringArea(poly: Pt[]): number {
  let a = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1]
  return Math.abs(a) / 2
}

/**
 * The lot's surface, triangulated.
 *
 * `THREE.Shape` does the ear clipping and handles the holes an OSM multipolygon brings with it
 * (an island in the middle of a car park is usually a building or a planter). The shape is built
 * in x/z and the height comes afterwards, per vertex, from the ground — a lot on a slope is still
 * a flat plane in OSM and very much is not one on the site.
 */
function* lotGeometry(ring: Pt[], holes: Pt[][], groundAt: (x: number, z: number) => number | null, fallbackY: number): Generator<void, THREE.BufferGeometry | null> {
  if (ring.length < 3) return null
  const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, z)))
  for (const h of holes) {
    if (h.length >= 3) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, z))))
  }
  let geo: THREE.ShapeGeometry
  try {
    geo = new THREE.ShapeGeometry(shape)
  } catch {
    return null
  }
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  if (!pos || pos.count < 3) {
    geo.dispose()
    return null
  }
  // ShapeGeometry lays the shape in the XY plane; lift it into XZ and put it on the ground
  const out = new THREE.BufferGeometry()
  const flat: number[] = []
  for (let i = 0; i < pos.count; i++) flat.push(pos.getX(i), pos.getY(i))
  const fine = refine(flat, Array.from(geo.index?.array ?? flat.keys()).slice(0, geo.index ? undefined : pos.count), T.PARKING_CELL_M)
  const n = fine.xz.length / 2
  const arr = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    if (i % 24 === 0) yield
    const x = fine.xz[i * 2]
    const z = fine.xz[i * 2 + 1]
    arr[i * 3] = x
    arr[i * 3 + 1] = (groundAt(x, z) ?? fallbackY) + T.PARKING_LIFT
    arr[i * 3 + 2] = z
  }
  out.setAttribute('position', new THREE.BufferAttribute(arr, 3))
  {
    // ShapeGeometry winds for the XY plane; moving Y→Z flips the facing, so reverse it
    const src = fine.idx
    const flipped = new Uint32Array(src.length)
    for (let i = 0; i < src.length; i += 3) {
      flipped[i] = src[i]
      flipped[i + 1] = src[i + 2]
      flipped[i + 2] = src[i + 1]
    }
    out.setIndex(new THREE.BufferAttribute(flipped, 1))
  }
  out.computeVertexNormals()
  geo.dispose()
  return out
}

/**
 * Split a flat triangulation until no edge in plan is longer than `max`, keeping it watertight.
 *
 * Ear clipping only uses the ring's own corners, so a 150 m lot was a few triangles strung between
 * points on its rim: the ground came up through the middle of it, and the car drove on ground the
 * asphalt was floating over. Whether an edge splits depends on that edge alone, so two triangles
 * that share one always agree and no crack opens between them.
 */
export function refine(xz: number[], idx: number[], max: number): { xz: number[]; idx: number[] } {
  const pts = xz.slice()
  let tris = idx.slice()
  const long2 = max * max
  for (let pass = 0; pass < 12; pass++) {
    const mids = new Map<string, number>()
    const mid = (a: number, b: number): number => {
      const dx = pts[a * 2] - pts[b * 2], dz = pts[a * 2 + 1] - pts[b * 2 + 1]
      if (dx * dx + dz * dz <= long2) return -1
      const k = a < b ? `${a},${b}` : `${b},${a}`
      let m = mids.get(k)
      if (m === undefined) {
        m = pts.length / 2
        pts.push((pts[a * 2] + pts[b * 2]) / 2, (pts[a * 2 + 1] + pts[b * 2 + 1]) / 2)
        mids.set(k, m)
      }
      return m
    }
    const out: number[] = []
    for (let t = 0; t < tris.length; t += 3) {
      let a = tris[t], b = tris[t + 1], c = tris[t + 2]
      let ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
      const n = +(ab >= 0) + +(bc >= 0) + +(ca >= 0)
      if (n === 0) { out.push(a, b, c); continue }
      if (n === 3) { out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); continue }
      // turn it until ab is split and, with two, ca is the edge that is not
      while (ab < 0 || (n === 2 && ca >= 0)) { [a, b, c] = [b, c, a]; [ab, bc, ca] = [bc, ca, ab] }
      if (n === 1) out.push(a, ab, c, ab, b, c)
      else out.push(ab, b, bc, a, ab, bc, a, bc, c)
    }
    tris = out
    if (!mids.size) break
  }
  return { xz: pts, idx: tris }
}

/** A painted stripe on the ground: a thin quad from a to b, `w` wide, at the given heights. */
function stripe(into: { pos: number[]; idx: number[]; col: number[] }, ax: number, az: number, bx: number, bz: number, ya: number, yb: number, w: number, rgb = WHITE) {
  const dx = bx - ax
  const dz = bz - az
  const l = Math.hypot(dx, dz)
  if (l < 1e-3) return
  const nx = (-dz / l) * w * 0.5
  const nz = (dx / l) * w * 0.5
  const base = into.pos.length / 3
  into.pos.push(ax - nx, ya, az - nz, ax + nx, ya, az + nz, bx + nx, yb, bz + nz, bx - nx, yb, bz - nz)
  into.col.push(...rgb, ...rgb, ...rgb, ...rgb)
  into.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

/** Something low with a flat top and upright sides, e.g. a kerb: an outline's corners, y at each, and its height. */
function slab(into: { pos: number[]; idx: number[]; col: number[] }, pts: Pt[], y: number[], h: number, rgb: number[]) {
  const n = pts.length
  const tri = (a: number[], b: number[], c: number[]) => {
    const base = into.pos.length / 3
    // faces outward whichever way the outline runs: the sides are told by the middle, the top by up
    into.pos.push(...a, ...b, ...c)
    into.col.push(...rgb, ...rgb, ...rgb)
    into.idx.push(base, base + 1, base + 2)
  }
  const top = pts.map((p, i) => [p[0], y[i] + h, p[1]]), foot = pts.map((p, i) => [p[0], y[i] - 0.12, p[1]])
  for (let i = 1; i + 1 < n; i++) tri(top[0], top[i + 1], top[i])
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    tri(foot[i], top[i], top[j])
    tri(foot[i], top[j], foot[j])
  }
}

/**
 * Build every parking lot on the site.
 *
 * `edgeDistance` decides which lots are real: a polygon that lies over a carriageway is either an
 * OSM lot that includes its own access road, or one whose road we have drawn straight through, and
 * paving it puts a second surface on top of the one the car drives on.
 */
/**
 * Is this world point on a parking surface?
 *
 * Built from the manifest alone, so `scene.ts` can have it BEFORE the grass is planted — the
 * parking meshes are made much later and the grass needs the answer first. Without it the verge
 * planter only knows `roadDistance`, so it happily grows turf across a supermarket car park:
 * visible as green tufts scattered over the asphalt in any open lot.
 *
 * Rings are bucketed by bounds, because a network site has hundreds of lots and this is called
 * once per candidate blade.
 */
export function parkingCover(manifest: Pick<Manifest, 'parking'>, margin = 0.5): { at: (x: number, z: number) => boolean; add: (lots: NonNullable<Manifest['parking']>) => void } {
  const shaped = (lots: NonNullable<Manifest['parking']>) => lots.filter((l) => (l.ring?.length ?? 0) >= 3 && isPaved(l.kind)).map((l) => {
    const ring = l.ring.map(([x, y]) => [x, -y] as Pt)
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const [x, z] of ring) {
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (z < z0) z0 = z
      if (z > z1) z1 = z
    }
    return { ring, holes: (l.holes ?? []).map((h) => h.map(([x, y]) => [x, -y] as Pt)), bounds: [x0, z0, x1, z1] as [number, number, number, number] }
  })
  const rings = shaped(manifest.parking ?? [])
  let index = new BoundsIndex(rings, 250, margin + 1)
  const add = (lots: NonNullable<Manifest['parking']>) => {
    const more = shaped(lots)
    if (!more.length) return
    rings.push(...more)
    index = new BoundsIndex(rings, 250, margin + 1)
  }

  /** distance from (x, z) to the nearest ring edge — the ring is dilated by `margin` */
  const nearEdge = (ring: Pt[], x: number, z: number): boolean => {
    const m2 = margin * margin
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[j], [bx, bz] = ring[i]
      const dx = bx - ax, dz = bz - az
      const len2 = dx * dx + dz * dz
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0
      const qx = ax + t * dx - x, qz = az + t * dz - z
      if (qx * qx + qz * qz < m2) return true
    }
    return false
  }

  // DILATED BY `margin`. The grass tests a 1 m CELL CENTRE and then scatters the blade up to 1.6 m
  // from it, so blades do lean past a lot's edge; it used to be 3 m to keep them off, which left a
  // bald ring round every lot. The ground cover (roadcover.ts) now cuts each blade on the asphalt
  // that was drawn, so this only has to save planting what would never be seen.
  const at = (x: number, z: number) => index.firstAt(x, z, (r) => ((inside(r.ring, x, z) && !r.holes.some((h) => inside(h, x, z))) || nearEdge(r.ring, x, z) ? true : null)) === true
  return { at, add }
}

/** a roof or a basement is not ground to pave */
export const isPaved = (kind: string) => kind !== 'multi-storey' && kind !== 'underground' && kind !== 'rooftop'

/** Every lot in one call. */
export const buildParking = (...a: Parameters<typeof buildParkingSteps>): ParkingResult => drain(buildParkingSteps(...a))
export function* buildParkingSteps(
  manifest: Manifest,
  groundAt: (x: number, z: number) => number | null,
  edgeDistance: (x: number, z: number) => number,
  /**
   * The same, to the nearest CARRIAGEWAY only. `edgeDistance` counts a lot's own aisles as road, and
   * a lot well mapped with aisles is mostly aisle: by that measure 38 of crofton-world's 98 lots, 36 %
   * of the area, were "on a road" and left as grass. By this one, none is.
   */
  carriagewayDistance: (x: number, z: number) => number = edgeDistance,
  /** is there a building within `pad` metres? the accessible bays go by the door */
  nearBuilding: (x: number, z: number, pad: number) => boolean = () => false,
  /** where the wheels learn of its islands and wheel stops */
  climbs?: Pick<Climbs, 'block'>,
): Generator<void, ParkingResult> {
  const group = new THREE.Group()
  group.name = 'parking'
  const counts = { lots: 0, stalls: 0, skippedOnRoad: 0, skippedKind: 0, islands: 0, accessible: 0, stops: 0, cars: 0 }
  const trees: ParkingResult['trees'] = []
  const lots = manifest.parking ?? []
  if (!lots.length) return { group, counts, trees, lamps: [] }

  /**
   * THE LOT'S OWN SURFACE: the ground read on a `PARKING_CELL_M` lattice and laid straight between.
   * A 1 m lidar ground has cars, kerbs and noise in it, and paint set on that sank under asphalt
   * strung between coarser points: most of a lot's bays were painted and buried.
   */
  const lattice = new Map<string, number | null>()
  const knot = (i: number, j: number) => {
    const k = `${i},${j}`
    let y = lattice.get(k)
    if (y === undefined) {
      // a lot is graded: the mean of five readings, so a parked car in the lidar is not a hump in it
      const x = i * T.PARKING_CELL_M, z = j * T.PARKING_CELL_M
      let sum = 0, n = 0
      for (const [a, b] of [[0, 0], [1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]]) { const g = groundAt(x + a, z + b); if (g !== null) { sum += g; n++ } }
      lattice.set(k, (y = n ? sum / n : null))
    }
    return y
  }
  const surfaceAt = (x: number, z: number): number | null => {
    const u = x / T.PARKING_CELL_M, v = z / T.PARKING_CELL_M
    const i = Math.floor(u), j = Math.floor(v)
    const a = knot(i, j), b = knot(i + 1, j), c = knot(i, j + 1), d = knot(i + 1, j + 1)
    if (a === null || b === null || c === null || d === null) return groundAt(x, z)
    return (a * (1 - u + i) + b * (u - i)) * (1 - v + j) + (c * (1 - u + i) + d * (u - i)) * (v - j)
  }

  // the aisles, already in the manifest as driveways — no need to carry them twice
  const aisles: { pts: Pt[]; half: number; row: boolean }[] = []
  for (const d of manifest.driveways ?? []) {
    // 37 of crofton-world's 98 lots have no way tagged as an aisle, only plain service ways through
    // them, and those are the aisles; one outside every lot is dropped by the `inside` test below
    if (d.service === 'driveway' || d.service === 'alley') continue
    aisles.push({ pts: d.coords.map((c) => [c[0], -c[1]] as Pt), half: (d.width_m || 5) / 2, row: d.service === 'parking_aisle' })
  }

  const surf: { geo: THREE.BufferGeometry; cls: string; seed: number; ux: number; uz: number }[] = []
  const paint = { pos: [] as number[], idx: [] as number[], col: [] as number[] }
  const solid = { pos: [] as number[], idx: [] as number[], col: [] as number[] }
  /** who is parked, by 60 m square: a square is near or far as one */
  const parked = new Map<string, ParkedSpot[]>()
  const poles: (LotLamp & { y: number })[] = []

  for (const lot of lots) {
    if (!isPaved(lot.kind)) {
      counts.skippedKind++
      continue
    }
    const ring: Pt[] = lot.ring.map(([x, y]) => [x, -y] as Pt)
    if (ring.length < 3) continue

    // Does it lie over a carriageway? On a LATTICE over the lot's interior, not on ring midpoints:
    // a lot is rarely convex, so the midpoint of a vertex and the centroid is often outside it,
    // and the test was measuring points the lot does not contain.
    let cx = 0
    let cz = 0
    let x0 = Infinity
    let x1 = -Infinity
    let z0 = Infinity
    let z1 = -Infinity
    for (const [x, z] of ring) {
      cx += x
      cz += z
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      z0 = Math.min(z0, z)
      z1 = Math.max(z1, z)
    }
    cx /= ring.length
    cz /= ring.length
    let onRoad = 0
    let samples = 0
    const gstep = Math.max(2, Math.min(12, Math.hypot(x1 - x0, z1 - z0) / 12))
    for (let x = x0; x <= x1; x += gstep) {
      yield
      for (let z = z0; z <= z1; z += gstep) {
        if (!inside(ring, x, z)) continue
        samples++
        if (carriagewayDistance(x, z) < 0) onRoad++
      }
    }
    if (samples >= 4 && onRoad / samples > T.PARKING_ROAD_OVERLAP) {
      counts.skippedOnRoad++
      continue
    }

    const holes: Pt[][] = (lot.holes ?? []).map((h) => h.map(([x, y]) => [x, -y] as Pt))
    const geo = yield* lotGeometry(ring, holes, surfaceAt, lot.z)
    if (!geo) continue
    let lx = 1, lz = 0, longest = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const l = Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1])
      if (l > longest) { longest = l; lx = (ring[i][0] - ring[j][0]) / l; lz = (ring[i][1] - ring[j][1]) / l }
    }
    // the OSM tag decides; untagged is asphalt, as nearly every lot is
    surf.push({ geo, cls: /concrete|paving_stones/.test(lot.surface ?? '') ? 'concrete' : 'asphalt_aged', seed: hash01(`lot:${ring[0][0].toFixed(1)},${ring[0][1].toFixed(1)}`), ux: lx, uz: lz })
    counts.lots++

    // --- the stalls ----------------------------------------------------------------------------
    const W = T.PARKING_STALL_W, D = T.PARKING_STALL_D
    const yAt = (x: number, z: number) => (surfaceAt(x, z) ?? lot.z) + T.PARKING_LIFT
    // in short pieces, so a line bends with the asphalt instead of bridging it
    const draw = (ax: number, az: number, bx: number, bz: number, w = T.PARKING_PAINT_W, rgb = WHITE) => {
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 1.8))
      let x = ax, z = az, y = yAt(ax, az) + T.PARKING_PAINT_LIFT
      for (let q = 1; q <= n; q++) {
        const nx = ax + ((bx - ax) * q) / n, nz = az + ((bz - az) * q) / n, ny = yAt(nx, nz) + T.PARKING_PAINT_LIFT
        stripe(paint, x, z, nx, nz, y, ny, w, rgb)
        x = nx; z = nz; y = ny
      }
    }
    const ways = aisles.filter((a) => a.pts.some(([x, z]) => x > x0 - 30 && x < x1 + 30 && z > z0 - 30 && z < z1 + 30))
    const segs: [number, number, number, number, number, boolean][] = []
    for (const a of ways) for (let i = 1; i < a.pts.length; i++) {
      const [px, pz] = a.pts[i - 1], [qx, qz] = a.pts[i]
      if (inside(ring, (px + qx) / 2, (pz + qz) / 2) || inside(ring, px, pz) || inside(ring, qx, qz)) segs.push([px, pz, qx, qz, a.half + T.PARKING_AISLE_GAP - 0.4, a.row])
    }
    const waysNear = nearIndex(segs, ([ax, az, bx, bz, r]) => [ax, az, bx, bz, r])
    const onWay = (x: number, z: number, rows: boolean) => waysNear(x, z).some(([ax, az, bx, bz, r, row]) => {
      if (row && !rows) return false
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz
      const t = l2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
      return (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2 < r * r
    })
    if (ringArea(ring) < T.PARKING_MIN_GRID_M2) continue
    // The layout tries two dozen ways to lay the rows over the same ground and asks of every bay, each
    // time, how far the street is. That answer does not change: kept by half metres it is asked once.
    // And most of a lot is nowhere near a street: a point four metres clear answers for all round it.
    const taken = new Map<number, boolean>(), clear = new Map<number, boolean>()
    const offLimits = (x: number, z: number) => {
      const ci = Math.round((x - x0) / 4), cj = Math.round((z - z0) / 4), c = ci * 65536 + cj
      let far = clear.get(c)
      if (far === undefined) { const qx = x0 + ci * 4, qz = z0 + cj * 4; clear.set(c, (far = carriagewayDistance(qx, qz) > 4.5 && !nearBuilding(qx, qz, 4.5))) }
      if (far) return false
      const i = Math.round((x - x0) * 2), j = Math.round((z - z0) * 2), k = i * 65536 + j
      let t = taken.get(k)
      if (t === undefined) { const qx = x0 + i / 2, qz = z0 + j / 2; taken.set(k, (t = carriagewayDistance(qx, qz) < 0.75 || nearBuilding(qx, qz, 1))) }
      return t
    }
    const fit = (kept: (x: number, z: number) => boolean) => layoutLotSteps(ring, holes, {
      w: W, d: D, aisle: T.PARKING_AISLE_W, islandM2: T.PARKING_ISLAND_M2,
      blocked: (x, z) => kept(x, z) || offLimits(x, z),
      ways: segs.map(([ax, az, bx, bz]) => [[ax, az], [bx, bz]]),
    })
    // The mapped ways are kept clear while the rows can live with them. Hand-drawn aisles that agree
    // with no regular module would leave half the lot bare; then the lot's own rows make the aisles.
    const free = segs.length ? yield* fit(() => false) : null
    let plan = yield* fit((x, z) => onWay(x, z, true))
    if (free && plan.bays.length < 0.65 * free.bays.length) plan = yield* fit((x, z) => onWay(x, z, false))
    if (free && plan.bays.length < 0.65 * free.bays.length) plan = free
    counts.stalls += plan.bays.length
    for (const [i, l] of plan.lines.entries()) { draw(...l); if (i % 16 === 15) yield }
    // the accessible bays: by the building, one in twenty-five, each with the hatched strip beside it
    const want = plan.bays.length >= 8 ? Math.min(8, Math.ceil(plan.bays.length / 25)) : 0
    let from = -1
    for (const pad of [6, 12, 20, 31]) { yield; if (want && from < 0) from = plan.bays.findIndex((b) => nearBuilding(b.x, b.z, pad)) }
    if (want && from < 0) from = 0
    const special = new Set<number>()
    if (want) for (let i = from; i < plan.bays.length && special.size < want * 2; i++) special.add(i)
    let turn = 0
    for (const i of special) {
      const b = plan.bays[i], ux = plan.ux, uz = plan.uz
      const p = (u: number, v: number): Pt => [b.x + ux * u + b.dx * v, b.z + uz * u + b.dz * v]
      if (turn++ % 2) {
        for (let k = 0; k < 5; k++) { const v = -D / 2 + 0.5 + k * 0.95; draw(...p(-W / 2 + 0.1, v), ...p(W / 2 - 0.1, v + 0.55)) }
        continue
      }
      counts.accessible++
      draw(...p(0, -1.35), ...p(0, 0.15), 1.5, BLUE)
      // the wheelchair, near enough: a back, a seat, a leg, and the wheel in eight strokes
      const s = (u0: number, v0: number, u1: number, v1: number) => draw(...p(u0, v0 - 0.6), ...p(u1, v1 - 0.6), 0.09)
      s(-0.12, 0.45, -0.08, -0.05); s(-0.08, -0.05, 0.22, -0.05); s(0.22, -0.05, 0.34, -0.42)
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4, c = a + Math.PI / 4
        s(-0.04 + 0.3 * Math.cos(a), -0.2 + 0.3 * Math.sin(a), -0.04 + 0.3 * Math.cos(c), -0.2 + 0.3 * Math.sin(c))
      }
    }
    // WHO IS PARKED. A lot has a level of business of its own, and it fills from the door outwards.
    if (T.PARKED_CARS > 0) {
      const busy = (0.22 + 0.4 * hash01(`busy:${cx.toFixed(0)},${cz.toFixed(0)}`)) * T.PARKED_CARS
      for (const [i, b] of plan.bays.entries()) {
        if (i % 8 === 7) yield
        const hatched = special.has(i) && [...special].indexOf(i) % 2 === 1
        const h = hash01(`car:${b.x.toFixed(1)},${b.z.toFixed(1)}`)
        const door = nearBuilding(b.x, b.z, 14) ? 1.5 : nearBuilding(b.x, b.z, 31) ? 1.2 : 0.8
        if (hatched || h > busy * door * (special.has(i) ? 0.5 : 1)) continue
        const u = hash01(`car2:${b.x.toFixed(1)},${b.z.toFixed(1)}`)
        // one in five backs in; nobody is quite square to the lines
        const way = u < 0.2 ? -1 : 1, nx = b.dx * way, nz = b.dz * way
        const x = b.x + plan.ux * (u - 0.5) * 0.24 - b.dx * 0.25 * ((u * 7) % 1), z = b.z + plan.uz * (u - 0.5) * 0.24 - b.dz * 0.25 * ((u * 7) % 1)
        const yn = yAt(x + nx * 1.4, z + nz * 1.4), yt = yAt(x - nx * 1.4, z - nz * 1.4)
        const yl = yAt(x + nz * 0.8, z - nx * 0.8), yr = yAt(x - nz * 0.8, z + nx * 0.8)
        const k = `${Math.floor(x / 60)},${Math.floor(z / 60)}`
        const list = parked.get(k) ?? parked.set(k, []).get(k)!
        // the right side of the car is (-nz, nx); a positive roll puts it down
        list.push({ x, y: (yn + yt) / 2, z, yaw: Math.atan2(-nz, nx) + (((u * 13) % 1) - 0.5) * 0.05, pitch: Math.atan2(yn - yt, 2.8), roll: Math.atan2(yl - yr, 1.6), seed: (h * 977.3 + u) % 1 })
        counts.cars++
      }
    }
    // a wheel stop where a bay runs up to a building, a walk or a fence and not to another bay
    if (plan.bays.length <= 400) for (const [i, b] of plan.bays.entries()) {
      if (i % 16 === 15) yield
      if (!b.open || (special.has(i) && [...special].indexOf(i) % 2)) continue
      const v = D / 2 - 0.65, pts = [[-0.85, -0.08], [0.85, -0.08], [0.85, 0.08], [-0.85, 0.08]].map(([u, w]): Pt => [b.x + plan.ux * u + b.dx * (v + w), b.z + plan.uz * u + b.dz * (v + w)])
      const o = outward(pts)
      slab(solid, o, o.map(([x, z]) => yAt(x, z)), 0.11, CONCRETE)
      climbs?.block(`stop:${b.x.toFixed(1)},${b.z.toFixed(1)}`, o, o.map(([x, z]) => yAt(x, z)), 0.11)
      counts.stops++
    }
    yield
    const lit = planLotLamps(plan, { w: W, d: D }, (x, z) => carriagewayDistance(x, z) > 1 && !nearBuilding(x, z, 1.2))
    for (const l of lit) poles.push({ ...l, y: yAt(l.x, l.z) })
    const hasPole = new Set(lit.map((l) => l.island))
    for (const [i, s] of plan.islands.entries()) {
      if (i % 8 === 7) yield
      // rounded at the corners, kerb first and the bed inside it
      const ring = (a: number, b: number): Pt[] => {
        const r = Math.min(0.7, a, b), out: Pt[] = []
        for (const [su, sv, t0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let k = 0; k <= 3; k++) {
          const t = (t0 + k / 3) * (Math.PI / 2), u = su * (a - r) + r * Math.cos(t), v = sv * (b - r) + r * Math.sin(t)
          out.push([s.x + plan.ux * u - plan.uz * v, s.z + plan.uz * u + plan.ux * v])
        }
        return outward(out)
      }
      const kerb = ring(s.a, s.b), bed = ring(s.a - KERB_W, s.b - KERB_W)
      slab(solid, kerb, kerb.map(([x, z]) => yAt(x, z)), KERB_H, CONCRETE)
      climbs?.block(`isle:${s.x.toFixed(1)},${s.z.toFixed(1)}`, kerb, kerb.map(([x, z]) => yAt(x, z)), KERB_H)
      slab(solid, bed, bed.map(([x, z]) => yAt(x, z)), KERB_H + 0.015, MULCH)
      counts.islands++
      const h = hash01(`isle:${s.x.toFixed(1)},${s.z.toFixed(1)}`)
      if (h < 0.55 && !hasPole.has(i)) trees.push({ kind: 'tree', x: +s.x.toFixed(2), y: +(-s.z).toFixed(2), z: +yAt(s.x, s.z).toFixed(2), h_m: +(5 + h * 6).toFixed(1) })
    }
  }

  // one merged mesh a class: a draw call a lot otherwise, for what is conceptually one surface
  for (const cls of new Set(surf.map((l) => l.cls))) {
    const pos: number[] = [], nor: number[] = [], idx: number[] = []
    // THE PAVEMENT'S FRAME (visuals/pavement.ts), squared to the lot's longest edge: patches and
    // cracks fall along the rows. The wear mask is 0, so there are no wheel paths and no lane seams.
    const aRoad: number[] = [], aLane: number[] = []
    for (const lot of surf) {
      if (lot.cls !== cls) continue
      yield
      const gp = lot.geo.getAttribute('position') as THREE.BufferAttribute
      const gn = lot.geo.getAttribute('normal') as THREE.BufferAttribute
      const base = pos.length / 3
      const lat = (i: number) => gp.getX(i) * -lot.uz + gp.getZ(i) * lot.ux
      let lo = Infinity, hi = -Infinity, s0 = Infinity
      for (let i = 0; i < gp.count; i++) {
        lo = Math.min(lo, lat(i))
        hi = Math.max(hi, lat(i))
        s0 = Math.min(s0, gp.getX(i) * lot.ux + gp.getZ(i) * lot.uz)
      }
      for (let i = 0; i < gp.count; i++) {
        pos.push(gp.getX(i), gp.getY(i), gp.getZ(i))
        nor.push(gn.getX(i), gn.getY(i), gn.getZ(i))
        aRoad.push(lat(i) - lo, gp.getX(i) * lot.ux + gp.getZ(i) * lot.uz - s0, lat(i) - lo, hi - lat(i))
        aLane.push(0, 0.001 + lot.seed, (lot.seed - 0.5) * 0.5, 0)
      }
      const gi = lot.geo.index!
      for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i))
      lot.geo.dispose()
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geo.setAttribute('aRoad', new THREE.Float32BufferAttribute(aRoad, 4))
    geo.setAttribute('aLane', new THREE.Float32BufferAttribute(aLane, 4))
    geo.setIndex(idx)
    const mesh = new THREE.Mesh(geo, lotMaterial(cls))
    mesh.name = 'parking:surface'
    mesh.receiveShadow = true
    group.add(mesh)
  }
  yield
  if (paint.pos.length) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(paint.pos, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(paint.col, 3))
    geo.setIndex(paint.idx)
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, stallPaint())
    mesh.name = 'parking:paint'
    mesh.receiveShadow = true
    mesh.renderOrder = 1
    group.add(mesh)
  }
  yield
  if (solid.pos.length) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(solid.pos, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(solid.col, 3))
    geo.setIndex(solid.idx)
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, islandMaterial())
    mesh.name = 'parking:islands'
    mesh.receiveShadow = true
    group.add(mesh)
  }
  for (const spots of parked.values()) { yield; const cars = buildParkedCars(spots); if (cars) group.add(cars) }
  const light = buildLotLamps(poles)
  if (light.meshes.length) group.add(...light.meshes)
  return { group, counts, trees, lamps: light.lamps }
}
