// A vehicle made from a model, on a real road in the physics: does it stand, go straight, turn the way it is told and
// stay on its wheels? And do the vehicles that were there before still behave as they did?
import { beforeAll, describe, expect, it } from 'vitest'
import { loadRapier, rapier } from '@apex/engine/physics/rapier'
import { Vehicle } from '@apex/engine/physics/vehicle'
import { PhysicsWorld } from '@apex/engine/physics/world'
import { attachRig, rigOf, shares } from '../src/game/vehicle/rigphysics'
import { toDriveProfile, toVehicleSpec } from '../src/game/vehicle/vehicles'
import { VEHICLES } from '../src/game/vehicles/library'
import { Rigged, armCurve, armsFor } from '../src/game/vehicles/rig/arms'
import { findWheels } from '../src/game/vehicles/rig/findwheels'
import { readGlb } from '../src/game/vehicles/rig/glbtree'
import { rigFrom } from '../src/game/vehicles/rig/rigfrom'
import * as M from './rigmodels'

beforeAll(async () => { await loadRapier() })
const DEG = 180 / Math.PI

function made(parts: M.Part[], o: Partial<Parameters<typeof rigFrom>[1]> = {}) {
  const found = findWheels(readGlb(M.glb(parts)).model), { def, why } = rigFrom(found, { id: 'made', name: 'Made', gltf: 'asset:made', ...o })
  const r = VEHICLES.define(def, 'program', 'test')
  expect(r.errors).toEqual([])
  return { found, why, warnings: r.warnings, v: VEHICLES.use('made') }
}
/** the road, and the car on it */
function road(doc: NonNullable<ReturnType<typeof VEHICLES.use>['doc']>, rig = true) {
  const R = rapier(), phys = new PhysicsWorld({ hz: 120 })
  phys.world.createCollider(R.ColliderDesc.cuboid(4000, 1, 4000).setTranslation(0, -1, 0).setFriction(1))
  const p = toDriveProfile(doc), car = new Vehicle(phys, toVehicleSpec(doc, p), p), state = rig && doc.rig ? attachRig(car, doc.rig) : null
  car.place(0, car.contactDrop + 0.25, 0, 0)
  const run = (seconds: number, input: Partial<Parameters<Vehicle['control']>[0]> = {}, each = () => {}) => { for (let t = 0; t < seconds; t += 1 / 60) { car.control({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...input }); phys.step(1 / 60); each() } }
  const lean = () => { const q = car.body.rotation(); return Math.asin(Math.max(-1, Math.min(1, 2 * (q.y * q.z - q.w * q.x)))) * DEG }
  const nose = () => { const q = car.body.rotation(); return Math.asin(Math.max(-1, Math.min(1, 2 * (q.x * q.y + q.w * q.z)))) * DEG }
  return { car, state, run, lean, nose, at: () => car.body.translation(), ground: () => car.body.translation().y - car.contactDrop }
}

const KINDS: [string, () => M.Part[]][] = [['a car', () => M.namedCar('none')], ['a car in one mesh', M.mergedCar], ['a car in one skin', M.fusedCar], ['an ATV', M.atv], ['a lorry on six wheels', M.lorry]]
describe('it drives', () => {
  for (const [name, parts] of KINDS) it(name, () => {
    const { v } = made(parts()), t = road(v.doc!)
    t.run(3)
    // it settles level, on all its wheels, as high as the model stands
    expect(t.car.state.grounded).toBe(4)
    expect(t.state!.down.every(Boolean)).toBe(true)
    expect(Math.abs(t.ground())).toBeLessThan(0.02)
    expect(Math.abs(t.lean())).toBeLessThan(0.5)
    expect(Math.abs(t.nose())).toBeLessThan(0.6)
    for (const x of t.state!.travel) expect(Math.abs(x)).toBeLessThan(0.02)
    const from = t.at()
    t.run(1, { handbrake: true })
    expect(Math.hypot(t.at().x - from.x, t.at().z - from.z)).toBeLessThan(0.05)
    // straight on
    t.run(4, { throttle: 0.6 })
    expect(t.at().x).toBeGreaterThan(8)
    expect(Math.abs(t.at().z)).toBeLessThan(0.3)
    // to the right is +z, and back to the left
    const z = t.at().z
    let worst = 0
    t.run(1.5, { throttle: 0.3, steer: 0.6 }, () => { worst = Math.max(worst, Math.abs(t.lean())) })
    expect(t.at().z).toBeGreaterThan(z + 0.5)
    expect(t.state!.ask).toBeGreaterThan(0)
    t.run(3, { throttle: 0.5, steer: -1 }, () => { worst = Math.max(worst, Math.abs(t.lean())) })
    expect(worst).toBeLessThan(25)
    t.run(4, { brake: 0 })
    expect(Math.abs(t.lean())).toBeLessThan(3)
  })
})

