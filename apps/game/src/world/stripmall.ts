// Long low buildings on a slope, and the suburban strip of shops.
//
// A row of shops is built the way its lot falls. One box with one floor has its uphill doors in the
// lawn and its downhill ones at chest height, so a long building is cut across into SECTIONS, each on
// its own floor with its own roof: the row steps down the hill. The cuts are where the ground says.
//
// And a strip in an American suburb is seldom a flat box. Rich's photo of the one at Davidsonville and
// Annapolis Road is the common kind: a shingled roof along the front, a gable over the end units and
// here and there between, lap siding over a white band with shallow arches, brick piers, and a covered
// walk with the glass set back behind it. `planVillage` lays one out over a footprint; `villageFaces`
// turns the plan into faces. Every number that varies comes from the building's own seed.
//
// NO THREE AND NO DOM: the plan is made where the ground can be asked, the faces in the worker.
// Site metres throughout: x east, y north, z up.

export type P2 = [number, number]
export type P3 = [number, number, number]
type RGB = [number, number, number]
type GroundAt = (x: number, y: number) => number | null

const area2 = (r: P2[]) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1] } return a }
/** the ring counter-clockwise, so that a wall's outward side is its right */
export const ccw = (r: P2[]): P2[] => (area2(r) < 0 ? [...r].reverse() : r)

/** A footprint in the frame of its front: `u` runs along it, left to right as read from the street, `n` out of it. */
export interface FrontFrame { o: P2; u: P2; n: P2; /** how long, how deep */ L: number; D: number }

/** The long side that looks at the street, as a frame; `yaw` is the long axis in degrees from east. */
export function frontFrame(ring: P2[], yaw: number, street: P2 | null): FrontFrame {
  const a = (yaw * Math.PI) / 180
  let u: P2 = [Math.cos(a), Math.sin(a)]
  const c: P2 = [0, 0]
  for (const p of ring) { c[0] += p[0] / ring.length; c[1] += p[1] / ring.length }
  const n: P2 = [u[1], -u[0]]
  if (street && (street[0] - c[0]) * n[0] + (street[1] - c[1]) * n[1] < 0) { u = [-u[0], -u[1]]; n[0] = -n[0]; n[1] = -n[1] }
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
  for (const [x, y] of ring) {
    const s = x * u[0] + y * u[1], t = x * n[0] + y * n[1]
    u0 = Math.min(u0, s); u1 = Math.max(u1, s); v0 = Math.min(v0, t); v1 = Math.max(v1, t)
  }
  return { o: [u[0] * u0 + n[0] * v1, u[1] * u0 + n[1] * v1], u, n, L: u1 - u0, D: v1 - v0 }
}
export const inFrame = (f: FrontFrame, s: number, out: number): P2 => [f.o[0] + f.u[0] * s + f.n[0] * out, f.o[1] + f.u[1] * s + f.n[1] * out]
const alongOf = (f: FrontFrame, p: P2) => (p[0] - f.o[0]) * f.u[0] + (p[1] - f.o[1]) * f.u[1]
const outOf = (f: FrontFrame, p: P2) => (p[0] - f.o[0]) * f.n[0] + (p[1] - f.o[1]) * f.n[1]

/** The part of a ring where `side(p) <= 0` (Sutherland and Hodgman). */
export function clipRing(ring: P2[], side: (p: P2) => number): P2[] {
  const out: P2[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], da = side(a), db = side(b)
    if (da <= 0) out.push(a)
    if (da < 0 !== db < 0 && Math.abs(da - db) > 1e-9 && da !== 0 && db !== 0) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) }
  }
  return out.filter((p, i) => { const q = out[(i + 1) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.02 })
}

/**
 * Where a front of length `L` is cut so that no section's ground falls more than `fall`: each cut stands
 * where another share of the whole climb has been spent, and no section is shorter than `least`.
 */
