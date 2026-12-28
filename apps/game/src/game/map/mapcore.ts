// The map's worker's work: which cells are in sight, fetching and building them, the way to the waypoint, and
// a picture when something has moved. map.worker.ts runs it off the page's thread; where a browser cannot
// draw from a worker, gamemap.ts runs the same thing on the page.
import type { NetJunction } from '../traffic/network'
import { cellsCovering } from '../../world/vectorlevel'
import { buildCell, cellBox, type Cell, cutCells, type MapPart, type MapRoad, simplify, spineRoad, strip } from './mapcells'
import { type CellGL, MapGL } from './mapgl'
import { MapInk, type MapMark, type MapMe } from './mapink'
import { footprint, type MapView } from './mapview'
import { MapSea, type SeaManifest } from './mapsea'
import { Follow, landing, type Landing, RoadMap, type Route } from './route'

export interface MapIndex { size_m: number; dir: string; cells?: { x: number; y: number }[]; levels?: Record<string, { cell_m: number; tiles?: { x: number; y: number }[] }> }
export type ToMap =
  | { type: 'open'; ground: OffscreenCanvas | HTMLCanvasElement; ink: OffscreenCanvas | HTMLCanvasElement; /** the folder of the world's files, as a whole address */ base: string; font: string }
  | { type: 'frame'; view: MapView; dpr: number; full: boolean; me: MapMe | null }
  | { type: 'marks'; marks: MapMark[] }
  /** where to find a way to, over the roads; null: nowhere */
  | { type: 'goal'; at: { x: number; y: number } | null }
  /** where somebody would be put down who asked for this place */
  | { type: 'land'; at: { x: number; y: number }; id: number }
  /** the sea stands at another height */
  | { type: 'sea'; level: number }
  /** where nothing need be drawn: a hidden map */
  | { type: 'rest'; on: boolean }
export interface MapNav { /** metres left, by road and then across country */ left: number; turn: 'L' | 'R' | null; /** metres to that turn */ at: number; road: string }
export type FromMap =
  | { type: 'ready'; bbox: [number, number, number, number] }
  | { type: 'nav'; nav: MapNav | null }
  | { type: 'land'; id: number; road: Landing | null }
  | { type: 'stats'; cells: number; pending: number; draws: number; ms: number; level: string; triangles: number }
  /** the first picture at this size is there */
  | { type: 'drawn'; full: boolean }
  | { type: 'error'; message: string }

/** never more squares than this for one picture: past it, the next coarser level */
const MOST = 42
const KEEP = 90
const KEEP_SEA = 48
/** squares of road read to find a way; further than that the way is found as you come nearer */
const REACH_CELLS = 40

interface Held { gl: CellGL; used: number; triangles: number }
interface Roads { roads: MapRoad[]; junctions: NetJunction[] }

export class MapCore {
  private readonly post: (m: FromMap) => void
  private gl: MapGL | null = null
  private ink: MapInk | null = null
  private base = ''
  private vt: MapIndex | null = null
  private known: Map<string, Set<string>> = new Map()
  /** a map that came whole, cut up; and what every map has whatever its size: the main road */
  private whole: Map<string, MapPart> | null = null
  private held = new Map<string, Held>()
  private asked = new Set<string>()
  private empty = new Set<string>()
  private shown: string[] = []
  private frame: Extract<ToMap, { type: 'frame' }> | null = null
  private marks: MapMark[] = []
  private resting = false
  private dirty = false
  private queued = false
  private tick = 0
  private level = ''
  // the sea: tiles of the ground's heights, apart from the squares of the vectors
  private sea: MapSea | null = null
  private seaAt = 0
  private seaTide = 0
  private seaHeld = new Map<string, Held>()
  private seaAsked = new Set<string>()
  private seaNone = new Set<string>()
  private seaShown: string[] = []
  private ms = 0
  // the way
  private roads = new Map<string, Promise<Roads>>()
  private wholeRoads: Roads | null = null
  private network: { key: string; map: RoadMap } | null = null
  private goal: { x: number; y: number } | null = null
  private goalSeq = 0
  private follow: Follow | null = null
  private finding = false
  private foundFor: { x: number; y: number } | null = null
  private foundAt = 0
  private drawnAt = -Infinity
  private lost = 0
  private told = ''
  private size: boolean | null = null

