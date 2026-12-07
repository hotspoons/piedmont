// The travel cone: ONE footprint every streamer ranks by, shaped by how fast the eye is moving.
//
// At rest the world is wanted all round. As the car pulls away the footprint closes to a cone
// ahead of it, and at very high speed (300 mph and up — Rich's test) it closes further: at
// 134 m/s a kilometre to the left or right is never seen, and the only ground that matters is the
// ground about to be driven on. Spending a tile fetch, a grading slice or a tree model beside the
// car is a fetch the road ahead did not get, and the road ahead is what used to fall behind (Rich,
// 2026-10-29: "at 300 MPH+ only the base world geometry renders in front of where you are
// driving"). The grass already did this (GRASS_CONE_*); this is the same shape for the grading
// pump, the terrain pyramid and the near trees, so they agree about where the budget goes.
//
// Pure: no THREE, no tuning import (tuning.ts calls in here, so the knobs come in as a record).
// Units: metres, seconds, degrees, world x/z.

export interface ConeKnobs {
  /** half-angle at rest, degrees (180 = all round) */
  stillDeg: number
  /** half-angle once the car is moving (`speed`) */
  deg: number
  /** half-angle at `tightenSpeed` and beyond: the high-speed wedge */
  degVmax: number
  /** m/s at which the cone has closed from `stillDeg` to `deg` */
  speed: number
  /** m/s at which the cone has closed all the way to `degVmax` */
  tightenSpeed: number
  /** speed band (m/s) over which the rest circle morphs to the first cone */
  fade: number
  /** how much further a thing outside the cone counts, as a multiple of its distance */
  penalty: number
  /** seconds of travel a thing ahead is credited with (the reach is speed × this) */
  leadS: number
}

export interface TravelCone {
  /** ground speed, m/s */
  speed: number
  /** unit direction of travel on the ground (the look direction when not moving) */
  dirX: number
  dirZ: number
  /** half-angle of the footprint, degrees */
  halfDeg: number
  /** how far ahead (m) a thing is credited for being on the way */
  reach: number
  /** the cone is closed at all: speed is past the fade band */
  moving: boolean
  /** the lateral penalty multiplier at the cone's edge */
  penalty: number
}

const smoothstep = (x: number, a: number, b: number) => {
  if (b <= a) return x >= b ? 1 : 0
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** A cone that wants everything equally: what the streamers rank by before any velocity is known. */
export const OPEN_CONE: TravelCone = { speed: 0, dirX: 1, dirZ: 0, halfDeg: 180, reach: 0, moving: false, penalty: 0 }

/**
 * The footprint for this frame's velocity (`vx, vz` m/s on the ground). `fwdX, fwdZ` is the look
 * direction, which is the axis while the car is too slow for its velocity to mean anything.
 */
export function travelCone(vx: number, vz: number, k: ConeKnobs, fwdX = 1, fwdZ = 0): TravelCone {
  const speed = Math.hypot(vx, vz)
  const speedFrac = smoothstep(speed, Math.max(0.1, k.speed - Math.max(0.1, k.fade)), Math.max(0.2, k.speed))
  const tightenFrac = k.tightenSpeed > k.speed ? smoothstep(speed, k.speed, k.tightenSpeed) : speedFrac
  const halfDeg = k.stillDeg + (k.deg - k.stillDeg) * speedFrac + (k.degVmax - k.deg) * tightenFrac
  const moving = speedFrac > 0.001
  let dirX = fwdX, dirZ = fwdZ
  if (speed > 0.5) {
    dirX = vx / speed
    dirZ = vz / speed
  } else {
    const l = Math.hypot(fwdX, fwdZ)
    if (l > 1e-6) { dirX = fwdX / l; dirZ = fwdZ / l } else { dirX = 1; dirZ = 0 }
  }
  return { speed, dirX, dirZ, halfDeg: Math.min(180, Math.max(1, halfDeg)), reach: moving ? speed * Math.max(0, k.leadS) : 0, moving, penalty: Math.max(0, k.penalty) }
}

/**
 * Degrees between the cone's axis and a thing of radius `r` at (dx, dz) from the eye, measured to
 * the thing's NEAR edge (a wide tile whose centre is beside you still has a corner ahead). 0 when
 * the thing covers the eye.
 */
export function coneAngleDeg(dx: number, dz: number, r: number, cone: TravelCone): number {
  const d = Math.hypot(dx, dz)
  if (d <= r || d < 1e-6) return 0
  const cos = Math.max(-1, Math.min(1, (dx * cone.dirX + dz * cone.dirZ) / d))
  const ang = (Math.acos(cos) * 180) / Math.PI
  const edge = (Math.asin(Math.min(1, r / d)) * 180) / Math.PI
  return Math.max(0, ang - edge)
}

/** 0 inside the cone, 1 past its edge, ramping over 12° so the edge never pops. */
export function coneOutside(dx: number, dz: number, r: number, cone: TravelCone): number {
  if (cone.halfDeg >= 179.5) return 0
  return Math.min(1, Math.max(0, (coneAngleDeg(dx, dz, r, cone) - cone.halfDeg) / 12))
}

/**
 * How far a thing is "for scheduling": the distance every streamer ranks by.
 *
 * - A thing whose circle covers the eye is at zero or below and always first: the ground the car
 *   is on.
 * - A thing AHEAD is credited with how far ahead it is, up to the reach (leadS of travel), so at
 *   speed the cell about to be entered ranks as if it were here. Two per cent of the true distance
 *   is kept so that among the credited things the nearer still wins (the old `max(0.01, …)` left
 *   every cell within reach tied at 0.01).
 * - A thing outside the cone counts (1 + penalty) times as far at the edge of the ramp and beyond,
 *   which is where "behind" lives too, so it waits — and at the pump's STREAM_BUILD_M gate, a
 *   kilometre to the side simply never qualifies while the car is at speed.
 */
export function coneDistance(dx: number, dz: number, r: number, cone: TravelCone): number {
  const d = Math.hypot(dx, dz) - r
  if (d <= 0) return d
  if (!cone.moving) return d
  const along = dx * cone.dirX + dz * cone.dirZ
  const credit = along > 0 ? Math.min(along, cone.reach) : 0
  const eff = Math.max(0, d - credit) + d * 0.02
  return eff * (1 + cone.penalty * coneOutside(dx, dz, r, cone))
}
