// A car that stands on its own wheels: each where the model has it, as big as it is and with as much spring as the
// weight over it needs, on two axles or on six.
//
// The car of the physics engine (@apex/engine/physics/vehicle) has four wheels alike at the corners of a rectangle and
// sets their numbers every step. It stays as it is. What it says about a wheel goes through here on its way to Rapier's
// ray-cast controller and is shared out: the front left stands for the first axle's left side, the rear left for the
// last axle's and for those between that are nearer to it.
//
// WHAT IS REAL. Where each wheel is, its radius, its travel up and down, the weight on it, how far each one steers and
// its toe: Rapier works with those. Rapier knows nothing of a wheel that leans: it lays the axle flat on the road before
// it asks for grip. So the lean, which the arms give (vehicles/rig/arms.ts), is turned into grip here, by a rule of our
// own: a tyre holds best standing nearly upright and loses about a hundredth at three degrees, a tenth at ten. The arms
// themselves carry no force.
import type { Vehicle } from '@apex/engine/physics/vehicle'
import { type Rig, Rigged } from '../vehicles/rig/arms'

const G = 9.81
/** a tyre holds best with its top this far in, radians */
const BEST = -0.017
const LOSS = 3.4
const held = (lean: number) => Math.max(0.75, 1 - LOSS * (lean - BEST) ** 2)

export interface RigState {
  rigged: Rigged
  /** up from rest, m, for every wheel of the rig */
  readonly travel: number[]
  /** what the steering asks for, radians to the right */
  ask: number
  /** which wheels have something under them */
  readonly down: boolean[]
}
const rigs = new WeakMap<Vehicle, RigState>()
export const rigOf = (v: Vehicle): RigState | null => rigs.get(v) ?? null

/** the share of the weight on each axle for a body that sits level with its weight at `at`: as even as that allows */
export function shares(xs: number[], at: number): number[] {
  const n = xs.length, mean = xs.reduce((a, b) => a + b, 0) / n, spread = xs.reduce((a, x) => a + (x - mean) ** 2, 0)
  if (n < 2 || spread < 1e-6) return xs.map(() => 1 / n)
  const raw = xs.map((x) => Math.max(0.04, 1 / n + ((at - mean) * (x - mean)) / spread)), sum = raw.reduce((a, b) => a + b, 0)
  return raw.map((r) => r / sum)
}

const v3 = { x: 0, y: 0, z: 0 }

