// The fine ground along the streams, on screen: world/streammesh.ts makes the arrays, this hangs them in the terrain
// tiles and takes the coarse cells they stand for out of those tiles, in the same frame, so there is never a hole and
// never two grounds. All that knows three.js about it is here.
import * as THREE from 'three'
import type { Lattice, RimWall } from '../lod/sheetcover'
import type { StreamBeds } from '../world/streambed'
import { BLOCK, buildPatch, markTile, mixedHeight, type Marks } from '../world/streammesh'
import { rockPlaces, type RockPlace } from '../world/streamrocks'

/** a terrain tile of the finest level, as PyramidStream holds it */
export interface Leaf { key: string; mesh: THREE.Mesh; geo: THREE.BufferGeometry; lattice: Lattice; wall: RimWall }

interface Block { mesh: THREE.Mesh; fine: number; sum: number; cells: number[]; rocks: RockPlace[] }
interface Tile { leaf: Leaf; marks: Marks; version: number; blocks: Map<string, Block>; whole: Uint32Array }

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
  onRocks: (places: RockPlace[]) => void
  /** the drawn ground changed in this box, world x0, z0, x1, z1 */
  onGround: (x0: number, z0: number, x1: number, z1: number) => void
  /** ms a frame */
  budget: () => number
}

export class StreamGround {
  private readonly o: StreamGroundOpts
  private readonly tiles = new Map<string, Tile>()
  /** what it has cost, for a probe */
  readonly stats = { built: 0, ms: 0, worst: 0, marks: 0, block: 0, told: 0, tris: 0, verts: 0, bytes: 0, blocks: 0 }

  private settled = false
  private lastX = Infinity
  private lastZ = Infinity

  constructor(o: StreamGroundOpts) { this.o = o }

  /** the height drawn at u, v of a tile, where that is not its lattice's */
  drawn = (tile: string, u: number, v: number, coarse: number, x: number, z: number): number => {
    const t = this.tiles.get(tile)
    if (!t?.blocks.size) return coarse
    const c = Math.floor((u * (t.leaf.lattice.cols - 1)) / BLOCK), r = Math.floor((v * (t.leaf.lattice.rows - 1)) / BLOCK)
    return t.blocks.has(`${c},${r}`) ? mixedHeight(t.leaf.lattice, t.marks, u, v, coarse, () => this.o.ground(x, z)) : coarse
  }

  /** Once a frame, after the tiles: drop what is far, make the nearest that is missing. True when something changed. */
  tick(eye: { x: number; z: number }): boolean {
    const t0 = performance.now(), limit = this.o.budget(), [near, far] = this.o.reach()
    const live = new Set<string>()
    let changed = false, marked = false
    for (const leaf of this.o.leaves()) {
      live.add(leaf.key)
      let t = this.tiles.get(leaf.key)
      if (t && t.leaf.mesh !== leaf.mesh) { this.forget(t); this.tiles.delete(leaf.key); t = undefined; changed = true }
      if (t && t.version === this.o.beds.version) continue
      // one tile's streams are looked up a frame
      if (marked) continue
      marked = true
      const m0 = performance.now(), marks = markTile(leaf.lattice, this.o.beds)
      this.stats.marks = Math.max(this.stats.marks, performance.now() - m0)
      if (t) { t.marks = marks; t.version = this.o.beds.version } else this.tiles.set(leaf.key, { leaf, marks, version: this.o.beds.version, blocks: new Map(), whole: (leaf.geo.getIndex()!.array as Uint32Array).slice() })
    }
    for (const [k, t] of this.tiles) if (!live.has(k)) { this.forget(t); this.tiles.delete(k); changed = true }

    if (!changed && !marked && this.settled && Math.hypot(eye.x - this.lastX, eye.z - this.lastZ) < 4) return false
    this.lastX = eye.x; this.lastZ = eye.z
    this.settled = false
    let guard = 0
    while (guard++ < 64) {
      let best: { t: Tile; k: string; bc: number; br: number; fine: number; d: number; sum: number } | null = null
      for (const t of this.tiles.values()) for (const b of t.marks.blocks) {
        const k = `${b.bc},${b.br}`, had = t.blocks.get(k), d = Math.hypot(b.x - eye.x, b.z - eye.z)
        // a little further before it goes than when it came
        if (d > far + (had ? 60 : 0)) { if (had) { this.drop(t, k); changed = true } continue }
        const fine = d < near + (had?.fine === 8 ? 40 : 0) ? 8 : 4
        if (had && had.fine === fine && had.sum === b.sum) continue
        if (!best || d < best.d) best = { t, k, bc: b.bc, br: b.br, fine, d, sum: b.sum }
      }
      if (!best) { this.settled = true; break }
      this.make(best.t, best.k, best.bc, best.br, best.fine, best.sum)
      changed = true
      if (performance.now() - t0 > limit) break
    }
    const r0 = performance.now()
    if (changed) this.tellRocks()
    this.stats.told = Math.max(this.stats.told, performance.now() - r0)
    const ms = performance.now() - t0
    if (changed) { this.stats.ms += ms; this.stats.worst = Math.max(this.stats.worst, ms) }
    return changed
  }

