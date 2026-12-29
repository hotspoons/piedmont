// Ground that was laid before a road or a finer tile came, found and laid again before the car is on it.
//
// The engine looks only under the wheels, and lays a whole tile again in one go. Asked about another spot by
// its own `update` it also let go of every tile far from THAT spot, a quarter of the ring at a time, and laid
// them all again round the car: 2 ms of every frame for ever, car standing still or not (probes/stays.mjs).
// So the question is asked of the one tile, and a stale one is laid again row by row; the old one stands until
// the new one is whole.
import type { Terrain } from '@apex/engine/physics/terrain'

/** what of the engine's Terrain this needs. It is private there: a public way to say "look here" would be better */
interface Laid {
  opts: { tile: number }
  tiles: Map<string, object>
  stale(t: object, x: number, z: number): boolean
  start(i: number, j: number): { key: string }
  sampleRows(p: object, deadline: number): boolean
  commit(p: object): boolean
}

/** ms a frame for laying one again */
const SLICE_MS = 1

export class FreshGround {
  private readonly laid: Laid
  private again: { key: string } | null = null
  readonly stats = { relaid: 0 }
  constructor(terrain: Terrain) { this.laid = terrain as unknown as Laid }

  /** once a frame: is the tile at (x, z) still the ground there? */
  look(x: number, z: number): void {
    const L = this.laid
    if (!this.again) {
      const i = Math.floor(x / L.opts.tile), j = Math.floor(z / L.opts.tile), t = L.tiles.get(`${i},${j}`)
      if (!t || !L.stale(t, x, z)) return
      this.again = L.start(i, j)
    }
    // gone meanwhile, behind the car
    if (!L.tiles.has(this.again.key)) { this.again = null; return }
    if (!L.sampleRows(this.again, performance.now() + SLICE_MS)) return
    L.commit(this.again)
    this.again = null
    this.stats.relaid++
  }
}
