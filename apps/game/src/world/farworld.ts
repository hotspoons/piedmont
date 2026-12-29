// THE FAR WORLD, main thread's side: what is wanted from the worker (far.worker.ts), what is drawn, and when the
// careful builders near the eye take over.
//
// Two layers, each wanted by distance along the way the eye is going (lod/travelcone.ts):
//
// - WOODS in three levels of tile (farwoods.ts), out to six kilometres. A tile is a card for each tree. It
//   goes out of the picture when the planter near the eye (props.ts) has every one of its cells, and comes
//   back when the eye has left it: the trees are the same ones, so neither can be seen.
// - CELLS: the walls and roofs of buildings.ts without their doors, windows and signs, until the finished cell
//   stands; and the roads as plain ribbons (farroads.ts), each stretch until its own is finished.
//
// Only what is near is walked, whatever the size of the world: a tile or a cell is found by its place, and what is
// left behind is let go here and in the worker.
//
// Nothing here takes more of a frame than the wrapping of a few buffers and their upload.
import { releaseGeometry } from '../visuals/release'
import * as THREE from 'three'
import type { Chooser } from '../flora/choose'
import type { PlantImpostors } from '../flora/impostor'
import { coneDistance, type TravelCone } from '../lod/travelcone'
import type { FarCellJob, FarJob, FarTown, FarRule, FarStart, FarWoodsJob } from './far.worker'
import { FAR_LEVELS, levelSize, reachOf, type WoodsTile } from './farwoods'
import { roadsMaterial } from './farroadmat'
import { unfinished, type Ribbon, type RoadLine } from './farroads'
import { massMesh, type Recolour } from './buildings'
import type { SiteFacts } from './buildingsites'
import type { MassArrays, MassPool } from './massing'
import type { TreePoint } from './streettrees'
import type { WaterArea, WaterLine } from './water'
import { STATION_N } from './keepout'

/** the planter near the eye, as far as this file needs to know it */
export interface NearPlanter {
  /** where it plants round, site metres, and how far out its trees are drawn */
  centre: [number, number]
  radius: number
  /** the first cell of the box from `from` on that it has not decided, or -1: it has them all */
  undecided: (x0: number, y0: number, x1: number, y1: number, from: number) => number
}

/** what the page itself knows of a cell; a streamed world's worker fetches the rest */
export interface CellFacts { list: SiteFacts[]; lines: RoadLine[] }
export interface Town {
  how: Omit<FarTown, 'kind'>
  /** the cells there are, by `x,y` */
  has: (key: string) => boolean
  facts: (key: string) => CellFacts
  pool: () => MassPool | null
  material: (m: MassArrays) => Promise<THREE.Material>
  /** is the finished road drawn between these two shares of its length? */
  finished: (id: string, f0: number, f1: number) => boolean
}

interface Tile { l: number; x: number; y: number; mesh: THREE.Mesh | null; state: 'asked' | 'made'; /** it has been made: what it was stands while it is made again */ stood: boolean; stale: boolean; near: boolean; from: number }
interface Cell { x: number; y: number; key: string; state: 'asked' | 'made'; mesh: THREE.Mesh | null; recolour: Recolour | null; roads: { mesh: THREE.Mesh; ribbon: Ribbon } | null; /** its houses are asked for again; and have come, if there are any */ asked?: boolean; plain?: boolean }

/** what the worker needs of the near trees' chooser: plain, and without the flora raster, which it is sent once */
export function plainChooser(near: { chooser: () => Chooser }): Chooser {
  const c = near.chooser(), t = c.table
  return { kinds: c.kinds, region: { forest: c.region.forest, street: c.region.street, small: c.region.small }, table: t && { mixes: t.mixes, developed: t.developed, siteMix: t.siteMix }, forced: c.forced }
}

