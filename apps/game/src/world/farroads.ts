// THE ROADS, FAR OFF: every carriageway of a cell as one plain ribbon, from the line and heights the bake gave it.
//
// The road under the car is graded, draped over the ones it meets, kerbed and lined, a hundred metres at a time on
// the main thread. Along one road that keeps up; across country at 150 m/s it does not, and the ground ahead showed
// no asphalt. Here a cell's roads are one call of about a millisecond in the far worker. Each quad knows which stretch of
// which road it is, so it goes the moment that stretch is finished (farworld.ts `refreshRoads`).
//
// Pure: no THREE, no tuning, no DOM.

/** the widths a road is laid out with (tuning.ts), metres */
export interface RoadRule { lane: number; shoulderOut: number; shoulderIn: number; gutter: number; /** one-way asphalt centred on its line, not shifted by its shoulders */ centred: boolean; lift: number }
export interface RoadLine { id: string; pts: [number, number, number][]; half: number; off: number; twoWay: boolean; kerbed: boolean; lanes: number }

/** what of a baked branch matters here */
export interface BranchFacts { id?: string | null; name?: string | null; coords?: [number, number, number][] | null; highway?: string | null; lanes?: unknown; oneway?: string | null; circle?: unknown }

/** streets with a kerb and a gutter by their class alone */
export const KERBED = new Set(['residential', 'living_street', 'unclassified', 'service', 'tertiary', 'tertiary_link'])
/** OSM's lanes: a number, a word of one, or where a merged way disagreed the values seen */
export function branchLanes(v: unknown, fallback = 2): number {
  const n = Array.isArray(v) ? Math.min(...v.map(Number).filter((q) => q > 0)) : Number(v ?? 0)
  return n > 0 && Number.isFinite(n) ? n : fallback
}
export const branchTwoWay = (br: BranchFacts): boolean => br.oneway === 'yes' || br.oneway === '-1' ? false : br.oneway === 'no' ? true : !['motorway', 'motorway_link', 'trunk_link', 'primary_link'].includes(br.highway ?? '')
/** the one lane of a circle is wide enough for a lorry to turn in */
export const branchWidthLanes = (br: BranchFacts): number => { const n = branchLanes(br.lanes); return br.circle && n === 1 ? 1.4 : n }
/** the key a road is known by: its id, or where it starts */
export const branchKey = (br: BranchFacts): string => br.id ?? `${br.coords![0][0]},${br.coords![0][1]},${br.coords!.length},${br.name ?? ''}`

export function branchLine(br: BranchFacts, rule: RoadRule, urban = false): RoadLine | null {
  if (!br.coords || br.coords.length < 2) return null
  const lanes = branchWidthLanes(br), twoWay = branchTwoWay(br), kerbed = KERBED.has(br.highway ?? '') || urban
  const width = kerbed ? lanes * rule.lane + 2 * rule.gutter : lanes * rule.lane + rule.shoulderOut + (twoWay ? rule.shoulderOut : rule.shoulderIn)
  return { id: branchKey(br), pts: br.coords, half: width / 2, off: twoWay || kerbed || rule.centred ? 0 : (rule.shoulderOut - rule.shoulderIn) / 2, twoWay, kerbed, lanes }
}

export interface Ribbon {
  /** world x, y, z */
  pos: Float32Array
  /** per vertex: metres right of the line, metres along it, half the lanes' width with their gutter or shoulder (as `half`), and what is painted: 1 two-way + 2 kerbed + 4 x lanes */
  road: Float32Array
  idx: Uint32Array
  /** which quads are which road's: first and one past the last */
  runs: { id: string; from: number; to: number }[]
  /** per quad: the share of its road's length where it starts and ends */
  span: Float32Array
}
/** points closer than this add nothing seen from afar, metres */
const STEP_M = 7.5

/** the ribbons of these roads inside the box (site metres). A quad is the box's that holds its middle, so neighbours neither double nor miss one */
export function roadRibbon(lines: readonly RoadLine[], box: readonly [number, number, number, number], lift: number): Ribbon {
  const pos: number[] = [], road: number[] = [], idx: number[] = [], runs: Ribbon['runs'] = [], span: number[] = []
  const inside = (x: number, y: number) => x >= box[0] && x < box[2] && y >= box[1] && y < box[3]
  for (const l of lines) {
    const P = l.pts, s: number[] = [0]
    for (let i = 1; i < P.length; i++) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]))
    const len = s[s.length - 1]
    if (!(len > 1)) continue
    const keep = [0]
    for (let i = 1; i < P.length - 1; i++) if (s[i] - s[keep[keep.length - 1]] >= STEP_M && len - s[i] >= STEP_M / 2 && P[i].every(Number.isFinite)) keep.push(i)
    keep.push(P.length - 1)
    const from = span.length / 2, paint = (l.twoWay ? 1 : 0) + (l.kerbed ? 2 : 0) + 4 * Math.round(l.lanes)
    let last = -1 // the vertex pair the quad before ended on
    const pair = (k: number): number => {
      const i = keep[k], a = P[keep[Math.max(0, k - 1)]], b = P[keep[Math.min(keep.length - 1, k + 1)]], n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const rx = (b[1] - a[1]) / n, ry = -(b[0] - a[0]) / n, at = pos.length / 3
      for (const o of [l.off - l.half, l.off + l.half]) {
        pos.push(P[i][0] + rx * o, P[i][2] + lift, -(P[i][1] + ry * o))
        road.push(o - l.off, s[i], l.half, paint)
      }
      return at
    }
    for (let k = 0; k + 1 < keep.length; k++) {
      const a = P[keep[k]], b = P[keep[k + 1]]
      if (!inside((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) || !Number.isFinite(a[2] + b[2])) { last = -1; continue }
      const p = last >= 0 ? last : pair(k), q = pair(k + 1)
      idx.push(p, p + 1, q, p + 1, q + 1, q)
      span.push(s[keep[k]] / len, s[keep[k + 1]] / len)
      last = q
    }
    if (span.length / 2 > from) runs.push({ id: l.id, from, to: span.length / 2 })
  }
  return { pos: Float32Array.from(pos), road: Float32Array.from(road), idx: Uint32Array.from(idx), runs, span: Float32Array.from(span) }
}

/** the index with only those quads whose road is not finished there; how many numbers of `out` it takes */
export function unfinished(r: Pick<Ribbon, 'idx' | 'runs' | 'span'>, finished: (id: string, f0: number, f1: number) => boolean, out: Uint32Array): number {
  let n = 0
  for (const run of r.runs) for (let q = run.from; q < run.to; q++) {
    if (finished(run.id, r.span[q * 2], r.span[q * 2 + 1])) continue
    for (let k = 0; k < 6; k++) out[n++] = r.idx[q * 6 + k]
  }
  return n
}
