// STAIRS, by rule: where a building's one staircase stands, what it looks like and what of it is solid.
//
// A flight stands against a wall, the same place on every storey, so each climbs over the one below it
// and a floor has one well. From the top of a flight you walk back beside the rail to the foot of the
// next. Steep as such a building has them: a house's are steeper than an office's.
//
// Feet and wheels are held up by a plain slope through the middle of the steps (`ramp`), which nobody
// sees; the steps are only drawn.
//
// Pure: no THREE, no DOM. Site metres; `yaw` is the way up, 0 north, growing to the east.
import { inRing } from '../footprintmask'
import type { CutBox } from './cut'
import type { P2 } from './doorplan'

export interface Stair {
  /** the rooms it joins, as indices */
  from: number
  to: number
  /** the middle of its foot */
  at: P2
  yaw: number
  w: number
  run: number
  z0: number
  z1: number
  /** the side with the rail, seen going up: 1 right, -1 left. The other is a wall */
  open: 1 | -1
  /** does another stand on top of it, or under it */
  above: boolean
  below: boolean
}

type P3 = [number, number, number]
type RGB = [number, number, number]
/** a flat face: its corners, the way it looks, its colour */
export interface StairFace { v: P3[]; n: P3; colour: RGB }

/** m kept clear at each end, and beside it for the way back round */
export const LANDING = 0.95
const BESIDE = 0.85
const RAIL = 0.92, THICK = 0.2

export interface StairSize { w: number; riser: number; tread: number }
export const HOME_STAIR: StairSize = { w: 1.0, riser: 0.19, tread: 0.25 }
export const PUBLIC_STAIR: StairSize = { w: 1.3, riser: 0.175, tread: 0.28 }

/** steps up, counting the last one onto the floor */
const stepsIn = (rise: number, riser: number): number => Math.max(2, Math.round(rise / riser))
export const runFor = (rise: number, s: StairSize): number => (stepsIn(rise, s.riser) - 1) * s.tread

/** a point `u` to the right of its middle going up and `v` along it from its foot */
export const onStair = (s: Pick<Stair, 'at' | 'yaw'>, u: number, v: number): P2 => {
  const sn = Math.sin(s.yaw), c = Math.cos(s.yaw)
  return [s.at[0] + sn * v + c * u, s.at[1] + c * v - sn * u]
}

/**
 * The best place along the walls for a flight this long, or null when there is none: the foot a few steps
 * in from the door, off the windows, with a way round it. `shut` are outlines it may not touch.
 */
export function placeStair(ring: P2[], shut: P2[][], doors: readonly { at: P2; yaw: number; w: number }[], windows: readonly { at: P2; w: number }[], w: number, run: number): Pick<Stair, 'at' | 'yaw' | 'open'> | null {
  let best: Pick<Stair, 'at' | 'yaw' | 'open'> | null = null, least = Infinity
  const long = run + 2 * LANDING
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len < long) continue
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len
    const n = Math.min(40, Math.floor((len - long) / 0.4))
    // the room is on the left of its own outline
    for (const way of [1, -1] as const) for (let k = 0; k <= n; k++) {
      const foot = LANDING + (n ? ((len - long) * k) / n : 0), t = way > 0 ? foot : len - foot
      const s = { at: [a[0] + ux * t - uy * (w / 2), a[1] + uy * t + ux * (w / 2)] as P2, yaw: Math.atan2(ux * way, uy * way), open: (way > 0 ? -1 : 1) as 1 | -1 }
      // from the wall to the far side of the way round
      const u0 = -s.open * (w / 2 - 0.04), u1 = s.open * (w / 2 + BESIDE), nv = Math.ceil(long / 0.45)
      let ok = true
      for (let j = 0; ok && j <= nv; j++) for (const f of [0, 0.35, 0.7, 1]) {
        const p = onStair(s, u0 + (u1 - u0) * f, -LANDING + 0.04 + ((long - 0.08) * j) / nv)
        if (!inRing(ring, p[0], p[1]) || shut.some((h) => inRing(h, p[0], p[1]))) { ok = false; break }
      }
      if (!ok) continue
      let c = 0
      for (const d of doors) {
        // nearest point of the flight to where somebody stands who has just come in
        const x = d.at[0] - Math.sin(d.yaw), y = d.at[1] - Math.cos(d.yaw), sn = Math.sin(s.yaw), cs = Math.cos(s.yaw)
        const dx = x - s.at[0], dy = y - s.at[1], v = Math.max(0, Math.min(run, dx * sn + dy * cs)), u = Math.max(-w / 2, Math.min(w / 2, dx * cs - dy * sn))
        const q = onStair(s, u, v)
        if (Math.hypot(q[0] - x, q[1] - y) < d.w / 2 + 0.75) { ok = false; break }
      }
      if (!ok) continue
      if (doors[0]) c += Math.abs(Math.hypot(doors[0].at[0] - s.at[0], doors[0].at[1] - s.at[1]) - 3)
      for (const q of windows) {
        const along = (q.at[0] - a[0]) * ux + (q.at[1] - a[1]) * uy, off = Math.abs((q.at[0] - a[0]) * uy - (q.at[1] - a[1]) * ux)
        const lo = way > 0 ? t : t - run
        if (off < 0.6 && along + q.w / 2 > lo && along - q.w / 2 < lo + run) c += 1.5
      }
      if (c < least) { least = c; best = s }
    }
  }
  return best
}

