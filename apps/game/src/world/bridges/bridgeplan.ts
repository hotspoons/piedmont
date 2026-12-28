// WHERE A BRIDGE IS HELD UP, and how deep it is between: pure, and asked in the metres of the road it carries.
//
// A pier never stands in a road, a lane or a track that passes below, whatever level that is on. It is moved along
// the bridge first, then turned to stand along the road below, then made a single column under a wide cap, then two
// columns either side of everything with a beam across; and when none of that fits it is left out and the span is long.
import { depthsOf, type BridgeDesign, type BridgeFacts } from './bridgetype'

/** one cut across a bridge, in the world's axes; `across` is metres to the right of the line it was measured along */
export interface Row {
  s: number
  x: number
  z: number
  /** to the right of travel */
  rx: number
  rz: number
  /** the paving's two edges, across, and the height of the road at each */
  pl: number
  pr: number
  yl: number
  yr: number
  /** the outsides of the deck, across */
  l: number
  r: number
  /** a walk's width on that side, 0 for none */
  wl: number
  wr: number
  /** another road's paving goes on there at the same height: no parapet */
  ol: boolean
  or: boolean
  /** the other road's paving lies over the edge of this one's, too: no shoulder either */
  il?: boolean
  ir?: boolean
  /** a bigger road lies over the middle of it: it holds this one up */
  held: boolean
}
/** the height of the road at `u` across */
export const levelAt = (q: Row, u: number): number => {
  const t = q.pr - q.pl > 0.01 ? Math.min(1, Math.max(0, (u - q.pl) / (q.pr - q.pl))) : 0.5
  return q.yl + (q.yr - q.yl) * t
}
export const pointAt = (q: Row, u: number): [number, number] => [q.x + q.rx * u, q.z + q.rz * u]

/** what stands at an end of the deck: the earth, or more deck (a ramp's road starts in the air); at a joint the other deck has the pier */
export type EndKind = 'earth' | 'deck' | 'joint'

export interface Deck {
  s0: number
  s1: number
  ends: [EndKind, EndKind]
  row: (s: number) => Row
  /** a railway or a path passes under it at `s`: no pier */
  shut?: (s: number) => boolean
  design: BridgeDesign
  facts: BridgeFacts
}

export interface Site {
  /** the bare earth */
  earth: (x: number, z: number) => number
  /** nothing that is driven or ridden on passes within `r` metres of here lower than `y` */
  free: (x: number, z: number, r: number, y: number) => boolean
  /** the way the road or railway runs that passes near here lower than `y` */
  below: (x: number, z: number, y: number) => [dx: number, dz: number] | null
  /** the highest road under this point and lower than `y`, or null */
  roadUnder: (x: number, z: number, y: number) => number | null
}

export interface Column { across: number; /** its foot, the height of the earth there */ foot: number }
export interface PierPlan {
  s: number
  kind: 'columns' | 'wall' | 'single' | 'straddle' | 'tower'
  /** how far it is turned from square across the deck, radians, + to the right-hand end going forward */
  skew: number
  /** half the thickness along the road, and half the width of one column across */
  thick: number
  half: number
  cols: Column[]
  /** the cap, across */
  from: number
  to: number
}
export interface BridgePlan {
  piers: PierPlan[]
  /** where the deck rests, ends included, in order */
  rests: number[]
  /** the deck's depth under the road */
  depth: (s: number) => number
}

/** into the ground, or the bed of a river */
export const SUNK = 4
/** kept free above a road below: a lorry and its regulation, m */
export const HEADROOM = 4.5
/** a pier's face to the edge of the paving below */
const SETBACK = 1.1
/** and if there is room for it: a sidewalk goes between */
const ROOMY = 3
const LOW = 1.6

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** where a pier `turn`ed by `skew` at `s` has its point `u` across the deck */
export function pierPoint(q: Row, u: number, skew: number): [number, number] {
  const t = u * Math.tan(skew) // the forward of the row is (rz, -rx): right is (-dz, dx)
  return [q.x + q.rx * u + q.rz * t, q.z + q.rz * u - q.rx * t]
}

/** the columns of one kind of pier under a deck from `a` to `b` across */
function columnsOf(kind: PierPlan['kind'], a: number, b: number, half: number): number[] {
  const w = b - a, mid = (a + b) / 2
  if (kind === 'single' || kind === 'wall') return [mid]
  const n = Math.max(2, Math.round(w / 6.5) + 1), reach = w / 2 - half - 0.35
  return Array.from({ length: n }, (_, k) => mid - reach + (2 * reach * k) / (n - 1))
}

