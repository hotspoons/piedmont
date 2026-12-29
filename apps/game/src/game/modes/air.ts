// The hands on the stick: a player's keys turned into the controls transport.ts flies with.
//
// The flight models there are honest, and honest is unflyable on a keyboard: a helicopter whose
// collective is a key is either falling or climbing, and a wing whose stick is a key ends on its
// back. So the player asks for a RESULT (this bank, this climb, this way) and this works the stick
// to get it, the way fly-by-wire does. The plane and the jet are the exception: theirs is the stick (`direct`). The physics underneath is unchanged, so a slow wing still
// stalls and a helicopter still has to tilt to go anywhere.
import { NEUTRAL, angleOfAttack, axes, fly, type Controls, type World } from '../move/transport'
import { G, clamp, ease, travel, wrap, type Around, type Intent, type ModeState } from './motion'
import type { AirSpec, Body } from './registry'

/** the pulse of a flapping wing averaged over a beat (transport.ts pushes 1.4 × thrust up, half the time) */
const BEAT_LIFT = 1.4 / Math.PI

/** the angle of attack it pulls to and no further: short of the stall */
const PULL = 0.34
/** g it is turned by with the stick right back, where the vehicle does not say, and pushed by with it right forward */
const PULL_G = 5, PUSH_G = 3
/** rad the rudder holds the nose off to one side */
const SLIP = 0.12
/** how quickly the roll comes up to what the stick asks and dies away after it, 1/s */
const ROLL_LAG = 14

/** a stick is fine about its middle and all there at its edge */
const feel = (v: number): number => v * (0.45 + 0.55 * Math.abs(v))

/**
 * THE STICK ITSELF, for what has `stunts`: over is how fast it rolls, for as long as it is held, right round and round
 * again; let go, it stays at the bank it has got to, upside down too. Nothing rolls it level but the player. Back is how
 * hard the wing pulls, along its own up: level that is a climb, banked it is the turn, held it is a loop. Let go, the
 * wing carries one weight, so a bank left alone comes round slowly and its nose sinks, as a real one does. (Rich,
 * 2026-12-28: "traditional flight sim controls, no auto-return to vertical".) It used to fly to a bank, and to roll
 * only when a second button was clicked.
 */
function direct(m: AirSpec, s: ModeState, c: Intent, dt: number): Controls['aero'] {
  const k = m.stunts!, sp = m.craft
  const over = clamp(c.side + c.strafe, -1, 1), nose = clamp(c.nose + c.lift, -1, 1)
  const v = Math.max(8, Math.hypot(s.vel.x, s.vel.y, s.vel.z)), { fwd, right, up } = axes(s.yaw, s.pitch, s.roll)
  const lift = (sp.lift * k.pull * v * v) / sp.massKg
  const path = Math.asin(clamp(s.vel.y / v, -1, 1))
  // ailerons want air over them
  s.spin += (feel(over) * k.roll * clamp(v / (sp.stallMs * 1.3), 0.25, 1) - s.spin) * ease(ROLL_LAG, dt)
  // one weight, less what the slope carries. Kept rolling, the wing pushes while it is upside down and pulls while it is
  // not, which is how a roll is flown without coming out of it lower
  s.rolling += (Math.abs(over) - s.rolling) * ease(over ? 1.6 : 6, dt)
  const now = angleOfAttack(s.vel, fwd, up), off = clamp((s.path - path) * v, -G, G)
  let want = G * Math.cos(path) * (1 - s.rolling) + (1.9 * G + 2 * off) * up.y * s.rolling
  if (nose) {
    const at = feel(nose)
    want += at > 0 ? at * ((m.turnG ?? PULL_G) * G - want) : at * (PUSH_G * G + want)
    s.path = path
  } else if (s.rolling < 0.2) {
    // wings level and nobody on the stick: it keeps to the slope it was left on, once the wing has let go of the pull
    if (over || up.y < 0 || Math.abs(right.y) > 0.25 || Math.abs(now - want / lift) > 0.04) s.path = path
    else want += clamp(off, -G * 0.4, G * 0.4)
  }
  let alpha = clamp(want / lift, -PULL, PULL)
  // too slow to fly, the nose goes down by itself, and that is the way out of it
  if (v < sp.stallMs * 1.05) alpha = Math.min(alpha, 0.1)
  const slip = (s.vel.x * right.x + s.vel.y * right.y + s.vel.z * right.z) / v
  // the nose goes round with the path (the second half), and closes on what is asked (the first)
  const pitch = (alpha - now) * 7 + (v < sp.stallMs ? 0 : (lift * now - G * up.y) / v)
  const yaw = (slip + SLIP * c.turn) * 4 - (G * right.y) / v
  return { roll: s.spin, pitch: clamp(pitch, -k.pitch, k.pitch), yaw: clamp(yaw, -sp.rate.yaw, sp.rate.yaw), pull: k.pull }
}

