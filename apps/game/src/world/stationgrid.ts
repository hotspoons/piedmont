// THE ROADS' STATIONS BY THE CELL, and what lies round a cell, remembered. "How far is the nearest road" is asked for every
// vertex, blade and physics sample, thousands of times from the same few cells: 49 look-ups by a made-up string each
// time was half of every long frame at speed.

/** cells looked at each way round the one asked about */
export const ROUND = 3
/** cells remembered: some square kilometres of them */
const KEPT = 20_000

export class StationGrid<T> extends Map<string, T[]> {
  private readonly near = new Map<number, T[][]>()
  /** a cell's list may grow where it is; a new cell, or another list for one, changes what its neighbours see */
  override set(k: string, v: T[]): this { this.near?.clear(); return super.set(k, v) }
  override delete(k: string): boolean { this.near.clear(); return super.delete(k) }
  override clear(): void { this.near.clear(); super.clear() }
  /** the lists there are within ROUND cells of (cx, cz), west to east and then north to south */
  round(cx: number, cz: number): readonly T[][] {
    const k = cx * 4_194_304 + cz, had = this.near.get(k)
    if (had) return had
    const out: T[][] = []
    for (let a = -ROUND; a <= ROUND; a++) for (let b = -ROUND; b <= ROUND; b++) { const arr = this.get(`${cx + a},${cz + b}`); if (arr) out.push(arr) }
    if (this.near.size >= KEPT) this.near.clear()
    this.near.set(k, out)
    return out
  }
}