  private make(t: Tile, k: string, bc: number, br: number, fine: number, sum: number): void {
    const b0 = performance.now()
    const p = buildPatch(t.leaf.lattice, t.marks, bc, br, this.o.beds, this.o.ground, fine)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(p.pos, 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(p.norm, 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2))
    // the terrain shader reads a tile's `aSheet` as what the stream makes of the ground (scene.ts terrainMaterial)
    geo.setAttribute('aSheet', new THREE.BufferAttribute(p.bed, 2))
    geo.setIndex(new THREE.BufferAttribute(p.idx, 1))
    const mesh = new THREE.Mesh(geo, t.leaf.mesh.material)
    mesh.name = `stream:${t.leaf.key}:${k}`
    mesh.renderOrder = t.leaf.mesh.renderOrder
    mesh.receiveShadow = t.leaf.mesh.receiveShadow
    mesh.castShadow = t.leaf.mesh.castShadow
    const rocks = fine === 8 && this.o.rocky() > 0 ? rockPlaces(this.o.beds, p, this.o.ground, this.o.open, this.o.rocky()) : []
    this.drop(t, k, p.cells)
    t.leaf.mesh.add(mesh)
    t.blocks.set(k, { mesh, fine, sum, cells: p.cells, rocks })
    this.cut(t, p.cells, true)
    this.count(geo, 1)
    this.stats.built++
    this.stats.block = Math.max(this.stats.block, performance.now() - b0)
    geo.computeBoundingBox()
    const box = geo.boundingBox!
    this.o.onGround(box.min.x, box.min.z, box.max.x, box.max.z)
  }

  private count(geo: THREE.BufferGeometry, by: 1 | -1): void {
    const v = geo.getAttribute('position').count, i = geo.getIndex()!.count
    this.stats.blocks += by
    this.stats.verts += by * v
    this.stats.tris += (by * i) / 3
    this.stats.bytes += by * (v * 40 + i * 4)
  }

  /** take a block down; the cells in `keep` are about to be covered again */
  private drop(t: Tile, k: string, keep: number[] = []): void {
    const b = t.blocks.get(k)
    if (!b) return
    t.blocks.delete(k)
    t.leaf.mesh.remove(b.mesh)
    this.count(b.mesh.geometry, -1)
    b.mesh.geometry.dispose()
    const still = new Set(keep)
    this.cut(t, b.cells.filter((c) => !still.has(c)), false)
  }

  /** the coarse triangles of these cells, and the wall under the tile's rim there: out, or back in */
  private cut(t: Tile, cells: number[], out: boolean): void {
    if (!cells.length) return
    const at = t.leaf.geo.getIndex()!, a = at.array as Uint32Array, { cols, rows } = t.leaf.lattice
    const set = (from: number, n: number) => {
      if (out) a.fill(0, from, from + n); else a.set(t.whole.subarray(from, from + n), from)
      at.addUpdateRange(from, n)
    }
    const wall = (cols - 1) * (rows - 1) * 6
    let from = -1, n = 0
    for (const c of cells) {
      if (c * 6 === from + n) n += 6
      else { if (n) set(from, n); from = c * 6; n = 6 }
      const col = c % (cols - 1), row = Math.floor(c / (cols - 1))
      // the rim runs along the top, down the right, back along the bottom and up the left (sheetcover.ts rimOf)
      if (row === 0) set(wall + col * 12, 12)
      if (col === cols - 2) set(wall + (cols - 1 + row) * 12, 12)
      if (row === rows - 2) set(wall + (cols - 1 + rows - 1 + cols - 2 - col) * 12, 12)
      if (col === 0) set(wall + (2 * (cols - 1) + rows - 1 + rows - 2 - row) * 12, 12)
    }
    if (n) set(from, n)
    at.needsUpdate = true
  }

  private forget(t: Tile): void {
    for (const b of t.blocks.values()) { this.count(b.mesh.geometry, -1); b.mesh.geometry.dispose() }
    t.blocks.clear()
  }

  private tellRocks(): void {
    const all: RockPlace[] = []
    for (const t of this.tiles.values()) for (const b of t.blocks.values()) for (const r of b.rocks) all.push(r)
    this.o.onRocks(all)
  }

  dispose(): void { for (const t of this.tiles.values()) this.forget(t); this.tiles.clear() }
}
