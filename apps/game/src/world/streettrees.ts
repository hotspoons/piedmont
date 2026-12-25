// The surveyed trees: every `kind: 'tree'` point of the bake's `street` array, planted where it is.
//
// The planter (props.treesFromCanopy) grows one tree a lattice cell from the canopy model. A mapped
// tree takes over a cell, its own or the nearest one still free, and keeps its exact position; the
// scattered trees then stay CLEAR_M away from it. Everything after the planter (slots, colliders,
// models, cards) sees one more tree. look/street cuts its pits at the same points.
import { BY_ID } from '../flora/catalog'
import { plantHash } from '../flora/lodmath'
import { draw, idFor, type Mix } from '../flora/mix'

export interface TreePoint { kind: string; x: number; y: number; h_m?: number; tags?: Record<string, string> }
export interface MappedTree { x: number; y: number; h: number; kind: string }

/** no scattered tree stands closer to a surveyed one than this */
export const CLEAR_M = 4
/** what an untagged city tree is; the common street trees of the mid-Atlantic, not a survey of any town */
export const URBAN: Mix = [['willow-oak', 22], ['red-maple', 22], ['elm', 18], ['ginkgo', 12], ['honeylocust', 14], ['crape-myrtle', 12]]
const CONIFER: Mix = [['red-cedar', 3], ['spruce', 3], ['holly', 2], ['loblolly-pine', 1], ['virginia-pine', 1]]

/** the catalogue tree a point's tags name, or null when they name none */
export function taggedKind(tags: Record<string, string> | undefined): string | null {
  const name = (tags?.species ?? tags?.['species:en'] ?? '').trim(), genus = (tags?.genus ?? '').trim()
  const words = (/^[A-Z][a-z]+(\s|$)/.test(name) ? name : genus).replace(/\s[x×]\s/, ' ').split(/\s+/)
  if (!words[0]) return null
  const id = idFor({ scientific: words.slice(0, 2).join(' '), genus: words[0], softwood: false }, false, '')
  return id || null
}

const metres = (v: string | undefined) => { const n = parseFloat(v ?? ''); return !(n > 0) ? 0 : /ft|'/.test(v!) ? n * 0.3048 : n }

export class StreetTrees {
  readonly points: (TreePoint & { named: string | null })[] = []
  private readonly seen = new Set<string>()
  private readonly grid = new Map<string, number[]>()
  private cells = new Map<string, number>()
  private cellsFor = 0

  constructor(points: TreePoint[] = []) { this.add(points) }

  /** a furniture tile arrived; returns the box of what is new in it, site metres, or null */
  add(points: TreePoint[]): [number, number, number, number] | null {
    let box: [number, number, number, number] | null = null
    for (const p of points) {
      if (p.kind !== 'tree' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
      const id = `${p.x},${p.y}`
      if (this.seen.has(id)) continue
      this.seen.add(id)
      const k = `${Math.floor(p.x / 8)},${Math.floor(p.y / 8)}`
      const at = this.grid.get(k)
      if (at) at.push(this.points.length)
      else this.grid.set(k, [this.points.length])
      this.points.push({ ...p, named: taggedKind(p.tags) })
      box = box ? [Math.min(box[0], p.x), Math.min(box[1], p.y), Math.max(box[2], p.x), Math.max(box[3], p.y)] : [p.x, p.y, p.x, p.y]
    }
    if (box) this.cellsFor = 0
    return box
  }

  /** the kinds the tags ask for, so their models are grown */
  kinds(): string[] { return [...new Set(this.points.flatMap((p) => (p.named ? [p.named] : [])))] }

  /** which point each lattice cell plants: its own first, then the overflow to the nearest free cell */
  private assign(cellM: number) {
    this.cells.clear()
    this.cellsFor = cellM
    const late: number[] = []
    this.points.forEach((p, i) => {
      const k = `${Math.floor(p.x / cellM)},${Math.floor(p.y / cellM)}`
      if (this.cells.has(k)) late.push(i)
      else this.cells.set(k, i)
    })
    for (const i of late) {
      const p = this.points[i], a = Math.floor(p.x / cellM), b = Math.floor(p.y / cellM)
      let best: string | null = null, bd = Infinity
      for (let r = 1; r <= 6 && !best; r++) for (let u = -r; u <= r; u++) for (let v = -r; v <= r; v++) {
        if (Math.max(Math.abs(u), Math.abs(v)) !== r) continue
        const k = `${a + u},${b + v}`, d = Math.hypot((a + u + 0.5) * cellM - p.x, (b + v + 0.5) * cellM - p.y)
        if (!this.cells.has(k) && d < bd) { bd = d; best = k }
      }
      if (best) this.cells.set(best, i)
    }
  }

  /** the surveyed tree cell (i, j) plants, or null */
  at(i: number, j: number, cellM: number, canopy: (x: number, y: number) => number): MappedTree | null {
    if (!this.points.length) return null
    if (this.cellsFor !== cellM) this.assign(cellM)
    const n = this.cells.get(`${i},${j}`)
    if (n === undefined) return null
    const p = this.points[n]
    const u = plantHash(p.x + 3.1, p.y - 8.7), v = plantHash(p.y, p.x + 41.3)
    const needle = p.tags?.leaf_type === 'needleleaved'
    const kind = p.named ?? draw(needle ? CONIFER : URBAN, u, (id) => BY_ID.has(id))!
    const full = BY_ID.get(kind)!.form.height
    // the survey's height, then the lidar's where it saw a crown a tree of this kind could have, then a street tree's
    const told = p.h_m || metres(p.tags?.height) || metres(p.tags?.est_height)
    const seen = canopy(p.x, p.y)
    const h = told || (seen >= 3 ? Math.min(seen, full * 1.25) : full * (0.42 + 0.22 * v))
    return { x: p.x, y: p.y, h, kind }
  }

  /** does a surveyed tree stand within r of here? */
  near(x: number, y: number, r = CLEAR_M): boolean {
    for (let a = Math.floor((x - r) / 8); a <= Math.floor((x + r) / 8); a++) for (let b = Math.floor((y - r) / 8); b <= Math.floor((y + r) / 8); b++) {
      for (const i of this.grid.get(`${a},${b}`) ?? []) if (Math.hypot(this.points[i].x - x, this.points[i].y - y) < r) return true
    }
    return false
  }
}
