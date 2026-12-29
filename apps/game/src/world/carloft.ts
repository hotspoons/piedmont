// A car body from a page of numbers.
//
// The stand-in car was a side profile pushed across the width: a car from the side and a brick from
// the chase camera, which is where it is looked at. This one is a surface: the plan outline of the
// car (a rounded rectangle) swept up through a height profile, so the flanks, the bumpers and the
// corners between them are one continuous skin with a waist and a shoulder. The wheel arches lift
// its lower edge, the bonnet and boot close its top, and the glasshouse is a second, leaning sweep
// whose corners are the pillars.
//
// Everything that is a PART of the skin (lamps, grille, door seams, windows) is a patch of the same
// surface in another material, so a headlamp wraps round the corner because the corner does.
//
// Nose at +x, up +y, right +z, wheels on y = 0: car.ts's frame. PURE: arrays in, arrays out, no
// THREE, so it can run in a worker and be tested without a GPU.

export type CarPart = 'paint' | 'glass' | 'trim' | 'chrome' | 'head' | 'tail' | 'amber' | 'plate'

export interface CarSpec {
  /** half length and half width of the body, metres */
  halfL: number
  halfW: number
  /** wheel centres along x, tyre radius */
  axleF: number
  axleR: number
  wheelR: number
  /** height of the sill, and the belt line at the nose, the cowl, the rear deck and the tail */
  sill: number
  belt: [number, number, number, number]
  /** where the glasshouse meets the body (front, rear) and where its roof runs (front, rear) */
  cabin: [number, number]
  roof: [number, number]
  roofY: number
  /** half width of the glasshouse at the belt and at the roof */
  cabinW: number
  roofW: number
  /** the middle pillar and the shut lines, as x */
  pillar: number
  seams: number[]
  /** a dark cover over the bed behind the cab */
  cover?: boolean
  /** no windows behind the middle pillar */
  blind?: boolean
}

export const COUPE: CarSpec = {
  halfL: 2.22, halfW: 0.95, axleF: 1.4, axleR: -1.4, wheelR: 0.34, sill: 0.2,
  belt: [0.68, 0.88, 0.95, 0.9], cabin: [0.98, -1.75], roof: [0.18, -0.72], roofY: 1.3, cabinW: 0.8, roofW: 0.58, pillar: -0.62, seams: [0.86, -0.6],
}
export const SEDAN: CarSpec = {
  halfL: 2.38, halfW: 0.92, axleF: 1.42, axleR: -1.38, wheelR: 0.34, sill: 0.22,
  belt: [0.72, 0.95, 1.0, 0.98], cabin: [1.02, -1.62], roof: [0.2, -0.98], roofY: 1.47, cabinW: 0.79, roofW: 0.6, pillar: -0.32, seams: [0.92, -0.3, -1.12],
}
export const SUV: CarSpec = {
  halfL: 2.34, halfW: 0.96, axleF: 1.4, axleR: -1.38, wheelR: 0.38, sill: 0.3,
  belt: [0.92, 1.1, 1.14, 1.14], cabin: [1.12, -2.2], roof: [0.36, -1.88], roofY: 1.72, cabinW: 0.84, roofW: 0.68, pillar: -0.26, seams: [0.95, -0.26, -1.2],
}
export const PICKUP: CarSpec = {
  halfL: 2.95, halfW: 1.015, axleF: 2.0, axleR: -1.65, wheelR: 0.38, sill: 0.42,
  belt: [1.08, 1.2, 1.24, 1.24], cabin: [1.2, -0.95], roof: [0.45, -0.75], roofY: 1.95, cabinW: 0.88, roofW: 0.72, pillar: 0, seams: [1.05, 0, -0.98], cover: true,
}
export const VAN: CarSpec = {
  halfL: 2.75, halfW: 0.98, axleF: 1.75, axleR: -1.55, wheelR: 0.36, sill: 0.32,
  belt: [0.95, 1.25, 1.3, 1.3], cabin: [1.95, -2.66], roof: [1.1, -2.6], roofY: 2.45, cabinW: 0.92, roofW: 0.8, pillar: 0.35, seams: [1.35, 0.35, -0.9], blind: true,
}

