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
// NOTHING HERE SWITCHES A TREE. flora/lodmath.ts gives each tree a continuous share of leaf cards and
// a continuous share of pixels against its far card, both worked out in the shader. This class only
// has to put every tree that could own a pixel into a buffer that holds at least the cards it needs,
// so what it does cannot be seen, and it can run every frame.
import * as THREE from 'three'
import { BY_ID, forestForm, SPECIES, type Species } from '../flora/catalog'
import { MESH_SHADOW_BOX, type ImpostorSource } from '../flora/impostor'
import { leafSheet, type LeafSheet } from '../flora/leafatlas'
import { bucketFor, BUCKETS, JITTER, keepAt, lodView, meshShare, plantHash, publishLod, sphereSeen, swapDistance } from '../flora/lodmath'
import { draw, heaviest, idFor, regionFor, type Mix } from '../flora/mix'
import { rampFor, writeRow } from '../flora/palette'
import { plantMaterials, plantUniforms, type PlantMaterials } from '../flora/plantmaterial'
import { growPlant, type Plant, type TreeForm } from '../flora/treegen'
import { Budget } from './budget'
import type { Flora } from './flora'
import type { Season, SeasonLook } from '../visuals/season'
import * as T from '../tuning'
import { TREE_BUDGET } from './treebudget'

export interface TreeRecord {
  x: number // world X (east)
  z: number // world Z (south, = -north)
  y: number // ground
  h: number // canopy height, m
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
  /** one draw a bucket: wood and leaves, sharing one buffer of matrices */
  draws: { wood: THREE.InstancedMesh; leaves: THREE.InstancedMesh; seen: number; all: number; cap: number }[]
}

