// Where a wheel goes when its spring gives, and how it leans and turns there: two unequal arms, a fork, a swinging
// arm, a stiff axle. The physics knows how far each spring is pushed in; this says what that looks like, and the grip
// of the tyre follows the lean (vehicle/rigphysics.ts).
//
// Arithmetic only, in the vehicle's space: forward, up, right, metres, from the middle on the ground, as it stands at
// rest. Angles are degrees in a file and radians here. A wheel leans by a minus angle when its top is nearer the middle.
import { type V3, clamp, cross, unit } from './model.ts'

export type Hang = 'arms' | 'beam' | 'fork' | 'swingarm' | 'fixed'
/** out from the middle, and up from the ground */
export type Joint = [number, number]
export interface Arm { in: Joint; out: Joint }
export interface RigWheel {
  at: V3
  radius: number
  width: number
  axis?: V3
  nodes?: string[]
  still?: string[]
  cut?: 'parts' | 'faces'
}
export interface RigAxle {
  steer?: number
  hang?: Hang
  bump?: number
  camber_deg?: number
  caster_deg?: number
  toe_deg?: number
  upper?: Arm
  lower?: Arm
  /** forward and up: what a swinging arm turns about */
  pivot?: Joint
  wheels: RigWheel[]
}
export interface Rig { layout?: string; ackermann?: number; ahead?: number; bars?: string[]; axles: RigAxle[] }

const RAD = Math.PI / 180, STEPS = 24
/** how one side moves: at each travel, how far out the middle of the wheel goes and how it leans, radians */
interface Curve { from: number; to: number; out: number[]; lean: number[] }

/** the lean and the scrub of two arms, from `down` to `up` metres of travel; null when they cannot be joined up */
export function armCurve(upper: Arm, lower: Arm, wheel: Joint, down: number, up: number): Curve | null {
  const [a, b, c, d] = [upper.in, upper.out, lower.in, lower.out], span = (p: Joint, q: Joint) => Math.hypot(p[0] - q[0], p[1] - q[1])
  const top = span(a, b), low = span(c, d), post = span(b, d), at0 = Math.atan2(b[1] - d[1], b[0] - d[0]), first = Math.atan2(d[1] - c[1], d[0] - c[0])
  if (!(top > 0.01 && low > 0.01 && post > 0.01)) return null
  const side = Math.sign((d[0] - a[0]) * (b[1] - a[1]) - (d[1] - a[1]) * (b[0] - a[0])) || 1
  // the wheel's middle, held by the post
  const w: Joint = [wheel[0] - d[0], wheel[1] - d[1]]
  const pose = (angle: number): { out: number; y: number; lean: number } | null => {
    const q: Joint = [c[0] + low * Math.cos(angle), c[1] + low * Math.sin(angle)], far = span(a, q)
    if (far > top + post || far < Math.abs(top - post) || far < 1e-6) return null
    // where the upper arm's circle meets the post's: on the side it was on
    const along = (top * top - post * post + far * far) / (2 * far), off = Math.sqrt(Math.max(0, top * top - along * along)), ux = (q[0] - a[0]) / far, uy = (q[1] - a[1]) / far
    const p: Joint = [a[0] + ux * along - side * uy * off, a[1] + uy * along + side * ux * off]
    const t = Math.atan2(p[1] - q[1], p[0] - q[0]) - at0, k = Math.atan2(Math.sin(t), Math.cos(t))
    return { out: q[0] + w[0] * Math.cos(k) - w[1] * Math.sin(k) - wheel[0], y: q[1] + w[0] * Math.sin(k) + w[1] * Math.cos(k) - wheel[1], lean: -k }
  }
  if (!pose(first)) return null
  // walk the lower arm both ways until the wheel has gone far enough, or the arms are at their end
  const walk = (dir: number, most: number): { out: number; y: number; lean: number }[] => {
    const list = []
    let last = 0
    for (let i = 1; i <= 160; i++) {
      const p = pose(first + dir * i * 0.0125)
      if (!p || (p.y - last) * dir <= 0 || Math.abs(p.lean) > 0.7) break
      list.push(p)
      last = p.y
      if (p.y * dir >= most) break
    }
    return list
  }
  const all = [...walk(-1, down).reverse(), { out: 0, y: 0, lean: 0 }, ...walk(1, up)], from = Math.max(-down, all[0].y), to = Math.min(up, all[all.length - 1].y)
  const out: number[] = [], lean: number[] = []
  let j = 0
  for (let i = 0; i <= STEPS; i++) {
    const y = from + ((to - from) * i) / STEPS
    while (j < all.length - 2 && all[j + 1].y < y) j++
    const p = all[j], q = all[Math.min(j + 1, all.length - 1)], k = q.y > p.y ? clamp((y - p.y) / (q.y - p.y), 0, 1) : 0
    out.push(p.out + (q.out - p.out) * k)
    lean.push(p.lean + (q.lean - p.lean) * k)
  }
  return { from, to, out, lean }
}
const read = (c: Curve, list: number[], y: number): number => {
  if (c.to - c.from < 1e-9) return list[0]
  const f = clamp((y - c.from) / (c.to - c.from), 0, 1) * STEPS, i = Math.min(STEPS - 1, Math.floor(f))
  return list[i] + (list[i + 1] - list[i]) * (f - i)
}

