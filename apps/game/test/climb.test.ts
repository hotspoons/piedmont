// "Would be awesome if kinds of things with curbing impacted driving geometry so you'd have to drive over it"
// (Rich, 2026-12-26): a real car, a real island.
import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier, rapier } from '@apex/engine/physics/rapier'
import { addSurface } from '@apex/engine/physics/terrain'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { Climbs, rollUp } from '../src/world/climb'
import { defaultVehicle, toDriveProfile, toVehicleSpec } from '../src/game/vehicle/vehicles'
import { buildParking } from '../src/world/parking'
import type { Manifest } from '../src/world/site'

beforeAll(async () => { await loadRapier() })

const isle = (reverse = false) => { const l: [number, number][] = [[-1.3, -2.5], [1.3, -2.5], [1.3, 2.5], [-1.3, 2.5]]; return reverse ? l.reverse() : l }
const laid = (reverse = false) => { const c = new Climbs(); c.block('isle', isle(reverse), [0, 0, 0, 0], 0.15); return c }

/** drive the hero car along +x over what `c` holds, coasting in at `v` m/s */
function over(c: Climbs, v: number, z = 0) {
  const R = rapier(), phys = new PhysicsWorld({ hz: 120 })
  phys.world.createCollider(R.ColliderDesc.cuboid(4000, 1, 200).setTranslation(0, -1, 0))
  for (const part of c.near(0, 0, 60)) addSurface(phys, part.positions, part.indices, { layer: 'track', flags: 0 })
  const doc = defaultVehicle('hero-car'), p = toDriveProfile(doc), car = new Vehicle(phys, toVehicleSpec(doc, p), p)
  const go = (s: number, each = () => {}) => { for (let t = 0; t < s; t += 1 / 60) { car.control({ throttle: 0, brake: 0, steer: 0, handbrake: false }); phys.step(1 / 60); each() } }
  car.place(-8 - v * 0.1, car.contactDrop, z, 0)
  go(1)
  const rest = car.body.translation().y, x0 = car.body.translation().x
  car.body.setLinvel({ x: v, y: 0, z: 0 }, true)
  let rise = 0, lean = 0, dip = 0, slowest = v
  go((-x0 + 14) / v + 0.6, () => {
    const t = car.body.translation(), q = car.body.rotation()
    rise = Math.max(rise, t.y - rest); dip = Math.max(dip, rest - t.y)
    lean = Math.max(lean, Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z)))) * 57.3)
    slowest = Math.min(slowest, car.body.linvel().x)
  })
  const x = car.body.translation().x
  phys.free()
  return { x, rise, dip, lean, slowest }
}

describe('a planted island', () => {
  it('is a tyre\'s way up: from under the ground to the lip, never steeper than the tyre is round', () => {
    const r = rollUp(0.15)
    expect(r[0][1]).toBeLessThan(0)
    expect(r[r.length - 1]).toEqual([0, 0.15])
    for (let i = 1; i < r.length; i++) { expect(r[i][0]).toBeLessThan(r[i - 1][0]); expect(r[i][1]).toBeGreaterThan(r[i - 1][1]) }
  })
  it('lifts the car that is driven over it, whichever way its outline runs, and nobody beside it', () => {
    for (const c of [laid(), laid(true)]) {
      const slow = over(c, 8)
      expect(slow.rise).toBeGreaterThan(0.1)
      expect(slow.x).toBeGreaterThan(3)
    }
    // at any speed it is a bump and not a wall
    for (const v of [3, 20, 45, 90]) { const r = over(laid(), v); expect(r.lean).toBeLessThan(10); expect(r.slowest).toBeGreaterThan(v < 5 ? 0.3 : v * 0.8) }
    expect(over(laid(), 8, 6).rise).toBeLessThan(0.02)
  })
  it('is replaced when it is laid again, under a new name', () => {
    const c = laid(), a = c.near(0, 0, 10)[0]
    expect(c.near(0, 0, 10)[0]).toBe(a)
    c.clear('isle')
    expect(c.near(0, 0, 10)).toEqual([])
    c.block('isle', isle(), [0, 0, 0, 0], 0.15)
    expect(c.near(0, 0, 10)[0].key).not.toBe(a.key)
    expect(c.near(500, 0, 10)).toEqual([])
  })
  it('comes with every lot that draws one', () => {
    const c = new Climbs()
    const lot = { kind: 'surface', area_m2: 4800, z: 0, ring: [[0, 0], [80, 0], [80, 60], [0, 60]] as [number, number][] }
    const r = buildParking({ parking: [lot], driveways: [] } as unknown as Manifest, () => 7, () => 50, undefined, undefined, c)
    expect(r.counts.islands).toBeGreaterThan(3)
    let top = 0
    for (const p of c.near(40, -30, 80)) for (let i = 2; i < p.positions.length; i += 3) top = Math.max(top, p.positions[i])
    expect(top).toBeGreaterThan(7.1)
    expect(top).toBeLessThan(7.25)
  })
})
