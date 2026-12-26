// The trees near the eye: real models, grown by flora/treegen.ts.
//
// Every tree has a MEASURED height from the lidar canopy, and the model is scaled to it. What it IS
// comes from the bake where the bake knows (LANDFIRE class and FIA mix per 30 m pixel, world/flora.ts)
// and from a regional list where it does not (flora/mix.ts); whether it wears its open-grown or its
// stand-grown shape comes from how many trees stand round it.
//
// Two properties are load-bearing:
//   * a tree keeps its identity across frames, because the draw is a stable hash of where it stands;
//   * an adjustment area's `species` override still wins over the data.
//
// NOTHING HERE SWITCHES A TREE. flora/lodmath.ts gives each tree a continuous share of leaf cards,
// worked out in the shader. Mesh or card is decided here, once per crossing: the tree gets a stamp,
// the mesh and the card both read it, and they change hands over FADE_S seconds.
import * as THREE from 'three'
import { BY_ID, forestForm, SPECIES, type Species } from '../flora/catalog'
import { MESH_SHADOW_BOX, type ImpostorSource } from '../flora/impostor'
import { leafSheet, type LeafSheet } from '../flora/leafatlas'
import { boxSees, bucketFor, BUCKETS, CARD, FADE_S, JITTER, lodUniforms, lodView, MESH, plantHash, publishLod, SHADOW_SWAP, shadowKeep, sphereSeen, stepFade, SWAP, swapDistance, tierFor, TIERS } from '../flora/lodmath'
import { draw, heaviest, idFor, regionFor, type Mix } from '../flora/mix'
import { writeRow } from '../flora/palette'
import { leavesOn, SEASON_DAY, yearShift } from '../flora/phenology'
import { showsCards, plantMaterials, plantUniforms, type PlantMaterials } from '../flora/plantmaterial'
import { growPlant, type Plant, type TreeForm } from '../flora/treegen'
import { Budget } from './budget'
import type { Flora } from './flora'
import * as T from '../tuning'
import { TREE_BUDGET } from './treebudget'

export interface TreeRecord {
  x: number // world X (east)
  z: number // world Z (south, = -north)
  y: number // ground
  h: number // canopy height, m
  /** a catalogue id: a surveyed tree (world/streettrees.ts) is what its tags say */
  kind?: string
  species?: 'oak' | 'ash' | 'aspen' | 'pine' // an adjustment area's override; undefined = from the bake
  /** canopy cell that grew this tree. A patch replant keeps the slot, so the index stays put. */
  ci?: number
  cj?: number
  /** past the draw radius: the matrix is on the GPU and the card is hidden until the eye gets closer */
  spare?: boolean
}

interface Variant {
  id: string
  species: Species
  habit: 'open' | 'forest'
  row: number
  plant: Plant
  materials: PlantMaterials
  /** one draw a bucket for the picture, and another for the sun, which sees other trees and fewer leaves */
  draws: Draw[]
  /** by sun box, then bucket */
  casts: Draw[][]
}
/** wood and leaves, sharing one buffer of matrices */
interface Draw { wood: THREE.InstancedMesh; leaves: THREE.InstancedMesh; fade: THREE.InstancedBufferAttribute; n: number; cap: number }

/** what a caster wears in the picture, where it is never drawn: its own depth material does its work */
const CASTER = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthWrite: false })

/** what an adjustment area's old leaf-kind words mean now */
const OVERRIDE: Record<string, string[]> = { oak: ['white-oak', 'red-oak'], ash: ['red-maple', 'sweetgum'], aspen: ['tulip-poplar', 'aspen'], pine: ['loblolly-pine', 'virginia-pine', 'spruce'] }
/** below this a hardwood species is a young tree, and half of them are understorey species instead */
const SMALL_H = 8

/** one tree that stands, or is about to stand, as a mesh */
interface Cand {
  i: number
  /** the tree's own random number, its variant, its matrix */
  h: number; v: number; m: Float32Array
  /** the sphere round it, its height and half its width */
  r: number; top: number; wide: number
  /** who owns its pixels and its shadow (lodmath, stepFade) */
  stamp: number; cast: number
  stand: number
  /** the look that last found it, and how far off it was then, squared */
  look: number; far: number
}