function pierAt(deck: Deck, site: Site, s: number, kind: PierPlan['kind'], skew: number, depth: number, setback = SETBACK): PierPlan | null {
  const q = deck.row(s)
  if (q.held) return null
  const { type } = deck.design, a = q.l + 0.5, b = q.r - 0.5, w = b - a, under = Math.min(q.yl, q.yr) - depth
  const e0 = site.earth(q.x, q.z), high = under - e0
  if (high < LOW) return null
  const path = deck.facts.on === 'path', timber = type === 'timber'
  const half = timber ? 0.16 : path ? 0.35 : kind === 'wall' ? (type === 'haunched' ? w * 0.33 : w / 2 - (type === 'arch' ? 0 : 0.3)) : kind === 'single' ? clamp(w * 0.17, 0.7, 2.6) : clamp(0.45 + high * 0.018, 0.5, 1.1)
  const thick = timber ? 0.16 : path ? 0.35 : type === 'arch' ? clamp(deck.design.span * 0.045, 0.7, 2.2) : kind === 'columns' ? half : clamp(0.55 + high * 0.02, 0.6, 1.6)
  const cols: Column[] = []
  const stands = (u: number, reach: number): boolean => {
    const [x, z] = pierPoint(q, u, skew)
    if (!site.free(x, z, reach, under)) return false
    cols.push({ across: u, foot: site.earth(x, z) })
    return true
  }
  if (kind === 'straddle') {
    // from each side outward to the first place where a column can stand
    let from = NaN, to = NaN
    for (const side of [-1, 1]) {
      let ok = false
      for (let d = 0; d <= 16 && !ok; d += 1) {
        const u = side < 0 ? a - 0.6 - d : b + 0.6 + d
        ok = stands(u, half + setback)
        if (ok) { if (side < 0) from = u - half; else to = u + half }
      }
      if (!ok) return null
    }
    return to - from > 46 ? null : { s, kind, skew, thick: Math.max(thick, 0.9), half: Math.max(half, 0.75), cols, from, to }
  }
  if (kind === 'wall') {
    const n = Math.max(2, Math.ceil(half / 1.5)), mid = (a + b) / 2
    for (let k = 0; k <= n; k++) if (!stands(mid + half * ((2 * k) / n - 1), thick + setback)) return null
    const foot = Math.min(...cols.map((c) => c.foot))
    return { s, kind, skew, thick, half, cols: [{ across: mid, foot }], from: type === 'haunched' ? mid - half : a, to: type === 'haunched' ? mid + half : b }
  }
  for (const u of columnsOf(kind, a, b, half)) if (!stands(u, half + setback)) return null
  return { s, kind, skew, thick, half, cols, from: a, to: b }
}

/** the pier nearest to `s` that can stand, within `reach` metres either way */
export function placePier(deck: Deck, site: Site, s: number, reach: number, depth: number, gap: (s: number) => boolean = () => true): PierPlan | null {
  const at = deck.row(s), under = Math.min(at.yl, at.yr) - depth, want = deck.design.pier
  // along what is below, not across it
  const turns = [0]
  for (const d of [0, -10, 10, -20, 20]) {
    const b = site.below(at.x + at.rz * d, at.z - at.rx * d, under)
    if (!b) continue
    // the road below against the line across the deck
    let t = Math.atan2(b[0] * at.rz - b[1] * at.rx, b[0] * at.rx + b[1] * at.rz)
    if (t > Math.PI / 2) t -= Math.PI
    if (t < -Math.PI / 2) t += Math.PI
    if (Math.abs(t) > 0.12 && Math.abs(t) < 0.88) turns.push(t)
    break
  }
  const arch = deck.design.type === 'arch'
  const tries: [PierPlan['kind'], number][] = arch ? [['wall', 1]] : want === 'columns' ? [['columns', 0.55], ['single', 1], ['straddle', 1]] : [[want, 0.6], ['columns', 0.6], ['single', 1], ['straddle', 1]]
  for (const back of [ROOMY, SETBACK]) for (const [kind, part] of tries) if ((reach > 0 || back === SETBACK) && (back === SETBACK || kind !== 'straddle')) if (reach > 0 || kind !== 'straddle') for (let d = 0; d <= reach * part * (back === ROOMY ? 0.6 : 1); d += 1) for (const sign of d ? [-1, 1] : [1]) for (const turn of turns) {
    const here = s + sign * d
    if (!gap(here) || deck.shut?.(here)) continue
    const p = pierAt(deck, site, here, kind, turn, depth, back)
    if (p) return p
  }
  return null
}