  constructor(post: (m: FromMap) => void) { this.post = post }

  handle(m: ToMap): void {
    if (m.type === 'open') void this.open(m).catch((e) => this.post({ type: 'error', message: String((e as Error)?.message ?? e) }))
    else if (m.type === 'frame') { this.frame = m; this.wake() }
    else if (m.type === 'marks') { this.marks = m.marks; this.wake() }
    else if (m.type === 'sea') { if (m.level !== this.seaAt) { this.seaAt = m.level; this.seaTide++; for (const h of this.seaHeld.values()) this.gl?.remove(h.gl); this.seaHeld.clear(); this.seaAsked.clear(); this.seaNone.clear(); this.seaShown = []; this.wake() } }
    else if (m.type === 'land') void this.land(m)
    else if (m.type === 'rest') { this.resting = m.on; if (!m.on) this.wake() }
    else {
      const was = this.goal
      this.goal = m.at
      if (!m.at) { this.goalSeq++; this.setRoute(null); this.foundFor = null; this.tell() }
      // something that moves is looked for again when it has gone some way, and not every step
      else if (!was || !this.foundFor || Math.hypot(m.at.x - this.foundFor.x, m.at.y - this.foundFor.y) > 60) void this.find()
      this.wake()
    }
  }

  private async open(m: Extract<ToMap, { type: 'open' }>) {
    this.base = m.base
    this.gl = new MapGL(m.ground)
    this.ink = new MapInk(m.ink)
    const fonts = (globalThis as { fonts?: FontFaceSet }).fonts
    if (fonts && typeof FontFace !== 'undefined') void new FontFace('IBM Plex Sans', `url(${m.font})`, { weight: '100 700' }).load().then((f) => { fonts.add(f); this.wake() }, () => {})
    const r = await fetch(`${m.base}/manifest.json`, { cache: 'no-cache' })
    if (!r.ok) throw new Error(`the map's file: HTTP ${r.status}`)
    const doc = (await r.json()) as MapPart & SeaManifest & { bbox: [number, number, number, number]; vt?: MapIndex; spine?: Parameters<typeof spineRoad>[0]; intersections?: { list?: NetJunction[] } | null }
    const spine = spineRoad(doc.spine), size = doc.vt?.size_m || 1000
    const branches = [...(doc.branches ?? []), ...(spine ? [spine] : [])]
    if (doc.vt?.dir) {
      this.vt = { size_m: size, dir: doc.vt.dir, cells: doc.vt.cells, levels: doc.vt.levels }
      if (doc.vt.cells?.length) this.known.set(doc.vt.dir, new Set(doc.vt.cells.map((c) => `${c.x},${c.y}`)))
      for (const [z, l] of Object.entries(doc.vt.levels ?? {})) if (l.tiles?.length) this.known.set(`vt/${z}`, new Set(l.tiles.map((c) => `${c.x},${c.y}`)))
      this.whole = cutCells({ branches }, size)
    } else this.whole = cutCells({ ...doc, branches }, size)
    this.sea = new MapSea(doc, m.base)
    this.wholeRoads = { roads: branches, junctions: doc.intersections?.list ?? [] }
    this.post({ type: 'ready', bbox: doc.bbox })
    this.wake()
    if (this.goal) void this.find()
  }

  // ---- pictures ------------------------------------------------------------------------------

