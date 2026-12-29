// WHERE THE BAYS GO in a car park: whole rows, back to back, facing an aisle, all on one axis.
//
// The rows used to be laid along each mapped aisle, segment by segment. OSM's aisles are drawn by
// hand, a bend here and a few degrees there, so every segment painted bays at its own angle, the
// next one's were refused for overlapping, and what was left was a scatter of single white lines.
//
// A real lot is a module repeated: row, aisle, row, and the next row's back against this one's. So
// the module is fitted to the lot as a whole: one axis (the lot's own long side), and of the places
// the first row could start, the one that fits the most bays around the ways already there.

import { drain } from './budget'
import { insideIndex, type P2 } from './planindex'

export type { P2 }

export interface LayoutOpts {
  /** bay width along the row, bay depth, clear width of an aisle, metres */
  w: number
  d: number
  aisle: number
  /** true where a bay may not stand for reasons outside the lot: a street, a way through it */
  blocked: (x: number, z: number) => boolean
  /** the mapped ways through the lot; their direction is the lot's when there is enough of them */
  ways?: P2[][]
  /** lots under this get no planted islands, m² */
  islandM2?: number
}

export interface Bay { x: number; z: number; /** unit, from the aisle into the bay */ dx: number; dz: number; /** nobody drives in from behind: the bay ends at a kerb or a fence */ open: boolean }
export interface Layout {
  /** the row's direction */
  ux: number
  uz: number
  bays: Bay[]
  /** painted lines, [ax, az, bx, bz] */
  lines: [number, number, number, number][]
  /** planted, kerbed: centre, half length along the row, half length across it */
  islands: { x: number; z: number; a: number; b: number }[]
}

const inside = (poly: P2[], x: number, z: number): boolean => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

/** The direction most of these lines run in, read modulo a right angle and weighted by length. */
export function axisOf(lines: P2[][], closed: boolean): { angle: number; length: number } {
  // four times the angle: 0° and 90° add up, 45° cancels
  let c = 0, s = 0, length = 0
  const segs: [number, number][] = []
  for (const l of lines) for (let i = closed ? 0 : 1; i < l.length; i++) {
    const p = l[(i + l.length - 1) % l.length], q = l[i]
    const dx = q[0] - p[0], dz = q[1] - p[1], n = Math.hypot(dx, dz)
    if (n < 1e-6) continue
    const a = Math.atan2(dz, dx)
    // long sides decide: a corner cut and a kerb's curve are many short ones
    c += n * n * Math.cos(4 * a)
    s += n * n * Math.sin(4 * a)
    length += n
    segs.push([a, n])
  }
  const a = Math.atan2(s, c) / 4
  // of the two at a right angle, the one more of the length runs along
  let along = 0, across = 0
  for (const [b, n] of segs) { along += n * Math.abs(Math.cos(b - a)); across += n * Math.abs(Math.sin(b - a)) }
  return { angle: along >= across ? a : a + Math.PI / 2, length }
}

const MIN_RUN = 3
/** a drive is left across the end of every row in a lot at least this long */
const THROUGH_M = 45
/** bays between one planted island and the next */
const ISLAND_EVERY = 14

