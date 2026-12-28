// The hands on the stick: a player's keys turned into the controls transport.ts flies with.
//
// The flight models there are honest, and honest is unflyable on a keyboard: a helicopter whose
// collective is a key is either falling or climbing, and a wing whose stick is a key ends on its
// back. So the player asks for a RESULT (this bank, this climb, this way) and this works the stick
// to get it, the way fly-by-wire does. The physics underneath is unchanged, so a slow wing still
// stalls and a helicopter still has to tilt to go anywhere.
import { NEUTRAL, angleOfAttack, axes, fly, type Controls, type World } from '../move/transport'
import { G, clamp, ease, travel, wrap, type Around, type Intent, type ModeState } from './motion'
import type { AirSpec, Body } from './registry'

/** the pulse of a flapping wing averaged over a beat (transport.ts pushes 1.4 × thrust up, half the time) */
const BEAT_LIFT = 1.4 / Math.PI

/** the angle of attack a stunt pulls to at full stick: short of the stall */
const PULL = 0.34
/** s: the click and the stick going over are one flick */
const ASKED = 0.6
const TURN = Math.PI * 2
/** rad past level at which letting go still comes back to it, and does not go round again */
const PAST = 0.6
/** times its stalling speed that a wing wants before it is pulled up into a loop */
const LOOP_SPEED = 1.6

/**
 * STUNTS. Held over, an ordinary stick only banks: nobody rolls by turning hard. Asked for (`Intent.stunt`)
 * the stick is the ailerons and the elevator themselves, and stays so until it is let go. A roll goes on to the next
 * time the wings are level, so that one flick is one whole roll: it used to turn back the short way, and a player who
 * clicked and let go never saw one (Rich, 2026-12-28). A loop comes level by the short way round. Then the ordinary
 * hands take over. Null: nothing of the kind is on.
 */
function stunt(m: AirSpec, s: ModeState, c: Intent, dt: number): Controls['aero'] | null {
  const k = m.stunts, sp = m.craft
  if (!k || s.grounded) { s.stunt = null; s.asked = 0; return null }
  const over = clamp(c.side + c.strafe, -1, 1), nose = clamp(c.nose + c.lift, -1, 1), stick = Math.max(Math.abs(over), Math.abs(nose))
  s.asked = c.stunt ? ASKED : Math.max(0, s.asked - dt)
  // clicking a stick in pulls it off its edge, and the click can come first: either way round it counts
  if (s.asked > 0 && stick > 0.45) {
    const way = Math.abs(over) >= Math.abs(nose) ? (over > 0 ? 1 : -1) : 0, was = s.stunt
    if (!was || was.out || was.way !== way) s.stunt = { yaw: was?.yaw ?? s.yaw, out: false, way, turned: way ? wrap(s.roll) : 0, to: way * TURN }
    s.asked = 0
  } else if (s.stunt && !s.stunt.out && stick < 0.3) s.stunt.out = true
  if (!s.stunt) return null
  const v = Math.max(8, Math.hypot(s.vel.x, s.vel.y, s.vel.z)), { fwd, up } = axes(s.yaw, s.pitch, s.roll)
  const lift = (m.craft.lift * k.pull * v * v) / m.craft.massKg
  const rolls = s.stunt.way !== 0
  if (s.stunt.out && !rolls && Math.abs(s.roll) < Math.min(m.bank, 0.5)) { s.stunt = null; s.path = 0; return null }
  // what holds it up as it goes round: twice its weight while the wings lie flat, either way up, for nothing on edge
  let want = (G * up.y * (s.stunt.out && !rolls ? 1.5 : 1.9)) / lift
  let roll = over * k.roll, pull = 0
  if (rolls) {
    const t = s.stunt
    // the stick may cross to the other side: then it is that way's roll
    if (!t.out && over * t.way < -0.5) { t.way = t.way > 0 ? -1 : 1; t.to = t.way * TURN * Math.max(1, Math.ceil((t.way * t.turned) / TURN)) }
    while (!t.out && t.way * (t.turned - t.to) > PAST) t.to += t.way * TURN
    if (t.out) {
      const left = t.to - t.turned
      if (Math.abs(left) < 0.2) { s.stunt = null; s.path = 0; return null }
      roll = clamp(left * 4, -k.roll, k.roll)
      s.path = 0
    } else roll = t.way * Math.max(0.6, Math.abs(over)) * k.roll
    t.turned += roll * dt
  } else if (s.stunt.out) {
    // near the vertical there is no level to roll to yet: the nose comes down first
    roll = Math.abs(s.pitch) > 1.35 ? 0 : clamp(-s.roll * 4, -k.roll, k.roll)
    s.path = 0
  } else if (Math.abs(nose) > 0.3) {
    // too slow to get over the top, it holds level with the throttle open until it is not, rather than hang there and fall
    const waits = nose > 0 && v < sp.stallMs * LOOP_SPEED && up.y > 0.7 && s.vel.y < v * 0.2
    if (waits) want = (G - s.vel.y * 1.5) / lift
    else { want = nose * PULL; pull = nose * 0.5 }
  }
  const now = angleOfAttack(s.vel, fwd, up)
  s.lever = Math.min(1, s.lever + dt)
  return { roll, pitch: clamp((clamp(want, -PULL, PULL) - now) * 7 + pull, -k.pitch, k.pitch), pull: k.pull }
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

  const aero = stunt(m, s, c, dt)
  if (aero) return { ...out, yaw: 0, throttle: s.lever, aero }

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
    if (stick) s.path = clamp(s.path + stick * 0.6 * dt, -1.1, m.climb)
    else if (Math.abs(s.path) < 0.12) s.path *= Math.exp(-2 * dt)
    // no speed, no climb: the nose goes down before the wing lets go
    const spare = (v - sp.stallMs * 1.08) / (sp.stallMs * 0.25)
    if (!s.grounded) s.path = Math.min(s.path, clamp(spare, -0.25, 1) * 1.2)
  }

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