export function stepCuts(L: number, z: (s: number) => number, fall: number, least: number): number[] {
  const n = Math.max(1, Math.round(L / 2)), at = Array.from({ length: n + 1 }, (_, i) => (L * i) / n), zs = at.map(z)
  let lo = Infinity, hi = -Infinity
  for (const v of zs) { lo = Math.min(lo, v); hi = Math.max(hi, v) }
  if (hi - lo <= fall) return [0, L]
  const spent = [0]
  for (let i = 1; i <= n; i++) spent.push(spent[i - 1] + Math.abs(zs[i] - zs[i - 1]))
  const k = Math.min(Math.floor(L / least), Math.ceil(spent[n] / fall - 1e-6))
  const cuts = [0]
  for (let j = 1; j < k; j++) {
    const want = (spent[n] * j) / k
    let i = 1
    while (i < n && spent[i] < want) i++
    const f = (want - spent[i - 1]) / Math.max(1e-6, spent[i] - spent[i - 1])
    const s = at[i - 1] + (at[i] - at[i - 1]) * f
    cuts.push(Math.min(L - least * (k - j), Math.max(cuts[j - 1] + least, s)))
  }
  return [...cuts, L]
}

/** The footprint cut across its front at `cuts`. */
export function sectionRings(ring: P2[], f: FrontFrame, cuts: number[]): P2[][] {
  const out: P2[][] = []
  for (let i = 1; i < cuts.length; i++) {
    let r = i > 1 ? clipRing(ring, (p) => cuts[i - 1] - alongOf(f, p)) : ring
    if (i < cuts.length - 1) r = clipRing(r, (p) => alongOf(f, p) - cuts[i])
    if (r.length >= 3 && Math.abs(area2(r)) > 8) out.push(r)
  }
  return out
}

/**
 * For each wall of a ring, a straight line along it that the ground nowhere rises above, as its height at
 * the wall's two ends: what the facade shader holds a window's foot against.
 */
export function wallGrounds(ring: P2[], ground: GroundAt): P2[] {
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.min(24, Math.ceil(l / 2.5)))
    // at the wall and half a metre out: the lawn or the pavement meets it somewhere between
    const nx = ((b[1] - a[1]) / (l || 1)) * 0.5, ny = (-(b[0] - a[0]) / (l || 1)) * 0.5
    const g: number[] = []
    for (let k = 0; k <= n; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / n, y = a[1] + ((b[1] - a[1]) * k) / n
      const v = [ground(x, y), ground(x + nx, y + ny)].filter((q): q is number => q !== null && Number.isFinite(q))
      g.push(v.length ? Math.max(...v) : NaN)
    }
    const ok = g.map((v, k) => [k / n, v] as P2).filter(([, v]) => !Number.isNaN(v))
    if (!ok.length) return [-1e4, -1e4]
    let mt = 0, mv = 0
    for (const [t, v] of ok) { mt += t / ok.length; mv += v / ok.length }
    let stt = 0, stv = 0
    for (const [t, v] of ok) { stt += (t - mt) ** 2; stv += (t - mt) * (v - mv) }
    const k = stt > 0 ? stv / stt : 0
    let up = 0
    for (const [t, v] of ok) up = Math.max(up, v - (mv + k * (t - mt)))
    return [mv - k * mt + up, mv + k * (1 - mt) + up]
  })
}

// ---- the village strip ---------------------------------------------------------------------------

/** how far back the glass stands under the roof, and how far the walk runs out past the roof line */
export const WALK_IN = 2.4, WALK_OUT = 1.6
const KERB = 0.14, CLEAR = 2.85, TRIM = 0.42, FASCIA = 1.2, EAVE = 0.45, PITCH = 0.62, GABLE_OUT = 0.2

export interface Unit { u0: number; u1: number; /** its floor */ floor: number }
export interface Block { u0: number; u1: number; /** the underside of the covered walk */ soffit: number; eave: number; rise: number; /** middles of its front gables */ gables: number[]; units: Unit[] }
export interface VillagePlan {
  f: FrontFrame
  blocks: Block[]
  /** the walk's top at each pier line */
  walk: P2[]
  foot: number
  gableW: number
  arched: boolean
  round: boolean
  siding: RGB; brick: RGB; roof: RGB
  seed: number
}