export class NearTrees {
  group = new THREE.Group()
  private variants: Variant[] = []
  private trees: TreeRecord[]
  private grid = new Map<string, number[]>()
  private cell = 50
  private last = new THREE.Vector3(Infinity, Infinity, Infinity)
  /** the farthest a tree can still own a mesh pixel, metres */
  horizon = 0
  radiusNow = 0
  private detected = 0
  private countedAt = 0
  private flora: Flora | null
  private readonly region: ReturnType<typeof regionFor>
  private chosen: Int16Array
  /** trees that own mesh pixels, as of the last look round */
  near = new Set<number>()
  private cands: Cand[] = []
  private known = new Map<number, Cand>()
  /** canopy height at a point (x, z), for how deep in a wood a tree stands */
  canopy: ((x: number, z: number) => number) | null = null
  /** told when a tree changes hands, so its card does the opposite */
  onHandOver: ((i: number, stamp: number, cast: number) => void) | null = null
  private quality = 1
  /** a probe holds the hand-over where it wants it; null = the budget decides */
  hold: number | null = null
  /** day of the year, and how far this place's year runs from Maryland's */
  private day = SEASON_DAY.summer
  readonly shift: { autumn: number; spring: number }
  private readonly sheetSize: number
  /** kinds the surveyed trees need, beyond the region's */
  private readonly asked: string[]

  constructor(trees: TreeRecord[], lite: boolean, flora: Flora | null = null, at: { lat: number; lon: number } | null = null, asked: string[] = [], seen: Parameters<typeof yearShift>[2] = null) {
    this.asked = asked
    this.trees = trees
    this.flora = flora
    this.region = regionFor(at)
    this.shift = yearShift(at?.lat ?? null, flora?.block.climate?.tmax_c?.[9] ?? null, seen)
    this.sheetSize = lite ? 512 : 1024
    this.group.name = 'near-trees'
    this.chosen = new Int16Array(trees.length).fill(-1)
    this.indexTrees(trees)
    TREE_BUDGET.reset()
  }

  /** the species to build: the site's own mix, or the region's, and the understorey of the region */
  private wanted(): { id: string; habit: 'open' | 'forest' }[] {
    if (T.TREE_SPECIES >= 0) {
      const s = SPECIES[Math.min(SPECIES.length - 1, Math.round(T.TREE_SPECIES))]
      return s.noForest ? [{ id: s.id, habit: 'open' }] : [{ id: s.id, habit: 'open' }, { id: s.id, habit: 'forest' }]
    }
    const limit = Math.max(1, Math.round(T.TREE_SPECIES_LIMIT))
    const site: Mix = this.flora ? this.flora.classes.flatMap((c) => (c.species ?? []).flatMap((s) => {
      const ref = this.flora!.block.canopy.ref[s.key]
      return ref ? [[idFor(ref, c.leaf_cycle === 'evergreen' && c.physiognomy === 'Hardwood'), s.weight * Math.max(0.01, c.share)] as [string, number]] : []
    })) : []
    const forest = heaviest(site.length ? site : this.region.forest, limit)
    const street = heaviest(this.region.street, Math.max(1, Math.ceil(limit / 2)))
    const small = heaviest(this.region.small, Math.max(1, Math.floor(limit / 2)))
    const out = new Map<string, { id: string; habit: 'open' | 'forest' }>()
    const add = (id: string, habit: 'open' | 'forest') => { const h = BY_ID.get(id)!.noForest ? 'open' : habit; out.set(`${id}|${h}`, { id, habit: h }) }
    for (const [id] of forest) { add(id, 'forest'); add(id, 'open') }
    for (const [id] of street) add(id, 'open')
    for (const id of this.asked) if (BY_ID.has(id)) add(id, 'open')
    for (const [id] of small) add(id, 'open')
    return [...out.values()].slice(0, 24)
  }

