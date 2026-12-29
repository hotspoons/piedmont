// The boats that lie at the shores of a world with water, for whoever comes by: what parked cars are to a street.
//
// BY RULE, because the baked maps do not say where the piers and the slipways are: a boat lies where water deep
// enough for it meets dry ground and a road comes near, which is where people keep them. The shore is cut into
// squares; what each square has comes from its own number, so the same boats lie in the same places every time.
// One square is looked at a frame, and the boats of those far behind are taken away.
import type { Standing } from './rides'
import { drain } from '../../world/budget'
import { VEHICLES, type Vehicle } from '../vehicles/registry'
import type { ModeId } from './registry'

const CELL = 110, STEP = 10
/** m: boats are put out this far ahead, and taken in once they are further than that */
export const NEAR = 420, FAR = 620
/** m from the water's edge to a road, at most */
const ROAD = 75
/** m of water there has to be off the bank, straight out or slanting along it: a creek has it and a pond in a park has not */
const OPEN = 60
/** ms before a square with nothing in it is asked again: its water may not have been loaded */
const AGAIN = 15_000
/** ms of a frame for looking at the shore: a square with a winding bank is tens of them */
const LOOK_MS = 1.5

const moored = (v: Vehicle) => v.def.places.moored ?? 0
/** what lies at a shore, the commoner the oftener: by `places.moored`, of what may be ridden here */
export function mooredKinds(may: (id: ModeId) => boolean): ModeId[] {
  return VEHICLES.list().filter((v) => v.row.medium === 'water' && moored(v) > 0 && may(v.id))
    .sort((a, b) => moored(b) - moored(a) || b.def.order - a.def.order)
    .flatMap((v) => Array<ModeId>(Math.min(20, Math.ceil(moored(v)))).fill(v.id))
}

export interface Shore {
  /** is there water here, with or without a bridge over it: the edge of a bridge is no shore */
  wet: (x: number, z: number) => boolean
  /** is there a bridge over it: nobody keeps a boat there */
  decked?: (x: number, z: number) => boolean
  /** m to the nearest road */
  road: (x: number, z: number) => number
  /** the nearest place to (x, z), a few metres round, where this boat floats clear of everything */
  room: (id: ModeId, x: number, z: number) => { x: number; y: number; z: number } | null
  /** put it there; null when that is not to be */
  put: (id: ModeId, at: { x: number; y: number; z: number }, yaw: number) => Standing | null
  /** is it still where it was put */
  has: (b: Standing) => boolean
  remove: (b: Standing) => void
}

interface Cell { x: number; z: number; boats: Standing[]; asked: number; found: boolean }

const hash = (a: number, b: number, c: number) => {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** where along a square's shore a boat could lie, and the way the bank runs there */
export const berths = (i: number, j: number, s: Pick<Shore, 'wet' | 'road' | 'decked'>): Berth[] => drain(berthsSteps(i, j, s))
interface Berth { x: number; z: number; yaw: number }
function* berthsSteps(i: number, j: number, s: Pick<Shore, 'wet' | 'road' | 'decked'>): Generator<void, Berth[]> {
  const x0 = i * CELL, z0 = j * CELL, n = CELL / STEP, out: Berth[] = [], wet: boolean[] = []
  for (let k = 0; k < (n + 1) * (n + 1); k++) { if (k % 8 === 7) yield; wet.push(s.wet(x0 + (k % (n + 1)) * STEP, z0 + Math.floor(k / (n + 1)) * STEP)) }
  if (wet.every(Boolean) || !wet.some(Boolean)) return out
  for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
    const here = wet[b * (n + 1) + a]
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      if (wet[(b + dz) * (n + 1) + a + dx] === here) continue
      yield
      // the edge between the two, by halves
      let lo = 0, hi = STEP
      const x = x0 + a * STEP, z = z0 + b * STEP
      for (let k = 0; k < 5; k++) { const m = (lo + hi) / 2; if (s.wet(x + dx * m, z + dz * m) === here) lo = m; else hi = m }
      const ex = x + dx * lo, ez = z + dz * lo
      // which way the water is, all round
      let wx = 0, wz = 0
      for (let k = 0; k < 12; k++) { const c = Math.cos((k * Math.PI) / 6), d = Math.sin((k * Math.PI) / 6); if (s.wet(ex + c * 7, ez + d * 7)) { wx += c; wz += d } }
      const l = Math.hypot(wx, wz)
      yield
      if (l < 1.5 || s.road(ex, ez) > ROAD) continue
      // out from the bank, and lying along it
      const bx = ex + (wx / l) * 2.6, bz = ez + (wz / l) * 2.6
      if (s.decked?.(bx, bz)) continue
      const out0 = Math.atan2(wz, wx), open = [0, -1.05, 1.05].some((t) => { for (let m = 12; m <= OPEN; m += 12) if (!s.wet(bx + Math.cos(out0 + t) * m, bz + Math.sin(out0 + t) * m)) return false; return true })
      if (!open) continue
      out.push({ x: bx, z: bz, yaw: Math.atan2(wx, -wz) + Math.PI / 2 })
    }
  }
  return out
}