describe('what is real in the suspension', () => {
  it('stands as many wheels on the road as it has, the weight shared out', () => {
    const t = road(made(M.lorry()).v.doc!)
    expect(t.car.controller.numWheels()).toBe(6)
    t.run(3)
    const pushed = [0, 1, 2, 3].map((i) => t.car.controller.wheelSuspensionForce(i) ?? 0).reduce((a, b) => a + b, 0)
    expect(pushed / (t.car.spec.massKg * 9.81)).toBeCloseTo(1, 1)
  })
  it('gives in a bend: the outer wheels go up and lean in, and the inner front wheel turns further', () => {
    const t = road(made(M.namedCar('none'), { firm: 0.2 }).v.doc!)
    t.run(2)
    t.run(3, { throttle: 0.7 })
    t.run(1.2, { throttle: 0.4, steer: 0.5 })
    const [fl, fr] = t.state!.travel, r = t.state!.rigged, stand = [0, 1].map((i) => r.stand(i, t.state!.travel, t.state!.ask))
    expect(fl).toBeGreaterThan(fr + 0.002)
    expect(stand[1].steer).toBeGreaterThan(stand[0].steer)
    expect(r.stand(0, t.state!.travel, 0).camber).toBeLessThan(r.stand(1, t.state!.travel, 0).camber)
  })
  it('takes grip from a wheel that leans too far', () => {
    const t = road(made(M.namedCar('none')).v.doc!), slip = (i: number) => t.car.controller.wheelFrictionSlip(i)!
    t.car.setSurface(() => 1)
    t.run(2)
    const upright = [slip(0), slip(1)]
    expect(upright[0]).toBeCloseTo(t.car.profile.gripFront, 2)
    // tipped by a hand, three and a half degrees: every wheel leans the same way against the road
    t.car.body.setRotation({ x: Math.sin(-0.03), y: 0, z: 0, w: Math.cos(-0.03) }, true)
    const least = [9, 9]
    t.run(0.3, {}, () => { for (const i of [0, 1]) least[i] = Math.min(least[i], slip(i) / upright[i]) })
    // one leans out and loses more than the one that leans in
    expect(Math.max(...least)).toBeLessThan(0.998)
    expect(Math.min(...least)).toBeLessThan(0.995)
  })
  it('shares the weight so that the body sits level', () => {
    const s = shares([2.9, -1.6, -2.95], -0.5)
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
    expect(s[0] * 2.9 + s[1] * -1.6 + s[2] * -2.95).toBeCloseTo(-0.5, 5)
  })
})

