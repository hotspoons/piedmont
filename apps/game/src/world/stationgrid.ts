// THE ROADS' STATIONS BY THE CELL, and what lies round a cell, remembered. "How far is the nearest road" is asked for every
// vertex, blade and physics sample, thousands of times from the same few cells: 49 look-ups by a made-up string each
// time, and every station in them, was half of every long frame at speed.

/** metres across a cell, and cells looked at each way round the one asked about */
export const CELL_M = 20
export const ROUND = 3
/** neighbourhoods remembered: some square kilometres of them */
const KEPT = 20_000

interface Reach { half: number; off: number; who: number; band?: number }
export interface Cell<T> {
  list: T[]
  x0: number
  z0: number
  /** how far its widest road's edge can be from its station, and the longest tangent of its own, metres */
  reach: number
  band: number
  /** it holds a station of road 0, the site's own */
  spine: boolean
  /** what it was measured at: how many stations, and which turn of the widths */
  n: number
  turn: number
}

export class StationGrid<T extends Reach> extends Map<string, T[]> {
  private readonly near = new Map<number, Cell<T>[]>()
  private readonly cells = new Map<string, Cell<T>>()
  /** goes up when a station is altered or taken out */
  turn = 0
  private drop(): void { this.near?.clear(); this.cells?.clear() }
  /** one cell is another now: only those within ROUND of it saw it. (All were forgotten for every new cell, and while roads stream in there is one at every turn) */
  private dropAt(key: string): void {
    if (!this.near) return
    this.cells.delete(key)
    const i = key.indexOf(','), cx = +key.slice(0, i), cz = +key.slice(i + 1)
    for (let a = -ROUND; a <= ROUND; a++) for (let b = -ROUND; b <= ROUND; b++) this.near.delete((cx + a) * 4_194_304 + cz + b)
  }
  /** a cell's list may grow where it is; a new cell, or another list for one, changes what its neighbours see */
  override set(k: string, v: T[]): this { this.dropAt(k); return super.set(k, v) }
  override delete(k: string): boolean { this.dropAt(k); return super.delete(k) }
  override clear(): void { this.drop(); super.clear() }
  /** stations were changed where they are, or taken out of a list */
  touched(): void { this.turn++ }

  /** the cells there are within ROUND of (cx, cz), west to east and then north to south */
  round(cx: number, cz: number): readonly Cell<T>[] {
    const k = cx * 4_194_304 + cz, had = this.near.get(k)
    if (had) return had
    const out: Cell<T>[] = []
    for (let a = -ROUND; a <= ROUND; a++) for (let b = -ROUND; b <= ROUND; b++) {
      const key = `${cx + a},${cz + b}`, list = this.get(key)
      if (!list) continue
      let c = this.cells.get(key)
      if (!c) this.cells.set(key, (c = { list, x0: (cx + a) * CELL_M, z0: (cz + b) * CELL_M, reach: 0, band: 0, spine: false, n: -1, turn: 0 }))
      out.push(c)
    }
    if (this.near.size >= KEPT) this.near.clear()
    this.near.set(k, out)
    return out
  }
  /** no road's edge in this cell is nearer to the point than this (`band`: how long a tangent is that says nothing itself) */
  atLeast(c: Cell<T>, x: number, z: number, band: number): number {
    if (c.n !== c.list.length || c.turn !== this.turn) {
      c.n = c.list.length
      c.turn = this.turn
      c.reach = c.band = 0
      c.spine = false
      for (const p of c.list) { c.reach = Math.max(c.reach, p.half + Math.abs(p.off)); c.band = Math.max(c.band, p.band ?? 0); if (p.who === 0) c.spine = true }
    }
    const dx = Math.max(c.x0 - x, 0, x - c.x0 - CELL_M), dz = Math.max(c.z0 - z, 0, z - c.z0 - CELL_M)
    return Math.sqrt(dx * dx + dz * dz) - c.reach - Math.max(c.band, band)
  }
}