export interface CarMesh {
  pos: Float32Array
  norm: Float32Array
  /** the triangles of each part, over the one vertex list */
  parts: Partial<Record<CarPart, Uint32Array>>
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
/** a curve through knots, eased between them */
function curve(knots: [number, number][], x: number): number {
  if (x <= knots[0][0]) return knots[0][1]
  for (let i = 0; i + 1 < knots.length; i++) {
    const [x0, y0] = knots[i], [x1, y1] = knots[i + 1]
    if (x <= x1) return lerp(y0, y1, smooth(x0, x1, x) * 0.5 + 0.5 * ((x - x0) / (x1 - x0)))
  }
  return knots[knots.length - 1][1]
}

interface Station { x: number; z: number; nx: number }

/**
 * The plan outline: a rounded rectangle, walked from the middle of the nose round by the right
 * flank to the tail and back. `xs` are extra points on the flanks (seams, pillars), so an edge
 * falls where a line has to be sharp.
 */
function outline(front: number, rear: number, half: number, rf: number, rr: number, step: number, xs: number[]): Station[] {
  const right: Station[] = []
  const cross = (x: number, w: number, sgn: number) => {
    const n = Math.max(step > 0.5 ? 1 : 2, Math.round(w / (step * 1.6)))
    for (let i = 0; i < n; i++) right.push({ x, z: sgn > 0 ? (w * i) / n : w - (w * i) / n, nx: sgn })
  }
  cross(front, half - rf, 1)
  const arc = (cx: number, r: number, a0: number, a1: number) => {
    const n = Math.max(step > 0.5 ? 2 : 4, Math.round((r * 1.57) / step))
    for (let i = 0; i < n; i++) {
      const a = lerp(a0, a1, i / n)
      right.push({ x: cx + Math.cos(a) * r, z: half - r + Math.sin(a) * r, nx: Math.cos(a) })
    }
  }
  arc(front - rf, rf, 0, Math.PI / 2)
  const flank: number[] = []
  const n = Math.max(4, Math.round((front - rf - rear - rr) / step))
  for (let i = 0; i <= n; i++) flank.push(lerp(front - rf, rear + rr, i / n))
  for (const x of xs) if (x < front - rf - 0.02 && x > rear + rr + 0.02) flank.push(x)
  flank.sort((a, b) => b - a)
  for (let i = 0; i + 1 < flank.length; i++) if (i === 0 || flank[i - 1] - flank[i] > 1e-4) right.push({ x: flank[i], z: half, nx: 0 })
  arc(rear + rr, rr, Math.PI / 2, Math.PI)
  cross(rear, half - rr, -1)
  right.push({ x: rear, z: 0, nx: -1 })
  const left = right.slice(1, -1).reverse().map((s) => ({ ...s, z: -s.z }))
  return [...right, ...left]
}

/** `detail` 1 is the car you drive; 0.35 is one parked at the kerb. */
export function buildCar(s: CarSpec, detail = 1): CarMesh {
  const pos: number[] = []
  const parts: Partial<Record<CarPart, number[]>> = {}
  const step = 0.05 / clamp(detail, 0.04, 1)
  const tri = (part: CarPart, a: number, b: number, c: number) => (parts[part] ??= []).push(a, b, c)
  const quad = (part: CarPart, a: number, b: number, c: number, d: number) => { tri(part, a, b, c); tri(part, a, c, d) }
  const fine = detail > 0.6
  /** seen from across the street: a silhouette, its glass and its lamps */
  const far = detail < 0.3
  /** ... and from across the car park, where a hundred of them stand */
  const speck = detail < 0.1

  const belt = (x: number) => curve([[-s.halfL, s.belt[3]], [-s.halfL + 0.35, s.belt[3] + 0.02], [s.cabin[1] * 0.6, s.belt[2]], [s.cabin[0], s.belt[1]], [s.halfL - 0.55, lerp(s.belt[0], s.belt[1], 0.45)], [s.halfL, s.belt[0]]], x)
  const archR = s.wheelR + 0.065
  const arch = (x: number) => {
    let y = 0
    for (const a of [s.axleF, s.axleR]) { const d = archR * archR - (x - a) ** 2; if (d > 0) y = Math.max(y, s.wheelR + Math.sqrt(d)) }
    return y
  }
  const flare = (x: number) => Math.max(Math.exp(-(((x - s.axleF) / 0.42) ** 2)), Math.exp(-(((x - s.axleR) / 0.42) ** 2)))

  /* ---- the skin: outline x height ---------------------------------------------------------- */
  // v: height 0..1 from the lower edge to the belt; w: share of the half width there; l: of the length
  const PROFILE: [number, number, number][] = fine
    ? [[0, 0.955, 0.962], [0.06, 0.985, 0.985], [0.2, 0.993, 1], [0.34, 0.985, 0.998], [0.38, 0.978, 0.99], [0.55, 0.99, 0.985], [0.7, 1, 0.98], [0.82, 0.994, 0.97], [0.92, 0.972, 0.95], [0.975, 0.945, 0.925], [1, 0.915, 0.9]]
    : speck ? [[0, 0.97, 0.975], [0.6, 0.99, 0.99], [1, 0.915, 0.9]]
    : far ? [[0, 0.97, 0.975], [0.45, 0.99, 0.99], [0.86, 0.985, 0.965], [1, 0.915, 0.9]]
    : [[0, 0.96, 0.965], [0.18, 0.993, 1], [0.5, 0.985, 0.985], [0.8, 0.995, 0.97], [0.94, 0.965, 0.945], [1, 0.915, 0.9]]
  const seamW = 0.005
  const xs = fine ? s.seams.flatMap((x) => [x - seamW, x + seamW]) : []
  for (const a of [s.axleF, s.axleR]) for (const k of fine ? [-1, -0.97, -0.88, -0.7, -0.5, -0.25, 0, 0.25, 0.5, 0.7, 0.88, 0.97, 1] : speck ? [-1, 0, 1] : far ? [-1, -0.6, 0.6, 1] : [-1, -0.8, -0.4, 0, 0.4, 0.8, 1]) xs.push(a + archR * k)
  const loop = outline(s.halfL, -s.halfL, s.halfW, 0.42, 0.34, step, xs)
  const N = loop.length
  const onFlank = (p: Station) => Math.abs(Math.abs(p.z) - s.halfW) < 0.2 && Math.abs(p.nx) < 0.5
  const skin = pos.length / 3
  for (const [v, w, l] of PROFILE) {
    for (const p of loop) {
      const top = belt(p.x)
      const lift = onFlank(p) ? arch(p.x) : 0
      const lower = Math.max(s.sill + (Math.abs(p.x) > s.halfL - 0.5 ? 0.05 : 0), lift)
      const bulge = 1 + 0.018 * flare(p.x) * Math.sin(Math.PI * clamp(v * 1.05, 0, 1))
      pos.push(p.x * l, lerp(lower, top, v), p.z * w * bulge)
    }
  }
  const at = (j: number, i: number) => skin + j * N + (i % N)
  for (let j = 0; j + 1 < PROFILE.length; j++) {
    const v = (PROFILE[j][0] + PROFILE[j + 1][0]) / 2
    for (let i = 0; i < N; i++) {
      const a = loop[i], b = loop[(i + 1) % N]
      const x = (a.x + b.x) / 2, z = Math.abs(a.z + b.z) / 2, nx = (a.nx + b.nx) / 2
      const y = lerp(s.sill, belt(x), v)
      let part: CarPart = 'paint'
      if (fine && Math.abs(a.x - b.x) < seamW * 2.2 && nx === 0 && v < 0.97 && s.seams.some((q) => Math.abs(q - x) < seamW * 1.5)) part = 'trim'
      if (v < 0.05 && onFlank(a)) part = 'trim'
      // the nose: a lower intake, a slim grille, lamps that wrap the corner
      if (nx > 0.5) {
        if (v > 0.06 && v < 0.33 && z < s.halfW * 0.62) part = 'trim'
        if (v > 0.56 && v < 0.8 && z < s.halfW * 0.3) part = 'trim'
      }
      if (nx > 0.12 && v > 0.69 && v < 0.9 && z > s.halfW * 0.5 && x > s.halfL - 0.4) part = 'head'
      // a black panel across the tail, with the lamps and the plate in it
      if (nx < -0.05 && v > 0.56 && v < 0.93 && x < -s.halfL + 0.32) part = 'trim'
      if (nx < -0.12 && v > 0.69 && v < 0.88 && z > s.halfW * 0.4 && x < -s.halfL + 0.3) part = 'tail'
      if (nx < -0.5 && v > 0.56 && v < 0.82 && z < s.halfW * 0.27 && y > 0.3) part = 'plate'
      if (nx < -0.5 && v < 0.2 && z < s.halfW * 0.72) part = 'trim'
      quad(part, at(j, i), at(j + 1, i), at(j + 1, i + 1), at(j, i + 1))
    }
  }

  /* ---- bonnet, boot and floor: the top and bottom rims drawn in to the centre line ----------- */
  const lid = (rim: number, height: (x: number, t: number) => number, part: CarPart, up: boolean) => {
    const rows = fine ? [1, 0.93, 0.8, 0.6, 0.35, 0.12, 0] : speck ? [1, 0] : far ? [1, 0.6, 0] : [1, 0.75, 0.4, 0]
    const first = pos.length / 3
    for (let r = 1; r < rows.length; r++) for (let i = 0; i < N; i++) {
      const o = (rim + i) * 3
      const x = pos[o]
      pos.push(x, height(x, rows[r]) + (up ? pos[o + 1] : 0), pos[o + 2] * rows[r])
    }
    const id = (r: number, i: number) => (r === 0 ? rim + (i % N) : first + (r - 1) * N + (i % N))
    for (let r = 0; r + 1 < rows.length; r++) for (let i = 0; i < N; i++) {
      const [a, b, c, d] = [id(r, i), id(r + 1, i), id(r + 1, i + 1), id(r, i + 1)]
      const x = (pos[a * 3] + pos[d * 3]) / 2, bed = up && s.cover && (r > 0 || !fine) && x < s.cabin[1] - 0.03 && x > -s.halfL * 0.9 + 0.06
      if (up) quad(bed ? 'trim' : part, a, b, c, d); else quad(part, a, d, c, b)
    }
  }
  // two power lines and a crown on the bonnet
  lid(at(PROFILE.length - 1, 0), (x, t) => 0.045 * (1 - t * t) + 0.014 * Math.exp(-(((t - 0.62) / 0.1) ** 2)) * smooth(s.cabin[0] - 0.1, s.cabin[0] + 0.3, x), 'paint', true)
  if (!speck) {
    // the floor hangs level between the sills, so an arch is a hole with a dark inside
    const rim = pos.length / 3
    for (let i = 0; i < N; i++) { const o = (skin + i) * 3; pos.push(pos[o] * 0.99, pos[o + 1], pos[o + 2] * 0.985) }
    for (let i = 0; i < N; i++) { const o = (skin + i) * 3; pos.push(pos[o] * 0.99, pos[o + 1], pos[o + 2] * 0.62) }
    for (let i = 0; i < N; i++) quad('trim', rim + i, rim + ((i + 1) % N), rim + N + ((i + 1) % N), rim + N + i)
    const mid = pos.length / 3
    for (let i = 0; i < N; i++) { const o = (skin + i) * 3; pos.push(pos[o] * 0.99, s.sill, pos[o + 2] * 0.62) }
    for (let i = 0; i < N; i++) quad('trim', rim + N + i, rim + N + ((i + 1) % N), mid + ((i + 1) % N), mid + i)
    lid(mid, () => s.sill, 'trim', false)
  }

  /* ---- the glasshouse ------------------------------------------------------------------------ */
  {
    const [cf, cr] = s.cabin, [rf, rr] = s.roof
    // the pillars are the corners of the plan, and a band either side of the middle one
    const u = (x: number) => (x - cr) / (cf - cr)
    const base = outline(cf, cr, s.cabinW, 0.2, 0.2, step, [s.pillar - 0.045, s.pillar + 0.045])
    const M = base.length
    const rows = fine ? [0, 0.06, 0.3, 0.6, 0.86, 0.95, 1] : speck ? [0, 0.88, 1] : far ? [0, 0.5, 0.92, 1] : [0, 0.08, 0.5, 0.9, 1]
    const first = pos.length / 3
    for (const v of rows) for (const p of base) {
      const xt = lerp(rr, rf, u(p.x))
      const zt = (p.z / s.cabinW) * s.roofW
      const bow = Math.sin(Math.PI * v) * 0.035
      const y0 = belt(p.x) - 0.03 + 0.045 * (1 - Math.min(1, Math.abs(p.z) / s.halfW) ** 2)
      // the roof edge turns over: the last rows run in, not up
      const h = Math.sin(v * Math.PI * 0.5) ** 0.92
      const edge = smooth(0.86, 1, v)
      const x = lerp(p.x, xt, v * 0.94 + 0.06 * edge) + p.nx * bow
      const z = lerp(p.z, zt, v * 0.92 + 0.08 * edge) + Math.sign(p.z) * bow * (1 - Math.abs(p.nx))
      pos.push(x, lerp(y0, s.roofY - 0.035, h), z)
    }
    const g = (j: number, i: number) => first + j * M + (i % M)
    for (let j = 0; j + 1 < rows.length; j++) for (let i = 0; i < M; i++) {
      const a = base[i], b = base[(i + 1) % M]
      const x = (a.x + b.x) / 2, nx = (a.nx + b.nx) / 2
      const v = (rows[j] + rows[j + 1]) / 2
      let part: CarPart = 'glass'
      const corner = Math.abs(nx) > 0.1 && Math.abs(nx) < 0.86
      if (corner) part = 'paint'
      if (nx === 0 && Math.abs(x - s.pillar) < 0.046) part = 'trim'
      if (s.blind && x < s.pillar - 0.046) part = 'paint'
      if (v > 0.88) part = 'paint'
      if (v < 0.07) part = 'trim'
      quad(part, g(j, i), g(j + 1, i), g(j + 1, i + 1), g(j, i + 1))
    }
    // the roof panel
    const rim = first + (rows.length - 1) * M
    const rr2 = fine ? [1, 0.85, 0.55, 0.25, 0] : far ? [1, 0] : [1, 0.5, 0]
    const start = pos.length / 3
    for (let r = 1; r < rr2.length; r++) for (let i = 0; i < M; i++) {
      const o = (rim + i) * 3
      pos.push(lerp((rf + rr) / 2, pos[o], 1 - (1 - rr2[r]) * 0.12), pos[o + 1] + 0.035 * (1 - rr2[r] ** 2), pos[o + 2] * rr2[r])
    }
    const id = (r: number, i: number) => (r === 0 ? rim + (i % M) : start + (r - 1) * M + (i % M))
    for (let r = 0; r + 1 < rr2.length; r++) for (let i = 0; i < M; i++) quad('paint', id(r, i), id(r + 1, i), id(r + 1, i + 1), id(r, i + 1))
  }

  /* ---- mirrors -------------------------------------------------------------------------------- */
  const blob = (part: CarPart, c: [number, number, number], r: [number, number, number], a: number, b: number) => {
    const first = pos.length / 3
    for (let j = 0; j <= a; j++) for (let i = 0; i < b; i++) {
      const p = (j / a) * Math.PI, q = (i / b) * Math.PI * 2
      // squared off, or it is an egg
      const sq = (t: number) => Math.sign(t) * Math.abs(t) ** 0.6
      pos.push(c[0] + sq(Math.sin(p) * Math.cos(q)) * r[0], c[1] + sq(Math.cos(p)) * r[1], c[2] + sq(Math.sin(p) * Math.sin(q)) * r[2])
    }
    for (let j = 0; j < a; j++) for (let i = 0; i < b; i++) {
      const id = (jj: number, ii: number) => first + jj * b + (ii % b)
      quad(part, id(j, i), id(j, i + 1), id(j + 1, i + 1), id(j + 1, i))
    }
  }
  if (!far) for (const side of [-1, 1]) {
    blob('paint', [s.cabin[0] - 0.42, belt(s.cabin[0]) + 0.1, side * (s.halfW + 0.02)], [0.07, 0.065, 0.11], fine ? 8 : 4, fine ? 12 : 6)
  }

  /* ---- normals: smooth over the whole skin, whatever part a triangle belongs to ----------------- */
  const P = Float32Array.from(pos)
  const norm = new Float32Array(P.length)
  for (const list of Object.values(parts)) for (let t = 0; t < list!.length; t += 3) {
    const [a, b, c] = [list![t] * 3, list![t + 1] * 3, list![t + 2] * 3]
    const e = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]]
    const f = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
    for (const v of [a, b, c]) { norm[v] += n[0]; norm[v + 1] += n[1]; norm[v + 2] += n[2] }
  }
  for (let i = 0; i < norm.length; i += 3) {
    // The halves meet on the centreline in vertices of their own, each knowing one side. The body is the
    // same both ways, so there it faces neither: a degree of crease cut the paint's reflection in two.
    if (Math.abs(P[i + 2]) < 1e-4) norm[i + 2] = 0
    const l = Math.hypot(norm[i], norm[i + 1], norm[i + 2]) || 1
    norm[i] /= l; norm[i + 1] /= l; norm[i + 2] /= l
  }
  const out: Partial<Record<CarPart, Uint32Array>> = {}
  for (const [k, v] of Object.entries(parts)) out[k as CarPart] = Uint32Array.from(v!)
  return { pos: P, norm, parts: out }
}