  async grow(sliceMs = 8): Promise<this> {
    const b = new Budget(sliceMs)
    const sheets = new Map<string, LeafSheet>()
    for (const w of this.wanted()) {
      const s = BY_ID.get(w.id)!
      let sheet = sheets.get(w.id)
      if (!sheet) { sheets.set(w.id, (sheet = leafSheet(s.twig, this.sheetSize, sheets.size + 1))); await b.tick() }
      const row = this.variants.length
      const form = shaped(w.habit === 'forest' ? forestForm(s.form) : s.form)
      const plant = growPlant(form, s.twig.card * T.TREE_LEAF_SIZE, 11 + row * 7, Math.max(0.4, T.TREE_DETAIL), sheet.cover)
      const materials = plantMaterials(sheet, s.bark, row, plant.height, this.sheetSize / 2)
      const v: Variant = { id: w.id, species: s, habit: w.habit, row, plant, materials, draws: [], casts: [[], []] }
      for (const [leaf, wood] of TIERS) v.draws.push(this.bucket(v, leaf, 24, -1, wood))
      for (let k = 0; k < BUCKETS.length; k++) for (const x of [0, 1]) v.casts[x].push(this.bucket(v, k, 8, x))
      this.variants.push(v)
      await b.tick()
    }
    this.setDay(this.day)
    b.finish()
    return this
  }

