// Somebody on foot takes a car out of the traffic: the car is theirs, and the road gets another.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { hasComponent } from 'bitecs'
import { ActorWorld, STEP_S } from '../src/game/actors/actorworld'
import { Vehicle } from '../src/game/actors/actors'
import { Driver } from '../src/game/traffic/traffic'
import { TrafficLayer } from '../src/game/traffic/trafficlayer'
import { streetCarKey } from '../src/game/traffic/streetcar'
import type { Site } from '../src/world/scene'
import type { WorldPhysics } from '../src/game/world/physics'

vi.hoisted(() => { globalThis.location ??= { origin: 'http://localhost', search: '', hash: '' } as Location
  // (a truck far off is drawn plainer, by a worker that there is none of here)
  globalThis.Worker ??= class { postMessage(): void {} } as unknown as typeof Worker })

const on: boolean[] = []
/** as much of the physics world as the traffic needs */
const physics = {
  onImpact: () => () => {}, groundUnder: () => 0,
  spawnKinematic: () => {
    const i = on.push(true) - 1, at = { x: 0, y: 0, z: 0 }
    let loose = false
    return {
      colliderHandle: i, get loose() { return loose }, move: (x: number, y: number, z: number) => { Object.assign(at, { x, y, z }) }, wake: () => { loose = true }, rest: () => { loose = false },
      enable: (v: boolean) => { if (!loose) on[i] = v }, setVelocity: () => {}, kick: () => {}, tumble: () => {}, put: () => {}, free: () => {},
      state: () => ({ dynamic: loose, mass: 1, vx: 0, vy: 0, vz: 0 }), pose: () => ({ ...at, qx: 0, qy: 0, qz: 0, qw: 1 }),
    }
  },
} as unknown as WorldPhysics
const road = { id: 'r', index: 0, length_m: 900, lanes: 2, twoWay: true, half: 4, highway: 'residential' }
const site = {
  chains: () => [{ ...road, at: (s: number) => ({ pos: new THREE.Vector3(s, 0, 0), dir: new THREE.Vector3(1, 0, 0) }) }],
  manifest: {}, group: new THREE.Group(), groundAt: () => 0, edgeDistance: () => 0, treesNear: () => [],
} as unknown as Site

let t: TrafficLayer, aw: ActorWorld
beforeEach(async () => {
  on.length = 0
  aw = new ActorWorld()
  t = new TrafficLayer(site, aw, physics)
  await t.load('nowhere', { density: 0.6, max: 8 } as never, { x: 450, z: 0 })
})
const seen = () => t.entities.map((e, i) => ({ e, i, v: t.view(i)! })).filter((x) => x.v.visible && !x.v.hidden)
const beside = (v: { x: number; y: number }) => ({ x: v.x, y: 0, z: -v.y + 1.6 })

describe('a car in the traffic', () => {
  it('can be got into when it stands, not when it drives', () => {
    const c = seen()[0]
    Vehicle.speed[c.e] = 12
    expect(t.within(beside(c.v), 1.5)?.e).not.toBe(c.e)
    Vehicle.speed[c.e] = 0
    const n = t.within(beside(c.v), 1.5)!
    expect(n.e).toBe(c.e)
    expect(n.d).toBeLessThan(1.2)
    expect(t.within({ x: c.v.x, y: 0, z: 60 }, 1.5)).toBeNull()
  })
  it('goes with whoever takes it, and is no longer on the road or in the solver', () => {
    const c = seen()[0], n = t.entities.length
    Vehicle.speed[c.e] = 0
    const got = t.claim(c.e)!
    expect(got.driven).toBe(true)
    expect(got.at.x).toBeCloseTo(c.v.x)
    expect(Math.cos(got.yaw - c.v.yaw)).toBeCloseTo(1)
    expect(got.object.parent).toBeNull()
    expect(got.object.getObjectByName('headlights')).toBeUndefined()
    expect(streetCarKey(got.object)!.spec.halfL * 2).toBeCloseTo(got.doc.spec.length!)
    expect(on[c.i]).toBe(false)
    expect(t.view(c.i)).toMatchObject({ hidden: true, visible: false, driven: true })
    expect(t.entities).toHaveLength(n)
    // the same one cannot be taken twice
    expect(t.claim(c.e)).toBeNull()
    expect(t.within(beside(c.v), 1.5)?.e).not.toBe(c.e)
  })
  it('that is a wreck has nobody in it, and stops counting as one', () => {
    const c = seen()[0]
    const inside = t as unknown as { shown: unknown[]; wake(s: unknown): void }
    inside.wake(inside.shown[c.i])
    expect(t.view(c.i)!.wrecked).toBe(true)
    const was = t.wrecked
    expect(t.claim(c.e)!.driven).toBe(false)
    expect(t.wrecked).toBe(was - 1)
    expect(t.wreckedIds()).not.toContain(c.i)
    expect(hasComponent(aw.world, c.e, Driver)).toBe(true)
    for (let i = 0; i < 1 / STEP_S; i++) t.tick(STEP_S, new THREE.Vector3(450, 2, 0))
  })
})
