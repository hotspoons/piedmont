// The flight models: a rotor, a wing, a flapping wing, a drone that cheats, and a UFO.
//
// The ways of getting about are rows in `game/modes/registry.ts`; the ones that fly name a `CraftSpec`
// here, and `game/modes/air.ts` turns a player's keys into this file's stick and throttle.
//
// Rich, 2026-09-27: "Definitely need a first person and third person character mode... Also basic
// helic/omnic/ornith-opter and jet and plane and UFO flying dynamics too so we have a library of
// interaction types."
//
// A LIBRARY, not a mode switch. The program layer names a transport (`api.transport('helicopter')`)
// and that has to mean a different set of physics, not a different speed constant — the whole
// point of the list is that a helicopter hovers, a plane stalls, a UFO has no inertia and an
// ornithopter falls between wingbeats. Six kinds that all move the camera at 30 m/s would be one
// kind with six names.
//
// PURE NUMBERS. No THREE, no camera, no input events: a craft takes a state and a set of controls
// and returns the next state. `game/modes/player.ts` is what puts the result on the camera. That split is what makes "does a plane actually stall" a question with
// an answer — flight models are the exact kind of code that feels wrong for a week before anybody
// works out which term is missing, and feeling is not a test.
//
// FRAME: three.js world coordinates, because that is where the camera lives — x east, y UP,
// z south (the site's north is -z). Yaw is measured about +y, 0 facing -z (north), increasing to
// the east, which is what `Math.atan2(x, -z)` gives.

export interface Vec3 { x: number; y: number; z: number }

/** What a person is asking the craft to do, each in -1..1 unless said otherwise. */
export interface Controls {
  /** forward on the stick: nose down positive, as a stick is */
  pitch: number
  /** roll right positive */
  roll: number
  /** rudder or pedals, right positive */
  yaw: number
  /** 0..1 — engine, collective, or how hard you are walking */
  throttle: number
  /** direct up/down for the craft that have it (UFO, omnicopter) */
  lift: number
  /** afterburner, sprint, jump */
  boost: boolean
  /** brake, air brake, or crouch */
  brake: boolean
  /** sideways without tilting, right positive: for the drone */
  slide?: number
  /**
   * Stunt flying: the nose and the wings turned about the craft's OWN axes at these rates, rad/s (nose up
   * and right wing down positive), right round and past the vertical. `pull` is times the lift it has.
   * With this there is no turning by bank and no levelling: the hands on the stick do all of it.
   */
  aero?: { pitch: number; roll: number; pull: number }
}

export const NEUTRAL: Controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0, lift: 0, boost: false, brake: false }

export interface CraftState {
  at: Vec3
  vel: Vec3
  /** radians. yaw about +y (0 = north), pitch nose-up positive, roll right-wing-down positive */
  yaw: number
  pitch: number
  roll: number
  /** whatever the craft wants to remember between steps: rotor speed, wing phase, stall flag */
  phase: number
  stalled: boolean
  grounded: boolean
}

export interface World {
  /** the height of what a craft would land on at a world x, z, or null where there is no data */
  groundAt: (x: number, z: number) => number | null
  /** m/s², positive down */
  gravity?: number
}

export const G = 9.81

/** how a craft stays up; a spec names one, and `fly` branches on it */
export type Flight = 'rotor' | 'omni' | 'wing' | 'flap' | 'ufo'

/** Every craft's tuning, in the units the numbers mean. */
export interface CraftSpec {
  flight: Flight
  name: string
  /** one line, for the picker */
  note: string
  /** kilograms — only ever used as a ratio, but a ratio of real numbers */
  massKg: number
  /** maximum thrust, newtons */
  thrustN: number
  /** how fast the controls move the attitude, radians per second at full deflection */
  rate: { pitch: number; roll: number; yaw: number }
  /** drag coefficient × area, as one number: force = drag × v² */
  drag: number
  /** lift per unit of (v² × angle of attack), for the wings that have them */
  lift: number
  /** below this airspeed a wing stops working, m/s. 0 for the craft that do not care. */
  stallMs: number
  /** how fast the attitude returns to level when the stick is centred, per second */
  damping: number
  /** height above the ground it refuses to go below, metres */
  clearance: number
  /** true for anything that can hold a hover */
  hovers: boolean
  /** the air it is slowed by thins with height: m for it to fall to 1/e, and the least of it there ever is. Absent: the same all the way up */
  thins?: { scale: number; least: number }
}