/**
 * The way it is going, for a view that keeps the horizon: the nose's own heading, except that one which has come over the
 * top of a loop points back and is not going back yet. Left flying upside down it is, and the view comes round.
 */
function heading(s: ModeState, dt: number): void {
  if (Math.cos(s.pitch) < 0.25) return
  const back = Math.abs(wrap(s.yaw - s.heading)) > Math.PI / 2 && Math.cos(s.roll) < 0
  s.back = back ? s.back + dt : 0
  s.heading = back && s.back < 4 ? wrap(s.yaw + Math.PI) : s.yaw
}

/** how far it leans with the stick right over: `bank`, or as far as `turnG` takes at a speed whose wings will carry it */
export function fullBank(m: AirSpec, v: number): number {
  if (!m.turnG) return m.bank
  const can = (m.craft.lift * v * v * 0.24) / (m.craft.massKg * G)
  return Math.max(Math.min(m.bank, 1), Math.acos(1 / Math.max(1.0001, Math.min(m.turnG, can))))
}

/** m/s on the ground: slower than this, with nothing asked of it, it has stopped for good */
const PARKS = 1.5

/**
 * On its wheels, nothing with wings goes anywhere by itself. It used to: what flaps beat its way back to flying speed as
 * soon as the brake was let go, and an engine stood at three quarters from the moment somebody got in, so that nobody
 * could land and get out (Rich, 2026-12-28).
 */
function wing(m: AirSpec, s: ModeState, c: Intent, dt: number): Controls {
  const sp = m.craft
  const flaps = sp.flight === 'flap'
  const v = Math.hypot(s.vel.x, s.vel.y, s.vel.z)
  const level = Math.hypot(s.vel.x, s.vel.z)
  const stick = clamp(c.nose + c.lift, -1, 1)
  const out: Controls = { ...NEUTRAL, yaw: c.turn + (s.grounded ? c.side : 0), boost: c.boost && !flaps }

  // on a slope or a kerb it leaves the ground for a frame, and is parked all the same; dropped off an edge it flies
  if (c.fwd > 0 || stick > 0 || s.vel.y < -4) s.parked = false
  else if (s.grounded && Math.abs(s.speed) < PARKS) s.parked = true

  if (flaps) {
    // it beats to go faster, to climb, and to stay up; otherwise it glides
    const want = c.fwd > 0 ? sp.stallMs * (c.boost ? 4 : 2.8) : sp.stallMs * 1.7
    out.throttle = clamp(Math.max((want - v) * 0.22, stick > 0 ? clamp(0.4 + (sp.stallMs * 2.2 - v) * 0.2, 0.3, 0.9) : 0, s.grounded ? (c.fwd > 0 || stick > 0 ? 1 : 0) : 0), 0, 1)
    if (stick < 0) out.throttle = Math.min(out.throttle, 0.2)
    // down, and not asked to go: it folds and rolls to a stop
    out.brake = c.fwd < 0 || c.jump || s.parked || (s.grounded && c.fwd <= 0 && stick <= 0)
    if (out.brake && stick <= 0) out.throttle = 0
    s.path += (stick * m.climb - s.path) * ease(3, dt)
  } else {
    s.lever = clamp(s.lever + c.fwd * (m.spool ?? 0.45) * dt, 0, 1)
    if (s.parked) s.lever = 0
    out.throttle = s.lever
    // the throttle all the way back and still held back is the brake: one trigger, less and less and then stop
    out.brake = c.jump || s.parked || (c.fwd < 0 && (s.grounded || s.lever <= 0))
    // the stick moves the path and letting go holds it; near level it finds level
    if (m.stunts && !s.grounded) { /* the stick is the wing's own: direct() */ }
    else if (stick) s.path = clamp(s.path + stick * 0.6 * dt, -1.1, m.climb)
    else if (Math.abs(s.path) < 0.12) s.path *= Math.exp(-2 * dt)
    // no speed, no climb: the nose goes down before the wing lets go
    const spare = (v - sp.stallMs * 1.08) / (sp.stallMs * 0.25)
    if (!s.grounded && !m.stunts) s.path = Math.min(s.path, clamp(spare, -0.25, 1) * 1.2)
  }

  if (m.stunts && !s.grounded) return { ...out, aero: direct(m, s, c, dt) }
  s.spin = s.rolling = 0

  // by the short way round, whichever way up it is
  const bank = wrap((s.grounded ? 0 : clamp(c.side + c.strafe, -1, 1) * fullBank(m, v)) - s.roll)
  out.roll = Math.abs(bank) < 0.004 ? 0 : clamp((bank * 4) / sp.rate.roll, -1, 1)

  // the wing has to carry the weight across the bank and bend the path to the one asked for
  const now = Math.atan2(s.vel.y, Math.max(0.5, level))
  const beat = flaps ? (out.throttle * sp.thrustN * BEAT_LIFT) / sp.massKg : 0
  const n = (G * Math.cos(now) - beat) / Math.max(m.turnG ? 1 / (m.turnG * 1.15) : 0.3, Math.cos(s.roll)) + 1.6 * (s.path - now) * v
  const alpha = clamp((n * sp.massKg) / (sp.lift * Math.max(4, v * v)), -0.3, 0.37)
  const nose = v < sp.stallMs ? (flaps ? 0.25 : Math.min(0, now)) : now + alpha
  out.pitch = s.grounded && s.path <= 0.02 ? 0 : clamp((-(nose - s.pitch) * 7) / sp.rate.pitch, -1, 1)
  return out
}

