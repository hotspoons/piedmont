// How a mode moves: legs, wheels, and (air.ts) wings and rotors, against one idea of the world.
//
// PURE NUMBERS, like transport.ts, and in its frame: x east, y up, z south, yaw 0 = north and
// growing to the east. A step takes the state and the player's intent and moves the state on; what
// the world is made of arrives through `Around`, so a test can hand it a wall and a kerb and the
// game hands it the physics world (collide.ts).
import type { CraftState, Vec3 } from '../move/transport'
import type { AirSpec, BoatSpec, Body, LegSpec, ModeRow, WheelSpec } from './registry'
import { stepOther } from '../vehicles/hooks'
import { stepAir } from './air'
import { stepBoat } from './boat'

export const G = 9.81

/** what the player is asking for, whatever the device; every axis is -1…1 */
export interface Intent {
  /** forward / back: W and S, the trigger or the stick */
  fwd: number
  /** right / left */
  side: number
  /** the second pair of the stick: a sidestep for what hovers, the bank for a wing */
  strafe: number
  /** turn on the spot, rudder */
  turn: number
  /** straight up / down */
  lift: number
  /** nose up / down */
  nose: number
  boost: boolean
  /** on foot, how many times as fast as their legs would: a spell's doing (game/powers) */
  quick?: number
  /** jump, hop, air brake */
  jump: boolean
}
export const STILL: Intent = { fwd: 0, side: 0, strafe: 0, turn: 0, lift: 0, nose: 0, boost: false, jump: false }

export interface Hit {
  /** how much of the move was made, 0…1 */
  t: number
  /** out of what was hit */
  nx: number
  ny: number
  nz: number
}

export interface Around {
  /** the highest thing to stand on at x, z that is no higher than `y`, or null where nothing is known */
  support: (x: number, z: number, y: number) => number | null
  /** what a body standing at `at` meets on the way along `d`; `lift` keeps it that far off the floor */
  sweep: (at: Vec3, d: Vec3, body: Body, lift: number) => Hit | null
  /** 0 on the pavement, 1 on grass and dirt */
  soft: (x: number, z: number) => number
  /** the water at x, z: where its surface is and how deep it gets */
  water: (x: number, z: number) => { y: number; depth: number; /** a bridge is over it: the ground there is the bridge */ under?: boolean } | null
  /** m the ground as it is drawn stands over a floor at `y`: away from roads and streams it is a coarse mesh, and a person can be out of sight in it */
  hides?: (x: number, z: number, y: number) => number
  /** m the waves stand above that surface now, as they are drawn */
  wave?: (x: number, z: number) => number
}

export interface ModeState extends CraftState {
  /** m/s along the nose */
  speed: number
  /** m/s across it, + right: a skid */
  slide: number
  /** where the player looks: the walkers go by it, and the camera follows it */
  look: { yaw: number; pitch: number }
  /** the front wheel, rad, + right */
  steer: number
  /** how hard it is working, 0…1: legs, wings and rotors move by it */
  effort: number
  /** the throttle lever and the flight path a wing holds with nobody on the stick */
  lever: number
  /** something with wings has come to rest on the ground and has not been asked to go since */
  parked: boolean
  path: number
  /** rad/s a wing flown by its own stick is rolling at, and how far into a roll that is kept up it is, 0 to 1 */
  spin: number
  rolling: number
  /** the way it is going, for a level view from behind: not its nose's while that points back in a loop, and for how long, s */
  heading: number
  back: number
  /** the burner is lit */
  lit: boolean
  /** in water to the waist or deeper */
  wet: boolean
  /** how hard it met something this step, m/s; 0 when it did not */
  bump: number
  /** upward speed the last step on the ground had: what a crest throws it into the air with */
  climb: number
  /** an animal's head on its way to what it bites or grazes */
  mouth?: Mouthing
}
/** how far the muzzle is on its way, 0…1; to what height above the feet, m, and how far to the right, rad; and its chewing, -1…1 */
export interface Mouthing { k: number; y: number; yaw: number; chew: number }
export const STILL_MOUTH: Mouthing = Object.freeze({ k: 0, y: 0, yaw: 0, chew: 0 })

export function modeState(at: Vec3, yaw: number): ModeState {
  return {
    at: { ...at }, vel: { x: 0, y: 0, z: 0 }, yaw, pitch: 0, roll: 0, phase: 0, stalled: false, grounded: false,
    speed: 0, slide: 0, look: { yaw, pitch: 0 }, steer: 0, effort: 0, lever: 0.75, parked: false, path: 0, spin: 0, rolling: 0, heading: yaw, back: 0, lit: false, wet: false, bump: 0, climb: 0,
  }
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** the part of the way to go in `dt` at a rate per second */
export const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)
/** an angle brought to -π…π */
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const toward = (v: number, to: number, by: number) => (v < to ? Math.min(to, v + by) : Math.max(to, v - by))