/** how much of its drag is left at a height, m. The lift is left alone: the hands in air.ts reckon with it */
export const airAt = (spec: CraftSpec, y: number): number => (spec.thins ? Math.max(spec.thins.least, Math.min(1, Math.exp(-y / spec.thins.scale))) : 1)

/**
 * The library.
 *
 * The numbers are the real ones where a real one exists — a Robinson R22 is 620 kg and about
 * 7.5 kN of rotor thrust, an F-16 is 12 000 kg — because a helicopter that weighs
 * 1 and thrusts 2 flies like nothing, and there is no way to tell whether it is right.
 *
 * The jet's thrust is NOT the real one (76 kN dry): on that it took most of a minute to reach its top
 * speed and felt slow (Rich, 2026-12-27). Thrust and drag went up together, which leaves the top speed to
 * their ratio, 290 m/s and 367 on the burner, and gets there in a third of the time.
 */
export const CRAFT = {
  helicopter: {
    flight: 'rotor',
    name: 'helicopter',
    note: 'collective lifts, cyclic tilts the rotor, pedals yaw — it goes where it is pointed',
    massKg: 620, thrustN: 9000, rate: { pitch: 1.1, roll: 1.6, yaw: 1.5 }, drag: 1.3, lift: 0,
    stallMs: 0, damping: 1.8, clearance: 0.6, hovers: true,
  },
  omnicopter: {
    flight: 'omni',
    name: 'omnicopter',
    note: 'thrusts in any direction without tilting — a drone that cheats',
    massKg: 4, thrustN: 120, rate: { pitch: 2.4, roll: 3.0, yaw: 2.6 }, drag: 0.6, lift: 0,
    stallMs: 0, damping: 6, clearance: 0.3, hovers: true,
  },
  ornithopter: {
    flight: 'flap',
    name: 'ornithopter',
    note: 'flaps: lift arrives in beats and it sinks between them',
    massKg: 100, thrustN: 2600, rate: { pitch: 1.6, roll: 1.8, yaw: 0.9 }, drag: 1.1, lift: 34,
    stallMs: 7, damping: 2.2, clearance: 0.5, hovers: false,
  },
  plane: {
    flight: 'wing',
    name: 'light aircraft',
    note: 'wings: it needs speed to fly and stalls without it',
    massKg: 1100, thrustN: 6200, rate: { pitch: 1.1, roll: 2.0, yaw: 0.7 }, drag: 1.6, lift: 46,
    stallMs: 26, damping: 1.1, clearance: 1.2, hovers: false,
  },
  jet: {
    flight: 'wing',
    name: 'jet',
    note: 'the same wings, an enormous engine, and an afterburner',
    massKg: 12000, thrustN: 180000, rate: { pitch: 1.5, roll: 3.4, yaw: 0.8 }, drag: 2.14, lift: 300,
    stallMs: 62, damping: 1.0, clearance: 1.5, hovers: false, thins: { scale: 9000, least: 0.6 },
  },
  ufo: {
    flight: 'ufo',
    name: 'UFO',
    note: 'no inertia, no gravity, no roll — it simply is where you put it',
    massKg: 1, thrustN: 1, rate: { pitch: 0, roll: 0, yaw: 2.0 }, drag: 0, lift: 0,
    stallMs: 0, damping: 20, clearance: 0.5, hovers: true,
  },
} as const satisfies Record<string, CraftSpec>

export type CraftKind = keyof typeof CRAFT

export const CRAFT_KINDS = Object.keys(CRAFT) as CraftKind[]

/* ---- the maths ----------------------------------------------------------------------------- */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const len = (v: Vec3) => Math.hypot(v.x, v.y, v.z)

/** The craft's own axes, from its attitude. Three world coords: x east, y up, z south. */
export function axes(yaw: number, pitch: number, roll: number): { fwd: Vec3; right: Vec3; up: Vec3 } {
  const cy = Math.cos(yaw), sy = Math.sin(yaw)
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  const cr = Math.cos(roll), sr = Math.sin(roll)
  // yaw 0 points at -z (north); pitch raises the nose
  const fwd = { x: sy * cp, y: sp, z: -cy * cp }
  // the level right, and the up that completes the set. `r0 × fwd`, NOT `fwd × r0` — the other
  // order points `up` at the ground, which is a sign error that does not look like one: the
  // helicopter still flies, downwards, and the angle of attack comes out negated, so a wing makes
  // lift when it should stall. Every craft here reads `up`.
  const r0 = { x: cy, y: 0, z: sy }
  const u0 = {
    x: r0.y * fwd.z - r0.z * fwd.y,
    y: r0.z * fwd.x - r0.x * fwd.z,
    z: r0.x * fwd.y - r0.y * fwd.x,
  }
  // rotate the pair about the nose by the roll. Banking right drops the right wing, so `right`
  // gains a negative y and `up` leans towards the right wing.
  const right = { x: r0.x * cr - u0.x * sr, y: r0.y * cr - u0.y * sr, z: r0.z * cr - u0.z * sr }
  const up = { x: u0.x * cr + r0.x * sr, y: u0.y * cr + r0.y * sr, z: u0.z * cr + r0.z * sr }
  return { fwd, right, up }
}

