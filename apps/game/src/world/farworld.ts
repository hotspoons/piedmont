// THE FAR WORLD, main thread's side: what is wanted from the worker (far.worker.ts), what is drawn, and when the
// careful builders near the eye take over.
//
// Two layers, each wanted by distance along the way the eye is going (lod/travelcone.ts):
//
// - WOODS in three levels of tile (farwoods.ts), out to six kilometres. A tile is a card for each tree. It
//   goes out of the picture when the planter near the eye (props.ts) has every one of its cells, and comes
//   back when the eye has left it: the trees are the same ones, so neither can be seen.
// - HOUSES by the cell: the walls and roofs of buildings.ts without their doors, windows and signs, until the
//   finished cell stands.
//
// Nothing here takes more of a frame than the wrapping of a few buffers and their upload.
import * as THREE from 'three'
import type { Chooser } from '../flora/choose'
import type { PlantImpostors } from '../flora/impostor'
import { coneDistance, type TravelCone } from '../lod/travelcone'
import type { FarHousesJob, FarJob, FarRule, FarStart, FarWoodsJob } from './far.worker'
import { FAR_LEVELS, levelSize, reachOf, type WoodsTile } from './farwoods'
import { massMesh, type Recolour } from './buildings'
import type { SiteFacts } from './buildingsites'
import type { MassArrays, MassPool } from './massing'
import type { TreePoint } from './streettrees'
import type { WaterLine } from './water'
import { STATION_N } from './keepout'

/** the planter near the eye, as far as this file needs to know it */
export interface NearPlanter {
  /** where it plants round, site metres, and how far out its trees are drawn */
  centre: [number, number]
  radius: number
  /** the first cell of the box from `from` on that it has not decided, or -1: it has them all */
  undecided: (x0: number, y0: number, x1: number, y1: number, from: number) => number
}

export interface HouseCell { key: string; /** middle, world metres, and radius */ x: number; z: number; r: number; facts: () => SiteFacts[] | Promise<SiteFacts[]> }

interface Tile { l: number; x: number; y: number; mesh: THREE.Mesh | null; state: 'asked' | 'made'; /** it has been made: what it was stands while it is made again */ stood: boolean; stale: boolean; near: boolean; from: number }
interface House { cell: HouseCell; mesh: THREE.Mesh | null; recolour: Recolour | null; state: 'none' | 'asked' | 'made' | 'done'; failed: number }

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
/** how far the plain buildings reach, and how much further they are kept, metres */
export const HOUSES_M = 3200
const KEEP_M = 900

export class FarWorld {
  readonly group = new THREE.Group()
  readonly woodsGroup = new THREE.Group()
  readonly housesGroup = new THREE.Group()
  private readonly worker: Worker
  private readonly pending = new Map<number, (d: Record<string, unknown>) => void>()
  private seq = 0
  private readonly tiles = new Map<string, Tile>()
  private readonly houses = new Map<string, House>()
  private woods: { mats: THREE.Material[]; quad: THREE.PlaneGeometry; receive: boolean; cellM: number; reach: number } | null = null
  private pool: () => MassPool | null = () => null
  private material: (m: MassArrays) => Promise<THREE.Material> = () => Promise.reject(new Error('no walls yet'))
  private readonly mats = new Map<boolean, Promise<THREE.Material>>()
  private paint: [Parameters<Recolour>[0], Parameters<Recolour>[1]] | null = null
  private wants: { rank: number; go: () => void }[] = []
  private readonly eye: [number, number] = [0, 0]
  private readonly at = new THREE.Vector3(Infinity, 0, 0)
  private lookedAt = 0
  private rule = ''
  readonly stats = { woods: 0, houses: 0, woodsMs: 0, housesMs: 0, wrapMs: 0, wrapWorst: 0, cards: 0 }
  broken = false

