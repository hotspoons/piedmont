// What grows between the trees and past the mown edge.
//
// The ground round the eye is cut into tiles. A tile's plants are a pure function of where it is:
// how much canopy stands over each spot, how far the road is, whether the ground is kept, and the
// LANDFIRE ground class where the bake has one. Tiles are made a few a frame, nearest first, and
// kept until the eye is well away.
//
// Nothing pops: a tile outside a plant's reach is made before the plant can own a pixel, and every
// plant melts into the ground over a wide band at its own random distance (lodmath.ts). The ground
// it melts into wears the same colours: `floor` below is a map of where the forest floor is, and
// the terrain's shader lays leaf litter there.
import * as THREE from 'three'
import type { GroundClass } from '../world/flora'
import type { SeasonLook } from '../visuals/season'
import { MESH_SHADOW_BOX } from './impostor'
import { leafSheet } from './leafatlas'
import { BUCKETS, bucketFor, JITTER, lodView, SHADOW_LOD, sphereSeen } from './lodmath'
import { rampFor, writeRow } from './palette'
import { leavesOn, LIKE, litterFresh, mixRamp } from './phenology'
import { showsCards, plantMaterials, type PlantMaterials } from './plantmaterial'
import { growPlant, SHRUB_DETAIL, type Plant } from './treegen'
import { growTuft, SMALL, type Small } from './understorey'
import { swardSheet, swardUniforms, TURF_PARS } from './turf'
import { PLACE_MAP_N, placeMap, setPlaceBox } from '../visuals/upkeep'

const TILE = 16
/** palette rows above the trees' */
const FIRST_ROW = 40
/** what fallen leaves are coloured by */
/** the share of fallen leaves still in their colours today (litter.ts) */
export const litterFreshU = { value: 0.3 }
export const LITTER_ROW = FIRST_ROW + SMALL.findIndex((s) => s.id === 'fallen-leaves')

export interface Site {
  /** ground height at site metres (x east, y north) */
  ground: (x: number, y: number) => number
  /** canopy height, metres */
  canopy: (x: number, y: number) => number
  /** metres from the nearest pavement edge at world (x, z); -1 where nothing may grow */
  road: (x: number, z: number) => number
  /** kept lawn, paved, or open country */
  zone: (x: number, z: number) => 'kept' | 'rural' | 'paved' | null
  cover: (x: number, y: number) => GroundClass | null
  /** what somebody planted in a world box: the shrubs round the houses (world/beds.ts) */
  beds?: (x0: number, z0: number, x1: number, z1: number) => { id: string; x: number; z: number; tall: number }[]
  /** and what nobody did: the weeds along walls, fences and rails (world/strays.ts), which has looked where they may stand */
  strays?: (x0: number, z0: number, x1: number, z1: number) => { id: string; x: number; z: number; tall: number }[]
}

interface Kind {
  s: Small
  plant: Plant
  materials: PlantMaterials
  row: number
  draws: { wood: THREE.InstancedMesh | null; leaves: THREE.InstancedMesh; cap: number; /** how many of them, nearest first, can reach the box round the wheels */ near: number }[]
}
interface Tile { x: number; z: number; y: number; items: Float32Array[]; /** highest pixels a metre this tile has been filled at */ key: string }

