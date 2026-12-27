// WHERE NO TREE STANDS: on a road, in a building, on a car park, in water. What the planter near the eye asks of the
// roads as they are drawn (scene.ts), the far worker asks of this copy, sent to it as they are laid: a wood
// first seen a mile off must not have a tree in the carriageway when the car gets there before the planter.
//
// Pure: no THREE, no tuning, no DOM.
import { Channels } from './channels'
import { FootprintMask } from './footprintmask'
import type { WaterArea, WaterLine } from './water'

/** a road's edge is kept as stations every few metres; outside `band` metres along it one is a disc (0: always) */
export interface Station { x: number; z: number; dx: number; dz: number; half: number; off: number; band?: number }
/** how far (x, z) is from the pavement's edge by this one station; negative on it */
export function stationEdge(p: Station, x: number, z: number, band: number): number {
  const ux = x - p.x, uz = z - p.z, along = ux * p.dx + uz * p.dz, b = p.band ?? band
  return (b !== 0 && Math.abs(along) <= b ? Math.abs(uz * p.dx - ux * p.dz - p.off) : Math.hypot(ux, uz)) - p.half
}
/** metres in from the bank that still count as land: what stands there has its feet in the shallows */
export const BANK_M = 0.8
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
  addWater(lines: readonly WaterLine[], areas: readonly Pick<WaterArea, 'id' | 'ring'>[] = []): void { this.water.add(lines, areas) }

  /** is site (x, y) in a stream, a pond or a river? */
  wet(x: number, y: number): boolean { return this.water.at(x, -y, BANK_M) }

  /** may nothing grow at site (x east, y north)? */
  at(x: number, y: number): boolean {
    if (this.wallM >= 0 && this.homes.inside(x, y, this.wallM)) return true
    if (this.lots.inside(x, y, 0.5) || this.wet(x, y)) return true
    const z = -y, n = Math.ceil((this.widest + this.roadM) / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL)
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      const arr = this.roads.get(`${cx + a},${cz + b}`)
      if (arr) for (const p of arr) if (stationEdge(p, x, z, p.band!) < this.roadM) return true
    }
    return false
  }
}

/** a keep-out for each cell of a streamed world, so that what is left behind can be let go */
export class CellKeep {
  private readonly cells = new Map<string, KeepOut>()
  private readonly size: number
  roadM = 0
  wallM = 0
  constructor(size: number) { this.size = size }
  set(x: number, y: number, k: KeepOut): void { this.cells.set(`${x},${y}`, k) }
  forget(key: string): void { this.cells.delete(key) }
  at(x: number, y: number): boolean { return this.any(x, y, (k) => k.at(x, y)) }
  wet(x: number, y: number): boolean { return this.any(x, y, (k) => k.wet(x, y)) }
  private any(x: number, y: number, ask: (k: KeepOut) => boolean): boolean {
    const s = this.size, cx = Math.floor(x / s), cy = Math.floor(y / s), u = x - cx * s, v = y - cy * s
    // a building is in the cell of its first corner, and may stand over the line
    const x0 = u < REACH_M ? -1 : 0, x1 = u > s - REACH_M ? 1 : 0, y0 = v < REACH_M ? -1 : 0, y1 = v > s - REACH_M ? 1 : 0
    for (let a = x0; a <= x1; a++) for (let b = y0; b <= y1; b++) {
      const k = this.cells.get(`${cx + a},${cy + b}`)
      if (!k) continue
      k.roadM = this.roadM
      k.wallM = this.wallM
      if (ask(k)) return true
    }
    return false
  }
}
/** how far over its cell's edge a thing may lie, metres */
export const REACH_M = 80

/** a line of road as stations (STATION_N), those of it in the box */
export function stationsOf(pts: readonly (readonly number[])[], half: number, off: number, box: readonly [number, number, number, number], out: number[]): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], l = Math.hypot(bx - ax, by - ay)
    if (!(l > 1e-3)) continue
    const n = Math.max(1, Math.ceil(l / 5)), dx = (bx - ax) / l, dy = (by - ay) / l
    for (let k = 0; k < n; k++) {
      const x = ax + dx * l * (k / n), y = ay + dy * l * (k / n)
      if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) out.push(x, -y, dx, -dy, half, off, 4)
    }
  }
}
