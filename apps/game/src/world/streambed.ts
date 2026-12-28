// THE GROUND A STREAM RUNS IN: a bed under the water, a clean waterline, and the banks the survey measured.
//
// The pyramid's ground is read every 2.3 m and drawn every 12 m, and a small river is 3 to 15 m wide: walked on, it
// was a dip; drawn, it was whatever the hillside's two triangles made of it, with the water showing through in shards
// (the Northwest Branch under the Beltway, 2026-12-28). The bake now says, every few metres, how wide the water is and
// how high the ground stands 1, 2.5, 5 and 8 m past its edge (bake/piedmont_bake/streambed.py). `carve` is that, as a
// change to a height: scene.ts wraps the one height function in it, so feet, wheels, trees, water and the drawn mesh
// (streammesh.ts) all stand on the same ground.
//
// Water without measured banks (an older bake, a river that is an area) changes nothing here.
//
// Pure: no THREE, no tuning, no DOM. World frame: x east, z south, y up.
import type { WaterLine } from './water'

/** metres past the waterline where the bake measured each bank; the last is where the channel ends */
export const BANK_AT = [1, 2.5, 5, 8] as const
export const REACH = BANK_AT[3]
export const BEDS = ['muddy', 'sandy', 'gravel', 'rocky'] as const
export type BedKind = (typeof BEDS)[number]

/** how deep a stream is in its middle: nobody measured it, so it goes by its width and what it runs over */
export const midDepth = (width: number, bed: number): number => Math.min(1.6, 0.1 + width * (bed >= 2 ? 0.04 : 0.055))
/** ... and `q` of the way from the middle to the edge */
export const depthAt = (mid: number, q: number): number => (q >= 1 ? 0 : mid * (1 - q * q * q * q))

const CELL = 16
const key = (i: number, j: number): number => (i + 40000) * 80001 + j + 40000
/** m past the end of a line, or into the mouth of a culvert, over which its channel is gone */
const END = 1.5
/** ground this little over the water is still over it */
const DRY = 0.06

export interface Bed {
  id: string
  bed: number
  rock: string | null
  n: number
  /** per station: x, z, level, half width */
  at: Float64Array
  /** per station: four heights over the water on the left of the flow, four on the right */
  banks: Float32Array
  /** 0 to 9 */
  rough: Uint8Array
  /** m of fall per m, per station */
  slope: Float32Array
  /** 1 where the channel is under a fill */
  under: Uint8Array
  /** x0, z0, x1, z1 of its waterlines */
  box: [number, number, number, number]
}

export interface Near {
  /** m to the waterline, negative in the water */
  d: number
  /** 0 in the middle, 1 at the edge */
  q: number
  /** height of the water */
  level: number
  half: number
  bed: number
  rough: number
  slope: number
  /** unit vector pointing away from the middle of the stream */
  ox: number
  oz: number
  line: Bed
  /** segment, and how far along it */
  i: number
  t: number
  left: boolean
  /** 1, falling to 0 past an open end */
  whole: number
}

/** The bake's line as the engine keeps it, or null if its banks were not measured. */
export function bedOf(l: WaterLine): Bed | null {
  const n = l.pts.length
  if (l.culvert || n < 2 || !l.banks || l.banks.length !== n * 8) return null
  const at = new Float64Array(n * 4), banks = new Float32Array(n * 8), rough = new Uint8Array(n), slope = new Float32Array(n), under = new Uint8Array(n)
  const box: Bed['box'] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n; i++) {
    const p = l.pts[i]
    at[i * 4] = p[0]
    at[i * 4 + 1] = -p[1]
    at[i * 4 + 2] = p[2]
    at[i * 4 + 3] = Math.max(0.3, (p[3] ?? l.width_m) / 2)
    const half = at[i * 4 + 3]
    box[0] = Math.min(box[0], p[0] - half); box[1] = Math.min(box[1], -p[1] - half); box[2] = Math.max(box[2], p[0] + half); box[3] = Math.max(box[3], -p[1] + half)
    rough[i] = (l.rough?.charCodeAt(i) ?? 48) - 48
    const a = l.pts[Math.max(0, i - 2)], b = l.pts[Math.min(n - 1, i + 2)]
    slope[i] = Math.max(0, a[2] - b[2]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1)
  }
  for (let i = 0; i < n * 8; i++) banks[i] = Math.max(DRY, l.banks[i] / 10)
  for (const [a, b] of l.under ?? []) for (let i = a; i <= b && i < n; i++) under[i] = 1
  return { id: l.id, bed: Math.max(0, BEDS.indexOf(l.bed as BedKind)), rock: l.rock ?? null, n, at, banks, rough, slope, under, box }
}

export class StreamBeds {
  readonly beds: Bed[] = []
  /** counts what was added, so that whoever keeps something made from this knows to make it again */
  version = 0
  private readonly cells = new Map<number, number[]>()
  private readonly seen = new Set<string>()