const hash = (x: number, y: number, k: number) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(k, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
/** smooth noise, 0 … 1: plants come in drifts */
const drift = (x: number, y: number, m: number, k: number) => {
  const u = x / m, v = y / m, i = Math.floor(u), j = Math.floor(v)
  const f = (t: number) => t * t * (3 - 2 * t), a = f(u - i), b = f(v - j)
  return (hash(i, j, k) * (1 - a) + hash(i + 1, j, k) * a) * (1 - b) + (hash(i, j + 1, k) * (1 - a) + hash(i + 1, j + 1, k) * a) * b
}

/** plants per square metre of each kind, by what the ground is */
type Recipe = Partial<Record<string, number>>
const WOOD: Recipe = { 'fallen-leaves': 0.45, fern: 0.07, spicebush: 0.028, viburnum: 0.016, laurel: 0.008, sapling: 0.03, weed: 0.05, 'short-grass': 0.04 }
const EDGE: Recipe = { 'fallen-leaves': 0.12, fern: 0.03, spicebush: 0.05, viburnum: 0.05, laurel: 0.006, sapling: 0.045, weed: 0.22, goldenrod: 0.05, aster: 0.05, 'tall-grass': 0.5, 'short-grass': 0.9 }
const FIELD: Recipe = { 'tall-grass': 1.1, 'short-grass': 1.5, goldenrod: 0.05, aster: 0.05, weed: 0.16 }
const VERGE: Recipe = { 'tall-grass': 0.35, 'short-grass': 1.5, weed: 0.12, aster: 0.03 }
const BY_CLASS: Partial<Record<GroundClass, Recipe>> = {
  perennial_grass: FIELD, forb: { ...FIELD, goldenrod: 0.2, aster: 0.2 }, annual_grass: { 'tall-grass': 1.1, 'short-grass': 0.6 },
  marsh: { 'tall-grass': 1.6, weed: 0.05 },
  evergreen_scrub: { laurel: 0.09, 'tall-grass': 0.25, 'short-grass': 0.2 }, deciduous_scrub: { spicebush: 0.06, viburnum: 0.07, 'tall-grass': 0.4, weed: 0.15 },
  mixed_scrub: { laurel: 0.04, viburnum: 0.05, 'tall-grass': 0.35 }, dwarf_heath: { weed: 0.5, 'short-grass': 0.4, laurel: 0.01 },
  conifer_duff: { 'fallen-leaves': 0.05, fern: 0.12, laurel: 0.025, sapling: 0.02 }, broadleaf_evergreen_litter: { 'fallen-leaves': 0.25, fern: 0.06, laurel: 0.03 },
  dune: { 'tall-grass': 0.4 }, ledge: { 'short-grass': 0.12, laurel: 0.01 }, barren: { 'short-grass': 0.05 }, water: {},
}
/** how strongly a kind gathers into drifts, and how wide those are */
const DRIFT: Record<string, [m: number, k: number]> = { fern: [9, 2.6], goldenrod: [11, 2.4], aster: [8, 2.4], spicebush: [16, 1.8], viburnum: [13, 2], laurel: [21, 3], sapling: [15, 1.6], weed: [6, 1.6], 'tall-grass': [10, 1.5], 'short-grass': [5, 0.8] }

export class Undergrowth {
  readonly group = new THREE.Group()
  private kinds: Kind[] = []
  private readonly tiles = new Map<string, Tile>()
  private readonly site: Site
  private shown = ''
  private lastEye = new THREE.Vector3(Infinity, 0, 0)
  private queue: { k: string; tx: number; tz: number }[] = []
  /** plants drawn, for the probes */
  drawn = 0
  /** 0 … 1.5: share of the plants, by the grass density knob */
  density = 1

  constructor(site: Site, lite: boolean) {
    this.site = site
    this.group.name = 'near-trees' // same rules as the trees for shadows (main.ts armShadows)
    SMALL.forEach((s, i) => {
      const row = FIRST_ROW + i
      const sheet = leafSheet(s.twig, (lite ? 256 : 512) * (s.build.kind === 'tuft' && s.build.flat ? 2 : 1), 90 + i)
      const plant = s.build.kind === 'grown' ? growPlant(s.build.form, s.twig.card, 300 + i, SHRUB_DETAIL, sheet.cover) : growTuft(s.build, s.twig.card, 300 + i)
      const materials = plantMaterials(sheet, 'smooth', row, plant.height, 128, { full: s.gone[0] * 1.5, thin: s.gone[1] * 1.15, least: 0.22, swapHi: s.gone[0], swapLo: s.gone[1] }, s.build.kind === 'tuft' && s.build.flat)
      this.kinds.push({ s, plant, materials, row, draws: BUCKETS.map((_, b) => this.draw(s, plant, materials, b, 64)) })
    })
  }

  private draw(s: Small, plant: Plant, m: PlantMaterials, b: number, cap: number) {
    const matrices = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16)
    matrices.setUsage(THREE.DynamicDrawUsage)
    const full = s.gone[0] * 1.5, thin = s.gone[1] * 1.15
    const cast = Math.max(b, bucketFor(Math.pow(0.22, 1 - Math.min(1, Math.max(0, Math.log((full * SHADOW_LOD) / thin) / Math.log(full / thin))))))
    const make = (src: THREE.BufferGeometry, from: number, n: number, lessFrom: number, less: number, mat: THREE.Material, depth: THREE.Material) => {
      const g = new THREE.BufferGeometry()
      for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a)
      g.setIndex(src.index)
      g.setDrawRange(from, n)
      const x = new THREE.InstancedMesh(g, mat, 0)
      x.instanceMatrix = matrices
      x.frustumCulled = false
      x.receiveShadow = true
      x.castShadow = x.userData.casts = s.shadow !== 'none'
      x.customDepthMaterial = depth
      x.name = `undergrowth:${s.id}${b}`
      this.group.add(x)
      // blades shade the ground in the box round the wheels only; a shrub reaches the next one
      const widest = s.shadow === 'near' ? 60 : s.shadow === 'far' ? MESH_SHADOW_BOX : 0
      let n0 = 0
      x.onBeforeShadow = (_r, _o, _c, cam) => { const o = cam as THREE.OrthographicCamera; const w = o.right - o.left; n0 = x.count; x.count = w > widest ? 0 : w < 60 ? Math.min(n0, d.near) : n0; g.setDrawRange(lessFrom, less) }
      x.onAfterShadow = () => { x.count = n0; g.setDrawRange(from, n) }
      x.count = 0
      return x
    }
    const d: Kind['draws'][number] = { wood: null, leaves: null as unknown as THREE.InstancedMesh, cap, near: 0 }
    if (plant.woodPrefix[b]) d.wood = make(plant.wood, plant.woodStart[b], plant.woodPrefix[b], plant.woodStart[cast], plant.woodPrefix[cast], m.wood, m.woodDepth)
    d.leaves = make(plant.leaves, 0, plant.leafPrefix[b], 0, plant.leafPrefix[cast], m.leaf, m.leafDepth)
    return d
  }

  setDay(look: SeasonLook, day: number, shift: { autumn: number; spring: number }) {
    litterFreshU.value = litterFresh(day, shift)
    const late = day + shift.autumn, step = (a: number, b: number) => Math.min(1, Math.max(0, (late - a) / (b - a)))
    const frost = day < 90 ? 1 - Math.max(0, day - 75) / 15 : step(318, 340)
    for (const k of this.kinds) {
      const tuft = k.s.build.kind === 'tuft'
      const on = leavesOn(LIKE[k.s.leaf], k.s.colours, k.s.evergreen, day, shift), d = tuft ? 1 : on.share
      k.materials.own.uPlantShare.value = Math.max(0.001, d)
      // a frost takes the herbs to straw and leaves them standing
      const dry = k.s.evergreen ? 0 : frost > 0 ? 0.75 * frost + (k.s.id.includes('grass') ? look.grass.dry * 0.35 * (1 - frost) : 0) : k.s.id.includes('grass') ? look.grass.dry * 0.35 : 0
      writeRow(k.row, k.s.colours, tuft && !k.s.evergreen ? mixRamp(k.s.colours.leaf, rampFor(k.s.colours, 'autumn', false), day < 90 ? 1 : step(255, 291)) : on.ramp, dry, tuft ? 0.5 : 1)
    }
    this.shown = ''
  }

  /** the ground changed (a road, a tile of canopy, a knob): make the tiles again */
  invalidate() { this.tiles.clear(); this.shown = ''; this.lastEye.x = Infinity }
  invalidateWithin(x0: number, z0: number, x1: number, z1: number) {
    for (const [k, t] of this.tiles) if (t.x + TILE > x0 && t.x < x1 && t.z + TILE > z0 && t.z < z1) this.tiles.delete(k)
    this.lastEye.x = Infinity
  }

  /** what this spot is, as a recipe */
  private recipe(x: number, z: number): { r: Recipe; wood: number } {
    const road = this.site.road(x, z)
    if (road < 0.5) return { r: {}, wood: 0 }
    const zone = this.site.zone(x, z)
    if (zone === 'paved') return { r: {}, wood: 0 }
    const y = -z
    let under = 0
    for (const [dx, dy] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) if (this.site.canopy(x + dx, y + dy) > 3) under++
    const cls = this.site.cover(x, y)
    if (cls === 'water') return { r: {}, wood: 0 }
    // the first metres are mown whatever stands behind them
    if (road < 3.2) return { r: under >= 4 ? { 'fallen-leaves': 0.1, 'short-grass': 0.25, weed: 0.04 } : { 'short-grass': 0.3 }, wood: 0 }
    if (zone === 'kept') return { r: under >= 4 ? { 'fallen-leaves': 0.12, weed: 0.01 } : {}, wood: 0 }
    if (under >= 5) return { r: (cls && /duff|litter|scrub/.test(cls) && BY_CLASS[cls]) || WOOD, wood: 1 }
    if (under >= 1) return { r: EDGE, wood: 0.5 }
    if (road < 8) return { r: VERGE, wood: 0 }
    return { r: (cls && BY_CLASS[cls]) || (cls === 'crop' || cls === 'mown' ? {} : FIELD), wood: 0 }
  }

  private make(tx: number, tz: number): Tile {
    const lists: number[][] = this.kinds.map(() => [])
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
    const C = 4
    let mid = 0
    for (let a = 0; a < TILE / C; a++) for (let b = 0; b < TILE / C; b++) {
      const cx = tx * TILE + a * C, cz = tz * TILE + b * C
      const { r } = this.recipe(cx + C / 2, cz + C / 2)
      this.kinds.forEach((k, ki) => {
        let d = r[k.s.id] ?? 0
        if (!d) return
        const g = DRIFT[k.s.id]
        // a drift: the same number of plants, but gathered
        if (g) d *= Math.pow(drift(cx, cz, g[0], 40 + ki) * 1.75, g[1])
        d *= C * C * (k.s.build.kind === 'tuft' ? this.density : Math.min(1, this.density))
        const count = Math.floor(d + hash(cx, cz, 60 + ki))
        for (let c = 0; c < count; c++) {
          const x = cx + hash(cx, cz, 100 + ki * 31 + c * 5) * C, z = cz + hash(cx, cz, 101 + ki * 31 + c * 5) * C
          const road = this.site.road(x, z)
          if (road < (k.s.build.kind === 'grown' ? 3.6 : 0.6)) continue
          const y = this.site.ground(x, -z)
          if (!Number.isFinite(y)) continue
          const u = hash(cx, cz, 102 + ki * 31 + c * 5), tall = (k.s.tall[0] + (k.s.tall[1] - k.s.tall[0]) * u * (0.6 + 0.4 * u)) * (road < 5 ? 0.62 : 1)
          const k0 = tall / k.plant.height, wide = 0.85 + 0.4 * hash(cx, cz, 103 + ki * 31 + c * 5)
          q.setFromAxisAngle(up, hash(cx, cz, 104 + ki * 31 + c * 5) * 6.283)
          const flat = k.s.build.kind === 'tuft' && k.s.build.flat
          if (flat) {
            const e = 0.7
            n.set(this.site.ground(x - e, -z) - this.site.ground(x + e, -z), 2 * e, this.site.ground(x, -z + e) - this.site.ground(x, -z - e)).normalize()
            q.premultiply(q2.setFromUnitVectors(up, n))
          }
          p.set(x, y + (flat ? 0.025 + 0.02 * u : -0.02), z)
          m.compose(p, q, s.set(k0 * wide, k0, k0 * wide))
          lists[ki].push(...m.elements)
          mid = y
        }
      })
    }
    const box = [tx * TILE, tz * TILE, (tx + 1) * TILE, (tz + 1) * TILE] as const, planted = this.site.beds?.(...box) ?? [], stray = this.site.strays?.(...box) ?? []
    for (const [n, b] of [...planted, ...stray].entries()) {
      const ki = this.kinds.findIndex((k) => k.s.id === b.id), y = this.site.ground(b.x, -b.z)
      // a walk to the door, a drive, the wall next door
      if (ki < 0 || !Number.isFinite(y) || (n < planted.length && this.site.road(b.x, b.z) < 0.35)) continue
      const k0 = b.tall / this.kinds[ki].plant.height
      q.setFromAxisAngle(up, hash(b.x * 10, b.z * 10, 7) * 6.283)
      m.compose(p.set(b.x, y - 0.03, b.z), q, s.set(k0, k0, k0))
      lists[ki].push(...m.elements)
      mid = y
    }
    if (!mid) mid = this.site.ground(tx * TILE + 8, -(tz * TILE + 8)) || 0
    return { x: tx * TILE, z: tz * TILE, y: mid, items: lists.map((l) => new Float32Array(l)), key: `${tx},${tz}` }
  }

  update(eye: THREE.Vector3, budgetMs: number) {
    const px = lodView.px * lodView.quality
    const reach = Math.min(140, Math.max(...this.kinds.map((k) => (px / k.s.gone[1]) * (1 + JITTER))) + TILE)
    if (Math.hypot(eye.x - this.lastEye.x, eye.z - this.lastEye.z) > 4 || !Number.isFinite(this.lastEye.x)) {
      this.lastEye.copy(eye)
      this.queue = []
      const c0 = Math.floor(eye.x / TILE), c1 = Math.floor(eye.z / TILE), n = Math.ceil((reach + TILE) / TILE)
      for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
        const k = `${c0 + a},${c1 + b}`
        if (Math.hypot(a, b) * TILE < reach + TILE && !this.tiles.has(k)) this.queue.push({ k, tx: c0 + a, tz: c1 + b })
      }
      const d = (t: { tx: number; tz: number }) => (t.tx * TILE + 8 - eye.x) ** 2 + (t.tz * TILE + 8 - eye.z) ** 2
      this.queue.sort((a, b) => d(b) - d(a))
      for (const [k, t] of this.tiles) if (Math.hypot(t.x + 8 - eye.x, t.z + 8 - eye.z) > reach + TILE * 5) this.tiles.delete(k)
    }
    const t0 = performance.now()
    while (this.queue.length && performance.now() - t0 < budgetMs) {
      const q = this.queue.pop()!
      this.tiles.set(q.k, this.make(q.tx, q.tz))
    }
    this.fill(eye, px)
  }

  private fill(eye: THREE.Vector3, px: number) {
    const use: { t: Tile; near: number; seen: boolean }[] = []
    let sig = ''
    for (const t of this.tiles.values()) {
      const near = Math.max(0.5, Math.hypot(Math.max(t.x - eye.x, 0, eye.x - t.x - TILE), eye.y - t.y > 0 ? Math.max(0, eye.y - t.y - 3) : 0, Math.max(t.z - eye.z, 0, eye.z - t.z - TILE)))
      if (near > 160) continue
      const seen = near < 14 || sphereSeen(t.x + 8, t.y + 1.5, t.z + 8, 13.5)
      if (!seen) continue
      use.push({ t, near, seen })
      sig += `${t.key}:${Math.round(Math.log2(near) * 5)};`
    }
    sig += Math.round(Math.log(px) * 20)
    if (sig === this.shown) return
    this.shown = sig
    this.drawn = 0
    use.sort((a, b) => a.near - b.near)
    for (const [ki, k] of this.kinds.entries()) {
      const by: Tile[][] = BUCKETS.map(() => []), need = BUCKETS.map(() => 0), close = BUCKETS.map(() => 0)
      const full = k.s.gone[0] * 1.5, thin = k.s.gone[1] * 1.15
      for (const { t, near } of use) {
        const n = t.items[ki].length / 16
        if (!n) continue
        // the nearest a plant of this tile can be, and a step of the signature's coarseness to spare
        const ppm = (px / near) * (1 + JITTER * 1.2) * 1.16
        if (ppm < k.s.gone[1]) continue
        const u = Math.min(1, Math.max(0, Math.log(ppm / thin) / Math.log(full / thin)))
        const b = bucketFor(Math.pow(0.22, 1 - u))
        by[b].push(t)
        need[b] += n
        if (near < 34) close[b] += n
      }
      k.draws.forEach((d, b) => {
        d.near = close[b]
        if (need[b] > d.cap) {
          d.cap = Math.ceil(need[b] * 1.4)
          const a = new THREE.InstancedBufferAttribute(new Float32Array(d.cap * 16), 16)
          a.setUsage(THREE.DynamicDrawUsage)
          d.wood?.dispose()
          d.leaves.dispose()
          d.leaves.instanceMatrix = a
          if (d.wood) d.wood.instanceMatrix = a
        }
        const a = d.leaves.instanceMatrix
        let at = 0
        for (const t of by[b]) { (a.array as Float32Array).set(t.items[ki], at * 16); at += t.items[ki].length / 16 }
        d.leaves.count = at
        d.leaves.visible = at > 0 && showsCards(k.materials)
        if (d.wood) { d.wood.count = at; d.wood.visible = at > 0 }
        this.drawn += at
        if (!at) return
        a.clearUpdateRanges()
        a.addUpdateRange(0, at * 16)
        a.needsUpdate = true
      })
    }
  }

  stats() { return { tiles: this.tiles.size, queued: this.queue.length, drawn: this.drawn } }
}