export interface WheelMesh { pos: Float32Array; norm: Float32Array; col: Float32Array; idx: Uint32Array }

/** Tyre and alloy as one mesh, axle along z, face at +z and at -z, vertex colours linear. */
export function buildWheel(radius: number, width: number, detail = 1): WheelMesh {
  const pos: number[] = [], norm: number[] = [], col: number[] = [], idx: number[] = []
  const n = detail > 0.6 ? 40 : detail < 0.1 ? 6 : detail < 0.3 ? 10 : 16
  const RUBBER = [0.012, 0.012, 0.013], ALLOY = [0.42, 0.43, 0.45], DARK = [0.02, 0.02, 0.022]
  const h = width / 2, r = radius
  // the section: [radius, z, colour]; walked from the middle of one face over the tread to the other
  const half: [number, number, number[]][] = detail < 0.1 ? [[r * 0.02, h * 0.8, ALLOY], [r * 0.66, h, ALLOY], [r, h * 0.8, RUBBER]] : detail < 0.3 ? [[r * 0.02, h * 0.7, DARK], [r * 0.3, h * 0.75, ALLOY], [r * 0.68, h * 0.85, ALLOY], [r * 0.7, h, RUBBER], [r, h * 0.8, RUBBER]] : [
    [r * 0.10, h * 0.62, DARK], [r * 0.62, h * 0.45, DARK], [r * 0.64, h * 0.8, ALLOY], [r * 0.69, h * 0.9, ALLOY], [r * 0.71, h * 0.86, RUBBER], [r * 0.85, h * 1.0, RUBBER], [r * 0.96, h * 0.92, RUBBER], [r, h * 0.7, RUBBER],
  ]
  const ring = [...half, ...half.slice().reverse().map(([a, z, c]) => [a, -z, c] as [number, number, number[]])]
  for (let j = 0; j + 1 < ring.length; j++) {
    // each band has its own vertices: a rim has edges
    const [r0, z0, c0] = ring[j], [r1, z1] = ring[j + 1]
    const c = j === half.length - 1 ? RUBBER : j < half.length ? c0 : ring[j + 1][2]
    const dr = r1 - r0, dz = z1 - z0, l = Math.hypot(dr, dz) || 1
    const nr = -dz / l, nz = dr / l
    const f = pos.length / 3
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a)
      pos.push(x * r0, y * r0, z0, x * r1, y * r1, z1)
      norm.push(x * nr, y * nr, nz, x * nr, y * nr, nz)
      col.push(...c, ...c)
    }
    for (let i = 0; i < n; i++) idx.push(f + i * 2, f + i * 2 + 1, f + i * 2 + 3, f + i * 2, f + i * 2 + 3, f + i * 2 + 2)
  }
  // five pairs of spokes and a hub, on both faces
  const quad = (p: number[][], c: number[]) => {
    const e = [0, 1, 2].map((k) => p[1][k] - p[0][k]), g = [0, 1, 2].map((k) => p[2][k] - p[0][k])
    const m = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]]
    const l = Math.hypot(...m) || 1
    const f = pos.length / 3
    for (const q of p) { pos.push(...q); norm.push(m[0] / l, m[1] / l, m[2] / l); col.push(...c) }
    idx.push(f, f + 1, f + 2, f, f + 2, f + 3)
  }
  if (detail >= 0.3) for (const face of [1, -1]) {
    for (let k = 0; k < 5; k++) for (const o of [-0.17, 0.17]) {
      const a = (k / 5) * Math.PI * 2 + o
      const cx = Math.cos(a), cy = Math.sin(a), tx = -cy, ty = cx
      const at = (d: number, w: number, z: number) => [cx * d + tx * w, cy * d + ty * w, z * face]
      const i0 = r * 0.12, i1 = r * 0.655, w0 = r * 0.075, w1 = r * 0.05, z0 = h * 0.72, z1 = h * 0.84
      const top = [at(i0, -w0, z0), at(i1, -w1, z1), at(i1, w1, z1), at(i0, w0, z0)]
      quad(face > 0 ? top : top.slice().reverse(), ALLOY)
      for (const sgn of [-1, 1]) {
        const s = [at(i0, sgn * w0, z0), at(i1, sgn * w1, z1), at(i1, sgn * w1, z1 - h * 0.4), at(i0, sgn * w0, z0 - h * 0.3)]
        quad(sgn * face > 0 ? s : s.slice().reverse(), ALLOY.map((q) => q * 0.6))
      }
    }
    const f = pos.length / 3
    pos.push(0, 0, h * 0.8 * face); norm.push(0, 0, face); col.push(...ALLOY)
    for (let i = 0; i <= 16; i++) {
      const a = (i / 16) * Math.PI * 2
      pos.push(Math.cos(a) * r * 0.16, Math.sin(a) * r * 0.16, h * 0.73 * face)
      norm.push(Math.cos(a) * 0.4, Math.sin(a) * 0.4, face * 0.9); col.push(...ALLOY)
    }
    for (let i = 0; i < 16; i++) face > 0 ? idx.push(f, f + 1 + i, f + 2 + i) : idx.push(f, f + 2 + i, f + 1 + i)
  }
  return { pos: Float32Array.from(pos), norm: Float32Array.from(norm), col: Float32Array.from(col), idx: Uint32Array.from(idx) }
}