/** jobs with the worker at once: enough that it never waits for a frame, few enough that a turn is felt */
const IN_FLIGHT = 4
/** a planter's block hides whole, by its middle: this much of its rim is not to be counted on, metres */
const RIM_M = 80
/** a wood the planter had and must do again is lent back as cards only from here on, metres */
const CARDS_FROM_M = 150
/** a cell that did not come is asked for this often, and then left */
const TRIES = 3
/** how far the plain buildings and roads reach, and how much further they are kept, metres */
export const HOUSES_M = 3200
const KEEP_M = 900
/** how far the ground cover mask goes, and a little, metres */
const MASK_M = 1400

export class FarWorld {
  readonly group = new THREE.Group()
  readonly woodsGroup = new THREE.Group()
  readonly housesGroup = new THREE.Group()
  readonly roadsGroup = new THREE.Group()
  private readonly worker: Worker
  private readonly pending = new Map<number, (d: Record<string, unknown>) => void>()
  private seq = 0
  private readonly tiles = new Map<string, Tile>()
  private town: Town | null = null
  /** the cells asked for or here */
  private readonly cells = new Map<string, Cell>()
  private readonly failed = new Map<string, number>()
  /** cells whose finished buildings stand */
  private readonly done = new Set<string>()
  private readonly roadCells = new Map<string, Set<Cell>>()
  private readonly dirty = new Set<Cell>()
  private roadMat: THREE.Material | null = null
  private woods: { mats: THREE.Material[]; quad: THREE.PlaneGeometry; receive: boolean; cellM: number; reach: number } | null = null
  private readonly mats = new Map<boolean, Promise<THREE.Material>>()
  private paint: [Parameters<Recolour>[0], Parameters<Recolour>[1]] | null = null
  private wants: { rank: number; go: () => void }[] = []
  private readonly eye: [number, number] = [0, 0]
  private readonly at = new THREE.Vector3(Infinity, 0, 0)
  private lookedAt = 0
  private rule = ''
  readonly stats = { woods: 0, houses: 0, roads: 0, woodsMs: 0, housesMs: 0, wrapMs: 0, wrapWorst: 0, cards: 0 }
  broken = false