/**
 * Move through the world by `d`, sliding along what is met. Returns the speed it met it at.
 * `flat` keeps a walker's or a wheel's slide level: a wall is a wall, not a ramp.
 */
export function travel(s: ModeState, d: Vec3, body: Body, lift: number, world: Around, flat: boolean): number {
  let left = { ...d }
  let bump = 0
  for (let i = 0; i < 3; i++) {
    const len = Math.hypot(left.x, left.y, left.z)
    if (len < 1e-7) break
    const h = world.sweep(s.at, left, body, lift)
    if (!h) { s.at.x += left.x; s.at.y += left.y; s.at.z += left.z; break }
    // a hair short of it, so the next step does not begin inside
    const t = Math.max(0, h.t - 0.012 / len)
    s.at.x += left.x * t; s.at.y += left.y * t; s.at.z += left.z * t
    let { nx, ny, nz } = h
    if (flat) { ny = 0; const n = Math.hypot(nx, nz); if (n < 1e-4) break; nx /= n; nz /= n }
    const into = s.vel.x * nx + s.vel.y * ny + s.vel.z * nz
    if (into < 0) { bump = Math.max(bump, -into); s.vel.x -= into * nx; s.vel.y -= into * ny; s.vel.z -= into * nz }
    left = { x: left.x * (1 - t), y: left.y * (1 - t), z: left.z * (1 - t) }
    const rest = left.x * nx + left.y * ny + left.z * nz
    if (rest < 0) { left.x -= rest * nx; left.y -= rest * ny; left.z -= rest * nz }
  }
  return bump
}

/**
 * How deep the water is over a floor at height y. The bed under drawn water is not modelled: the
 * ground lies a few centimetres below the surface and the depth is a guess (world/waterindex.ts).
 * And an outline often runs on over a bank that stands above it, where none is seen. So it is as
 * deep as the guess only where it covers the ground, coming in over the first centimetres.
 */
export function waterOver(y: number | null, w: { y: number; depth: number } | null): number {
  if (!w) return 0
  return y === null ? w.depth : clamp((w.y - y) * 20, 0, w.depth)
}

/** m out of the water a swimmer can haul themselves: a quay, a pier, a steep bank */
const HAUL = 1.15
/** m of a body under the surface as it swims, of its height */
export const SUNK = 0.72

/** the floor under the feet, or the height a body floats at: how deep a swimmer sits, and how wet it is */
function floorAt(s: ModeState, body: Body, world: Around): { y: number; wet: number } | null {
  const w = world.water(s.at.x, s.at.z)
  // a swimmer's feet hang below the ground that lies just under the drawn water
  const y = world.support(s.at.x, s.at.z, Math.max(s.at.y, s.wet && w ? w.y - body.step + 0.05 : -Infinity) + body.step)
  // under a bridge the only ground anybody knows of may be the bridge, over their head
  const over = waterOver(w?.under && y !== null && y > s.at.y + 2 ? null : y, w)
  if (!w || over <= 0) return y === null ? null : { y, wet: 0 }
  const deep = Math.min(over, body.height * SUNK)
  return { y: w.y - deep, wet: deep }
}

/** down onto the floor, up a step, or falling: shared by everything that stands. Returns the wet depth */
function stand(s: ModeState, body: Body, world: Around, dt: number, was: Vec3): number {
  const f = floorAt(s, body, world)
  if (!f) { s.at.y = was.y; s.vel.y = 0; s.grounded = true; return 0 }
  const rise = f.y - was.y
  const run = Math.hypot(s.at.x - was.x, s.at.z - was.z)
  // out of the water it is the surface that counts, not how deep the feet were
  const out = s.wet && f.y <= (world.water(was.x, was.z)?.y ?? -Infinity) + HAUL
  if (s.grounded && rise > body.step && rise > run * 1.3 && !out) {
    // unless it is the ground that came up: somebody set down by a jump stands on the coarse ground until the
    // fine tiles land, and those can lie metres higher. They were left under the world for good (2026-12-27)
    const here = world.support(was.x, was.z, was.y + body.step)
    if (here !== null && here > was.y + body.step) {
      s.at.x = was.x; s.at.z = was.z; s.at.y = here
      s.climb = 0
      return 0
    }
    // too high to step onto and too steep to climb: as good as a wall
    s.at.x = was.x; s.at.z = was.z; s.at.y = was.y
    s.bump = Math.max(s.bump, Math.hypot(s.vel.x, s.vel.z))
    s.vel.x = s.vel.z = 0
    return f.wet
  }
  if (s.grounded) {
    // the way the floor falls away: a step or a slope is followed down, a drop is a fall
    const fall = s.climb * dt - 0.5 * G * dt * dt
    if (rise >= fall - Math.max(0.12, body.step * 0.6) - run * 0.7 && s.vel.y <= 0.01) {
      s.at.y = f.y
      return f.wet
    }
    s.grounded = false
    s.vel.y = Math.max(s.vel.y, Math.min(s.climb, 8))
  }
  s.vel.y -= G * dt
  s.at.y = was.y + s.vel.y * dt
  if (s.at.y <= f.y) {
    s.bump = Math.max(s.bump, s.vel.y < -7 ? -s.vel.y - 7 : 0)
    s.at.y = f.y
    s.vel.y = 0
    s.climb = 0
    s.grounded = true
  }
  return f.wet
}