  constructor(start: FarStart) {
    this.group.name = 'far-world'
    this.woodsGroup.name = 'far-woods'
    this.housesGroup.name = 'far-houses'
    this.group.add(this.woodsGroup, this.housesGroup)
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
  setRule(rule: FarRule['rule'], chooser: FarRule['chooser'], clear: FarRule['clear']): void {
    const key = JSON.stringify([rule, chooser.kinds, chooser.forced, clear])
    if (key === this.rule || !this.woods) return
    this.rule = key
    if (rule.cellM !== this.woods.cellM) { for (const t of this.tiles.values()) this.drop(t); this.tiles.clear() }
    this.woods.cellM = rule.cellM
    this.post({ kind: 'rule', rule, chooser, clear })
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
  /** car parks and streams arrived */
  addGround(lots: { ring: [number, number][] }[], water: WaterLine[]): void {
    if (!lots.length && !water.length) return
    for (const pts of [...lots.map((l) => l.ring), ...water.map((w) => w.pts)]) this.againOver(pts)
    this.post({ kind: 'keep', lots: lots.map(({ ring }) => ({ ring })), water })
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

  settle(cells: HouseCell[], pool: () => MassPool | null, material: (m: MassArrays) => Promise<THREE.Material>): void {
    this.pool = pool
    this.material = material
    for (const cell of cells) this.houses.set(cell.key, { cell, mesh: null, recolour: null, state: 'none', failed: 0 })
    this.at.x = Infinity
  }
  /** the finished cell stands: its plain one goes */
  houseDone(key: string): void {
    const h = this.houses.get(key)
    if (!h) return
    this.bare(h)
    // finished before its plain one was asked for: the woods still have to hear where its walls are
    if (h.state === 'none' && this.woods) void Promise.resolve(h.cell.facts()).then((list) => { this.againOver(list.flatMap((b) => b.ring)); this.post({ kind: 'keep', homes: list.map(({ ring }) => ({ ring })) }) }, () => {})
    h.state = 'done'
  }
  recolour(walls: Parameters<Recolour>[0], roofs: Parameters<Recolour>[1]): void {
    this.paint = walls || roofs ? [walls, roofs] : null
    for (const h of this.houses.values()) h.recolour?.(walls, roofs)
  }

  /** 0 nothing, 1 the simple form: is this point's class here? */
  woodsAt(x: number, y: number, ex: number, ey: number): number {
    if (!this.woods) return 0
    const d = Math.hypot(x - ex, y - ey), l = FAR_LEVELS.findIndex((v) => d < v.edge * this.woods!.reach * 0.84)
    if (l < 0) return 0
    const s = levelSize(FAR_LEVELS[l], this.woods.cellM), t = this.tiles.get(`${l}:${Math.floor(x / s)},${Math.floor(y / s)}`)
    return t?.stood && !t.near ? 1 : 0
  }
  houseAt(key: string): number { const h = this.houses.get(key); return h?.state === 'made' ? 1 : 0 }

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
    for (const h of this.houses.values()) {
      const dx = h.cell.x - ex, dy = -h.cell.z - ey, d = Math.hypot(dx, dy) - h.cell.r
      if (h.state === 'made' && d > HOUSES_M + KEEP_M) { this.bare(h); h.state = 'none' }
      if (h.state !== 'none' || h.failed > 2 || d > HOUSES_M) continue
      // a little before the woods round them, which keep clear of their walls
      wants.push({ rank: coneDistance(dx, dy, h.cell.r, c) - 300, go: () => { void this.askHouses(h) } })
    }
    this.wants = wants.sort((a, b) => b.rank - a.rank)
  }
  private ask(): void { while (this.pending.size < IN_FLIGHT && this.wants.length) this.wants.pop()!.go() }
  private send(m: FarWoodsJob | FarHousesJob, done: (d: Record<string, unknown>) => void): void { this.pending.set(m.id, done); this.post(m) }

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

  private async askHouses(h: House): Promise<void> {
    h.state = 'asked'
    // the cell's place in the queue is held while its footprints come
    const id = ++this.seq
    this.pending.set(id, () => {})
    let list: SiteFacts[]
    try { list = await h.cell.facts() } catch { list = [] }
    if (!list.length || (h.state as string) === 'done') { this.pending.delete(id); if ((h.state as string) !== 'done') h.state = 'made'; this.ask(); return }
    this.againOver(list.flatMap((b) => b.ring))
    this.send({ kind: 'houses', id, list, pool: this.pool() }, (d) => { void (async () => {
      const mass = d.mass as MassArrays | undefined
      if (!mass || h.state !== 'asked') { if (h.state === 'asked') { h.state = 'none'; h.failed++ } return }
      let mat: THREE.Material
      try {
        const layered = mass.lay.some((l) => l >= 0)
        let m = this.mats.get(layered)
        if (!m) this.mats.set(layered, (m = this.material(mass)))
        mat = await m
      } catch { h.state = 'none'; h.failed++; return }
      if ((h.state as string) === 'done') return
      const t0 = performance.now()
      if (mass.idx.length) {
        const m = massMesh(mass, mat)
        m.mesh.name = 'far-houses'
        m.mesh.receiveShadow = true
        m.mesh.matrixAutoUpdate = false
        h.mesh = m.mesh
        h.recolour = m.recolour
        if (this.paint) m.recolour(...this.paint)
        this.housesGroup.add(m.mesh)
      }
      h.state = 'made'
      this.stats.houses++
      this.stats.housesMs += d.ms as number
      this.wrapped(t0)
    })() })
  }
  private bare(h: House): void {
    if (h.mesh) { this.housesGroup.remove(h.mesh); h.mesh.geometry.dispose() }
    h.mesh = null
    h.recolour = null
  }
  readout() { return { ...this.stats, tiles: this.tiles.size, near: [...this.tiles.values()].filter((t) => t.near).length, houses: [...this.houses.values()].filter((h) => h.mesh).length, waiting: this.wants.length, inFlight: this.pending.size } }
}
