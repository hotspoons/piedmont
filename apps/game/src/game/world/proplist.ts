// The things that can be hit, each under a number of its own.
//
// The world comes as you drive and goes again behind you (world/keeping.ts), so records come and go too. The
// colliders and the breakables hold numbers into this list: a record's never changes while it is there, and is
// given to another only after that. What was BROKEN is remembered by its place: when its street is built again
// the post that was knocked over is not standing there.
import type { PropRecord } from './worldbodies'

const CELL = 32
const cellOf = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
/** the same post in a new batch has the same name */
const nameOf = (p: PropRecord) => `${p.kind}|${p.x.toFixed(2)}|${p.z.toFixed(2)}`

export class PropList {
  private readonly recs: (PropRecord | null)[] = []
  private readonly free: number[] = []
  private readonly have = new Map<string, number>()
  /** by what draws it, or the building it is a part of */
  private readonly by = new Map<object, Set<number>>()
  private readonly cells = new Map<string, Set<number>>()
  private readonly broken = new Set<string>()
  private readonly hide: (p: PropRecord) => void
  size = 0
  merged = 0
  /** `hide`: take it out of the batch that draws it */
  constructor(hide: (p: PropRecord) => void) { this.hide = hide }

  at(i: number): PropRecord | null { return this.recs[i] ?? null }
  *all(): Generator<PropRecord> { for (const p of this.recs) if (p) yield p }

  add(list: readonly PropRecord[] & { merged?: number }): void {
    this.merged += list.merged ?? 0
    for (const p of list) {
      const name = nameOf(p), gone = this.broken.has(name)
      if (gone) this.hide(p)
      let i = this.have.get(name)
      if (i !== undefined) {
        // what breaks off has to come out of the batch that is drawn
        const old = this.recs[i]!
        this.unlist(old, i)
        old.mesh = p.mesh
        old.instance = p.instance
        old.from = p.from
        old.off = gone
      } else {
        i = this.free.pop() ?? this.recs.length
        this.recs[i] = p
        if (gone) p.off = true
        this.have.set(name, i)
        put(this.cells, cellOf(p.x, p.z), i)
        this.size++
      }
      const src = this.recs[i]!.mesh ?? this.recs[i]!.from
      if (src) put(this.by, src, i)
    }
  }
  /** forget what is no longer there. `drop` is told of each number, and says whether somebody else may have it */
  sweep(alive: (src: object) => boolean, drop: (i: number) => boolean): void {
    for (const [src, set] of this.by) {
      if (alive(src)) continue
      this.by.delete(src)
      for (const i of set) {
        const p = this.recs[i]!
        this.have.delete(nameOf(p))
        const k = cellOf(p.x, p.z), c = this.cells.get(k)
        c?.delete(i)
        if (!c?.size) this.cells.delete(k)
        this.recs[i] = null
        this.size--
        if (drop(i)) this.free.push(i)
      }
    }
  }
  private unlist(p: PropRecord, i: number): void {
    const src = p.mesh ?? p.from, s = src && this.by.get(src)
    if (!s) return
    s.delete(i)
    if (!s.size) this.by.delete(src)
  }
  /** it has come off, for good */
  broke(p: PropRecord): void { this.broken.add(nameOf(p)) }
  /** the number of this one of this batch, or -1 */
  of(mesh: object, instance: number): number {
    for (const i of this.by.get(mesh) ?? []) if (this.recs[i]!.instance === instance) return i
    return -1
  }
  /** those within `r`, the nearest first */
  near(x: number, z: number, r: number): { i: number; d: number }[] {
    const out: { i: number; d: number }[] = []
    for (let a = Math.floor((x - r) / CELL); a <= Math.floor((x + r) / CELL); a++) for (let b = Math.floor((z - r) / CELL); b <= Math.floor((z + r) / CELL); b++) {
      for (const i of this.cells.get(`${a},${b}`) ?? []) { const p = this.recs[i]!, d = Math.hypot(p.x - x, p.z - z); if (d <= r) out.push({ i, d }) }
    }
    return out.sort((p, q) => p.d - q.d)
  }
  clear(): void { this.recs.length = this.free.length = 0; this.have.clear(); this.by.clear(); this.cells.clear(); this.size = 0 }
}

function put<K>(m: Map<K, Set<number>>, k: K, i: number): void { const s = m.get(k); if (s) s.add(i); else m.set(k, new Set([i])) }