  /** Take a tile's lines (one that crosses several tiles comes with each); returns the box that changed, x0 z0 x1 z1. */
  add(lines: readonly WaterLine[] | null | undefined): [number, number, number, number] | null {
    let box: [number, number, number, number] | null = null
    for (const l of lines ?? []) {
      const id = `${l.id}:${l.pts[0]}`
      if (this.seen.has(id)) continue
      const b = bedOf(l)
      if (!b) continue
      this.seen.add(id)
      const who = this.beds.push(b) - 1
      for (let i = 0; i + 1 < b.n; i++) {
        if (b.under[i] || b.under[i + 1]) continue
        const o = i * 4, r = Math.max(b.at[o + 3], b.at[o + 7]) + REACH
        const x0 = Math.min(b.at[o], b.at[o + 4]) - r, x1 = Math.max(b.at[o], b.at[o + 4]) + r, z0 = Math.min(b.at[o + 1], b.at[o + 5]) - r, z1 = Math.max(b.at[o + 1], b.at[o + 5]) + r
        box = box ? [Math.min(box[0], x0), Math.min(box[1], z0), Math.max(box[2], x1), Math.max(box[3], z1)] : [x0, z0, x1, z1]
        for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let c = Math.floor(z0 / CELL); c <= Math.floor(z1 / CELL); c++) {
          const k = key(a, c), had = this.cells.get(k)
          if (had) had.push(who, i); else this.cells.set(k, [who, i])
        }
      }
    }
    if (box) this.version++
    return box
  }

  /** is there a channel anywhere near? The one question asked of every height in the world, so it is one lookup */
  touches(x: number, z: number): boolean { return this.cells.has(key(Math.floor(x / CELL), Math.floor(z / CELL))) }

  /** every stream within reach of here, each at its nearest place, the nearest first */
  around(x: number, z: number): Near[] {
    const c = this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)))
    if (!c) return []
    const out: Near[] = []
    for (let k = 0; k < c.length; k += 2) {
      const b = this.beds[c[k]], i = c[k + 1], o = i * 4
      const ax = b.at[o], az = b.at[o + 1], dx = b.at[o + 4] - ax, dz = b.at[o + 5] - az, l2 = dx * dx + dz * dz || 1
      const raw = ((x - ax) * dx + (z - az) * dz) / l2, t = Math.min(1, Math.max(0, raw))
      const ex = x - ax - dx * t, ez = z - az - dz * t, q = Math.hypot(ex, ez), half = b.at[o + 3] + (b.at[o + 7] - b.at[o + 3]) * t, d = q - half
      if (d >= REACH) continue
      const at = out.findIndex((n) => n.line === b)
      if (at >= 0 && out[at].d <= d) continue
      // past the end of the line, or in the fill a culvert goes into
      const past = raw < 0 && (i === 0 || b.under[i - 1]) ? -raw : raw > 1 && (i + 2 === b.n || b.under[i + 2]) ? raw - 1 : 0
      const len = Math.sqrt(l2), s = q > 1e-6 ? 1 / q : 0
      const n: Near = {
        d, q: q / half, half, bed: b.bed, line: b, i, t,
        level: b.at[o + 2] + (b.at[o + 6] - b.at[o + 2]) * t,
        rough: b.rough[i], slope: b.slope[i],
        ox: s ? ex * s : -dz / len, oz: s ? ez * s : dx / len,
        // z points south, so what is left of the flow has the other sign than on paper
        left: dx * (z - az) - dz * (x - ax) < 0,
        whole: Math.max(0, 1 - (past * len) / END),
      }
      if (at >= 0) out[at] = n; else out.push(n)
    }
    return out.length > 1 ? out.sort((p, q) => p.d - q.d) : out
  }

  /** the nearest stream within reach, or null */
  near(x: number, z: number): Near | null { return this.around(x, z)[0] ?? null }

  /**
   * The height of the ground here, which is `h` without the stream. `keep` is how much of `h` stays whatever the
   * stream says: 1 on ground a road was graded into.
   */
  carve(x: number, z: number, h: number, keep = 0): number {
    if (keep >= 1) return h
    const all = this.around(x, z)
    if (!all.length) return h
    let sum = 0, by = 0
    for (const n of all) {
      // where two streams meet the nearer one decides, over a couple of metres
      const w = Math.min(1, Math.max(0, 1 - (n.d - all[0].d) / 2)) * Math.min(1, (REACH - n.d) / 3 + 1e-4)
      if (w <= 0) continue
      sum += w * (heightBy(n, h) - h) * n.whole
      by += w
    }
    return by > 0 ? h + (sum / by) * (1 - keep) : h
  }
}

/** the ground at a place beside or in one stream; `h` is what it goes back to at the end of the channel */
function heightBy(n: Near, h: number): number {
  if (n.d <= 0) return n.level - depthAt(midDepth(n.half * 2, n.bed), n.q)
  const b = n.line.banks, o = n.i * 8 + (n.left ? 0 : 4)
  let k = 0
  while (k < 3 && n.d > BANK_AT[k]) k++
  const read = (j: number) => (j < 0 ? 0 : b[o + j] + (b[o + 8 + j] - b[o + j]) * n.t)
  const from = k ? BANK_AT[k - 1] : 0, up = read(k - 1) + (read(k) - read(k - 1)) * ((n.d - from) / (BANK_AT[k] - from))
  const out = Math.min(1, Math.max(0, (n.d - BANK_AT[2]) / (REACH - BANK_AT[2])))
  return (n.level + up) * (1 - out) + h * out
}

/** how much of the ground here is the stream's own (1 in the water, 0 up the bank), for what it looks like */
export function bedShare(n: Near): number {
  const to = [1.2, 2, 3, 4][n.bed]
  return n.whole * Math.min(1, Math.max(0, 1 - (n.d - 0.5) / (to - 0.5)))
}

/** What a person said about the streams of an area (world/adjust.ts): what they run over, and how wide. */
export function dressLines(lines: readonly WaterLine[] | null | undefined, said: (x: number, y: number) => { bed: string | null; width: number }): void {
  for (const l of lines ?? []) {
    const m = l.pts[l.pts.length >> 1]
    const bed = said(m[0], m[1]).bed
    if (bed && (BEDS as readonly string[]).includes(bed)) l.bed = bed as BedKind
    for (const p of l.pts) {
      const w = said(p[0], p[1]).width
      if (w !== 1) p[3] = Math.max(0.6, (p[3] ?? l.width_m) * w)
    }
  }
}
