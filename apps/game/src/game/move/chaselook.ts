// How far up a camera behind something may look, and what it does when it cannot go any lower.
//
// Rich, 2026-12-27: "The camera goes too low on the down sweep, we probably want to limit it to like 45
// degrees looking up." A camera behind a car looks up by going down, and seven metres back it is in the
// road before it has looked up at all. So it stops just over the road, and the rest of the way it tilts.
import type * as THREE from 'three'
import * as T from '../../tuning'

/** rad: the most a view from behind looks up */
export const upLimit = (): number => (Math.max(0, Math.min(80, T.CAM_UP_DEG)) * Math.PI) / 180

/** m over the wheels that the chase camera stays, whatever it is asked */
export const LOWEST = 0.9

/**
 * For the car's chase camera. `pitch` as it is dragged, + down; `up` its height at rest, m. Out: its
 * height over the car, and how far it tilts up from the car, rad: `limit` when the pitch is all the way.
 */
export function chaseLook(pitch: number, up: number, limit = upLimit()): { height: number; tilt: number } {
  const p = Math.max(-limit, Math.min(0.8, pitch)), low = Math.min(LOWEST, up), height = up + Math.tan(p) * 4
  if (height >= low) return { height, tilt: 0 }
  const stop = Math.atan((low - up) / 4)
  return { height: low, tilt: limit * ((stop - p) / Math.max(1e-3, stop + limit)) }
}

/** what is looked at raised by `tilt`, rad, about the eye, and never past the limit whatever it was already raised by */
export function tiltUp(eye: THREE.Vector3, target: THREE.Vector3, up: THREE.Vector3, tilt: number, limit = upLimit()): void {
  target.sub(eye)
  const rise = target.dot(up)
  target.addScaledVector(up, -rise)
  const flat = target.length(), was = Math.atan2(rise, flat)
  target.addScaledVector(up, Math.tan(Math.max(was, Math.min(limit, was + tilt))) * flat).add(eye)
}
