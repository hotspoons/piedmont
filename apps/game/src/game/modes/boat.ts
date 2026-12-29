// How a boat moves: pushed by a jet, a propeller or a paddle, held up by the water it is seen on.
//
// PURE NUMBERS, like motion.ts, whose world it asks. The hull is three places along its middle, bow, amidships and
// stern: they are what meets a pier, what touches the bottom, and with the two sides what lies on the waves. The
// height is a spring on the water with gravity as the most that can pull it down, so a jet ski leaves a crest it
// takes fast enough, and nothing has to be written for that.
import type { Vec3 } from '../move/transport'
import type { BoatSpec, Body, ModeRow } from './registry'
import { G, clamp, ease, travel, waterOver, wrap, type Around, type Intent, type ModeState } from './motion'

/** m/s it is shoved at with its keel on the bottom, or carried over dry land: slow, but nobody is stuck */
const SHOVE = 0.9
/** how far a still surface is looked under for a floor, m */
const UP = 0.3

export interface Afloat { y: number; depth: number }
/** the water at x, z that a hull would lie in: how high it stands and how deep it is; null on dry land */
export function afloat(world: Around, x: number, z: number): Afloat | null {
  const w = world.water(x, z)
  if (!w) return null
  const depth = w.under ? w.depth : waterOver(world.support(x, z, w.y + UP), w)
  return depth > 0 ? { y: w.y, depth } : null
}

/** the bow and the stern of the hull that meets things, m from its middle */
const ends = (m: BoatSpec, body: Body) => Math.max(0, m.length / 2 - body.radius)

/** the whole hull on its way along `d`: whichever of its three places is stopped first */
const hull = (world: Around, yaw: number, end: number): Around => {
  const f = { x: Math.sin(yaw), z: -Math.cos(yaw) }
  return {
    support: (x, z, y) => world.support(x, z, y), soft: (x, z) => world.soft(x, z), water: (x, z) => world.water(x, z),
    sweep: (at, d, body, lift) => {
      let first: ReturnType<Around['sweep']> = null
      for (const o of end > 0.1 ? [end, 0, -end] : [0]) {
        const h = world.sweep({ x: at.x + f.x * o, y: at.y, z: at.z + f.z * o }, d, body, lift)
        if (h && (!first || h.t < first.t)) first = h
      }
      return first
    },
  }
}

/** m of water missing under the keel, over bow, middle and stern: 0 is afloat, and more is harder aground */
function aground(world: Around, m: BoatSpec, x: number, z: number, yaw: number): number {
  let lack = 0
  for (const o of [0.45, 0, -0.45]) {
    const w = afloat(world, x + Math.sin(yaw) * m.length * o, z - Math.cos(yaw) * m.length * o)
    lack += Math.max(0, m.draft - (w?.depth ?? 0)) + (w ? 0 : m.draft)
  }
  return lack
}

/** the waves under the hull: how high its middle rides, and how they tilt it, rad. Long hulls lie across short waves */
function onWaves(world: Around, m: BoatSpec, s: ModeState, planing = 0): { up: number; pitch: number; roll: number } {
  const wave = world.wave
  if (!wave) return { up: 0, pitch: 0, roll: 0 }
  const fx = Math.sin(s.yaw), fz = -Math.cos(s.yaw), l = m.length * 0.38, b = m.beam * 0.42
  const bow = wave(s.at.x + fx * l, s.at.z + fz * l), stern = wave(s.at.x - fx * l, s.at.z - fz * l)
  const right = wave(s.at.x - fz * b, s.at.z + fx * b), left = wave(s.at.x + fz * b, s.at.z - fx * b)
  // the sheet of water is drawn flat and only shaded as waves: much higher and a hull stands on it instead of in it,
  // much lower and the sheet shows inside, over the floor. On the plane it is lifted clear of that, and may leap
  const most = m.draft * (0.35 + 0.45 * planing), up = (bow + stern + right + left) / 4
  // nor may it tilt until its bottom's edge comes out of that flat sheet, or the water in over its side
  const tip = m.draft * (0.4 + 0.8 * planing), within = (a: number, max: number) => max * Math.tanh(a / max)
  return { up: within(up, most), pitch: within(Math.atan2(bow - stern, l * 2), tip / (m.length / 2)), roll: within(Math.atan2(left - right, b * 2), tip / (m.beam / 2)) }
}

/** how much higher than `up` over the water it has to lie, tilted so, for none of it to stand over the floor of an open boat */
export function dry(m: BoatSpec, up: number, pitch: number, roll: number): number {
  if (!m.floor) return 0
  const [high, along, across] = m.floor
  return Math.max(0, along * Math.abs(Math.sin(pitch)) + across * Math.abs(Math.sin(roll)) + 0.04 - high - up)
}

