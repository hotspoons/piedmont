// The fine ground along the streams, on screen: world/streammesh.ts makes the arrays, this hangs them in the terrain
// tiles and takes the coarse cells they stand for out of those tiles, in the same frame, so there is never a hole and
// never two grounds. All that knows three.js about it is here.
import * as THREE from 'three'
import type { Lattice, RimWall } from '../lod/sheetcover'
import type { StreamBeds } from '../world/streambed'
import { BLOCK, marking, mixedHeight, patching, type Marks } from '../world/streammesh'
import { rocking, type RockPlace } from '../world/streamrocks'

/** a terrain tile of the finest level, as PyramidStream holds it */
export interface Leaf { key: string; mesh: THREE.Mesh; geo: THREE.BufferGeometry; lattice: Lattice; wall: RimWall }

interface Block { mesh: THREE.Mesh; fine: number; sum: number; cells: number[]; rocks: RockPlace[]; bc: number; br: number; /** each side's wall, `n` long, then its lap: one of the two is drawn, by whether there is a fine block next door */ walls: { from: number; idx: Uint32Array; n: number; open: boolean | null }[] }
interface Job { what: string; /** the job is dropped with it */ tile: Tile | null; go: Generator<void, void> }
interface Tile { leaf: Leaf; marks: Marks | null; version: number; /** how many streams there were when it was marked */ known: number; box: Box; blocks: Map<string, Block>; whole: Uint32Array }
type Box = [number, number, number, number]

export interface StreamGroundOpts {
  beds: StreamBeds
  leaves: () => Iterable<Leaf>
  /** the true ground, world x, z */
  ground: (x: number, z: number) => number
  /** is this far enough from any pavement for a rock? */
  open: (x: number, z: number) => boolean
  /** m: the fine ground this far out, half as fine to the second */
  reach: () => [number, number]
  /** rocks per block near the eye, as a share of what the stream has */
  rocky: () => number
  onRocks: (places: RockPlace[]) => Generator<void, void>
  /** the drawn ground changed in this box, world x0, z0, x1, z1 */
  onGround: (x0: number, z0: number, x1: number, z1: number) => void
  /** ms a frame; `urgent` while ground is missing where somebody could be standing in it */
  budget: (urgent: boolean) => number
}

/** m from a tile's edge within which a stream changes it (streammesh.ts TRUE_M) */
const APART = 32
function boxOf(g: Lattice): Box {
  const out: Box = [Infinity, Infinity, -Infinity, -Infinity], last = (g.rows - 1) * g.cols
  for (const k of [0, g.cols - 1, last, last + g.cols - 1]) { const x = g.pos[k * 3], z = g.pos[k * 3 + 2]; out[0] = Math.min(out[0], x); out[1] = Math.min(out[1], z); out[2] = Math.max(out[2], x); out[3] = Math.max(out[3], z) }
  return out
}

export class StreamGround {
  private readonly o: StreamGroundOpts
  private readonly tiles = new Map<string, Tile>()
  /** what it has cost, for a probe */
  readonly stats = { built: 0, ms: 0, worst: 0, frames: 0, /** frames in which it took over 4 ms */ over: 0, /** the longest it went without giving way, by what it did */ steps: {} as Record<string, number>, tris: 0, verts: 0, bytes: 0, blocks: 0 }

  private settled = false
  private job: Job | null = null
  private seen = -1
  private rocksDue = false
  private urgent = true
  private rocksAt = -Infinity
  private lastX = Infinity
  private lastZ = Infinity

  constructor(o: StreamGroundOpts) { this.o = o }

  /** the height drawn at u, v of a tile, where that is not its lattice's */
  drawn = (tile: string, u: number, v: number, coarse: number, x: number, z: number): number => {
    const t = this.tiles.get(tile)
    if (!t?.blocks.size || !t.marks) return coarse
    const c = Math.floor((u * (t.leaf.lattice.cols - 1)) / BLOCK), r = Math.floor((v * (t.leaf.lattice.rows - 1)) / BLOCK)
    return t.blocks.has(`${c},${r}`) ? mixedHeight(t.leaf.lattice, t.marks, u, v, coarse, () => this.o.ground(x, z)) : coarse
  }