/** a swimmer against a quay or the side of a pier: up on to it, when there is somewhere to stand */
function haulOut(s: ModeState, body: Body, world: Around, way: number): boolean {
  const line = world.water(s.at.x, s.at.z)?.y
  if (line === undefined) return false
  const go = body.radius * 2 + 0.25, d = { x: Math.sin(way) * go, y: 0, z: -Math.cos(way) * go }
  const top = world.support(s.at.x + d.x, s.at.z + d.z, line + HAUL)
  if (top === null || top < line - 0.1 || top > line + HAUL) return false
  if (world.sweep({ x: s.at.x, y: top + 0.05, z: s.at.z }, d, body, body.step)) return false
  s.at = { x: s.at.x + d.x, y: top, z: s.at.z + d.z }
  s.vel.x *= 0.3; s.vel.z *= 0.3
  return true
}

/** legs: it goes where it is asked at the pace it is asked, and turns its body to follow */
function stepLegs(m: LegSpec, body: Body, s: ModeState, c: Intent, dt: number, world: Around, first: boolean): void {
  // the look comes round with the turn keys, and drifts behind somebody walking off to one side
  s.look.yaw = wrap(s.look.yaw + (c.turn * 2.2 + (first ? 0 : c.side * 0.55)) * dt)
  const ask = Math.min(1, Math.hypot(c.fwd, c.side))
  const pace = (c.boost ? m.run : m.walk) * (s.wet ? 0.5 : 1) * (c.quick ?? 1)
  const way = s.look.yaw + Math.atan2(c.side, c.fwd)
  // four legs come round after the rider's look; a person's body is where the head is
  first &&= !m.base
  if (first) s.yaw = s.look.yaw
  else if (ask > 0.05) {
    // a big animal comes round in a bend, a person on the spot
    const turn = m.turn / (1 + s.speed * 0.12)
    s.yaw = wrap(s.yaw + clamp(wrap(way - s.yaw) * 9, -turn, turn) * dt)
  }
  const go = first ? way : s.yaw
  // in third person nobody walks sideways: the pace comes up as the body comes round
  const facing = first ? 1 : Math.max(0, Math.cos(way - s.yaw))
  const want = ask * pace * facing
  const vx = Math.sin(go) * want, vz = -Math.cos(go) * want
  // off the ground there is little to push against
  const by = m.accel * (s.grounded ? 1 : 0.15) * dt
  const dx = vx - s.vel.x, dz = vz - s.vel.z, d = Math.hypot(dx, dz)
  const k = d > by ? by / d : 1
  s.vel.x += dx * k
  s.vel.z += dz * k
  if (c.jump && s.grounded && !s.wet) { s.vel.y = m.jump; s.grounded = false; s.climb = 0 }
  const was = { ...s.at }
  s.bump = travel(s, { x: s.vel.x * dt, y: 0, z: s.vel.z * dt }, body, body.step, world, true)
  if (s.wet && s.bump > 0 && ask > 0.05 && haulOut(s, body, world, go)) s.bump = 0
  s.wet = stand(s, body, world, dt, was) > body.height * 0.45
  // a head that meets the lintel in a jump comes down
  if (!s.grounded && s.vel.y > 0 && world.sweep(was, { x: 0, y: s.vel.y * dt, z: 0 }, body, body.step)) { s.vel.y = 0; s.at.y = was.y }
  let slope = 0
  if (s.grounded) {
    s.climb = 0
    if (m.base && !s.wet) {
      const hx = Math.sin(s.yaw) * m.base * 0.5, hz = -Math.cos(s.yaw) * m.base * 0.5, up = s.at.y + body.step
      const a = world.support(s.at.x + hx, s.at.z + hz, up) ?? s.at.y, b = world.support(s.at.x - hx, s.at.z - hz, up) ?? s.at.y
      slope = clamp(Math.atan2(a - b, m.base), -0.6, 0.6)
    }
  }
  s.pitch += (slope - s.pitch) * ease(9, dt)
  s.roll += (0 - s.roll) * ease(9, dt)
  s.steer += (clamp(wrap(way - s.yaw) * (ask > 0.05 ? 1 : 0), -0.8, 0.8) - s.steer) * ease(6, dt)
  const v = Math.hypot(s.vel.x, s.vel.z)
  s.speed = v
  const run = clamp((v - m.walk) / Math.max(0.1, m.run - m.walk), 0, 1)
  s.effort = v < 0.05 ? 0 : 0.35 + 0.65 * run
  s.phase = (s.phase + (v / (m.stride[0] + (m.stride[1] - m.stride[0]) * run)) * dt) % 1
}

