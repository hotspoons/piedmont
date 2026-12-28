import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier, rapier } from '@apex/engine/physics/rapier'
import { profile } from '@apex/engine/physics/profiles'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { weatherTyres } from '../src/game/vehicle/weathertyres'

beforeAll(async () => { await loadRapier() })

/** up to speed on the dry, then the weather, then what is asked */
function after(left: number, ask: Partial<Parameters<Vehicle['control']>[0]>) {
  const R = rapier(), phys = new PhysicsWorld({ hz: 120 })
  phys.world.createCollider(R.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(1))
  let now = 1
  const car = new Vehicle(phys, {}, profile('street'))
  weatherTyres(car, () => now)
  car.setSurface(() => 1)
  car.place(0, 1, 0, 0)
  const run = (seconds: number, input: typeof ask) => { for (let t = 0; t < seconds; t += 1 / 60) { car.control({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...input } as Parameters<Vehicle['control']>[0]); phys.step(1 / 60) } }
  run(2, {})
  run(5, { throttle: 1 })
  const v0 = car.state.speed
  now = left
  const p0 = car.body.translation(), x0 = p0.x, z0 = p0.z
  run(2, ask)
  const p = car.body.translation()
  return { v0, v: car.state.speed, x: p.x - x0, z: Math.abs(p.z - z0) }
}

describe('grip in weather', () => {
  it('makes the same bend wider in rain and wider still on ice', () => {
    const [dry, rain, ice] = [1, 0.82, 0.22].map((g) => after(g, { steer: 1 }))
    expect(dry.v0).toBeGreaterThan(10)
    expect(rain.z).toBeLessThan(dry.z)
    expect(ice.z).toBeLessThan(rain.z * 0.95)
  })
  it('stops later', () => {
    const [dry, ice] = [1, 0.22].map((g) => after(g, { brake: 1 }))
    expect(ice.x).toBeGreaterThan(dry.x * 1.3)
  })
})