const SIDING: RGB[] = [[0.80, 0.72, 0.58], [0.86, 0.82, 0.72], [0.70, 0.72, 0.70], [0.74, 0.66, 0.55], [0.62, 0.68, 0.72], [0.88, 0.86, 0.82]]
const BRICK: RGB[] = [[0.62, 0.38, 0.30], [0.55, 0.32, 0.26], [0.68, 0.47, 0.36], [0.50, 0.30, 0.26]]
const SHINGLE: RGB[] = [[0.34, 0.27, 0.23], [0.30, 0.28, 0.27], [0.40, 0.31, 0.25], [0.27, 0.30, 0.30]]
const WHITE: RGB = [0.88, 0.88, 0.85], CONCRETE: RGB = [0.70, 0.68, 0.64]
const frac = (x: number) => x - Math.floor(x)

export interface StripFacts { area: number; height: number; tags?: Record<string, string> | null; /** another building stands against it: a city street, not a car park */ attached: boolean }

/** Is this footprint a row of shops at all: long, low, and as deep as a shop? */
export function isStrip(ring: P2[], f: FrontFrame, facts: StripFacts): boolean {
  return facts.area > 380 && facts.area < 6000 && facts.height < 9.5 && f.L >= 26 && f.D >= 9 && f.D <= 40 && f.L / f.D >= 1.6 && Math.abs(area2(ring)) / 2 > 0.72 * f.L * f.D && !facts.attached
}

/** ... and is it the shingled kind? The map's word for its roof decides, then the lidar's; without either, its own number. */
export function isVillage(seed: number, tags?: Record<string, string> | null, measured?: 'flat' | 'pitched' | 'front' | null): boolean {
  const roof = tags?.['roof:shape']
  if (roof) return roof !== 'flat'
  if (/supermarket|warehouse|industrial/.test(tags?.building ?? '') || /supermarket|doityourself|furniture|wholesale/.test(tags?.shop ?? '')) return false
  if (measured) return measured !== 'flat'
  return frac(seed * 17.31) < 0.62
}

export function planVillage(ring: P2[], f: FrontFrame, height: number, ground: GroundAt, seed: number): VillagePlan | null {
  // the walk lies on whatever ground is highest across it
  let foot = Infinity
  const across = (s: number) => {
    let z = -Infinity
    for (const out of [WALK_OUT, 0.4, -1, -WALK_IN]) {
      const p = inFrame(f, s, out), g = ground(p[0], p[1])
      if (g !== null && Number.isFinite(g)) z = Math.max(z, g)
    }
    return z
  }
  for (const p of ring) { const g = ground(p[0], p[1]); if (g !== null && Number.isFinite(g)) foot = Math.min(foot, g) }
  const piers = Math.max(3, Math.round(f.L / (5.2 + 1.8 * frac(seed * 5.77))))
  const lines = Array.from({ length: piers + 1 }, (_, i) => (f.L * i) / piers)
  const raw = lines.map(across)
  if (raw.some((v) => !Number.isFinite(v)) || !Number.isFinite(foot)) return null
  for (const v of raw) foot = Math.min(foot, v)
  const walk = lines.map((s, i) => {
    // a hump between two piers is ground too
    const mids = [i > 0 ? across((lines[i - 1] + s) / 2) : -Infinity, i < piers ? across((s + lines[i + 1]) / 2) : -Infinity]
    const chord = Math.max(...mids.map((m, k) => (Number.isFinite(m) ? m - (raw[k ? i + 1 : i - 1] + raw[i]) / 2 : 0)), 0)
    return [s, raw[i] + chord + KERB] as P2
  })
  // the roof steps where the walk has fallen about a metre, and always at a pier
  const zAt = (s: number) => { const i = Math.min(piers - 1, Math.max(0, Math.floor((s / f.L) * piers))), t = (s - lines[i]) / (lines[i + 1] - lines[i]); return walk[i][1] + (walk[i + 1][1] - walk[i][1]) * t }
  const cuts = [...new Set(stepCuts(f.L, zAt, 1.05, 14).map((s) => Math.round((s / f.L) * piers)))]
  const rise = Math.min(3.1, Math.max(2.1, height - CLEAR - TRIM - FASCIA + 0.9), f.D * 0.3)
  const gableW = Math.min(9.5, Math.max(6.2, (2 * rise) / (0.66 + 0.16 * frac(seed * 3.1))))
  const blocks: Block[] = []
  for (let k = 1; k < cuts.length; k++) {
    const [i0, i1] = [cuts[k - 1], cuts[k]]
    if (i1 <= i0) continue
    let top = -Infinity
    for (let i = i0; i <= i1; i++) top = Math.max(top, walk[i][1])
    const soffit = top + CLEAR, u0 = lines[i0], u1 = lines[i1]
    blocks.push({ u0, u1, soffit, eave: soffit + TRIM + FASCIA, rise, gables: [], units: Array.from({ length: i1 - i0 }, (_, j) => ({ u0: lines[i0 + j], u1: lines[i0 + j + 1], floor: Math.max(walk[i0 + j][1], walk[i0 + j + 1][1]) })) })
  }
  // a gable over each end of the row, and between them every thirty metres or so
  const half = gableW / 2 + 0.3, n = Math.max(1, Math.round(f.L / (24 + 9 * frac(seed * 11.3))))
  const want = Array.from({ length: n + 1 }, (_, i) => half + ((f.L - 2 * half) * i) / n)
  for (const s of f.L > gableW * 2.6 ? want : [f.L / 2]) {
    const b = blocks.find((q) => s >= q.u0 && s <= q.u1)
    if (!b || b.u1 - b.u0 < 2 * half) continue
    const at = Math.min(b.u1 - half, Math.max(b.u0 + half, s))
    if (b.gables.every((g) => Math.abs(g - at) > gableW + 2)) b.gables.push(at)
  }
  const pick = <V>(l: V[], k: number) => l[Math.floor(frac(seed * k) * l.length)]
  return { f, blocks, walk, foot: foot - 0.6, gableW, arched: frac(seed * 7.7) < 0.7, round: frac(seed * 23.9) < 0.65, siding: pick(SIDING, 41.3), brick: pick(BRICK, 67.1), roof: pick(SHINGLE, 97.7), seed }
}

