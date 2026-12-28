// WHERE PEOPLE WALK: the world's sidewalks, crossings and paths as one net, from what the map has of them.
//
// Each cell of streets hands over its walks as it is built, so the net is there wherever the walks are drawn.
// The map splits a walk wherever something about it changes and lets crossings touch it halfway along, so a walk
// goes on into any other that has a point close by: nothing here is joined up by hand.
//
// Pure: no THREE, no DOM. Site metres, x east, y north.
export type P2 = [number, number]
export interface Walk { /** as the map has it: by this one walks meet */ pts: P2[]; /** where it lies in the world, once somebody walks there */ laid?: P2[]; /** m to either side of its middle there is to walk on */ half: number; crossing: boolean }
/** a point of a walk, by its number and the walk's */
export interface WalkAt { walk: number; i: number }

/** m: a walk goes on into another that has a point this close to its own */
const TOUCH = 2.2
const CELL = 24

/** what is known of the road next to a point: metres to its edge, whose it is, and the way out of it */
export interface Beside { d: number; who: number; gx?: number; gz?: number }
/**
 * BEHIND THE KERB. An offset walk is laid at a nominal distance from its road's centreline, and where the road is drawn
 * wider the slab lay across the gutter. Step it out until its road edge is at the kerb's back. Only its own road counts
 * (the one beside it most of the way), and only where it runs along it: `gx, gz` is the way out of the road, so a walk
 * heading that way is crossing, not lining, the street. World axes; gives the steps, or null for a point that stays.
 */
export function behindKerb(pts: readonly { x: number; z: number }[], info: readonly Beside[], width: number): ([number, number] | null)[] {
  const tally = new Map<number, number>()
  for (const q of info) tally.set(q.who, (tally.get(q.who) ?? 0) + 1)
  let own = -1, most = 0
  for (const [who, n] of tally) if (n > most) [own, most] = [who, n]
  return pts.map((_, i) => {
    const e = info[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z) || 1
    const short = width / 2 + 0.2 - e.d
    if (e.who !== own || e.gx === undefined || short <= 0 || short > 4 || Math.abs((e.gx * (b.x - a.x) + e.gz! * (b.z - a.z)) / l) >= 0.6) return null
    return [e.gx * short, e.gz! * short]
  })
}

export class WalkNet {
  /** where a walk of the map lies in the world: moved behind the kerb, or onto the bridge that has built it. Asked when somebody comes to walk there */
  lay: ((pts: readonly P2[], half: number) => P2[]) | null = null
  readonly walks: Walk[] = []
  private readonly grid = new Map<string, WalkAt[]>()

  add(runs: readonly { kind?: string; width_m?: number; coords: readonly (readonly number[])[] }[] | null | undefined): void {
    for (const r of runs ?? []) {
      const pts = r.coords.map((c): P2 => [c[0], c[1]]).filter((p, i, l) => !i || Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) > 0.05)
      if (pts.length < 2 || r.kind === 'steps' || r.kind === 'cycleway' || r.kind === 'bridleway') continue
      const walk = this.walks.push({ pts, half: Math.max(0, Math.min(1.6, (r.width_m || 1.5) / 2 - 0.35)), crossing: r.kind === 'crossing' }) - 1
      pts.forEach((p, i) => {
        const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`, l = this.grid.get(k)
        if (l) l.push({ walk, i }); else this.grid.set(k, [{ walk, i }])
      })
    }
  }

  at(w: WalkAt): P2 { return this.walks[w.walk].pts[w.i] }

  /** every point of a walk within `r` metres */
  near(x: number, y: number, r: number): WalkAt[] {
    const out: WalkAt[] = []
    for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++) for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (const w of this.grid.get(`${i},${j}`) ?? []) { const p = this.at(w); if (Math.hypot(p[0] - x, p[1] - y) <= r) out.push(w) }
    }
    return out
  }

  /** the other walks that can be gone on along from here: the nearest point of each */
  others(w: WalkAt): WalkAt[] {
    const p = this.at(w), best = new Map<number, { w: WalkAt; d: number }>()
    for (const o of this.near(p[0], p[1], TOUCH)) {
      if (o.walk === w.walk) continue
      const q = this.at(o), d = Math.hypot(q[0] - p[0], q[1] - p[1]), had = best.get(o.walk)
      if (!had || d < had.d) best.set(o.walk, { w: o, d })
    }
    return [...best.values()].map((b) => b.w)
  }

  /** where a walker at this point is, `side` of the middle (-1…1) going `dir` along it */
  spot(w: WalkAt, dir: 1 | -1, side: number): P2 {
    const walk = this.walks[w.walk], { half } = walk
    if (!walk.laid) walk.laid = this.lay && !walk.crossing ? this.lay(walk.pts, half) : walk.pts
    const pts = walk.laid, p = pts[w.i], a = pts[Math.max(0, w.i - 1)], b = pts[Math.min(pts.length - 1, w.i + 1)]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, o = side * half * dir
    return [p[0] + ((b[1] - a[1]) / l) * o, p[1] - ((b[0] - a[0]) / l) * o]
  }

  /**
   * The next point to walk to: some metres on, or as far as it is straight, or the end. At the end, or here and there
   * where another walk leaves this one, into that; back the way they came only when there is nothing else.
   */
  onward(w: WalkAt, dir: 1 | -1, rand: () => number): { at: WalkAt; dir: 1 | -1; crossing: boolean } {
    const run = this.walks[w.walk], end = dir > 0 ? run.pts.length - 1 : 0
    const others = this.others(w)
    if (others.length && (w.i === end || rand() < 0.35)) {
      const o = others[Math.floor(rand() * others.length) % others.length], n = this.walks[o.walk].pts.length
      const d: 1 | -1 = o.i === 0 ? 1 : o.i === n - 1 ? -1 : rand() < 0.5 ? 1 : -1
      return { at: this.ahead(o, d), dir: d, crossing: this.walks[o.walk].crossing }
    }
    if (w.i === end) return { at: this.ahead(w, -dir as 1 | -1), dir: -dir as 1 | -1, crossing: run.crossing }
    return { at: this.ahead(w, dir), dir, crossing: false }
  }
  /** a crossing in one go; any other walk to its next bend, its next meeting with another, or ten metres */
  private ahead(w: WalkAt, dir: 1 | -1): WalkAt {
    const { pts, crossing } = this.walks[w.walk], end = dir > 0 ? pts.length - 1 : 0, a = pts[w.i]
    if (crossing) return { walk: w.walk, i: end }
    let i = w.i
    while (i !== end) {
      const j = i + dir, b = pts[j], l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (i !== w.i) {
        if (l > 12) break
        // has it bent away from the straight line there
        const p = pts[i], off = Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / (l || 1)
        if (off > 0.35) break
      }
      i = j
      if (this.others({ walk: w.walk, i }).length) break
    }
    return { walk: w.walk, i }
  }
}