/** An attitude turned about its own right wing and then its own nose, rad: up through the vertical and over. */
export function turned(yaw: number, pitch: number, roll: number, up: number, over: number): { yaw: number; pitch: number; roll: number } {
  const a = axes(yaw, pitch, roll), cp = Math.cos(up), sp = Math.sin(up), cr = Math.cos(over), sr = Math.sin(over)
  const mix = (p: Vec3, k: number, q: Vec3, l: number): Vec3 => ({ x: p.x * k + q.x * l, y: p.y * k + q.y * l, z: p.z * k + q.z * l })
  const f = mix(a.fwd, cp, a.up, sp), u0 = mix(a.up, cp, a.fwd, -sp)
  const r = mix(a.right, cr, u0, -sr), u = mix(u0, cr, a.right, sr)
  const h = Math.hypot(f.x, f.z)
  // straight up or down there is no heading of its own: it keeps the one it had
  const y = h > 1e-5 ? Math.atan2(f.x, -f.z) : yaw
  const c = Math.cos(y), s = Math.sin(y)
  return { yaw: y, pitch: Math.asin(clamp(f.y, -1, 1)), roll: Math.atan2(-r.y, h > 1e-5 ? u.y : (r.x * c + r.z * s)) }
}

/**
 * A craft at rest, here, facing this way.
 *
 * `airborne` gives a wing the airspeed it needs to be flying rather than falling. A plane handed
 * to somebody at 100 m with no speed is correct physics and an unusable mode: it is stalled on the
 * first frame and the only thing it can do is hit the ground. 1.3× the stall speed is what an
 * approach is flown at, and it means "you took off from somewhere" rather than "you appeared".
 */
export function startState(at: Vec3, yaw = 0, { airborne = false, kind }: { airborne?: boolean; kind?: CraftKind } = {}): CraftState {
  const vel = { x: 0, y: 0, z: 0 }
  if (airborne && kind && CRAFT[kind].stallMs > 0) {
    const v = CRAFT[kind].stallMs * 1.3
    vel.x = Math.sin(yaw) * v
    vel.z = -Math.cos(yaw) * v
  }
  return { at: { ...at }, vel, yaw, pitch: 0, roll: 0, phase: 0, stalled: false, grounded: false }
}

/** Advance one of the library's craft by `dt` seconds. */
export const step = (kind: CraftKind, s: CraftState, c: Controls, dt: number, world: World): CraftState => fly(CRAFT[kind], s, c, dt, world)

/**
 * Advance a craft by `dt` seconds.
 *
 * ONE FUNCTION, branching on the KIND of flight rather than on the name — a rotor, a wing, a
 * flapping wing and a cheat. The alternative is a class each that share a page of integration code,
 * and the way that goes wrong is the ground clamp being right in all but one of them.
 */