function rotor(m: AirSpec, s: ModeState, c: Intent): Controls {
  const sp = m.craft
  const out: Controls = { ...NEUTRAL, yaw: clamp(c.turn + c.side, -1, 1) }
  const lift = clamp(c.lift + (c.jump ? 1 : 0), -1, 1)
  if (sp.flight === 'ufo') return { ...out, throttle: c.fwd, roll: c.strafe, lift, boost: c.boost }
  if (s.grounded && lift <= 0 && s.speed < 1) return out
  const along = Math.sin(s.yaw) * s.vel.x - Math.cos(s.yaw) * s.vel.z
  const across = Math.cos(s.yaw) * s.vel.x + Math.sin(s.yaw) * s.vel.z
  const up = G + 1.8 * (lift * m.rise - s.vel.y)
  if (sp.flight === 'omni') {
    out.throttle = clamp(c.fwd, 0, 1) * (c.boost ? 1 : 0.6)
    out.lift = ((up - (out.throttle * sp.thrustN) / sp.massKg) * sp.massKg) / (sp.thrustN * 0.8)
    out.slide = c.strafe * (c.boost ? 1 : 0.6)
    out.brake = c.fwd < 0 && !c.strafe
    return out
  }
  const lean = c.boost ? 0.6 : m.bank
  // tilted over with way on it comes round into the turn; standing, it only slides
  out.yaw = clamp(out.yaw + c.strafe * clamp(along * 0.02, 0, 0.5), -1, 1)
  // with the stick let go it tilts against the way it is drifting and stops itself
  const pitch = c.fwd ? -c.fwd * lean : clamp(along * 0.035, -0.32, 0.32)
  const roll = c.strafe ? c.strafe * lean : clamp(-across * 0.05 + out.yaw * Math.min(0.3, Math.abs(along) * 0.012), -0.35, 0.35)
  out.pitch = clamp((-(pitch - s.pitch) * 3.5) / sp.rate.pitch, -1, 1)
  out.roll = clamp((wrap(roll - s.roll) * 3.5) / sp.rate.roll, -1, 1)
  out.throttle = clamp((up * sp.massKg) / (sp.thrustN * Math.max(0.5, Math.cos(s.pitch) * Math.cos(s.roll))), 0, 1)
  return out
}

export function stepAir(m: AirSpec, body: Body, s: ModeState, c: Intent, dt: number, world: Around): void {
  const sp = m.craft
  const winged = sp.flight === 'wing' || sp.flight === 'flap'
  const stick = winged ? wing(m, s, c, dt) : rotor(m, s, c)
  const foot = s.at.y
  // it lands on roofs, decks and water as well as on the ground
  const under: World = {
    groundAt: (x, z) => {
      const y = world.support(x, z, foot + 0.6), w = world.water(x, z)
      return w && (y === null || y < w.y) ? w.y : y
    },
  }
  // `at` is where its wheels or skids are; the model there keeps its own middle off the ground
  const next = fly(sp, { ...s, at: { x: s.at.x, y: foot + sp.clearance, z: s.at.z } }, stick, dt, under)
  const d = { x: next.at.x - s.at.x, y: next.at.y - sp.clearance - foot, z: next.at.z - s.at.z }
  s.vel = next.vel; s.yaw = next.yaw; s.pitch = next.pitch; s.roll = next.roll
  heading(s, dt)
  s.phase = next.phase; s.stalled = next.stalled; s.grounded = next.grounded
  // off the floor by a little: the ground is the model's own business, and walls are this one's
  s.bump = travel(s, d, body, 0.25, world, false)
  if (s.bump > 6 && winged) { s.path = Math.max(s.path, 0.1); s.lever *= 0.6 }
  s.speed = Math.hypot(s.vel.x, s.vel.z) * (Math.sin(s.yaw) * s.vel.x - Math.cos(s.yaw) * s.vel.z < -0.5 ? -1 : 1)
  s.effort += ((s.grounded && !stick.throttle ? 0.15 : Math.max(sp.flight === 'flap' && c.nose + c.lift > 0 ? 0.85 : 0.3, clamp(Math.abs(stick.throttle), 0, 1))) - s.effort) * ease(2, dt)
  s.steer = stick.yaw * 0.4
  s.lit = !!stick.boost && s.lever > 0.4
  s.look.yaw = s.yaw
  s.wet = false
}