export function attachRig(v: Vehicle, rig: Rig): RigState | null {
  const c = v.controller, s = v.spec, axles = rig.axles.filter((a) => a.wheels.length)
  if (axles.length < 2) return null
  const xs = axles.map((a) => a.wheels.reduce((n, w) => n + w.at[0], 0) / a.wheels.length), last = axles.length - 1, load = shares(xs, s.comX ?? 0)
  const sag = () => G / (4 * Math.max(1e-3, v.profile.suspensionStiffness)), rigged = new Rigged(rig, sag())
  const state: RigState = { rigged, travel: rigged.wheels.map(() => 0), ask: 0, down: rigged.wheels.map(() => true) }

  /* ---- which wheel of Rapier's is which of the model's ---- */
  interface One { /** the wheel of the engine's four it follows */ lead: number; axle: number; wheel: number; share: number; radius: number }
  const ones: One[] = [], first = axles.map((_, i) => axles.slice(0, i).reduce((n, a) => n + a.wheels.length, 0))
  const add = (lead: number, a: number, side: number): One => {
    const list = axles[a].wheels, k = list.length < 2 ? 0 : side < 0 === list[0].at[2] < list[1].at[2] ? 0 : 1
    return { lead, axle: a, wheel: first[a] + k, share: load[a] / 2, radius: list[k].radius }
  }
  for (const [lead, a, side] of [[0, 0, -1], [1, 0, 1], [2, last, -1], [3, last, 1]]) ones.push(add(lead, a, side))
  for (let a = 1; a < last; a++) for (const side of [-1, 1]) ones.push(add((xs[0] - xs[a] < xs[a] - xs[last] ? 0 : 2) + (side < 0 ? 0 : 1), a, side))
  const axleY = s.axleY ?? -s.halfHeight
  for (const [i, o] of ones.entries()) {
    const at = rigged.wheels[o.wheel].wheel.at, alone = axles[o.axle].wheels.length < 2
    // one wheel in the middle is two of Rapier's, close together, with half the weight each
    const p = { x: at[0], y: axleY + o.radius - s.wheelRadius, z: alone ? at[2] + (i % 2 ? 0.02 : -0.02) : at[2] }
    if (i < 4) c.setWheelChassisConnectionPointCs(i, p)
    else c.addWheel(p, { x: 0, y: -1, z: 0 }, { x: 0, y: 0, z: 1 }, v.profile.suspensionRest, o.radius)
  }
  const group = [0, 1, 2, 3].map((lead) => ones.flatMap((o, i) => (o.lead === lead ? [i] : [])))

  /* ---- what the engine says of one of its four, said to all that follow it ---- */
  const own = {
    rest: c.setWheelSuspensionRestLength.bind(c), travel: c.setWheelMaxSuspensionTravel.bind(c), stiff: c.setWheelSuspensionStiffness.bind(c), press: c.setWheelSuspensionCompression.bind(c), relax: c.setWheelSuspensionRelaxation.bind(c),
    most: c.setWheelMaxSuspensionForce.bind(c), slip: c.setWheelFrictionSlip.bind(c), side: c.setWheelSideFrictionStiffness.bind(c), radius: c.setWheelRadius.bind(c), brake: c.setWheelBrake.bind(c), steer: c.setWheelSteering.bind(c), push: c.setWheelEngineForce.bind(c),
    force: c.wheelSuspensionForce.bind(c), across: c.wheelSideImpulse.bind(c), touches: c.wheelIsInContact.bind(c), long: c.wheelSuspensionLength.bind(c), update: c.updateVehicle.bind(c),
  }
  const each = (i: number, f: (k: number) => void) => { for (const k of group[i] ?? [i]) f(k) }
  const sum = (i: number, f: (k: number) => number | null) => { let n = 0; for (const k of group[i] ?? [i]) n += f(k) ?? 0; return n }
  // four times its share: a wheel with a quarter of the weight has the spring the profile names, and all sink alike
  const part = (k: number) => 4 * ones[k].share
  c.setWheelSuspensionRestLength = (i, x) => each(i, (k) => own.rest(k, x))
  c.setWheelMaxSuspensionTravel = (i, x) => each(i, (k) => own.travel(k, axles[ones[k].axle].bump === undefined ? x : Math.max(0.01, axles[ones[k].axle].bump! + sag())))
  c.setWheelSuspensionStiffness = (i, x) => each(i, (k) => own.stiff(k, x * part(k)))
  c.setWheelSuspensionCompression = (i, x) => each(i, (k) => own.press(k, x * part(k)))
  c.setWheelSuspensionRelaxation = (i, x) => each(i, (k) => own.relax(k, x * part(k)))
  c.setWheelMaxSuspensionForce = (i, x) => each(i, (k) => own.most(k, x * Math.max(1, part(k))))
  c.setWheelSideFrictionStiffness = (i, x) => each(i, (k) => own.side(k, x))
  c.setWheelRadius = (i) => each(i, (k) => own.radius(k, ones[k].radius))
  c.setWheelBrake = (i, x) => each(i, (k) => own.brake(k, x / group[i].length))
  c.setWheelEngineForce = (i, x) => each(i, (k) => own.push(k, x / group[i].length))
  c.wheelSuspensionForce = (i) => sum(i, own.force)
  c.wheelSideImpulse = (i) => sum(i, own.across)
  c.wheelIsInContact = (i) => (group[i] ?? [i]).some((k) => own.touches(k))
  // both front wheels are told the same angle, less than nothing to the right
  c.setWheelSteering = (i, x) => {
    if (i) return
    state.ask = -x
    for (const [k, o] of ones.entries()) own.steer(k, -rigged.stand(o.wheel, state.travel, state.ask).steer)
  }
  c.setWheelFrictionSlip = (i, x) => {
    const q = v.body.rotation(), ax = 2 * (q.x * q.z + q.w * q.y), ay = 2 * (q.y * q.z - q.w * q.x), az = 1 - 2 * (q.x * q.x + q.y * q.y)
    each(i, (k) => {
      const w = rigged.wheels[ones[k].wheel], n = own.touches(k) ? c.wheelContactNormal(k, v3 as never) : null
      if (!n || !w.side) return own.slip(k, x)
      // against the road and not against the body: a car that rolls in a bend takes its wheels with it
      const roll = Math.asin(Math.max(-1, Math.min(1, ax * n.x + ay * n.y + az * n.z))), lean = rigged.stand(ones[k].wheel, state.travel, state.ask).camber - w.side * roll
      own.slip(k, (x * held(lean)) / held(rigged.rest(ones[k].wheel)))
    })
  }
  /** the weight above the road, m, and half the sideways pull that would lift the inner wheels, m/s² */
  const high = Math.max(0.05, (s.comY ?? 0) + v.contactDrop), tips = (G * s.track) / 2 / high / 2
  c.updateVehicle = (dt, flags, groups, filter) => {
    const b = v.body, q = b.rotation(), side = [2 * (q.x * q.z + q.w * q.y), 2 * (q.y * q.z - q.w * q.x), 1 - 2 * (q.x * q.x + q.y * q.y)], fwd = { x: 1 - 2 * (q.y * q.y + q.z * q.z), y: 2 * (q.x * q.y + q.w * q.z), z: 2 * (q.x * q.z - q.w * q.y) }
    const across = () => { const l = b.linvel(); return l.x * side[0] + l.y * side[1] + l.z * side[2] }, was = across()
    own.update(dt, flags, groups, filter)
    // Rapier pushes a wheel sideways at a tenth of the height its weight really has, so that no car falls over; none
    // rolls in a bend either, and the springs have nothing to do. The rest of that push is given back here, up to half
    // of what it would take to lift the inner wheels.
    if (state.down.some(Boolean) && dt > 0) {
      const push = Math.max(-tips, Math.min(tips, (across() - was) / dt)) * s.massKg * high * 0.9 * dt
      b.applyTorqueImpulse({ x: -fwd.x * push, y: -fwd.y * push, z: -fwd.z * push }, true)
    }
    const still = v.profile.suspensionRest - sag()
    for (const [k, o] of ones.entries()) { const l = own.long(k); state.travel[o.wheel] = still - (l ?? still); state.down[o.wheel] = own.touches(k) }
  }

  /* ---- the solid box, where the body is ---- */
  if (rig.ahead) {
    const x = rig.ahead, l = s.halfLength * 2, h = s.halfHeight * 2, w = s.halfWidth * 2, m = s.massKg / 12
    v.collider.setTranslationWrtParent({ x, y: 0, z: 0 })
    // the weight stays where it was
    v.collider.setMassProperties(s.massKg, { x: (s.comX ?? 0) - x, y: s.comY ?? 0, z: 0 }, { x: m * (h * h + w * w), y: m * (l * l + w * w), z: m * (l * l + h * h) }, { x: 0, y: 0, z: 0, w: 1 })
  }
  v.applyProfile(v.profile)
  rigs.set(v, state)
  return state
}