/** what the ground wears, for every shader that draws ground: the terrain's and the verge's (world/strip.ts) */
export const floorUniforms = {
  ...swardUniforms,
  /** r how closed the crowns are overhead, g how much of the ground may be grass, b how tall: 0 a lawn, 1 the tallest, a how well the place is kept (world/upkeep.ts) */
  uFloorMap: { value: null as THREE.DataTexture | null },
  /** world x, z of the corner; 1 / side in metres; 1 once there is anything to read */
  uFloorBox: { value: new THREE.Vector4(0, 0, 1, 0) },
  uFloorTex: { value: null as THREE.Texture | null },
  /** the colour of the open ground's grass this season */
  uSward: { value: new THREE.Color(0.2, 0.2, 0.08) },
  uFloorTint: { value: new THREE.Color(1.55, 1.5, 1.45) },
  /** the season on the air photo, and on nothing else: grass and litter have their own. One for every sheet of ground, or they part where they meet */
  uPhotoTint: { value: new THREE.Color(1, 1, 1) },
  /** a lawn's height, the tallest rough grass's, how much of the open ground grass covers, the steepest slope it holds on to */
  uSwardRule: { value: new THREE.Vector4(0.08, 0.6, 1, 0.7) },
  /** 1 while the ground says what grows on it instead of what colour it is (groundmap.ts) */
  uGroundPass: { value: 0 },
}

