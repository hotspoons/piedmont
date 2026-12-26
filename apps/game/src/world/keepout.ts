// WHERE NO TREE STANDS: on a road, in a building, on a car park, in a stream. What the planter near the eye asks of the
// roads as they are drawn (scene.ts), the far worker asks of this copy, sent to it as they are laid: a wood
// first seen a mile off must not have a tree in the carriageway when the car gets there before the planter.
//
// Pure: no THREE, no tuning, no DOM.
import { Channels } from './channels'
import { FootprintMask } from './footprintmask'
import type { WaterLine } from './water'

/** a road's edge is kept as stations every few metres; outside `band` metres along it one is a disc (0: always) */
export interface Station { x: number; z: number; dx: number; dz: number; half: number; off: number; band?: number }
/** how far (x, z) is from the pavement's edge by this one station; negative on it */
export function stationEdge(p: Station, x: number, z: number, band: number): number {
  const ux = x - p.x, uz = z - p.z, along = ux * p.dx + uz * p.dz, b = p.band ?? band
  return (b !== 0 && Math.abs(along) <= b ? Math.abs(uz * p.dx - ux * p.dz - p.off) : Math.hypot(ux, uz)) - p.half
}
/** numbers to a station in a message: x, z, dx, dz, half, off, band */
export const STATION_N = 7

const CELL = 20
export class KeepOut {
  private readonly roads = new Map<string, Station[]>()
  private readonly homes = new FootprintMask()
  private readonly lots = new FootprintMask()
  private readonly water = new Channels()
  private widest = 0
  /** metres a trunk stays from the pavement and from a wall (below 0: walls do not matter) */
  roadM = 0
  wallM = 0

  /** `fresh`: every road again, at new widths */
  addRoads(d: Float32Array, fresh = false): void {
    if (fresh) { this.roads.clear(); this.widest = 0 }
    for (let i = 0; i + STATION_N <= d.length; i += STATION_N) {
      const s: Station = { x: d[i], z: d[i + 1], dx: d[i + 2], dz: d[i + 3], half: d[i + 4], off: d[i + 5], band: d[i + 6] }
      const k = `${Math.floor(s.x / CELL)},${Math.floor(s.z / CELL)}`, had = this.roads.get(k)
      this.widest = Math.max(this.widest, s.half + Math.abs(s.off))
      if (!had) this.roads.set(k, [s])
      else if (!had.some((o) => o.x === s.x && o.z === s.z && o.half === s.half)) had.push(s)
    }
  }
  addHomes(list: readonly { ring?: [number, number][] | null }[]): void { this.homes.add(list) }
  addLots(list: readonly { ring?: [number, number][] | null }[]): void { this.lots.add(list) }
  addWater(lines: readonly WaterLine[]): void { this.water.add(lines) }

  /** may nothing grow at site (x east, y north)? */
  at(x: number, y: number): boolean {
    if (this.wallM >= 0 && this.homes.inside(x, y, this.wallM)) return true
    if (this.lots.inside(x, y, 0.5) || this.water.at(x, -y, 0.8)) return true
    const z = -y, n = Math.ceil((this.widest + this.roadM) / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL)
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      const arr = this.roads.get(`${cx + a},${cz + b}`)
      if (arr) for (const p of arr) if (stationEdge(p, x, z, p.band!) < this.roadM) return true
    }
    return false
  }
}