  /**
   * Once a frame, after the tiles. The work is one job after another, nearest first, each of which gives way within a
   * fraction of a millisecond and goes on the next frame; a block is hung and its coarse cells go in one step at its
   * end. True when the drawn ground changed.
   */
  tick(eye: { x: number; z: number }): boolean {
    const t0 = performance.now(), limit = this.o.budget(this.urgent)
    const live = new Set<string>()
    let changed = false
    for (const leaf of this.o.leaves()) {
      live.add(leaf.key)
      const t = this.tiles.get(leaf.key)
      if (t && t.leaf.mesh === leaf.mesh) continue
      if (t) { this.forget(t); changed = true }
      this.tiles.set(leaf.key, { leaf, marks: null, version: -1, known: 0, box: boxOf(leaf.lattice), blocks: new Map(), whole: (leaf.geo.getIndex()!.array as Uint32Array).slice() })
      this.settled = false
    }
    for (const [k, t] of this.tiles) if (!live.has(k)) { this.tiles.delete(k); this.forget(t); changed = true }
    if (changed) { this.rocksDue = true; this.settled = false }
    if (this.seen !== this.o.beds.version) { this.seen = this.o.beds.version; this.settled = false }
    if (Math.hypot(eye.x - this.lastX, eye.z - this.lastZ) >= 4) { this.lastX = eye.x; this.lastZ = eye.z; this.settled = false }
    if (this.settled && !this.job) return changed

    const built = this.stats.built
    let step = performance.now()
    do {
      this.job ??= this.next(eye)
      if (!this.job) { this.settled = true; break }
      const job = this.job
      if (job.go.next().done) this.job = null
      const now = performance.now()
      if (now - step > (this.stats.steps[job.what] ?? 0)) this.stats.steps[job.what] = +(now - step).toFixed(2)
      step = now
    } while (step - t0 < limit)
    const ms = performance.now() - t0
    this.stats.ms += ms
    this.stats.frames++
    if (ms > 4) this.stats.over++
    this.stats.worst = Math.max(this.stats.worst, ms)
    return changed || this.stats.built !== built
  }

  /** what is most wanted now */
  private next(eye: { x: number; z: number }): Job | null {
    const now = performance.now(), [near, far] = this.o.reach()
    // while blocks are coming the rocks are laid out every half second and not after each
    if (this.rocksDue && now - this.rocksAt > 500) { this.rocksAt = now; this.rocksDue = false; return { what: 'rocks', tile: null, go: this.tellRocks() } }
    // streams come cell by cell: only a tile that a new one reaches is looked at again, and what is nearest goes first
    let due: Tile | null = null, dueAt = Infinity
    for (const t of this.tiles.values()) {
      if (t.version === this.o.beds.version) continue
      if (t.marks && !this.o.beds.beds.slice(t.known).some((b) => b.box[0] < t.box[2] + APART && b.box[2] > t.box[0] - APART && b.box[1] < t.box[3] + APART && b.box[3] > t.box[1] - APART)) { t.version = this.o.beds.version; t.known = this.o.beds.beds.length; continue }
      const d = Math.hypot(Math.max(t.box[0] - eye.x, 0, eye.x - t.box[2]), Math.max(t.box[1] - eye.z, 0, eye.z - t.box[3]))
      if (d < dueAt) { dueAt = d; due = t }
    }
    let best: { t: Tile; k: string; bc: number; br: number; fine: number; d: number; sum: number } | null = null
    for (const t of this.tiles.values()) for (const b of t.marks?.blocks ?? []) {
      const k = `${b.bc},${b.br}`, had = t.blocks.get(k), d = Math.hypot(b.x - eye.x, b.z - eye.z)
      // a little further before it goes than when it came
      if (d > far + (had ? 60 : 0)) { if (had) { this.drop(t, k); this.rocksDue = true } continue }
      const fine = d < near + (had?.fine === 8 ? 40 : 0) ? 8 : 4
      if (had && had.fine === fine && had.sum === b.sum) continue
      if (!best || d < best.d) best = { t, k, bc: b.bc, br: b.br, fine, d, sum: b.sum }
    }
    this.urgent = Math.min(best?.d ?? Infinity, dueAt) < 90
    if (due && dueAt <= (best?.d ?? Infinity)) return { what: 'mark', tile: due, go: this.mark(due) }
    if (best) return { what: 'block', tile: best.t, go: this.make(best.t, best.k, best.bc, best.br, best.fine, best.sum) }
    if (this.rocksDue) { this.rocksAt = now; this.rocksDue = false; return { what: 'rocks', tile: null, go: this.tellRocks() } }
    return null
  }