/** what may grow at a spot: how much of it is grass, how tall (0 a lawn, 1 the tallest there is), and how the land is kept there, before whose lot it is (world/upkeep.ts placeOf) */
export type Growth = (x: number, z: number) => [grass: number, tall: number, place?: number]

/**
 * What the ground is, a square of it round the eye: where the crowns close, and what is kept, left rough or
 * paved. Rows are asked a few a frame into a second buffer and the two are swapped when it is whole. It
 * reaches much further than anything is planted from it, so the eye never sees it arrive.
 */
export class FloorMap {
  private static readonly N = PLACE_MAP_N
  private static readonly M = 3
  /** what grows is asked this many texels apart and blended: the zones are streets and fields */
  private static readonly STEP = 4
  readonly uniforms = floorUniforms
  private next = new Uint8Array(FloorMap.N * FloorMap.N * 4)
  private row = 0
  private x0 = 0
  private z0 = 0
  private busy = false
  private readonly known = new Map<string, [number, number, number?]>()
  /** counts the pictures finished, so whoever reads the ground knows it changed */
  version = 0
  constructor(tex: THREE.Texture) {
    this.uniforms.uFloorTex.value = tex
    this.uniforms.uSwSheet.value ??= swardSheet()
    ;(placeMap.image.data as Uint8Array).fill(0)
    placeMap.needsUpdate = true
    this.uniforms.uFloorMap.value = placeMap
    this.uniforms.uFloorBox.value.set(0, 0, 1, 0)
    setPlaceBox(0, 0, 1, 0)
  }
  /** the zones or the crowns changed */
  again() { this.known.clear(); this.busy = false; this.uniforms.uFloorBox.value.w = Math.min(this.uniforms.uFloorBox.value.w, 0.999) }
  /** whose lots there are changed: the same land, asked again only for that */
  redraw() { this.busy = false; this.uniforms.uFloorBox.value.w = Math.min(this.uniforms.uFloorBox.value.w, 0.999) }
  private grows(i: number, j: number, growth: Growth): [number, number, number?] {
    const k = `${i},${j}`, had = this.known.get(k)
    if (had) return had
    const S = FloorMap.STEP * FloorMap.M, g = growth((i + 0.5) * S, (j + 0.5) * S)
    this.known.set(k, g)
    return g
  }
  update(eye: THREE.Vector3, canopy: (x: number, y: number) => number, growth: Growth, place: (x: number, z: number, base: number) => number = (_x, _z, base) => base) {
    const { N, M, STEP } = FloorMap, box = this.uniforms.uFloorBox.value, side = N * M, S = STEP * M
    if (!this.busy) {
      const cx = box.x + side / 2, cz = box.y + side / 2
      if (box.w === 1 && Math.hypot(eye.x - cx, eye.z - cz) < 60) return
      this.busy = true
      this.row = 0
      this.x0 = Math.round((eye.x - side / 2) / M) * M
      this.z0 = Math.round((eye.z - side / 2) / M) * M
      if (this.known.size > 40_000) this.known.clear()
    }
    // the eye was put down somewhere else: all of it, now
    const lost = box.w === 0 || Math.hypot(eye.x - box.x - side / 2, eye.z - box.y - side / 2) > side * 0.35
    const until = lost ? N : Math.min(N, this.row + 8), stop = performance.now() + 2
    for (; this.row < until; this.row++) {
      const z = this.z0 + (this.row + 0.5) * M, v = z / S - 0.5, j = Math.floor(v), fv = v - j
      // what grows there is asked first, and the row left for the next frame when that takes long: new ground at speed
      // is all unknown, and eight rows of it were 40 ms
      if (!lost) {
        const a0 = Math.floor((this.x0 + 0.5 * M) / S - 0.5), a1 = Math.floor((this.x0 + (N - 0.5) * M) / S - 0.5) + 1
        for (let b = j; b <= j + 1; b++) for (let a = a0; a <= a1; a++) { this.grows(a, b, growth); if (a % 4 === 0 && performance.now() > stop) return }
      }
      for (let i = 0; i < N; i++) {
        const x = this.x0 + (i + 0.5) * M, u = x / S - 0.5, a = Math.floor(u), fu = u - a, o = (this.row * N + i) * 4
        const p = this.grows(a, j, growth), q = this.grows(a + 1, j, growth), r = this.grows(a, j + 1, growth), s = this.grows(a + 1, j + 1, growth)
        const mix = (k: 0 | 1) => (p[k] + (q[k] - p[k]) * fu) * (1 - fv) + (r[k] + (s[k] - r[k]) * fu) * fv
        const pp = p[2] ?? 0.5, pr = r[2] ?? 0.5, base = (pp + ((q[2] ?? 0.5) - pp) * fu) * (1 - fv) + (pr + ((s[2] ?? 0.5) - pr) * fu) * fv
        this.next[o] = Math.min(255, Math.max(0, (canopy(x, -z) - 1.5) * 60))
        this.next[o + 1] = Math.round(255 * mix(0))
        this.next[o + 2] = Math.round(255 * mix(1))
        this.next[o + 3] = Math.round(255 * Math.min(1, Math.max(0, place(x, z, base))))
      }
    }
    if (this.row < N) return
    const t = this.uniforms.uFloorMap.value!
    const old = t.image.data as Uint8Array<ArrayBuffer>
    t.image.data = this.next as unknown as typeof t.image.data
    this.next = old
    t.needsUpdate = true
    box.set(this.x0, this.z0, 1 / side, 1)
    setPlaceBox(this.x0, this.z0, 1 / side, 1)
    this.busy = false
    this.version++
  }
}