/** everything that holds one deck up */
export function planBridge(deck: Deck, site: Site): BridgePlan {
  const { s0, s1, design, facts } = deck, L = s1 - s0, { type } = design
  // no deeper than the roads below leave room for
  let room = Infinity
  for (let s = s0; s <= s1; s += 4) {
    const q = deck.row(s)
    for (const u of [q.l + 1, (q.l + q.r) / 2, q.r - 1]) {
      const y = levelAt(q, u), r = site.roadUnder(...pointAt(q, u), y - 2.5)
      if (r !== null) room = Math.min(room, y - r - HEADROOM)
    }
  }
  room = Math.max(0.55, room)
  const piers: PierPlan[] = []
  const guess = Math.min(room, depthsOf(type, Math.min(design.span, L), facts.on)[0])
  const between = (a: number, b: number, span: number) => {
    const n = Math.max(1, Math.ceil((b - a) / span - 0.12)), each = (b - a) / n
    for (let k = 1; k < n; k++) {
      const s = a + k * each, least = Math.min(8, each * 0.3), last = piers[piers.length - 1]?.s ?? a
      const p = placePier(deck, site, s, each * 0.42, guess, (v) => v - last > least && b - v > least)
      if (p) piers.push(p)
    }
  }
  // an end in the air has a pier of its own: the next road's deck starts there
  const first = deck.ends[0] === 'deck' ? placePier(deck, site, s0 + 1.2, 4, guess) : null
  if (first) piers.push(first)
  if ((type === 'cable' || type === 'suspension') && L > 90) {
    const main = Math.min(design.span, L * (type === 'cable' ? 0.52 : 0.58)), back = Math.min(main * 0.42, (L - main) / 2), mid = (s0 + s1) / 2
    const t0 = mid - main / 2, t1 = mid + main / 2
    between(s0, t0 - back, 44)
    if (t0 - back - s0 > 12) piers.push(...[placePier(deck, site, t0 - back, 10, guess)].filter((p): p is PierPlan => !!p))
    for (const t of [t0, t1]) {
      const q = deck.row(t), half = clamp(main * 0.006, 0.9, 2.6), a = q.l - half - 0.4, b = q.r + half + 0.4
      piers.push({ s: t, kind: 'tower', skew: 0, thick: half * 1.3, half, from: a, to: b, cols: [a, b].map((u) => ({ across: u, foot: site.earth(...pointAt(q, u)) })) })
    }
    if (s1 - t1 - back > 12) piers.push(...[placePier(deck, site, t1 + back, 10, guess)].filter((p): p is PierPlan => !!p))
    between(t1 + back, s1, 44)
  } else between(s0, s1, design.span)
  const last = deck.ends[1] === 'deck' ? placePier(deck, site, s1 - 1.2, 4, guess) : null
  if (last) piers.push(last)
  piers.sort((a, b) => a.s - b.s)
  const rests = [s0, ...piers.map((p) => p.s).filter((s) => s > s0 + 2 && s < s1 - 2), s1]
  const depths = rests.slice(1).map((b, k) => depthsOf(type, b - rests[k], facts.on).map((d) => Math.min(d, room)) as [number, number])
  // girders are one depth from end to end; the deepest span has its way
  const most = Math.max(...depths.map((d) => d[1]))
  const spanOf = (s: number) => { let k = 0; while (k < rests.length - 2 && s > rests[k + 1]) k++; return k }
  const thickOf = new Map(piers.map((p) => [p.s, p.thick]))
  const depth = (s: number): number => {
    if (type !== 'haunched' && type !== 'arch') return most
    const k = spanOf(clamp(s, s0, s1)), a = rests[k], b = rests[k + 1], u = clamp((2 * (s - a)) / Math.max(1, b - a) - 1, -1, 1)
    if (type === 'haunched') {
      // the ends of the bridge are shallow: only over a pier is it deep
      if (k === 0 && u < 0 && deck.ends[0] === 'earth' || k === rests.length - 2 && u > 0 && deck.ends[1] === 'earth') return depths[k][1]
      return depths[k][1] + (depths[k][0] - depths[k][1]) * u * u
    }
    // an arch: from the crown down to where it springs, which is at the pier's own face
    const w = b - a - (thickOf.get(a) ?? 0.3) - (thickOf.get(b) ?? 0.3), from = a + (thickOf.get(a) ?? 0.3)
    const v = clamp((2 * (s - from)) / Math.max(1, w) - 1, -1, 1), q = deck.row((a + b) / 2)
    const high = Math.min(q.yl, q.yr) - site.earth(q.x, q.z), rise = clamp(Math.min(w * 0.38, high - depths[k][1] - 1.2, room - depths[k][1] + 0.6), 0.4, 40)
    return depths[k][1] + rise * (1 - Math.sqrt(Math.max(0, 1 - v * v)))
  }
  return { piers, rests, depth }
}

/** the longest stretch of a deck in which no ordinary pier can stand, m: what the bridge has to clear at once */
export function longestGap(deck: Deck, site: Site): number {
  let last = deck.s0, most = 0
  for (let s = deck.s0 + 3; s < deck.s1 - 3; s += 2) if (placePier(deck, site, s, 0, 1.6)) { most = Math.max(most, s - last); last = s }
  return Math.max(most, deck.s1 - last)
}