/** the well it leaves in the floor above and the ceiling under that: right through, to cut with */
export function wellOf(s: Stair): CutBox {
  const p = onStair(s, 0, s.run / 2)
  return { x: p[0], y: 0, z: -p[1], nx: Math.sin(s.yaw), nz: -Math.cos(s.yaw), hw: s.w / 2, hh: 1e5, hd: s.run / 2 }
}

/** an upright bar between two points, square, as faces */
function bar(out: StairFace[], s: Stair, u: number, t: number, a: [number, number, number], b: [number, number, number], colour: RGB): void {
  // a and b: along it, and from how high to how high there
  const h = t / 2, sn = Math.sin(s.yaw), c = Math.cos(s.yaw)
  const p = (du: number, v: number, z: number): P3 => [...onStair(s, u + du, v), z]
  for (const k of [-1, 1]) out.push({ v: [p(k * h, a[0], a[1]), p(k * h, b[0], b[1]), p(k * h, b[0], b[2]), p(k * h, a[0], a[2])], n: [c * k, -sn * k, 0], colour })
  out.push({ v: [p(-h, a[0], a[2]), p(h, a[0], a[2]), p(h, b[0], b[2]), p(-h, b[0], b[2])], n: [0, 0, 1], colour })
  for (const [q, k] of [[a, -1], [b, 1]] as const) out.push({ v: [p(-h, q[0], q[1]), p(h, q[0], q[1]), p(h, q[0], q[2]), p(-h, q[0], q[2])], n: [sn * k, c * k, 0], colour })
}

