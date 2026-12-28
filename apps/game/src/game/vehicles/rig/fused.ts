// Wheels in a skin that has no parts: a vehicle made from a picture is one surface, tyres and arches and sills together.
//
// Seen from the side a tyre is the lower half of a circle that touches the ground, with nothing outside it: on either
// side of where it stands there is only air. So the low outer flank of the model is drawn as dots on a sheet, and
// circles that stand on the ground are laid over it: all of one size, dots along the rim, none beyond it. It is a
// weaker sign than a part that is round, and nothing found like this is ever called sure.
import { type Frame, type Piece, type Up, type V3, clamp, dot, frameOf } from './model.ts'
import type { Round } from './round.ts'

const AXES: Record<string, V3> = { y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1], x: [1, 0, 0], '-x': [-1, 0, 0] }
/** dots along the length */
const FINE = 320

export interface Fused { frame: Frame; ground: number; wheels: Round[]; score: number; sure: number[]; mid: number }

export function fusedWheels(pieces: Piece[], use: boolean[], said?: Up): Fused | null {
  let best: Fused | null = null
  for (const up of said ? [said] : ['y', 'z', '-z', 'x', '-x', '-y']) {
    const u = AXES[up]
    for (const f of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[]) {
      if (Math.abs(dot(f, u)) > 0.5) continue
      const got = seen(pieces, use, frameOf(f, u))
      if (got && (!best || got.score > best.score + 0.08)) best = got
    }
  }
  return best && best.score >= 0.72 ? best : null
}

function seen(pieces: Piece[], use: boolean[], frame: Frame): Fused | null {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity], pts: number[] = []
  for (const [i, p] of pieces.entries()) if (use[i]) for (let k = 0; k < p.points.length; k += 3) {
    const q: V3 = [p.points[k], p.points[k + 1], p.points[k + 2]], v = [dot(q, frame.fwd), dot(q, frame.up), dot(q, frame.right)]
    pts.push(v[0], v[1], v[2])
    for (let c = 0; c < 3; c++) { if (v[c] < lo[c]) lo[c] = v[c]; if (v[c] > hi[c]) hi[c] = v[c] }
  }
  const long = hi[0] - lo[0], wide = hi[2] - lo[2], tall = hi[1] - lo[1], mid = (lo[2] + hi[2]) / 2
  // longer than it is wide, and points enough to see a curve
  if (!(long > wide * 1.15) || pts.length < 3000 || tall > long * 1.2) return null
  const cell = long / FINE, w = FINE + 2, h = Math.min(FINE, Math.ceil((tall * 0.62) / cell)) + 2
  const sheet = [new Uint8Array(w * h), new Uint8Array(w * h)]
  for (let i = 0; i < pts.length; i += 3) {
    const z = pts[i + 2] - mid
    if (Math.abs(z) < wide * 0.3) continue
    const y = Math.floor((pts[i + 1] - lo[1]) / cell)
    if (y >= h) continue
    sheet[z < 0 ? 0 : 1][y * w + Math.floor((pts[i] - lo[0]) / cell)] = 1
  }
  /** a dot here, or nearly as good in the next cell */
  const dotAt = (s: Uint8Array, x: number, y: number): number => {
    const a = Math.floor(x / cell), b = Math.floor(y / cell)
    if (a >= 0 && b >= 0 && a < w && b < h && s[b * w + a]) return 1
    for (let j = b - 1; j <= b + 1; j++) for (let i = a - 1; i <= a + 1; i++) if (i >= 0 && j >= 0 && i < w && j < h && s[j * w + i]) return 0.8
    return 0
  }
  // the rim from just over the axle down to the ground and up again
  const rim = Array.from({ length: 23 }, (_, i) => Math.PI + (i / 22) * Math.PI)
  const mark = (s: Uint8Array, x: number, r: number): number => {
    let on = 0, off = 0
    for (const a of rim) {
      const c = Math.cos(a), d = Math.sin(a)
      on += Math.max(dotAt(s, x + c * r, r + d * r), dotAt(s, x + c * r * 0.975, r + d * r * 0.975) * 0.95)
      // close to the ground there is nothing beside a tyre
      if (d < -0.35 && d > -0.93) for (const k of [1.12, 1.2, 1.3]) if (r + d * r * k > cell * 2 && dotAt(s, x + c * r * k, r + d * r * k)) { off++; break }
    }
    return on / rim.length - (off / 12) * 0.9
  }
  let best: { xs: number[]; r: number; score: number } | null = null
  for (let r = long * 0.045; r <= Math.min(long * 0.2, tall * 0.55); r += cell * 0.75) {
    const row: { x: number; v: number }[] = []
    for (let x = r; x <= long - r; x += cell) { const a = mark(sheet[0], x, r), b = mark(sheet[1], x, r); row.push({ x, v: Math.min(a, b) * 0.7 + Math.max(a, b) * 0.3 }) }
    row.sort((a, b) => b.v - a.v)
    const xs: { x: number; v: number }[] = []
    for (const q of row) { if (xs.length >= 5 || q.v < Math.max(0.6, (xs[0]?.v ?? 0) - 0.18)) break; if (xs.every((o) => Math.abs(o.x - q.x) > r * 1.9)) xs.push(q) }
    if (xs.length < 2) continue
    const span = Math.max(...xs.map((q) => q.x)) - Math.min(...xs.map((q) => q.x))
    if (span < long * 0.35) continue
    const score = xs.slice(0, 2).reduce((n, q) => n + q.v, 0) / 2
    if (!best || score > best.score) best = { xs: xs.map((q) => q.x), r, score }
  }
  if (!best) return null
  const { r } = best, wheels: Round[] = []
  for (const x of best.xs) for (const side of [-1, 1]) {
    // how wide: across the foot of the tyre
    let a = Infinity, b = -Infinity, low = Infinity
    for (let i = 0; i < pts.length; i += 3) {
      const z = (pts[i + 2] - mid) * side, dx = pts[i] - lo[0] - x, y = pts[i + 1] - lo[1]
      if (z < wide * 0.12 || Math.hypot(dx, y - r) > r * 1.03 || y > r * 0.45) continue
      if (y < low) low = y
      if (z > b) b = z
      if (z < a) a = z
    }
    // both sides or neither: what stands on one side only is not a wheel
    if (low > r * 0.25 || !(b > a)) continue
    const width = clamp(b - a, r * 0.35, r * 1.1), z = mid + side * (b - width / 2)
    const f = frame, p = [lo[0] + x, lo[1] + r, z]
    wheels.push({ at: [0, 1, 2].map((k) => f.fwd[k] * p[0] + f.up[k] * p[1] + f.right[k] * p[2]) as V3, axis: f.right, radius: r, width, round: 0.86, pieces: [], node: 0, named: false })
  }
  if (wheels.length < 4 || wheels.length % 2) return null
  const score = best.score
  return { frame, ground: lo[1], wheels, score, sure: wheels.map(() => Math.round(clamp(0.2 + (score - 0.6) * 0.8, 0.2, 0.55) * 100) / 100), mid }
}
