// The few shapes every aircraft is put together from (visuals/aircraft.ts): a hull of rings, a wing of sections, a box, a
// wheel, a disc. Nose along +x, up +y, right +z, metres.

export type V3 = [number, number, number]
/** what a face is painted with */
export const PAINT = { body: 0, tail: 1, belly: 2, engine: 3, metal: 4, glass: 5, dark: 6, disc: 7, wing: 8 } as const
/** what a piece does: stays, folds away with the gear, turns down with the flaps, spins about x (a propeller), y or z (rotors) */
export const DOES = { stay: 0, gear: 1, flap: 2, spinX: 3, spinY: 4, spinZ: 5 } as const

/** one ring of a hull: where, half its width and half its height, and how high its middle is */
export interface Ring { x: number; w: number; h: number; y: number; z?: number }
/** one section of a wing: its front edge, how deep it is, how thick (share of that), and which way its upper side looks */
export interface Section { at: V3; chord: number; thick: number; up: V3 }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

/** a wing's outline from the front edge over the top to the back and under again: share of the chord, share of the thickness */
const AIRFOIL: [number, number][] = [[0, 0], [0.025, 0.3], [0.12, 0.56], [0.35, 0.62], [0.7, 0.34], [1, 0.02], [0.7, -0.2], [0.35, -0.38], [0.12, -0.36], [0.025, -0.22]]

export class Shape {
  readonly pos: number[] = []
  readonly nor: number[] = []
  /** paint, what it does, and the seat windows: along in windows, up in window heights (far off where there are none) */
  readonly how: number[] = []
  readonly pivot: number[] = []
  readonly win: number[] = []
  readonly index: number[] = []
  paint: number = PAINT.body
  does: number = DOES.stay
  about: V3 = [0, 0, 0]

  point(p: V3, n: V3, paint = this.paint, win: [number, number] = [0, 99]): number {
    this.pos.push(...p); this.nor.push(...n); this.how.push(paint, this.does); this.pivot.push(...this.about); this.win.push(...win)
    return this.pos.length / 3 - 1
  }
  /** its own corners, one flat side */
  face(...p: V3[]): void {
    const n = unit(cross(sub(p[1], p[0]), sub(p[2], p[0]))), i = p.map((q) => this.point(q, n))
    for (let k = 2; k < i.length; k++) this.index.push(i[0], i[k - 1], i[k])
  }

  /** a skin over rings of points, all alike; `paintAt` paints each patch, `win` gives a point its place among the windows */
  private skin(rings: V3[][], sharp: Set<number>, paintAt?: (ring: number, side: number) => number, win?: (p: V3, side: number) => [number, number]): void {
    const R = rings.length, S = rings[0].length
    const norm = (r: number, s: number, side: 0 | 1): V3 => {
      const along = sub(rings[Math.min(R - 1, r + 1)][s], rings[Math.max(0, r - 1)][s])
      const next = rings[r][(s + 1) % S], last = rings[r][(s + S - 1) % S], me = rings[r][s]
      const round = sharp.has(s) ? (side ? sub(next, me) : sub(me, last)) : sub(next, last)
      const n = cross(round, along)
      return Math.hypot(...n) > 1e-9 ? unit(n) : unit(sub(rings[r][s], rings[Math.min(R - 1, r + 1)][s]))
    }
    // whichever way round the points were given, the skin looks out: its corners against the middle of their ring
    let outward = 0
    for (let r = 0; r < R; r++) { const m = [0, 1, 2].map((i) => rings[r].reduce((q, p) => q + p[i], 0) / S) as V3; for (let s = 0; s < S; s++) { const n = norm(r, s, 1), d = sub(rings[r][s], m); outward += n[0] * d[0] + n[1] * d[1] + n[2] * d[2] } }
    const o = outward < 0 ? -1 : 1, first = this.index.length
    for (let r = 0; r + 1 < R; r++) for (let s = 0; s < S; s++) {
      const t = (s + 1) % S, paint = paintAt?.(r, s) ?? this.paint
      const a = this.point(rings[r][s], norm(r, s, 1), paint, win?.(rings[r][s], s)), b = this.point(rings[r][t], norm(r, t, 0), paint, win?.(rings[r][t], s))
      const c = this.point(rings[r + 1][t], norm(r + 1, t, 0), paint, win?.(rings[r + 1][t], s)), d = this.point(rings[r + 1][s], norm(r + 1, s, 1), paint, win?.(rings[r + 1][s], s))
      this.index.push(a, b, c, a, c, d)
    }
    if (o < 0) for (let i = this.nor.length - (R - 1) * S * 12; i < this.nor.length; i++) this.nor[i] = -this.nor[i]
    this.windRight(first)
  }