/** m of water that still can be driven through */
const FORD = 0.45

/** m/s² the slowest of them backs with: enough for the hill it came down */
const REVERSE = 5

/** wheels: a bicycle model with a grip limit, on the ground under both axles */
function stepWheels(m: WheelSpec, body: Body, s: ModeState, c: Intent, dt: number, world: Around): void {
  const soft = world.soft(s.at.x, s.at.z)
  const hold = 1 - (1 - m.soft) * soft
  const top = (c.boost ? m.top : m.cruise) * hold * (s.wet ? 0.25 : 1)
  let v = Math.sin(s.yaw) * s.vel.x - Math.cos(s.yaw) * s.vel.z
  let across = Math.cos(s.yaw) * s.vel.x + Math.sin(s.yaw) * s.vel.z
  if (s.grounded) {
    if (c.jump && !m.hop) v = toward(v, 0, m.brake * dt)
    else if (c.fwd > 0) {
      if (v < -0.2) v = toward(v, 0, m.brake * dt)
      else if (v < top) v = Math.min(top, v + m.accel * c.fwd * hold * (1 - 0.85 * (v / top) ** 2) * dt)
    } else if (c.fwd < 0) {
      if (v > 0.3) v = toward(v, 0, -c.fwd * m.brake * (0.55 + 0.45 * hold) * dt)
      else v = toward(v, -m.reverse, Math.max(REVERSE, m.accel * hold) * dt)
    }
    // the hill pulls, and rolling and the air hold back; stood still it stays where it was left
    const pull = -G * Math.sin(s.pitch)
    const drag = m.roll * (1 + soft * 3) + 0.0016 * v * v + (v > top ? 1.5 : 0)
    if (Math.abs(v) < 0.4 && c.fwd === 0 && Math.abs(pull) < 1.6) v = toward(v, 0, 2 * dt)
    else v = toward(v + pull * dt, 0, drag * dt)
  }
  // the bars turn less the faster it goes, and the tyres have the last word
  const want = c.side * m.steer / (1 + (Math.abs(v) / 9) ** 1.35)
  s.steer += (want - s.steer) * ease(9, dt)
  const grip = m.grip * hold
  let rate = (v * Math.tan(s.steer)) / m.base
  const most = grip / Math.max(1.5, Math.abs(v))
  rate = clamp(rate, -most, most)
  // standing, it can still be walked round
  if (Math.abs(v) < 1 && c.side) rate += c.side * 1.1 * (1 - Math.abs(v))
  if (!s.grounded) rate *= 0.35
  s.yaw = wrap(s.yaw + rate * dt)
  across *= s.grounded ? Math.exp(-(2.5 + 6 * hold) * dt) : 1
  s.vel.x = Math.sin(s.yaw) * v + Math.cos(s.yaw) * across
  s.vel.z = -Math.cos(s.yaw) * v + Math.sin(s.yaw) * across
  if (c.jump && m.hop > 0 && s.grounded) { s.vel.y = m.hop; s.grounded = false }

  const was = { ...s.at }
  s.bump = travel(s, { x: s.vel.x * dt, y: 0, z: s.vel.z * dt }, body, body.step, world, true)
  const wet = stand(s, body, world, dt, was)
  s.wet = wet > 0.35
  // deep water is as far as wheels go: it can only be backed out of
  if (wet > FORD && wet > (floorAt({ ...s, at: was }, body, world)?.wet ?? 0) + 1e-4) {
    s.at.x = was.x; s.at.z = was.z; s.at.y = Math.min(s.at.y, was.y)
    s.bump = Math.max(s.bump, Math.abs(v))
    s.vel.x = s.vel.z = 0
  }
  // the slope between the axles: the pitch, the push of the hill, and what a crest throws it with
  const hx = Math.sin(s.yaw) * m.base * 0.5, hz = -Math.cos(s.yaw) * m.base * 0.5
  if (s.grounded && !wet) {
    const up = s.at.y + body.step
    const a = world.support(s.at.x + hx, s.at.z + hz, up) ?? s.at.y, b = world.support(s.at.x - hx, s.at.z - hz, up) ?? s.at.y
    const slope = Math.atan2(clamp(a, s.at.y - 1, up) - clamp(b, s.at.y - 1, up), m.base)
    s.pitch += (slope - s.pitch) * ease(14, dt)
    s.climb = Math.sin(s.pitch) * v
  } else if (s.grounded) s.pitch += (0 - s.pitch) * ease(6, dt)
  else s.pitch += (clamp(Math.atan2(s.vel.y, Math.max(4, Math.abs(v))), -0.5, 0.5) - s.pitch) * ease(2, dt)
  const lean = m.lean > 0 ? Math.atan((v * rate) / G) * m.lean : ((v * rate) / G) * m.lean
  s.roll += (clamp(lean, -0.95, 0.95) - s.roll) * ease(7, dt)
  s.speed = Math.sin(s.yaw) * s.vel.x - Math.cos(s.yaw) * s.vel.z
  s.slide = across
  s.effort = c.fwd > 0 ? clamp(0.4 + c.fwd * 0.6, 0, 1) : 0
  // metres rolled, for the wheels and the pedals
  s.phase += s.speed * dt
  s.look.yaw = s.yaw
}