  constructor(start: FarStart) {
    this.group.name = 'far-world'
    this.woodsGroup.name = 'far-woods'
    this.housesGroup.name = 'far-houses'
    this.roadsGroup.name = 'far-roads'
    this.roadsGroup.userData.turn = 0
    this.group.add(this.woodsGroup, this.housesGroup, this.roadsGroup)
    this.worker = new Worker(new URL('./far.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (ev: MessageEvent) => {
      const d = ev.data as { id: number }, done = this.pending.get(d.id)
      this.pending.delete(d.id)
      done?.(d as unknown as Record<string, unknown>)
      this.ask()
    }
    this.worker.onerror = (e) => { this.broken = true; console.warn('far world worker failed', e.message) }
    this.post(start)
  }
  private post(m: FarJob): void { this.worker.postMessage(m) }

  /** the far woods wear the near ones' photographs. `reach` shortens every level alike, for a small machine */
  plant(imp: PlantImpostors, reach: number): void {
    const edges = FAR_LEVELS.map((l) => l.edge * reach)
    this.woods = { mats: edges.map((e, k) => imp.farMaterial([k ? edges[k - 1] : 0, e])), quad: new THREE.PlaneGeometry(2, 2), receive: imp.mesh.receiveShadow, cellM: 6, reach }
    // one of each in the picture from the start, so that their program is made with the rest and not in a drive
    for (const m of this.woods.mats) this.woodsGroup.add(this.cards(m, { at: new Float32Array(4), inst: new Float32Array(4), n: 1, lo: 0, hi: 0 }, 0, 0, 1e6))
  }
  /** the planting knobs, or the kinds of tree, are these now: every tile that was made by others is made again */
  setRule(rule: FarRule['rule'], chooser: FarRule['chooser'], clear: FarRule['clear'], sea: FarRule['sea']): void {
    const key = JSON.stringify([rule, chooser.kinds, chooser.forced, clear, sea])
    if (key === this.rule || !this.woods) return
    this.rule = key
    if (rule.cellM !== this.woods.cellM) { for (const t of this.tiles.values()) this.drop(t); this.tiles.clear() }
    this.woods.cellM = rule.cellM
    this.post({ kind: 'rule', rule, chooser, clear, sea })
    for (const t of this.tiles.values()) t.stale = true
    this.at.x = Infinity
  }
  /** the finest tiles over this box (site metres) were made without knowing something: make them again. The coarser ones are too far off to tell */
  private again(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.woods) return
    const s = levelSize(FAR_LEVELS[0], this.woods.cellM)
    for (let y = Math.floor(y0 / s); y <= Math.floor(y1 / s); y++) for (let x = Math.floor(x0 / s); x <= Math.floor(x1 / s); x++) { const t = this.tiles.get(`0:${x},${y}`); if (t) t.stale = true }
  }
  /** roads were laid: their stations (keepout.ts), all of them again if `fresh` */
  addRoads(d: number[], fresh: boolean): void {
    if (!d.length) return
    const PAD = 20, marks = new Set<string>()
    if (this.tiles.size) for (let i = 0; i < d.length; i += STATION_N) {
      const k = `${Math.floor(d[i] / 64)},${Math.floor(-d[i + 1] / 64)}`
      if (marks.has(k)) continue
      marks.add(k)
      this.again(d[i] - 64 - PAD, -d[i + 1] - 64 - PAD, d[i] + 64 + PAD, -d[i + 1] + 64 + PAD)
    }
    const roads = Float32Array.from(d)
    this.worker.postMessage({ kind: 'keep', roads, fresh } satisfies FarJob, [roads.buffer])
  }
  /** car parks and water arrived */
  addGround(lots: { ring: [number, number][] }[], water: WaterLine[], areas: Pick<WaterArea, 'id' | 'ring'>[]): void {
    if (!lots.length && !water.length && !areas.length) return
    for (const pts of [...lots.map((l) => l.ring), ...water.map((w) => w.pts), ...areas.map((a) => a.ring)]) this.againOver(pts)
    this.post({ kind: 'keep', lots: lots.map(({ ring }) => ({ ring })), water, areas: areas.map(({ id, ring }) => ({ id, ring })) })
  }
  private againOver(pts: readonly (readonly number[])[]): void {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    if (x1 >= x0 && this.tiles.size) this.again(x0, y0, x1, y1)
  }
  /** the near planter forgot this box (site metres) and will ask it again: until then the trees here are ours, but not as cards at arm's length */
  reopened(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.woods) return
    const s = levelSize(FAR_LEVELS[0], this.woods.cellM)
    for (const t of this.tiles.values()) if (t.near && t.x * s <= x1 && (t.x + 1) * s >= x0 && t.y * s <= y1 && (t.y + 1) * s >= y0 && reachOf(t.x, t.y, s, ...this.eye)[0] > CARDS_FROM_M) { t.near = false; t.from = 0; if (t.mesh) t.mesh.visible = true }
  }
  /** surveyed street trees arrived, in this box (site metres) */
  addMapped(list: TreePoint[], box: [number, number, number, number] | null): void {
    if (!list.length) return
    this.post({ kind: 'mapped', list: list.map(({ kind, x, y, h_m, as, tags }) => ({ kind, x, y, h_m, as, tags })) })
    if (!box || !this.woods) return
    for (const t of this.tiles.values()) { const s = levelSize(FAR_LEVELS[t.l], this.woods.cellM); if (t.x * s <= box[2] && (t.x + 1) * s >= box[0] && t.y * s <= box[3] && (t.y + 1) * s >= box[1]) { t.stale = true; t.from = 0 } }
    this.at.x = Infinity
  }

  settle(town: Town): void {
    this.town = town
    this.roadMat = roadsMaterial(town.how.roads)
    this.post({ kind: 'town', ...town.how })
    this.at.x = Infinity
  }
  /** `buildings:x,y` is finished: its plain ones go */
  houseDone(unit: string): void {
    const key = unit.slice(unit.indexOf(':') + 1), c = this.cells.get(key)
    this.done.add(key)
    if (c) this.bare(c)
  }
  /**
   * Its finished buildings are to go: the plain ones are made again. False until they stand, or where none are due.
   * Asked every frame until it is true.
   */
  houseAgain(unit: string): boolean {
    const key = unit.slice(unit.indexOf(':') + 1), c = this.cells.get(key), t = this.town
    this.done.delete(key)
    if (this.broken || !t || !c || c.mesh || c.plain) return true
    if (c.state !== 'made') return false // it is on its way, houses and all
    if (c.asked) return false
    c.asked = true
    const { list } = t.facts(key)
    this.send({ kind: 'cell', id: ++this.seq, x: c.x, y: c.y, list, lines: [], pool: t.pool(), houses: true }, (d) => { void (async () => {
      const mass = d.mass as MassArrays | null, mat = await this.material(mass).catch(() => null)
      if (this.cells.get(key) === c && !this.done.has(key)) this.stand(c, mass, mat)
      c.asked = false
      c.plain = true
    })() })
    return false
  }
  /** a stretch of this road was finished, or taken away again; no id: any may have been */
  roadChanged(id?: string): void { for (const c of id === undefined ? this.cells.values() : this.roadCells.get(id) ?? []) if (c.roads) this.dirty.add(c) }
  private refreshRoads(c: Cell): void {
    if (!c.roads || !this.town) return
    const g = c.roads.mesh.geometry, n = unfinished(c.roads.ribbon, this.town.finished, g.index!.array as Uint32Array)
    g.index!.needsUpdate = true
    g.setDrawRange(0, n)
    c.roads.mesh.visible = n > 0
  }
  recolour(walls: Parameters<Recolour>[0], roofs: Parameters<Recolour>[1]): void {
    this.paint = walls || roofs ? [walls, roofs] : null
    for (const c of this.cells.values()) c.recolour?.(walls, roofs)
  }

  /** 0 nothing, 1 the simple form: is this point's class here? */
  woodsAt(x: number, y: number, ex: number, ey: number): number {
    if (!this.woods) return 0
    const d = Math.hypot(x - ex, y - ey), l = FAR_LEVELS.findIndex((v) => d < v.edge * this.woods!.reach * 0.84)
    if (l < 0) return 0
    const s = levelSize(FAR_LEVELS[l], this.woods.cellM), t = this.tiles.get(`${l}:${Math.floor(x / s)},${Math.floor(y / s)}`)
    return t?.stood && !t.near ? 1 : 0
  }
  houseAt(unit: string): number { return this.cells.get(unit.slice(unit.indexOf(':') + 1))?.state === 'made' ? 1 : 0 }
  /** do this point's roads stand, in their simple form at least? */
  roadAt(x: number, y: number): boolean {
    const s = this.town?.how.size
    if (!s) return false
    return this.cells.get(`${Math.floor(x / s)},${Math.floor(y / s)}`)?.state === 'made'
  }
  /** resolves when all within `m` metres of the eye stand, or after `ms` */
  // (a circle, as they are asked for: a corner of the square round it is never made, and was waited for to the end)
  async standing(m: number, ms: number): Promise<boolean> {
    const until = performance.now() + ms, [ex, ey] = this.eye
    const missing = () => {
      for (const [size, r, has] of [[this.town?.how.size ?? 0, Math.min(m, HOUSES_M), (x: number, y: number) => !this.town!.has(`${x},${y}`) || this.cells.get(`${x},${y}`)?.state === 'made' || (this.failed.get(`${x},${y}`) ?? 0) >= TRIES], [this.woods ? levelSize(FAR_LEVELS[0], this.woods.cellM) : 0, Math.min(m, FAR_LEVELS[0].edge * (this.woods?.reach ?? 1)), (x: number, y: number) => !!this.tiles.get(`0:${x},${y}`)?.stood]] as const) {
        if (!size) continue
        for (let y = Math.floor((ey - m) / size); y <= Math.floor((ey + m) / size); y++) for (let x = Math.floor((ex - m) / size); x <= Math.floor((ex + m) / size); x++) if (reachOf(x, y, size, ex, ey)[0] <= r && !has(x, y)) return true
      }
      return false
    }
    while (!this.broken && missing()) { if (performance.now() > until) return false; await new Promise((r) => setTimeout(r, 30)) }
    return true
  }

  /** once a frame. Looks round four times a second; hands over one tile a frame */
  update(eye: THREE.Vector3, cone: TravelCone, near: NearPlanter | null): void {
    if (this.broken) return
    const now = performance.now(), ex = eye.x, ey = -eye.z
    this.eye[0] = ex
    this.eye[1] = ey
    if (now - this.lookedAt > 250 || Math.hypot(eye.x - this.at.x, eye.z - this.at.z) > 60) {
      this.lookedAt = now
      this.at.copy(eye)
      this.look(ex, ey, cone)
      this.ask()
    }
    if (this.dirty.size) for (const c of this.dirty) { this.dirty.delete(c); this.refreshRoads(c); break }
    if (near && this.woods) this.handOver(near)
  }

  private look(ex: number, ey: number, cone: TravelCone): void {
    // site metres here: the cone's axis is the world's, whose z is south
    const c = { ...cone, dirZ: -cone.dirZ }, wants: { rank: number; go: () => void }[] = []
    const w = this.woods
    if (w && this.rule) FAR_LEVELS.forEach((L, l) => {
      const s = levelSize(L, w.cellM), edge = L.edge * w.reach, inner = l ? FAR_LEVELS[l - 1].edge * w.reach * 0.84 : 0, r = Math.ceil(edge / s)
      const cx = Math.floor(ex / s), cy = Math.floor(ey / s)
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        const [near, far] = reachOf(x, y, s, ex, ey), key = `${l}:${x},${y}`, t = this.tiles.get(key)
        if (t?.mesh) t.mesh.visible = !t.near && near < edge && far > inner
        // made before it is due: a level's rim is where the next one ends
        if (near > edge + s * 0.5 || far < inner || (t && (t.state === 'asked' || !t.stale))) continue
        wants.push({ rank: coneDistance((x + 0.5) * s - ex, (y + 0.5) * s - ey, s * 0.71, c) / L.stride, go: () => this.askWoods(key, l, x, y) })
      }
    })
    if (w) for (const [key, t] of this.tiles) {
      const L = FAR_LEVELS[t.l], s = levelSize(L, w.cellM)
      if (t.state === 'made' && reachOf(t.x, t.y, s, ex, ey)[0] > L.edge * w.reach + s * 1.5) { this.drop(t); this.tiles.delete(key) }
    }
    const t = this.town
    if (t) {
      const s = t.how.size, r = Math.ceil(HOUSES_M / s), cx = Math.floor(ex / s), cy = Math.floor(ey / s)
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        const key = `${x},${y}`
        if (this.cells.has(key) || !t.has(key) || reachOf(x, y, s, ex, ey)[0] > HOUSES_M || (this.failed.get(key) ?? 0) >= TRIES) continue
        // a little before the woods round them, which keep clear of their walls and roads
        wants.push({ rank: coneDistance((x + 0.5) * s - ex, (y + 0.5) * s - ey, s * 0.71, c) - 300, go: () => { void this.askCell(key, x, y) } })
      }
      const gone: string[] = []
      for (const q of this.cells.values()) if (q.state === 'made' && reachOf(q.x, q.y, s, ex, ey)[0] > HOUSES_M + KEEP_M) { this.letGo(q); gone.push(q.key) }
      if (gone.length && t.how.vt) this.post({ kind: 'forget', keys: gone })
    }
    this.wants = wants.sort((a, b) => b.rank - a.rank)
  }
  private ask(): void { while (this.pending.size < IN_FLIGHT && this.wants.length) this.wants.pop()!.go() }
  private send(m: FarWoodsJob | FarCellJob, done: (d: Record<string, unknown>) => void): void { this.pending.set(m.id, done); this.post(m) }

  private askWoods(key: string, l: number, x: number, y: number): void {
    let t = this.tiles.get(key)
    if (!t) this.tiles.set(key, (t = { l, x, y, mesh: null, state: 'asked', stood: false, stale: false, near: false, from: 0 }))
    t.state = 'asked'
    t.stale = false
    const tile = t, mat = this.woods!.mats[l]
    this.send({ kind: 'woods', id: ++this.seq, level: l, x, y }, (d) => {
      tile.state = 'made'
      if (d.error || this.tiles.get(key) !== tile) { if (d.error) this.tiles.delete(key); return }
      const t0 = performance.now(), made = d as unknown as WoodsTile & { ms: number }
      tile.stood = true
      this.drop(tile)
      if (made.n) {
        const s = levelSize(FAR_LEVELS[l], this.woods!.cellM)
        tile.mesh = this.cards(mat, made, (x + 0.5) * s, (y + 0.5) * s, s * 0.71)
        tile.mesh.visible = !tile.near
        this.woodsGroup.add(tile.mesh)
      }
      this.stats.woods++
      this.stats.woodsMs += made.ms
      this.wrapped(t0)
    })
  }
  private wrapped(t0: number): void { const ms = performance.now() - t0; this.stats.wrapMs += ms; this.stats.wrapWorst = Math.max(this.stats.wrapWorst, ms) }

  private cards(mat: THREE.Material, t: WoodsTile, x: number, y: number, r: number): THREE.Mesh {
    const w = this.woods!, geo = new THREE.InstancedBufferGeometry()
    // its own four corners: a geometry let go takes its buffers with it, and shared ones would leave every other tile pointing at nothing
    geo.setIndex(w.quad.index!.clone())
    for (const n of ['position', 'normal', 'uv']) geo.setAttribute(n, w.quad.getAttribute(n).clone())
    geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(t.at, 4))
    geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(t.inst, 4))
    geo.instanceCount = t.n
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, (t.lo + t.hi) / 2, -y), r + (t.hi - t.lo) / 2 + 20)
    releaseGeometry(geo)
    const m = new THREE.Mesh(geo, mat)
    m.name = 'far-woods'
    m.receiveShadow = w.receive
    m.castShadow = m.userData.casts = false
    m.renderOrder = 4
    m.matrixAutoUpdate = false
    this.stats.cards += t.n
    return m
  }
  private drop(t: Tile): void {
    if (!t.mesh) return
    this.stats.cards -= (t.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount
    this.woodsGroup.remove(t.mesh)
    t.mesh.geometry.dispose()
    t.mesh = null
  }

  private turn = 0
  private handOver(p: NearPlanter): void {
    const w = this.woods!, s = levelSize(FAR_LEVELS[0], w.cellM), r = Math.ceil(p.radius / s), cx = Math.floor(p.centre[0] / s), cy = Math.floor(p.centre[1] / s)
    let asked = 0
    // back at once, before the planter lets go; over to it one a frame
    for (const t of this.tiles.values()) if (t.near && reachOf(t.x, t.y, s, p.centre[0], p.centre[1])[1] > p.radius - RIM_M) { t.near = false; t.from = 0; if (t.mesh) t.mesh.visible = true }
    const side = 2 * r + 1, n = side * side
    for (let k = 0; k < n && asked < 1; k++) {
      this.turn = (this.turn + 1) % n
      const x = cx - r + (this.turn % side), y = cy - r + Math.floor(this.turn / side), t = this.tiles.get(`0:${x},${y}`)
      if (!t || t.near || t.state !== 'made' || t.stale || reachOf(x, y, s, p.centre[0], p.centre[1])[1] > p.radius - RIM_M - 10) continue
      asked++
      t.from = p.undecided(x * s, y * s, (x + 1) * s, (y + 1) * s, t.from)
      if (t.from >= 0) continue
      t.from = 0
      t.near = true
      if (t.mesh) t.mesh.visible = false
    }
  }

  private async askCell(key: string, x: number, y: number): Promise<void> {
    const t = this.town!, s = t.how.size, q: Cell = { x, y, key, state: 'asked', mesh: null, recolour: null, roads: null }
    this.cells.set(key, q)
    const { list, lines } = t.facts(key)
    // woods made before these houses and roads were known are made again
    this.again(x * s, y * s, (x + 1) * s - 1, (y + 1) * s - 1)
    this.send({ kind: 'cell', id: ++this.seq, x, y, list, lines, pool: t.pool(), houses: !this.done.has(key) }, (d) => { void (async () => {
      const mass = d.mass as MassArrays | null, ribbon = d.roads as Ribbon | undefined
      const lost = () => { this.failed.set(key, (this.failed.get(key) ?? 0) + 1); this.letGo(q) }
      if (!ribbon) { lost(); return }
      let mat: THREE.Material | null = null
      try { mat = await this.material(mass) } catch { lost(); return }
      const t0 = performance.now()
      if (!this.done.has(key)) this.stand(q, mass, mat)
      if (ribbon.runs.length) {
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.BufferAttribute(ribbon.pos, 3))
        g.setAttribute('aRoad', new THREE.BufferAttribute(ribbon.road, 4))
        g.setIndex(new THREE.BufferAttribute(new Uint32Array(ribbon.idx.length), 1))
        g.computeBoundingSphere()
        const mesh = new THREE.Mesh(g, this.roadMat!)
        mesh.name = 'far-roads'
        mesh.receiveShadow = true
        mesh.matrixAutoUpdate = false
        q.roads = { mesh, ribbon }
        for (const r of ribbon.runs) { const had = this.roadCells.get(r.id); if (had) had.add(q); else this.roadCells.set(r.id, new Set([q])) }
        this.refreshRoads(q)
        this.roadsGroup.add(mesh)
        // the ground makes way for it (visuals/roadcover.ts): at once if it came late, else as the eye comes on
        if (reachOf(x, y, s, ...this.eye)[0] < MASK_M) this.roadsGroup.userData.turn++
        this.stats.roads += ribbon.idx.length / 6
      }
      q.state = 'made'
      this.stats.houses++
      this.stats.housesMs += d.ms as number
      this.wrapped(t0)
    })() })
  }
  private async material(mass: MassArrays | null): Promise<THREE.Material | null> {
    if (!mass?.idx.length) return null
    const layered = mass.lay.some((l) => l >= 0)
    let m = this.mats.get(layered)
    if (!m) this.mats.set(layered, (m = this.town!.material(mass)))
    return m
  }
  /** its plain houses */
  private stand(q: Cell, mass: MassArrays | null, mat: THREE.Material | null): void {
    if (!mass || !mat || q.mesh) return
    const m = massMesh(mass, mat)
    m.mesh.name = 'far-houses'
    releaseGeometry(m.mesh.geometry, ['color', 'layer'])
    m.mesh.receiveShadow = true
    m.mesh.matrixAutoUpdate = false
    q.mesh = m.mesh
    q.recolour = m.recolour
    if (this.paint) m.recolour(...this.paint)
    this.housesGroup.add(m.mesh)
  }
  private letGo(q: Cell): void {
    this.bare(q)
    if (q.roads) {
      this.roadsGroup.remove(q.roads.mesh)
      q.roads.mesh.geometry.dispose()
      for (const r of q.roads.ribbon.runs) { const had = this.roadCells.get(r.id); had?.delete(q); if (!had?.size) this.roadCells.delete(r.id) }
      this.stats.roads -= q.roads.ribbon.idx.length / 6
      q.roads = null
    }
    this.dirty.delete(q)
    this.cells.delete(q.key)
  }
  private bare(q: Cell): void {
    if (q.mesh) { this.housesGroup.remove(q.mesh); q.mesh.geometry.dispose() }
    q.mesh = null
    q.recolour = null
    q.plain = false
  }
  readout() { return { ...this.stats, tiles: this.tiles.size, near: [...this.tiles.values()].filter((t) => t.near).length, cells: this.cells.size, waiting: this.wants.length, inFlight: this.pending.size } }
}
