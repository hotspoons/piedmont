// Is there water here, how high does it stand and how deep is it? The same lines and areas water.ts
// draws, indexed for a question a frame. SITE FRAME, x east, y north.
//
// Depth is a guess from size, since nobody measured it: a stream is an eighth as deep as it is wide,
// and a pond is over your head a few metres from its edge.
import { BEDS, depthAt, midDepth } from './streambed'
import type { WaterLayer } from './water'
import { waveSize } from './waterShader'
import * as T from '../tuning'

const CELL = 64

/** what the waves on it go by: its look, how big they are, and which way a stream runs (three's x, z); without one, the wind's */
export interface Waves { look?: string; size: number; flow?: { x: number; y: number } }
export interface WaterHere { y: number; depth: number; /** there is a bridge over it: nothing about the ground there says how deep it is */ under?: boolean }

type Item = { ring: [number, number][]; z: number; /** how much lower than at its middle a great lake lies here, the earth being round */ fall?: (x: number, y: number) => number; waves: Waves } | { a: [number, number, number]; b: [number, number, number]; half: number; /** at `b`, where it is not as wide as at `a` */ to: number; /** its channel was measured and the ground is cut to it (streambed.ts): what it runs over */ bed?: number; waves: Waves }

/** a lake this big is drawn following the earth */
export const BIG_M2 = 1e6
/** the bake gives a body one height, at its middle: a lake kilometres long falls away to both ends. Site x, y */
export function lakeFall(ring: readonly (readonly number[])[], fall: (x: number, z: number) => number): (x: number, y: number) => number {
  const at = fall(ring.reduce((q, v) => q + v[0], 0) / ring.length, ring.reduce((q, v) => q + v[1], 0) / ring.length)
  return (x, y) => fall(x, y) - at
}

export class WaterIndex {
  private readonly grid = new Map<string, Item[]>()
  private readonly seen = new Set<string>()
  private readonly fall: ((x: number, z: number) => number) | null
  /** `fall`: how far the ground falls away with the earth, in a world where it does (channels.ts earthFall) */
  constructor(fall: ((x: number, z: number) => number) | null = null) { this.fall = fall }

  private put(it: Item, x0: number, y0: number, x1: number, y1: number): void {
    for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      const k = `${i},${j}`, at = this.grid.get(k)
      if (at) at.push(it)
      else this.grid.set(k, [it])
    }
  }

  add(w: WaterLayer | null | undefined): void {
    for (const a of w?.areas ?? []) {
      if (!a.ring || a.ring.length < 3 || this.seen.has(`a${a.id}:${a.ring[0]}`)) continue
      this.seen.add(`a${a.id}:${a.ring[0]}`)
      const xs = a.ring.map((q) => q[0]), ys = a.ring.map((q) => q[1])
      const at = this.fall && a.area_m2 > BIG_M2 ? lakeFall(a.ring, this.fall) : undefined
      this.put({ ring: a.ring, z: a.z, fall: at, waves: { look: a.look, size: waveSize(a.area_m2, a.ring) } }, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))
    }
    for (const l of w?.lines ?? []) {
      if (l.culvert || !l.pts || this.seen.has(`l${l.id}:${l.pts[0]}`)) continue
      this.seen.add(`l${l.id}:${l.pts[0]}`)
      const bed = l.banks ? Math.max(0, BEDS.indexOf(l.bed ?? 'muddy')) : undefined, piped = (i: number) => (l.under ?? []).some(([p, q]) => i >= p && i <= q)
      const halfAt = (i: number) => Math.max(0.3, (l.pts[i][3] ?? l.width_m) / 2)
      for (let i = 0; i + 1 < l.pts.length; i++) {
        if (bed !== undefined && (piped(i) || piped(i + 1))) continue
        const p = l.pts[i], q = l.pts[i + 1], a: [number, number, number] = [p[0], p[1], p[2]], b: [number, number, number] = [q[0], q[1], q[2]]
        const from = halfAt(i), to = halfAt(i + 1), half = Math.max(from, to)
        const n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        this.put({ a, b, half: from, to, bed, waves: { look: l.look, size: 1, flow: { x: (b[0] - a[0]) / n, y: -(b[1] - a[1]) / n } } }, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half)
      }
    }
  }

  at(x: number, y: number): (WaterHere & { waves: Waves }) | null {
    let best: (WaterHere & { waves: Waves }) | null = null
    for (const it of this.grid.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      if ('ring' in it) {
        // how far inside, by the nearest bank
        let inside = false, d = Infinity
        for (let i = 0, j = it.ring.length - 1; i < it.ring.length; j = i++) {
          const [ax, ay] = it.ring[j], [bx, by] = it.ring[i]
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
          d = Math.min(d, toSegment(x, y, ax, ay, bx, by).d)
        }
        if (inside) { const depth = Math.min(3, d * 0.5); if (!best || depth > best.depth) best = { y: it.z + T.WATER_DEPTH * 0.5 + (it.fall?.(x, y) ?? 0), depth, waves: it.waves } }
      } else {
        const q = toSegment(x, y, it.a[0], it.a[1], it.b[0], it.b[1])
        const half = it.half + (it.to - it.half) * q.t
        if (q.d < half) {
          const cut = it.bed !== undefined, depth = cut ? depthAt(midDepth(half * 2, it.bed!), q.d / half) : Math.min(2.5, half * 0.25) * (1 - (q.d / half) ** 2)
          if (!best || depth > best.depth) best = { y: it.a[2] + (it.b[2] - it.a[2]) * q.t + (cut ? 0 : T.WATER_DEPTH), depth, waves: it.waves }
        }
      }
    }
    return best
  }
}

function toSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number): { d: number; t: number } {
  const dx = bx - ax, dy = by - ay
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return { d: Math.hypot(x - ax - dx * t, y - ay - dy * t), t }
}
