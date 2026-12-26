// "parked cars don't have physics like driving cars, you can't shoot them with a missile or ram into
// them and make them go flying" (Rich, 2026-12-25)
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { buildParkedCars, parkedAlong, parkedAt, parkedNear, parkedWithin, returnParked, takeParked, type ParkedCar, type ParkedSpot } from '../src/world/parkedcars'
import { LooseCars, meets } from '../src/game/traffic/loosecars'
import type { WorldPhysics } from '../src/game/world/physics'

const spots = (n = 12): ParkedSpot[] => Array.from({ length: n }, (_, i) => ({ x: i * 7, y: 1, z: 0, yaw: 0, seed: (i * 0.137 + 0.05) % 1, kerb: { road: 'r', s: i * 7, o: 5 } }))
const EYE = { x: 0, y: 2, z: 0 }

/** as much of the physics world as this needs: bodies that go where they are kicked */
function fake() {
  const solid = new Map<string, boolean>(), bodies: { x: number; y: number; z: number; v: number[]; loose: boolean; alive: boolean; on: boolean }[] = []
  let impact: (im: unknown) => void = () => {}
  const physics = {
    onImpact: (fn: (im: unknown) => void) => { impact = fn; return () => { impact = () => {} } },
    groundUnder: () => 1,
    setPropSolid: (m: THREE.Object3D, i: number, on: boolean) => { solid.set(`${m.id}|${i}`, on) },
    propOf: () => null,
    spawnKinematic: () => {
      const b = { x: 0, y: 0, z: 0, v: [0, 0, 0], loose: false, alive: true, on: true }
      bodies.push(b)
      return {
        colliderHandle: bodies.length, put: (x: number, y: number, z: number) => { b.x = x; b.y = y; b.z = z }, wake: () => { b.loose = true }, rest: () => { b.loose = false }, enable: (on: boolean) => { b.on = on },
        tumble: () => {}, kick: (x: number, y: number, z: number) => { b.v = [b.v[0] + x, b.v[1] + y, b.v[2] + z] }, state: () => ({ vx: b.v[0], vy: b.v[1], vz: b.v[2] }),
        pose: () => ({ x: b.x, y: b.y, z: b.z, qx: 0, qy: 0, qz: 0, qw: 1 }), free: () => { b.alive = false },
      }
    },
  } as unknown as WorldPhysics
  return { physics, solid, bodies, hit: (im: unknown) => impact(im) }
}
const drawn = (car: ParkedCar) => car.draws.map(([im, i]) => { const m = new THREE.Matrix4(); im.getMatrixAt(i, m); return m.determinant() !== 0 })
const all = () => { const l: ParkedCar[] = []; parkedWithin(40, 0, 1000, (c) => l.push(c)); return l.sort((a, b) => a.spot.x - b.spot.x) }

let scene: THREE.Group
beforeEach(() => { scene?.clear(); scene = new THREE.Group(); scene.add(buildParkedCars(spots())!) })
afterEach(() => { for (const s of spots(120)) returnParked(s) })

describe('a car leaves its place', () => {
  it('at every distance it is drawn at, its shade too, and nobody beside it', () => {
    const cars = all()
    expect(cars).toHaveLength(12)
    expect(parkedAt(cars[3].mesh, cars[3].slot)).toBe(cars[3])
    takeParked(cars[3])
    expect(drawn(cars[3])).toEqual([false, false, false, false])
    for (const c of cars) if (c !== cars[3]) expect(drawn(c)).toEqual([true, true, true, true])
    expect(parkedNear(21, 0, 3)).toBe(false)
    expect(parkedAlong().get('r')).toHaveLength(11)
    expect(returnParked(cars[3].spot)).toBe(cars[3])
    expect(drawn(cars[3])).toEqual([true, true, true, true])
    expect(parkedAlong().get('r')).toHaveLength(12)
  })
  it('for good: the street built again does not bring it back until it is returned', () => {
    takeParked(all()[5])
    scene.clear()
    scene.add(buildParkedCars(spots())!)
    expect(all()).toHaveLength(11)
    const car = returnParked(spots()[5])!
    expect(drawn(car)).toEqual([true, true, true, true])
    expect(all()).toHaveLength(12)
  })
})

describe('who is in the way', () => {
  const car = { spot: { x: 10, y: 0, z: 0, yaw: Math.PI / 2, seed: 0 }, spec: { halfL: 2.3, halfW: 0.95, roofY: 1.4 } } as unknown as ParkedCar
  it('knows a car by its own length and width, whichever way it is turned', () => {
    expect(meets(car, 0, 0.7, 0, 20, 0.7, 0, 0)).toBeCloseTo((10 - 0.95) / 20)
    expect(meets(car, 0, 0.7, 2, 20, 0.7, 2, 0)).not.toBeNull()
    expect(meets(car, 0, 0.7, 2.5, 20, 0.7, 2.5, 0)).toBeNull()
    expect(meets(car, 0, 3, 0, 20, 3, 0, 0)).toBeNull()
  })
})

