// The things beside the road: traffic signals, stop and give-way signs.
//
// A road is furnished and ours was bare. All of this is already in the bake — Crofton has 218
// `highway=traffic_signals` nodes and 51 stop/give-way nodes — and none of it was drawn, which is
// most of why a signalised suburban junction read as a crossroads in a field.
//
// SIGNALS are mast-arm signals, the American kind: a pole on the near right of the approach with
// an arm out over the carriageway and a head per lane hanging off it. The bake works out which way
// the traffic runs (export.py `_signals`) and hands over a compass bearing the heads should face;
// this module works out where the pole actually stands, which the bake cannot, because only the
// viewer knows where the pavement ends. The node sits on the centreline, so the pole is walked
// sideways along the right of travel until `edgeDistance` says it is clear of the asphalt.
//
// The heads are DARK. There is no controller — nothing in the bake or the viewer knows what phase
// a junction is in — and a signal cycling to a timer that has no relationship to the junction is
// worse than an unlit one, because it invites you to obey it. Red/amber/green lenses are there,
// unlit, and `FURNITURE_SIGNAL_LIT` turns one on for a look at the colours. When someone writes a
// controller it drives that uniform.
//
// INSTANCED, bucketed by lane count. A mast arm's length is its road's width, so it cannot be an
// instance transform without stretching the heads with it; one merged geometry per lane count and
// one InstancedMesh each is seven draw calls for Crofton's 205 masts instead of 205.
//
// The geometry faces −Z, because the repo renders a placement bearing as `rotation.y =
// -(yaw_deg · π / 180)` (placements.ts), and under that a model's −Z is what ends up pointing
// along the bearing.
import { behindKerb } from './walks'
import * as THREE from 'three'
import { upkeep } from '../visuals/upkeep'
import { signName, wrongWay } from './streetfacts'
import { SignArt, signMaterial, signMetal } from '../visuals/signface'
import * as S from './signs'
import type { Manifest } from './site'
import { hash01 } from '../visuals/pavement'
import { FLAG } from '../visuals/flags'
import { Pour } from './pour'
import * as T from '../tuning'
import { BoundsIndex } from './strip'
import { buildTrailsAndRail, offBridge, ontoBridge, trailKind, type TrailRun } from './trail'

const toWorld = (x: number, y: number) => new THREE.Vector3(x, 0, -y)

export interface FurnitureResult {
  group: THREE.Group
  counts: { masts: number; signs: number; boomSigns: number; movedOffPavement: number; stillOnPavement: number; onTheLeft: number; signsOnTheLeft: number; noRoadNearby: number; armNoRoad: number }
  /**
   * Where each mast ACTUALLY ended up, after the kerb walk and the arm measurement.
   *
   * A signal controller has to hang a lit lens under the right head, and only this module knows
   * where the head is: the bake gives the OSM node on the centreline, and the pole is then walked
   * back out of the junction box and sideways to clear ground, so the final position is a metre
   * or twenty from the one in the manifest. Published rather than re-derived, because re-deriving
   * it means re-implementing `toKerb` and the two would drift apart on the first tuning change.
   */
  placed: { pos: THREE.Vector3; yaw: number; arm: number; side: number; lanes: number; src: unknown }[]
}

/**
 * Where the lens centres of one mast sit, in the mast's own local frame.
 *
 * Exported so a controller can light them without re-deriving `mastGeometry`'s layout. The heads
 * hang under the arm and are spread along it; each carries three lenses on its −Z face, and these
 * are the same numbers `headGeometry` and `mastGeometry` build with.
 */
export function signalLensOffsets(lanes: number, arm: number, side: number): { x: number; y: number; z: number }[] {
  const H = T.FURNITURE_SIGNAL_HEIGHT
  const n = Math.max(1, Math.min(lanes, 6))
  const out: { x: number; y: number; z: number }[] = []
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.62 : 0.3 + (0.66 * i) / (n - 1)
    out.push({ x: side * arm * t, y: H - 0.9, z: -0.152 })
  }
  return out
}

/** lens height offsets within a head, red first — `headGeometry`'s LENS table. */
export const SIGNAL_LENS_Y = [0.3, 0.0, -0.3]

/**
 * A mesh builder that cuts what it is given into spatial chunks.
 *
 * Every one of these features is LINEAR and site-wide: Crofton has 34.9 km of fence and 80 km of
 * sidewalk spread over fifteen kilometres. Merged into one mesh each — which is the obvious way to
 * keep the draw calls down, and what `power.ts` does — the bounding sphere is the size of the site,
 * so frustum culling can never fire and every triangle is submitted every frame no matter where
 * the camera looks. Measured: 448 000 triangles of furniture took the frame from 33 ms to 1123 ms
 * on this (GPU-less) box.
 *
 * So: bucket by a coarse grid, one mesh per occupied cell, each with real bounds and culling ON.
 * More draw calls, almost all of them rejected before they cost anything.
 */
