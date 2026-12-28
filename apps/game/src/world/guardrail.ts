// Guard rail, where a road is due one.
//
// OpenStreetMap has a county's interstates railed and nothing else: Crofton is mapped with none at all, and
// Route 3 has it along every bank. A rail is not decoration, though. It stands where leaving the road would
// be worse than hitting steel, and the rule for that is short and public: a fast road, and ground that falls
// away beside it more steeply than one in three for more than a couple of metres. So the ground is asked.
//
// Mapped rail comes first: near one of those nothing is added.
import { drain } from './budget'
import type { RoadsideEnv, RoadsideRoad } from './roadside'

const FAST = /^(motorway|trunk|primary|secondary)/
/** how steep a fall is worth a rail, and how deep; a slower road earns one only over a real drop */
const STEEP = 1 / 3, DEEP = 2, DEEP_SLOW = 3.5
/** metres: between looks along the road; the rail's face from the pavement's edge; the shortest run built; the longest gap a run bridges; how far it starts before the danger */
const STEP = 4, SET = 0.9, LEAST = 24, BRIDGE = 28, LEAD = 14
/** how far out the ground is asked: a ditch is nearer, a hill road's bank further */
const OUT = [3.5, 6, 9, 12]

export interface RailEnv extends Pick<RoadsideEnv, 'ground' | 'edge' | 'city' | 'skip'> {
  /** a mapped guard rail within r */
  railNear: (x: number, z: number, r: number) => boolean
  /** just before or after a bridge, whose parapet the rail goes over into: due there whatever the ground does */
  toBridge?: (s: number) => boolean
}
export interface RailRun { kind: 'guard_rail'; height_m: number; coords: [number, number, number][] }

/** The rails of one stretch of road, s0 … s1, as the bake writes a barrier: site x, y (north), height. */
export const railRuns = (...a: Parameters<typeof railRunsSteps>): RailRun[] => drain(railRunsSteps(...a))
/** the same, giving way every few looks at the ground */
export function* railRunsSteps(r: Pick<RoadsideRoad, 'at' | 'len' | 'half' | 'off' | 'highway' | 'urban'>, env: RailEnv, s0: number, s1: number): Generator<void, RailRun[]> {
  const hw = r.highway ?? ''
  if (r.urban || /service|track|living_street|path|residential/.test(hw)) return []
  const deep = FAST.test(hw) ? DEEP : DEEP_SLOW
  // the stretch is one chunk of a longer road: what its neighbours decide reaches into it
  const reach = BRIDGE + LEAD + LEAST
  const i0 = Math.ceil(Math.max(0, s0 - reach) / STEP), i1 = Math.floor(Math.min(r.len, s1 + reach) / STEP)
  const out: RailRun[] = []
  for (const side of [-1, 1]) {
    const n = i1 - i0 + 1
    if (n < 2) continue
    const pts: [number, number, number][] = [], open: boolean[] = [], want: boolean[] = []
    for (let i = i0; i <= i1; i++) {
      if ((i - i0) % 4 === 3) yield
      const s = i * STEP, q = r.at(s), l = Math.hypot(q.dir.x, q.dir.z) || 1, px = -q.dir.z / l, pz = q.dir.x / l
      const at = (d: number): [number, number] => { const c = r.off(s) + side * (r.half(s) + d); return [q.pos.x + px * c, q.pos.z + pz * c] }
      const [x, z] = at(SET), y = env.ground(x, z)
      // off every pavement (a drive, a side road, the other carriageway's shoulder), on the ground and not on a deck
      const ok = y !== null && Number.isFinite(y) && env.edge(x, z) > SET - 0.35 && !env.skip?.(s) && !env.city(x, z) && !env.railNear(x, z, 9)
      open.push(ok)
      pts.push([x, -z, ok ? y! : q.pos.y])
      let due = ok && !!env.toBridge?.(s)
      if (ok && !due) for (const d of OUT) {
        const [a, b] = at(d)
        if (env.edge(a, b) < 0.5) break // the ground runs up to another road: nothing to fall off
        const g = env.ground(a, b), fall = g === null ? 0 : y! - g
        if (fall >= deep && fall / (d - SET) >= STEEP) { due = true; break }
      }
      want.push(due)
    }
    // the runs: gaps bridged and ends led in, but never through a mouth
    const on = want.slice(), grow = (from: number, dir: number, by: number) => { for (let k = 1; k <= by; k++) { const j = from + dir * k; if (j < 0 || j >= n || !open[j]) break; on[j] = true } }
    for (let k = 0, last = -1; k < n; k++) if (want[k]) {
      if (last >= 0 && (k - last) * STEP <= BRIDGE && open.slice(last, k).every(Boolean)) on.fill(true, last, k)
      last = k
    }
    const core = on.slice(), lead = Math.round(LEAD / STEP)
    for (let k = 0; k < n; k++) if (core[k]) { if (!core[k - 1]) grow(k, -1, lead); if (!core[k + 1]) grow(k, 1, lead) }
    for (let k = 0; k < n; k++) {
      if (!on[k]) continue
      let e = k
      while (e + 1 < n && on[e + 1]) e++
      if ((e - k) * STEP >= LEAST) {
        const run: [number, number, number][] = []
        // drawn with the road on the left, which is the way the beam faces; the point at the join belongs to both, so the beam is whole
        for (let j = k; j <= e; j++) { const s = (i0 + j) * STEP; if (s > s0 - STEP && s < s1 + STEP * 0.001) run.push(pts[j]) }
        if (run.length > 1) out.push({ kind: 'guard_rail', height_m: 0.72, coords: side < 0 ? run : run.reverse() })
      }
      k = e
    }
  }
  return out
}