  private *mark(t: Tile): Generator<void, void> {
    const version = this.o.beds.version, known = this.o.beds.beds.length, marks = yield* marking(t.leaf.lattice, this.o.beds)
    t.marks = marks
    t.version = version
    t.known = known
    // a stream that is gone takes its ground with it
    const has = new Set(marks.blocks.map((b) => `${b.bc},${b.br}`))
    for (const k of [...t.blocks.keys()]) if (!has.has(k)) this.drop(t, k)
  }

  private *make(t: Tile, k: string, bc: number, br: number, fine: number, sum: number): Generator<void, void> {
    const p = yield* patching(t.leaf.lattice, t.marks!, bc, br, this.o.beds, this.o.ground, fine)
    const rocks = fine === 8 && this.o.rocky() > 0 ? yield* rocking(this.o.beds, p, this.o.ground, this.o.open, this.o.rocky()) : []
    yield
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(p.pos, 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(p.norm, 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2))
    // the terrain shader reads a tile's `aSheet` as what the stream makes of the ground (scene.ts terrainMaterial)
    geo.setAttribute('aSheet', new THREE.BufferAttribute(p.bed, 2))
    geo.setIndex(new THREE.BufferAttribute(p.idx, 1))
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    const mesh = new THREE.Mesh(geo, t.leaf.mesh.material)
    mesh.name = `stream:${t.leaf.key}:${k}`
    mesh.renderOrder = t.leaf.mesh.renderOrder
    mesh.receiveShadow = t.leaf.mesh.receiveShadow
    mesh.castShadow = t.leaf.mesh.castShadow
    yield
    // from here to the next yield is one frame: never a hole, never two grounds
    if (this.job) this.job.what = 'hang'
    this.drop(t, k, p.cells)
    t.leaf.mesh.add(mesh)
    t.blocks.set(k, { mesh, fine, sum, cells: p.cells, rocks, bc, br, walls: p.sides.map(([from, n, lap]) => ({ from, idx: p.idx.slice(from, from + n + lap), n, open: null })) })
    this.cut(t, p.cells, true)
    this.around(t, bc, br)
    this.count(geo, 1)
    this.stats.built++
    this.rocksDue = true
    yield
    if (this.job) this.job.what = 'tell'
    const box = geo.boundingBox!
    this.o.onGround(box.min.x, box.min.z, box.max.x, box.max.z)
  }

  /** the block over a side of this one, in its own tile or the next: its tile, column, row and the side that faces back */
  private beside(t: Tile, bc: number, br: number, side: number): [Tile, number, number] | null {
    const { cols, rows } = t.leaf.lattice, nc = Math.ceil((cols - 1) / BLOCK), nr = Math.ceil((rows - 1) / BLOCK)
    const c = bc + [0, 1, 0, -1][side], r = br + [-1, 0, 1, 0][side]
    if (c >= 0 && r >= 0 && c < nc && r < nr) return [t, c, r]
    const [z, x, y] = t.leaf.key.split('/').map(Number), n = this.tiles.get(`${z}/${x + [0, 1, 0, -1][side]}/${y + [-1, 0, 1, 0][side]}`)
    return n ? [n, (c + nc) % nc, (r + nr) % nr] : null
  }

