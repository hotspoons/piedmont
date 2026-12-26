// The hands on the stick: a player's keys turned into the controls transport.ts flies with.
//
// The flight models there are honest, and honest is unflyable on a keyboard: a helicopter whose
// collective is a key is either falling or climbing, and a wing whose stick is a key ends on its
// back. So the player asks for a RESULT (this bank, this climb, this way) and this works the stick
// to get it, the way fly-by-wire does. The physics underneath is unchanged, so a slow wing still
// stalls and a helicopter still has to tilt to go anywhere.
import { NEUTRAL, fly, type Controls, type World } from '../move/transport'
import { G, clamp, ease, travel, wrap, type Around, type Intent, type ModeState } from './motion'
import type { AirSpec, Body } from './registry'

/** the pulse of a flapping wing averaged over a beat (transport.ts pushes 1.4 × thrust up, half the time) */
const BEAT_LIFT = 1.4 / Math.PI

function wing(m: AirSpec, s: ModeState, c: Intent, dt: number): Controls {
  const sp = m.craft
  const flaps = sp.flight === 'flap'
  const v = Math.hypot(s.vel.x, s.vel.y, s.vel.z)
  const level = Math.hypot(s.vel.x, s.vel.z)
  const stick = clamp(c.nose + c.lift, -1, 1)
  const out: Controls = { ...NEUTRAL, yaw: c.turn + (s.grounded ? c.side : 0), boost: c.boost && !flaps }

  if (flaps) {
    // it beats to go faster, to climb, and to stay up; otherwise it glides
    const want = c.fwd > 0 ? sp.stallMs * (c.boost ? 4 : 2.8) : sp.stallMs * 1.7
    out.throttle = clamp(Math.max((want - v) * 0.22, stick > 0 ? clamp(0.4 + (sp.stallMs * 2.2 - v) * 0.2, 0.3, 0.9) : 0, s.grounded ? (c.fwd > 0 || stick > 0 ? 1 : 0) : 0), 0, 1)
    if (stick < 0) out.throttle = Math.min(out.throttle, 0.2)
    out.brake = c.fwd < 0 || c.jump
    if (out.brake && stick <= 0) out.throttle = 0
    s.path += (stick * m.climb - s.path) * ease(3, dt)
  } else {
    s.lever = clamp(s.lever + c.fwd * 0.45 * dt, 0, 1)
    out.throttle = s.lever
    out.brake = c.jump || (s.grounded && c.fwd < 0)
    // the stick moves the path and letting go holds it; near level it finds level
    if (stick) s.path = clamp(s.path + stick * 0.6 * dt, -1.1, m.climb)
    else if (Math.abs(s.path) < 0.12) s.path *= Math.exp(-2 * dt)
    // no speed, no climb: the nose goes down before the wing lets go
    const spare = (v - sp.stallMs * 1.08) / (sp.stallMs * 0.25)
    if (!s.grounded) s.path = Math.min(s.path, clamp(spare, -0.25, 1) * 1.2)
  }

  const bank = (s.grounded ? 0 : clamp(c.side + c.strafe, -1, 1) * m.bank) - s.roll
  out.roll = Math.abs(bank) < 0.004 ? 0 : clamp((bank * 4) / sp.rate.roll, -1, 1)

  // the wing has to carry the weight across the bank and bend the path to the one asked for
  const now = Math.atan2(s.vel.y, Math.max(0.5, level))
  const beat = flaps ? (out.throttle * sp.thrustN * BEAT_LIFT) / sp.massKg : 0
  const n = (G * Math.cos(now) - beat) / Math.max(0.3, Math.cos(s.roll)) + 1.6 * (s.path - now) * v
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
    out.brake = c.fwd < 0
    return out
  }
  const lean = c.boost ? 0.6 : m.bank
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
      return w && (y === null || y < w.y + 0.6) ? w.y : y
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
  s.look.yaw = s.yaw
  s.wet = false
}