export function stairFaces(s: Stair, ceiling: number, size: StairSize, c: { tread: RGB; trim: RGB; wall: RGB }): StairFace[] {
  const out: StairFace[] = [], rise = s.z1 - s.z0, n = stepsIn(rise, size.riser), r = rise / n, g = s.run / (n - 1), h = s.w / 2
  const sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), p = (u: number, v: number, z: number): P3 => [...onStair(s, u, v), z]
  const under = (v: number) => (s.below ? s.z0 + (r / g) * v - THICK : s.z0)
  const back: P3 = [-sn, -cs, 0], side = (k: number): P3 => [cs * k, -sn * k, 0]
  for (let i = 0; i < n; i++) {
    const v = i * g, z = s.z0 + i * r
    out.push({ v: [p(-h, v, z), p(h, v, z), p(h, v, z + r), p(-h, v, z + r)], n: back, colour: c.trim })
    if (i === n - 1) break
    out.push({ v: [p(-h, v, z + r), p(h, v, z + r), p(h, v + g, z + r), p(-h, v + g, z + r)], n: [0, 0, 1], colour: c.tread })
    for (const k of [-1, 1]) out.push({ v: [p(k * h, v, under(v)), p(k * h, v + g, under(v + g)), p(k * h, v + g, z + r), p(k * h, v, z + r)], n: side(k), colour: c.wall })
  }
  if (s.below) out.push({ v: [p(-h, 0, under(0)), p(h, 0, under(0)), p(h, s.run, under(s.run)), p(-h, s.run, under(s.run))], n: [0, 0, -1], colour: c.wall })
  else out.push({ v: [p(-h, s.run, s.z0), p(h, s.run, s.z0), p(h, s.run, s.z1), p(-h, s.run, s.z1)], n: [sn, cs, 0], colour: c.wall })
  // the edges of the well, from the ceiling up to the floor over it
  for (const k of [-1, 1]) out.push({ v: [p(k * h, 0, ceiling), p(k * h, s.run, ceiling), p(k * h, s.run, s.z1), p(k * h, 0, s.z1)], n: side(-k), colour: c.trim })
  out.push({ v: [p(-h, 0, ceiling), p(h, 0, ceiling), p(h, 0, s.z1), p(-h, 0, s.z1)], n: [sn, cs, 0], colour: c.trim })
  // the rail up the flight, a post a step, and round the well on the floor it comes out on
  const u = s.open * (h - 0.05), top = (v: number) => s.z0 + r + (r / g) * v
  bar(out, s, u, 0.06, [0, top(0) + RAIL - 0.07, top(0) + RAIL], [s.run, top(s.run) + RAIL - 0.07, top(s.run) + RAIL], c.tread)
  for (let i = 0; i < n - 1; i++) bar(out, s, u, 0.03, [(i + 0.5) * g - 0.015, s.z0 + (i + 1) * r, top((i + 0.5) * g) + RAIL - 0.07], [(i + 0.5) * g + 0.015, s.z0 + (i + 1) * r, top((i + 0.5) * g) + RAIL - 0.07], c.trim)
  const over = s.open * (h + 0.05), m = Math.ceil(s.run / 0.28)
  bar(out, s, over, 0.06, [0, s.z1 + RAIL - 0.07, s.z1 + RAIL], [s.run, s.z1 + RAIL - 0.07, s.z1 + RAIL], c.tread)
  for (let i = 0; i <= m; i++) { const v = 0.015 + ((s.run - 0.03) * i) / m; bar(out, s, over, 0.03, [v - 0.015, s.z1, s.z1 + RAIL - 0.07], [v + 0.015, s.z1, s.z1 + RAIL - 0.07], c.trim) }
  if (!s.above) {
    bar(out, s, 0, s.w + 0.1, [-0.08, s.z1 + RAIL - 0.07, s.z1 + RAIL], [-0.02, s.z1 + RAIL - 0.07, s.z1 + RAIL], c.tread)
    const k = Math.ceil(s.w / 0.28)
    for (let i = 0; i <= k; i++) bar(out, s, -h + (s.w * i) / k, 0.03, [-0.065, s.z1, s.z1 + RAIL - 0.07], [-0.035, s.z1, s.z1 + RAIL - 0.07], c.trim)
  }
  return out
}

/** what carries whoever goes up it: one slope, from half a step before its foot to the floor above */
export function ramp(s: Stair, size: StairSize): P3[] {
  const h = s.w / 2, p = (u: number, v: number, z: number): P3 => [...onStair(s, u, v), z]
  return [p(-h, -size.tread / 2, s.z0), p(h, -size.tread / 2, s.z0), p(h, s.run, s.z1), p(-h, s.run, s.z1)]
}

/** its rails, and what is under the lowest of them, as upright boxes (`Solid` in rooms.ts) */
export function stairSolids(s: Stair): { x: number; y: number; hx: number; hy: number; z0: number; z1: number; yaw: number }[] {
  const out: ReturnType<typeof stairSolids> = [], h = s.w / 2, rise = s.z1 - s.z0, yaw = Math.PI / 2 - s.yaw
  const box = (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number) => { const q = onStair(s, (u0 + u1) / 2, (v0 + v1) / 2); out.push({ x: q[0], y: q[1], hx: (v1 - v0) / 2, hy: (u1 - u0) / 2, z0, z1, yaw }) }
  const rail = (at: number): [number, number] => (s.open > 0 ? [at, at + 0.05] : [-at - 0.05, -at])
  const N = 5
  for (let i = 0; i < N; i++) {
    const v0 = (s.run * i) / N, v1 = (s.run * (i + 1)) / N
    box(...rail(h - 0.05), v0, v1, s.below ? s.z0 + (rise * i) / N - THICK : s.z0, s.z0 + (rise * (i + 1)) / N + RAIL)
  }
  box(...rail(h), 0, s.run, s.z1 - THICK, s.z1 + RAIL)
  if (!s.above) box(-h, h, -0.08, -0.02, s.z1 - THICK, s.z1 + RAIL)
  // under the lowest is a cupboard nobody goes into
  if (!s.below) box(-h, h, s.run - 0.06, s.run - 0.01, s.z0, s.z1 - THICK)
  return out
}