export function fly(spec: CraftSpec, s: CraftState, c: Controls, dt: number, world: World): CraftState {
  const kind = spec.flight
  const d = Math.min(0.1, Math.max(0, dt))
  const g = world.gravity ?? G
  const next: CraftState = { at: { ...s.at }, vel: { ...s.vel }, yaw: s.yaw, pitch: s.pitch, roll: s.roll, phase: s.phase, stalled: false, grounded: false }

  /* ---- attitude ---- */
  if (kind === 'ufo') {
    // no roll and no pitch, ever: a saucer that banks is a plane with a funny hull
    next.yaw += c.yaw * spec.rate.yaw * d
    next.pitch = 0
    next.roll = 0
  } else if (c.aero) {
    Object.assign(next, turned(next.yaw, next.pitch, next.roll, c.aero.pitch * d, c.aero.roll * d))
  } else {
    next.pitch = clamp(next.pitch - c.pitch * spec.rate.pitch * d, -1.45, 1.45)
    next.roll += c.roll * spec.rate.roll * d
    next.roll = Math.atan2(Math.sin(next.roll), Math.cos(next.roll))
    if (kind === 'wing' || kind === 'flap') {
      // A BANKED WING TURNS. This is the whole difference between flying and driving a camera:
      // the rudder is trim, and what actually turns an aeroplane is the horizontal component of
      // the lift vector when it is banked. Rate = g·tan(bank)/v, which is why a fast aircraft
      // turns lazily and a slow one can pivot.
      const v = Math.max(1, len(next.vel))
      next.yaw += ((g * Math.tan(clamp(next.roll, -1.45, 1.45))) / v) * d
      // the rudder is TRIM. At 0.3 of the yaw rate it out-turned the bank over eight seconds,
      // which makes an aeroplane a car that can climb. At 0.1 nobody could tell it was there
      // (Rich, 2026-12-27, asking for rudders).
      // On its wheels it steers, and has no bank to turn with.
      next.yaw += c.yaw * spec.rate.yaw * d * (s.grounded ? Math.min(1, v / 4) : 0.17)
    } else {
      next.yaw += c.yaw * spec.rate.yaw * d
    }
    // hands off, it levels out — every one of these is stable in roll and none is in a video game
    // sense "realistic" about it
    if (!c.roll) next.roll *= Math.exp(-spec.damping * 0.35 * d)
    if (!c.pitch && spec.hovers) next.pitch *= Math.exp(-spec.damping * 0.35 * d)
  }

  const { fwd, right, up } = axes(next.yaw, next.pitch, next.roll)
  const acc = { x: 0, y: 0, z: 0 }
  const push = (v: Vec3, n: number) => { acc.x += v.x * n; acc.y += v.y * n; acc.z += v.z * n }

  /* ---- what pushes it ---- */
  if (kind === 'ufo') {
    // NO INERTIA AT ALL. The velocity IS the input: it starts instantly, it stops instantly, and
    // nothing it does is affected by what it was doing before. Everything else here integrates
    // forces; this deliberately does not, which is the whole character of the thing.
    const speed = (c.boost ? 180 : 45) * (c.brake ? 0.15 : 1)
    const level = { x: Math.sin(next.yaw), y: 0, z: -Math.cos(next.yaw) }
    const side = { x: Math.cos(next.yaw), y: 0, z: Math.sin(next.yaw) }
    next.vel.x = (level.x * c.throttle + side.x * c.roll) * speed
    next.vel.z = (level.z * c.throttle + side.z * c.roll) * speed
    next.vel.y = c.lift * speed * 0.6
    next.at.x += next.vel.x * d
    next.at.y += next.vel.y * d
    next.at.z += next.vel.z * d
    return clampGround(next, spec, world, c, d)
  }

  const v = len(next.vel)
  const throttle = clamp(c.throttle, 0, 1) * (c.boost ? 1.6 : 1)

  if (spec.hovers) {
    // A ROTOR THRUSTS ALONG THE MAST. A helicopter goes where it is pointed and nowhere else: the
    // collective sets how hard, the cyclic sets which way by tilting the whole aircraft. There is
    // no separate "forward" force, and putting one in is how a helicopter ends up handling like a
    // hovercraft with a wobble.
    push(up, (throttle * spec.thrustN) / spec.massKg)
    if (kind === 'omni') {
      // except this one, which is the point of it: it thrusts sideways and up without tilting
      push(fwd, (c.throttle * spec.thrustN * 0.6) / spec.massKg)
      acc.y += (c.lift * spec.thrustN * 0.8) / spec.massKg
      push(right, ((c.slide ?? 0) * spec.thrustN * 0.6) / spec.massKg)
    }
  } else if (kind === 'flap') {
    // FLAPPING. Thrust and lift arrive in beats, and between them it falls — which is the whole
    // reason this is in the library and not a slow plane. `phase` is the wing cycle.
    const beats = 2.6 + throttle * 2.2
    next.phase = (s.phase + beats * d) % 1
    // a half-sine pulse on the downstroke, nothing on the recovery
    const pulse = next.phase < 0.5 ? Math.sin(next.phase * 2 * Math.PI) : 0
    push(fwd, (pulse * throttle * spec.thrustN * 2) / spec.massKg)
    acc.y += (pulse * throttle * spec.thrustN * 1.4) / spec.massKg
    // it has wings as well, so it glides between beats once it is moving
    const alpha = angleOfAttack(next.vel, fwd, up)
    if (v > spec.stallMs) push(up, (spec.lift * v * v * alpha) / spec.massKg)
    else next.stalled = v > 1
  } else {
    // A WING. Lift is proportional to v² and to the angle of attack, and it stops — completely —
    // below the stall speed. That is the one thing that makes a plane a plane: you cannot climb by
    // pointing up, you climb by having enough speed to.
    push(fwd, (throttle * spec.thrustN) / spec.massKg)
    // the fuselage in the wind: a nose held off to one side by the rudder brings the path round after it
    if (c.yaw && !c.aero && !s.grounded) push(right, -(next.vel.x * right.x + next.vel.y * right.y + next.vel.z * right.z) * 0.9)
    const alpha = angleOfAttack(next.vel, fwd, up)
    // STALLED IS NOT ONLY SLOW. A wing has stopped working when it is past its critical angle, or
    // when the air is arriving from behind it, however fast that air is going — which is what a
    // spin is, and what falling out of a badly flown loop is. The first version tested airspeed
    // alone, so an aircraft hanging on its tail and dropping at 36 m/s reported itself as flying
    // normally with no lift, which is the same state described two contradictory ways.
    const critical = Math.abs(alpha) >= 0.415 || (v > 1 && next.vel.x * fwd.x + next.vel.y * fwd.y + next.vel.z * fwd.z <= 0)
    if (v >= spec.stallMs && !critical) {
      push(up, (spec.lift * (c.aero?.pull ?? 1) * v * v * alpha) / spec.massKg)
    } else {
      next.stalled = true
      // a stalled wing still makes a little, which is what lets you fly out of one by dropping
      // the nose and gaining speed rather than falling like a brick for ever
      push(up, (spec.lift * v * v * alpha * 0.15) / spec.massKg)
    }
  }

  acc.y -= g
  // drag opposes motion and grows with the square of it; the air brake is more area
  if (v > 0.01) {
    const dragA = ((spec.drag * airAt(spec, s.at.y) * (c.brake ? 4 : 1)) * v * v) / spec.massKg
    acc.x -= (next.vel.x / v) * dragA
    acc.y -= (next.vel.y / v) * dragA
    acc.z -= (next.vel.z / v) * dragA
  }

  next.vel.x += acc.x * d
  next.vel.y += acc.y * d
  next.vel.z += acc.z * d
  next.at.x += next.vel.x * d
  next.at.y += next.vel.y * d
  next.at.z += next.vel.z * d
  return clampGround(next, spec, world, c, d)
}