export class Moorings {
  private readonly cells = new Map<string, Cell>()
  private readonly shore: Shore
  /** the square being looked at, over as many frames as it takes */
  private looking: { cell: Cell; steps: Generator<void, Berth[]>; key: string } | null = null
  constructor(shore: Shore) { this.shore = shore }

  get count(): number { let n = 0; for (const c of this.cells.values()) n += c.boats.length; return n }

  /** once a frame. `many` is the knob; `kinds` what the world lets anybody ride */
  tick(at: { x: number; z: number }, many: number, kinds: () => readonly ModeId[], now: number): void {
    const far = (c: { x: number; z: number }) => Math.hypot((c.x + 0.5) * CELL - at.x, (c.z + 0.5) * CELL - at.z)
    for (const [k, c] of this.cells) if (far(c) > FAR || many <= 0) {
      for (const b of c.boats) if (this.shore.has(b)) this.shore.remove(b)
      this.cells.delete(k)
    }
    if (many <= 0) return
    if (this.looking && this.cells.get(this.looking.key) !== this.looking.cell) this.looking = null
    if (this.looking) { this.look(many, kinds, performance.now() + LOOK_MS); return }
    let next: { x: number; z: number; d: number } | null = null
    const r = Math.ceil(NEAR / CELL), ci = Math.floor(at.x / CELL), cj = Math.floor(at.z / CELL)
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const x = ci + i, z = cj + j, d = far({ x, z }), was = this.cells.get(`${x},${z}`)
      if (d > NEAR || (was && (was.found || now - was.asked < AGAIN)) || (next && next.d <= d)) continue
      next = { x, z, d }
    }
    if (!next || !kinds().length) return
    const { x, z } = next, key = `${x},${z}`, cell: Cell = { x, z, boats: [], asked: now, found: false }
    this.cells.set(key, cell)
    this.looking = { cell, steps: berthsSteps(x, z, this.shore), key }
    this.look(many, kinds, performance.now() + LOOK_MS)
  }

  private look(many: number, kinds: () => readonly ModeId[], until: number): void {
    const { cell, steps } = this.looking!
    let r = steps.next()
    while (!r.done && performance.now() < until) r = steps.next()
    if (!r.done) return
    this.looking = null
    const lie = kinds()
    if (r.value.length && lie.length) this.fill(cell, r.value, many, lie)
  }

  private fill(cell: Cell, spots: Berth[], many: number, kinds: readonly ModeId[]): void {
    const { x, z } = cell
    cell.found = true
    const want = Math.floor(many * 0.9 * (0.3 + 1.4 * hash(x, z, 1)) + hash(x, z, 2))
    for (let n = 0, go = 0; n < want && go < want * 3; go++) {
      const s = spots[Math.floor(hash(x, z, 10 + go) * spots.length)], id = kinds[Math.floor(hash(x, z, 40 + go) * kinds.length)]
      if (cell.boats.some((b) => Math.hypot(b.state.at.x - s.x, b.state.at.z - s.z) < 9)) continue
      const room = this.shore.room(id, s.x, s.z)
      if (!room) continue
      const b = this.shore.put(id, room, s.yaw + (hash(x, z, 70 + go) < 0.5 ? Math.PI : 0) + (hash(x, z, 90 + go) - 0.5) * 0.2)
      if (b) { cell.boats.push(b); n++ }
    }
  }

  /** forgotten, not taken away: whoever clears the world has done that */
  clear(): void { this.cells.clear(); this.looking = null }
}