/**
 * Two arms for a wheel that has none given: as a road car has them. Seen from the front they point at one place, which
 * decides how much the wheel leans in as it goes up; that place lies `reach` away across the car, and as high as puts
 * the roll centre a quarter of a wheel off the ground. The upper is shorter, so that the lean grows as it goes up.
 */
export function armsFor(out: number, radius: number, width: number, reach = out * 2.6): { upper: Arm; lower: Arm } {
  const low: Joint = [out - Math.min(width * 0.18, out * 0.15), radius * 0.62], top: Joint = [out - Math.min(width * 0.45, out * 0.22), radius * 1.42]
  const meet: Joint = [out - reach, (radius * 0.25 * reach) / out]
  const inner = (p: Joint, x: number): Joint => [r3(x), r3(p[1] + ((meet[1] - p[1]) * (p[0] - x)) / (p[0] - meet[0]))]
  return { upper: { in: inner(top, out * 0.55), out: [r3(top[0]), r3(top[1])] }, lower: { in: inner(low, out * 0.34), out: [r3(low[0]), r3(low[1])] } }
}
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** where a wheel is and how it stands. `axis` is its axle, to the right */
export interface Stand { at: V3; axis: V3; /** radians, minus when the top is nearer the middle */ camber: number; /** radians, to the right */ steer: number }

/** turned about an axis by an angle, the right hand's way */
export function about(v: V3, axis: V3, angle: number): V3 {
  const c = Math.cos(angle), s = Math.sin(angle), k = axis, d = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - c), x = cross(k, v)
  return [v[0] * c + x[0] * s + k[0] * d, v[1] * c + x[1] * s + k[1] * d, v[2] * c + x[2] * s + k[2] * d]
}

/** a rig worked out once, to be asked every frame */
export class Rigged {
  readonly rig: Rig
  /** every wheel in order, front to back, with the axle it is on and the wheel opposite */
  readonly wheels: { wheel: RigWheel; axle: RigAxle; other: number; side: number }[] = []
  private readonly curves: (Curve | null)[] = []
  /** forward of the middle: the line about which it turns, through the wheels that do not steer */
  private readonly turnsAt: number