/** How far the airflow is off the nose, in radians, signed so that nose-up is positive. */
export function angleOfAttack(vel: Vec3, fwd: Vec3, up: Vec3): number {
  const v = len(vel)
  if (v < 0.5) return 0
  const along = (vel.x * fwd.x + vel.y * fwd.y + vel.z * fwd.z) / v
  const vertical = (vel.x * up.x + vel.y * up.y + vel.z * up.z) / v
  // flying backwards is not a flight regime this models; treat it as fully stalled
  if (along <= 0) return 0
  return clamp(-Math.atan2(vertical, along), -0.42, 0.42)
}

/** Nothing goes through the ground. A landing kills the downward velocity, not all of it. */
function clampGround(s: CraftState, spec: CraftSpec, world: World, c: Controls, d: number): CraftState {
  const gy = world.groundAt(s.at.x, s.at.z)
  if (gy === null) return s
  const floor = gy + spec.clearance
  if (s.at.y > floor) return s
  s.at.y = floor
  if (s.vel.y < 0) s.vel.y = 0
  s.grounded = true
  if (spec.flight === 'ufo') return s
  // A WING LANDS ON WHEELS: they roll along the nose, hold across it, and slow it gently unless it
  // is braked, which is what lets it take off again. Anything else sits down on skids or feet.
  const along = Math.sin(s.yaw) * s.vel.x - Math.cos(s.yaw) * s.vel.z
  const across = Math.cos(s.yaw) * s.vel.x + Math.sin(s.yaw) * s.vel.z
  const wheels = spec.flight === 'wing'
  const loss = (wheels ? 0.4 : 5) + (c.brake ? 6 : 0) + (wheels && c.throttle < 0.05 ? 1.6 : 0)
  const a = wheels ? Math.sign(along) * Math.max(0, Math.abs(along) - loss * d) : along * Math.exp(-(c.throttle > 0.05 ? 1.2 : loss) * d)
  const x = across * Math.exp(-8 * d)
  s.vel.x = Math.sin(s.yaw) * a + Math.cos(s.yaw) * x
  s.vel.z = -Math.cos(s.yaw) * a + Math.sin(s.yaw) * x
  // and it stands level: no lower than its own wheels, and no wing in the grass
  const level = Math.exp(-6 * d)
  s.roll *= level
  if (s.pitch < 0 || Math.abs(a) < 2) s.pitch *= level
  return s
}
