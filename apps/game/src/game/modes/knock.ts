// What stands about can be knocked over.
//
// Whatever the player got off or out of was a box nailed to the ground: a rocket under a horse, an ATV or their own
// car did nothing, and a car that ran into the horse stopped dead (Rich, 2026-12-28: "all of these things should be
// physical"). It still costs nothing while it stands. But whoever is about to be reached by something heavy, or by a
// blast, has a body of its own weight by then (as the parked cars do, traffic/loosecars.ts), goes where the solver takes
// it, and is what it was again once it lies still. An animal gets up. A boat falls back into the water and rights itself.
//
// Here is what that takes that is not physics: who is about to be hit, how hard, and an attitude back out of a body.
import type { TrafficBody } from '../world/physics'
import type { Mover } from '../traffic/loosecars'
import { axes, type Vec3 } from '../move/transport'

/** its middle, m above its feet, is where it turns */
export interface Solid { at: Vec3; yaw: number; halfL: number; halfW: number; height: number }

/** seconds ahead a mover is looked for */
export const AHEAD = 0.12
/** m/s that lays something on its side for certain */
export const TOPPLES = 4
/** m from the player: past this the ground under a body may not be there */
export const HOLD = 150

/** m from a point to an upright box, all three ways; 0 inside it */
export function gapTo(p: Vec3, b: Solid): number {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw), x = p.x - b.at.x, z = p.z - b.at.z, y = p.y - b.at.y
  const out = (v: number, half: number) => Math.max(0, Math.abs(v) - half)
  return Math.hypot(out(x * s - z * c, b.halfL), out(x * c + z * s, b.halfW), out(y - b.height / 2, b.height / 2))
}

/** will this be on it within `ahead` seconds, its own nose counted */
export function reaches(m: Mover, b: Solid, ahead: number): boolean {
  const v = Math.hypot(m.vx, m.vz)
  if (v < 0.3 || Math.abs(m.y - b.at.y) > b.height + 1.2) return false
  const go = (m.long ?? 2.4) / v + ahead, far = b.halfL + v * go + m.r + 1
  if (Math.abs(b.at.x - m.x) > far || Math.abs(b.at.z - m.z) > far) return false
  const n = Math.max(2, Math.ceil((v * go) / 0.4))
  for (let i = 0; i <= n; i++) {
    const t = (go * i) / n
    if (gapTo({ x: m.x + m.vx * t, y: Math.min(Math.max(m.y, b.at.y), b.at.y + b.height), z: m.z + m.vz * t }, b) < m.r + 0.2) return true
  }
  return false
}

/** what a blast there gives it, m/s, by how near its side is; null out of reach */
export function blown(at: Vec3, b: Solid, radius: number, impulse: number, lift: number): { v: Vec3; f: number } | null {
  const k = 1 - gapTo(at, b) / radius
  if (k <= 0) return null
  const d = { x: b.at.x - at.x, y: b.at.y + b.height / 2 - at.y, z: b.at.z - at.z }, l = Math.hypot(d.x, d.y, d.z)
  const u = l < 1e-3 ? { x: 0, y: 1, z: 0 } : { x: d.x / l, y: d.y / l + lift, z: d.z / l }, n = Math.hypot(u.x, u.y, u.z) || 1, f = impulse * k
  return { v: { x: (u.x / n) * f, y: (u.y / n) * f, z: (u.z / n) * f }, f }
}

type Pose = ReturnType<TrafficBody['pose']>
/** a body's turn as the yaw, pitch and roll everything here is drawn from */
export function attitude(p: Pick<Pose, 'qx' | 'qy' | 'qz' | 'qw'>): { yaw: number; pitch: number; roll: number } {
  const { qx: x, qy: y, qz: z, qw: w } = p
  // its nose is its own +x, its right side +z
  const fx = 1 - 2 * (y * y + z * z), fy = 2 * (x * y + w * z), fz = 2 * (x * z - w * y), uy = 1 - 2 * (x * x + z * z), ry = 2 * (y * z - w * x)
  return { yaw: Math.atan2(fx, -fz), pitch: Math.asin(Math.max(-1, Math.min(1, fy))), roll: Math.atan2(-ry, uy) }
}
/** and the other way */
export function turnOf(a: { yaw: number; pitch: number; roll: number }): { x: number; y: number; z: number; w: number } {
  const { fwd: f, right: r, up: u } = axes(a.yaw, a.pitch, a.roll)
  const t = f.x + u.y + r.z
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; return { w: s / 4, x: (u.z - r.y) / s, y: (r.x - f.z) / s, z: (f.y - u.x) / s } }
  if (f.x > u.y && f.x > r.z) { const s = Math.sqrt(1 + f.x - u.y - r.z) * 2; return { w: (u.z - r.y) / s, x: s / 4, y: (u.x + f.y) / s, z: (r.x + f.z) / s } }
  if (u.y > r.z) { const s = Math.sqrt(1 + u.y - f.x - r.z) * 2; return { w: (r.x - f.z) / s, x: (u.x + f.y) / s, y: s / 4, z: (r.y + u.z) / s } }
  const s = Math.sqrt(1 + r.z - f.x - u.y) * 2
  return { w: (f.y - u.x) / s, x: (r.x + f.z) / s, y: (r.y + u.z) / s, z: s / 4 }
}
/** the upright box round something lying anyhow: `at` is under its middle, at its lowest */
export function lying(foot: Vec3, a: { yaw: number; pitch: number; roll: number }, b: Pick<Solid, 'halfL' | 'halfW' | 'height'>): Vec3 {
  const { fwd, right, up } = axes(a.yaw, a.pitch, a.roll), h = b.height / 2
  return { x: foot.x + up.x * h, y: foot.y + up.y * h - Math.abs(up.y) * h - Math.abs(fwd.y) * b.halfL - Math.abs(right.y) * b.halfW, z: foot.z + up.z * h }
}