  /** turns round every triangle from `first` on that looks away from its corners' normals */
  private windRight(first: number): void {
    const P = (i: number): V3 => [this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]]
    for (let t = first; t < this.index.length; t += 3) {
      const [a, b, c] = [this.index[t], this.index[t + 1], this.index[t + 2]], g = cross(sub(P(b), P(a)), sub(P(c), P(a)))
      let d = 0
      for (const i of [a, b, c]) for (let k = 0; k < 3; k++) d += this.nor[i * 3 + k] * g[k]
      if (d < 0) { this.index[t + 1] = c; this.index[t + 2] = b }
    }
  }

  /** rings from the nose back; side 0 is the top, and they go round by the right */
  hull(rings: Ring[], sides: number, paintAt?: (ring: number, side: number) => number, win?: (p: V3, side: number) => [number, number]): void {
    this.skin(rings.map((q) => Array.from({ length: sides }, (_, s): V3 => { const a = (s / sides) * 2 * Math.PI; return [q.x, q.y + Math.cos(a) * q.h, (q.z ?? 0) + Math.sin(a) * q.w] })), new Set(), paintAt, win)
  }

  /** from the root out; `back` is where the wing ends behind (share of the chord), for one whose flaps are pieces of their own */
  wing(sections: Section[], back = 1): void {
    const last = sections.length - 1
    const rings = sections.map((s) => AIRFOIL.map(([x, y]): V3 => { const d = Math.min(x, back) * s.chord, h = y * s.thick * s.chord; return [s.at[0] - d + s.up[0] * h, s.at[1] + s.up[1] * h, s.at[2] + s.up[2] * h] }))
    this.skin(rings, new Set([5]))
    const tip = rings[last], out = sub(sections[last].at, sections[last - 1].at), n = cross(sub(tip[3], tip[0]), sub(tip[7], tip[0]))
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) tip.reverse()
    for (let k = 1; k + 1 < tip.length; k++) this.face(tip[0], tip[k], tip[k + 1])
  }

  box(c: V3, sx: number, sy: number, sz: number): void {
    const [x, y, z] = c, a = sx / 2, b = sy / 2, d = sz / 2, p = (i: number, j: number, k: number): V3 => [x + i * a, y + j * b, z + k * d]
    this.face(p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)); this.face(p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), p(-1, -1, -1))
    this.face(p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)); this.face(p(-1, -1, 1), p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1))
    this.face(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)); this.face(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1))
  }

  /** a thin strut from one place to another */
  rod(a: V3, b: V3, r: number): void {
    const d = unit(sub(b, a)), s = unit(cross(d, Math.abs(d[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])), t = cross(d, s)
    const ring = (p: V3): V3[] => [0, 1, 2, 3].map((i): V3 => { const c = Math.cos((i * Math.PI) / 2) * r, q = Math.sin((i * Math.PI) / 2) * r; return [p[0] + s[0] * c + t[0] * q, p[1] + s[1] * c + t[1] * q, p[2] + s[2] * c + t[2] * q] })
    const A = ring(a), B = ring(b)
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.face(A[i], A[j], B[j], B[i]) }
  }

  /** a flat round plate across x, y or z, seen from both sides */
  disc(c: V3, r: number, across: 'x' | 'y' | 'z', sides = 16, both = true): void {
    const rim = Array.from({ length: sides }, (_, i): V3 => { const a = (i / sides) * 2 * Math.PI, u = Math.cos(a) * r, v = Math.sin(a) * r; return across === 'x' ? [c[0], c[1] + u, c[2] + v] : across === 'y' ? [c[0] + v, c[1], c[2] + u] : [c[0] + u, c[1] + v, c[2]] })
    this.face(...rim)
    if (both) this.face(...rim.reverse())
  }

  /** a wheel on an axle across the aircraft */
  wheel(c: V3, r: number, w: number): void {
    const S = 12, rim = (z: number) => Array.from({ length: S }, (_, i): V3 => [c[0] + Math.cos((i / S) * 2 * Math.PI) * r, c[1] + Math.sin((i / S) * 2 * Math.PI) * r, z])
    const L = rim(c[2] - w / 2), R = rim(c[2] + w / 2)
    for (let i = 0; i < S; i++) { const j = (i + 1) % S; this.face(L[i], L[j], R[j], R[i]) }
    this.face(...R); this.face(...L.reverse())
  }

  /** a propeller's or a rotor's blades and the blur they make; `about` is its hub */
  blades(hub: V3, d: number, n: number, chord: number, axis: 'x' | 'y' | 'z', from = 0.12): void {
    const was = { does: this.does, about: this.about, paint: this.paint }
    this.does = axis === 'x' ? DOES.spinX : axis === 'y' ? DOES.spinY : DOES.spinZ
    this.about = hub
    this.paint = PAINT.dark
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), r0 = (d / 2) * from, r1 = d / 2, w = chord / 2
      // out along u, across along v, both in the plane of the turning
      const at = (r: number, q: number): V3 => { const u = c * r - s * q, v = s * r + c * q; return axis === 'x' ? [hub[0], hub[1] + u, hub[2] + v] : axis === 'y' ? [hub[0] + u, hub[1], hub[2] + v] : [hub[0] + u, hub[1] + v, hub[2]] }
      const p = [at(r0, -w), at(r1, -w * 0.7), at(r1, w * 0.7), at(r0, w)]
      this.face(...p); this.face(...p.reverse())
    }
    Object.assign(this, was)
  }
}