  /** `droop`: how far a wheel hangs down when nothing is under it, m */
  constructor(rig: Rig, droop: number) {
    this.rig = rig
    for (const axle of rig.axles) for (const wheel of axle.wheels) {
      const other = axle.wheels.findIndex((w) => w !== wheel && w.at[2] * wheel.at[2] < 0), base = this.wheels.length - axle.wheels.indexOf(wheel)
      const out = Math.abs(wheel.at[2]), side = out < wheel.radius * 0.12 ? 0 : Math.sign(wheel.at[2])
      this.wheels.push({ wheel, axle, other: other < 0 ? -1 : base + other, side })
      if ((axle.hang ?? 'arms') !== 'arms' || !side) { this.curves.push(null); continue }
      const own = armsFor(out, wheel.radius, wheel.width), curve = armCurve(axle.upper ?? own.upper, axle.lower ?? own.lower, [out, wheel.at[1]], droop + 0.02, (axle.bump ?? 0.08) + 0.02)
      this.curves.push(curve ?? armCurve(own.upper, own.lower, [out, wheel.at[1]], droop + 0.02, (axle.bump ?? 0.08) + 0.02))
    }
    const still = rig.axles.filter((a) => !a.steer), x = (l: RigAxle[]) => l.reduce((n, a) => n + a.wheels[0].at[0], 0) / l.length
    this.turnsAt = x(still.length ? still : rig.axles)
  }

  /** the angle of one wheel when the wheel in the driver's hands asks for `ask`, radians to the right: the inner one turns further */
  steer(i: number, ask: number): number {
    const { wheel, axle } = this.wheels[i], share = axle.steer ?? 0
    if (!share || !ask) return 0
    const t = Math.tan(clamp(ask * share, -1.35, 1.35)), ahead = wheel.at[0] - this.turnsAt
    if (Math.abs(ahead) < 0.05) return Math.atan(t)
    return Math.atan(t / Math.max(0.2, 1 - ((this.rig.ackermann ?? 0.6) * wheel.at[2] * t) / ahead))
  }

  /** `travel`: up from rest, m, for every wheel; `ask`: as for `steer` */
  stand(i: number, travel: readonly number[], ask: number): Stand {
    const { wheel, axle, other, side } = this.wheels[i], up = travel[i] ?? 0, hang = axle.hang ?? 'arms', [x, y, z] = wheel.at
    const steer = this.steer(i, ask) + (side ? -side * (axle.toe_deg ?? 0) * RAD : 0)
    let lean = (axle.camber_deg ?? 0) * RAD, at: V3 = [x, y + up, z], kingpin: V3 = [-Math.sin((axle.caster_deg ?? 0) * RAD), Math.cos((axle.caster_deg ?? 0) * RAD), 0]
    const curve = this.curves[i]
    if (hang === 'fixed') at = [x, y, z]
    else if (curve) {
      lean += read(curve, curve.lean, up)
      at = [x, y + up, z + side * read(curve, curve.out, up)]
      const u = axle.upper, l = axle.lower
      if (u && l) kingpin = unit([kingpin[0], kingpin[1], (side * (u.out[0] - l.out[0])) / Math.max(0.05, u.out[1] - l.out[1])])
    } else if (hang === 'beam' && other >= 0) {
      // a stiff axle leans as a whole: what one wheel does, the other feels
      const across = Math.abs(z - this.wheels[other].wheel.at[2]), roll = Math.atan2(up - (travel[other] ?? 0), across)
      lean += -roll
    } else if (hang === 'fork') at = [x + (up * kingpin[0]) / Math.max(0.2, kingpin[1]), y + up, z]
    else if (hang === 'swingarm') {
      const [px, py] = axle.pivot ?? [x + wheel.radius * 1.6 * (x < this.turnsAt || !axle.steer ? 1 : -1), y + wheel.radius * 0.25], long = Math.hypot(x - px, y - py), dy = clamp(y + up - py, -long * 0.95, long * 0.95)
      at = [px + Math.sign(x - px || -1) * Math.sqrt(long * long - dy * dy), py + dy, z]
    }
    // leaning first, about the length of the vehicle; then steered about the line through the two outer joints
    const s = side || 1, axis0: V3 = [0, -s * Math.sin(lean), Math.cos(lean)]
    const axis = steer ? about(axis0, kingpin, -steer) : axis0
    return { at, axis, camber: side ? -Math.asin(clamp(axis[1] * s, -1, 1)) : 0, steer }
  }

  /** the lean of a wheel at rest and in the middle: what its grip is measured from */
  rest(i: number): number { return this.stand(i, [], 0).camber }
}