/**
 * What a spot of ground is, and its colour. One rule says what grows (`swardSpot`); the ground is painted by
 * it, and in the ground pass (groundmap.ts) it is written out and the grass is planted by it. So there is
 * never grass on ground that shows none, nor bare ground that ought to have some.
 */
export const FLOOR_PARS = /* glsl */ `
  uniform sampler2D uFloorMap; uniform vec4 uFloorBox; uniform sampler2D uFloorTex; uniform vec3 uFloorTint; uniform vec3 uPhotoTint; uniform vec3 uSward; uniform vec4 uSwardRule; uniform float uGroundPass;
  ${TURF_PARS}
  // THE EDGE OF A ROAD IS DIRT. Nothing roots in the last hand's breadth: the plough scrapes it, tyres run off on
  // to it, and the grit, the leaves and the crumbs of the road's own edge collect there. 1 bare, 0 grown over
  float roadsideBare(vec3 wp, float edge) {
    if (edge > 3.0) return 0.0;
    float n = swardNoise(wp.xz * 0.33 + 5.0) * 0.4 + swardNoise(wp.xz * 1.9) * 0.36 + swardNoise(wp.xz * 7.0 + 9.0) * 0.24;
    float grit = upAmt(uUpB.x, swPlace), w = (0.1 + 1.5 * n * n) * (1.0 + 0.9 * grit);
    return 1.0 - smoothstep(w * 0.55, w * 1.15, edge);
  }
  vec3 roadsideDirt(vec3 albedo, vec3 wp, float edge) {
    float bare = roadsideBare(wp, edge);
    if (bare <= 0.0) return albedo;
    float px = max(length(fwidth(wp.xz)), 1e-4), near = 1.0 - smoothstep(0.006, 0.03, px);
    float coarse = swardNoise(wp.xz * 3.1 + 21.0), fine = mix(0.5, swardNoise(wp.xz * 46.0), near);
    vec3 dirt = mix(vec3(0.088, 0.070, 0.050), vec3(0.165, 0.148, 0.120), coarse * 0.7 + 0.3 * (1.0 - smoothstep(0.0, 0.5, edge))) * (0.72 + 0.56 * fine);
    // dead leaves blown against the grass, in drifts, and crumbs of asphalt and stone on the road's side
    float drift_ = smoothstep(0.42, 0.72, swardNoise(wp.xz * 0.9 + 40.0) + 0.16 * upAmt(uUpB.x, swPlace)) * smoothstep(0.05, 0.3, edge);
    vec3 leaves = texture2D(uFloorTex, wp.xz * 0.61).rgb * uFloorTint * vec3(0.8, 0.84, 0.9);
    dirt = mix(dirt, leaves, 0.75 * drift_);
    vec2 g = wp.xz * 38.0, id = floor(g);
    float h = swardHash(id), r = length(fract(g) - 0.5 - 0.25 * vec2(swardHash(id + 3.0) - 0.5, swardHash(id + 7.0) - 0.5));
    float crumb = step(0.8, h) * (1.0 - smoothstep(0.2, 0.34, r)) * near * (1.0 - 0.7 * drift_);
    dirt = mix(dirt, mix(vec3(0.05), vec3(0.3, 0.29, 0.27), swardHash(id + 11.0)), crumb);
    return mix(albedo, dirt, bare);
  }
  // earth where a lawn has worn through, as swardSpot found it
  float swEarth = 0.0;
  // 1 on ground past the map, where the photograph has woods and nothing stands on them
  float swWild = 0.0;
  // how much of a spot is grass, how tall, how much leaf litter lies there, and how far this is known at all.
  // n: which way the ground faces; edge: metres to the nearest road; kept: 1 where it is a lawn whoever says otherwise
  vec4 swardSpot(vec3 wp, vec3 n, float edge, float kept) {
    vec2 uv = (wp.xz - uFloorBox.xy) * uFloorBox.z, e = min(uv, 1.0 - uv);
    float known = uFloorBox.w < 0.5 ? 0.0 : smoothstep(0.0, 0.08, min(e.x, e.y));
    if (known <= 0.0) return vec4(0.0);
    vec4 m = texture2D(uFloorMap, uv);
    swPlace = mix(0.5, m.a, known);
    m.g = max(m.g, kept); m.b *= 1.0 - kept;
    // a wood has a ragged edge
    float wide = texture2D(uFloorTex, mat2(0.8, -0.6, 0.6, 0.8) * wp.xz * 0.115 + 0.31).g;
    float under = smoothstep(0.25, 0.75, m.r + (wide - 0.3) * 0.9);
    // a crew mows the first metres off a road, under any crown
    float mown = 1.0 - smoothstep(3.0, 4.5, edge);
    m.b *= 1.0 - mown;
    float lawn = max(1.0 - smoothstep(0.1, 0.4, m.b), 1.0 - smoothstep(4.0, 6.0, edge));
    // a lawn with trees on it stays a lawn, a few leaves in it; only where the crowns are closed ten metres
    // about is it the wood's floor, whoever owns it
    float r = 10.0 * uFloorBox.z, about = m.r + texture2D(uFloorMap, uv + vec2(r, 0.0)).r + texture2D(uFloorMap, uv - vec2(r, 0.0)).r + texture2D(uFloorMap, uv + vec2(0.0, r)).r + texture2D(uFloorMap, uv - vec2(0.0, r)).r;
    float deep = smoothstep(0.76, 0.96, about * 0.2 + (wide - 0.3) * 0.2) * smoothstep(3.0, 8.0, edge);
    float slope = length(n.xz) / max(n.y, 0.05), steep = 1.0 - clamp((slope - uSwardRule.w * 0.7) / (uSwardRule.w * 0.7), 0.0, 1.0);
    float cover = m.g * mix(1.0, mix(0.24, mix(0.72, 0.24, deep), lawn), under) * steep * uSwardRule.z * (1.0 - roadsideBare(wp, edge));
    float tall = mix(uSwardRule.x, uSwardRule.y, m.b);
    tall = mix(tall, min(tall, mix(0.17, uSwardRule.x, lawn)), min(1.0, under * 1.4));
    float litter = min(1.0, under * mix(1.15, 0.3 + 0.85 * deep, lawn)) * smoothstep(2.0, 7.0, edge);
    // A LAWN AS IT IS KEPT (world/upkeep.ts). Each lot its own way, for the map says whose it is: thin here, a
    // fortnight past the mower there, and always longest where the mower does not reach
    float gone_ = uGroundPass > 0.5 ? 0.0 : smoothstep(150.0, 260.0, distance(cameraPosition, wp));
    if (uUpA.x + uUpA.y > 0.0 && gone_ < 1.0) {
      // far off a pixel is many patches and the gaps between: their mean, or a lawn breaks into tan dashes
      vec2 fp = fwidth(wp.xz);
      float thin_ = upAmt(uUpA.x, swPlace);
      swEarth = mix(swardBare(wp.xz), 0.22 * thin_ * thin_, uGroundPass > 0.5 ? 0.0 : 0.85 * smoothstep(0.12, 0.6, max(fp.x, fp.y))) * lawn * (1.0 - 0.7 * under) * (1.0 - gone_);
      cover *= 1.0 - 0.96 * swEarth;
      float mow = upAmt(uUpA.y, swPlace), low = 1.0 - smoothstep(0.14, 0.34, tall);
      float tuft = swardNoise(wp.xz * 0.75 + 60.0) * 0.55 + swardNoise(wp.xz * 3.4) * 0.45;
      tall += low * mow * (0.02 + 0.2 * mow * mow + 0.24 * smoothstep(0.62 - 0.1 * mow, 0.86, tuft) * mow + 0.13 * (1.0 - smoothstep(0.15, 0.6, edge)));
      litter = max(litter, 0.3 * mow * smoothstep(0.6, 0.85, tuft) * smoothstep(0.6, 2.0, edge));
    }
    return vec4(cover, tall, litter, known);
  }
  // where a photo of the ground shows paving nobody mapped: pale, and no colour in it at all
  float paleGround(vec3 a) { float hi = max(a.r, max(a.g, a.b)), lo = min(a.r, min(a.g, a.b)); return smoothstep(0.2, 0.3, hi) * smoothstep(0.16, 0.08, (hi - lo) / max(hi, 0.02)); }
  vec3 groundCover(vec3 albedo, vec3 wp, vec4 spot) {
    albedo *= uPhotoTint;
    // An air photo of grass is dark, blue-green and has no blades in it. Where the photo is green it
    // keeps its light and dark and takes the colour of the sward that stands on it
    float lum = dot(albedo, vec3(0.3, 0.55, 0.15)), d = distance(cameraPosition, wp);
    float green = smoothstep(0.0, 0.16, (albedo.g - 0.5 * albedo.r - 0.5 * min(albedo.b, albedo.g)) / max(lum, 0.02));
    float near = spot.w * (1.0 - smoothstep(180.0, 340.0, d));
    // close by it is the picture; from higher up its repeat, 11 m and 43 m, lay over a field as a grid, so there it is
    // the picture's mean, broken up by noise that never repeats
    float mean_ = textureLod(uFloorTex, vec2(0.5), 12.0).g;
    float patch_ = mix(texture2D(uFloorTex, wp.xz * 0.023).g, mean_ * (0.55 + 0.9 * swardNoise(wp.xz * 0.045)), smoothstep(120.0, 420.0, d))
      + 1.5 * mix(texture2D(uFloorTex, mat2(0.6, -0.8, 0.8, 0.6) * wp.xz * 0.09).g, mean_ * (0.55 + 0.9 * swardNoise(wp.xz * 0.17 + 13.0)), smoothstep(35.0, 130.0, d));
    float open_ = smoothstep(0.02, 0.5, spot.x);
    vec3 far_ = uSward * (0.35 + 0.65 * clamp(lum / 0.16, 0.4, 1.8)) * (0.6 + 1.25 * patch_);
    if (swWild > 0.0) {
      // dark green is a wood: as dark as the crowns that stand on the map, as far off as those are drawn
      float wood = swWild * (1.0 - smoothstep(0.06, 0.13, lum)) * (1.0 - smoothstep(2500.0, 6000.0, d)), px = length(fwidth(wp.xz));
      float crown = mix(0.5, swardNoise(wp.xz * 0.16), 1.0 - smoothstep(2.0, 6.0, px)) * 0.65 + mix(0.5, swardNoise(wp.xz * 0.45 + 3.0), 1.0 - smoothstep(0.7, 2.2, px)) * 0.35;
      far_ *= mix(1.0, 0.1 + 0.75 * crown * crown, wood);
    }
    albedo = mix(albedo, far_, 0.85 * mix(green, max(green * 0.6, open_), near));
    if (near > 0.0 && open_ > 0.0) {
      // the blades, painted; the ground shows between them, in their shade
      vec4 turf = swardPaint(wp, spot.y);
      vec3 soil = mix(albedo, uFloorTint * vec3(0.05, 0.042, 0.03), 0.35) * mix(0.55, 1.0, smoothstep(8.0, 60.0, d));
      albedo = mix(albedo, mix(soil, turf.rgb * (0.75 + 0.25 * clamp(lum / 0.16, 0.5, 1.6)), 0.92 * turf.a), near * open_);
    }
    if (swEarth > 0.0) {
      float fine = mix(0.5, swardNoise(wp.xz * 31.0), 1.0 - smoothstep(0.01, 0.04, length(fwidth(wp.xz))));
      vec3 earth = mix(vec3(0.088, 0.064, 0.042), vec3(0.17, 0.13, 0.088), swardNoise(wp.xz * 2.3 + 8.0) * 0.6 + 0.4 * fine) * (0.8 + 0.4 * fine);
      albedo = mix(albedo, earth, swEarth * near * 0.92);
    }
    // from the air the crowns are what is seen, and past the land this map covers there is none to match: a brown square
    float lies = min(1.0, spot.z) * spot.w * (1.0 - smoothstep(200.0, 480.0, d));
    if (lies <= 0.0) return albedo;
    // the same litter at two scales and two angles, so it never shows its repeat
    vec3 a = texture2D(uFloorTex, wp.xz * 0.42).rgb;
    vec3 b = texture2D(uFloorTex, mat2(0.8, -0.6, 0.6, 0.8) * wp.xz * 0.115 + 0.31).rgb;
    // deep and thin, this year's leaves and last year's: from thirty metres it is patches, not one brown
    vec3 floor_ = a * (0.55 + 1.5 * b) * uFloorTint * (0.5 + 1.55 * patch_);
    floor_ = mix(floor_, vec3(dot(floor_, vec3(0.3, 0.55, 0.15))) * vec3(1.02, 0.96, 0.82), clamp(1.5 - 3.6 * patch_, 0.0, 0.6));
    return mix(albedo, floor_, lies);
  }
`
/** goes where the ground's colour is settled, after `vec4 spot = swardSpot(...)`: in the ground pass that is all there is to say */
export const GROUND_PASS = (world: string) => /* glsl */ `if (uGroundPass > 0.5) { gl_FragColor = vec4(${world}.y, spot.xyz * vec3(spot.w, 1.0, spot.w)); return; }\n`