/** The whole layout in one call. */
export const layoutLot = (...a: Parameters<typeof layoutLotSteps>): Layout => drain(layoutLotSteps(...a))
export function* layoutLotSteps(ring: P2[], holes: P2[][], o: LayoutOpts): Generator<void, Layout> {
  const none: Layout = { ux: 1, uz: 0, bays: [], lines: [], islands: [] }
  if (ring.length < 3) return none
  const rim = axisOf([ring], true)
  const way = o.ways?.length ? axisOf(o.ways, false) : null
  const base = way && way.length > 60 ? way.angle : rim.angle
  const inLot = insideIndex([ring, ...holes], (x, z) => inside(ring, x, z) && !holes.some((h) => inside(h, x, z)))
  let best: { n: number; rows: Row[]; ux: number; uz: number; u: (i: number) => number } | null = null
  const pitch = 2 * o.d + o.aisle
  let area = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  area = Math.abs(area) / 2

  interface Row { /** across-row coordinate of the aisle side, and which way the bay points */ v: number; s: 1 | -1; runs: [number, number][]; double: boolean }
  for (const turn of [0, Math.PI / 2]) {
    const ux = Math.cos(base + turn), uz = Math.sin(base + turn), px = -uz, pz = ux
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const [x, z] of ring) {
      const u = x * ux + z * uz, v = x * px + z * pz
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v)
    }
    const at = (u: number, v: number): [number, number] => [u * ux + v * px, u * uz + v * pz]
    const free = (u: number, v: number) => { const [x, z] = at(u, v); return inLot(x, z) && !o.blocked(x, z) }
    const drivable = (u: number, v: number) => { const [x, z] = at(u, v); return inLot(x, z) }
    const cols = Math.floor((u1 - u0) / o.w)
    const uAt = (i: number) => u0 + ((u1 - u0) - cols * o.w) / 2 + i * o.w
    // the phase of the module, against either side of the lot and in steps between
    const phases = 12
    for (let q = 0; q < phases; q++) {
      const rows: Row[] = []
      let n = 0
      for (let a = v0 - pitch + (q * pitch) / phases; a < v1; a += pitch) {
        // the aisle is a … a + aisle; a row on either side of it
        for (const s of [1, -1] as const) {
          const v = s > 0 ? a + o.aisle : a
          if ((s > 0 ? v + o.d < v0 : v < v0) || (s > 0 ? v > v1 : v - o.d > v1)) continue
          const ok: boolean[] = []
          for (let i = 0; i < cols; i++) {
            if (i % 8 === 7) yield
            const l = uAt(i), r = l + o.w
            ok.push([l + 0.15, (l + r) / 2, r - 0.15].every((u) => free(u, v + s * 0.2) && free(u, v + s * (o.d - 0.1)) && free(u, v + (s * o.d) / 2))
              && drivable((l + r) / 2, v - s * o.aisle * 0.8))
          }
          yield
          const runs: [number, number][] = []
          for (let i = 0; i < cols;) {
            if (!ok[i]) { i++; continue }
            let j = i
            while (j < cols && ok[j]) j++
            // somewhere to turn out of the aisle, at the ends of a row in a lot with room for it
            let lo = i, hi = j
            if (u1 - u0 > THROUGH_M && !free(uAt(lo) - o.aisle * 0.75, v - (s * o.aisle) / 2) && drivable(uAt(lo) + o.w, v + s * (o.d + o.aisle * 0.5))) lo += 2
            if (u1 - u0 > THROUGH_M && !free(uAt(hi) + o.aisle * 0.75, v - (s * o.aisle) / 2) && drivable(uAt(hi) - o.w, v + s * (o.d + o.aisle * 0.5))) hi -= 2
            if (hi - lo >= MIN_RUN) { runs.push([lo, hi]); n += hi - lo }
            i = j
          }
          if (runs.length) rows.push({ v, s, runs, double: false })
        }
      }
      // rows along the long side are what a lot has; across it only when that fits clearly more
      const worth = n * (turn ? 1 : 1.15)
      if (!best || worth > best.n) best = { n: worth, rows, ux, uz, u: uAt }
    }
  }
  if (!best || !best.rows.length) return none
  const { ux, uz, rows, u: uAt } = best
  const px = -uz, pz = ux
  const at = (u: number, v: number): [number, number] => [u * ux + v * px, u * uz + v * pz]
  const out: Layout = { ux, uz, bays: [], lines: [], islands: [] }
  const big = area >= (o.islandM2 ?? 2500)
  const near = (a: number, b: number) => Math.abs(a - b) < 0.2
  for (const r of rows) r.double = rows.some((q) => q.s === -r.s && near(q.v + q.s * o.d, r.v + r.s * o.d))
  const line = (a: [number, number], b: [number, number]) => out.lines.push([a[0], a[1], b[0], b[1]])
  for (const r of rows) {
    const back = r.v + r.s * o.d
    const twin = r.double ? rows.find((q) => q.s === -r.s && near(q.v + q.s * o.d, back)) : undefined
    const twinHas = (i: number) => !!twin?.runs.some(([a, b]) => i >= a && i < b)
    for (const [i0, i1] of r.runs) {
      // planted ends, and one in the middle of a long row
      const isle = new Set<number>()
      if (big && i1 - i0 >= 8) {
        isle.add(i0); isle.add(i1 - 1)
        const parts = Math.round((i1 - i0) / ISLAND_EVERY)
        for (let k = 1; k < parts; k++) isle.add(i0 + Math.round(((i1 - i0 - 1) * k) / parts))
      }
      for (let i = i0; i < i1; i++) {
        const l = uAt(i)
        if (isle.has(i)) {
          const [x, z] = at(l + o.w / 2, r.v + r.s * (o.d / 2 + 0.2))
          out.islands.push({ x, z, a: o.w / 2 - 0.2, b: o.d / 2 - 0.2 })
          continue
        }
        const [x, z] = at(l + o.w / 2, r.v + (r.s * o.d) / 2)
        out.bays.push({ x, z, dx: px * r.s, dz: pz * r.s, open: !twinHas(i) })
        line(at(l, r.v), at(l, back))
        if (i + 1 === i1 || isle.has(i + 1)) line(at(l + o.w, r.v), at(l + o.w, back))
        if (r.s > 0 && twinHas(i)) line(at(l, back), at(l + o.w, back))
      }
    }
  }
  return out
}
