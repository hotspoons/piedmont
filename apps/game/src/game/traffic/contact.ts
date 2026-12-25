// Car-to-car contact with mass (PLAN-CITY-SWARM W12).
//
// Rich, 2026-12-07: "the driving physics are nice; smashing cars feels very 1994." Why: a traffic
// car was a kinematic box — infinite mass — until a hit over TRAFFIC_WAKE_NS (8 000 N·s, about
// 12 mph into a 1.5 t car), and then it was a WRECK for good: driver gone, body thrown with a lift.
// Every ordinary shunt bounced the player off a wall; anything harder flew. There was no middle,
// and the middle is every crash a player actually has.
//
// The middle is the SHUNT: the hit car becomes a body with its own mass and its own lane velocity,
// the impulse resolves between two finite masses (a 2 t SUV shoves a 1.2 t sedan, not the other
// way round), it brakes to a stop with its hazards on, waits a few seconds, and — if it is still
// on the road — goes back on rails and drives off. Only a hit over TRAFFIC_WRECK_MS makes a wreck.
//
// PURE: the grading and the timing, so a headless test can pin them. trafficlayer.ts owns the
// bodies and the ECS.

/**
 * How far a blast is from a car, m: from its BODY, not its middle. Measured to the middle, a missile on the
 * bumper was 2.7 m off, under the throw, and the car it had hit swerved and drove on (Rich, 2026-12-25:
 * "missiles no longer launch cars hilariously into the air consistently"). `yaw` is three's, nose +x at 0;
 * `y` is where the car stands.
 */
export function fromBody(at: { x: number; y: number; z: number }, car: { x: number; y: number; z: number; yaw: number; halfL: number; halfW: number; height: number }): number {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw), x = at.x - car.x, z = at.z - car.z
  const out = (v: number, half: number) => Math.max(0, Math.abs(v) - half)
  return Math.hypot(out(x * c - z * s, car.halfL), out(x * s + z * c, car.halfW), Math.max(0, at.y - car.y - car.height, car.y - at.y))
}
/** the share of a blast's centre from which a car is thrown and not just rocked: a near miss still throws it */
export const BLAST_THROW = 0.55

export type HitClass = 'nudge' | 'shunt' | 'wreck'

export interface ContactKnobs {
  /** Δv (m/s) below which a hit is a nudge: a dent and a swerve, the car stays on rails */
  shuntMs: number
  /** Δv (m/s) from which a hit is a wreck: knocked loose for good, thrown */
  wreckMs: number
  /** seconds a shunted driver sits with the hazards on before trying to drive off (± a third, seeded) */
  holdS: number
}

/**
 * Grade a contact by the change of velocity it gives THIS car: the pair's impulse (N·s) over the
 * car's mass. The same impulse is a nudge to a bus and a wreck to a hatchback.
 */
export function classifyImpact(impulseNs: number, massKg: number, k: ContactKnobs): { dv: number; cls: HitClass } {
  const dv = impulseNs / Math.max(1, massKg)
  const cls: HitClass = dv >= k.wreckMs ? 'wreck' : dv >= k.shuntMs ? 'shunt' : 'nudge'
  return { dv, cls }
}

/**
 * A car's velocity in the world frame from its site yaw (counter-clockwise from east, radians) and
 * speed along the lane. three: x east, y up, z south — site north is −z.
 */
export function laneVelocity(yawSite: number, speedMs: number): { vx: number; vy: number; vz: number } {
  return { vx: Math.cos(yawSite) * speedMs, vy: 0, vz: -Math.sin(yawSite) * speedMs }
}

/** how long this driver sits after a shunt: holdS ± a third, from a seed so a replay holds the same */
export function shuntHoldS(seed: number, k: ContactKnobs): number {
  const h = Math.imul(seed | 0, 2654435761) >>> 0
  return k.holdS * (1 + ((h & 1023) / 1023 - 0.5) * 0.66)
}

/**
 * Where a shunted car is in its recovery: `hold` while the clock runs or the body is still moving,
 * `recover` once it has sat its time and come to rest (the caller puts it back on rails), `lost`
 * when it has been loose far longer than it should (stuck on something: recycle it elsewhere).
 */
export function shuntPhase(tS: number, holdS: number, speedMs: number, k: { restMs?: number; giveUpS?: number } = {}): 'hold' | 'recover' | 'lost' {
  const rest = k.restMs ?? 0.6
  const giveUp = k.giveUpS ?? Math.max(20, holdS * 4)
  if (tS >= giveUp) return 'lost'
  if (tS >= holdS && speedMs <= rest) return 'recover'
  return 'hold'
}

/**
 * The nearest station on a polyline (site x, y with a vertex every ~10 m) to a point: its arc
 * length `s`, the squared distance, and the heading there. For putting a car back on its lane
 * where it came to rest, not where it left.
 */
export function nearestOnChain(coords: readonly (readonly number[])[], x: number, y: number): { s: number; d2: number; yaw: number } {
  let best = { s: 0, d2: Infinity, yaw: 0 }
  let acc = 0
  for (let i = 0; i + 1 < coords.length; i++) {
    const a = coords[i], b = coords[i + 1]
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const len2 = dx * dx + dy * dy
    if (len2 === 0) continue
    const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2))
    const qx = a[0] + u * dx - x, qy = a[1] + u * dy - y
    const d2 = qx * qx + qy * qy
    const len = Math.sqrt(len2)
    if (d2 < best.d2) best = { s: acc + u * len, d2, yaw: Math.atan2(dy, dx) }
    acc += len
  }
  return best
}