/** what has feet and wings: on the ground it walks, a jump is the first beat, and it lands running */
function stepWinged(m: AirSpec, legs: LegSpec, body: Body, s: ModeState, c: Intent, dt: number, world: Around): Intent {
  // the jump key beats upward: nothing with feet has an air brake
  const up = c.jump ? 1 : c.lift
  if (!s.grounded) {
    stepAir(m, body, s, { ...c, jump: false, lift: up }, dt, world)
    return c
  }
  s.path = 0
  if (up > 0 && !s.wet) {
    const go = Math.max(s.speed, m.craft.stallMs * 0.7)
    s.vel = { x: Math.sin(s.yaw) * go, y: legs.jump, z: -Math.cos(s.yaw) * go }
    s.at.y += 0.12
    s.grounded = false
    s.path = m.climb * 0.6
    s.phase = 0
    return c
  }
  // it turns with the bank keys, and the keys for back only stop it
  stepLegs(legs, body, s, { ...c, turn: clamp(c.turn + c.side + c.strafe, -1, 1), side: 0, fwd: Math.max(0, c.fwd), jump: false }, dt, world, false)
  return c
}

const SUB = 1 / 60

type Move = (row: ModeRow, s: ModeState, c: Intent, dt: number, world: Around, first: boolean) => Intent
/** the movement models by name. Each gives back what is still being asked for: a jump is asked for once */
const MOVES: Record<string, Move> = {
  legs: (r, s, c, d, w, first) => { stepLegs(r.motion as LegSpec, r.body, s, c, d, w, first); return c },
  wheels: (r, s, c, d, w) => { stepWheels(r.motion as WheelSpec, r.body, s, c, d, w); return c },
  boat: (r, s, c, d, w) => { stepBoat(r.motion as BoatSpec, r.body, s, c, d, w); return c },
  air: (r, s, c, d, w) => { const m = r.motion as AirSpec; if (m.legs) return stepWinged(m, m.legs, r.body, s, c, d, w); stepAir(m, r.body, s, c, d, w); return c },
}
/** one a program brought (vehicles/hooks.ts); until it does, or when it has failed, the vehicle stands */
const other: Move = (r, s, c, d, w) => { if (!stepOther(r, s, c, d, w)) s.speed = s.vel.x = s.vel.z = 0; return c }

/** Move a mode on by `dt`. The one entry the game and the tests call. */
export function stepMode(row: ModeRow, s: ModeState, c: Intent, dt: number, world: Around, first = false): void {
  let bump = 0
  for (let left = Math.min(0.2, dt); left > 1e-6; left -= SUB) {
    const d = Math.min(SUB, left)
    const m = row.motion
    s.bump = 0
    if (m) c = (Object.hasOwn(MOVES, m.model) ? MOVES[m.model] : other)(row, s, c, d, world, first)
    bump = Math.max(bump, s.bump)
    // a press is one jump, not one a step
    if (c.jump && (m?.model === 'legs' || (m?.model === 'wheels' && m.hop > 0))) c = { ...c, jump: false }
  }
  s.bump = bump
}
