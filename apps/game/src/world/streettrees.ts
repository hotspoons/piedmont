// The surveyed trees: every `kind: 'tree'` point of the bake's `street` array, planted where it is.
//
// The planter (props.treesFromCanopy) grows one tree a lattice cell from the canopy model. A mapped
// tree takes over a cell, its own or the nearest one still free, and keeps its exact position; the
// scattered trees then stay CLEAR_M away from it. Everything after the planter (slots, colliders,
// models, cards) sees one more tree. look/street cuts its pits at the same points.
import { BY_ID } from '../flora/catalog'
import { plantHash } from '../flora/lodmath'
import { draw, idFor, type Mix } from '../flora/mix'

export interface TreePoint { kind: string; x: number; y: number; h_m?: number; /** a catalogue id, where we chose it (fillRows) */ as?: string; tags?: Record<string, string> }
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

type RoadAt = (x: number, z: number, exclude?: number) => { d: number; gx?: number; gz?: number }
/** a trunk stands at least this far behind the kerb, so its pit (treepits.ts) clears the gutter */
export const KERB_M = 0.9
/** a surveyed tree further inside our asphalt than this is on an island we do not draw, not behind our kerb */
const STEP_MAX = 3.5

/**
 * Our streets are drawn to a standard width and the survey is not: where ours is the wider, a tree
 * that stands behind the real kerb stands in our gutter. It takes the step back that the kerb took.
 * The points are moved in place, before the pits are cut and the trees planted, so both agree.
 */
export function stepBack(points: TreePoint[], road: RoadAt): number {
  let n = 0
  for (const p of points) {
    if (p.kind !== 'tree') continue
    let x = p.x, z = -p.y, e = road(x, z)
    if (!(e.d < KERB_M) || e.d < -STEP_MAX) continue
    for (let k = 0; k < 3 && e.d < KERB_M && e.gx !== undefined && Number.isFinite(e.gx); k++) {
      x += e.gx * (KERB_M + 0.02 - e.d)
      z += (e.gz ?? 0) * (KERB_M + 0.02 - e.d)
      e = road(x, z)
    }
    if (e.d < KERB_M - 0.05 || Math.hypot(x - p.x, -z - p.y) > STEP_MAX + KERB_M + 0.5) continue
    p.x = x
    p.y = -z
    n++
  }
  return n
}

export interface Street { name: string; at: (s: number) => { pos: { x: number; z: number }; dir: { x: number; z: number } }; len: number; half: number; off: number; who: number }
/** trunk to trunk in a row, metres; and how far from a surveyed tree a row we made up keeps */
const ROW_M = 9, GAP_M = 12
/** how much room a street object wants round it; anything not named here, 1.5 m */
const ROOM: Record<string, number> = { lamp: 3, hydrant: 3, bus_stop: 7, subway_entrance: 5, bike_rack: 2, post_box: 2, mast: 6 }

/**
 * The rows the survey missed. Where a downtown pavement is wide and the survey has no tree on it for
 * GAP_M either way, it gets the usual row: ROW_M apart behind the kerb, one kind to a block side, clear
 * of corners and of everything mapped on the pavement. This is a GUESS, and each point says so in `tags`.
 */
export async function fillRows(points: TreePoint[], streets: Street[], env: { road: RoadAt; /** the cheap question, asked first: is this spot ours to plant? */ inside: (x: number, z: number) => boolean; tick?: () => Promise<void> | void; /** wide paved pavement, no building within reach */ open: (x: number, z: number, out: (m: number) => [number, number]) => boolean; near: (x: number, y: number, r: number) => boolean }): Promise<TreePoint[]> {
  const out: TreePoint[] = []
  const things = points.filter((p) => p.kind !== 'tree')
  for (const st of streets) for (const side of [-1, 1]) {
    let last = -Infinity
    for (let s = 6; s < st.len - 6; s += 1.5) {
      if (s - last < ROW_M) continue
      const { pos, dir } = st.at(s), l = Math.hypot(dir.x, dir.z) || 1, rx = -dir.z / l, rz = dir.x / l
      const lat = st.off + side * (st.half + 1.25), x = pos.x + rx * lat, z = pos.z + rz * lat, y = -z
      if (!env.inside(x, z) || env.near(x, y, GAP_M)) continue
      await env.tick?.()
      const e = env.road(x, z)
      if (!(e.d >= KERB_M && e.d < 3) || env.road(x, z, st.who).d < 9) continue
      if (out.some((p) => Math.hypot(p.x - x, p.y - y) < ROW_M * 0.8)) continue
      if (things.some((p) => Math.hypot(p.x - x, p.y - y) < (ROOM[p.kind] ?? 1.5))) continue
      if (!env.open(x, z, (m) => [x + rx * side * m, z + rz * side * m])) continue
      const block = Math.round(s / 130)
      const as = draw(URBAN, plantHash(block * 37.7 + st.name.length * 11.3 + side, st.name.charCodeAt(0) * 3.1 + (st.name.charCodeAt(1) || 0)), (id) => BY_ID.has(id))!
      out.push({ kind: 'tree', x, y, as, tags: { source: 'guess: street row' } })
      last = s
    }
  }
  return out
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
      this.points.push({ ...p, named: p.as ?? taggedKind(p.tags) })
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