/** what an adjustment area's old leaf-kind words mean now */
const OVERRIDE: Record<string, string[]> = { oak: ['white-oak', 'red-oak'], ash: ['red-maple', 'sweetgum'], aspen: ['tulip-poplar', 'aspen'], pine: ['loblolly-pine', 'virginia-pine', 'spruce'] }
/** below this a hardwood species is a young tree, and half of them are understorey species instead */
const SMALL_H = 8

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
  private cands: { i: number; h: number; v: number; m: Float32Array; r: number; top: number }[] = []
  private quality = 1
  /** a probe holds the hand-over where it wants it; null = the budget decides */
  hold: number | null = null
  private season: Season = 'summer'
  private readonly sheetSize: number

  constructor(trees: TreeRecord[], lite: boolean, flora: Flora | null = null, at: { lat: number; lon: number } | null = null) {
    this.trees = trees
    this.flora = flora
    this.region = regionFor(at)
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
      const v: Variant = { id: w.id, species: s, habit: w.habit, row, plant, materials, draws: [] }
      for (let k = 0; k < BUCKETS.length; k++) v.draws.push(this.bucket(v, k, 24))
      this.variants.push(v)
      await b.tick()
    }
    this.colour()
    b.finish()
    return this
  }

  private bucket(v: Variant, k: number, cap: number): Variant['draws'][number] {
    const matrices = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16)
    matrices.setUsage(THREE.DynamicDrawUsage)
    const make = (src: THREE.BufferGeometry, count: number, mat: THREE.Material, depth: THREE.Material, tag: string) => {
      // the attributes are shared; only how much of the index is drawn differs
      const g = new THREE.BufferGeometry()
      for (const [name, a] of Object.entries(src.attributes)) g.setAttribute(name, a)
      g.setIndex(src.index)
      g.setDrawRange(0, count)
      const m = new THREE.InstancedMesh(g, mat, 0)
      m.instanceMatrix = matrices
      m.count = 0
      m.frustumCulled = false
      m.castShadow = m.receiveShadow = true
      m.customDepthMaterial = depth
      m.name = `near-tree:${v.id}:${v.habit}:${tag}${k}`
      this.group.add(m)
      return m
    }
    const d = { wood: make(v.plant.wood, v.plant.woodPrefix[k], v.materials.wood, v.materials.woodDepth, 'wood'), leaves: make(v.plant.leaves, v.plant.leafPrefix[k], v.materials.leaf, v.materials.leafDepth, 'leaf'), seen: 0, all: 0, cap }
    // the view draws the trees in it; the sun also sees the ones behind the eye, which stand after them
    const down = Math.min(BUCKETS.length - 1, k + 1)
    for (const [m, more, less] of [[d.wood, v.plant.woodPrefix[k], v.plant.woodPrefix[down]], [d.leaves, v.plant.leafPrefix[k], v.plant.leafPrefix[down]]] as const) {
      m.onBeforeShadow = (_r, _o, _c, cam) => { const o = cam as THREE.OrthographicCamera; m.count = o.right - o.left > MESH_SHADOW_BOX ? 0 : d.all; m.geometry.setDrawRange(0, less) }
      m.onAfterShadow = () => { m.count = d.seen; m.geometry.setDrawRange(0, more) }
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
    this.near.delete(i)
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

  /** The season: colours are a rewrite of the palette table, leaf fall is a share of the cards. */
  setSeason(look: SeasonLook, season?: Season): boolean {
    if (season) this.season = season
    for (const v of this.variants) {
      const d = v.species.evergreen ? 1 : (look.leaves[v.species.leaf]?.density ?? 1)
      v.materials.own.uPlantShare.value = Math.max(0.001, d)
      for (const b of v.draws) b.leaves.visible = d > 0.02
    }
    this.colour()
    return true
  }
  private colour() {
    for (const v of this.variants) writeRow(v.row, v.species.colours, rampFor(v.species.colours, this.season, v.species.evergreen))
  }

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
    if (t.species) id = draw((OVERRIDE[t.species] ?? []).map((k) => [k, 1] as [string, number]), u, has)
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
    const want = stand ? 'forest' : 'open'
    let at = this.variants.findIndex((v) => v.id === id && v.habit === want)
    if (at < 0) at = this.variants.findIndex((v) => v.id === id)
    return Math.max(0, at)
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
    for (const v of this.variants) v.draws.forEach((d, k) => {
      seen += d.seen; all += d.all
      const t = (v.plant.woodPrefix[k] + v.plant.leafPrefix[k]) / 3
      tris += t * d.seen; shadowTris += t * d.all
    })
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
    const want = none ? 1e-4 : Math.min(1.5, Math.max(0.65, TREE_BUDGET.radius(T.TREE_NEAR_RADIUS) / 220))
    const dt = Math.min(0.1, (now - this.lastUpdate) / 1000)
    this.lastUpdate = now
    this.quality = none || jumped || this.quality < 0.01 || !this.cands.length ? want : Math.min(this.quality * (1 + 0.06 * dt), Math.max(this.quality * (1 - 0.06 * dt), want))
    if (this.hold !== null && !none) this.quality = this.hold
    lodView.quality = this.quality
    publishLod()
    plantUniforms.uPlantTime.value = now / 1000
    if (none) { this.near.clear(); this.cands.length = 0; this.horizon = 0; this.last.set(Infinity, Infinity, Infinity); return false }
    const px = lodView.px * this.quality
    const reach = swapDistance(px)
    const looked = force || eye.distanceTo(this.last) > 8 || Math.abs(reach - this.radiusNow) > 6
    if (looked) this.look(eye, reach)
    this.fill(px)
    return looked
  }
  private lastUpdate = 0

  /** every tree that could own a mesh pixel before the next look */
  private look(eye: THREE.Vector3, reach: number) {
    this.last.copy(eye)
    this.radiusNow = reach
    this.horizon = reach
    this.cands.length = 0
    this.near.clear()
    const R = reach + 16
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4()
    for (let a = Math.floor((eye.x - R) / this.cell); a <= Math.floor((eye.x + R) / this.cell); a++) for (let b = Math.floor((eye.z - R) / this.cell); b <= Math.floor((eye.z + R) / this.cell); b++) {
      for (const i of this.grid.get(`${a},${b}`) ?? []) {
        const t = this.trees[i]
        if (!t || !Number.isFinite(t.x) || t.spare || (t.x - eye.x) ** 2 + (t.z - eye.z) ** 2 > R * R) continue
        const vi = this.variantFor(t, i), v = this.variants[vi]
        if (!v) continue
        const pose = this.poseOf(t, vi), k = t.h / v.plant.height
        m.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(up, pose.yaw), s.set(k * pose.wide, k, k * pose.wide))
        this.cands.push({ i, h: plantHash(t.x, t.z), v: vi, m: new Float32Array(m.elements), r: Math.max(t.h * 0.5, v.plant.radius * k * pose.wide) * 1.25 + 1, top: t.h })
        this.near.add(i)
      }
    }
  }

  /** this frame's draw lists: the trees in view first, then those only the sun can see */
  private fill(px: number) {
    const n = this.cands.length
    const slot = new Int8Array(n)
    const need = this.variants.map(() => BUCKETS.map(() => 0))
    for (const v of this.variants) for (const d of v.draws) { d.seen = 0; d.all = 0 }
    for (let c = 0; c < n; c++) {
      const k = this.cands[c], m = k.m
      const d = Math.max(0.5, Math.hypot(m[12] - lodView.x, m[13] - lodView.y, m[14] - lodView.z))
      const ppm = px / (d * (1 + (k.h * 2 - 1) * JITTER))
      if (meshShare(ppm) <= 0) { slot[c] = -1; continue }
      const b = bucketFor(keepAt(ppm))
      const seen = sphereSeen(m[12], m[13] + k.top * 0.5, m[14], k.r)
      // out of view and out of reach of the boxes meshes cast into
      if (!seen && d > 80) { slot[c] = -1; continue }
      slot[c] = seen ? b : b + 8
      need[k.v][b]++
      if (seen) this.variants[k.v].draws[b].seen++
    }
    this.variants.forEach((v, vi) => v.draws.forEach((d, b) => {
      if (need[vi][b] <= d.cap) return
      // a new attribute, not a bigger one: the renderer sizes its buffer once
      const cap = Math.ceil(need[vi][b] * 1.5)
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16)
      a.setUsage(THREE.DynamicDrawUsage)
      d.wood.dispose(); d.leaves.dispose()
      d.wood.instanceMatrix = d.leaves.instanceMatrix = a
      d.cap = cap
    }))
    const front = this.variants.map(() => BUCKETS.map(() => 0)), back = this.variants.map((v) => v.draws.map((d) => d.seen))
    for (let c = 0; c < n; c++) {
      const s = slot[c]
      if (s < 0) continue
      const k = this.cands[c], b = s & 7
      const at = s < 8 ? front[k.v][b]++ : back[k.v][b]++
      ;(this.variants[k.v].draws[b].wood.instanceMatrix.array as Float32Array).set(k.m, at * 16)
    }
    this.variants.forEach((v, vi) => v.draws.forEach((d, b) => {
      d.all = need[vi][b]
      d.wood.count = d.leaves.count = d.seen
      d.wood.visible = d.all > 0
      d.leaves.visible = d.all > 0 && v.materials.own.uPlantShare.value > 0.02
      if (!d.all) return
      const a = d.wood.instanceMatrix
      a.clearUpdateRanges()
      a.addUpdateRange(0, d.all * 16)
      a.needsUpdate = true
    }))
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
