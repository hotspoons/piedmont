// The game's own car, run in Node as the measure of crates/engine: the same file in, the same hands on the wheel.
import RAPIER from '@dimforge/rapier3d-compat'
import { loadRapier } from '@apex/engine/physics/rapier'
import { addStatic, Terrain } from '@apex/engine/physics/terrain'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { resolveVehicle } from '../../apps/game/src/game/vehicles/check.mjs'
import { docOf } from '../../apps/game/src/game/vehicles/compile'
import type { WholeVehicle } from '../../apps/game/src/game/vehicles/types'
import { estimateVmax, toDriveProfile, toVehicleSpec } from '../../apps/game/src/game/vehicle/vehicles'
import { standing } from '../../apps/game/src/game/vehicle/rapiercar'

export { estimateVmax, docOf, loadRapier, RAPIER, resolveVehicle, toDriveProfile, toVehicleSpec }

/** hills, a flat place to start on, and a step like a kerb (`hill` in tests/car.rs) */
export const hill = (x: number, z: number) => {
  const far = Math.max(0, Math.min(1, (Math.abs(x) - 30) / 60))
  return far * (2.5 * Math.sin(x * 0.05) + 1.2 * Math.cos(z * 0.07 + x * 0.02)) + (x > 24 && x < 26 ? 0.08 : 0)
}
/** the driver at second t (`hands` in tests/car.rs) */
export const hands = (t: number, way: number) => {
  const s = Math.floor(t)
  const c = [
    { throttle: 1, brake: 0, steer: 0, handbrake: false }, { throttle: 1, brake: 0, steer: 0.4 * way, handbrake: false }, { throttle: 0.6, brake: 0, steer: -0.7 * way, handbrake: false }, { throttle: 0, brake: 1, steer: 0, handbrake: false },
    { throttle: 1, brake: 0, steer: 1 * way, handbrake: true }, { throttle: 0, brake: 0, steer: 0, handbrake: false }, { throttle: 0, brake: 1, steer: 0.3, handbrake: false }, { throttle: 1, brake: 0, steer: 0, handbrake: false },
  ]
  return s < 1 ? { throttle: 0, brake: 0, steer: 0, handbrake: false } : c[(s - 1) % 8]
}
export function drive(def: WholeVehicle, way: number, seconds: number, wall: boolean): number[][] {
  const doc = docOf(def)!, p = toDriveProfile(doc), phys = new PhysicsWorld({ maxSteps: 1 }), out: number[][] = []
  const terrain = new Terrain(phys, hill, { tile: 64, cells: 64, radius: 180, minCoverage: 0.15 })
  terrain.update(0, 0, 1000)
  if (wall) addStatic(phys, { kind: 'box', x: 60, y: 0, z: 0, size: [1, 20, 60], layer: 'structure' })
  const v = new Vehicle(phys, toVehicleSpec(doc, p), p)
  v.setSurface((_x, _y, z) => 1 - Math.max(0, Math.min(1, (Math.abs(z) - 12) / 1)))
  v.place(0, 1.2, 0, 0.3 * way)
  const N = seconds * 120
  for (let i = 0; i < N; i++) {
    const c = hands(i / 120, way)
    v.control(standing(c, v.state.speed) ? { throttle: 0, brake: 0, steer: 0, handbrake: true } : c)
    phys.step(1 / 120)
    if (i % 60 !== 59) continue
    const t = v.body.translation(), r = v.body.rotation(), l = v.body.linvel()
    terrain.update(t.x, t.z, 1000)
    out.push([t.x, t.y, t.z, r.x, r.y, r.z, r.w, l.x, l.y, l.z, v.state.speed, v.state.slide, v.state.steer, v.state.wheelslip, v.state.damage, v.state.grounded])
  }
  return out
}