  private wake(): void {
    this.dirty = true
    if (this.queued) return
    this.queued = true
    const go = () => { this.queued = false; if (this.dirty) this.paint() }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go)
    else setTimeout(go, 16)
  }

  /** the finest level that covers the picture in a fair number of squares */
  private levelFor(box: [number, number, number, number]): { dir: string; cell: number } {
    const vt = this.vt
    if (!vt) return { dir: '', cell: 1000 }
    const across = (c: number) => (Math.floor(box[2] / c) - Math.floor(box[0] / c) + 1) * (Math.floor(box[3] / c) - Math.floor(box[1] / c) + 1)
    if (across(vt.size_m) <= MOST) return { dir: vt.dir, cell: vt.size_m }
    const levels = Object.entries(vt.levels ?? {}).map(([z, l]) => ({ dir: `vt/${z}`, cell: l.cell_m })).filter((l) => l.cell > 0).sort((a, b) => a.cell - b.cell)
    return levels.find((l) => across(l.cell) <= MOST) ?? levels[levels.length - 1] ?? { dir: vt.dir, cell: vt.size_m }
  }

  private paint(): void {
    const f = this.frame, gl = this.gl
    if (!f || !gl || !this.ink || this.resting || !this.whole) return
    this.dirty = false
    const t0 = performance.now()
    this.tick++
    const v = f.view, box = footprint(v), want: string[] = [], base: string[] = []
    const { dir, cell } = this.levelFor(box)
    this.level = dir || 'whole'
    for (const [k] of this.whole) base.push(`:${k}`)
    if (dir) {
      const known = this.known.get(dir)
      for (const c of cellsCovering(cell, ...box)) if (!known || known.has(`${c.x},${c.y}`)) want.push(`${dir}:${c.x},${c.y}`)
    }
    // the squares in sight, nearest first; a picture's worth of building at a time
    const near = (key: string) => { const [d, x, y] = this.parse(key); const s = this.sizeOf(d); return Math.hypot((x + 0.5) * s - v.x, (y + 0.5) * s - v.y) }
    const seen = (key: string) => { const h = this.held.get(key), [d, x, y] = this.parse(key), b = h?.gl.cell.reach ?? cellBox(this.sizeOf(d), x, y); return b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1] }
    let built = 0
    for (const key of base.filter((k) => !this.held.has(k) && seen(k)).sort((a, b) => near(a) - near(b))) {
      if (built++ && performance.now() - t0 > 12) { this.wake(); break }
      const [, x, y] = this.parse(key)
      this.put(key, buildCell(this.whole.get(`${x},${y}`)!, cellBox(this.sizeOf(''), x, y)))
    }
    for (const key of want.filter((k) => !this.held.has(k) && !this.asked.has(k) && !this.empty.has(k)).sort((a, b) => near(a) - near(b))) {
      if (this.asked.size >= 8) break
      void this.fetchCell(key)
    }
    const ready = want.every((k) => this.held.has(k) || this.empty.has(k))
    // until a new level is all here, the last one stays up under it
    const list = [...new Set([...(ready ? [] : this.shown), ...want])].filter((k) => this.held.has(k))
    if (ready) this.shown = want
    const cells = [...base.filter((k) => this.held.has(k) && seen(k)), ...list].map((k) => { const h = this.held.get(k)!; h.used = this.tick; return h.gl })
    this.guide(f)
    // last, so that it lies over the woods and lawns that reach into it, and under everything built
    cells.push(...this.seaCells(box, v))
    gl.draw(v, f.dpr, cells)
    const g = this.goal, end = this.follow?.route.pts.at(-1)
    const dash: [number, number, number, number] | null = !g ? null : this.follow && end ? (this.follow.route.short > 40 ? [end[0], end[1], g.x, g.y] : null) : f.me && this.finding ? [f.me.x, f.me.y, g.x, g.y] : null
    this.ink.draw({ view: v, me: f.me, marks: this.marks, cells: cells.map((c) => c.cell), full: f.full, dash }, f.dpr)
    if (this.size !== f.full) this.post({ type: 'drawn', full: (this.size = f.full) })
    this.ms = this.ms * 0.9 + (performance.now() - t0) * 0.1
    this.trim()
    if (this.tick % 30 === 1) { let n = 0; for (const c of cells) n += this.trianglesOf(c); this.post({ type: 'stats', cells: cells.length, pending: this.asked.size + this.seaAsked.size, draws: gl.draws, ms: +this.ms.toFixed(2), level: this.level, triangles: n }) }
  }
  private trianglesOf(c: CellGL): number { return [c.fills, c.blocks, c.under, c.roads, c.decks].reduce((a, b) => a + (b?.n ?? 0) / 3, 0) }

  private parse(key: string): [string, number, number] { const i = key.lastIndexOf(':'), [x, y] = key.slice(i + 1).split(',').map(Number); return [key.slice(0, i), x, y] }
  private sizeOf(dir: string): number { const vt = this.vt; return !dir || !vt || dir === vt.dir ? (vt?.size_m ?? 1000) : (vt.levels?.[dir.slice(3)]?.cell_m ?? vt.size_m) }

  private put(key: string, cell: Cell) {
    const triangles = (cell.fills.i.length + cell.blocks.i.length + cell.roads.i.length) / 3
    this.held.set(key, { gl: this.gl!.add(cell), used: this.tick, triangles })
  }
  private seaCells(box: [number, number, number, number], v: MapView): CellGL[] {
    if (!this.sea) return []
    const want = this.sea.want(box, v.scale, this.seaAt), have = (k: string) => this.seaHeld.has(k) || this.seaNone.has(k)
    for (const k of want) if (!have(k) && !this.seaAsked.has(k) && this.seaAsked.size < 3) void this.fetchSea(k)
    const ready = want.every(have), list = ready ? want : [...new Set([...this.seaShown, ...want])]
    if (ready) this.seaShown = want
    for (const k of list) { const h = this.seaHeld.get(k); if (h) h.used = this.tick }
    if (this.seaHeld.size > KEEP_SEA) for (const [k, h] of [...this.seaHeld].sort((a, b) => a[1].used - b[1].used).slice(0, this.seaHeld.size - KEEP_SEA)) if (h.used < this.tick) { this.gl!.remove(h.gl); this.seaHeld.delete(k) }
    return list.flatMap((k) => this.seaHeld.get(k)?.gl ?? [])
  }
  private async fetchSea(key: string) {
    const tide = this.seaTide
    this.seaAsked.add(key)
    try {
      const cell = await this.sea!.load(key, this.seaAt)
      if (tide !== this.seaTide) return
      if (cell.fills.i.length) { const triangles = cell.fills.i.length / 3; this.seaHeld.set(key, { gl: this.gl!.add(cell), used: this.tick, triangles }) } else this.seaNone.add(key)
    } catch (e) {
      if (tide === this.seaTide) this.seaNone.add(key)
      this.post({ type: 'error', message: `the sea here: ${String((e as Error)?.message ?? e)}` })
    } finally {
      if (tide === this.seaTide) this.seaAsked.delete(key)
      this.wake()
    }
  }
  private async fetchCell(key: string) {
    this.asked.add(key)
    const [dir, x, y] = this.parse(key)
    try {
      const r = await fetch(`${this.base}/${dir}/${x}_${y}.json`)
      const part = r.ok ? ((await r.json()) as MapPart) : null
      if (part) this.put(key, buildCell(part, cellBox(this.sizeOf(dir), x, y), dir !== this.vt?.dir))
      else this.empty.add(key)
    } catch { this.empty.add(key) } finally {
      this.asked.delete(key)
      this.wake()
    }
  }
  private trim() {
    if (!this.vt) return
    const tiles = [...this.held].filter(([k]) => k[0] !== ':')
    if (tiles.length <= KEEP) return
    for (const [k, h] of tiles.sort((a, b) => a[1].used - b[1].used).slice(0, tiles.length - KEEP)) if (h.used < this.tick) { this.gl!.remove(h.gl); this.held.delete(k) }
  }

  // ---- the way -------------------------------------------------------------------------------

  /** the roads between here and there: all of a small map; of a great one, the squares the way is likely to cross */
  private async roadsFor(a: { x: number; y: number }, b: { x: number; y: number }): Promise<{ key: string; list: Roads[] }> {
    const vt = this.vt, whole = this.wholeRoads!
    if (!vt) return { key: 'whole', list: [whole] }
    const S = vt.size_m, known = this.known.get(vt.dir), L = Math.hypot(b.x - a.x, b.y - a.y), cells = new Map<string, number>()
    for (let d = 0; d <= L + S; d += S * 0.5) {
      const t = L ? Math.min(1, d / L) : 0, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const k = `${Math.floor(x / S) + i},${Math.floor(y / S) + j}`
        if (cells.size < REACH_CELLS && !cells.has(k) && (!known || known.has(k))) cells.set(k, d)
      }
    }
    const keys = [...cells.keys()].sort()
    const list = await Promise.all(keys.map((k) => {
      let p = this.roads.get(k)
      if (!p) {
        const [x, y] = k.split(',')
        p = fetch(`${this.base}/${vt.dir}/${x}_${y}.json`).then(async (r) => {
          if (!r.ok) return { roads: [], junctions: [] }
          const t = (await r.json()) as MapPart & { intersections?: { list?: NetJunction[] } }
          return { roads: t.branches ?? [], junctions: t.intersections?.list ?? [] }
        }).catch(() => { this.roads.delete(k); return { roads: [], junctions: [] } })
        this.roads.set(k, p)
        while (this.roads.size > REACH_CELLS * 2) this.roads.delete(this.roads.keys().next().value!)
      }
      return p
    }))
    return { key: keys.join(' '), list: [whole, ...list] }
  }

  private async land(m: Extract<ToMap, { type: 'land' }>) {
    let road: Landing | null = null
    try { if (this.wholeRoads) road = landing((await this.roadsFor(m.at, m.at)).list.flatMap((r) => r.roads), m.at.x, m.at.y) } catch { /* then it is the place itself */ }
    this.post({ type: 'land', id: m.id, road })
  }

  private async find() {
    const goal = this.goal, me = this.frame?.me
    if (!goal || !me || !this.wholeRoads || this.finding) return
    const seq = this.goalSeq
    this.finding = true
    this.foundFor = { ...goal }
    this.foundAt = performance.now()
    let route: Route | null = null
    try {
      const { key, list } = await this.roadsFor(me, goal)
      if (this.network?.key !== key) {
        const roads = new Map<string, MapRoad>(), junctions = new Map<string, NetJunction>()
        for (const r of list) { for (const q of r.roads) if (q.coords?.length > 1) roads.set(q.id ?? `${q.coords[0]}`, q); for (const j of r.junctions) junctions.set(j.id, j) }
        this.network = { key, map: new RoadMap([...roads.values()], [...junctions.values()]) }
      }
      const at = this.frame?.me ?? me
      route = this.network.map.route({ x: at.x, y: at.y, heading: at.yaw }, goal)
    } catch (e) { this.post({ type: 'error', message: `no way found: ${String(e)}` }) }
    this.finding = false
    if (seq !== this.goalSeq) { if (this.goal) void this.find(); return }
    this.setRoute(route)
    this.wake()
  }

  private setRoute(r: Route | null) {
    this.follow = r ? new Follow(r) : null
    this.drawnAt = -Infinity
    this.lost = 0
    if (!r) this.gl?.setRoute(null)
  }

  /** follow the player along it, take what is behind them off the map, and look again when they have left it */
  private guide(f: NonNullable<MapCore['frame']>) {
    const now = performance.now(), me = f.me
    if (!this.goal || !me) return
    const w = this.follow
    if (!w) { if (!this.finding && now - this.foundAt > 5000) void this.find(); return }
    w.update(me.x, me.y)
    if (w.off > 45) this.lost ||= now
    else this.lost = 0
    // off the way for a while, or near the end of what could be found
    if (!this.finding && now - this.foundAt > 3000 && ((this.lost && now - this.lost > 1200) || (w.route.short > 400 && w.route.length - w.along < 2500 && now - this.foundAt > 20000))) void this.find()
    if (Math.abs(w.along - this.drawnAt) > 2) {
      this.drawnAt = w.along
      const rest = simplifyRoute(w.rest()), [ox, oy] = rest[0]
      this.gl!.setRoute(strip(rest, 2.6, 'route', ox, oy), ox, oy)
    }
    this.tell()
  }

  private tell() {
    const w = this.follow
    let nav: MapNav | null = null
    if (w && this.goal) { const t = w.next(); nav = { left: Math.round(w.route.length - w.along + (w.route.short > 40 ? w.route.short : 0)), turn: t?.turn ?? null, at: t ? Math.round(t.at - w.along) : 0, road: t?.road ?? '' } }
    const said = nav ? `${Math.round(nav.left / 10)}|${nav.turn}|${Math.round(nav.at / 5)}|${nav.road}` : ''
    if (said === this.told) return
    this.told = said
    this.post({ type: 'nav', nav })
  }
}

/** fewer points where the road is straight, but every change of height */
function simplifyRoute(pts: [number, number, number][]): [number, number, number][] {
  if (pts.length < 3) return pts
  const out: [number, number, number][] = []
  let from = 0
  for (let i = 1; i <= pts.length; i++) {
    const flat = i < pts.length && pts[i][2] === 0 && pts[from][2] === 0
    if (flat) continue
    out.push(...(simplify(pts.slice(from, i), 0.5) as [number, number, number][]))
    from = i
  }
  return out
}