  private bucket(v: Variant, k: number, cap: number, box = -1, w = k): Draw {
    const casts = box >= 0
    const matrices = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16)
    matrices.setUsage(THREE.DynamicDrawUsage)
    const fade = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2)
    fade.setUsage(THREE.DynamicDrawUsage)
    const make = (src: THREE.BufferGeometry, start: number, count: number, mat: THREE.Material, depth: THREE.Material, tag: string) => {
      // the attributes are shared; only how much of the index is drawn differs
      const g = new THREE.BufferGeometry()
      for (const [name, a] of Object.entries(src.attributes)) g.setAttribute(name, a)
      g.setAttribute('aFade', fade)
      g.setIndex(src.index)
      g.setDrawRange(start, count)
      const m = new THREE.InstancedMesh(g, casts ? CASTER : mat, 0)
      m.instanceMatrix = matrices
      m.count = 0
      m.frustumCulled = false
      m.castShadow = m.userData.casts = casts
      m.receiveShadow = !casts
      m.customDepthMaterial = depth
      m.name = `near-tree:${v.id}:${v.habit}:${casts ? `cast${box}-` : ''}${tag}${k}`
      this.group.add(m)
      return m
    }
    const d = { wood: make(v.plant.wood, casts ? v.plant.castStart : v.plant.woodStart[w], casts ? v.plant.castPrefix[k] : v.plant.woodPrefix[w], v.materials.wood, v.materials.woodDepth, 'wood'), leaves: make(v.plant.leaves, 0, v.plant.leafPrefix[k], v.materials.leaf, v.materials.leafDepth, 'leaf'), fade, n: 0, cap }
    // the sun's draws are empty in the picture, and in the sun boxes that are not theirs
    if (casts) for (const m of [d.wood, d.leaves]) {
      m.onBeforeShadow = (_r, _o, _c, cam) => { const o = cam as THREE.OrthographicCamera, w = o.right - o.left; m.count = w <= MESH_SHADOW_BOX && (w < 60 ? 0 : 1) === box ? d.n : 0 }
      m.onAfterShadow = () => { m.count = 0 }
    }
    return d
  }

  /**
   * The record array was replanted in place (props.treesFromCanopy's `plant`): rebuild the grid
   * and the memoised variant choice. The array OBJECT is the same one this was constructed with —
   * it is mutated, never replaced, so nothing else has to be rewired.
   */
  reindex() {
    this.grid.clear()
    if (this.chosen.length < this.trees.length) this.chosen = new Int16Array(this.trees.length)
    this.chosen.fill(-1)
    this.release()
    this.invalidate()
    this.indexTrees(this.trees)
  }

  /**
   * One slot the crescent fill just wrote. The full grid rebuild happens when the centre jumps;
   * between jumps the new trees are added here so a reused index does not keep the variant it
   * had for the tree that left.
   */
  /**
   * One slot the planter just freed, at the position its tree stood (the record itself is NaN by
   * now). The inverse of `remember`: out of the grid cell it was in, out of the near set, its
   * variant forgotten. With this a replant drops the trees that left instead of rebuilding the
   * whole index — 3.3 ms over the DC Beltway's records, every 350 m (2026-10-08).
   */
  forget(i: number, x: number, z: number) {
    const k = `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`
    const arr = this.grid.get(k)
    if (arr) {
      const at = arr.indexOf(i)
      if (at >= 0) {
        arr[at] = arr[arr.length - 1]
        arr.pop()
      }
      if (!arr.length) this.grid.delete(k)
    }
    if (this.near.delete(i)) { this.known.delete(i); this.onHandOver?.(i, CARD, CARD); this.cands = this.cands.filter((c) => c.i !== i) }
    if (i < this.chosen.length) this.chosen[i] = -1
  }

  remember(i: number) {
    const t = this.trees[i]
    if (!t || !Number.isFinite(t.x)) return
    if (i >= this.chosen.length) {
      const next = new Int16Array(Math.max(this.trees.length, i + 1))
      next.set(this.chosen)
      next.fill(-1, this.chosen.length)
      this.chosen = next
    }
    this.chosen[i] = -1
    const k = `${Math.floor(t.x / this.cell)},${Math.floor(t.z / this.cell)}`
    const arr = this.grid.get(k)
    if (arr) {
      if (!arr.includes(i)) arr.push(i)
    } else this.grid.set(k, [i])
  }

  private indexTrees(trees: TreeRecord[]) {
    trees.forEach((t, i) => {
      if (!Number.isFinite(t.x)) return
      const k = `${Math.floor(t.x / this.cell)},${Math.floor(t.z / this.cell)}`
      const arr = this.grid.get(k)
      if (arr) arr.push(i)
      else this.grid.set(k, [i])
    })
  }

  /** What was built, for the F6 panel and the probes. */
  get palette(): { id: string; after: string; leaf: string; evergreen: boolean }[] {
    return this.variants.map((v) => ({ id: `${v.id}${v.habit === 'forest' ? ' (stand)' : ''}`, after: v.species.after, leaf: v.species.leaf, evergreen: v.species.evergreen }))
  }

  /** Shapes and facts of each variant, for the impostor baker. */
  sources(): ImpostorSource[] {
    return this.variants.map((v) => ({ plant: v.plant, materials: v.materials, row: v.row }))
  }

  /** The day of the year: colours are a rewrite of the palette table, leaf fall is a share of the cards.
   *  Returns the rows whose far cards must be photographed again: enough leaves came or went to show. */
  setDay(day: number): number[] {
    this.day = day
    const stale: number[] = []
    for (const v of this.variants) {
      const { share, ramp } = leavesOn(v.id, v.species.colours, v.species.evergreen, day, this.shift)
      const was = v.materials.own.uPlantShare.value
      // the mesh and the photograph change together: a day's fall waits until both can
      if (Math.abs(share - was) > 0.04 || (share <= 0 && was > 0.001) || (share >= 1 && was < 1)) { v.materials.own.uPlantShare.value = Math.max(0.001, share); stale.push(v.row) }
      for (const b of [...v.draws, ...v.casts.flat()]) b.leaves.visible = showsCards(v.materials)
      writeRow(v.row, v.species.colours, ramp)
    }
    return stale
  }
  /** the share of a full summer's leaf standing over this site, 0 … 1 */
  foliage(): number { return this.variants.reduce((n, v) => n + v.materials.own.uPlantShare.value, 0) / Math.max(1, this.variants.length) }

  variantFor(t: TreeRecord, i: number): number {
    const memo = this.chosen[i]
    if (memo >= 0) return memo
    const pick = this.compute(t)
    this.chosen[i] = pick
    return pick
  }

  /** trees standing within r of a point, itself included; stops counting at `enough` */
  private crowd(x: number, z: number, r: number, enough: number): number {
    let n = 0
    for (let a = Math.floor((x - r) / this.cell); a <= Math.floor((x + r) / this.cell); a++) for (let b = Math.floor((z - r) / this.cell); b <= Math.floor((z + r) / this.cell); b++) {
      for (const i of this.grid.get(`${a},${b}`) ?? []) {
        const t = this.trees[i]
        if ((t.x - x) ** 2 + (t.z - z) ** 2 <= r * r && ++n >= enough) return n
      }
    }
    return n
  }

  private compute(t: TreeRecord): number {
    const u = plantHash(t.x + 31.7, t.z - 12.3), u2 = plantHash(t.z + 5.1, t.x)
    const stand = this.crowd(t.x, t.z, 14, 7) >= 7
    const has = (id: string) => this.variants.some((v) => v.id === id)
    let id: string | null = null
    if (t.kind && has(t.kind)) id = t.kind
    if (!id && t.species) id = draw((OVERRIDE[t.species] ?? []).map((k) => [k, 1] as [string, number]), u, has)
    if (!id && T.TREE_SPECIES < 0 && t.h < SMALL_H && u2 < 0.6) id = draw(this.region.small, u, has)
    if (!id && this.flora) {
      const cls = this.flora.at(t.x, -t.z)
      if (cls?.lifeform === 'Developed' && !stand && u2 < 0.6) id = draw(this.region.street, u, has)
      if (!id) {
        const live = this.flora.broadleafEvergreenAt(t.x, -t.z)
        id = draw(this.flora.mixAt(t.x, -t.z).map((s) => [idFor(s.species, live), s.weight * heightAffinity(t.h, s.species.canopy_h_m)] as [string, number]), u, has)
      }
    }
    id ??= draw(stand ? this.region.forest : this.region.street, u, has) ?? this.variants[Math.floor(u * this.variants.length)]?.id ?? null
    const want = stand && !t.kind ? 'forest' : 'open'
    let at = this.variants.findIndex((v) => v.id === id && v.habit === want)
    if (at < 0) at = this.variants.findIndex((v) => v.id === id)
    return Math.max(0, at)
  }

  /** 0 in the open … 1 with crowns all round it. From the measured canopy, so mesh and card agree whenever they ask */
  standOf(t: TreeRecord): number {
    if (!this.canopy) return 0
    let n = 0
    for (let k = 0; k < 10; k++) {
      const a = k * 0.628, r = k & 1 ? 9 : 15
      if (this.canopy(t.x + Math.cos(a) * r, t.z + Math.sin(a) * r) > 6) n++
    }
    const u = Math.min(1, Math.max(0, (n - 5) / 5))
    return u * u * (3 - 2 * u)
  }

  /** where a tree faces and how wide it is against its height: the mesh and the card ask the same question */
  poseOf(t: TreeRecord, v: number): { yaw: number; wide: number } {
    const a = plantHash(t.x - 7.7, t.z + 3.9), b = plantHash(t.z - 1.3, t.x + 9.1)
    // a tree half its species' height is not half as wide
    const young = Math.pow(Math.min(1.6, Math.max(0.3, t.h / this.variants[v].plant.height)), -0.3)
    return { yaw: a * Math.PI * 2, wide: (0.86 + 0.28 * b) * Math.min(1.35, Math.max(0.85, young)) }
  }

  /** Look round again on the next update: trees arrived, left, or a knob moved. */
  invalidate() {
    this.last.set(Infinity, Infinity, Infinity)
  }

  async regrow(): Promise<this> {
    for (const v of this.variants) { v.plant.wood.dispose(); v.plant.leaves.dispose(); v.materials.sheet.map.dispose(); v.materials.sheet.aux.dispose(); for (const m of [v.materials.leaf, v.materials.wood, v.materials.leafDepth, v.materials.woodDepth]) m.dispose() }
    this.group.clear()
    this.variants.length = 0
    this.cands.length = 0
    this.known.clear()
    this.chosen.fill(-1)
    await this.grow()
    this.invalidate()
    return this
  }

  /**
   * How many trees stand inside `radius` of the eye — the signal the adaptive budget reads.
   *
   * Euclidean, not `lodDistance`: this is a density reading, and the cone-stretched footprint the
   * seating uses would make the number move with the view direction, which would make the radius it
   * chooses chase the camera. Parked and moved trees are left out.
   */
  countWithin(eye: THREE.Vector3, radius: number): number {
    const r = Math.ceil(radius / this.cell)
    const c0 = Math.floor(eye.x / this.cell)
    const c1 = Math.floor(eye.z / this.cell)
    const r2 = radius * radius
    let n = 0
    for (let a = -r; a <= r; a++) {
      for (let b = -r; b <= r; b++) {
        const arr = this.grid.get(`${c0 + a},${c1 + b}`)
        if (!arr) continue
        for (const i of arr) {
          const t = this.trees[i]
          if (!t || !Number.isFinite(t.x) || t.spare) continue
          const dx = t.x - eye.x
          const dz = t.z - eye.z
          if (dx * dx + dz * dz <= r2) n++
        }
      }
    }
    return n
  }

  /** the tree count last read by the budget, and the effective radius it chose */
  detectedTrees(): { count: number; radius: number } {
    return { count: this.detected, radius: this.radiusNow }
  }

  /** what is being drawn, for the probes */
  stats() {
    let seen = 0, all = 0, tris = 0, shadowTris = 0
    for (const v of this.variants) {
      TIERS.forEach(([leaf, wood], k) => { seen += v.draws[k].n; tris += (v.plant.woodPrefix[wood] + v.plant.leafPrefix[leaf]) / 3 * v.draws[k].n })
      BUCKETS.forEach((_, k) => { all += v.casts[1][k].n; shadowTris += (v.plant.castPrefix[k] + v.plant.leafPrefix[k]) / 3 * (v.casts[0][k].n + v.casts[1][k].n) })
    }
    return { seen, all, tris, shadowTris, quality: this.quality, horizon: this.horizon, cands: this.cands.length, variants: this.variants.length, region: this.region.name }
  }

  update(eye: THREE.Vector3, force = false, _fwd?: THREE.Vector3, _pitch = 0): boolean {
    if (!lodView.ready) { lodView.x = eye.x; lodView.y = eye.y; lodView.z = eye.z }
    // cards only, or lollipops: the shader hands every pixel to the card
    const none = T.TREE_DETAIL <= 0 || T.TREE_SIMPLE >= 0.5 || T.TREE_LOLLIPOP >= 0.5
    this.group.visible = !none
    const now = performance.now()
    if (force || now - this.countedAt > 450) {
      this.countedAt = now
      this.detected = this.countWithin(eye, Math.min(T.TREE_NEAR_RADIUS, 200))
      TREE_BUDGET.trees(this.detected, Infinity, T.TREE_NEAR_RADIUS)
    }
    /*
     * THE BUDGET MOVES THE HAND-OVER, SLOWLY. The knob, the detail level and the frame time become one
     * factor on every tree's pixels per metre, held to 6 % a second, so a wood that gets dense draws
     * its trees a little coarser over several seconds and no tree is seen to change.
     */
    // somewhere else altogether: there is nothing on the screen to be seen changing
    const jumped = eye.distanceTo(this.last) > 80
    const want = none ? 1e-4 : Math.min(1.5, Math.max(0.85, TREE_BUDGET.radius(T.TREE_NEAR_RADIUS) / 220))
    const dt = Math.min(0.1, (now - this.lastUpdate) / 1000)
    this.lastUpdate = now
    this.quality = none || jumped || this.quality < 0.01 || !this.cands.length ? want : Math.min(this.quality * (1 + 0.06 * dt), Math.max(this.quality * (1 - 0.06 * dt), want))
    if (this.hold !== null && !none) this.quality = this.hold
    lodView.quality = this.quality
    publishLod()
    plantUniforms.uPlantTime.value = now / 1000
    // a frame that hangs must not swallow a hand-over
    lodUniforms.uFadeNow.value += Math.min(0.05, dt)
    if (none) { this.release(); this.horizon = 0; this.last.set(Infinity, Infinity, Infinity); return false }
    const px = lodView.px * this.quality
    const reach = swapDistance(px)
    const looked = force || eye.distanceTo(this.last) > 8 || Math.abs(reach - this.radiusNow) > 6
    if (looked) this.look(eye, reach)
    this.fill(px)
    return looked
  }
  private lastUpdate = 0

  /** every tree back to its card, at once */
  private release() {
    for (const i of this.near) this.onHandOver?.(i, CARD, CARD)
    this.near.clear()
    this.known.clear()
    this.cands.length = 0
  }

  /** every tree that could own a mesh pixel before the next look */
  private look(eye: THREE.Vector3, reach: number) {
    this.last.copy(eye)
    this.radiusNow = reach
    this.horizon = reach
    const look = ++this.looks, known = this.known, chosen = this.chosen
    const R = reach + 16, px = lodView.px * this.quality
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4()
    const f = Math.fround
    for (let a = Math.floor((eye.x - R) / this.cell); a <= Math.floor((eye.x + R) / this.cell); a++) for (let b = Math.floor((eye.z - R) / this.cell); b <= Math.floor((eye.z + R) / this.cell); b++) {
      for (const i of this.grid.get(`${a},${b}`) ?? []) {
        const t = this.trees[i]
        if (!t || t.spare) continue
        const far = (t.x - eye.x) ** 2 + (t.z - eye.z) ** 2
        if (!(far <= R * R)) continue
        // some thousands of trees are in reach and a few change: one that stands where it stood is done
        const old = known.get(i)
        if (old && old.v === chosen[i] && old.top === t.h && old.m[12] === f(t.x) && old.m[13] === f(t.y) && old.m[14] === f(t.z)) { old.look = look; old.far = far; continue }
        const vi = this.variantFor(t, i), v = this.variants[vi]
        if (!v) continue
        const pose = this.poseOf(t, vi), k = t.h / v.plant.height
        m.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(up, pose.yaw), s.set(k * pose.wide, k, k * pose.wide))
        // one that was not here a moment ago (planted, or the eye jumped) has nothing to fade from
        const h = plantHash(t.x, t.z), ppm = px / (Math.max(0.5, Math.hypot(t.x - eye.x, t.y - eye.y, t.z - eye.z)) * (1 + (h * 2 - 1) * JITTER))
        const stamp = old ? old.stamp : ppm > SWAP ? MESH : CARD, cast = old ? old.cast : ppm * SHADOW_SWAP > SWAP ? MESH : CARD
        if (!old && stamp) this.onHandOver?.(i, stamp, cast)
        known.set(i, { i, h, stamp, cast, stand: this.standOf(t), v: vi, m: new Float32Array(m.elements), r: Math.max(t.h * 0.5, v.plant.radius * k * pose.wide) * 1.25 + 1, top: t.h, wide: v.plant.radius * k * pose.wide, look, far })
        this.near.add(i)
      }
    }
    this.cands.length = 0
    for (const [i, c] of known) {
      if (c.look === look) { this.cands.push(c); continue }
      known.delete(i)
      this.near.delete(i)
      this.onHandOver?.(i, CARD, CARD)
    }
    // nearest first: what stands behind a crown is then stopped by its depth
    this.cands.sort((a, b) => a.far - b.far)
  }
  private looks = 0

  /** this frame's draw lists: the trees in the picture, and the trees whose shadow a mesh still casts */
  private fill(px: number) {
    const now = lodUniforms.uFadeNow.value
    for (const v of this.variants) for (const d of [...v.draws, ...v.casts.flat()]) d.n = 0
    for (const k of this.cands) {
      const m = k.m, v = this.variants[k.v]
      const d = Math.max(0.5, Math.hypot(m[12] - lodView.x, m[13] - lodView.y, m[14] - lodView.z))
      const ppm = px / (d * (1 + (k.h * 2 - 1) * JITTER))
      const stamp = stepFade(k.stamp, ppm, now), cast = stepFade(k.cast, ppm * SHADOW_SWAP, now)
      if (stamp !== k.stamp || cast !== k.cast) { k.stamp = stamp; k.cast = cast; this.onHandOver?.(k.i, stamp, cast) }
      if ((stamp > 0 || now + stamp < FADE_S) && sphereSeen(m[12], m[13] + k.top * 0.5, m[14], k.r)) this.put(v.draws[tierFor(ppm)], m, stamp, k.stand)
      if (cast <= 0 && now + cast >= FADE_S) continue
      // the two thinnest share a draw: a call costs more than the cards collapsed in it
      const b = Math.min(BUCKETS.length - 2, bucketFor(shadowKeep(ppm)))
      for (let x = 0; x < 2; x++) if (boxSees(x, m[12], m[13], m[14], k.top, k.wide)) this.put(v.casts[x][b], m, cast, k.stand)
    }
    for (const v of this.variants) for (const list of [v.draws, ...v.casts]) for (const d of list) {
      d.wood.count = d.leaves.count = list === v.draws ? d.n : 0
      d.wood.visible = d.n > 0
      d.leaves.visible = d.n > 0 && showsCards(v.materials)
      if (!d.n) continue
      const a = d.wood.instanceMatrix
      a.clearUpdateRanges()
      a.addUpdateRange(0, d.n * 16)
      a.needsUpdate = true
      d.fade.clearUpdateRanges()
      d.fade.addUpdateRange(0, d.n * 2)
      d.fade.needsUpdate = true
    }
  }
  private put(d: Draw, m: Float32Array, stamp: number, stand: number) {
    if (d.n >= d.cap) {
      // a new attribute, not a bigger one: the renderer sizes its buffer once
      d.cap *= 2
      const a = new THREE.InstancedBufferAttribute(new Float32Array(d.cap * 16), 16)
      a.setUsage(THREE.DynamicDrawUsage)
      a.array.set(d.wood.instanceMatrix.array)
      d.wood.dispose(); d.leaves.dispose()
      d.wood.instanceMatrix = d.leaves.instanceMatrix = a
      const f = new THREE.InstancedBufferAttribute(new Float32Array(d.cap * 2), 2)
      f.setUsage(THREE.DynamicDrawUsage)
      f.array.set(d.fade.array)
      d.fade = f
      for (const x of [d.wood, d.leaves]) x.geometry.setAttribute('aFade', f)
    }
    d.fade.array[d.n * 2] = stamp
    d.fade.array[d.n * 2 + 1] = stand
    ;(d.wood.instanceMatrix.array as Float32Array).set(m, d.n++ * 16)
  }

  dispose() {
    for (const v of this.variants) { v.plant.wood.dispose(); v.plant.leaves.dispose() }
  }
}

/** the F6 shape knobs, over the species' own numbers */
function shaped(f: TreeForm): TreeForm {
  return { ...f, crown: f.crown * T.TREE_CROWN_SPREAD, limbs: Math.max(1, Math.round(f.limbs * T.TREE_BRANCH_COUNT)), gnarl: f.gnarl * T.TREE_GNARLINESS, trunk: f.trunk * T.TREE_TRUNK_RADIUS, cards: Math.round(f.cards * T.TREE_LEAF_COUNT) }
}

/**
 * How well a measured canopy height matches a species' measured height in this road band. Both are
 * lidar: "a 40 m stem in a redwood mix is a redwood and an 8 m one is a tanoak" is arithmetic over
 * two measurements. A species with no measured height scores 1 and is chosen on its weight alone.
 */
function heightAffinity(h: number, hm: number | null | undefined): number {
  if (!hm || hm <= 0) return 1
  const d = (h - hm) / Math.max(4, hm * 0.7)
  return Math.exp(-d * d)
}