/** the ground the walk covers, as a ring: nothing grows there */
export function walkRing(p: VillagePlan): P2[] {
  const { f } = p
  return [inFrame(f, 0, -WALK_IN), inFrame(f, 0, WALK_OUT), inFrame(f, f.L, WALK_OUT), inFrame(f, f.L, -WALK_IN)]
}

/** A wall's frame for the facade shader: metres along it at each corner, then its width, height, base and style (massing.ts `pushTri`). */
export interface FaceFrame { s: [number, number, number]; w: number; h: number; base: number; st: [number, number, number, number] }
export type Emit = (a: P3, b: P3, c: P3, colour: RGB, wall?: FaceFrame) => void

const SIDE = 8, SHINGLES = 10, SHOP = 5

/** The plan as triangles, each facing out. `ring` is the whole footprint, counter-clockwise. */
export function villageFaces(p: VillagePlan, ring: P2[], emit: Emit): void {
  const { f, seed } = p
  const P = (s: number, out: number, z: number): P3 => { const q = inFrame(f, s, out); return [q[0], q[1], z] }
  const N = (along: number, out: number, up: number): P3 => [f.u[0] * along + f.n[0] * out, f.u[1] * along + f.n[1] * out, up]
  /** a triangle or a flat polygon, wound to face `n`; `st` is what covers it and `run` its metres along */
  const face = (v: P3[], n: P3, colour: RGB, st?: FaceFrame['st'], run?: (q: P3) => number, w = 0, h = 0, base = p.foot) => {
    const [a, b, c] = v
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    const turn = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2]
    const q = turn < 0 ? [...v].reverse() : v
    for (let i = 1; i + 1 < q.length; i++) emit(q[0], q[i], q[i + 1], colour, st && run ? { s: [run(q[0]), run(q[i]), run(q[i + 1])], w, h, base, st } : undefined)
  }
  const su = (q: P3) => (q[0] - f.o[0]) * f.u[0] + (q[1] - f.o[1]) * f.u[1] + 200
  const so = (q: P3) => (q[0] - f.o[0]) * f.n[0] + (q[1] - f.o[1]) * f.n[1] + 200
  const lap: FaceFrame['st'] = [SIDE, seed, 1, 0]
  const FRONT = N(0, 1, 0), UP: P3 = [0, 0, 1], DOWN: P3 = [0, 0, -1], LEFT = N(-1, 0, 0), RIGHT = N(1, 0, 0), BACK = N(0, -1, 0)
  const box = (s0: number, s1: number, o0: number, o1: number, z0: number, z1: number, colour: RGB, st?: FaceFrame['st']) => {
    face([P(s0, o1, z0), P(s1, o1, z0), P(s1, o1, z1), P(s0, o1, z1)], FRONT, colour, st, su, 1)
    face([P(s0, o0, z0), P(s1, o0, z0), P(s1, o0, z1), P(s0, o0, z1)], BACK, colour, st, su, 1)
    face([P(s0, o0, z0), P(s0, o1, z0), P(s0, o1, z1), P(s0, o0, z1)], LEFT, colour, st, so, 1)
    face([P(s1, o0, z0), P(s1, o1, z0), P(s1, o1, z1), P(s1, o0, z1)], RIGHT, colour, st, so, 1)
    face([P(s0, o0, z1), P(s1, o0, z1), P(s1, o1, z1), P(s0, o1, z1)], UP, colour)
    face([P(s0, o0, z0), P(s1, o0, z0), P(s1, o1, z0), P(s0, o1, z0)], DOWN, colour)
  }

  // the walk: one slab that falls with the ground, a kerb's height over the lot
  for (let i = 1; i < p.walk.length; i++) {
    const [s0, z0] = p.walk[i - 1], [s1, z1] = p.walk[i]
    face([P(s0, -WALK_IN, z0), P(s1, -WALK_IN, z1), P(s1, WALK_OUT, z1), P(s0, WALK_OUT, z0)], UP, CONCRETE)
    face([P(s0, WALK_OUT, z0 - 0.8), P(s1, WALK_OUT, z1 - 0.8), P(s1, WALK_OUT, z1), P(s0, WALK_OUT, z0)], FRONT, CONCRETE)
  }
  for (const [s, z, n] of [[0, p.walk[0][1], LEFT], [f.L, p.walk[p.walk.length - 1][1], RIGHT]] as [number, number, P3][]) face([P(s, -WALK_IN, z - 0.8), P(s, WALK_OUT, z - 0.8), P(s, WALK_OUT, z), P(s, -WALK_IN, z)], n, CONCRETE)

  for (const [bi, b] of p.blocks.entries()) {
    const { u0, u1, soffit, eave, rise } = b, run = rise / PITCH, ridge = eave + rise
    const deck = eave + 0.25, back = EAVE - 2 * run

    // the shops: brick and glass, each unit on its own floor, all their heads in one line
    for (const [i, q] of b.units.entries()) {
      const w = q.u1 - q.u0, h = soffit - 0.3 - q.floor + 1.05, lo = Math.min(...p.walk.filter(([s]) => s > q.u0 - 0.01 && s < q.u1 + 0.01).map(([, z]) => z)) - 0.2
      face([P(q.u0, -WALK_IN, lo), P(q.u1, -WALK_IN, lo), P(q.u1, -WALK_IN, soffit), P(q.u0, -WALK_IN, soffit)], FRONT, p.brick, [SHOP, frac(seed + (bi * 7 + i) * 0.137), h, 3.8], (v) => su(v) - 200 - q.u0, w, h, q.floor)
    }
    face([P(u0, -WALK_IN, soffit), P(u1, -WALK_IN, soffit), P(u1, 0, soffit), P(u0, 0, soffit)], DOWN, WHITE)

    // the piers, from the walk to the band
    const piers = [b.units[0].u0 + 0.3, ...b.units.slice(1).map((q) => q.u0), b.units[b.units.length - 1].u1 - 0.3]
    const zWalk = (s: number) => { let i = 1; while (i < p.walk.length - 1 && p.walk[i][0] < s) i++; const [a, za] = p.walk[i - 1], [c, zc] = p.walk[i]; return za + ((zc - za) * (s - a)) / (c - a) }
    for (const s of piers) {
      const z = zWalk(s)
      box(s - 0.27, s + 0.27, -0.62, -0.08, z - 0.3, soffit, p.brick, lap)
      box(s - 0.33, s + 0.33, -0.68, -0.02, soffit - 0.2, soffit, WHITE)
    }
    // the white band over them, with a shallow arch between each pair
    box(u0, u1, -0.68, 0.05, soffit, soffit + TRIM, WHITE)
    for (let i = 1; i < piers.length; i++) {
      const a = piers[i - 1] + 0.27, c = piers[i] - 0.27, n = p.arched ? 8 : 1
      const drop = (t: number) => (p.arched ? 0.06 + 0.42 * (2 * t - 1) ** 2 : 0.24)
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n, s0 = a + (c - a) * t0, s1 = a + (c - a) * t1
        const lo0 = soffit - drop(t0), lo1 = soffit - drop(t1)
        face([P(s0, 0, lo0), P(s1, 0, lo1), P(s1, 0, soffit), P(s0, 0, soffit)], FRONT, WHITE)
        face([P(s0, -0.14, lo0), P(s1, -0.14, lo1), P(s1, 0, lo1), P(s0, 0, lo0)], DOWN, WHITE)
      }
    }
    // the siding over it, where the names go, and its returns round the ends
    face([P(u0, 0, soffit + TRIM), P(u1, 0, soffit + TRIM), P(u1, 0, eave), P(u0, 0, eave)], FRONT, p.siding, lap, (v) => su(v) - 200 - u0, u1 - u0, FASCIA)
    for (const [s, n] of [[u0, LEFT], [u1, RIGHT]] as [number, P3][]) {
      face([P(s, -WALK_IN, soffit), P(s, 0, soffit), P(s, 0, eave), P(s, -WALK_IN, eave)], n, p.siding, lap, so, 1)
      // the end of the roof
      face([P(s, EAVE, eave), P(s, EAVE - run, ridge), P(s, back, eave)], n, p.siding, lap, so, 1)
      const o = s + (n === LEFT ? -0.12 : 0.12)
      face([P(o, EAVE, eave - 0.24), P(o, EAVE - run, ridge - 0.24), P(o, EAVE - run, ridge + 0.03), P(o, EAVE, eave + 0.03)], n, WHITE)
      face([P(o, back, eave - 0.24), P(o, EAVE - run, ridge - 0.24), P(o, EAVE - run, ridge + 0.03), P(o, back, eave + 0.03)], n, WHITE)
    }

    // the roof: up from the eave to a ridge and down behind it to a flat deck, as they are really built
    const tile: FaceFrame['st'] = [SHINGLES, seed, Math.hypot(1, PITCH) / PITCH, 0]
    const up = N(0, PITCH, 1), down = N(0, -PITCH, 1)
    const at = [...b.gables].sort((x, y) => x - y)
    let s = u0 - 0.12
    const strip = (a: number, c: number, from: number) => {
      if (c - a < 0.02) return
      face([P(a, from, eave + (EAVE - from) * PITCH), P(c, from, eave + (EAVE - from) * PITCH), P(c, EAVE - run, ridge), P(a, EAVE - run, ridge)], up, p.roof, tile, su)
      if (from === EAVE) {
        face([P(a, EAVE, eave - 0.2), P(c, EAVE, eave - 0.2), P(c, EAVE, eave + 0.02), P(a, EAVE, eave + 0.02)], FRONT, WHITE)
        face([P(a, 0, eave - 0.2), P(c, 0, eave - 0.2), P(c, EAVE, eave - 0.2), P(a, EAVE, eave - 0.2)], DOWN, WHITE)
      }
    }
    const gw = p.gableW / 2, gh = Math.min(rise - 0.05, gw * 0.76)
    for (const g of at) { strip(s, g - gw, EAVE); strip(g - gw, g + gw, 0); s = g + gw }
    strip(s, u1 + 0.12, EAVE)
    face([P(u0 - 0.12, EAVE - run, ridge), P(u1 + 0.12, EAVE - run, ridge), P(u1 + 0.12, back, eave), P(u0 - 0.12, back, eave)], down, p.roof, tile, su)

    // the gables: siding to a point, white boards up the rakes, a window in the peak
    for (const g of at) {
      const z = soffit + TRIM, o = GABLE_OUT, far = o + 0.42, k = gh / gw
      face([P(g - gw, o, z), P(g + gw, o, z), P(g + gw, o, eave), P(g - gw, o, eave)], FRONT, p.siding, lap, (v) => su(v) - 200 - (g - gw), 2 * gw, eave - z)
      face([P(g - gw, o, eave), P(g + gw, o, eave), P(g, o, eave + gh)], FRONT, p.siding, lap, su, 1)
      for (const e of [-1, 1]) {
        const n = e < 0 ? LEFT : RIGHT
        face([P(g + e * gw, 0, z), P(g + e * gw, o, z), P(g + e * gw, o, eave), P(g + e * gw, 0, eave)], n, p.siding, lap, so, 1)
        // its own two slopes, back to where they run into the roof
        const x = g + e * (gw + 0.35), zl = eave - 0.35 * k, slope = N(e * k, 0, 1), hit = EAVE - gh / PITCH
        face([P(x, far, zl), P(g, far, eave + gh), P(g, hit, eave + gh), P(x, EAVE, zl)], slope, p.roof, [SHINGLES, seed, Math.hypot(1, k) / k, 0], so)
        face([P(x, far, zl - 0.3), P(g, far, eave + gh - 0.3), P(g, far, eave + gh + 0.03), P(x, far, zl + 0.03)], FRONT, WHITE)
        face([P(x, far, zl - 0.3), P(x, o - 0.2, zl - 0.3), P(x, o - 0.2, zl + 0.03), P(x, far, zl + 0.03)], n, WHITE)
        face([P(x, o, zl - 0.02), P(g, o, eave + gh - 0.02), P(g, far, eave + gh - 0.02), P(x, far, zl - 0.02)], N(-e * k, 0, -1), WHITE)
      }
      face([P(g - gw, 0, z), P(g + gw, 0, z), P(g + gw, o, z), P(g - gw, o, z)], DOWN, WHITE)
      const zc = eave + gh * 0.36
      if (p.round) for (const [r, d, c] of [[0.62, 0.03, WHITE], [0.46, 0.05, [0.10, 0.12, 0.14]]] as [number, number, RGB][]) {
        face(Array.from({ length: 14 }, (_, i) => P(g + r * Math.cos((i * Math.PI) / 7), o + d, zc + r * Math.sin((i * Math.PI) / 7))), FRONT, c)
      } else for (const [hw, hh, d, c] of [[0.5, 0.62, 0.03, WHITE], [0.38, 0.5, 0.05, [0.45, 0.45, 0.43]]] as [number, number, number, RGB][]) {
        face([P(g - hw, o + d, zc - hh), P(g + hw, o + d, zc - hh), P(g + hw, o + d, zc + hh), P(g - hw, o + d, zc + hh)], FRONT, c)
      }
    }

    // the body behind: a plain brick box with a flat roof the street never sees
    let body = clipRing(ring, (q) => outOf(f, q) + WALK_IN)
    if (bi > 0) body = clipRing(body, (q) => u0 - alongOf(f, q))
    if (bi < p.blocks.length - 1) body = clipRing(body, (q) => alongOf(f, q) - u1)
    if (body.length < 3) continue
    for (let i = 0; i < body.length; i++) {
      const a = body[i], c = body[(i + 1) % body.length], l = Math.hypot(c[0] - a[0], c[1] - a[1])
      if (Math.abs(outOf(f, a) + WALK_IN) < 0.02 && Math.abs(outOf(f, c) + WALK_IN) < 0.02) continue // the glass is there
      const n: P3 = [(c[1] - a[1]) / l, -(c[0] - a[0]) / l, 0]
      face([[a[0], a[1], p.foot], [c[0], c[1], p.foot], [c[0], c[1], deck + 0.3], [a[0], a[1], deck + 0.3]], n, p.brick, lap, (v) => (v[0] - a[0]) * -n[1] + (v[1] - a[1]) * n[0], l, 0)
    }
  }
}

/** the flat roofs behind the ridges, for whoever has an ear clipper */
export function villageDecks(p: VillagePlan, ring: P2[]): { ring: P2[]; z: number }[] {
  return p.blocks.map((b, i) => {
    let r = clipRing(ring, (q) => outOf(p.f, q) + WALK_IN)
    if (i > 0) r = clipRing(r, (q) => b.u0 - alongOf(p.f, q))
    if (i < p.blocks.length - 1) r = clipRing(r, (q) => alongOf(p.f, q) - b.u1)
    return { ring: r, z: b.eave + 0.25 }
  }).filter((d) => d.ring.length >= 3)
}