  /** a block has come or gone: its sides, and those that face it, are walled where the ground next door is coarse */
  private around(t: Tile, bc: number, br: number): void {
    this.sides(t, bc, br)
    for (let s = 0; s < 4; s++) { const n = this.beside(t, bc, br, s); if (n) this.sides(...n) }
  }
  private sides(t: Tile, bc: number, br: number): void {
    const b = t.blocks.get(`${bc},${br}`)
    if (!b) return
    b.walls.forEach((w, side) => {
      const n = this.beside(t, bc, br, side), open = !!n && n[0].blocks.has(`${n[1]},${n[2]}`)
      if (open !== w.open) {
        w.open = open
        if (w.idx.length) {
          const at = b.mesh.geometry.getIndex()!, a = at.array as Uint32Array
          a.set(w.idx, w.from)
          if (open) a.fill(0, w.from, w.from + w.n); else a.fill(0, w.from + w.n, w.from + w.idx.length)
          at.addUpdateRange(w.from, w.idx.length)
          at.needsUpdate = true
        }
      }
      this.rim(t, b, side, open)
    })
  }

  /** the wall under the tile's own rim along a side of a block: out where fine ground goes on over it, else as it was */
  private rim(t: Tile, b: Block, side: number, out: boolean): void {
    const { cols, rows } = t.leaf.lattice, C = cols - 1, R = rows - 1
    // the rim runs along the top, down the right, back along the bottom and up the left (sheetcover.ts rimOf)
    const at = t.leaf.geo.getIndex()!, a = at.array as Uint32Array
    for (const c of b.cells) {
      const col = c % C, row = Math.floor(c / C)
      const k = side === 0 && row === 0 ? col : side === 1 && col === C - 1 ? C + row : side === 2 && row === R - 1 ? C + R + C - 1 - col : side === 3 && col === 0 ? 2 * C + R + R - 1 - row : -1
      if (k < 0) continue
      const from = C * R * 6 + k * 12, is = a[from] === 0 && a[from + 1] === 0
      if (is === out) continue
      if (out) a.fill(0, from, from + 12); else a.set(t.whole.subarray(from, from + 12), from)
      at.addUpdateRange(from, 12)
      at.needsUpdate = true
    }
  }

  private count(geo: THREE.BufferGeometry, by: 1 | -1): void {
    const v = geo.getAttribute('position').count, i = geo.getIndex()!.count
    this.stats.blocks += by
    this.stats.verts += by * v
    this.stats.tris += (by * i) / 3
    this.stats.bytes += by * (v * 40 + i * 4)
  }

  /** take a block down; the cells in `keep` are about to be covered again */
  private drop(t: Tile, k: string, keep: number[] | null = null): void {
    const b = t.blocks.get(k)
    if (!b) return
    t.blocks.delete(k)
    t.leaf.mesh.remove(b.mesh)
    this.count(b.mesh.geometry, -1)
    b.mesh.geometry.dispose()
    const still = new Set(keep)
    this.cut(t, b.cells.filter((c) => !still.has(c)), false)
    if (keep) return
    for (let s = 0; s < 4; s++) this.rim(t, b, s, false)
    this.around(t, b.bc, b.br)
  }

  /** the coarse triangles of these cells: out, or back in */
  private cut(t: Tile, cells: number[], out: boolean): void {
    if (!cells.length) return
    const at = t.leaf.geo.getIndex()!, a = at.array as Uint32Array
    const set = (from: number, n: number) => {
      if (out) a.fill(0, from, from + n); else a.set(t.whole.subarray(from, from + n), from)
      at.addUpdateRange(from, n)
    }
    let from = -1, n = 0
    for (const c of cells) {
      if (c * 6 === from + n) { n += 6; continue }
      if (n) set(from, n)
      from = c * 6
      n = 6
    }
    if (n) set(from, n)
    at.needsUpdate = true
  }

  /** the tile is gone, and with it what hung in it */
  private forget(t: Tile): void {
    if (this.job?.tile === t) this.job = null
    const was = [...t.blocks.values()]
    for (const b of was) { this.count(b.mesh.geometry, -1); b.mesh.geometry.dispose() }
    t.blocks.clear()
    for (const b of was) this.around(t, b.bc, b.br)
  }

  private *tellRocks(): Generator<void, void> {
    const all: RockPlace[] = []
    for (const t of this.tiles.values()) for (const b of t.blocks.values()) for (const r of b.rocks) all.push(r)
    yield
    yield* this.o.onRocks(all)
  }

  dispose(): void { for (const t of this.tiles.values()) for (const b of t.blocks.values()) b.mesh.geometry.dispose(); this.tiles.clear(); this.job = null }
}