class Chunked {
  private cells = new Map<string, { pos: number[]; nor: number[]; col: number[]; idx: number[] }>()
  private size: number
  constructor(size: number) {
    this.size = size
  }
  private cell(x: number, z: number) {
    const k = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`
    let c = this.cells.get(k)
    if (!c) {
      c = { pos: [], nor: [], col: [], idx: [] }
      this.cells.set(k, c)
    }
    return c
  }
  /** a quad strip between two swept rings; both are (x, y, z, nx, nz, r, g, b) per profile point */
  strip(a: number[][], b: number[][]) {
    if (!a.length || a.length !== b.length) return
    const c = this.cell(a[0][0], a[0][2])
    const base = c.pos.length / 3
    for (const ring of [a, b]) {
      for (const v of ring) {
        c.pos.push(v[0], v[1], v[2])
        c.nor.push(v[3], 0, v[4])
        c.col.push(v[5], v[6], v[7])
      }
    }
    const n = a.length
    for (let k = 0; k + 1 < n; k++) {
      const a0 = base + k
      const a1 = base + k + 1
      const b0 = base + n + k
      const b1 = base + n + k + 1
      c.idx.push(a0, b0, b1, a0, b1, a1)
    }
  }
  /** a flat quad, four corners in order, one colour */
  quad(v: number[][], col: [number, number, number]) {
    const c = this.cell(v[0][0], v[0][2])
    const base = c.pos.length / 3
    for (const q of v) {
      c.pos.push(q[0], q[1], q[2])
      c.nor.push(0, 1, 0)
      c.col.push(col[0], col[1], col[2])
    }
    c.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  get isEmpty() {
    return this.cells.size === 0
  }
  /** one culled mesh per occupied cell */
  addTo(group: THREE.Group, name: string, material: THREE.Material) {
    let i = 0
    for (const c of this.cells.values()) {
      if (!c.idx.length) continue
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3))
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(c.nor, 3))
      geo.setAttribute('color', new THREE.Float32BufferAttribute(c.col, 3))
      geo.setIndex(c.idx)
      geo.computeVertexNormals()
      // A corner whose faces cancel gets a normal of no length; normalised in the shader that is NaN,
      // and the light bounced on screen carried one such pixel of kerb over the whole frame (K Street
      // in DC went black, sky and all).
      const nn = geo.getAttribute('normal')
      for (let k = 0; k < nn.count; k++) if (nn.getX(k) === 0 && nn.getY(k) === 0 && nn.getZ(k) === 0) nn.setY(k, 1)
      geo.computeBoundingSphere()
      const mesh = new THREE.Mesh(geo, material)
      mesh.name = `${name}:${i++}`
      group.add(mesh)
    }
  }
}

/** What a walk is laid in: the OSM tag, else broom-finished concrete. */
export function walkKind(surface: string | null | undefined): number {
  if (/brick|paving_stones|sett/.test(surface ?? '')) return FLAG.brick
  if (/concrete:plates|stone|tiles/.test(surface ?? '')) return FLAG.city
  return FLAG.walk
}

/** Merge a list of geometries, keeping position, normal and colour. */
function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = []
  const nor: number[] = []
  const col: number[] = []
  const idx: number[] = []
  for (const g of list) {
    const gi = g.index
    const gp = g.getAttribute('position') as THREE.BufferAttribute
    const gn = g.getAttribute('normal') as THREE.BufferAttribute
    const gc = g.getAttribute('color') as THREE.BufferAttribute | undefined
    const base = pos.length / 3
    for (let i = 0; i < gp.count; i++) {
      pos.push(gp.getX(i), gp.getY(i), gp.getZ(i))
      nor.push(gn.getX(i), gn.getY(i), gn.getZ(i))
      if (gc) col.push(gc.getX(i), gc.getY(i), gc.getZ(i))
      else col.push(1, 1, 1)
    }
    if (gi) for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i))
    else for (let i = 0; i < gp.count; i++) idx.push(base + i)
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  out.setIndex(idx)
  return out
}

/** Paint every vertex of a geometry one colour, so a merge can carry many colours in one mesh. */
function tint(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex)
  const n = g.getAttribute('position').count
  const arr = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r
    arr[i * 3 + 1] = c.g
    arr[i * 3 + 2] = c.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return g
}

/**
 * One signal head: three sections in a dark housing on a black backplate with its reflective yellow
 * edge (MUTCD 4D.12), a tunnel visor over each lens.
 *
 * The lenses are flat discs rather than spheres on purpose. A head is 0.3 m of plastic seen from
 * fifty metres; what the eye reads is three circles in a row on a dark rectangle, and a sphere
 * costs twelve times the triangles to say the same thing.
 */
function headGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const block = (w: number, h: number, d: number, y: number, z: number, hex: number) => {
    const g = new THREE.BoxGeometry(w, h, d)
    g.translate(0, y, z)
    parts.push(tint(g, hex))
  }
  block(0.66, 1.36, 0.012, 0, -0.02, 0x121314)
  // the tape is on the front only: from behind a head is black
  for (const y of [-0.655, 0.655]) block(0.66, 0.05, 0.004, y, -0.029, 0xd8a800)
  for (const x of [-0.305, 0.305]) { const g = new THREE.BoxGeometry(0.05, 1.26, 0.004); g.translate(x, 0, -0.029); parts.push(tint(g, 0xd8a800)) }
  const LENS = [
    { y: SIGNAL_LENS_Y[0], hex: 0x5a1a16 }, // unlit red: the colour a dark lens actually is, not a bright one
    { y: SIGNAL_LENS_Y[1], hex: 0x5c4a16 },
    { y: SIGNAL_LENS_Y[2], hex: 0x16401f },
  ]
  for (const l of LENS) {
    block(0.32, 0.29, 0.26, l.y, -0.02, 0x191b1d)
    const lens = new THREE.CircleGeometry(0.12, 16)
    lens.rotateY(Math.PI) // face −Z
    lens.translate(0, l.y, -0.152)
    parts.push(tint(lens, l.hex))
    // the tunnel: three quarters of a tube, open below, seen from inside as well as out
    for (const r of [0.138, 0.134]) {
      const v = new THREE.CylinderGeometry(r, r, 0.22, 14, 1, true, -Math.PI * 0.78, Math.PI * 1.56)
      v.rotateX(Math.PI / 2)
      v.rotateZ(Math.PI)
      if (r < 0.138) { // the inside wall
        const ix = v.index!
        for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i); ix.setX(i, ix.getX(i + 1)); ix.setX(i + 1, t) }
        const n = v.getAttribute('normal')
        for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i))
      }
      v.translate(0, l.y, -0.26)
      parts.push(tint(v, 0x121314))
    }
  }
  return merge(parts)
}

/**
 * A whole mast for a road of `lanes` lanes, standing at the kerb with the arm reaching out over
 * the carriageway and the heads looking down it in −Z.
 *
 * `side` is +1 when the pole ended up on the right of travel, which is where an American mast arm
 * belongs and where `toKerb` tries first, and −1 when the only clear ground was on the left. The
 * arm has to reach toward the ROAD either way, so the geometry is mirrored rather than the
 * instance: a negative scale on an instance flips its winding and lights it inside out.
 */
function mastGeometry(lanes: number, arm: number, side: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const H = T.FURNITURE_SIGNAL_HEIGHT
  const pole = new THREE.CylinderGeometry(0.11, 0.16, H, 14)
  pole.translate(0, H / 2, 0)
  parts.push(tint(pole, 0x8b8f91))
  const base = new THREE.CylinderGeometry(0.26, 0.3, 0.35, 8)
  base.translate(0, 0.17, 0)
  parts.push(tint(base, 0x9a9a95))
  // the arm: a shallow taper out over the road, with a brace back to the pole
  const armGeo = new THREE.CylinderGeometry(side > 0 ? 0.055 : 0.1, side > 0 ? 0.1 : 0.055, arm, 12)
  armGeo.rotateZ(-Math.PI / 2)
  armGeo.translate((side * arm) / 2, H - 0.25, 0)
  parts.push(tint(armGeo, 0x8b8f91))
  const brace = new THREE.CylinderGeometry(0.04, 0.04, Math.hypot(arm * 0.55, 1.3), 5)
  brace.rotateZ(-side * Math.atan2(arm * 0.55, 1.3))
  brace.translate(side * arm * 0.27, H - 0.9, 0)
  parts.push(tint(brace, 0x8b8f91))
  // a head per lane, hung under the arm and spread across it
  const head = headGeometry()
  const n = Math.max(1, Math.min(lanes, 6))
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.62 : 0.3 + (0.66 * i) / (n - 1)
    const h = head.clone()
    h.translate(side * arm * t, H - 0.9, 0)
    parts.push(h)
  }
  head.dispose()
  return merge(parts)
}

/**
 * A junction a boom sign may hang at, flattened from `manifest.intersections`.
 *
 * `rank` is the OSM functional class of the superior road (intersections.py `RANK`: primary 7,
 * secondary 6, tertiary 5). A side street's two-way stop is not signed — its superior road ranks
 * too low — so a panel only appears over the booms of a real arterial.
 */
export interface BoomJunction { x: number; y: number; control: string; arms: number; rank: number }

/**
 * Whether a mast at (mx, my) hangs a panel: a signalised junction of at least `minArms` arms whose
 * superior road ranks at least `minRank`, within `snapM`.
 *
 * Pure, so Rich's "major-road intersection signage" rule is a unit test — a primary crossroads is
 * signed, a side-street stop is not — and not only a look at a screen.
 */
export function boomSignAt(mx: number, my: number, junctions: BoomJunction[], snapM: number, minRank: number, minArms: number): boolean {
  for (const j of junctions) {
    if (j.control !== 'signals' || j.arms < minArms || j.rank < minRank) continue
    if (Math.hypot(j.x - mx, j.y - my) <= snapM) return true
  }
  return false
}

/**
 * The post and the back plate of a sign; the legend is a separate textured face (`signFace`),
 * because the post is vertex-coloured metal and the face is a painted picture, and one instanced
 * mesh cannot be both.
 */
type SignKind = 'stop' | 'give_way' | 'school' | 'school_end' | 'exit'
const SIGN_KINDS: SignKind[] = ['stop', 'give_way', 'school', 'school_end', 'exit']

/** the art of one kind, at the origin and facing −Z: the plate on its post, and the sheeting on it (signs.ts) */
function signArt(kind: SignKind, label?: string): SignArt {
  const a = new SignArt()
  const H = T.FURNITURE_SIGN_HEIGHT, k = T.FURNITURE_SIGN_SCALE
  // FURNITURE_SIGN_SCALE is Rich's "about twice as big as they are in the renderings" (2026-09-26),
  // asked of the STOP sign; the triangle goes with it and the plates take half of the extra
  const half = 1 + (k - 1) / 2
  let top: number
  if (kind === 'stop') top = H - 0.05 + S.drawStop(a, H - 0.05, k) / 2
  else if (kind === 'give_way') top = H + S.drawYield(a, H, k * 0.75) * 0.32
  else if (kind === 'school') top = H + S.drawSchool(a, H, half) / 2
  else if (kind === 'school_end') top = H + S.drawSchoolEnd(a, H, half) / 2
  else top = H + S.drawExit(a, H, label ?? '', half) / 2
  a.post(0, 0, top - 0.04)
  return a
}

/**
 * Build every piece of furniture this site has.
 *
 * `edgeDistance` is what keeps a mast out of the carriageway: the OSM node is on the centreline,
 * so the pole is stepped sideways along the right of travel until it is clear of the asphalt, up
 * to a limit. Where a site has no pavement data the step still happens and simply lands at the
 * nominal offset.
 */
export async function buildFurniture(
  manifest: Manifest,
  groundAt: (x: number, z: number) => number | null,
  edgeDistance: (x: number, z: number) => number,
  /**
   * The caller's frame budget, as a bare yield. One cell's furniture is a few hundred masts,
   * signs and kerbs and the per-item walks (`toKerb`) are the expensive part, so the loop yields
   * between items and a kilometre arriving at speed is a handful of frames rather than a lock-up.
   */
  yieldFn?: () => Promise<void>,
): Promise<FurnitureResult> {
  const group = new THREE.Group()
  group.name = 'furniture'
  const counts = { masts: 0, signs: 0, boomSigns: 0, movedOffPavement: 0, stillOnPavement: 0, onTheLeft: 0, signsOnTheLeft: 0, noRoadNearby: 0, armNoRoad: 0 }
  const placed: FurnitureResult['placed'] = []
  const data = manifest.signals
  if (!data) return { group, counts, placed }

  const metal = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.25 }), 'thing')

  /**
   * Walk a post sideways off the carriageway.
   *
   * The OSM node is on the road centreline, so every one of these starts in a traffic lane. The
   * post belongs on the RIGHT of travel, which is where an American mast arm stands, so the right
   * is tried first — but at a big signalised junction the right-hand walk can cross the other
   * road and stay on asphalt the whole way, and a fixed one-sided walk left 41 of Crofton's 205
   * masts standing in a lane, one of them 15.7 m inside it. So: try both sides, take the nearer
   * clear spot, prefer the right where both work, and if neither clears within the limit take
   * whichever got furthest out rather than the last step of a failed walk.
   */
  const toKerb = (p: THREE.Vector3, side: THREE.Vector3, back: THREE.Vector3, rightFirstM = 0): { p: THREE.Vector3; moved: boolean; clear: boolean; sign: number } => {
    const want = T.FURNITURE_KERB_CLEAR
    if (edgeDistance(p.x, p.z) >= want) return { p, moved: false, clear: true, sign: 1 }
    const step = 0.5
    // RIGHT FIRST, when the caller says the right matters more than the distance.
    //
    // The search below is ordered (step back, then sideways distance, then side), so a nearer LEFT
    // always beats a farther RIGHT. For a mast that is the right trade — it is hung over the road
    // either way and the geometry mirrors. For a STOP SIGN it is not: an American stop sign is on
    // the right, and a sign on the left of a two-way street reads as wrong to anyone who drives.
    //
    // Measured on crofton-triangle before this: 179 of 572 stop signs (31 %) stood on the left. The
    // cause is that a stop sign is placed at the STOP LINE, 6 m into the junction's paved throat,
    // where walking right crosses the cross street's asphalt — 140 of the 179 had no clear ground
    // to the right at that setback at all, out to the full 26 m. Stepping back 2-12 m first clears
    // it for 176 of them, and the right-hand search below does exactly that before it gives up.
    if (rightFirstM > 0) {
      const q0 = new THREE.Vector3()
      const f0 = new THREE.Vector3()
      for (let b = 0; b <= T.FURNITURE_SETBACK_MAX; b += 2) {
        f0.set(p.x + back.x * b, 0, p.z + back.z * b)
        for (let d = step; d <= rightFirstM; d += step) {
          q0.set(f0.x + side.x * d, 0, f0.z + side.z * d)
          if (edgeDistance(q0.x, q0.z) >= want) return { p: q0.clone(), moved: true, clear: true, sign: 1 }
        }
      }
    }
    let bestE = -Infinity
    let bestSign = 1
    const best = p.clone()
    const q = new THREE.Vector3()
    const from = new THREE.Vector3()
    // Two axes, searched nearest-first: BACK along the approach, away from the junction, and then
    // sideways to the kerb. The setback is not padding — a mast belongs at the stop line, and the
    // OSM node sits in the middle of the junction box, where at a big crossing there is no clear
    // ground within any sideways distance because the cross street's asphalt is there too. Walking
    // out of the box first is both where the thing really stands and the only way to find a kerb.
    for (let b = 0; b <= T.FURNITURE_SETBACK_MAX; b += 2) {
      from.set(p.x + back.x * b, 0, p.z + back.z * b)
      if (b > 0 && edgeDistance(from.x, from.z) >= want) return { p: from.clone(), moved: true, clear: true, sign: 1 }
      for (let d = step; d <= T.FURNITURE_KERB_MAX; d += step) {
        for (const sgn of [1, -1]) {
          q.set(from.x + side.x * d * sgn, 0, from.z + side.z * d * sgn)
          const e = edgeDistance(q.x, q.z)
          // the first clearance found wins, and the right-hand side is tried first at each step
          if (e >= want) return { p: q.clone(), moved: true, clear: true, sign: sgn }
          if (e > bestE) {
            bestE = e
            bestSign = sgn
            best.copy(q)
          }
        }
      }
    }
    return { p: best, moved: true, clear: false, sign: bestSign }
  }

  // --- signal masts, bucketed by lane count so the arm length can be real ----------------------
  const byLanes = new Map<number, { arm: number; side: number; at: { pos: THREE.Vector3; yaw: number; src: unknown }[] }>()
  /**
   * A signal only belongs to a road we DRAW.
   *
   * The bake reads the whole OSM extract, and Crofton's has 10 593 drivable ways while the viewer
   * draws 18 of them. Measured at the raw nodes: 75 of the 205 masts are on drawn pavement, 37 are
   * within 20 m of it, and 93 are more than 20 m away — signals for roads that are not there,
   * which would stand in fields with their arms over grass. So anything further than
   * FURNITURE_MAX_FROM_ROAD from a carriageway edge is not placed. When more of the network gets
   * drawn they come back on their own, because the test is against what is drawn, not a list.
   */
  const nearARoad = (p: THREE.Vector3) => edgeDistance(p.x, p.z) <= T.FURNITURE_MAX_FROM_ROAD

  // The junctions a boom sign may hang at, flattened once. Only the home/inline manifest carries
  // the full list; a tiled world buckets `intersections` per cell, which is exactly the set a
  // cell's masts need. `rank` is the superior road's functional class.
  const boomJunctions: BoomJunction[] = []
  for (const ix of manifest.intersections?.list ?? []) {
    let rank = 0
    for (const a of ix.approaches) if (a.superior) rank = Math.max(rank, a.rank)
    boomJunctions.push({ x: ix.x, y: ix.y, control: ix.control, arms: ix.arms, rank })
  }
  const booms: { pos: THREE.Vector3; yaw: number; arm: number; side: number; name: string }[] = []
  /** what the street across this mast's own is called */
  const crossName = (m: { x: number; y: number; road?: string | null; x_id?: string | null }): string | null => {
    const list = manifest.intersections?.list ?? []
    const X = list.find((q) => q.id === m.x_id) ?? list.find((q) => q.control === 'signals' && Math.hypot(q.x - m.x, q.y - m.y) < T.FURNITURE_BOOM_SNAP_M)
    const other = X?.approaches.filter((q) => q.name && q.name !== m.road).sort((p, q) => q.rank - p.rank)[0]?.name
    return other ? signName(other) : null
  }

  const nobody = wrongWay(manifest)
  for (const m of data.masts ?? []) {
    await yieldFn?.()
    if (m.x_id != null && nobody.has(`${m.x_id}:${m.arm}`)) continue
    const lanes = Math.max(1, Math.min(6, Math.round(m.lanes || 2)))
    const arm = Math.max(2.5, (m.arm_m || 4.7) * T.FURNITURE_SIGNAL_ARM_SCALE)
    // the heads face `yaw_deg`; traffic travels the other way; right of travel is where the pole
    // stands. In the site frame a bearing B is (sin B, cos B); world is (x, −y).
    const b = (m.yaw_deg * Math.PI) / 180
    const headDir = new THREE.Vector3(Math.sin(b), 0, -Math.cos(b))
    const travel = headDir.clone().negate()
    const right = new THREE.Vector3(-travel.z, 0, travel.x) // travel × up
    const p0 = toWorld(m.x, m.y)
    if (!nearARoad(p0)) {
      counts.noRoadNearby++
      continue
    }
    // A FAR-SIDE mast (the bake puts a signal's pole across the junction from the traffic it
    // controls, where a driver at the stop line sees it ahead rather than straight up) must walk
    // ONWARD past the junction to find its kerb, not back toward the traffic — back is into the
    // box — and it must land on the right, the far-right corner, so the arm reaches back over the
    // approach's lanes. A near-side record (an older bake) keeps the old walk.
    const { p, moved, clear, sign } = m.far_side ? toKerb(p0, right, travel, T.FURNITURE_SIGN_RIGHT_M) : toKerb(p0, right, headDir)
    if (moved) counts.movedOffPavement++
    if (!clear) counts.stillOnPavement++
    if (sign < 0) counts.onTheLeft++
    const g = groundAt(p.x, p.z)
    p.y = g ?? m.z
    // THE ARM IS AS LONG AS IT HAS TO BE, and if that is absurd the mast does not belong here.
    //
    // A fixed arm from the lane count is right only if the pole ends up exactly at the kerb, and
    // it usually does not. Two ways it is off: the walk to clear ground at a wide junction can be
    // ten metres, and — the larger case, 36 of Crofton's 46 misses — the OSM node is simply not on
    // a carriageway we draw, sitting 10–20 m off it, so nothing moved and a minimum arm hung over
    // grass. So the reach is whichever is greater, what was walked sideways or what the pole's own
    // edge distance says, plus enough to get over the middle of the road.
    //
    // Past FURNITURE_ARM_MAX it stops being a mast arm. A signal whose road is fifteen metres away
    // is not governing that road, it is governing one we do not draw, and the honest thing is not
    // to place it rather than to grow a gantry out to it.
    // the arm points at the road: local +X when the pole is on the right of travel, local −X when
    // it had to go left. Walk that way and find where the asphalt actually starts — `edgeDistance`
    // is a SCALAR, so adding it to the arm reaches the nearest road in any direction, which at a
    // junction is as often the cross street or one behind as the one this signal governs.
    const armDir = sign < 0 ? right : right.clone().negate()
    let hit = -1
    for (let d = 0.5; d <= T.FURNITURE_ARM_MAX; d += 0.5) {
      if (edgeDistance(p.x + armDir.x * d, p.z + armDir.z * d) < 0) {
        hit = d
        break
      }
    }
    if (hit < 0) {
      // no carriageway in front of the arm within a mast arm's reach: this signal governs a road
      // we do not draw, and a gantry grown out to find one would be a lie
      counts.armNoRoad++
      continue
    }
    // rounded UP to an even metre: a bucket per exact length is a draw call per mast, and an arm
    // that is half a metre long is fine where one half a metre short leaves the heads off the road
    const armLen = Math.max(4, Math.min(T.FURNITURE_ARM_MAX, Math.ceil((hit + arm * 0.5) / 2) * 2))
    // bucket key carries the arm and the kerb side, so one geometry serves a band of widths and
    // the arm always reaches toward the road
    const key = (lanes * 1000 + armLen) * (sign < 0 ? -1 : 1)
    if (!byLanes.has(key)) byLanes.set(key, { arm: armLen, side: sign < 0 ? -1 : 1, at: [] })
    byLanes.get(key)!.at.push({ pos: p, yaw: m.yaw_deg, src: m })
    counts.masts++
    // a major junction gets a panel under this boom. Matched on the mast's OWN manifest point
    // (m.x, m.y), before the kerb walk moved it, because the junction is where OSM put the signal.
    if (boomSignAt(m.x, m.y, boomJunctions, T.FURNITURE_BOOM_SNAP_M, T.FURNITURE_BOOM_MIN_RANK, T.FURNITURE_BOOM_MIN_ARMS)) {
      const name = crossName(m)
      if (name) booms.push({ pos: p, yaw: m.yaw_deg, arm: armLen, side: sign < 0 ? -1 : 1, name })
      if (name) counts.boomSigns++
    }
  }
  for (const [key, b] of byLanes) {
    const lanes = Math.floor(Math.abs(key) / 1000)
    const geo = mastGeometry(lanes, b.arm, b.side)
    const mesh = new THREE.InstancedMesh(geo, metal, b.at.length)
    mesh.name = `furniture:signal:${lanes}${b.side < 0 ? 'L' : ''}`
    const mat4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const one = new THREE.Vector3(1, 1, 1)
    b.at.forEach((a, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(a.yaw * Math.PI) / 180)
      mat4.compose(a.pos, q, one)
      mesh.setMatrixAt(i, mat4)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.userData.src = b.at.map((a) => a.src)
    mesh.userData.arm = b.arm * b.side
    for (const a of b.at) placed.push({ pos: a.pos, yaw: a.yaw, arm: b.arm, side: b.side, lanes, src: a.src })
    group.add(mesh)
  }

  // THE CROSS STREET'S NAME, on the arm over the lanes: read at the stop line across the junction, so
  // the letters are a foot tall. It stands on the arm, where no head can hide it.
  if (booms.length) {
    const art = new SignArt()
    for (const b of booms) {
      const w = Math.min(S.boomWidth(b.name), 3.4)
      const x = b.side * Math.max(w / 2 + 0.3, b.arm * 0.4), ry = -(b.yaw * Math.PI) / 180
      S.drawBoom(art, b.pos.x + Math.cos(ry) * x, b.pos.y + T.FURNITURE_SIGNAL_HEIGHT - 0.13, b.pos.z - Math.sin(ry) * x, ry, b.name, w)
    }
    const body = new THREE.Mesh(art.metalGeometry(), signMetal()), faces = new THREE.Mesh(art.faceGeometry(), signMaterial())
    // merged, and over the road: neither is anything a car can reach
    body.name = 'furniture:boom:body:face'
    faces.name = 'furniture:boom:face'
    group.add(body, faces)
  }

  // --- stop, give-way, school-zone and exit signs ----------------------------------------------
  // keyed by kind AND label, because two exit signs with different legends are different textures
  // and so different instanced meshes; the stop/give-way/school ones have no label and one bucket each
  const bySign = new Map<string, { kind: SignKind; label?: string; at: { pos: THREE.Vector3; yaw: number; src: unknown }[] }>()
  for (const s of data.signs ?? []) {
    await yieldFn?.()
    // a record kind we do not draw is skipped, not defaulted: a new bake's `school` must not be
    // silently drawn as a give-way when an old viewer meets it
    const kind = SIGN_KINDS.find((k) => k === s.kind)
    if (!kind) continue
    const b = (s.yaw_deg * Math.PI) / 180
    const headDir = new THREE.Vector3(Math.sin(b), 0, -Math.cos(b))
    const travel = headDir.clone().negate()
    const right = new THREE.Vector3(-travel.z, 0, travel.x)
    const p0 = toWorld(s.x, s.y)
    if (!nearARoad(p0)) {
      counts.noRoadNearby++
      continue
    }
    const { p, moved, clear, sign } = toKerb(p0, right, headDir, T.FURNITURE_SIGN_RIGHT_M)
    if (moved) counts.movedOffPavement++
    if (!clear) counts.stillOnPavement++
    if (sign < 0) counts.signsOnTheLeft++
    p.y = groundAt(p.x, p.z) ?? s.z
    const key = kind + '|' + (s.label ?? '')
    let bucket = bySign.get(key)
    if (!bucket) {
      bucket = { kind, label: s.label, at: [] }
      bySign.set(key, bucket)
    }
    bucket.at.push({ pos: p, yaw: s.yaw_deg, src: s })
    counts.signs++
  }
  for (const { kind, label, at } of bySign.values()) {
    // two instanced meshes with the same transforms: the metal (post + back plate) and the
    // painted face. `furniture:sign:<kind>` keeps its name so the probes that count signs and
    // read `userData.src` per instance are unchanged.
    const art = signArt(kind, label)
    const mesh = new THREE.InstancedMesh(art.metalGeometry(), signMetal(), at.length)
    mesh.name = `furniture:sign:${kind}`
    const faces = new THREE.InstancedMesh(art.faceGeometry(), signMaterial(), at.length)
    faces.name = `furniture:sign:${kind}:face`
    const mat4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const one = new THREE.Vector3(1, 1, 1)
    at.forEach((a, i) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -(a.yaw * Math.PI) / 180)
      mat4.compose(a.pos, q, one)
      mesh.setMatrixAt(i, mat4)
      faces.setMatrixAt(i, mat4)
    })
    mesh.instanceMatrix.needsUpdate = true
    faces.instanceMatrix.needsUpdate = true
    // the source record per instance, in instance order — so a probe can ask whether a sign faces
    // the traffic it stops, which is the one thing about a sign that a screenshot cannot show
    mesh.userData.src = at.map((a) => a.src)
    group.add(mesh)
    group.add(faces)
  }

  return { group, counts, placed }
}

// --- barriers: guard rail, fence, wall, hedge ------------------------------------------------
//
// Guard rail is the one that matters for a rural road, and the acceptance site does not have any:
// Crofton is suburban arterials with 178 fences, 24 walls, 3 hedges and ZERO guard rail, while
// frederick-i70 has 39 runs of it and frederick-i270 has 22. It is an interstate feature in this
// region. So it is built to the real profile and proven on frederick-i70.
//
// A W-beam is not a plank. What your eye reads at speed is the two corrugations catching the light
// along their length, so the beam is swept as a five-point profile — out, in, out, in, out — which
// is four quad strips per segment and the only thing that makes it look like highway rail rather
// than a fence board.

/** A cross-section, swept along a way: lateral offset from the line, and height above the ground. */
type Profile = { out: number; y: number }[]

const PROFILE: Record<string, { profile: Profile; colour: number; postEvery: number; postW: number; postColour: number }> = {
  // 0.72 m to the top of the beam, the US standard; posts every 2 m (6'3" in practice)
  guard_rail: {
    profile: [
      { out: 0, y: 0.42 },
      { out: 0.06, y: 0.52 },
      { out: 0, y: 0.6 },
      { out: 0.06, y: 0.68 },
      { out: 0, y: 0.76 },
    ],
    colour: 0x858a8c,
    postEvery: 2,
    postW: 0.14,
    postColour: 0x5d5347, // timber, gone grey
  },
  fence: {
    profile: [
      { out: 0, y: 0.35 },
      { out: 0, y: 0.38 },
      { out: 0, y: 1.0 },
      { out: 0, y: 1.03 },
    ],
    colour: 0x8d8b82,
    postEvery: 2.5,
    postW: 0.08,
    postColour: 0x6f6d66,
  },
  wall: {
    profile: [
      { out: -0.12, y: 0 },
      { out: -0.12, y: 1 },
      { out: 0.12, y: 1 },
      { out: 0.12, y: 0 },
    ],
    colour: 0x9e9a90,
    postEvery: 0,
    postW: 0,
    postColour: 0x9e9a90,
  },
  // concrete, for height 1: a foot, a slope that lifts a wheel, and a steep face. Real ones are 0.81 m
  jersey_barrier: {
    profile: [
      { out: -0.37, y: 0 },
      { out: -0.37, y: 0.09 },
      { out: -0.2, y: 0.4 },
      { out: -0.1, y: 1 },
      { out: 0.1, y: 1 },
      { out: 0.2, y: 0.4 },
      { out: 0.37, y: 0.09 },
      { out: 0.37, y: 0 },
    ],
    colour: 0xaaa79e,
    postEvery: 0,
    postW: 0,
    postColour: 0xaaa79e,
  },
  cable_barrier: {
    profile: [
      { out: 0, y: 0.69 },
      { out: 0, y: 0.72 },
    ],
    colour: 0x8f9294,
    postEvery: 3,
    postW: 0.08,
    postColour: 0x7d8082,
  },
  // a retaining wall has no posts; without its own entry it fell through to the fence profile and
  // grew 94 of them on Crofton
  retaining_wall: {
    profile: [
      { out: -0.18, y: 0 },
      { out: -0.14, y: 1 },
      { out: 0.14, y: 1 },
      { out: 0.18, y: 0 },
    ],
    colour: 0x8f8b83,
    postEvery: 0,
    postW: 0,
    postColour: 0x8f8b83,
  },
  hedge: {
    profile: [
      { out: -0.45, y: 0.05 },
      { out: -0.38, y: 0.75 },
      { out: 0, y: 1 },
      { out: 0.38, y: 0.75 },
      { out: 0.45, y: 0.05 },
    ],
    colour: 0x46612f,
    postEvery: 0,
    postW: 0,
    postColour: 0x46612f,
  },
}

export interface BarrierResult {
  group: THREE.Group
  counts: Record<string, { runs: number; metres: number; posts: number }>
}

/** how far either way a kind of barrier levels out the ground it stands on, metres */
const LEVELS_OUT: Record<string, number> = { wall: 22, retaining_wall: 14, fence: 5, guard_rail: 5, jersey_barrier: 8, cable_barrier: 5 }
/**
 * THE LINE A BARRIER IS BUILT TO. The way has a point every two metres and each stood at the measured ground
 * under it, so the top of a noise wall went up and down with every hummock. Whoever builds one sets it out to a
 * line: the ground, levelled over some metres. It leaves the ground by no more than `most`.
 */
export function builtLine(pts: readonly { x: number; z: number; y: number }[], reach: number, most: number): number[] {
  const at = [0]
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
  const once = (ys: readonly number[]): number[] => {
    let lo = 0
    return ys.map((_, i) => {
      // no further on the one side than there is on the other: the ends stay where they are
      const r = Math.min(reach, at[i], at[at.length - 1] - at[i])
      while (at[lo] < at[i] - reach) lo++
      let w = 0, sum = 0
      for (let k = lo; k < ys.length && at[k] <= at[i] + r + 1e-6; k++) {
        if (at[k] < at[i] - r - 1e-6) continue
        const f = 1 - Math.abs(at[k] - at[i]) / (r + 1)
        w += f
        sum += f * ys[k]
      }
      return sum / w
    })
  }
  const line = once(once(pts.map((p) => p.y)))
  return line.map((y, i) => Math.min(pts[i].y + most, Math.max(pts[i].y - most, y)))
}

/**
 * Build every barrier on the site.
 *
 * The profile is swept along each way with the height scaled to whatever OSM said (or the kind's
 * default), so a 3 m city wall and a 1.5 m garden fence come out of the same code. `wall` and
 * `hedge` scale their whole profile, including the lateral spread — a tall hedge is a fat hedge —
 * while a guard rail does not, because a W-beam is the same beam whatever the post height.
 */
export function buildBarriers(
  manifest: Manifest,
  groundAt: (x: number, z: number) => number | null,
  /**
   * Is this spot inside a carriageway that lies at this height? A fence line drawn straight over a
   * street is a mapper's shortcut, or a gate left out: four posts stood across Pennsylvania Avenue.
   */
  onRoad: (x: number, z: number, y: number) => boolean = () => false,
  /** does it run along the deck of a bridge here? The bridge has its own (world/bridges/) */
  onDeck: (x: number, z: number, dx: number, dz: number) => boolean = () => false,
): BarrierResult {
  const group = new THREE.Group()
  group.name = 'barriers'
  const counts: Record<string, { runs: number; metres: number; posts: number }> = {}
  const runs = manifest.barriers ?? []
  if (!runs.length) return { group, counts }

  const byKind = new Map<string, { chunks: Chunked; posts: { x: number; y: number; z: number; yaw: number; h: number }[] }>()

  for (const run of runs) {
    const spec = PROFILE[run.kind] ?? PROFILE.fence
    const c = new THREE.Color(spec.colour)
    if (!byKind.has(run.kind)) byKind.set(run.kind, { chunks: new Chunked(T.FURNITURE_CHUNK_M), posts: [] })
    const b = byKind.get(run.kind)!
    const st = (counts[run.kind] ??= { runs: 0, metres: 0, posts: 0 })
    st.runs++

    // the way, in world coordinates, on the ground
    const pts = run.coords.map((p) => {
      const x = p[0]
      const z = -p[1]
      return { x, z, y: groundAt(x, z) ?? p[2] }
    })
    if (pts.length < 2) continue
    // a guard rail is a road's own, and stands at its edge or on its deck
    const gap = pts.map((p, i) => (run.kind !== 'guard_rail' && onRoad(p.x, p.z, p.y)) || onDeck(p.x, p.z, pts[Math.min(pts.length - 1, i + 1)].x - pts[Math.max(0, i - 1)].x, pts[Math.min(pts.length - 1, i + 1)].z - pts[Math.max(0, i - 1)].z))

    // height: OSM's where it had one, scaled by the knob. A guard rail keeps its beam profile and
    // only its posts grow; a wall or a hedge scales bodily.
    const hScale = (run.height_m || 1) * T.BARRIER_HEIGHT_SCALE
    const bodily = run.kind === 'wall' || run.kind === 'hedge' || run.kind === 'retaining_wall' || run.kind === 'jersey_barrier'
    const prof = spec.profile.map((q) => ({ out: bodily ? q.out * hScale : q.out, y: bodily ? q.y * hScale : q.y * T.BARRIER_HEIGHT_SCALE }))

    const foot = pts.map((p) => p.y), reach = LEVELS_OUT[run.kind]
    if (reach) builtLine(pts, reach, bodily ? 0.45 * hScale : 0.2).forEach((y, i) => { pts[i].y = y })

    let ring: number[][] = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)]
      const d = pts[Math.min(pts.length - 1, i + 1)]
      const dx = d.x - a.x
      const dz = d.z - a.z
      const l = Math.hypot(dx, dz) || 1
      const px = -dz / l
      const pz = dx / l
      // a wall goes down into the ground: the land is drawn in triangles, and dips between two of its points
      const here = prof.map((q) => [pts[i].x + px * q.out, bodily && q.y === 0 ? Math.min(pts[i].y, foot[i]) - 0.7 : pts[i].y + q.y, pts[i].z + pz * q.out, px, pz, c.r, c.g, c.b])
      if (i > 0 && !gap[i] && !gap[i - 1]) {
        b.chunks.strip(ring, here)
        st.metres += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)
      }
      ring = here
    }

    // posts, spaced along the run rather than per vertex — the bake puts a vertex every 2 m but a
    // fence wants one every 2.5 and a rail every 2, and a short segment must not get a post pile
    if (spec.postEvery > 0) {
      let carried = 0
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x
        const dz = pts[i].z - pts[i - 1].z
        const seg = Math.hypot(dx, dz)
        const yaw = Math.atan2(dx, dz)
        for (let t = spec.postEvery - carried; t <= seg + 1e-6; t += spec.postEvery) { // a post ON a vertex counts: at 2 m on 2 m no rail had any
          if (gap[i] || gap[i - 1]) continue
          const u = t / seg
          b.posts.push({
            // a rail's posts stand behind its beam, not through it
            x: pts[i - 1].x + dx * u + (run.kind === 'guard_rail' ? (dz / seg) * 0.07 : 0),
            z: pts[i - 1].z + dz * u - (run.kind === 'guard_rail' ? (dx / seg) * 0.07 : 0),
            y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * u,
            yaw,
            h: prof[prof.length - 1].y,
          })
          st.posts++
        }
        carried = (carried + seg) % spec.postEvery
      }
    }
  }

  for (const [kind, b] of byKind) {
    const spec = PROFILE[kind] ?? PROFILE.fence
    if (!b.chunks.isEmpty) {
      const railMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: kind === 'hedge' ? 0.95 : 0.6, metalness: kind === 'guard_rail' ? 0.4 : 0, side: THREE.DoubleSide })
      b.chunks.addTo(group, `barrier:${kind}`, kind === 'hedge' ? railMat : upkeep(railMat, /wall|jersey/.test(kind) ? 'stone' : 'thing'))
    }
    if (b.posts.length) {
      // the posts are chunked as well: 13 870 fence posts in one InstancedMesh is one draw call
      // that can never be culled, and a fence post is 12 triangles, so that is 166 000 of them
      // submitted from anywhere on the site
      const byCell = new Map<string, typeof b.posts>()
      for (const p of b.posts) {
        const k = `${Math.floor(p.x / T.FURNITURE_CHUNK_M)},${Math.floor(p.z / T.FURNITURE_CHUNK_M)}`
        const arr = byCell.get(k) ?? []
        arr.push(p)
        byCell.set(k, arr)
      }
      const postMat = upkeep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.3 }), 'thing')
      let ci = 0
      for (const arr of byCell.values()) {
        const g = new THREE.BoxGeometry(spec.postW, 1, spec.postW * 0.6)
        g.translate(0, 0.5, 0)
        tint(g, spec.postColour)
        const mesh = new THREE.InstancedMesh(g, postMat, arr.length)
        mesh.name = `barrier:${kind}:posts:${ci++}`
        const m4 = new THREE.Matrix4()
        const q = new THREE.Quaternion()
        const up = new THREE.Vector3(0, 1, 0)
        arr.forEach((p, i) => {
          q.setFromAxisAngle(up, p.yaw)
          m4.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, p.h, 1))
          mesh.setMatrixAt(i, m4)
        })
        mesh.instanceMatrix.needsUpdate = true
        mesh.computeBoundingSphere()
        group.add(mesh)
      }
    }
  }
  for (const k of Object.keys(counts)) counts[k].metres = Math.round(counts[k].metres)
  return { group, counts }
}

// --- sidewalks, kerbs and crossings -----------------------------------------------------------
//
/**
 * Is this world point on a sidewalk? For the grass planter, which used to grow turf straight
 * through every walk — "sidewalks have grass growing over them" (Rich, 2026-09-26) — because it
 * only knew the road's edge. Polylines bucketed by bounds; a hit is within half the walk's width
 * plus a small margin of any segment. The verge between kerb and walk keeps its grass.
 */
export function sidewalkCover(manifest: Manifest, margin = 0.35): (x: number, z: number) => boolean {
  const runs = (manifest.sidewalks ?? []).filter((r) => r.kind === 'sidewalk' && r.coords.length > 1)
  if (!runs.length) return () => false
  // every tile that ever came has one of these: numbers in a row, and nothing at all to do for a point of another tile
  const all: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  const items = runs.map((r) => {
    const pts = new Float64Array(r.coords.length * 2)
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    r.coords.forEach((c, i) => {
      const x = (pts[i * 2] = c[0]), z = (pts[i * 2 + 1] = -c[1])
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (z < z0) z0 = z
      if (z > z1) z1 = z
    })
    const reach = (r.width_m || 1.5) / 2 + margin
    all[0] = Math.min(all[0], x0 - reach); all[1] = Math.min(all[1], z0 - reach); all[2] = Math.max(all[2], x1 + reach); all[3] = Math.max(all[3], z1 + reach)
    const half = (r.width_m || 1.5) / 2 + margin
    return { pts, half, bounds: [x0 - half, z0 - half, x1 + half, z1 + half] as [number, number, number, number] }
  })
  const index = new BoundsIndex(items, 250, 1)
  const near = (it: (typeof items)[number], x: number, z: number): true | null => {
    const h2 = it.half * it.half
    const p = it.pts
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], az = p[i - 1]
      const dx = p[i] - ax, dz = p[i + 1] - az
      const len2 = dx * dx + dz * dz
      const u = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0
      const qx = ax + u * dx - x, qz = az + u * dz - z
      if (qx * qx + qz * qz < h2) return true
    }
    return null
  }
  return (x, z) => x >= all[0] && x <= all[2] && z >= all[1] && z <= all[3] && index.firstAt(x, z, (it) => near(it, x, z)) === true
}
//
// Crofton maps 626 `footway=sidewalk` ways and 446 `footway=crossing` ways explicitly, and another
// 78 roads say `sidewalk=both|left|right` with no separate geometry — the same walk, recorded as
// an attribute instead of a line, and offset off the carriageway in the bake.
//
// What makes a sidewalk read as one rather than as a grey stripe is the KERB: a vertical lip on
// the road side, about 150 mm, catching a different light from the walking surface. So the ribbon
// is a three-point swept profile — kerb foot, kerb top, back edge — and the only interesting part
// is which side the kerb goes on, because a sidewalk way carries no such tag. It is found by
// measurement: sample `edgeDistance` a couple of metres either side and put the kerb toward the
// asphalt. Where neither side is near a road the lip goes flat, which is right, because that is a
// path through a park and not a sidewalk.
//
// A DROPPED KERB is not decoration either. The lip fades to nothing over the last couple of metres
// before a crossing, which is what the ramp at a corner is, and it is why the kerb height is a
// per-vertex value rather than a constant in the profile.

/**
 * The clear sub-spans of a segment, for the walk clip.
 *
 * `clear(t)` is sampled at `n + 1` points across [0, 1]. Each maximal run of clear samples becomes
 * one span, from edge to edge, so a segment that leaves
 * clear ground, crosses a 12 m road and returns gives two spans whose total length is the segment
 * minus the road. `onRoad` counts the on-road samples for the stat. Pure, and the whole reason it is
 * a function: clipping per VERTEX drew a span whose middle crossed a road.
 */
export function clearSpans(n: number, clear: (t: number) => boolean): { spans: [number, number][]; onRoad: number } {
  const spans: [number, number][] = []
  let onRoad = 0
  let start: number | null = null
  // the edge itself, not the sample past it: at 1.5 m apart a walk ended a step out in the street, or began a step late
  const edge = (yes: number, no: number) => { for (let k = 0; k < 6; k++) { const m = (yes + no) / 2; if (clear(m)) yes = m; else no = m } return yes }
  for (let s = 0; s <= n; s++) {
    const t = s / n
    if (clear(t)) {
      if (start === null) start = s ? edge(t, (s - 1) / n) : 0
    } else {
      if (start !== null) { spans.push([start, edge((s - 1) / n, t)]); start = null }
      onRoad++
    }
  }
  if (start !== null) spans.push([start, 1])
  return { spans, onRoad }
}

/**
 * How much further than the kerb-side edge the back edge of a walk goes on before it meets the street too, metres;
 * negative where it met it sooner. `clear(u)` asks at `u` metres on. 0 when it does not meet it within `most`: the walk
 * runs along that street more than up to it, and is cut square.
 */
export function squint(clear: (u: number) => boolean, step: number, most: number, back: number): number {
  const on = clear(0), end = on ? most : Math.min(most, back)
  let last = 0
  for (let u = step; u <= end + 1e-9; u += step) {
    if (clear(on ? u : -u) !== on) {
      let lo = last, hi = u
      for (let k = 0; k < 4; k++) { const m = (lo + hi) / 2; if (clear(on ? m : -m) === on) lo = m; else hi = m }
      return on ? lo : -hi
    }
    last = u
  }
  return 0
}

/**
 * Where a kerb goes at a corner: a MITER (right angle) or a BEVEL, as real sidewalks do.
 *
 * `buildSidewalks` sweeps each way on its own, and OSM splits ways at the corner node, so two kerbs
 * arrive at a corner and stop. This is the rule that joins them, kept pure so it can be wrong
 * visibly and tested without a renderer:
 *
 *   · the kerb runs `offset` metres to one side of the way, so at the node each way contributes its
 *     offset point, `node + p(dir) * offset`;
 *   · where the turn is gentle (≤ `bevelDeg`), the two offset lines are extended to their
 *     INTERSECTION — the miter, a right-angle kerb, one vertex;
 *   · where it is sharper (a real street corner), the long miter spike is cut and the two offset
 *     points are joined by a straight chamfer — a bevel, two vertices.
 *
 * `inDir` points ALONG the incoming way toward the node; `outDir` points along the outgoing way away
 * from it, so a straight road has them equal. Site frame (x, z); `z = -north`. Returns the corner
 * vertices in order.
 */
export function kerbCorner(
  nx: number,
  nz: number,
  inX: number,
  inZ: number,
  outX: number,
  outZ: number,
  offset: number,
  bevelDeg: number,
): [number, number][] {
  const p1x = nx - inZ * offset
  const p1z = nz + inX * offset
  const p2x = nx - outZ * offset
  const p2z = nz + outX * offset
  const dot = inX * outX + inZ * outZ
  const ang = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI
  if (ang > bevelDeg) return [[p1x, p1z], [p2x, p2z]]
  // the intersection of the two offset lines: solve p1 + t·in = p2 + s·out
  const den = inX * outZ - inZ * outX
  if (Math.abs(den) < 1e-6) return [[p1x, p1z]] // parallel: already the same point on a straight
  const t = ((p2x - p1x) * outZ - (p2z - p1z) * outX) / den
  return [[p1x + inX * t, p1z + inZ * t]]
}

/**
 * One end of a swept sidewalk, held so a corner can be joined to whatever meets it.
 *
 * `fwd` is the way's own forward tangent at the station (increasing index), and `side` is the kerb
 * side measured about that tangent — so `kerb foot = p + side·(w/2)·left(fwd)`, which is exactly the
 * `p1` `kerbCorner` builds from the same `fwd`. That correspondence is why the join never has to
 * reason about which way OSM happened to order the way.
 */
export interface KerbEnd {
  x: number
  z: number
  y: number
  fwdX: number
  fwdZ: number
  side: 1 | -1
  w: number
  kerb: number
  /** true when a carriageway is near enough that this end carries a kerb (not a path in a park) */
  kerbed: boolean
  /** true when its kerb foot is not deep inside a road — the corner patch may not cross asphalt */
  clear: boolean
  ring: number[][]
  /** the corner there is filled */
  joined?: boolean
}

/**
 * The bands that carry a kerb around the corner where two walk ends meet, in order, between them.
 *
 * The plan's run-join: OSM splits a sidewalk at the corner node, so the sweep of each way stops a
 * couple of metres from the corner and leaves a notch. `kerbCorner` gives the road-side boundary
 * (miter, or a two-point bevel on a real street corner); the back edge is the same boundary at the
 * opposite offset, so the whole band fills. Returns null when the two ends cannot be one corner —
 * kerbs on opposite sides, or directions so close the patch would be degenerate.
 */
export function kerbJoinRings(a: KerbEnd, b: KerbEnd, bevelDeg: number): number[][][] | null {
  if (a.side !== b.side) return null
  // both forward tangents the same way: a straight-through split, already joined inside each run
  if (a.fwdX * b.fwdX + a.fwdZ * b.fwdZ > 0.999) return null
  const nx = (a.x + b.x) / 2
  const nz = (a.z + b.z) / 2
  const half = a.side * ((a.w + b.w) / 4)
  const kp = kerbCorner(nx, nz, a.fwdX, a.fwdZ, b.fwdX, b.fwdZ, half, bevelDeg)
  const bp = kerbCorner(nx, nz, a.fwdX, a.fwdZ, b.fwdX, b.fwdZ, -half, bevelDeg)
  if (kp.length !== bp.length) return null
  const kh = (a.kerb + b.kerb) / 2
  const rings: number[][][] = []
  for (let k = 0; k < kp.length; k++) {
    const t = kp.length === 1 ? 0 : k / (kp.length - 1)
    const y = a.y + (b.y - a.y) * t
    const kx = kp[k][0]
    const kz = kp[k][1]
    const bx = bp[k][0]
    const bz = bp[k][1]
    rings.push([
      [kx, y, kz, 0, 1, a.ring[0][5], a.ring[0][6], a.ring[0][7]],
      [kx, y + kh + T.SIDEWALK_LIFT, kz, 0, 1, a.ring[1][5], a.ring[1][6], a.ring[1][7]],
      [bx, y + kh + T.SIDEWALK_LIFT, bz, 0, 1, a.ring[2][5], a.ring[2][6], a.ring[2][7]],
    ])
  }
  return rings
}

export interface SidewalkResult {
  group: THREE.Group
  counts: { walks: number; crossings: number; marked: number; bars: number; metres: number; kerbFlat: number; overRoad: number; ramps: number; corners: number; trails: number; rail: number }
}

export async function buildSidewalks(
  manifest: Manifest,
  groundAt: (x: number, z: number, dx?: number, dz?: number) => number | null,
  edgeDistance: (x: number, z: number) => number,
  /**
   * The same field asking about CARRIAGEWAYS ONLY (a walk should cross a driveway), and reporting
   * WHICH road it found — that identity is what separates a walk sitting a little inside the
   * shoulder of its own road from a walk running out across somebody else's.
   */
  roadInfo: (x: number, z: number) => { d: number; who: number; gx?: number; gz?: number } = (x, z) => ({ d: edgeDistance(x, z), who: -1 }),
  /** the caller's frame budget, as a bare yield; one tile of walks is ~180 ms, so it yields per run */
  yieldFn?: () => Promise<void>,
  /** a city street's paving: its walks are the wide square flags, tagged or not */
  cityAt: (x: number, z: number) => boolean = () => false,
  /** crossings: the drawn asphalt's height (null off it), and where a junction's own ladder is down already */
  crossing: { roadAt?: (x: number, z: number, level?: number) => number | null; /** how far off the asphalt AT THIS HEIGHT: under a viaduct everything is on a road to `edgeDistance`, and stripes lay on the lawn */ edgeAt?: (x: number, z: number, level: number) => number; painted?: (x: number, z: number) => boolean; paint?: THREE.Material; overDeck?: (pts: readonly (readonly number[])[]) => boolean; ofBridge?: (x: number, y: number) => boolean; /** the height of a path's or a railway's own bridge */ deckAt?: (x: number, z: number, dx: number, dz: number) => number | null; /** what the parts of a tile know of each other (streetparts.ts) */ survey?: { sidewalks: NonNullable<Manifest['sidewalks']>; walkEnds: unknown[] } } = {},
): Promise<SidewalkResult> {
  const group = new THREE.Group()
  group.name = 'sidewalks'
  const counts = { walks: 0, crossings: 0, marked: 0, bars: 0, metres: 0, kerbFlat: 0, overRoad: 0, ramps: 0, corners: 0, trails: 0, rail: 0 }
  const walked = [...(manifest.sidewalks ?? []), ...(manifest.trails ?? [])]
  const runs = [
    // Trails and railways are their own layers now (bake/export.py `_paths`): a walk is local, a trail
    // can span a continent. They still stream through this builder's routing until they get a layer
    // of their own; `trailKind` below routes them out of the concrete sweep exactly as before, and an
    // old bake that carried them under `sidewalks` keeps working.
    ...(crossing.ofBridge ? offBridge(walked, crossing.ofBridge) : walked),
    ...(manifest.rail ?? []),
  ]
  if (!runs.length) return { group, counts }

  const concrete = new Pour(T.FURNITURE_CHUNK_M)
  const bars = new Chunked(T.FURNITURE_CHUNK_M)
  const cWalk = new THREE.Color(0xb4b2ab)
  const cKerb = new THREE.Color(0xa09e97)

  // every crossing end, so a kerb can be dropped where a walk meets one
  const ends: { x: number; z: number }[] = []
  for (const r of crossing.survey?.sidewalks ?? runs) {
    if (r.kind !== 'crossing') continue
    for (const e of [r.coords[0], r.coords[r.coords.length - 1]]) ends.push({ x: e[0], z: -e[1] })
  }
  const nearCrossing = (x: number, z: number) => {
    let best = Infinity
    for (const e of ends) {
      const d = (e.x - x) ** 2 + (e.z - z) ** 2
      if (d < best) best = d
    }
    return Math.sqrt(best)
  }

  // the first and last station of every walk, kept for the corner join below
  const kerbEnds: { first: KerbEnd | null; last: KerbEnd | null }[] = [], before = (crossing.survey?.walkEnds ?? []) as typeof kerbEnds
  // paths and railways, routed out of the concrete sweep and into `buildTrailsAndRail` below
  const trailRuns: TrailRun[] = []

  for (const r of runs) {
    await yieldFn?.()
    if (trailKind(r.kind)) {
      trailRuns.push({ kind: r.kind, width_m: r.width_m, coords: r.coords, surface: r.surface, trailblazed: r.trailblazed, id: r.id, onto: (r as TrailRun).onto })
      continue
    }
    /*
     * DENSIFY FIRST.
     *
     * The coordinates are the bake's, which are OSM's, which average about nine and a half metres
     * apart and sometimes run to fifty. The concrete is emitted between consecutive stations, so
     * the station spacing is also the granularity at which a piece of walk can be REMOVED — and
     * dropping a fifty-metre span to take out a twelve-metre junction crossing threw away three
     * times more pavement than it fixed. Resampling to a few metres first makes the cut fit the
     * thing being cut out, and it lets the kerb follow the ground while it is here.
     */
    const step = Math.max(1, T.SIDEWALK_STATION_M)
    const raw = r.coords
    const dense: [number, number, number][] = []
    for (let i = 0; i < raw.length; i++) {
      dense.push(raw[i])
      const b = raw[i + 1]
      if (!b) break
      const a = raw[i]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      const n = Math.floor(len / step)
      for (let k = 1; k <= n; k++) {
        const u = (k * step) / len
        if (u >= 1) break
        dense.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u])
      }
    }
    const pts = dense.map((p) => {
      const x = p[0]
      const z = -p[1]
      return { x, z, y: groundAt(x, z) ?? p[2] }
    })
    if (pts.length < 2) continue

    if (r.kind === 'crossing') {
      counts.crossings++
      if (!r.marked) continue
      counts.marked++
      // a ladder crossing: bars across the walk, along its length
      const w = Math.max(1.5, r.width_m) * T.SIDEWALK_CROSSING_W
      for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x
        const dz = pts[i].z - pts[i - 1].z
        const seg = Math.hypot(dx, dz)
        if (seg < 0.1) continue
        const ux = dx / seg
        const uz = dz / seg
        const px = -uz
        const pz = ux
        for (let t = T.SIDEWALK_BAR_PITCH / 2; t < seg; t += T.SIDEWALK_BAR_PITCH) {
          const u = t / seg
          const cxp = pts[i - 1].x + dx * u
          const czp = pts[i - 1].z + dz * u
          const plain = pts[i - 1].y + (pts[i].y - pts[i - 1].y) * u
          if (crossing.painted?.(cxp, czp) || (crossing.edgeAt?.(cxp, czp, plain) ?? edgeDistance(cxp, czp)) > -T.SIDEWALK_BAR_W / 2) continue
          // each corner on the asphalt as drawn: a flat bar went under the crown and showed one end
          const on = (x: number, z: number): [number, number, number] => [x, (crossing.roadAt?.(x, z, plain) ?? plain) + T.SIDEWALK_PAINT_LIFT, z]
          // a bar runs ACROSS the crossing line, which is along the traffic's direction
          const hb = T.SIDEWALK_BAR_W / 2
          bars.quad([
            on(cxp + px * (w / 2) + ux * hb, czp + pz * (w / 2) + uz * hb),
            on(cxp - px * (w / 2) + ux * hb, czp - pz * (w / 2) + uz * hb),
            on(cxp - px * (w / 2) - ux * hb, czp - pz * (w / 2) - uz * hb),
            on(cxp + px * (w / 2) - ux * hb, czp + pz * (w / 2) - uz * hb),
          ], [0.85, 0.85, 0.82])
          counts.bars++
        }
      }
      continue
    }

    counts.walks++
    const w = Math.max(0.9, r.width_m) * T.SIDEWALK_WIDTH_SCALE
    let runFirst: KerbEnd | null = null
    let runLast: KerbEnd | null = null
    /*
     * WHICH ROAD IS THIS WALK'S OWN?
     *
     * The bake does not say. A walk is a lateral offset of some road's centreline and the record
     * carries only its width and its source — so the road it belongs to is worked out here, from
     * the geometry: it is the carriageway nearest the walk along most of its length. Everything
     * else the walk comes near is a road it is passing, and concrete on one of THOSE is the bug
     * Rich saw. Doing it by distance alone was too blunt: a walk beside a road the bake does not
     * treat as kerbed already sits a metre or two inside the drawn asphalt for its whole length,
     * and a flat distance rule deleted 56 km of real pavement to remove 3 km of crossings.
     */
    const tally = new Map<number, number>()
    const info: ReturnType<typeof roadInfo>[] = []
    for (const p of pts) { info.push(roadInfo(p.x, p.z)); if (info.length % 8 === 0) await yieldFn?.() }
    for (const q of info) tally.set(q.who, (tally.get(q.who) ?? 0) + 1)
    let own = -1
    let ownN = 0
    for (const [who, n] of tally) if (n > ownN) [own, ownN] = [who, n]
    const lines = (e: { gx?: number; gz?: number }, dx: number, dz: number) => e.gx === undefined || Math.abs(e.gx * dx + e.gz! * dz) < 0.6
    if (T.STREET_KERBS >= 0.5) {
      behindKerb(pts, info, w).forEach((by, i) => {
        if (!by) return
        const p = pts[i]
        p.x += by[0]
        p.z += by[1]
        p.y = groundAt(p.x, p.z) ?? p.y
      })
    }
    ontoBridge(pts, dense, raw, (r as TrailRun).onto)
    let ring: number[][] | null = null
    // the joints start somewhere else on every walk, or two walks side by side show one pattern
    let along = 1.524 * Math.floor(hash01(`${raw[0][0]},${raw[0][1]}`) * 400)
    const mid = pts[pts.length >> 1]
    const said = walkKind(r.surface)
    const kind = said === FLAG.walk && cityAt(mid.x, mid.z) ? FLAG.city : said
    for (let i = 0; i < pts.length; i++) {
      await yieldFn?.()
      const a = pts[Math.max(0, i - 1)]
      const d = pts[Math.min(pts.length - 1, i + 1)]
      const dx = d.x - a.x
      const dz = d.z - a.z
      const l = Math.hypot(dx, dz) || 1
      const px = -dz / l
      const pz = dx / l
      // which side is the road? measure, rather than guess: a sidewalk way carries no such tag
      const probe = T.SIDEWALK_KERB_PROBE
      const eL = edgeDistance(pts[i].x + px * probe, pts[i].z + pz * probe)
      const eR = edgeDistance(pts[i].x - px * probe, pts[i].z - pz * probe)
      const side = eL < eR ? 1 : -1
      const nearest = Math.min(eL, eR)
      // no road either side: a path through a park, and it has no kerb
      let kerb = nearest > T.SIDEWALK_KERB_MAX_FROM_ROAD ? 0 : T.SIDEWALK_KERB_H
      if (kerb === 0) counts.kerbFlat++
      // and the lip ramps away at a crossing — that is what a dropped kerb is
      const dc = nearCrossing(pts[i].x, pts[i].z)
      if (dc < T.SIDEWALK_DROP_M) kerb *= dc / T.SIDEWALK_DROP_M
      if (T.STREET_KERBS >= 0.5) kerb = Math.min(kerb || T.SIDEWALK_SLAB, T.SIDEWALK_SLAB)
      if (i > 0) along += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)
      const profile = [
        { out: (side * w) / 2, y: 0, c: cKerb },
        { out: (side * w) / 2, y: kerb + T.SIDEWALK_LIFT, c: cKerb },
        { out: (-side * w) / 2, y: kerb + T.SIDEWALK_LIFT, c: cWalk },
      ]
      const here = profile.map((q) => [pts[i].x + px * q.out, pts[i].y + q.y, pts[i].z + pz * q.out, 0, 1, q.c.r, q.c.g, q.c.b, along, kind])
      if (i === 0 || i === pts.length - 1) {
        const end: KerbEnd = {
          x: pts[i].x, z: pts[i].z, y: pts[i].y,
          fwdX: dx / l, fwdZ: dz / l,
          side, w, kerb,
          kerbed: nearest <= T.SIDEWALK_KERB_MAX_FROM_ROAD,
          clear: roadInfo(here[0][0], here[0][2]).d >= -T.SIDEWALK_OWN_CLEAR_M,
          ring: here,
        }
        if (i === 0) runFirst = end
        runLast = end
      }
      /*
       * KEEP THE CONCRETE OFF THE CARRIAGEWAY.
       *
       * Rich, 2026-09-27: "sidewalks rendering over streets, in this case 3 sidewalks extending
       * over streets." Nothing in the bake or the viewer had ever clipped a walk against another
       * road. A zone walk is a pure lateral offset of one road's centreline, and OSM splits a road
       * at its junction nodes — so each way's offset curve ends about six metres out from the
       * junction node, which is a point in the MIDDLE of the cross street, and the next way's
       * offset starts there. The concrete ran straight across every intersection, on both sides,
       * for both roads: four ribbons per crossroads. Measured near his stance: 440 of 3,978
       * sidewalk vertices sat on a carriageway, 69 per cent of them more than 2 m past the kerb,
       * the worst 8.55 m in — out over the travel lane of Middlebridge Court.
       *
       * The threshold is a knob and not zero on purpose. A walk alongside a road the bake does not
       * think is kerbed already sits a metre or so inside the drawn asphalt for its whole length,
       * and dropping every such walk would lose real pavement to fix a junction problem. What this
       * removes is the part nobody can defend: concrete well out into another road.
       */
      /*
       * Two ways for concrete to end up on asphalt, and they need different thresholds.
       *
       * ANOTHER ROAD, at all: the walk is crossing a street. A junction is the common case — the
       * offset curve of each way ends in the middle of the cross street and the next one starts
       * there — and 1.5 m of slack is only for the kerb line itself.
       *
       * ITS OWN ROAD, but deep: a walk alongside a road the bake does not treat as kerbed sits a
       * metre or two inside the drawn asphalt for its whole length, and deleting those loses real
       * pavement — so its own road gets a wide allowance. Past that allowance it is not a shoulder
       * overlap any more, it is the walk cutting straight across a cul-de-sac's turning bulb
       * (measured at 6.3 m and 7.1 m in, against a 9 m bulb radius).
       */
      //
      // Measured at the KERB EDGE, not the centreline. The walk has width, so a centreline just
      // inside the allowance still puts its road-side edge half a width further in — the knob
      // then quietly means "clearance plus about a metre", which is not what it says.
      //
      // AND CLIPPED PER SEGMENT, not per vertex. The old rule kept or dropped a whole slice by what
      // its ENDPOINTS were doing, so a span whose middle crossed a road but whose ends were clear
      // was drawn across it whole — the "3 sidewalks extending over streets" Rich saw. The kerb edge
      // is a straight line between two samples, so the clear part of it is an interval: walk the
      // segment, find where `roadInfo` changes sign, and emit only the clear sub-spans. That makes
      // the removal the length of the road actually crossed, not the length of the station spacing.
      if (i > 0 && ring) {
        const prev = ring
        const clearFor = (k: number, t: number) => {
          const kx = prev[k][0] + (here[k][0] - prev[k][0]) * t
          const kz = prev[k][2] + (here[k][2] - prev[k][2]) * t
          const e = roadInfo(kx, kz)
          // crossing a street, even the one it belongs to, is crossing a street
          if (T.STREET_KERBS >= 0.5) return e.d >= (e.who === own && lines(e, dx / l, dz / l) ? -0.3 : 0.18)
          return e.d >= -(e.who !== own ? T.SIDEWALK_ROAD_CLEAR_M : T.SIDEWALK_OWN_CLEAR_M)
        }
        const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)
        const lerpRing = (t: number) => prev.map((v, k) => [v[0] + (here[k][0] - v[0]) * t, v[1] + (here[k][1] - v[1]) * t, v[2] + (here[k][2] - v[2]) * t, v[3], v[4], v[5], v[6], v[7], v[8] + (here[k][8] - v[8]) * t, v[9]])
        const n = Math.max(1, Math.ceil(seg / T.SIDEWALK_CLIP_M))
        const { spans, onRoad } = clearSpans(n, (t) => clearFor(0, t))
        counts.overRoad += onRoad
        // a walk that doubles back on itself in one step ends in a fold, not at a street
        const folded = (prev[2][0] - prev[0][0]) * (here[2][0] - here[0][0]) + (prev[2][2] - prev[0][2]) * (here[2][2] - here[0][2]) < 0.4 * w * w
        const cut = T.STREET_KERBS >= 0.5 && !folded
        for (const [t0, t1] of spans) {
          // CUT SHORT BY ANOTHER ROAD it is cut along that road's kerb, not square: a walk that came to the
          // street at an angle stopped with one corner at the kerb and grass in front of the other
          const at = (t: number, out: 1 | -1) => {
            const ring = lerpRing(t)
            if (!cut || t <= 0 || t >= 1) return ring
            const f = squint((u) => clearFor(2, t + (out * u) / seg), T.SIDEWALK_CLIP_M, 2.2 * w, (t1 - t0) * seg)
            for (const k of [0, 2]) ring[2][k] += ((here[2][k] - prev[2][k]) * out * f) / seg
            return ring
          }
          const r0 = at(t0, -1), r1 = at(t1, 1)
          concrete.sweep(r0, r1, w)
          // and comes down to the street there, with a dome pad
          if (cut) for (const [t, r, back] of [[t0, r0, 1], [t1, r1, -1]] as const) {
            if (t <= 0 || t >= 1) continue
            const L = Math.min(0.61, (t1 - t0) * seg), ux = ((here[1][0] - prev[1][0]) * back * L) / seg, uz = ((here[1][2] - prev[1][2]) * back * L) / seg
            const uy = ((here[1][1] - prev[1][1]) * back * L) / seg
            const on = (p: number[]) => [p[0] + ux, p[1] + uy, p[2] + uz]
            concrete.pad([r[1], r[2], on(r[2]), on(r[1])], w, L, kind === FLAG.brick || kind === FLAG.city ? FLAG.domesRed : FLAG.domes)
            counts.ramps++
          }
          counts.metres += seg * (t1 - t0)
        }
      }
      ring = here
    }
    if (runFirst && runLast) kerbEnds.push({ first: runFirst, last: runLast })
  }

  /*
   * JOIN THE KERBS AROUND A CORNER.
   *
   * A walk is swept one OSM way at a time, and OSM splits a way at the corner node — so two runs
   * arrive within a metre or two of the same point and stop, and the bands leave a notch on the
   * kerb side. Read the ends that share a node together and fill the wedge with `kerbCorner`: a
   * miter on a gentle bend, a two-point bevel on a real street corner. Only ends that both carry a
   * kerb, and whose kerb foot is not already out in a carriageway, are joined — so the patch cannot
   * put concrete back over the asphalt the clip just cleared.
   */
  {
    const all = [...before, ...kerbEnds]
    for (const a of kerbEnds) {
      await yieldFn?.()
      for (const ae of [a.first, a.last]) {
        if (!ae || !ae.kerbed || !ae.clear || ae.joined) continue
        let best: KerbEnd | null = null
        let bestD = T.KERB_JOIN_M
        for (const b of all) {
          if (b === a) continue
          for (const be of [b.first, b.last]) {
            if (!be || !be.kerbed || !be.clear || be.joined) continue
            const d = Math.hypot(be.x - ae.x, be.z - ae.z)
            if (d < bestD) { bestD = d; best = be }
          }
        }
        if (!best) continue
        const rings = kerbJoinRings(ae, best, T.KERB_BEVEL_DEG)
        if (!rings) continue
        ae.joined = best.joined = true
        let prev = ae.ring
        for (const r of rings) { concrete.sweep(prev, r, ae.w); prev = r }
        concrete.sweep(prev, best.ring, ae.w)
        counts.corners++
      }
    }
    before.push(...kerbEnds)
  }

  await yieldFn?.()
  concrete.addTo(group, 'sidewalk:concrete')
  await yieldFn?.()
  bars.addTo(group, 'sidewalk:crossingbars', crossing.paint ?? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }))
  // paths and railways ride this stream but are not walks: sweep them as ribbons
  if (trailRuns.length) {
    const t = buildTrailsAndRail(trailRuns, groundAt, manifest.slug, crossing.overDeck, crossing.deckAt)
    group.add(t.group)
    counts.trails = t.counts.trails
    counts.rail = t.counts.rail
  }
  counts.metres = Math.round(counts.metres)
  return { group, counts }
}