describe('hitting one', () => {
  it('swaps the box for a body before the bumper arrives, and back when it was missed', () => {
    const f = fake(), l = new LooseCars(f.physics), car = all()[2]
    // alongside, a lane over: nobody is disturbed
    l.tick(0.016, EYE, [{ x: 0, y: 1.7, z: 3, vx: 25, vz: 0, r: 1 }], 0)
    expect(l.stats.armed).toBe(0)
    l.tick(0.016, EYE, [{ x: 14, y: 1.7, z: 6, vx: 0, vz: -20, r: 1 }], 0)
    expect(l.stats.armed).toBe(1)
    expect(f.solid.get(`${car.mesh.id}|${car.slot}`)).toBe(false)
    // still drawn as a parked car: it has not been touched
    expect(drawn(car)).toEqual([true, true, true, true])
    for (let i = 0; i < 80; i++) l.tick(0.016, EYE, [], 0)
    expect(f.solid.get(`${car.mesh.id}|${car.slot}`)).toBe(true)
    expect(f.bodies[0].alive).toBe(false)
    expect(l.count).toBe(0)
    l.dispose()
  })
  it('that moves is a car in the road from then on', () => {
    const f = fake(), l = new LooseCars(f.physics), car = all()[2]
    l.tick(0.016, EYE, [{ x: 14, y: 1.7, z: 6, vx: 0, vz: -20, r: 1 }], 0)
    f.bodies[0].z = -0.3
    l.tick(0.016, EYE, [], 0)
    // a shove: the traffic goes round it as it did, and does not wait behind it
    let waits = 0
    l.each(() => waits++)
    expect(waits).toBe(0)
    expect(parkedAlong().get('r')).toHaveLength(12)
    f.bodies[0].z = -3
    l.tick(0.016, EYE, [], 0)
    expect(parkedAlong().get('r')).toHaveLength(11)
    expect(l.count).toBe(1)
    expect(drawn(car)).toEqual([false, false, false, false])
    const at: number[][] = []
    l.each((x, z) => at.push([x, z]))
    expect(at).toEqual([[14, -3]])
    l.dispose()
    expect(drawn(car)).toEqual([true, true, true, true])
    expect(f.solid.get(`${car.mesh.id}|${car.slot}`)).toBe(true)
  })
  it('with a missile throws those in reach away from it, the nearest hardest', () => {
    const f = fake(), l = new LooseCars(f.physics), heard: number[] = []
    l.onHit((e) => heard.push(e.force))
    expect(l.blast({ x: 14, y: 1, z: 2 }, 11, 30, 1.1, { weapon: 'missile' })).toBe(3)
    const [near, ...rest] = [...f.bodies].sort((a, b) => Math.abs(a.x - 14) - Math.abs(b.x - 14))
    expect(near.v[1]).toBeGreaterThan(10)
    expect(near.v[2]).toBeLessThan(0)
    for (const b of rest) expect(Math.hypot(...b.v)).toBeLessThan(Math.hypot(...near.v))
    expect(heard).toHaveLength(3)
    l.dispose()
  })
  it('with a round only counts where the round landed', () => {
    const f = fake(), l = new LooseCars(f.physics), dir = { x: 0, y: 0, z: -1 }
    expect(l.shoot({ x: 14, y: 1.7, z: 2.6 }, dir, 7)).toBe(false)
    expect(l.shoot({ x: 14, y: 1.7, z: 1 }, dir, 7)).toBe(true)
    const one = -f.bodies[0].v[2]
    for (let i = 0; i < 8; i++) l.shoot({ x: 14, y: 1.7, z: 1 }, dir, 7)
    expect(one).toBeLessThan(2)
    expect(-f.bodies[0].v[2]).toBeGreaterThan(15)
    l.dispose()
  })
  it('leaves its place empty while the player is about, however many there are, and is back when they have gone', () => {
    scene.clear()
    scene.add(buildParkedCars(spots(120))!)
    const f = fake(), l = new LooseCars(f.physics)
    l.blast({ x: 420, y: 1, z: 0 }, 4000, 60)
    expect(l.count).toBe(120)
    // more wrecks than a street carries: the furthest are towed, and nobody parks where they stood
    for (let i = 0; i < 200; i++) l.tick(0.016, { x: 420, y: 2, z: 0 }, [], 0)
    expect(l.count).toBe(80)
    expect(all()).toHaveLength(0)
    l.tick(0.016, { x: 420, y: 2, z: 5000 }, [], 0)
    expect(l.count).toBe(0)
    expect(all()).toHaveLength(120)
    l.dispose()
  })
})