/** nobody at the helm: it lies where it was left and rides the waves */
export function lieAfloat(row: ModeRow, s: ModeState, dt: number, world: Around): void {
  const m = row.motion
  if (m?.model !== 'boat') return
  const w = afloat(world, s.at.x, s.at.z)
  if (!w) return
  const on = onWaves(world, m, s), k = ease(3.5, dt)
  s.pitch += (on.pitch * 0.8 - s.pitch) * k
  s.roll += (on.roll * 0.8 - s.roll) * k
  s.at.y += (w.y + on.up - s.at.y) * k
  s.at.y += dry(m, s.at.y - w.y, s.pitch, s.roll)
}

export function stepBoat(m: BoatSpec, body: Body, s: ModeState, c: Intent, dt: number, world: Around): void {
  const here = afloat(world, s.at.x, s.at.z), wet = !!here, was: Vec3 = { ...s.at }, yaw0 = s.yaw
  const lack0 = aground(world, m, was.x, was.z, yaw0), stuck = lack0 > 0
  let v = Math.sin(s.yaw) * s.vel.x - Math.cos(s.yaw) * s.vel.z
  const top = stuck ? SHOVE : c.boost ? m.top : m.cruise
  // a paddle pulls and glides; an engine pushes all the time
  const ask = c.jump ? 0 : clamp(c.fwd, -1, 1), works = ask !== 0 || (!!m.strokes && Math.abs(c.side) > 0.1)
  if (m.strokes) s.phase += (works ? m.strokes * (c.boost ? 1.35 : 1) : 0) * dt
  const beat = Math.sin(s.phase * Math.PI * 2), pulse = m.strokes ? Math.max(0.15, m.oars ? beat * 2.6 : Math.abs(beat) * 1.5) : 1

  // the helm comes over; what turns it is the water going by, or thrown by, the rudder, the jet or the paddle
  s.steer += (c.side * m.helm - s.steer) * ease(5, dt)
  const way = m.strokes ? 1 : clamp(Math.abs(v) / 4 + Math.abs(ask) * 0.55, 0.12, 1)
  const back = v < -0.3 && !m.strokes ? -1 : 1
  let rate = (s.steer / m.helm) * m.turn * way * back
  const most = m.grip / Math.max(2, Math.abs(v))
  rate = clamp(rate, -most, most) * (s.grounded ? 1 : 0.3)
  s.yaw = wrap(s.yaw + rate * dt)

  // the hull keeps going the way it went while the bow comes round, and the keel takes that away: a boat slides
  let fx = Math.sin(s.yaw), fz = -Math.cos(s.yaw)
  v = fx * s.vel.x + fz * s.vel.z
  let across = -fz * s.vel.x + fx * s.vel.z
  if (s.grounded) {
    if (ask > 0 && v < top) v = Math.min(Math.max(top, v), v + m.accel * ask * pulse * (1 - 0.8 * clamp(v / top, 0, 1) ** 2) * dt)
    else if (ask < 0) v = v > 0 ? Math.max(0, v + m.brake * ask * dt) : Math.max(-(stuck ? SHOVE : m.reverse), v + m.accel * 0.6 * ask * pulse * dt)
    if (c.jump) v -= Math.sign(v) * Math.min(Math.abs(v), m.brake * dt)
    // off the throttle the water has it: hard at speed, and then a long drift
    const drag = m.drag * Math.abs(v) + (ask > 0 && v <= top ? 0 : 0.035 * v * v / Math.sqrt(m.top / 10)) + (stuck ? 4 : 0)
    if (ask <= 0 || v > top) v -= Math.sign(v) * Math.min(Math.abs(v), drag * dt)
    across *= Math.exp(-(m.keel + (stuck ? 4 : 0)) * dt)
  }
  s.vel.x = fx * v - fz * across
  s.vel.z = fz * v + fx * across

  const end = ends(m, body)
  // swinging round, the bow and the stern must not go into what is beside them: they push the hull off it instead,
  // so that a boat lying along a pier can be steered away from it
  if (s.yaw !== yaw0 && end > 0.1) {
    const meets = () => {
      for (const o of [end, -end]) {
        const from = { x: s.at.x + Math.sin(yaw0) * o, y: was.y, z: s.at.z - Math.cos(yaw0) * o }, d = { x: s.at.x + fx * o - from.x, y: 0, z: s.at.z + fz * o - from.z }
        const h = world.sweep(from, d, body, body.step)
        if (h) return { h, far: Math.hypot(d.x, d.z) }
      }
      return null
    }
    let m0 = meets()
    if (m0) {
      const n = Math.hypot(m0.h.nx, m0.h.nz) || 1, off = m0.far + 0.015
      const still = { ...s.vel }
      travel(s, { x: (m0.h.nx / n) * off, y: 0, z: (m0.h.nz / n) * off }, body, body.step, hull(world, yaw0, end), true)
      s.vel = still
      m0 = meets()
    }
    if (m0) { s.yaw = yaw0; fx = Math.sin(yaw0); fz = -Math.cos(yaw0) }
  }
  s.bump = travel(s, { x: s.vel.x * dt, y: 0, z: s.vel.z * dt }, body, body.step, hull(world, s.yaw, end), true)

  /*
   * THE BOTTOM. A move that leaves less water under it than there was is not made; along the shore it may still go,
   * and off it always. With the keel on the bottom, asking to go anywhere pushes it a little toward the deeper side.
   */
  const lack = aground(world, m, s.at.x, s.at.z, s.yaw)
  if (wet && lack > lack0 + 1e-6) {
    const to = { x: s.at.x, z: s.at.z }, yaw = s.yaw
    const tries: [number, number, number][] = [[to.x, to.z, yaw0], [to.x, was.z, yaw], [was.x, to.z, yaw], [to.x, was.z, yaw0], [was.x, to.z, yaw0], [was.x, was.z, yaw]]
    const ok = tries.find(([x, z, a]) => (x !== was.x || z !== was.z || a !== yaw0) && aground(world, m, x, z, a) <= lack0 + 1e-6) ?? [was.x, was.z, yaw0]
    s.at.x = ok[0]; s.at.z = ok[1]; s.yaw = ok[2]
    const lost = Math.hypot(to.x - ok[0], to.z - ok[1]) / dt
    if (lost > 0.05) {
      s.bump = Math.max(s.bump, lost)
      // sand takes the way off a boat: what is left of it goes along the shore
      s.vel.x = ((ok[0] - was.x) / dt) * 0.96; s.vel.z = ((ok[1] - was.z) / dt) * 0.96
    }
  }
  if (stuck && wet && (ask !== 0 || Math.abs(c.side) > 0.3)) {
    let best = { x: 0, z: 0, lack: Infinity }
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, x = Math.sin(a), z = -Math.cos(a), l = aground(world, m, s.at.x + x * 1.5, s.at.z + z * 1.5, s.yaw)
      // of ways as good as each other, the one that was asked for
      const score = l - 0.02 * (x * fx + z * fz) * Math.sign(ask)
      if (score < best.lack) best = { x, z, lack: score }
    }
    if (best.lack < aground(world, m, s.at.x, s.at.z, s.yaw) + 0.02) travel(s, { x: best.x * SHOVE * 0.6 * dt, y: 0, z: best.z * SHOVE * 0.6 * dt }, body, body.step, hull(world, s.yaw, end), true)
  }

  fx = Math.sin(s.yaw); fz = -Math.cos(s.yaw)
  s.speed = fx * s.vel.x + fz * s.vel.z
  s.slide = -fz * s.vel.x + fx * s.vel.z

  /* up and down, and how it lies */
  const now = afloat(world, s.at.x, s.at.z), fast = Math.abs(s.speed) / m.plane, planing = m.lift > 0 ? clamp((fast - 0.7) / 0.7, 0, 1) : 0
  if (!now) {
    // carried: on the ground like anything else
    s.at.y = world.support(s.at.x, s.at.z, s.at.y + 1) ?? s.at.y
    s.at.y += m.draft * 0.6
    s.vel.y = 0; s.grounded = true
    s.pitch *= 1 - ease(5, dt); s.roll *= 1 - ease(5, dt)
  } else {
    const on = onWaves(world, m, s, planing), lies = on.up + m.lift * planing, level = now.y + lies + dry(m, lies, s.pitch, s.roll)
    if (Math.abs(level - s.at.y) > 1.5 && s.grounded) { s.at.y = level; s.vel.y = 0 }
    s.vel.y += clamp((level - s.at.y) * 70 - s.vel.y * 9, -G, 50) * dt
    s.at.y += s.vel.y * dt
    s.grounded = s.at.y < level + 0.22
    // the bow comes up as it climbs its own wave, and down again on top of it, though never all the way
    const hump = m.bow * (fast < 1 ? fast * fast : 0.35 + 0.65 / (1 + (fast - 1) * 2.2)) * Math.sign(s.speed) * (s.speed > 0 ? 1 : 0.3)
    const push = m.bow * 0.35 * ask * (m.strokes ? 0.3 * pulse : 1) * clamp(1.4 - fast, 0, 1)
    const pitch = s.grounded ? hump + push + on.pitch * (1 - 0.45 * planing) : clamp(Math.atan2(s.vel.y, Math.max(6, s.speed)), -0.3, 0.3) + hump * 0.5
    s.pitch += (pitch - s.pitch) * ease(s.grounded ? 7 : 2.5, dt)
    const lean = Math.atan((s.speed * rate) / G) * m.lean
    s.roll += (clamp(lean + (s.grounded ? on.roll * 0.8 : 0), -0.75, 0.75) - s.roll) * ease(6, dt)
  }
  s.wet = false
  s.climb = 0
  s.effort = works ? clamp(0.4 + Math.abs(ask) * (c.boost ? 0.6 : 0.4), 0, 1) : 0
  if (!m.strokes) s.phase += s.speed * dt
  s.look.yaw = s.yaw
}