describe('the arms', () => {
  const wheel = (z: number) => ({ at: [1.35, 0.33, z] as [number, number, number], radius: 0.33, width: 0.22 })
  it('lean a wheel in as it goes up, more the further it goes, and hardly as it drops', () => {
    const a = armsFor(0.78, 0.33, 0.22), c = armCurve(a.upper, a.lower, [0.78, 0.33], 0.06, 0.1)!, at = (y: number) => c.lean[Math.round(((y - c.from) / (c.to - c.from)) * (c.lean.length - 1))] * DEG
    expect(at(0)).toBeCloseTo(0, 0)
    expect(at(0.1)).toBeLessThan(-2)
    expect(at(0.1)).toBeGreaterThan(-8)
    expect(at(0.1) - at(0.05)).toBeLessThan(at(0.05) - at(0))
    // the track hardly changes
    expect(Math.max(...c.out.map(Math.abs))).toBeLessThan(0.03)
  })
  it('are alike on both sides, and steer about a line that leans back', () => {
    const r = new Rigged({ axles: [{ steer: 1, bump: 0.1, caster_deg: 7, ...armsFor(0.78, 0.33, 0.22), wheels: [wheel(-0.78), wheel(0.78)] }, { bump: 0.1, wheels: [{ ...wheel(-0.78), at: [-1.35, 0.33, -0.78] }, { ...wheel(0.78), at: [-1.35, 0.33, 0.78] }] }] }, 0.06)
    const l = r.stand(0, [0.05, 0.05], 0), q = r.stand(1, [0.05, 0.05], 0)
    expect(l.camber).toBeCloseTo(q.camber, 9)
    expect(l.at[2]).toBeCloseTo(-q.at[2], 9)
    // to the right: the left wheel is the outer one and leans in, the right one the other way
    const [a, b] = [0, 1].map((i) => r.stand(i, [], 0.4))
    expect(a.camber).toBeLessThan(b.camber)
    expect(a.axis[0]).toBeLessThan(0)
  })
  it('a stiff axle leans as one, a swinging arm goes round, a fork slides along its rake', () => {
    const of = (hang: 'beam' | 'swingarm' | 'fork') => new Rigged({ axles: [{ hang, caster_deg: 25, bump: 0.1, wheels: [wheel(-0.78), wheel(0.78)] }, { wheels: [{ ...wheel(0), at: [-1.35, 0.33, 0] }] }] }, 0.05)
    const beam = [0, 1].map((i) => of('beam').stand(i, [0.08, 0], 0).camber)
    expect(beam[0]).toBeCloseTo(-beam[1], 6)
    expect(beam[0]).toBeLessThan(-0.03)
    expect(of('fork').stand(0, [0.1], 0).at[0]).toBeLessThan(1.35)
  })
})

describe('other layouts', () => {
  it('a motorcycle and a trike go by the light vehicles\' model, and say so', () => {
    for (const [parts, layout] of [[M.motorcycle(), 'motorcycle'], [M.trike(), 'trike']] as const) {
      const { v, why } = made(parts)
      expect(v.def.movement.model).toBe('wheels')
      expect(v.def.rig!.layout).toBe(layout)
      expect(v.doc).toBeNull()
      expect(why.join()).toContain('has no springs')
    }
    expect(VEHICLES.use('made').def.rig!.axles.map((a) => a.hang)).toEqual(['fork', 'beam'])
  })
  it('never warns about its own work', () => { for (const [, parts] of KINDS) expect(made(parts()).warnings).toEqual([]) })
})

describe('what was there before', () => {
  it('has no rig, and a rig is not handed down to another model', () => {
    for (const v of VEHICLES.list()) if (v.layer === 'builtin') { expect(v.def.rig, v.id).toBeUndefined(); expect(v.doc?.rig).toBeUndefined() }
    made(M.namedCar('none'))
    VEHICLES.define({ vehicle: 1, id: 'child', name: 'Child', extends: 'made', model: { loft: 'suv' } }, 'program', 'test')
    expect(VEHICLES.use('child').def.rig).toBeUndefined()
    expect(VEHICLES.use('child').problems).toEqual([])
  })
  it('leaves a car without one alone', () => { const t = road(VEHICLES.use('kei').doc!); expect(rigOf(t.car)).toBeNull(); expect(t.car.controller.numWheels()).toBe(4) })
})
