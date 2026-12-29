// What is fired leaves what it is fired from: every rail and every barrel of everything armed, standing, at full speed
// and in a turn, against the real colliders.
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier } from '@apex/engine/physics/rapier'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { MissileLayer } from '../src/game/combat/missiles'
import { PhysicsAround } from '../src/game/modes/collide'
import { modeIds, modeRow, type ModeId } from '../src/game/modes/registry'
import { defaultVehicle, toDriveProfile, toVehicleSpec } from '../src/game/vehicle/vehicles'
import { sweepBall, type WorldPhysics } from '../src/game/world/physics'

beforeAll(async () => { await loadRapier() })
const F = 1 / 60, UP = 200
/** the ball each is swept with: main.ts ensureMissiles and gunLayer */
const ROCKET = 0.45, ROUND = 0.12
type V = { x: number; y: number; z: number }
const WAYS = {
  standing: { speed: 0, turn: 0, roll: 0, pitch: 0 },
  'at full speed': { speed: 1, turn: 0, roll: 0, pitch: -0.3 },
  'in a turn to the right': { speed: 0.8, turn: 0.9, roll: 0.45, pitch: -0.1 },
  'in a turn to the left': { speed: 0.8, turn: -0.9, roll: -0.45, pitch: -0.1 },
}
/** the player's body in this world */
const aboard = (phys: PhysicsWorld) => { const w = { phys, setRammer: () => {} } as unknown as WorldPhysics; return new PhysicsAround(() => w, () => null) }
const layer = (phys: PhysicsWorld) => new MissileLayer({
  hitTest: (from, to, own) => { const d = to.clone().sub(from), len = d.length(), t = sweepBall(phys, from, d.divideScalar(len), len, ROCKET, own); return t === null ? null : from.clone().addScaledVector(d, t) },
  groundAt: () => 0, onHit: () => {},
})
const armed = () => modeIds().filter((id) => modeRow(id).rockets || modeRow(id).guns)
/** fly it that way, firing each rail in turn as fast as it goes; how many went off in the first 60 m, by rail */
function fly(id: ModeId, way: keyof typeof WAYS, tell = true): number[] {
  const row = modeRow(id), w = WAYS[way], phys = new PhysicsWorld({ hz: 120 }), around = aboard(phys)
  const at: V = { x: 0, y: UP, z: 0 }, speed = w.speed * (row.medium === 'air' ? 80 : 30), rails = row.rockets!.at, bad = rails.map(() => 0)
  let yaw = 0
  const m = new THREE.Object3D()
  for (let i = 0; i < 90; i++) {
    const was = { ...at }
    yaw += w.turn * F
    at.x += Math.sin(yaw) * speed * F; at.z -= Math.cos(yaw) * speed * F
    around.carry(at, row.body, row.mass > 150 ? 'vehicle' : 'character', speed)
    phys.step(F)
    if (i < 5 || i % 7) continue
    m.position.set(at.x, at.y, at.z)
    // a figure looks along +X at yaw π/2; it leans about its nose
    m.rotation.set(w.roll, Math.PI / 2 - yaw, w.pitch, 'YZX'); m.updateMatrixWorld(true)
    // straight ahead, and swung as far as the view may take it
    for (const [r, rail] of rails.entries()) for (const swing of [0, row.rockets!.cone, -row.rockets!.cone]) {
      const l = layer(phys), from = m.localToWorld(new THREE.Vector3(...rail)), dir = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), swing).applyQuaternion(m.quaternion)
      l.fire(from, dir, Math.max(0, dir.dot(new THREE.Vector3((at.x - was.x) / F, 0, (at.z - was.z) / F))), 60, tell ? around.own : undefined)
      for (let k = 0; k < 60 && l.inFlight; k++) l.tick(F)
      bad[r] += l.landed
    }
  }
  return bad
}

describe('a rocket leaves its rail', () => {
  it('there are some that have them', () => { expect(armed()).toEqual(expect.arrayContaining(['helicopter', 'jet', 'plane'])) })
  for (const way of Object.keys(WAYS) as (keyof typeof WAYS)[]) it(way, () => {
    for (const id of armed().filter((x) => modeRow(x).rockets)) expect(fly(id, way), id).toEqual(modeRow(id).rockets!.at.map(() => 0))
  })
  it('because what fired it is no target: told nothing, the helicopter shoots itself', () => {
    const all = Object.keys(WAYS).map((w) => fly('helicopter', w as keyof typeof WAYS, false))
    // in a turn far more of them on one side than on the other: every other rocket
    expect(all[2][1]).toBeGreaterThan(all[2][0]); expect(all[3][0]).toBeGreaterThan(all[3][1])
  })
  it('and still meets what stands in its way', () => {
    const phys = new PhysicsWorld({ hz: 120 })
    const mine = aboard(phys), other = aboard(phys), row = modeRow('helicopter')
    mine.carry({ x: 0, y: UP, z: 0 }, row.body, 'vehicle', 0); other.carry({ x: 0, y: UP, z: -20 }, row.body, 'vehicle', 0); phys.step(F)
    const l = layer(phys)
    l.fire(new THREE.Vector3(0, UP + 1.3, 0), new THREE.Vector3(0, 0, -1), 0, 60, mine.own)
    for (let k = 0; k < 60 && l.inFlight; k++) l.tick(F)
    expect(l.landed).toBe(1); expect(l.lastHit!.z).toBeCloseTo(-18.45, 0)
  })
})

it('a round leaves its barrel, from everything with guns', () => {
  for (const id of armed().filter((x) => modeRow(x).guns)) {
    const row = modeRow(id), phys = new PhysicsWorld({ hz: 120 }), around = aboard(phys)
    around.carry({ x: 0, y: UP, z: 0 }, row.body, 'vehicle', 0); phys.step(F)
    for (const [f, u, r] of row.guns!.at) for (const a of [0, row.guns!.cone, -row.guns!.cone])
      expect(sweepBall(phys, { x: r, y: UP + u, z: -f }, { x: Math.sin(a), y: 0, z: -Math.cos(a) }, 60, ROUND, around.own), id).toBeNull()
  }
})

it('a car’s missile leaves the bonnet and the launcher on the roof, standing and at speed', () => {
  const phys = new PhysicsWorld({ hz: 120 }), doc = defaultVehicle('hero-car'), p = toDriveProfile(doc), car = new Vehicle(phys, toVehicleSpec(doc, p), p)
  car.place(0, UP, 0, 0); phys.step(F)
  const own = car.body.collider(0).handle
  for (const speed of [0, 60]) for (const up of [0.15, 1]) for (const a of [0, 1, -1, Math.PI]) {
    const q = car.body.translation(), l = layer(phys), dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    l.fire(up > 0.5 ? new THREE.Vector3(q.x, q.y + up, q.z).add(dir) : new THREE.Vector3(q.x + 2.6, q.y + up, q.z), dir, speed, 60, own)
    for (let k = 0; k < 60 && l.inFlight; k++) l.tick(F)
    expect(l.landed, `${speed} ${up} ${a}`).toBe(0)
  }
})
